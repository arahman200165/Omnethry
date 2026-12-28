using NodaTime;

namespace Omnethry.Kernel;

/// <summary>A version that history keeps, as plain text.</summary>
public sealed record SearchableVersion(long Version, string Title, string Text);

/// <summary>Everything about one record that search can find. The text is plain, without markup.</summary>
/// <param name="Text">What the record says now.</param>
public sealed record SearchableRecord(
    Guid Id,
    Guid OwnerId,
    string Kind,
    string Title,
    Sensitivity Sensitivity,
    Instant CreatedAt,
    Instant UpdatedAt,
    string Text)
{
    public bool Archived { get; init; }

    public bool Trashed { get; init; }

    /// <summary>Whether it is in the Inbox, or none when it never was.</summary>
    public bool? InboxOpen { get; init; }

    /// <summary>When an open Inbox entry shows, which is later than now while it is deferred.</summary>
    public Instant? InboxAt { get; init; }

    /// <summary>Where it was captured from.</summary>
    public string? Source { get; init; }

    /// <summary>Other text it is found by: what was first captured, and what the source was called.</summary>
    public IReadOnlyList<string> Details { get; init; } = [];

    public IReadOnlyList<Guid> TagIds { get; init; } = [];

    public long Revision { get; init; }

    /// <summary>The kinds of file it has: image, pdf.</summary>
    public IReadOnlyList<string> FileKinds { get; init; } = [];

    /// <summary>Whether it has a history whose words can be searched. Without one, any are forgotten.</summary>
    public bool KeepsVersions { get; init; }

    /// <summary>Kept versions newer than the one asked for.</summary>
    public IReadOnlyList<SearchableVersion> Versions { get; init; } = [];
}

public sealed record SearchTag(Guid Id, Guid OwnerId, string Path);

/// <summary>
/// What a module adds to a record in the search index: values that lists filter and sort by, and
/// other text the record is found by.
/// </summary>
public sealed record SearchFacets
{
    public string? Status { get; init; }

    /// <summary>A priority, 1 highest, or none.</summary>
    public int? Priority { get; init; }

    public int? EstimateMinutes { get; init; }

    public LocalDate? Due { get; init; }

    public LocalDate? Planned { get; init; }

    /// <summary>The record it belongs to.</summary>
    public Guid? ContainerId { get; init; }

    public int StepsDone { get; init; }

    public int StepsTotal { get; init; }

    /// <summary>Why it is waiting, or what it is meant to achieve.</summary>
    public string? Note { get; init; }

    public IReadOnlyList<string> Details { get; init; } = [];
}

public interface ISearchContributor
{
    /// <summary>The facets of those records that have any.</summary>
    Task<IReadOnlyDictionary<Guid, SearchFacets>> ReadAsync(
        IReadOnlyList<RecordKindOf> records, CancellationToken cancellationToken);
}

/// <summary>A record and the kind it now has, which decides what of a module's rows apply.</summary>
public sealed record RecordKindOf(Guid Id, string Kind);

/// <summary>Implemented by the module that owns the records, for the search index to read.</summary>
public interface ISearchSource
{
    /// <param name="versionsAfter">
    /// The newest version of each record already indexed, so that history is read only once.
    /// </param>
    Task<IReadOnlyList<SearchableRecord>> ReadAsync(
        IReadOnlyCollection<Guid> ids, IReadOnlyDictionary<Guid, long> versionsAfter,
        CancellationToken cancellationToken);

    /// <summary>For building the index from nothing, in order of ID.</summary>
    Task<IReadOnlyList<Guid>> IdsAfterAsync(Guid after, int count, CancellationToken cancellationToken);

    Task<long> CountAsync(CancellationToken cancellationToken);

    Task<IReadOnlyList<SearchTag>> TagsAsync(CancellationToken cancellationToken);

    /// <summary>The tags a record needs one of to show under a lens.</summary>
    Task<IReadOnlyList<Guid>> LensTagsAsync(string lens, Guid ownerId, CancellationToken cancellationToken);
}

/// <summary>
/// How a module tells search what changed. All of it happens in the transaction that made the
/// change, so what is found is never behind what is saved.
/// </summary>
public interface ISearchIndex
{
    /// <summary>The record is read and indexed just before the transaction commits.</summary>
    void Changed(Guid recordId);

    /// <summary>
    /// Drops everything kept about the record, words from earlier versions included, and indexes it
    /// afresh. For when text that it used to say has to stop being found.
    /// </summary>
    Task ForgetAsync(Guid recordId, CancellationToken cancellationToken);

    Task PutTagsAsync(IReadOnlyList<SearchTag> tags, CancellationToken cancellationToken);

    /// <summary>Records that carried the first tag now carry the second.</summary>
    Task MergeTagAsync(Guid from, Guid into, CancellationToken cancellationToken);

    Task RemoveTagsAsync(IReadOnlyList<Guid> ids, CancellationToken cancellationToken);
}
