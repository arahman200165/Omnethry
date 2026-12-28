using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <param name="ProtectedUntil">Until when protected records are open, or none when they are closed.</param>
public sealed record DeviceState(Guid DeviceId, Guid OwnerId, Instant? ProtectedUntil = null);

/// <param name="PendingCaptures">Captures the device had not sent when it last said, if it has.</param>
public sealed record DeviceSummary(
    Guid Id, string Label, DateTimeOffset PairedAt, DateTimeOffset LastContactAt, bool Current,
    int? PendingCaptures = null, DateTimeOffset? PendingReportedAt = null);

/// <summary>The paired phones and tablets. Removing one takes effect on its next request.</summary>
public sealed class DeviceRegistry
{
    /// <summary>A device that has not reached the host for this long has to be paired again.</summary>
    public static readonly Duration IdleExpiry = Duration.FromDays(90);

    public const int LongestLabel = 60;

    private static readonly Duration ChallengeWindow = Duration.FromMinutes(2);

    private const int MostPendingCaptures = 100_000;

    /// <summary>Last contact is shown in days and hours, so it need not be written every time.</summary>
    private static readonly Duration ContactResolution = Duration.FromMinutes(1);

    private readonly IdentityStoreContext database;
    private readonly CredentialGate gate;
    private readonly IChangeNotices notices;
    private readonly IUnitOfWork unitOfWork;
    private readonly IClock clock;

    internal DeviceRegistry(
        IdentityStoreContext database, CredentialGate gate, IChangeNotices notices, IUnitOfWork unitOfWork,
        IClock clock)
    {
        this.database = database;
        this.gate = gate;
        this.notices = notices;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    /// <summary>Whose access token this is, if it is still good.</summary>
    public async Task<DeviceState?> ResolveAsync(string accessToken, CancellationToken cancellationToken)
    {
        var hash = Codes.Hash(accessToken);
        var now = clock.GetCurrentInstant();
        var device = await database.Devices.AsNoTracking()
            .SingleOrDefaultAsync(d => d.AccessTokenHash == hash, cancellationToken);
        if (device is null || now >= device.AccessExpiresAt || IsIdle(device, now))
        {
            return null;
        }

        // Using the newest token shows that the device received it, so the one before it can go.
        if (device.PreviousRefreshTokenHash is not null || now - device.LastContactAt >= ContactResolution)
        {
            await database.Devices.Where(d => d.Id == device.Id && d.AccessTokenHash == hash).ExecuteUpdateAsync(
                set => set
                    .SetProperty(d => d.PreviousRefreshTokenHash, (byte[]?)null)
                    .SetProperty(d => d.LastContactAt, now),
                cancellationToken);
        }

        return new DeviceState(device.Id, device.OwnerId, device.ProtectedUntil > now ? device.ProtectedUntil : null);
    }

    public async Task<bool> IsPairedAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var idleSince = clock.GetCurrentInstant() - IdleExpiry;
        return await database.Devices.AnyAsync(
            d => d.Id == deviceId && d.LastContactAt > idleSince, cancellationToken);
    }

    public async Task<IReadOnlyList<DeviceSummary>> ListAsync(Guid? current, CancellationToken cancellationToken)
    {
        var idleSince = clock.GetCurrentInstant() - IdleExpiry;
        var devices = await database.Devices.AsNoTracking()
            .Where(d => d.LastContactAt > idleSince)
            .OrderByDescending(d => d.LastContactAt)
            .ToListAsync(cancellationToken);
        return
        [
            .. devices.Select(d => new DeviceSummary(
                d.Id, d.Label, d.PairedAt.ToDateTimeOffset(), d.LastContactAt.ToDateTimeOffset(), d.Id == current,
                d.PendingCaptures, d.PendingReportedAt?.ToDateTimeOffset())),
        ];
    }

