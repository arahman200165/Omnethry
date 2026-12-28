using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public sealed class RecordsDbContext(DbContextOptions<RecordsDbContext> options) : DbContext(options)
{
    public const string Schema = "records";

    public DbSet<StoredRecord> Records => Set<StoredRecord>();

    public DbSet<StoredCapture> Captures => Set<StoredCapture>();

    public DbSet<InboxEntry> InboxEntries => Set<InboxEntry>();

    public DbSet<StoredNote> Notes => Set<StoredNote>();

    public DbSet<StoredNoteRevision> NoteRevisions => Set<StoredNoteRevision>();

    public DbSet<StoredRelation> Relations => Set<StoredRelation>();

    public DbSet<StoredTag> Tags => Set<StoredTag>();

    public DbSet<StoredTagMembership> TagMemberships => Set<StoredTagMembership>();

    public DbSet<StoredLens> Lenses => Set<StoredLens>();

    public DbSet<StoredLinkLabel> LinkLabels => Set<StoredLinkLabel>();

    public DbSet<StoredTombstone> Tombstones => Set<StoredTombstone>();

    public DbSet<StoredAttachment> Attachments => Set<StoredAttachment>();

    public DbSet<StoredBlob> Blobs => Set<StoredBlob>();

    public DbSet<StoredUpload> Uploads => Set<StoredUpload>();

    public DbSet<StoredFileSettings> FileSettings => Set<StoredFileSettings>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<StoredRecord>(entity =>
        {
            entity.ToTable("entity", table =>
            {
                table.HasCheckConstraint(
                    "ck_entity_sensitivity", "sensitivity IN ('ordinary', 'private', 'restricted')");
                table.HasCheckConstraint(
                    "ck_entity_own_sensitivity", "own_sensitivity IN ('ordinary', 'private', 'restricted')");
            });
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property(r => r.Kind).HasMaxLength(100);
            entity.Property(r => r.Title).HasMaxLength(StoredRecord.TitleLength);
            entity.Property(r => r.Sensitivity).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<Sensitivity>(stored, true));
            entity.Property(r => r.OwnSensitivity).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<Sensitivity>(stored, true));
            entity.HasIndex(r => new { r.OwnerId, r.Kind });
            // Read by everything that has to leave protected records out.
            entity.HasIndex(r => r.OwnerId, "ix_entity_restricted").HasFilter("sensitivity = 'restricted'")
                .HasDatabaseName("ix_entity_restricted");
            entity.HasIndex(r => new { r.OwnerId, r.CreatedAt, r.Id });
        });
        modelBuilder.Entity<StoredTombstone>(entity =>
        {
            entity.ToTable("tombstone");
            entity.HasKey(t => t.Id);
            entity.Property(t => t.Id).ValueGeneratedNever();
            entity.Property(t => t.Kind).HasMaxLength(100);
            entity.HasIndex(t => t.OwnerId).HasFilter("restricted");
        });
        modelBuilder.Entity<StoredCapture>(entity =>
        {
            entity.ToTable("capture", table => table.HasCheckConstraint(
                "ck_capture_source", "source IN ('web', 'android', 'androidshare')"));
            entity.HasKey(c => c.EntityId);
            entity.Property(c => c.EntityId).ValueGeneratedNever();
            entity.Property(c => c.Text).HasMaxLength(StoredCapture.TextLength);
            entity.Property(c => c.Source).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<CaptureSource>(stored, true));
            entity.Property(c => c.SourceTitle).HasMaxLength(StoredRecord.TitleLength);
            entity.Property(c => c.SourceApp).HasMaxLength(StoredCapture.SourceAppLength);
            entity.HasOne<StoredRecord>().WithOne().HasForeignKey<StoredCapture>(c => c.EntityId);
        });
        modelBuilder.Entity<InboxEntry>(entity =>
        {
            entity.ToTable("inbox_entry");
            entity.HasKey(e => e.EntityId);
            entity.Property(e => e.EntityId).ValueGeneratedNever();
            entity.HasOne<StoredRecord>().WithOne().HasForeignKey<InboxEntry>(e => e.EntityId);

            // Only open entries are listed, however much has been filed.
            entity.HasIndex(e => new { e.OwnerId, e.SurfacedAt, e.EntityId }).HasFilter("filed_at IS NULL");
        });
        KnowledgeModel.Configure(modelBuilder);
        FileModel.Configure(modelBuilder);
    }
}

/// <summary>Used only by <c>dotnet ef</c>; never connects when adding a migration.</summary>
internal sealed class RecordsDesignTimeFactory : IDesignTimeDbContextFactory<RecordsDbContext>
{
    public RecordsDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<RecordsDbContext>();
        options.UseModuleDatabase("Host=127.0.0.1;Database=design", RecordsDbContext.Schema);
        return new RecordsDbContext(options.Options);
    }
}
