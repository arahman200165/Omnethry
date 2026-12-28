using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>The common part of every record. The module that owns its kind holds the rest.</summary>
public sealed class StoredRecord
{
    public const int TitleLength = 500;

    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    /// <summary>Changes only when a record is converted.</summary>
    public required string Kind { get; set; }

    public required string Title { get; set; }

    /// <summary>
    /// How protected the record is, counting what it takes after: what it is inside of and what it
    /// was derived from. Everything that reads goes by this.
    /// </summary>
    public required Sensitivity Sensitivity { get; set; }

    /// <summary>What the owner chose for this record itself.</summary>
    public required Sensitivity OwnSensitivity { get; set; }

    public required long Revision { get; set; }

    public required Instant CreatedAt { get; init; }

    public required Instant UpdatedAt { get; set; }

    public Guid? SourceId { get; init; }

    /// <summary>Kept apart from the trash, so that restoring returns a record to the archive.</summary>
    public Instant? ArchivedAt { get; set; }

    public Instant? TrashedAt { get; set; }
}