    /// <summary>
    /// What a device says it has not sent yet, so that the owner sees it before unpairing. It is
    /// the device's own activity, not a change to anything of the owner's.
    /// </summary>
    public async Task ReportPendingAsync(Guid deviceId, int pending, CancellationToken cancellationToken)
    {
        if (pending is < 0 or > MostPendingCaptures)
        {
            throw RequestRefusedException.Field("pendingCaptures", "count.out_of_range");
        }

        var before = await database.Devices.AsNoTracking().Where(d => d.Id == deviceId)
            .Select(d => d.PendingCaptures).SingleOrDefaultAsync(cancellationToken);
        Instant? now = clock.GetCurrentInstant();
        await database.Devices.Where(d => d.Id == deviceId).ExecuteUpdateAsync(
            set => set
                .SetProperty(d => d.PendingCaptures, pending)
                .SetProperty(d => d.PendingReportedAt, now),
            cancellationToken);
        if (before != pending)
        {
            await AnnounceAsync(cancellationToken);
        }
    }

    internal async Task<CredentialState?> StateAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var device = await database.Devices.AsNoTracking()
            .SingleOrDefaultAsync(d => d.Id == deviceId, cancellationToken);
        return device is null || IsIdle(device, now)
            ? null
            : new CredentialState(
                false, now - device.AuthenticatedAt <= Sessions.RecentPassword, device.ProtectedUntil > now);
    }

    internal async Task<Instant> OpenProtectedAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        Instant? until = clock.GetCurrentInstant() + Sessions.ProtectedIdle;
        await database.Devices.Where(d => d.Id == deviceId)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.ProtectedUntil, until), cancellationToken);
        return until.Value;
    }

    internal async Task<Instant> ApproveAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        Instant? until = clock.GetCurrentInstant() + Sessions.ApprovalWindow;
        await database.Devices.Where(d => d.Id == deviceId)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.ApprovedUntil, until), cancellationToken);
        return until.Value;
    }

    internal async Task<bool> SpendApprovalAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        return await database.Devices.Where(d => d.Id == deviceId && d.ApprovedUntil > now)
            .ExecuteUpdateAsync(
                set => set.SetProperty(d => d.ApprovedUntil, (Instant?)null), cancellationToken) > 0;
    }

    internal Task SetFingerprintAsync(Guid deviceId, byte[]? publicKey, CancellationToken cancellationToken) =>
        database.Devices.Where(d => d.Id == deviceId).ExecuteUpdateAsync(
            set => set.SetProperty(d => d.FingerprintKey, publicKey), cancellationToken);

    /// <summary>Something new for the phone to sign with the fingerprint's key, good once.</summary>
    public async Task<string> ChallengeAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var challenge = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        Instant? until = clock.GetCurrentInstant() + ChallengeWindow;
        await database.Devices.Where(d => d.Id == deviceId).ExecuteUpdateAsync(
            set => set.SetProperty(d => d.Challenge, challenge).SetProperty(d => d.ChallengeUntil, until),
            cancellationToken);
        return challenge;
    }

    /// <summary>
    /// Whether the phone signed its last challenge for this purpose with the fingerprint's key. The
    /// challenge is spent either way.
    /// </summary>
    internal async Task<bool> ProveAsync(
        Guid deviceId, string purpose, string signature, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var device = await database.Devices.AsNoTracking()
            .SingleOrDefaultAsync(d => d.Id == deviceId, cancellationToken);
        if (device is not { FingerprintKey: { } key, Challenge: { } challenge } || !(device.ChallengeUntil > now))
        {
            return false;
        }

        var spent = await database.Devices.Where(d => d.Id == deviceId && d.Challenge == challenge)
            .ExecuteUpdateAsync(
                set => set.SetProperty(d => d.Challenge, (string?)null).SetProperty(d => d.ChallengeUntil, (Instant?)null),
                cancellationToken);
        return spent > 0 && Signatures.Verify(key, ProofMessage(purpose, deviceId, challenge), signature);
    }

    private static byte[] ProofMessage(string purpose, Guid deviceId, string challenge) =>
        Encoding.UTF8.GetBytes($"omnethry-{purpose}-v1\n{deviceId:D}\n{challenge}");

    /// <summary>After a changed password: what the old one opened or added no longer counts.</summary>
    internal Task ForgetProofsAsync(CancellationToken cancellationToken) =>
        database.Devices.ExecuteUpdateAsync(
            set => set
                .SetProperty(d => d.ProtectedUntil, (Instant?)null)
                .SetProperty(d => d.ApprovedUntil, (Instant?)null)
                .SetProperty(d => d.FingerprintKey, (byte[]?)null)
                .SetProperty(d => d.Challenge, (string?)null),
            cancellationToken);

    public async Task<Instant> KeepProtectedAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        Instant? until = now + Sessions.ProtectedIdle;
        var kept = await database.Devices.Where(d => d.Id == deviceId && d.ProtectedUntil > now)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.ProtectedUntil, until), cancellationToken);
        return kept > 0 ? until.Value : throw new RequestRefusedException("protected.closed", FailureKind.Forbidden);
    }

    public Task CloseProtectedAsync(Guid deviceId, CancellationToken cancellationToken) =>
        database.Devices.Where(d => d.Id == deviceId)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.ProtectedUntil, (Instant?)null), cancellationToken);

    internal Task<string?> LabelAsync(Guid deviceId, CancellationToken cancellationToken) =>
        database.Devices.Where(d => d.Id == deviceId).Select(d => (string?)d.Label)
            .SingleOrDefaultAsync(cancellationToken);

    internal Task ConfirmPasswordAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        Instant? now = clock.GetCurrentInstant();
        return database.Devices.Where(d => d.Id == deviceId)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.AuthenticatedAt, now), cancellationToken);
    }

    internal async Task<bool> RenameAsync(Guid deviceId, string label, CancellationToken cancellationToken)
    {
        var renamed = await database.Devices.Where(d => d.Id == deviceId)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.Label, label), cancellationToken) > 0;
        if (renamed)
        {
            await database.DeviceNames.Where(d => d.DeviceId == deviceId)
                .ExecuteUpdateAsync(set => set.SetProperty(d => d.Label, label), cancellationToken);
            await AnnounceAsync(cancellationToken);
        }

        return renamed;
    }

    /// <summary>
    /// For recovery and the host's reset code, which unpair everything without saying a phone was
    /// lost. Phones keep what they have not sent.
    /// </summary>
    internal Task<bool> UnpairAllAsync(CancellationToken cancellationToken) =>
        RemoveAsync(database.Devices, null, cancellationToken);

    /// <param name="self">The device asking. Unpairing itself, it has already decided what to keep.</param>
    internal Task<bool> RevokeAsync(Guid deviceId, Guid self, CancellationToken cancellationToken) =>
        RemoveAsync(database.Devices.Where(d => d.Id == deviceId), self, cancellationToken);

    internal Task<bool> RevokeAllAsync(Guid self, CancellationToken cancellationToken) =>
        RemoveAsync(database.Devices, self, cancellationToken);

    private Task<bool> RemoveAsync(IQueryable<Device> devices, Guid? self, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await gate.ExclusiveAsync(cancel);

            // One that had already lapsed ended by itself, so it is not told it was revoked.
            var now = clock.GetCurrentInstant();
            var idleSince = now - IdleExpiry;
            var revoked = self is null
                ? []
                : await devices.AsNoTracking()
                    .Where(d => d.Id != self && d.LastContactAt > idleSince)
                    .Select(d => new RevokedDevice { DeviceId = d.Id, PublicKey = d.PublicKey, RevokedAt = now })
                    .ToListAsync(cancel);
            database.RevokedDevices.AddRange(revoked);
            await database.SaveChangesAsync(cancel);
            var removed = await devices.ExecuteDeleteAsync(cancel) > 0;
            if (removed)
            {
                await AnnounceAsync(cancel);
            }

            return removed;
        }, cancellationToken);

    internal Task AnnounceAsync(CancellationToken cancellationToken) =>
        notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Devices), cancellationToken);

    internal static bool IsIdle(Device device, Instant now) => now - device.LastContactAt >= IdleExpiry;

    /// <summary>A label shown in lists and the security log: short, printable, and never empty.</summary>
    internal static string Label(string? input)
    {
        var label = new string([.. (input ?? "").Where(c => !char.IsControl(c))]).Trim();
        return label.Length is > 0 and <= LongestLabel
            ? label
            : throw RequestRefusedException.Field("label", "device.label_invalid");
    }
}
