using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using NodaTime;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

public static class OperationsModule
{
    public static readonly ModuleManifest Manifest = new("operations")
    {
        Schema = OperationsDbContext.Schema,
        Jobs = [ChangeNotices.JobKind],
        Commands = [EnableLan.Name, DisableLan.Name],
        Subscribers = [RecordChangeRelay.SubscriberName],
    };

    public static IServiceCollection AddOperationsModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<OperationsDbContext>(OperationsDbContext.Schema);
        services.AddScoped<IModuleSeeder, InstallationSeeder>();
        services.AddScoped<HostEpoch>();
        services.AddScoped<IInstallationIdentity>(provider => provider.GetRequiredService<HostEpoch>());
        services.AddScoped<CommandDispatcher>();
        services.AddScoped<ChangeScope>();
        services.AddScoped<IEventLog, EventLog>();
        services.AddScoped<IHistory, HistoryReader>();
        services.AddScoped<IOutbox, Outbox>();
        services.AddScoped<JobRunner>();
        services.AddScoped<JobQuery>();
        services.AddScoped<IChangeNotices, ChangeNotices>();
        services.AddSingleton<JobSignal>();
        services.AddSingleton<ChangeHub>();
        services.AddSingleton<LanSignal>();
        services.AddScoped<LanSettings>();
        services.AddScoped<ICommandHandler, EnableLan>();
        services.AddScoped<ICommandHandler, DisableLan>();
        services.TryAddSingleton<IFaultPoints, NoFaults>();
        services.AddScoped<IJobHandler, PublishChange>();
        services.AddScoped<IEventSubscriber, RecordChangeRelay>();
        services.AddScoped<IRetentionTask, ReceiptRetention>();
        services.AddScoped<IRetentionTask, JobRetention>();
        services.AddScoped<IRecordPurge, OperationsPurge>();
        return services;
    }
}

internal sealed class InstallationSeeder(IClock clock) : IModuleSeeder
{
    public Type ContextType => typeof(OperationsDbContext);

    public async Task SeedAsync(DbContext context, CancellationToken cancellationToken)
    {
        var installations = context.Set<Installation>();
        if (await installations.AnyAsync(cancellationToken))
        {
            return;
        }

        installations.Add(new Installation
        {
            Id = OpaqueId.New(),
            CreatedAt = clock.GetCurrentInstant(),
            Epoch = Guid.NewGuid(),
        });
        await context.SaveChangesAsync(cancellationToken);
    }
}
