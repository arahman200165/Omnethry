using System.Buffers;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

public sealed record CommandReceipt(
    Guid CommandId,
    Guid Epoch,
    string Status,
    long? Revision,
    IReadOnlyList<Guid> EventIds,
    DateTimeOffset RecordedAt,
    IReadOnlyList<CommandItem>? Items = null,
    long? ContentVersion = null,
    IReadOnlyList<string>? Warnings = null);

/// <summary>
/// Applies a command once. A repeat of the same request returns the original receipt, and a
/// different request under the same ID is refused.
/// </summary>
public sealed class CommandDispatcher(
    IEnumerable<ICommandHandler> handlers,
    OperationsDbContext database,
    HostEpoch epoch,
    ChangeScope scope,
    ICredentialCheck credentials,
    IUnitOfWork unitOfWork,
    IFaultPoints faults,
    IStorageGuard storage,
    ProtectedAccess access,
    IClock clock)
{
    private readonly Dictionary<(string, int), ICommandHandler> handlers =
        handlers.ToDictionary(h => (h.Type, h.Version));

    public async Task<CommandReceipt> DispatchAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        if (command.CommandId is not { } commandId || commandId == Guid.Empty)
        {
            throw RequestRefusedException.Field("commandId", "command_id.required");
        }

        // Before the receipt lookup, so that a stale client learns nothing about the new history.
        await epoch.RequireAsync(command.Epoch, cancellationToken);

        if (command.OccurredAt is not { } occurredAt)
        {
            throw RequestRefusedException.Field("occurredAt", "occurred_at.required");
        }

        if (!handlers.TryGetValue((command.Type, command.Version), out var handler))
        {
            throw new RequestRefusedException("command.unsupported");
        }

        if (context.SessionLocked && !handler.AllowedWhileLocked(command, context))
        {
            throw new RequestRefusedException("session.locked", FailureKind.Locked);
        }

        if (!context.Local && handler.LocalOnly(command, context))
        {
            throw new RequestRefusedException("host.local_only", FailureKind.Forbidden);
        }

        var digest = Digest(command);
        var reply = await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Two submissions of one ID queue here, and the second then finds the first's receipt.
            await database.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({commandId.ToString()}, 0))", cancel);

            // Again, holding the epoch still until this change has committed.
            await epoch.RequireAndHoldAsync(command.Epoch, cancel);

            // The session or device may have ended since the request was authenticated.
            var credential = await credentials.HoldAsync(context, handler.EndsCredentials, cancel);
            access.Revealed = credential.Revealed;
            if (credential.Locked && !handler.AllowedWhileLocked(command, context))
            {
                throw new RequestRefusedException("session.locked", FailureKind.Locked);
            }

            var receipt = await FindStoredAsync(command.Epoch!.Value, context, commandId, cancel);
            if (receipt is not null)
            {
                return receipt.Digest.SequenceEqual(digest)
                    ? Reply(receipt)
                    : throw new RequestRefusedException("command_id_reused", FailureKind.Conflict);
            }

            // Its receipt may already be gone, so applying it could repeat it.
            var now = clock.GetCurrentInstant();
            if (occurredAt < (now - ReceiptRetention.Horizon).ToDateTimeOffset())
            {
                throw new RequestRefusedException("command.expired", FailureKind.Conflict);
            }

            // After the receipt, so that a client still hears what became of an earlier command.
            if (storage.Critical && !handler.AllowedWhenStorageCritical)
            {
                throw new RequestRefusedException("storage.critical", FailureKind.Unavailable);
            }

            // After the receipt, so that a repeat of an applied command does not ask again.
            if (handler.NeedsRecentPassword(command, context) && !credential.RecentPassword)
            {
                throw new RequestRefusedException("auth.password_required", FailureKind.Forbidden);
            }

            scope.Begin(new Cause(
                commandId, context.ActorId, context.CorrelationId,
                StoredTime.From(Instant.FromDateTimeOffset(occurredAt)), Cause.Command, context.DeviceId, handler.Type));
            var result = await handler.ExecuteAsync(command, context, cancel);
            receipt = new StoredReceipt
            {
                Epoch = command.Epoch!.Value,
                OwnerId = context.ActorId,
                DeviceId = context.DeviceId,
                CommandId = commandId,
                Type = handler.Type,
                Digest = digest,
                SubjectId = command.SubjectId,
                Revision = result.Revision,
                ContentVersion = result.ContentVersion,
                EventIds = [.. scope.EventIds],
                Items = result.Items is null ? null : JsonSerializer.Serialize(result.Items, ItemJson),
                Warnings = result.Warnings is null ? null : [.. result.Warnings],
                RecordedAt = StoredTime.From(now),
            };
            database.Receipts.Add(receipt);
            await database.SaveChangesAsync(cancel);
            await faults.ReachAsync(FaultPoints.CommandBeforeCommit, cancel);
            return Reply(receipt);
        }, cancellationToken);

        await faults.ReachAsync(FaultPoints.CommandAfterCommit, cancellationToken);
        return reply;
    }

    /// <summary>For a client that sent a command and never heard the answer.</summary>
    public async Task<CommandReceipt> FindAsync(
        Guid commandId, Guid currentEpoch, CommandContext context, CancellationToken cancellationToken) =>
        await FindStoredAsync(currentEpoch, context, commandId, cancellationToken) is { } receipt
            ? Reply(receipt)
            : throw new RequestRefusedException("receipt.unavailable", FailureKind.NotFound);

    private Task<StoredReceipt?> FindStoredAsync(
        Guid currentEpoch, CommandContext context, Guid commandId, CancellationToken cancellationToken) =>
        database.Receipts.AsNoTracking().SingleOrDefaultAsync(
            r => r.Epoch == currentEpoch && r.OwnerId == context.ActorId && r.DeviceId == context.DeviceId
                && r.CommandId == commandId,
            cancellationToken);

    private static CommandReceipt Reply(StoredReceipt receipt) => new(
        receipt.CommandId, receipt.Epoch, "applied", receipt.Revision, receipt.EventIds,
        receipt.RecordedAt.ToDateTimeOffset(),
        receipt.Items is null ? null : JsonSerializer.Deserialize<List<CommandItem>>(receipt.Items, ItemJson),
        receipt.ContentVersion,
        receipt.Warnings);

    private static readonly JsonSerializerOptions ItemJson = new(JsonSerializerDefaults.Web);

    /// <summary>Property order and whitespace do not change what a request means.</summary>
    internal static byte[] Digest(CommandEnvelope command)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartArray();
            writer.WriteStringValue(command.Type);
            writer.WriteNumberValue(command.Version);
            writer.WriteStringValue(command.SubjectId?.ToString());
            writer.WriteStringValue(command.ExpectedRevision?.ToString(System.Globalization.CultureInfo.InvariantCulture));
            writer.WriteStringValue(command.OccurredAt?.ToUniversalTime().ToString("O"));
            WriteCanonical(writer, command.Payload ?? default);
            writer.WriteEndArray();
        }

        return SHA256.HashData(buffer.WrittenSpan);
    }

    private static void WriteCanonical(Utf8JsonWriter writer, JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in element.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(property.Name);
                    WriteCanonical(writer, property.Value);
                }

                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in element.EnumerateArray())
                {
                    WriteCanonical(writer, item);
                }

                writer.WriteEndArray();
                break;
            case JsonValueKind.Undefined:
                writer.WriteNullValue();
                break;
            default:
                element.WriteTo(writer);
                break;
        }
    }
}
