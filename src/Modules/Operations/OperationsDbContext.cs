using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Operations;

public sealed class OperationsDbContext(DbContextOptions<OperationsDbContext> options) : DbContext(options)
{
    public const string Schema = "operations";

    public DbSet<Installation> Installations => Set<Installation>();

    public DbSet<StoredReceipt> Receipts => Set<StoredReceipt>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<Installation>(entity =>
        {
            entity.ToTable("installation", table => table.HasCheckConstraint("ck_installation_singleton", "singleton"));
            entity.Property(i => i.Id).ValueGeneratedNever();
            entity.Property(i => i.Singleton);
            entity.HasIndex(i => i.Singleton).IsUnique();
        });
        modelBuilder.Entity<StoredReceipt>(entity =>
        {
            entity.ToTable("command_receipt");
            entity.HasKey(r => r.CommandId);
            entity.Property(r => r.CommandId).ValueGeneratedNever();
            entity.HasIndex(r => r.RecordedAt);
        });
    }
}

/// <summary>Used only by <c>dotnet ef</c>; never connects when adding a migration.</summary>
internal sealed class OperationsDesignTimeFactory : IDesignTimeDbContextFactory<OperationsDbContext>
{
    public OperationsDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<OperationsDbContext>();
        options.UseModuleDatabase("Host=127.0.0.1;Database=design", OperationsDbContext.Schema);
        return new OperationsDbContext(options.Options);
    }
}
