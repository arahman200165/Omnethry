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
            RevokeSession.Name, RevokeAllSessions.Name, RenameDevice.Name, RevokeDevice.Name, SetShortcuts.Name,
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

        services.AddScoped<CredentialGate>();
        services.AddScoped(provider => new Sessions(
            provider.GetRequiredService<IdentityStoreContext>(),
            provider.GetRequiredService<CredentialGate>(),
            provider.GetRequiredService<IChangeNotices>(),
            provider.GetRequiredService<IUnitOfWork>(),
            provider.GetRequiredService<IClock>()));
        services.AddScoped(provider => new DeviceRegistry(
            provider.GetRequiredService<IdentityStoreContext>(),
            provider.GetRequiredService<CredentialGate>(),
            provider.GetRequiredService<IChangeNotices>(),
            provider.GetRequiredService<IUnitOfWork>(),
            provider.GetRequiredService<IClock>()));
        services.AddScoped(provider => new PairingService(
            provider.GetRequiredService<IdentityStoreContext>(),
            provider.GetRequiredService<DeviceRegistry>(),
            provider.GetRequiredService<HostCodes>(),
            provider.GetRequiredService<Throttle>(),
            provider.GetRequiredService<SecurityLog>(),
            provider.GetRequiredService<IUnitOfWork>(),
            provider.GetRequiredService<IClock>()));
        services.AddScoped<ICredentialCheck, CredentialCheck>();
        services.AddScoped<IApproval, Approval>();
        services.AddScoped<SecurityLog>();
        services.AddScoped<DraftKeys>();
        services.AddScoped<ISecurityAudit>(provider => provider.GetRequiredService<SecurityLog>());
        services.AddScoped<PreferencesQuery>();
        services.AddScoped<PreferencesWriter>();
        services.AddScoped(provider => new ShortcutQuery(provider.GetRequiredService<IdentityStoreContext>()));
        services.AddScoped<ICommandHandler, SetShortcuts>();
        services.AddScoped<IOwnerCalendar, OwnerCalendar>();
        services.AddScoped<IDeviceNames, DeviceNames>();
        services.AddScoped<HostCodes>();
        services.AddScoped<Throttle>();
        services.AddScoped(provider => new OwnerService(
            provider.GetRequiredService<IdentityStoreContext>(),
            provider.GetRequiredService<UserManager<OwnerAccount>>(),
            provider.GetRequiredService<Sessions>(),
            provider.GetRequiredService<DeviceRegistry>(),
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
        services.AddScoped<ICommandHandler, RenameDevice>();
        services.AddScoped<ICommandHandler, RevokeDevice>();
        services.AddScoped<IRetentionTask, IdentityRetention>();
        return services;
    }
}

internal sealed class DeviceNames(IdentityStoreContext database) : IDeviceNames
{
    public async Task<IReadOnlyDictionary<Guid, string>> NamesAsync(Guid ownerId, CancellationToken cancellationToken) =>
        await database.DeviceNames.AsNoTracking().Where(d => d.OwnerId == ownerId)
            .ToDictionaryAsync(d => d.DeviceId, d => d.Label, cancellationToken);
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
        var lostSince = now - DeviceRegistry.IdleExpiry;
        await database.Devices.Where(d => d.LastContactAt <= lostSince).ExecuteDeleteAsync(cancellationToken);
    }
}
