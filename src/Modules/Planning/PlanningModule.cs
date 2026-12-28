using Microsoft.Extensions.DependencyInjection;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

public static class PlanningModule
{
    public const string TaskKind = "task";
    public const string ProjectKind = "project";

    /// <summary>The records' owner's kind that planning can also give a project and a due date.</summary>
    public const string CaptureKind = "capture";

    public static readonly ModuleManifest Manifest = new("planning")
    {
        DependsOn = [new("records")],
        Schema = PlanningDbContext.Schema,
        RecordKinds =
        [
            new(TaskKind, Sensitivity.Ordinary) { HasText = true },
            new(ProjectKind, Sensitivity.Ordinary) { HasText = true },
        ],
        Commands =
        [
            CreateTask.Name, UpdateTask.Name, SetTaskStatus.Name, CompleteTask.Name, CancelTask.Name,
            ReopenTask.Name, AddChecklistItem.Name, ChangeChecklistItem.Name, RemoveChecklistItem.Name,
            MoveChecklistItem.Name, BulkTasks.Name, CreateProject.Name, UpdateProject.Name, SetProjectStatus.Name,
            PutProjectAway.Name, AssignProject.Name, MoveProjectItem.Name, PinCommitment.Name,
            UnpinCommitment.Name, SetWorkingHours.Name, AddReminder.Name, RemoveReminder.Name,
            DismissReminder.Name, SnoozeReminder.Name,
        ],
    };

    public static IServiceCollection AddPlanningModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<PlanningDbContext>(PlanningDbContext.Schema);
        services.AddScoped<IRecordKindExtension, TaskRecords>();
        services.AddScoped<ILifecycleGuard, ProjectGuard>();
        services.AddScoped<IRecordContainment, ProjectContainment>();
        services.AddScoped<IRecordPurge, PlanningPurge>();
        services.AddScoped<ICaptureExtension, CapturePlanning>();
        services.AddScoped<ISearchContributor, PlanningFacets>();
        services.AddScoped<Planner>();
        services.AddScoped<ProjectEnding>();
        services.AddScoped<PlanningQueries>();
        services.AddScoped<TodayQueries>();
        services.AddScoped<ReminderBook>();
        services.AddScoped<ILifecycleObserver>(provider => provider.GetRequiredService<ReminderBook>());
        services.AddScoped<ICommandHandler, CreateTask>();
        services.AddScoped<ICommandHandler, UpdateTask>();
        services.AddScoped<ICommandHandler, SetTaskStatus>();
        services.AddScoped<ICommandHandler, CompleteTask>();
        services.AddScoped<ICommandHandler, CancelTask>();
        services.AddScoped<ICommandHandler, ReopenTask>();
        services.AddScoped<ICommandHandler, AddChecklistItem>();
        services.AddScoped<ICommandHandler, ChangeChecklistItem>();
        services.AddScoped<ICommandHandler, RemoveChecklistItem>();
        services.AddScoped<ICommandHandler, MoveChecklistItem>();
        services.AddScoped<ICommandHandler, BulkTasks>();
        services.AddScoped<ICommandHandler, CreateProject>();
        services.AddScoped<ICommandHandler, UpdateProject>();
        services.AddScoped<ICommandHandler, SetProjectStatus>();
        services.AddScoped<ICommandHandler, PutProjectAway>();
        services.AddScoped<ICommandHandler, AssignProject>();
        services.AddScoped<ICommandHandler, MoveProjectItem>();
        services.AddScoped<ICommandHandler, PinCommitment>();
        services.AddScoped<ICommandHandler, UnpinCommitment>();
        services.AddScoped<ICommandHandler, SetWorkingHours>();
        services.AddScoped<ICommandHandler, AddReminder>();
        services.AddScoped<ICommandHandler, RemoveReminder>();
        services.AddScoped<ICommandHandler, DismissReminder>();
        services.AddScoped<ICommandHandler, SnoozeReminder>();
        return services;
    }
}
