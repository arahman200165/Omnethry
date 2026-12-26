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
    DateTimeOffset RecordedAt);

/// <summary>
/// Applies a command once. A repeat of the same request returns the original receipt, and a
/// different request under the same ID is refused.
/// </summary>
public sealed class CommandDispatcher(
    IEnumerable<ICommandHandler> handlers,
    OperationsDbContext database,
    HostEpoch epoch,
    IUnitOfWork unitOfWork,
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

        if (!handlers.TryGetValue((command.Type, command.Version), out var handler))
        {
            throw new RequestRefusedException("command.unsupported");
        }

        if (context.SessionLocked && !handler.AllowedWhileLocked(command, context))
        {
            throw new RequestRefusedException("session.locked", FailureKind.Locked);
        }

        var digest = Digest(command);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Two submissions of one ID queue here, and the second then finds the first's receipt.
            await database.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({commandId.ToString()}, 0))", cancel);

            var receipt = await database.Receipts.AsNoTracking()
                .SingleOrDefaultAsync(r => r.CommandId == commandId, cancel);
            if (receipt is not null)
            {
                return receipt.ActorId == context.ActorId && receipt.Digest.SequenceEqual(digest)
                    ? Reply(receipt)
                    : throw new RequestRefusedException("command_id_reused", FailureKind.Conflict);
            }

            var result = await handler.ExecuteAsync(command, context, cancel);
            receipt = new StoredReceipt
            {
                CommandId = commandId,
                ActorId = context.ActorId,
                Epoch = command.Epoch!.Value,
                Type = handler.Type,
                Digest = digest,
                Revision = result.Revision,
                RecordedAt = ToStoredPrecision(clock.GetCurrentInstant()),
            };
            database.Receipts.Add(receipt);
            await database.SaveChangesAsync(cancel);
            return Reply(receipt);
        }, cancellationToken);
    }

    /// <summary>
    /// PostgreSQL keeps microseconds. A receipt must read back exactly as it was first returned.
    /// </summary>
    private static Instant ToStoredPrecision(Instant instant) =>
        Instant.FromUnixTimeTicks(instant.ToUnixTimeTicks() / 10 * 10);

    // Events arrive with the outbox in M03.
    private static CommandReceipt Reply(StoredReceipt receipt) => new(
        receipt.CommandId, receipt.Epoch, "applied", receipt.Revision, [], receipt.RecordedAt.ToDateTimeOffset());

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
