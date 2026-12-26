using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

public static class IdentityModule
{
    public static readonly ModuleManifest Manifest = new("identity")
    {
        DependsOn = [new("operations")],
        Schema = IdentityStoreContext.Schema,
        Commands =
        [
            UpdatePreferences.Name, CompleteSetup.Name, ConfirmRecoveryCodes.Name, LockSession.Name,
            RevokeSession.Name, RevokeAllSessions.Name,
        ],
    };

    public static IServiceCollection AddIdentityModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<IdentityStoreContext>(IdentityStoreContext.Schema);

        // OWASP's figure for PBKDF2 with SHA-512. Older hashes are upgraded at the next sign-in.
        services.Configure<PasswordHasherOptions>(options => options.IterationCount = 210_000);
        services.AddIdentityCore<OwnerAccount>(options =>
            {
                options.Password.RequiredLength = 8;
                options.Password.RequiredUniqueChars = 1;
                options.Password.RequireDigit = false;
                options.Password.RequireLowercase = false;
                options.Password.RequireUppercase = false;
                options.Password.RequireNonAlphanumeric = false;
            })
            .AddUserStore<OwnerStore>()
            .AddPasswordValidator<GuessablePasswordValidator>();

        services.AddScoped<Sessions>();
        services.AddScoped<SecurityLog>();
        services.AddScoped<PreferencesQuery>();
        services.AddScoped<PreferencesWriter>();
        services.AddScoped<HostCodes>();
        services.AddScoped<Throttle>();
        services.AddScoped(provider => new OwnerService(
            provider.GetRequiredService<IdentityStoreContext>(),
            provider.GetRequiredService<UserManager<OwnerAccount>>(),
            provider.GetRequiredService<Sessions>(),
            provider.GetRequiredService<HostCodes>(),
            provider.GetRequiredService<Throttle>(),
            provider.GetRequiredService<SecurityLog>(),
            provider.GetRequiredService<IUnitOfWork>(),
            provider.GetRequiredService<IClock>()));

        services.AddScoped<ICommandHandler, UpdatePreferences>();
        services.AddScoped<ICommandHandler, CompleteSetup>();
        services.AddScoped<ICommandHandler, ConfirmRecoveryCodes>();
        services.AddScoped<ICommandHandler, LockSession>();
        services.AddScoped<ICommandHandler, RevokeSession>();
        services.AddScoped<ICommandHandler, RevokeAllSessions>();
        services.AddScoped<IRetentionTask, IdentityRetention>();
        return services;
    }
}

internal sealed class IdentityRetention(IdentityStoreContext database, IClock clock) : IRetentionTask
{
    private static readonly Duration AuditHorizon = Duration.FromDays(180);

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var auditCutoff = now - AuditHorizon;
        var idleCutoff = now - Sessions.SlidingExpiry;
        await database.SecurityEvents.Where(e => e.OccurredAt < auditCutoff).ExecuteDeleteAsync(cancellationToken);
        await database.Sessions.Where(s => s.ExpiresAt <= now || s.LastActiveAt <= idleCutoff)
            .ExecuteDeleteAsync(cancellationToken);
        await database.HostCodes.Where(c => c.ExpiresAt <= now).ExecuteDeleteAsync(cancellationToken);
    }
}
