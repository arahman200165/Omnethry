using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Omnethry.Modules.Records;

/// <summary>
/// The text of a note. Its version moves only when the title or text does, so that tagging, linking
/// or archiving a note never collides with someone typing in it.
/// </summary>
public sealed class StoredNote
{
    public const int BodyLength = 100_000;

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Body { get; set; }

    public required long Version { get; set; }

    public required Instant EditedAt { get; set; }

    public required Guid DeviceId { get; set; }

    /// <summary>The editor that wrote the current text, or none for text made by a conversion.</summary>
    public Guid? EditorId { get; set; }

    /// <summary>When that editor's run of changes began.</summary>
    public required Instant SessionStartedAt { get; set; }

    /// <summary>The newest version already kept in the history.</summary>
    public long KeptVersion { get; set; }

    /// <summary>The title, kept while the record is a capture again.</summary>
    public string? KeptTitle { get; set; }
}

/// <summary>A version of a note that history keeps.</summary>
public sealed class StoredNoteRevision
{
    public const int NameLength = 100;

    public required Guid Id { get; init; }

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public required long Version { get; init; }

    /// <summary>Rewritten only where a link's label may no longer be said.</summary>
    public required string Title { get; set; }

    public required string Body { get; set; }

    public required Instant AuthoredAt { get; init; }

    public required Guid DeviceId { get; init; }

    public string? Name { get; set; }

    /// <summary>Kept for as long as the note is, whatever cleanup later removes.</summary>
    public bool Pinned { get; set; }
}

/// <summary>How a relation was made.</summary>
public enum RelationOrigin
{
    /// <summary>Added by hand.</summary>
    Manual,

    /// <summary>A link written in a note's text, which the text alone adds and removes.</summary>
    Text,
}

/// <summary>A directed, typed link. The other direction is the same row read backwards.</summary>
public sealed class StoredRelation
{
    public required Guid OwnerId { get; init; }

    public required Guid FromId { get; init; }

    public required string Predicate { get; init; }

    /// <summary>Text can name a record that does not exist, so nothing enforces that it does.</summary>
    public required Guid ToId { get; init; }

    public required RelationOrigin Origin { get; init; }

    public required Instant CreatedAt { get; init; }
}

/// <summary>A tag, named by its whole path, so that <c>work/client</c> sits under <c>work</c>.</summary>
public sealed class StoredTag
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    /// <summary>As the owner spelled it.</summary>
    public required string Path { get; set; }

    /// <summary>The path as it is compared.</summary>
    public required string Key { get; set; }

    public required Instant CreatedAt { get; init; }
}

public sealed class StoredTagMembership
{
    public required Guid EntityId { get; init; }

    public required Guid TagId { get; init; }

    public required Guid OwnerId { get; init; }
}

/// <summary>A lens the owner has set up. Without a row, a lens shows the tag of its own name.</summary>
public sealed class StoredLens
{
    public required Guid OwnerId { get; init; }

    public required Lens Lens { get; init; }

    public required List<Guid> TagIds { get; set; }
}

/// <summary>
/// What the links from one piece of text to a protected record said before they were masked.
/// </summary>
public sealed class StoredLinkLabel
{
    public required Guid OwnerId { get; init; }

    /// <summary>The record whose text it is.</summary>
    public required Guid HolderId { get; init; }

    /// <summary>The record again, or the version of it whose text this is.</summary>
    public required Guid SourceId { get; init; }

    public required LinkText Part { get; init; }

    public required Guid TargetId { get; init; }

    /// <summary>One for each link, in the order they appear.</summary>
    public required List<string> Labels { get; set; }
}

/// <summary>Which piece of text a label was in.</summary>
public enum LinkText
{
    Body,
    Title,
    Capture,
}

/// <summary>A named way of looking at one set of records.</summary>
public enum Lens
{
    Work,
    Personal,
}

internal static class KnowledgeModel
{
    public static void Configure(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<StoredNote>(entity =>
        {
            entity.ToTable("note");
            entity.HasKey(n => n.EntityId);
            entity.Property(n => n.EntityId).ValueGeneratedNever();
            entity.Property(n => n.KeptTitle).HasMaxLength(StoredRecord.TitleLength);
            entity.HasOne<StoredRecord>().WithOne().HasForeignKey<StoredNote>(n => n.EntityId);
        });
        modelBuilder.Entity<StoredNoteRevision>(entity =>
        {
            entity.ToTable("note_revision");
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property(r => r.Title).HasMaxLength(StoredRecord.TitleLength);
            entity.Property(r => r.Name).HasMaxLength(StoredNoteRevision.NameLength);
            entity.HasOne<StoredRecord>().WithMany().HasForeignKey(r => r.EntityId);
            entity.HasIndex(r => new { r.EntityId, r.Version }).IsUnique();
        });
        modelBuilder.Entity<StoredRelation>(entity =>
        {
            entity.ToTable("relation", table => table.HasCheckConstraint(
                "ck_relation_origin", "origin IN ('manual', 'text')"));
            entity.HasKey(r => new { r.FromId, r.Predicate, r.ToId, r.Origin });
            entity.Property(r => r.Predicate).HasMaxLength(Predicates.Length);
            entity.Property(r => r.Origin).HasMaxLength(10).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<RelationOrigin>(stored, true));
            entity.HasOne<StoredRecord>().WithMany().HasForeignKey(r => r.FromId);
            entity.HasIndex(r => r.ToId);
        });
        modelBuilder.Entity<StoredTag>(entity =>
        {
            entity.ToTable("tag");
            entity.HasKey(t => t.Id);
            entity.Property(t => t.Id).ValueGeneratedNever();
            entity.Property(t => t.Path).HasMaxLength(TagPaths.Length);
            entity.Property(t => t.Key).HasMaxLength(TagPaths.Length);
            entity.HasIndex(t => new { t.OwnerId, t.Key }).IsUnique();
        });
        modelBuilder.Entity<StoredTagMembership>(entity =>
        {
            entity.ToTable("tag_membership");
            entity.HasKey(m => new { m.EntityId, m.TagId });
            entity.HasOne<StoredRecord>().WithMany().HasForeignKey(m => m.EntityId);
            entity.HasOne<StoredTag>().WithMany().HasForeignKey(m => m.TagId);
            entity.HasIndex(m => m.TagId);
        });
        modelBuilder.Entity<StoredLinkLabel>(entity =>
        {
            entity.ToTable("link_label", table => table.HasCheckConstraint(
                "ck_link_label_part", "part IN ('body', 'title', 'capture')"));
            entity.HasKey(l => new { l.SourceId, l.Part, l.TargetId });
            entity.Property(l => l.Part).HasMaxLength(10).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<LinkText>(stored, true));
            entity.HasOne<StoredRecord>().WithMany().HasForeignKey(l => l.HolderId);
            entity.HasIndex(l => l.TargetId);
        });
        modelBuilder.Entity<StoredLens>(entity =>
        {
            entity.ToTable("lens");
            entity.HasKey(l => new { l.OwnerId, l.Lens });
            entity.Property(l => l.Lens).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<Lens>(stored, true));
        });
    }
}
