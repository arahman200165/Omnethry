using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Operations;

public sealed class OperationsDbContext(DbContextOptions<OperationsDbContext> options) : DbContext(options)
{
    public const string Schema = "operations";

    public DbSet<Installation> Installations => Set<Installation>();

    public DbSet<StoredReceipt> Receipts => Set<StoredReceipt>();

    public DbSet<StoredEvent> Events => Set<StoredEvent>();

    public DbSet<StoredJob> Jobs => Set<StoredJob>();

    public DbSet<LanListenerSetting> LanListeners => Set<LanListenerSetting>();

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
        modelBuilder.Entity<LanListenerSetting>(entity =>
        {
            entity.ToTable("lan_listener", table => table.HasCheckConstraint("ck_lan_listener_singleton", "singleton"));
            entity.HasKey(l => l.Singleton);
            entity.Property(l => l.Singleton).ValueGeneratedNever();
            entity.Property(l => l.Address).HasMaxLength(45);
        });
        modelBuilder.Entity<StoredReceipt>(entity =>
        {
            entity.ToTable("command_receipt");
            entity.HasKey(r => new { r.Epoch, r.OwnerId, r.DeviceId, r.CommandId });
            entity.HasIndex(r => r.RecordedAt);
            entity.Property(r => r.Items).HasColumnType("jsonb");
        });
        modelBuilder.Entity<StoredEvent>(entity =>
        {
            entity.ToTable("event");
            entity.HasKey(e => e.EventId);
            entity.Property(e => e.EventId).ValueGeneratedNever();
            entity.Property(e => e.Kind).HasMaxLength(100);
            entity.Property(e => e.SubjectKind).HasMaxLength(50);
            entity.Property(e => e.Action).HasMaxLength(100);
            entity.HasIndex(e => new { e.SubjectId, e.Revision });
            entity.HasIndex(e => new { e.OwnerId, e.OccurredAt, e.EventId });
            entity.HasIndex(e => e.RecordedAt);
        });
        modelBuilder.Entity<StoredJob>(entity =>
        {
            entity.ToTable("job");
            entity.HasKey(j => j.Id);
            entity.Property(j => j.Id).ValueGeneratedNever();
            entity.Property(j => j.Kind).HasMaxLength(100);
            entity.Property(j => j.State).HasMaxLength(20);
            entity.Property(j => j.Payload).HasColumnType("jsonb");
            entity.HasIndex(j => j.EffectKey).IsUnique();

            // Only unfinished work is searched for, however much history there is.
            entity.HasIndex(j => j.NextTryAt).HasFilter("state IN ('pending', 'running')");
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
