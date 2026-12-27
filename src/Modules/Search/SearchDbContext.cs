using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using NodaTime;
using NpgsqlTypes;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Search;

/// <summary>One record as search sees it. There are two tables of these, so one can be rebuilt.</summary>
internal abstract class IndexRow
{
    public Guid RecordId { get; init; }

    public Guid OwnerId { get; init; }

    public required string Kind { get; init; }

    public required string Sensitivity { get; init; }

    public Instant CreatedAt { get; init; }

    public Instant UpdatedAt { get; init; }

    public bool Archived { get; init; }

    public bool Trashed { get; init; }

    public bool? InboxOpen { get; init; }

    public Instant? InboxAt { get; init; }

    public string? Source { get; init; }

    public required string Title { get; init; }

    public required string TitleWords { get; init; }

    /// <summary>The text as written, for showing where it matched.</summary>
    public required string Body { get; init; }

    public required string Words { get; init; }

    /// <summary>Every word of every kept version.</summary>
    public required string PastWords { get; init; }

    /// <summary>Those the record no longer says.</summary>
    public required string HistoryWords { get; init; }

    /// <summary>The newest kept version already counted in <see cref="PastWords"/>.</summary>
    public long HistoryVersion { get; init; }

    public required Guid[] TagIds { get; init; }

    /// <summary>The kinds of file the record has.</summary>
    public required string[] FileKinds { get; init; }

    public long Revision { get; init; }

    public string? Status { get; init; }

    /// <summary>1 to 4 for a priority, 5 for a task without one, 9 for what is not a task.</summary>
    public int Rank { get; init; }

    /// <summary>
    /// The largest number, or the last day, where there is none, so that sorting puts those last
    /// and can follow an index.
    /// </summary>
    public int Estimate { get; init; }

    public LocalDate Due { get; init; }

    public LocalDate Planned { get; init; }

    public Guid? ContainerId { get; init; }

    public int StepsDone { get; init; }

    public int StepsTotal { get; init; }

    public string? Note { get; init; }

    public required NpgsqlTsVector TitleVector { get; init; }

    public required NpgsqlTsVector TextVector { get; init; }

    /// <summary>Reduced to English word stems.</summary>
    public required NpgsqlTsVector StemVector { get; init; }
}

internal sealed class IndexRowA : IndexRow;

internal sealed class IndexRowB : IndexRow;

/// <summary>
/// The different words the records say, to find the ones a fragment is inside of. Looking through
/// them is far quicker than looking through everything written. There is a table for each of the
/// two index tables, and a word stays until that index is rebuilt.
/// </summary>
internal abstract class IndexWord
{
    public Guid OwnerId { get; init; }

    public required string Word { get; init; }
}

internal sealed class IndexWordA : IndexWord;

internal sealed class IndexWordB : IndexWord;

internal sealed class IndexedTag
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Path { get; init; }
}

/// <summary>Which table is read, and how far a rebuild of the other has come. There is one row.</summary>
internal sealed class IndexState
{
    public const string Idle = "idle";
    public const string Building = "building";
    public const string Failed = "failed";

    public int Id { get; init; } = 1;

    public required string Active { get; set; }

    public required string State { get; set; }

    public Guid RunId { get; set; }

    public Guid Cursor { get; set; }

    public long Done { get; set; }

    public Instant? BuiltAt { get; set; }
}

internal sealed class StoredView
{
    public const int NameLength = 100;

    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Name { get; set; }

    /// <summary>The query, filters and layout, as JSON.</summary>
    public required string Definition { get; set; }

    public required int DefinitionVersion { get; set; }

    public required long Revision { get; set; }

    public required Instant CreatedAt { get; init; }

    public required Instant UpdatedAt { get; set; }
}

public sealed class SearchDbContext(DbContextOptions<SearchDbContext> options) : DbContext(options)
{
    public const string Schema = "search";

    internal DbSet<IndexedTag> Tags => Set<IndexedTag>();

    internal DbSet<IndexState> State => Set<IndexState>();

