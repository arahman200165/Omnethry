namespace Omnethry.Kernel;

/// <summary>
/// A fact that a subject changed. It names what changed and never holds the values, so that it can
/// be kept, exported and purged without carrying content.
/// </summary>
public sealed record DomainEvent(string Kind, Guid SubjectId, long Revision, IReadOnlyList<string> ChangedFields)
{
    public int SchemaVersion { get; init; } = 2;

    /// <summary>What kind of record the subject is, so that history can be filtered by it.</summary>
    public string? SubjectKind { get; init; }

    /// <summary>What was asked for, where it is not the command being run.</summary>
    public string? Action { get; init; }

    /// <summary>The other things the change was about, by ID: a link's target, the tags added.</summary>
    public IReadOnlyList<Guid> References { get; init; } = [];
}

/// <summary>A committed event, as a subscriber receives it.</summary>
public sealed record RecordedEvent(
    Guid EventId,
    string Kind,
    int SchemaVersion,
    Guid SubjectId,
    long Revision,
    IReadOnlyList<string> ChangedFields,
    string CorrelationId,
    Guid CauseId);

/// <summary>
/// Appends events to the change being made. They commit with it, together with the work each
/// subscriber is owed.
/// </summary>
public interface IEventLog
{
    Task AppendAsync(DomainEvent domainEvent, CancellationToken cancellationToken);
}
