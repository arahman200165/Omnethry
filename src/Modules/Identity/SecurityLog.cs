using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

public sealed record SecurityEventView(Guid Id, string Type, string Actor, DateTimeOffset OccurredAt, string? Client);

public static class SecurityEventTypes
{
    public const string SetupCodeIssued = "host.setup_code_issued";
    public const string ResetCodeIssued = "host.reset_code_issued";
    public const string Claimed = "owner.claimed";
    public const string SignedIn = "sign_in.succeeded";
    public const string SignInFailed = "sign_in.failed";
    public const string SignedOut = "session.signed_out";
    public const string SessionLocked = "session.locked";
    public const string SessionRevoked = "session.revoked";
    public const string AllSessionsRevoked = "sessions.revoked_all";
    public const string PasswordChanged = "password.changed";
    public const string PasswordRecovered = "password.recovered";
    public const string RecoveryCodesGenerated = "recovery_codes.generated";
    public const string PairingInvited = "pairing.invited";
    public const string DevicePaired = "device.paired";
    public const string DeviceRevoked = "device.revoked";
    public const string DeviceUnpairedItself = "device.unpaired_itself";
    public const string DevicesUnpaired = "devices.unpaired_all";
    public const string DeviceRenewalRefused = "device.renewal_refused";
    public const string ProtectedOpened = "protected.opened";
    public const string FingerprintAdded = "device.fingerprint_added";
}

public sealed class SecurityLog : ISecurityAudit
{
    public const string Owner = "owner";
    public const string Anonymous = "anonymous";
    public const string HostConsole = "host_console";

    private readonly IdentityStoreContext database;
    private readonly IClock clock;

    public SecurityLog(IdentityStoreContext database, IClock clock)
    {
        this.database = database;
        this.clock = clock;
    }

    public async Task<IReadOnlyList<SecurityEventView>> RecentAsync(int count, CancellationToken cancellationToken) =>
        [.. (await database.SecurityEvents.AsNoTracking()
            .OrderByDescending(e => e.OccurredAt).ThenByDescending(e => e.Id)
            .Take(count)
            .ToListAsync(cancellationToken))
            .Select(e => new SecurityEventView(
                e.Id, e.Type, e.Actor, e.OccurredAt.ToDateTimeOffset(), e.ClientLabel))];

    async Task ISecurityAudit.RecordAsync(string type, CommandContext context, CancellationToken cancellationToken)
    {
        var label = context.FromPairedDevice
            ? await database.Devices.Where(d => d.Id == context.DeviceId).Select(d => d.Label)
                .SingleOrDefaultAsync(cancellationToken)
            : null;
        await RecordAsync(type, Owner, context.SessionId, label, cancellationToken);
    }

    internal async Task RecordAsync(
        string type, string actor, Guid? sessionId, string? clientLabel, CancellationToken cancellationToken)
    {
        clientLabel ??= sessionId is null
            ? null
            : await database.Sessions.Where(s => s.Id == sessionId).Select(s => s.ClientLabel)
                .SingleOrDefaultAsync(cancellationToken);
        database.SecurityEvents.Add(new SecurityEvent
        {
            Id = OpaqueId.New(),
            OccurredAt = clock.GetCurrentInstant(),
            Type = type,
            Actor = actor,
            SessionId = sessionId,
            ClientLabel = clientLabel,
        });
        await database.SaveChangesAsync(cancellationToken);
    }
}
