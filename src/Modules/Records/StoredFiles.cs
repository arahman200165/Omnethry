using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Omnethry.Modules.Records;

public enum AttachmentState
{
    /// <summary>Declared, and its bytes have not all arrived.</summary>
    Pending,

    /// <summary>Checked and stored.</summary>
    Ready,

    /// <summary>It failed the checks and is kept apart, to download or delete.</summary>
    Quarantined,

    /// <summary>It was stored, and the file is no longer there. Never kept in the database.</summary>
    Missing,
}

/// <summary>Why a file was quarantined.</summary>
public enum AttachmentProblem
{
    TypeMismatch,
    Damaged,
    TooManyPixels,

    /// <summary>Checking it did not finish, more than once.</summary>
    Unreadable,
}

/// <summary>A file on a record. Removing it keeps it, so that it can be put back.</summary>
public sealed class StoredAttachment
{
    public const int NameLength = 255;
    public const int MostPerRecord = 10;
    public const long MostBytes = 25L * 1024 * 1024;

    public required Guid Id { get; init; }

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    /// <summary>What the owner's file was called. It names nothing on disk.</summary>
    public required string Name { get; init; }

    public required string ContentType { get; init; }

    public required long Bytes { get; init; }

    /// <summary>SHA-256, as the sender declared it and, once ready, as the host measured it.</summary>
    public required string Digest { get; init; }

    public required AttachmentState State { get; set; }

    public AttachmentProblem? Problem { get; set; }

    /// <summary>Whether it came with the capture, so that a repeated capture can be recognised.</summary>
    public required bool WithCapture { get; init; }

    public required Instant AddedAt { get; init; }

    /// <summary>Its place among those added together.</summary>
    public required int Position { get; init; }

    public Instant? RemovedAt { get; set; }
}

/// <summary>Stored bytes, which any number of records may refer to and nothing changes.</summary>
public sealed class StoredBlob
{
    public required string Digest { get; init; }

    public required long Bytes { get; init; }

    public required string ContentType { get; init; }

    public required bool HasPreview { get; set; }

    public required Instant CreatedAt { get; init; }
}

/// <summary>An upload under way. Which parts have arrived is what is on disk.</summary>
public sealed class StoredUpload
{
    public required Guid Id { get; init; }

    public required Guid AttachmentId { get; init; }

    /// <summary>A restored host does not continue uploads begun against another history.</summary>
    public required Guid Epoch { get; init; }

    public required int PartBytes { get; init; }

    public required Instant CreatedAt { get; init; }

    public required Instant TouchedAt { get; set; }

    /// <summary>How often checking it was begun, so that a file that stops the host is not tried for ever.</summary>
    public int Checks { get; set; }
}

/// <summary>The owner's choices about files. There is no row until one is changed.</summary>
public sealed class StoredFileSettings
{
    public const long DefaultCapBytes = 50L * 1024 * 1024 * 1024;
    public const long LargestCapBytes = 1L << 50;

    public required Guid OwnerId { get; init; }

    public required long CapBytes { get; set; }

    /// <summary>What a client's "Remove location" switch starts as.</summary>
    public required bool RemoveLocation { get; set; }

    public required long Revision { get; set; }
}

internal static class FileModel
{
    public static void Configure(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<StoredAttachment>(entity =>
        {
            entity.ToTable("attachment", table =>
            {
                table.HasCheckConstraint("ck_attachment_state", "state IN ('pending', 'ready', 'quarantined')");
                table.HasCheckConstraint("ck_attachment_bytes", "bytes > 0 AND bytes <= 26214400");
            });
            entity.HasKey(a => a.Id);
            entity.Property(a => a.Id).ValueGeneratedNever();
            entity.Property(a => a.Name).HasMaxLength(StoredAttachment.NameLength);
            entity.Property(a => a.ContentType).HasMaxLength(50);
            entity.Property(a => a.Digest).HasMaxLength(64).IsFixedLength();
            entity.Property(a => a.State).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<AttachmentState>(stored, true));
            entity.Property(a => a.Problem).HasMaxLength(30).HasConversion(
                value => value.ToString()!.ToLowerInvariant(),
                stored => Enum.Parse<AttachmentProblem>(stored, true));
            entity.HasOne<StoredRecord>().WithMany().HasForeignKey(a => a.EntityId);
            entity.HasIndex(a => a.EntityId);
            entity.HasIndex(a => a.Digest);
            entity.HasIndex(a => a.OwnerId).HasFilter("state = 'quarantined'");
        });
        modelBuilder.Entity<StoredBlob>(entity =>
        {
            entity.ToTable("blob");
            entity.HasKey(b => b.Digest);
            entity.Property(b => b.Digest).HasMaxLength(64).IsFixedLength();
            entity.Property(b => b.ContentType).HasMaxLength(50);
        });
        modelBuilder.Entity<StoredUpload>(entity =>
        {
            entity.ToTable("upload");
            entity.HasKey(u => u.Id);
            entity.Property(u => u.Id).ValueGeneratedNever();
            entity.HasOne<StoredAttachment>().WithOne().HasForeignKey<StoredUpload>(u => u.AttachmentId)
                .OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<StoredFileSettings>(entity =>
        {
            entity.ToTable("file_settings");
            entity.HasKey(s => s.OwnerId);
            entity.Property(s => s.OwnerId).ValueGeneratedNever();
        });
    }
}