    internal DbSet<StoredView> Views => Set<StoredView>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);

        // For matching inside words and for typing mistakes. A trusted extension, so the
        // migration role can add it without being a superuser.
        modelBuilder.HasPostgresExtension("pg_trgm");
        modelBuilder.Entity<IndexRowA>(entity => Configure(entity, "a"));
        modelBuilder.Entity<IndexRowB>(entity => Configure(entity, "b"));
        modelBuilder.Entity<IndexWordA>(entity => ConfigureWords(entity, "a"));
        modelBuilder.Entity<IndexWordB>(entity => ConfigureWords(entity, "b"));
        modelBuilder.Entity<IndexedTag>(entity =>
        {
            entity.ToTable("tag");
            entity.HasKey(t => t.Id);
            entity.Property(t => t.Id).ValueGeneratedNever();
        });
        modelBuilder.Entity<IndexState>(entity =>
        {
            entity.ToTable("index_state");
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Id).ValueGeneratedNever();
            entity.HasData(new IndexState { Id = 1, Active = "a", State = IndexState.Idle });
        });
        modelBuilder.Entity<StoredView>(entity =>
        {
            entity.ToTable("saved_view");
            entity.HasKey(v => v.Id);
            entity.Property(v => v.Id).ValueGeneratedNever();
            entity.Property(v => v.Name).HasMaxLength(StoredView.NameLength);
            entity.Property(v => v.Definition).HasColumnType("jsonb");
            entity.HasIndex(v => v.OwnerId);
        });
    }

    private static void ConfigureWords<TRow>(EntityTypeBuilder<TRow> entity, string table)
        where TRow : IndexWord
    {
        entity.ToTable($"word_{table}");
        entity.HasKey(w => new { w.OwnerId, w.Word });
        entity.HasIndex(w => w.Word).HasMethod("gin").HasOperators("gin_trgm_ops");
    }

    private static void Configure<TRow>(EntityTypeBuilder<TRow> entity, string table)
        where TRow : IndexRow
    {
        entity.ToTable($"document_{table}");
        entity.HasKey(r => r.RecordId);
        entity.Property(r => r.RecordId).ValueGeneratedNever();
        entity.HasIndex(r => new { r.OwnerId, r.UpdatedAt, r.RecordId });
        entity.HasIndex(r => new { r.OwnerId, r.CreatedAt, r.RecordId });

        // Two indexes on one column: one for how a title begins, one for typing mistakes.
        entity.HasIndex(r => r.TitleWords, $"title_start_{table}")
            .HasDatabaseName($"ix_document_{table}_title_start").HasOperators("text_pattern_ops");
        entity.HasIndex(r => r.TitleWords, $"title_near_{table}")
            .HasDatabaseName($"ix_document_{table}_title_near").HasMethod("gin").HasOperators("gin_trgm_ops");
        entity.HasIndex(r => r.Words).HasMethod("gin").HasOperators("gin_trgm_ops");
        entity.HasIndex(r => r.HistoryWords).HasMethod("gin").HasOperators("gin_trgm_ops");
        entity.HasIndex(r => r.TagIds).HasMethod("gin");
        entity.Property(r => r.FileKinds).HasDefaultValueSql("'{}'::text[]");
        entity.HasIndex(r => r.FileKinds).HasMethod("gin");
        entity.HasIndex(r => r.TitleVector).HasMethod("gin");
        entity.HasIndex(r => r.TextVector).HasMethod("gin");
        entity.HasIndex(r => r.StemVector).HasMethod("gin");
        entity.Property(r => r.Rank).HasDefaultValue(9);
        entity.Property(r => r.Estimate).HasDefaultValue(int.MaxValue);
        entity.Property(r => r.Due).HasDefaultValueSql("'9999-12-31'");
        entity.Property(r => r.Planned).HasDefaultValueSql("'9999-12-31'");

        // The order tasks are listed in.
        entity.HasIndex(r => new { r.OwnerId, r.Rank, r.Estimate, r.Planned, r.RecordId });
        entity.HasIndex(r => r.ContainerId);
        // The few projects among everything, which filtered searches and task lists look up.
        entity.HasIndex(r => new { r.OwnerId, r.RecordId }, $"projects_{table}")
            .HasDatabaseName($"ix_document_{table}_projects").HasFilter("kind = 'project'");
    }
}

/// <summary>Used only by <c>dotnet ef</c>; never connects when adding a migration.</summary>
internal sealed class SearchDesignTimeFactory : IDesignTimeDbContextFactory<SearchDbContext>
{
    public SearchDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<SearchDbContext>();
        options.UseModuleDatabase("Host=127.0.0.1;Database=design", SearchDbContext.Schema);
        return new SearchDbContext(options.Options);
    }
}
