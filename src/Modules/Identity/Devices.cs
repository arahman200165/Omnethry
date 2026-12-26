using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

public sealed record DeviceState(Guid DeviceId, Guid OwnerId);

public sealed record DeviceSummary(
    Guid Id, string Label, DateTimeOffset PairedAt, DateTimeOffset LastContactAt, bool Current);

/// <summary>The paired phones and tablets. Removing one takes effect on its next request.</summary>
public sealed class DeviceRegistry
{
    /// <summary>A device that has not reached the host for this long has to be paired again.</summary>
    public static readonly Duration IdleExpiry = Duration.FromDays(90);

    public const int LongestLabel = 60;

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

        return new DeviceState(device.Id, device.OwnerId);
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
                d.Id, d.Label, d.PairedAt.ToDateTimeOffset(), d.LastContactAt.ToDateTimeOffset(), d.Id == current)),
        ];
    }

    internal async Task<CredentialState?> StateAsync(Guid deviceId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var device = await database.Devices.AsNoTracking()
            .SingleOrDefaultAsync(d => d.Id == deviceId, cancellationToken);
        return device is null || IsIdle(device, now)
            ? null
            : new CredentialState(false, now - device.AuthenticatedAt <= Sessions.RecentPassword);
    }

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
            await AnnounceAsync(cancellationToken);
        }

        return renamed;
    }

    internal Task<bool> RevokeAsync(Guid deviceId, CancellationToken cancellationToken) =>
        RemoveAsync(database.Devices.Where(d => d.Id == deviceId), cancellationToken);

    internal Task<bool> RevokeAllAsync(CancellationToken cancellationToken) =>
        RemoveAsync(database.Devices, cancellationToken);

    private Task<bool> RemoveAsync(IQueryable<Device> devices, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await gate.ExclusiveAsync(cancel);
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
