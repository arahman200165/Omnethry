using Microsoft.Extensions.DependencyInjection;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public static class RecordsModule
{
    public static readonly ModuleManifest Manifest = new("records")
    {
        DependsOn = [new("operations")],
        Schema = RecordsDbContext.Schema,
        Commands =
        [
            ArchiveRecord.Name, UnarchiveRecord.Name, TrashRecord.Name, RestoreRecord.Name, SetRecordSensitivity.Name,
        ],
        Events = RecordEvents.All,
    };

    public static IServiceCollection AddRecordsModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<RecordsDbContext>(RecordsDbContext.Schema);
        services.AddScoped<RecordRegistry>();
        services.AddScoped<IRecordRegistry>(provider => provider.GetRequiredService<RecordRegistry>());
        services.AddScoped<ICommandHandler, ArchiveRecord>();
        services.AddScoped<ICommandHandler, UnarchiveRecord>();
        services.AddScoped<ICommandHandler, TrashRecord>();
        services.AddScoped<ICommandHandler, RestoreRecord>();
        services.AddScoped<ICommandHandler, SetRecordSensitivity>();
        return services;
    }
}
