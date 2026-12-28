using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Identity;

/// <summary>What the client should do next for a signed-in owner.</summary>
public enum SetupStep
{
    RecoveryCodes,
    Preferences,
    Complete,
}

public sealed record OwnerState(bool Claimed, bool PasswordResetRequired);

public sealed record OwnerProfile(string UserName, SetupStep SetupStep, int RecoveryCodesRemaining);

public sealed record IssuedResetCode(string Code, string UserName);

/// <summary>
/// The ceremonies that handle secrets: claim, sign-in, unlock, recovery and password change.
/// They are not commands, because a command receipt would keep a digest of the secret.
/// </summary>
public sealed class OwnerService
{
    public const int RecoveryCodeCount = 10;

    // Verified when there is no such user, so that the response takes as long either way.
    private static string? decoyHash;

    private readonly IdentityStoreContext database;
    private readonly UserManager<OwnerAccount> users;
    private readonly Sessions sessions;
    private readonly DeviceRegistry devices;
    private readonly HostCodes hostCodes;
    private readonly Throttle throttle;
    private readonly SecurityLog log;
    private readonly IUnitOfWork unitOfWork;
    private readonly IClock clock;

    internal OwnerService(
        IdentityStoreContext database, UserManager<OwnerAccount> users, Sessions sessions, DeviceRegistry devices,
        HostCodes hostCodes, Throttle throttle, SecurityLog log, IUnitOfWork unitOfWork, IClock clock)
    {
        this.database = database;
        this.users = users;
        this.sessions = sessions;
        this.devices = devices;
        this.hostCodes = hostCodes;
        this.throttle = throttle;
        this.log = log;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    public async Task<OwnerState> GetStateAsync(CancellationToken cancellationToken)
    {
        var owner = await database.Owners.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        return owner is null
            ? new OwnerState(false, false)
            : new OwnerState(true, !await database.Credentials.AnyAsync(cancellationToken));
    }

    public async Task<OwnerProfile> GetProfileAsync(CancellationToken cancellationToken)
    {
        var owner = await database.Owners.AsNoTracking().SingleAsync(cancellationToken);
        var codes = await database.RecoveryCodes.CountAsync(cancellationToken);
        var remaining = await database.RecoveryCodes.CountAsync(c => c.UsedAt == null, cancellationToken);

        // No codes at all means they were never made, or a restore left them behind.
        var step = codes == 0 || owner.RecoveryCodesConfirmedAt is null ? SetupStep.RecoveryCodes
            : owner.SetupCompletedAt is null ? SetupStep.Preferences
            : SetupStep.Complete;
        return new OwnerProfile(owner.UserName, step, remaining);
    }

    public async Task<IssuedSession> ClaimAsync(
        string setupCode, string userName, string password, string client, CancellationToken cancellationToken)
    {
        await RequireUnclaimedAsync(cancellationToken);
        await throttle.ReserveAsync(Throttle.Setup, cancellationToken);
        var code = Codes.Normalize(setupCode);
        if (!await hostCodes.MatchAsync(HostCodes.Setup, code, cancellationToken))
        {
            throw new RequestRefusedException("setup.code_invalid");
        }

        await throttle.ResetAsync(Throttle.Setup, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Spending the code first makes concurrent claims queue on it, and only one wins.
            if (!await hostCodes.ConsumeAsync(HostCodes.Setup, code, cancel))
            {
                throw new RequestRefusedException("setup.code_invalid");
            }

            await RequireUnclaimedAsync(cancel);
            var account = new OwnerAccount { Id = OpaqueId.New(), UserName = userName.Trim() };
            Require(await users.CreateAsync(account, password));

            var defaults = PreferencesValues.Default;
            database.Preferences.Add(defaults.ToEntity(account.Id, clock.GetCurrentInstant()));
            await database.SaveChangesAsync(cancel);

            var session = await sessions.CreateAsync(account.Id, client, cancel);
            await log.RecordAsync(SecurityEventTypes.Claimed, SecurityLog.Owner, session.SessionId, client, cancel);
            return session;
        }, cancellationToken);
    }

