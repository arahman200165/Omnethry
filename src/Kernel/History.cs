using NodaTime;

namespace Omnethry.Kernel;

/// <summary>One recorded change, as the history of what happened reads it.</summary>
/// <param name="SubjectKind">What kind of record it was then. None for changes made before M07.</param>
/// <param name="Action">What was asked for. None for changes made before M07.</param>
/// <param name="CauseId">The command or job behind it, which may have made more than one change.</param>
public sealed record HistoryRow(
    Guid EventId, string Kind, Guid SubjectId, string? SubjectKind, string? Action,
    IReadOnlyList<Guid> References, IReadOnlyList<string> ChangedFields, Instant OccurredAt, Instant RecordedAt,
    string Origin, Guid? DeviceId, Guid CauseId);

/// <param name="Until">The first moment that is too late to be included.</param>
public sealed record HistoryFilter(
    Guid OwnerId,
    Guid? SubjectId = null,
    Instant? From = null,
    Instant? Until = null,
    IReadOnlyList<string>? SubjectKinds = null,
    IReadOnlyList<string>? Actions = null,
    Guid? DeviceId = null);

/// <summary>Where a page of history ended.</summary>
public sealed record HistoryPosition(Instant OccurredAt, Instant RecordedAt, Guid EventId);

/// <summary>Reading the event log, newest first.</summary>
public interface IHistory
{
    Task<IReadOnlyList<HistoryRow>> ReadAsync(
        HistoryFilter filter, HistoryPosition? after, int take, CancellationToken cancellationToken);

    /// <summary>The devices that have changed anything.</summary>
    Task<IReadOnlyList<Guid>> DevicesAsync(Guid ownerId, CancellationToken cancellationToken);
}

/// <summary>The names of the owner's devices, including ones since unpaired.</summary>
public interface IDeviceNames
{
    Task<IReadOnlyDictionary<Guid, string>> NamesAsync(Guid ownerId, CancellationToken cancellationToken);
}
