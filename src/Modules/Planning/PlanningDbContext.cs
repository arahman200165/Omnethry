using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Planning;

public sealed class PlanningDbContext(DbContextOptions<PlanningDbContext> options) : DbContext(options)
{
    public const string Schema = "planning";

    public DbSet<StoredTask> Tasks => Set<StoredTask>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<StoredTask>(entity =>
        {
            entity.ToTable("task", table => table.HasCheckConstraint("ck_task_state", "state IN ('open')"));
            entity.HasKey(t => t.EntityId);
            entity.Property(t => t.EntityId).ValueGeneratedNever();
            entity.Property(t => t.State).HasMaxLength(20);
        });
    }
}

/// <summary>Used only by <c>dotnet ef</c>; never connects when adding a migration.</summary>
internal sealed class PlanningDesignTimeFactory : IDesignTimeDbContextFactory<PlanningDbContext>
{
    public PlanningDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<PlanningDbContext>();
        options.UseModuleDatabase("Host=127.0.0.1;Database=design", PlanningDbContext.Schema);
        return new PlanningDbContext(options.Options);
    }
}