    /// <param name="replaces">The session the browser already holds, which ends here.</param>
    /// <param name="network">Whether the request came over the home network.</param>
    public async Task<IssuedSession> SignInAsync(
        string userName, string password, string client, Guid? replaces, bool network,
        CancellationToken cancellationToken)
    {
        var state = await GetStateAsync(cancellationToken);
        if (!state.Claimed)
        {
            throw new RequestRefusedException("setup.required", FailureKind.Conflict);
        }

        if (state.PasswordResetRequired)
        {
            throw new RequestRefusedException("auth.password_reset_required", FailureKind.Conflict);
        }

        var scope = PasswordScope(network);
        await throttle.ReserveAsync(scope, cancellationToken);
        var account = await users.FindByNameAsync(userName.Trim());
        if (!await PasswordMatchesAsync(account, password))
        {
            await log.RecordAsync(
                SecurityEventTypes.SignInFailed, SecurityLog.Anonymous, null, client, cancellationToken);
            throw new RequestRefusedException("auth.invalid_credentials", FailureKind.Unauthenticated);
        }

        await throttle.ResetAsync(scope, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            if (replaces is not null)
            {
                await sessions.RevokeAsync(replaces.Value, cancel);
            }

            var session = await sessions.CreateAsync(account!.Id, client, cancel);
            await log.RecordAsync(SecurityEventTypes.SignedIn, SecurityLog.Owner, session.SessionId, client, cancel);
            return session;
        }, cancellationToken);
    }

    public async Task UnlockAsync(
        SessionState session, string password, bool network, CancellationToken cancellationToken)
    {
        await RequirePasswordAsync(session.OwnerId, password, network, cancellationToken);
        await unitOfWork.ExecuteAsync(async cancel =>
        {
            await sessions.UnlockAsync(session.SessionId, cancel);
            return true;
        }, cancellationToken);
    }

    /// <summary>Proves it is still the owner, for the changes that ask.</summary>
    public async Task ConfirmSessionAsync(
        SessionState session, string password, bool network, CancellationToken cancellationToken)
    {
        await RequirePasswordAsync(session.OwnerId, password, network, cancellationToken);
        await sessions.ConfirmPasswordAsync(session.SessionId, cancellationToken);
    }

    public async Task ConfirmDeviceAsync(
        DeviceState device, string password, bool network, CancellationToken cancellationToken)
    {
        await RequirePasswordAsync(device.OwnerId, password, network, cancellationToken);
        await devices.ConfirmPasswordAsync(device.DeviceId, cancellationToken);
    }

    /// <summary>Opens protected records in this browser, after the password.</summary>
    public async Task<Instant> OpenProtectedAsync(
        SessionState session, string password, bool network, CancellationToken cancellationToken)
    {
        await RequirePasswordAsync(session.OwnerId, password, network, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            await log.RecordAsync(
                SecurityEventTypes.ProtectedOpened, SecurityLog.Owner, session.SessionId, null, cancel);
            return await sessions.OpenProtectedAsync(session.SessionId, cancel);
        }, cancellationToken);
    }

    public async Task<Instant> OpenProtectedAsync(
        DeviceState device, string? password, string? signature, bool network, CancellationToken cancellationToken)
    {
        await RequireProofAsync(device, "open", password, signature, network, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            await log.RecordAsync(
                SecurityEventTypes.ProtectedOpened, SecurityLog.Owner, null,
                await devices.LabelAsync(device.DeviceId, cancel), cancel);
            return await devices.OpenProtectedAsync(device.DeviceId, cancel);
        }, cancellationToken);
    }

    /// <summary>Lets this browser make one change that needs the password at the moment.</summary>
    public async Task<Instant> ApproveAsync(
        SessionState session, string password, bool network, CancellationToken cancellationToken)
    {
        await RequirePasswordAsync(session.OwnerId, password, network, cancellationToken);
        return await unitOfWork.ExecuteAsync(
            cancel => sessions.ApproveAsync(session.SessionId, cancel), cancellationToken);
    }

    public async Task<Instant> ApproveAsync(
        DeviceState device, string? password, string? signature, bool network, CancellationToken cancellationToken)
    {
        await RequireProofAsync(device, "approve", password, signature, network, cancellationToken);
        return await unitOfWork.ExecuteAsync(
            cancel => devices.ApproveAsync(device.DeviceId, cancel), cancellationToken);
    }

    /// <summary>
    /// Lets this phone prove its owner by fingerprint from now on. The password is what says that
    /// the fingerprint belongs to them.
    /// </summary>
    public async Task AddFingerprintAsync(
        DeviceState device, string password, string publicKey, bool network, CancellationToken cancellationToken)
    {
        if (!Signatures.TryReadKey(publicKey, out var key))
        {
            throw RequestRefusedException.Field("publicKey", "key.invalid");
        }

        await RequirePasswordAsync(device.OwnerId, password, network, cancellationToken);
        await unitOfWork.ExecuteAsync(async cancel =>
        {
            await devices.SetFingerprintAsync(device.DeviceId, key, cancel);
            await log.RecordAsync(
                SecurityEventTypes.FingerprintAdded, SecurityLog.Owner, null,
                await devices.LabelAsync(device.DeviceId, cancel), cancel);
            return true;
        }, cancellationToken);
    }

    public Task RemoveFingerprintAsync(DeviceState device, CancellationToken cancellationToken) =>
        devices.SetFingerprintAsync(device.DeviceId, null, cancellationToken);

    /// <summary>The password, or what the phone signed after the fingerprint.</summary>
    private async Task RequireProofAsync(
        DeviceState device, string purpose, string? password, string? signature, bool network,
        CancellationToken cancellationToken)
    {
        if (signature is null)
        {
            await RequirePasswordAsync(device.OwnerId, password ?? string.Empty, network, cancellationToken);
        }
        else if (!await devices.ProveAsync(device.DeviceId, purpose, signature, cancellationToken))
        {
            throw new RequestRefusedException("auth.fingerprint_refused", FailureKind.Forbidden);
        }
    }

    /// <summary>Takes a recovery code, or a reset code issued at the host.</summary>
    public async Task<IssuedSession> RecoverAsync(
        string code, string newPassword, string client, CancellationToken cancellationToken)
    {
        if (!(await GetStateAsync(cancellationToken)).Claimed)
        {
            throw new RequestRefusedException("setup.required", FailureKind.Conflict);
        }

        await throttle.ReserveAsync(Throttle.Recovery, cancellationToken);
        var normalized = Codes.Normalize(code);
        var fromHost = normalized.Length == Codes.HostCodeLength;
        var hash = Codes.Hash(normalized);
        var valid = fromHost
            ? await hostCodes.MatchAsync(HostCodes.Reset, normalized, cancellationToken)
            : await database.RecoveryCodes.AnyAsync(c => c.CodeHash == hash && c.UsedAt == null, cancellationToken);
        if (!valid)
        {
            throw new RequestRefusedException("recovery.code_invalid");
        }

        await throttle.ResetAsync(Throttle.Recovery, cancellationToken);
        return await unitOfWork.ExecuteAsync(async cancel =>
        {
            Instant? now = clock.GetCurrentInstant();
            var spent = fromHost
                ? await hostCodes.ConsumeAsync(HostCodes.Reset, normalized, cancel)
                : await database.RecoveryCodes.Where(c => c.CodeHash == hash && c.UsedAt == null)
                    .ExecuteUpdateAsync(set => set.SetProperty(c => c.UsedAt, now), cancel) == 1;
            if (!spent)
            {
                throw new RequestRefusedException("recovery.code_invalid");
            }

            var ownerId = await database.Owners.Select(o => o.Id).SingleAsync(cancel);
            var account = (await users.FindByIdAsync(ownerId.ToString()))!;
            if (account.PasswordHash is not null)
            {
                Require(await users.RemovePasswordAsync(account), "newPassword");
            }

            Require(await users.AddPasswordAsync(account, newPassword), "newPassword");
            await sessions.RevokeAllAsync(null, cancel);
            await devices.UnpairAllAsync(cancel);
            await throttle.ResetAsync(Throttle.Password, cancel);
            await throttle.ResetAsync(Throttle.NetworkPassword, cancel);

            var session = await sessions.CreateAsync(ownerId, client, cancel);
            await log.RecordAsync(
                SecurityEventTypes.PasswordRecovered, SecurityLog.Owner, session.SessionId, client, cancel);
            return session;
        }, cancellationToken);
    }

    /// <summary>Signs out every other session, and unpairs devices if asked.</summary>
    public async Task ChangePasswordAsync(
        SessionState session, string currentPassword, string newPassword, bool unpairDevices,
        CancellationToken cancellationToken)
    {
        await throttle.ReserveAsync(Throttle.Password, cancellationToken);
        var account = (await users.FindByIdAsync(session.OwnerId.ToString()))!;
        if (!await PasswordMatchesAsync(account, currentPassword))
        {
            throw RequestRefusedException.Field("currentPassword", "password.incorrect");
        }

        await throttle.ResetAsync(Throttle.Password, cancellationToken);
        await unitOfWork.ExecuteAsync(async cancel =>
        {
            Require(await users.ChangePasswordAsync(account, currentPassword, newPassword), "newPassword");
            await sessions.RevokeAllAsync(session.SessionId, cancel);

            // What the old password opened closes with it.
            await sessions.CloseProtectedAsync(session.SessionId, cancel);
            await devices.ForgetProofsAsync(cancel);
            await log.RecordAsync(
                SecurityEventTypes.PasswordChanged, SecurityLog.Owner, session.SessionId, null, cancel);
            if (unpairDevices && await devices.RevokeAllAsync(Devices.Browser, cancel))
            {
                await log.RecordAsync(
                    SecurityEventTypes.DevicesUnpaired, SecurityLog.Owner, session.SessionId, null, cancel);
            }

            return true;
        }, cancellationToken);
    }

    /// <summary>
    /// Replaces the whole set; the codes are returned once and only their hashes are kept. A new
    /// set is a way to take the account over, so it asks for the password again except during setup.
    /// </summary>
    public async Task<IReadOnlyList<string>> GenerateRecoveryCodesAsync(
        SessionState session, string? password, CancellationToken cancellationToken)
    {
        if (password is not null)
        {
            await RequirePasswordAsync(session.OwnerId, password, false, cancellationToken);
        }
        else if ((await GetProfileAsync(cancellationToken)).SetupStep != SetupStep.RecoveryCodes
            || clock.GetCurrentInstant() - session.AuthenticatedAt > Sessions.RecentPassword)
        {
            throw new RequestRefusedException("auth.password_required", FailureKind.Forbidden);
        }

        var codes = Enumerable.Range(0, RecoveryCodeCount)
            .Select(_ => Codes.Generate(Codes.RecoveryCodeLength)).ToList();
        return await unitOfWork.ExecuteAsync<IReadOnlyList<string>>(async cancel =>
        {
            await database.RecoveryCodes.Where(c => c.OwnerId == session.OwnerId).ExecuteDeleteAsync(cancel);
            var now = clock.GetCurrentInstant();
            database.RecoveryCodes.AddRange(codes.Select(code => new RecoveryCode
            {
                Id = OpaqueId.New(),
                OwnerId = session.OwnerId,
                CodeHash = Codes.Hash(Codes.Normalize(code)),
                CreatedAt = now,
            }));
            await database.SaveChangesAsync(cancel);
            await log.RecordAsync(
                SecurityEventTypes.RecoveryCodesGenerated, SecurityLog.Owner, session.SessionId, null, cancel);
            return codes;
        }, cancellationToken);
    }

    /// <summary>For the host console only: proves nothing but access to the machine.</summary>
    public Task<string> IssueSetupCodeAsync(CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await RequireUnclaimedAsync(cancel);
            var code = await hostCodes.IssueAsync(HostCodes.Setup, cancel);
            await throttle.ResetAsync(Throttle.Setup, cancel);
            await log.RecordAsync(
                SecurityEventTypes.SetupCodeIssued, SecurityLog.HostConsole, null, null, cancel);
            return code;
        }, cancellationToken);

    /// <summary>For the host console only. Signs out every session at once.</summary>
    public Task<IssuedResetCode> IssueResetCodeAsync(CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            var owner = await database.Owners.AsNoTracking().SingleOrDefaultAsync(cancel)
                ?? throw new RequestRefusedException("setup.required", FailureKind.Conflict);
            var code = await hostCodes.IssueAsync(HostCodes.Reset, cancel);
            await sessions.RevokeAllAsync(null, cancel);
            await devices.UnpairAllAsync(cancel);
            await throttle.ResetAsync(Throttle.Recovery, cancel);
            await log.RecordAsync(
                SecurityEventTypes.ResetCodeIssued, SecurityLog.HostConsole, null, null, cancel);
            return new IssuedResetCode(code, owner.UserName);
        }, cancellationToken);

    private async Task RequireUnclaimedAsync(CancellationToken cancellationToken)
    {
        if (await database.Owners.AnyAsync(cancellationToken))
        {
            throw new RequestRefusedException("setup.already_claimed", FailureKind.Conflict);
        }
    }

    private static string PasswordScope(bool network) => network ? Throttle.NetworkPassword : Throttle.Password;

    private async Task RequirePasswordAsync(
        Guid ownerId, string password, bool network, CancellationToken cancellationToken)
    {
        var scope = PasswordScope(network);
        await throttle.ReserveAsync(scope, cancellationToken);
        var account = await users.FindByIdAsync(ownerId.ToString());
        if (!await PasswordMatchesAsync(account, password))
        {
            throw RequestRefusedException.Field("password", "password.incorrect");
        }

        await throttle.ResetAsync(scope, cancellationToken);
    }

    /// <summary>Identity rehashes the stored value here when its parameters have moved on.</summary>
    private async Task<bool> PasswordMatchesAsync(OwnerAccount? account, string password)
    {
        if (password.Length > GuessablePasswordValidator.MaximumLength)
        {
            return false;
        }

        if (account is null)
        {
            var decoy = new OwnerAccount();
            decoyHash ??= users.PasswordHasher.HashPassword(decoy, Codes.Generate(Codes.HostCodeLength));
            users.PasswordHasher.VerifyHashedPassword(decoy, decoyHash, password);
            return false;
        }

        return await users.CheckPasswordAsync(account, password);
    }

    private static void Require(IdentityResult result, string passwordField = "password")
    {
        if (result.Succeeded)
        {
            return;
        }

        var errors = result.Errors
            .Select(error => error.Code switch
            {
                "PasswordTooShort" => (passwordField, "password.too_short"),
                "PasswordTooLong" => (passwordField, "password.too_long"),
                "PasswordTooCommon" => (passwordField, "password.too_common"),
                "PasswordMismatch" => ("currentPassword", "password.incorrect"),
                _ => ("userName", "user_name.invalid"),
            })
            .GroupBy(e => e.Item1, e => e.Item2)
            .ToDictionary(g => g.Key, g => g.Distinct().ToArray());
        throw new RequestRefusedException("request.invalid_fields") { Errors = errors };
    }
}
