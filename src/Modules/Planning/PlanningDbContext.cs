using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Modules.Planning;

public sealed class PlanningDbContext(DbContextOptions<PlanningDbContext> options) : DbContext(options)
{
    public const string Schema = "planning";

    public DbSet<StoredTask> Tasks => Set<StoredTask>();

    public DbSet<StoredChecklistItem> ChecklistItems => Set<StoredChecklistItem>();

    public DbSet<StoredProject> Projects => Set<StoredProject>();

    public DbSet<StoredProjectItem> ProjectItems => Set<StoredProjectItem>();

    public DbSet<StoredStatusChange> StatusChanges => Set<StoredStatusChange>();

    public DbSet<StoredCommitment> Commitments => Set<StoredCommitment>();

    public DbSet<StoredWorkWeek> WorkWeeks => Set<StoredWorkWeek>();

    public DbSet<StoredReminder> Reminders => Set<StoredReminder>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.Entity<StoredTask>(entity =>
        {
            entity.ToTable("task", table =>
            {
                table.HasCheckConstraint("ck_task_state", "state IN ('open', 'doing', 'waiting', 'done', 'cancelled')");
                table.HasCheckConstraint("ck_task_priority", "priority BETWEEN 1 AND 4");
                table.HasCheckConstraint("ck_task_estimate", "estimate_minutes >= 0");
                table.HasCheckConstraint("ck_task_waiting", "state <> 'waiting' OR waiting_reason IS NOT NULL");
                table.HasCheckConstraint(
                    "ck_task_due_time",
                    "(due_time IS NULL) = (due_zone IS NULL) AND (due_time IS NULL) = (due_at IS NULL) " +
                    "AND (due_time IS NULL OR due IS NOT NULL)");
            });
            entity.HasKey(t => t.EntityId);
            entity.Property(t => t.EntityId).ValueGeneratedNever();
            entity.Property(t => t.State).HasMaxLength(20)
                .HasConversion(state => StateNames.Of(state), stored => Enum.Parse<TaskState>(stored, true));
            entity.Property(t => t.WaitingReason).HasMaxLength(StoredTask.ReasonLength);
            entity.Property(t => t.DueZone).HasMaxLength(64);
            entity.HasIndex(t => new { t.OwnerId, t.Due });
            entity.HasIndex(t => new { t.OwnerId, t.Planned });
        });
        modelBuilder.Entity<StoredChecklistItem>(entity =>
        {
            entity.ToTable("checklist_item");
            entity.HasKey(i => i.Id);
            entity.Property(i => i.Id).ValueGeneratedNever();
            entity.Property(i => i.Text).HasMaxLength(StoredChecklistItem.TextLength);
            entity.HasOne<StoredTask>().WithMany().HasForeignKey(i => i.EntityId);
            entity.HasIndex(i => new { i.EntityId, i.Position });
        });
        modelBuilder.Entity<StoredProject>(entity =>
        {
            entity.ToTable("project", table => table.HasCheckConstraint(
                "ck_project_state", "state IN ('active', 'onHold', 'completed', 'cancelled')"));
            entity.HasKey(p => p.EntityId);
            entity.Property(p => p.EntityId).ValueGeneratedNever();
            entity.Property(p => p.State).HasMaxLength(20)
                .HasConversion(state => StateNames.Of(state), stored => Enum.Parse<ProjectState>(stored, true));
            entity.Property(p => p.Outcome).HasMaxLength(StoredProject.OutcomeLength);
        });
        modelBuilder.Entity<StoredProjectItem>(entity =>
        {
            entity.ToTable("project_item");
            entity.HasKey(i => i.RecordId);
            entity.Property(i => i.RecordId).ValueGeneratedNever();
            entity.HasOne<StoredProject>().WithMany().HasForeignKey(i => i.ProjectId);
            entity.HasIndex(i => new { i.ProjectId, i.Position });
        });
        modelBuilder.Entity<StoredStatusChange>(entity =>
        {
            entity.ToTable("status_change");
            entity.HasKey(c => c.Id);
            entity.Property(c => c.Id).ValueGeneratedNever();
            entity.Property(c => c.FromState).HasMaxLength(20);
            entity.Property(c => c.ToState).HasMaxLength(20);
            entity.HasIndex(c => new { c.OwnerId, c.At });
            entity.HasIndex(c => c.EntityId);
        });
        modelBuilder.Entity<StoredCommitment>(entity =>
        {
            entity.ToTable("commitment", table => table.HasCheckConstraint("ck_commitment_slot", "slot BETWEEN 0 AND 2"));
            entity.HasKey(c => new { c.OwnerId, c.Date, c.RecordId });
            entity.HasIndex(c => new { c.OwnerId, c.Date, c.Slot }).IsUnique();
        });
        modelBuilder.Entity<StoredWorkWeek>(entity =>
        {
            entity.ToTable("work_week");
            entity.HasKey(w => w.OwnerId);
            entity.Property(w => w.OwnerId).ValueGeneratedNever();
        });
        modelBuilder.Entity<StoredReminder>(entity =>
        {
            entity.ToTable("reminder", table => table.HasCheckConstraint(
                "ck_reminder_when",
                "(at IS NULL) <> (days_before IS NULL) AND (days_before IS NULL) = (minutes_before IS NULL)"));
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property(r => r.AtZone).HasMaxLength(64);
            entity.HasIndex(r => r.OwnerId);
            entity.HasIndex(r => r.RecordId);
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
