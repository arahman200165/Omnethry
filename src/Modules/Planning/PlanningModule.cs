using Microsoft.Extensions.DependencyInjection;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

public static class PlanningModule
{
    public const string TaskKind = "task";

    public static readonly ModuleManifest Manifest = new("planning")
    {
        DependsOn = [new("records")],
        Schema = PlanningDbContext.Schema,
        RecordKinds = [new(TaskKind, Sensitivity.Ordinary)],
    };

    public static IServiceCollection AddPlanningModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<PlanningDbContext>(PlanningDbContext.Schema);
        services.AddScoped<IRecordKindExtension, TaskRecords>();
        return services;
    }
}
