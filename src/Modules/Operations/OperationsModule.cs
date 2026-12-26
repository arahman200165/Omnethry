using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

public static class OperationsModule
{
    public static IServiceCollection AddOperationsModule(this IServiceCollection services)
    {
        services.AddModuleDbContext<OperationsDbContext>(OperationsDbContext.Schema);
        services.AddScoped<IModuleSeeder, InstallationSeeder>();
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

        installations.Add(new Installation { Id = OpaqueId.New(), CreatedAt = clock.GetCurrentInstant() });
        await context.SaveChangesAsync(cancellationToken);
    }
}
