using NodaTime;

namespace Omnethry.Kernel;

/// <summary>
/// How carefully a record is shown. Secrets are not a level here: they never become records.
/// </summary>
public enum Sensitivity
{
    Ordinary,
    Private,
    Restricted,
}

/// <summary>A kind of record a module owns, and how sensitive a new one is.</summary>
public sealed record RecordKind(string Name, Sensitivity DefaultSensitivity)
{
    /// <summary>Whether it has Markdown text, with history, as a note does.</summary>
    public bool HasText { get; init; }
}

/// <param name="Id">Chosen by the creating client: a version 7 or version 4 UUID.</param>
/// <param name="Sensitivity">Left out, the kind's default applies.</param>
public sealed record NewRecord(
    Guid Id, string Kind, string Title, Guid? SourceId = null, Sensitivity? Sensitivity = null);

/// <param name="Title">The new title, or null to leave it.</param>
/// <param name="ChangedFields">Names of the module's own fields that changed.</param>
public sealed record RecordChange(string? Title, IReadOnlyList<string> ChangedFields)
{
    /// <summary>The other things the change was about, by ID.</summary>
    public IReadOnlyList<Guid> References { get; init; } = [];
}

/// <summary>What any module may know about a record without owning it.</summary>
public sealed record RecordHeader(
    Guid Id, string Kind, string Title, long Revision, Sensitivity Sensitivity, bool Archived, bool Trashed);

/// <summary>
/// A module's part of a record kind that another record can be turned into. It runs inside the
/// conversion's transaction and writes only the module's own rows.
/// </summary>
public interface IRecordKindExtension
{
    string Kind { get; }

    /// <summary>
    /// Gives a converted record the module's rows. Ones it had before are kept when it is turned
    /// back, unseen, so they may be there already.
    /// </summary>
    Task AttachAsync(Guid recordId, CommandContext context, CancellationToken cancellationToken);
}

/// <summary>Where the owner's days begin and end, for dates that have no time of day.</summary>
public interface IOwnerCalendar
{
    Task<DateTimeZone> ZoneAsync(CancellationToken cancellationToken);
}

/// <summary>
/// The shared spine of every record. A module creates and revises its records here, inside the
/// same transaction as its own rows.
/// </summary>
public interface IRecordRegistry
{
    Task<long> CreateAsync(NewRecord record, CommandContext context, CancellationToken cancellationToken);

    /// <summary>
    /// Accepts an edit made against a revision. It returns the revision the record now has, which is
    /// unchanged when the edit changes nothing.
    /// </summary>
    Task<long> ReviseAsync(
        Guid id, string kind, long expectedRevision, RecordChange change, CommandContext context,
        CancellationToken cancellationToken);

    /// <summary>Holds a record of the owner's until the transaction ends.</summary>
    Task<RecordHeader> HoldAsync(Guid id, CommandContext context, CancellationToken cancellationToken);

    /// <summary>
    /// Holds a record that something new is filed under. It is allowed while protected records are
    /// closed, because filing under one reveals nothing and only protects what is filed.
    /// </summary>
    Task<RecordHeader> HoldForFilingAsync(Guid id, CommandContext context, CancellationToken cancellationToken);

    /// <summary>
    /// Records a change that a command made to a record it did not name, so that no revision was
    /// expected. The record must be held.
    /// </summary>
    Task<long> TouchAsync(Guid id, RecordChange change, CancellationToken cancellationToken);

    /// <summary>Archives or trashes a held record as part of a larger command.</summary>
    Task<long> PutAwayAsync(Guid id, PutAway how, CancellationToken cancellationToken);
}

public enum PutAway
{
    Archive,
    Trash,
}

/// <summary>Reads record headers for modules that hold rows about records.</summary>
public interface IRecordReader
{
    /// <summary>Those of the records that exist and are the owner's, in no particular order.</summary>
    Task<IReadOnlyList<RecordHeader>> ReadAsync(
        IReadOnlyCollection<Guid> ids, Guid ownerId, CancellationToken cancellationToken);
}

/// <summary>What the owner of the records does for a module that makes a record of its own kind.</summary>
public interface IRecordContent
{
    /// <summary>Gives a new record its text, and the links written in it.</summary>
    Task AddTextAsync(
        Guid id, string body, Guid editorId, CommandContext context, CancellationToken cancellationToken);

    /// <summary>Marks one record as derived from another, and gives it the other's tags.</summary>
    Task DeriveAsync(Guid id, Guid fromId, CommandContext context, CancellationToken cancellationToken);

    Task TagAsync(
        Guid id, IReadOnlyList<string> tags, CommandContext context, CancellationToken cancellationToken);
}

/// <summary>A module's say on a record being archived or trashed.</summary>
public interface ILifecycleGuard
{
    /// <summary>A stable code for why it may not be, or null.</summary>
    Task<string?> RefusalAsync(RecordHeader record, PutAway how, CancellationToken cancellationToken);
}

/// <summary>
/// A module's part in a record coming back from the archive or the trash. It runs inside that
/// transaction.
/// </summary>
public interface ILifecycleObserver
{
    Task BroughtBackAsync(Guid recordId, CancellationToken cancellationToken);
}

/// <summary>What the owner of the Inbox tells a module that only needs its size.</summary>
public interface IInboxSummary
{
    /// <summary>How many entries wait now.</summary>
    Task<int> OpenCountAsync(Guid ownerId, CancellationToken cancellationToken);
}

/// <summary>What was chosen for a capture beyond what was captured.</summary>
/// <param name="ContainerId">What it was to belong to.</param>
public sealed record CaptureChoices(Guid? ContainerId, DateOnly? Due);

/// <summary>Implemented by the module that owns what those choices mean.</summary>
public interface ICaptureExtension
{
    /// <summary>
    /// Applies them to a new capture. A capture is never refused for them; what could not be done
    /// comes back as stable codes.
    /// </summary>
    Task<IReadOnlyList<string>> CapturedAsync(
        Guid id, CaptureChoices choices, CommandContext context, CancellationToken cancellationToken);
}
