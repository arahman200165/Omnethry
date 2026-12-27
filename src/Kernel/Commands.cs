using System.Text.Json;
using System.Text.Json.Serialization;

namespace Omnethry.Kernel;

/// <summary>One requested mutation, as the client sent it.</summary>
public sealed record CommandEnvelope(
    string Type,
    int Version,
    Guid? CommandId = null,
    Guid? Epoch = null,
    Guid? SubjectId = null,
    long? ExpectedRevision = null,
    DateTimeOffset? OccurredAt = null,
    JsonElement? Payload = null)
{
    private static readonly JsonSerializerOptions PayloadOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase, allowIntegerValues: false) },
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };

    public T PayloadAs<T>()
        where T : class
    {
        try
        {
            return Payload is { ValueKind: JsonValueKind.Object } payload
                ? payload.Deserialize<T>(PayloadOptions)!
                : throw RequestRefusedException.Field("payload", "payload.required");
        }
        catch (JsonException)
        {
            throw RequestRefusedException.Field("payload", "payload.invalid");
        }
    }
}

/// <summary>Who is asking. It comes from the credential, never from the request body.</summary>
/// <param name="ActorId">The owner the credential belongs to.</param>
/// <param name="SessionId">The browser session, or none when a paired device is asking.</param>
/// <param name="DeviceId">The device the credential is bound to.</param>
/// <param name="CorrelationId">Ties a change to its events, jobs and error reports.</param>
/// <param name="Local">Whether the request reached the host from the computer it runs on.</param>
public sealed record CommandContext(
    Guid ActorId, Guid? SessionId, bool SessionLocked, Guid DeviceId, string CorrelationId, bool Local = true)
{
    public bool FromPairedDevice => SessionId is null;
}

public static class Devices
{
    /// <summary>
    /// Every browser session. It must not change with the session, or signing in again would let a
    /// command be applied twice. A paired device has an identity of its own.
    /// </summary>
    public static readonly Guid Browser = new("0193f000-0000-7000-8000-000000000001");
}

/// <summary>What became of one record in a command that covers several. It never holds content.</summary>
/// <param name="Revision">The record's revision now, where it exists.</param>
/// <param name="PreviousUntil">The defer date it had before, so that the change can be undone.</param>
/// <param name="PreviousContainerId">What held it before a move, for the same reason.</param>
public sealed record CommandItem(
    Guid Id, ItemOutcome Outcome, long? Revision = null, DateOnly? PreviousUntil = null,
    Guid? PreviousContainerId = null);

public enum ItemOutcome
{
    Changed,

    /// <summary>It was already as asked.</summary>
    Unchanged,

    /// <summary>It changed elsewhere since it was chosen, so it was left alone.</summary>
    Conflict,

    Missing,

    /// <summary>The change does not apply to it.</summary>
    Refused,
}

/// <param name="Revision">The subject's revision after the change, where it has one.</param>
/// <param name="Items">One per record, for a command that covers several.</param>
/// <param name="ContentVersion">The version of the subject's text, where it is counted apart.</param>
/// <param name="Warnings">Stable codes for parts of the request that could not be done.</param>
public sealed record CommandResult(
    long? Revision = null, IReadOnlyList<CommandItem>? Items = null, long? ContentVersion = null,
    IReadOnlyList<string>? Warnings = null);

/// <summary>Implemented by the module that owns the rows a command changes.</summary>
public interface ICommandHandler
{
    string Type { get; }

    int Version => 1;

    /// <summary>Few commands may run from a locked session; most may not.</summary>
    bool AllowedWhileLocked(CommandEnvelope command, CommandContext context) => false;

    /// <summary>Whether it may only be asked for from the computer the host runs on.</summary>
    bool LocalOnly(CommandEnvelope command, CommandContext context) => false;

    /// <summary>Whether the owner must have entered the password a short while ago.</summary>
    bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) => false;

    /// <summary>
    /// Whether it can end a session or unpair a device. Such a command runs alone, so that no
    /// other command commits under a credential that it has just ended.
    /// </summary>
    bool EndsCredentials => false;

    /// <summary>Whether it may still run when the disk is critically full.</summary>
    bool AllowedWhenStorageCritical => EndsCredentials;

    /// <summary>Runs inside the dispatcher's transaction.</summary>
    Task<CommandResult> ExecuteAsync(CommandEnvelope command, CommandContext context, CancellationToken cancellationToken);
}
