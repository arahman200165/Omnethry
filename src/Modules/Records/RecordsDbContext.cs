using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public sealed class RecordsDbContext(DbContextOptions<RecordsDbContext> options) : DbContext(options)
{
    public const string Schema = "records";

    public DbSet<StoredRecord> Records => Set<StoredRecord>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<StoredRecord>(entity =>
        {
            entity.ToTable("entity", table => table.HasCheckConstraint(
                "ck_entity_sensitivity", "sensitivity IN ('ordinary', 'private', 'restricted')"));
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property(r => r.Kind).HasMaxLength(100);
            entity.Property(r => r.Title).HasMaxLength(StoredRecord.TitleLength);
            entity.Property(r => r.Sensitivity).HasMaxLength(20).HasConversion(
                value => value.ToString().ToLowerInvariant(),
                stored => Enum.Parse<Sensitivity>(stored, true));
            entity.HasIndex(r => new { r.OwnerId, r.Kind });
        });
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
