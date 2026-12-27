using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

public sealed record PairingInvitation(string Code, DateTimeOffset ExpiresAt);

/// <summary>What a device holds to sign in. Each token is given once; only its hash is kept.</summary>
public sealed record DeviceGrant(
    Guid DeviceId, string RefreshToken, string AccessToken, DateTimeOffset AccessExpiresAt);

/// <summary>
/// The ceremonies that give a device its credentials. They carry secrets, so they are not commands.
/// A device signs each of them with a key that never leaves it, so a copied code or refresh token
/// is of no use to anyone else.
/// </summary>
public sealed class PairingService
{
    public static readonly Duration InvitationLifetime = Duration.FromMinutes(5);
    public static readonly Duration AccessLifetime = Duration.FromMinutes(10);

    private readonly IdentityStoreContext database;
    private readonly DeviceRegistry devices;
    private readonly HostCodes hostCodes;
    private readonly Throttle throttle;
    private readonly SecurityLog log;
    private readonly IUnitOfWork unitOfWork;
    private readonly IClock clock;

    internal PairingService(
        IdentityStoreContext database, DeviceRegistry devices, HostCodes hostCodes, Throttle throttle,
        SecurityLog log, IUnitOfWork unitOfWork, IClock clock)
    {
        this.database = database;
        this.devices = devices;
        this.hostCodes = hostCodes;
        this.throttle = throttle;
        this.log = log;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    /// <summary>What a device signs to show that it holds the key it is registering.</summary>
    public static byte[] RedeemMessage(string code, string publicKey) =>
        Encoding.UTF8.GetBytes($"omnethry-pair-v1\n{Codes.Normalize(code)}\n{publicKey}");

    public static byte[] RenewMessage(Guid deviceId, string refreshToken) =>
        Encoding.UTF8.GetBytes($"omnethry-renew-v1\n{deviceId:D}\n{refreshToken}");

    /// <summary>A new invitation replaces any that is still open.</summary>
    public Task<PairingInvitation> InviteAsync(Guid sessionId, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            var code = await hostCodes.IssueAsync(
                HostCodes.Pairing, Codes.PairingCodeLength, InvitationLifetime, cancel);
            await throttle.ResetAsync(Throttle.Pairing, cancel);
            await log.RecordAsync(
                SecurityEventTypes.PairingInvited, SecurityLog.Owner, sessionId, null, cancel);
            return new PairingInvitation(
                code, (clock.GetCurrentInstant() + InvitationLifetime).ToDateTimeOffset());
        }, cancellationToken);

