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
public sealed record RecordKind(string Name, Sensitivity DefaultSensitivity);

/// <param name="Id">Chosen by the creating client: a version 7 or version 4 UUID.</param>
/// <param name="Sensitivity">Left out, the kind's default applies.</param>
public sealed record NewRecord(
    Guid Id, string Kind, string Title, Guid? SourceId = null, Sensitivity? Sensitivity = null);

/// <param name="Title">The new title, or null to leave it.</param>
/// <param name="ChangedFields">Names of the module's own fields that changed.</param>
public sealed record RecordChange(string? Title, IReadOnlyList<string> ChangedFields);

/// <summary>
/// A module's part of a record kind that another record can be turned into. It runs inside the
/// conversion's transaction and writes only the module's own rows.
/// </summary>
public interface IRecordKindExtension
{
    string Kind { get; }

    Task AttachAsync(Guid recordId, CommandContext context, CancellationToken cancellationToken);

    /// <summary>For undoing a conversion.</summary>
    Task DetachAsync(Guid recordId, CancellationToken cancellationToken);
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
}