    /// <param name="publicKey">The device's P-256 public key, as base64 SubjectPublicKeyInfo.</param>
    /// <param name="signature">Its signature over <see cref="RedeemMessage"/>, base64 DER.</param>
    public async Task<DeviceGrant> RedeemAsync(
        string code, string publicKey, string signature, string label, CancellationToken cancellationToken)
    {
        await throttle.ReserveAsync(Throttle.Pairing, cancellationToken);
        var name = DeviceRegistry.Label(label);
        if (!TryReadKey(publicKey, out var key) || !Verify(key, RedeemMessage(code, publicKey), signature))
        {
            throw new RequestRefusedException("pairing.proof_invalid");
        }

        var normalized = Codes.Normalize(code);
        if (!await hostCodes.MatchAsync(HostCodes.Pairing, normalized, cancellationToken))
        {
            throw new RequestRefusedException("pairing.code_invalid");
        }

        await throttle.ResetAsync(Throttle.Pairing, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Spending the code first makes concurrent attempts queue on it, and only one wins.
            if (!await hostCodes.ConsumeAsync(HostCodes.Pairing, normalized, cancel))
            {
                throw new RequestRefusedException("pairing.code_invalid");
            }

            var now = clock.GetCurrentInstant();
            var refresh = NewToken();
            var access = NewToken();
            var device = new Device
            {
                Id = OpaqueId.New(),
                OwnerId = await database.Owners.Select(o => o.Id).SingleAsync(cancel),
                Label = name,
                PublicKey = key,
                PairedAt = now,
                LastContactAt = now,
                RefreshTokenHash = Codes.Hash(refresh),
                AccessTokenHash = Codes.Hash(access),
                AccessExpiresAt = now + AccessLifetime,
            };
            database.Devices.Add(device);
            database.DeviceNames.Add(new DeviceName
            {
                DeviceId = device.Id,
                OwnerId = device.OwnerId,
                Label = name,
            });
            await database.SaveChangesAsync(cancel);
            await log.RecordAsync(SecurityEventTypes.DevicePaired, SecurityLog.Owner, null, name, cancel);
            await devices.AnnounceAsync(cancel);
            database.ChangeTracker.Clear();
            return new DeviceGrant(device.Id, refresh, access, device.AccessExpiresAt.ToDateTimeOffset());
        }, cancellationToken);
    }

    /// <summary>
    /// Trades a refresh token for the next one and a new access token. The token before the current
    /// one still works until the current one is used, in case the reply carrying it was lost.
    /// </summary>
    public async Task<DeviceGrant> RenewAsync(
        Guid deviceId, string refreshToken, string signature, CancellationToken cancellationToken)
    {
        string? staleLabel = null;
        var grant = await unitOfWork.ExecuteAsync<DeviceGrant?>(async cancel =>
        {
            var device = (await database.Devices
                .FromSql($"SELECT * FROM identity_secrets.device WHERE id = {deviceId} FOR UPDATE")
                .AsNoTracking()
                .ToListAsync(cancel)).SingleOrDefault();
            var now = clock.GetCurrentInstant();
            if (device is null)
            {
                // Said only to the holder of the key that was unpaired.
                var revoked = await database.RevokedDevices.AsNoTracking()
                    .SingleOrDefaultAsync(d => d.DeviceId == deviceId, cancel);
                throw new RequestRefusedException(
                    revoked is not null && Verify(revoked.PublicKey, RenewMessage(deviceId, refreshToken), signature)
                        ? "device.revoked"
                        : "device.unpaired",
                    FailureKind.Unauthenticated);
            }

            if (DeviceRegistry.IsIdle(device, now))
            {
                throw new RequestRefusedException("device.unpaired", FailureKind.Unauthenticated);
            }

            if (!Verify(device.PublicKey, RenewMessage(deviceId, refreshToken), signature))
            {
                throw new RequestRefusedException("device.grant_invalid", FailureKind.Unauthenticated);
            }

            var presented = Codes.Hash(refreshToken);
            var current = presented.AsSpan().SequenceEqual(device.RefreshTokenHash);
            if (!current && !presented.AsSpan().SequenceEqual(device.PreviousRefreshTokenHash))
            {
                staleLabel = device.Label;
                return null;
            }

            var refresh = NewToken();
            var access = NewToken();
            var expires = now + AccessLifetime;
            var previous = current ? device.RefreshTokenHash : device.PreviousRefreshTokenHash;
            var refreshHash = Codes.Hash(refresh);
            var accessHash = Codes.Hash(access);
            await database.Devices.Where(d => d.Id == deviceId).ExecuteUpdateAsync(
                set => set
                    .SetProperty(d => d.RefreshTokenHash, refreshHash)
                    .SetProperty(d => d.PreviousRefreshTokenHash, previous)
                    .SetProperty(d => d.AccessTokenHash, accessHash)
                    .SetProperty(d => d.AccessExpiresAt, expires)
                    .SetProperty(d => d.LastContactAt, now),
                cancel);
            return new DeviceGrant(deviceId, refresh, access, expires.ToDateTimeOffset());
        }, cancellationToken);

        if (grant is null)
        {
            // Recorded after the transaction, which wrote nothing, so that it is kept.
            await log.RecordAsync(
                SecurityEventTypes.DeviceRenewalRefused, SecurityLog.Anonymous, null, staleLabel, cancellationToken);
            throw new RequestRefusedException("device.grant_invalid", FailureKind.Unauthenticated);
        }

        return grant;
    }

    private static string NewToken() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    private static bool TryReadKey(string publicKey, out byte[] key)
    {
        key = new byte[256];
        if (!Convert.TryFromBase64String(publicKey, key, out var length))
        {
            return false;
        }

        key = key[..length];
        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(key, out var read);
            return read == key.Length && ecdsa.KeySize == 256;
        }
        catch (CryptographicException)
        {
            return false;
        }
    }

    private static bool Verify(byte[] publicKey, byte[] message, string signature)
    {
        var bytes = new byte[256];
        if (!Convert.TryFromBase64String(signature, bytes, out var length))
        {
            return false;
        }

        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(publicKey, out _);
            return ecdsa.VerifyData(
                message, bytes.AsSpan(0, length), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        }
        catch (CryptographicException)
        {
            return false;
        }
    }
}
