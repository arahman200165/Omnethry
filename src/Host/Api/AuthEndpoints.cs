using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Omnethry.Host.Security;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Api;

public enum SessionStatus
{
    Unclaimed,
    SignedOut,
    Locked,
    Active,
}

/// <summary>Where this browser stands, which decides the screen it shows.</summary>
/// <param name="Local">Whether it is on the host computer, where a few extra things are allowed.</param>
public sealed record SessionReport(
    SessionStatus Status,
    bool PasswordResetRequired,
    bool Local,
    SetupStep? SetupStep = null,
    string? UserName = null,
    Guid? SessionId = null,
    Guid? Epoch = null,
    int? RecoveryCodesRemaining = null,
    DateTimeOffset? ProtectedUntil = null);

public sealed record AntiforgeryToken(string Token);

public sealed record ClaimRequest(string SetupCode, string UserName, string Password);

public sealed record SignInRequest(string UserName, string Password);

/// <param name="Code">A recovery code, or a reset code issued at the host.</param>
public sealed record RecoverRequest(string Code, string NewPassword);

public sealed record UnlockRequest(string Password);

public sealed record ConfirmPasswordRequest(string Password);

/// <summary>The password, or from a phone what it signed after the owner's fingerprint.</summary>
public sealed record ProofRequest(string? Password = null, string? Signature = null);

public sealed record AddFingerprintRequest(string Password, string PublicKey);

/// <summary>What to sign once, as <c>omnethry-{open|approve}-v1\n{device id}\n{challenge}</c>.</summary>
public sealed record ChallengeReply(string Challenge);

/// <param name="UnpairDevices">Also remove every paired phone and tablet.</param>
public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword, bool UnpairDevices = false);

/// <param name="Password">Needed except while first-run setup is still making the first codes.</param>
public sealed record RecoveryCodesRequest(string? Password = null);

public sealed record RecoveryCodesReply(IReadOnlyList<string> Codes);

/// <param name="Until">When protected records close again unless the owner is still using them.</param>
public sealed record ProtectedReply(DateTimeOffset Until);

/// <summary>
/// The ceremonies that carry secrets, and session bookkeeping. Everything else that changes data
/// is a command.
/// </summary>
internal static class AuthEndpoints
{
    public static void MapAuth(this IEndpointRouteBuilder api)
    {
        var auth = api.MapGroup("/auth").WithTags("Authentication");

        auth.MapGet("/session", GetSession).WithName("getSession");
        auth.MapGet("/antiforgery", GetAntiforgeryToken).WithName("getAntiforgeryToken");

        api.MapPost("/setup/claim", Claim).WithName("claim").WithTags("Setup").RequireLocal();
        auth.MapPost("/sign-in", SignIn).WithName("signIn");
        auth.MapPost("/recover", Recover).WithName("recover").RequireLocal();

        auth.MapPost("/unlock", Unlock).WithName("unlock")
            .RequireAuthorization(Policies.AnyWebSession).RequireEpoch();
        auth.MapPost("/activity", Activity).WithName("reportActivity")
            .RequireAuthorization(Policies.WebSession).RequireEpoch();
        auth.MapPost("/confirm", ConfirmPassword).WithName("confirmPassword").RequireAuthorization().RequireEpoch();
        auth.MapPost("/protected/open", OpenProtected)
            .WithName("openProtected").RequireAuthorization().RequireEpoch();
        auth.MapPost("/protected/keep", KeepProtected)
            .WithName("keepProtected").RequireAuthorization().RequireEpoch();
        auth.MapPost("/protected/close", CloseProtected)
            .WithName("closeProtected").RequireAuthorization().RequireEpoch();
        auth.MapPost("/approve", Approve)
            .WithName("approve").RequireAuthorization().RequireEpoch();
        auth.MapPost("/fingerprint", AddFingerprint)
            .WithName("addFingerprint").RequireAuthorization().RequireEpoch();
        auth.MapPost("/fingerprint/remove", RemoveFingerprint)
            .WithName("removeFingerprint").RequireAuthorization().RequireEpoch();
        auth.MapPost("/fingerprint/challenge", FingerprintChallenge)
            .WithName("fingerprintChallenge").RequireAuthorization().RequireEpoch();
        auth.MapPost("/password", ChangePassword).WithName("changePassword")
            .RequireAuthorization(Policies.WebSession).RequireEpoch().RequireLocal();
        auth.MapPost("/recovery-codes", GenerateRecoveryCodes).WithName("generateRecoveryCodes")
            .RequireAuthorization(Policies.WebSession).RequireEpoch().RequireLocal();
    }

    private static async Task<SessionReport> GetSession(
        HttpContext http, OwnerService owner, HostEpoch epoch, CancellationToken cancel)
    {
        if (http.Features.Get<SessionState>() is not { } session)
        {
            var state = await owner.GetStateAsync(cancel);
            return new SessionReport(
                state.Claimed ? SessionStatus.SignedOut : SessionStatus.Unclaimed, state.PasswordResetRequired,
                http.IsLocal());
        }

        var profile = await owner.GetProfileAsync(cancel);
        var current = await epoch.CurrentAsync(cancel);
        return session.Locked
            ? new SessionReport(SessionStatus.Locked, false, http.IsLocal(), UserName: profile.UserName,
                SessionId: session.SessionId, Epoch: current)
            : new SessionReport(SessionStatus.Active, false, http.IsLocal(), profile.SetupStep, profile.UserName,
                session.SessionId, current, profile.RecoveryCodesRemaining,
                session.ProtectedUntil?.ToDateTimeOffset());
    }

    private static AntiforgeryToken GetAntiforgeryToken(HttpContext http, IAntiforgery antiforgery) =>
        new(antiforgery.GetAndStoreTokens(http).RequestToken!);

    private static async Task<NoContent> Claim(
        ClaimRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        SessionCookie.Set(http, await owner.ClaimAsync(
            request.SetupCode, request.UserName, request.Password, ClientLabel.From(http.Request), cancel));
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SignIn(
        SignInRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        SessionCookie.Set(http, await owner.SignInAsync(
            request.UserName, request.Password, ClientLabel.From(http.Request),
            http.Features.Get<SessionState>()?.SessionId, !http.IsLocal(), cancel));
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> Recover(
        RecoverRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        SessionCookie.Set(http, await owner.RecoverAsync(
            request.Code, request.NewPassword, ClientLabel.From(http.Request), cancel));
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> Unlock(
        UnlockRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        await owner.UnlockAsync(Session(http), request.Password, !http.IsLocal(), cancel);
        return TypedResults.NoContent();
    }

    /// <summary>Entering the password again, for a change that asks for it.</summary>
    private static async Task<NoContent> ConfirmPassword(
        ConfirmPasswordRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        if (http.Features.Get<DeviceState>() is { } device)
        {
            await owner.ConfirmDeviceAsync(device, request.Password, !http.IsLocal(), cancel);
        }
        else
        {
            await owner.ConfirmSessionAsync(Session(http), request.Password, !http.IsLocal(), cancel);
        }

        return TypedResults.NoContent();
    }

    /// <summary>Opening protected records, which signing in does not do.</summary>
    private static async Task<ProtectedReply> OpenProtected(
        ProofRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        var until = http.Features.Get<DeviceState>() is { } device
            ? await owner.OpenProtectedAsync(device, request.Password, request.Signature, !http.IsLocal(), cancel)
            : await owner.OpenProtectedAsync(Session(http), request.Password ?? string.Empty, !http.IsLocal(), cancel);
        return new ProtectedReply(until.ToDateTimeOffset());
    }

    /// <summary>Proof again, for one change that needs it at the moment.</summary>
    private static async Task<ProtectedReply> Approve(
        ProofRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        var until = http.Features.Get<DeviceState>() is { } device
            ? await owner.ApproveAsync(device, request.Password, request.Signature, !http.IsLocal(), cancel)
            : await owner.ApproveAsync(Session(http), request.Password ?? string.Empty, !http.IsLocal(), cancel);
        return new ProtectedReply(until.ToDateTimeOffset());
    }

    private static async Task<NoContent> AddFingerprint(
        AddFingerprintRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        await owner.AddFingerprintAsync(Device(http), request.Password, request.PublicKey, !http.IsLocal(), cancel);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> RemoveFingerprint(
        HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        await owner.RemoveFingerprintAsync(Device(http), cancel);
        return TypedResults.NoContent();
    }

    private static async Task<ChallengeReply> FingerprintChallenge(
        HttpContext http, DeviceRegistry devices, CancellationToken cancel) =>
        new(await devices.ChallengeAsync(Device(http).DeviceId, cancel));

    /// <summary>Only a paired phone has a fingerprint to prove.</summary>
    private static DeviceState Device(HttpContext http) =>
        http.Features.Get<DeviceState>()
        ?? throw new RequestRefusedException("device.required", FailureKind.Forbidden);

    private static async Task<ProtectedReply> KeepProtected(
        HttpContext http, Sessions sessions, DeviceRegistry devices, CancellationToken cancel)
    {
        var until = http.Features.Get<DeviceState>() is { } device
            ? await devices.KeepProtectedAsync(device.DeviceId, cancel)
            : await sessions.KeepProtectedAsync(Session(http).SessionId, cancel);
        return new ProtectedReply(until.ToDateTimeOffset());
    }

    private static async Task<NoContent> CloseProtected(
        HttpContext http, Sessions sessions, DeviceRegistry devices, CancellationToken cancel)
    {
        if (http.Features.Get<DeviceState>() is { } device)
        {
            await devices.CloseProtectedAsync(device.DeviceId, cancel);
        }
        else
        {
            await sessions.CloseProtectedAsync(Session(http).SessionId, cancel);
        }

        return TypedResults.NoContent();
    }

    private static async Task<NoContent> Activity(HttpContext http, Sessions sessions, CancellationToken cancel)
    {
        await sessions.ActivityAsync(Session(http).SessionId, cancel);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> ChangePassword(
        ChangePasswordRequest request, HttpContext http, OwnerService owner, CancellationToken cancel)
    {
        await owner.ChangePasswordAsync(
            Session(http), request.CurrentPassword, request.NewPassword, request.UnpairDevices, cancel);
        return TypedResults.NoContent();
    }

    private static async Task<RecoveryCodesReply> GenerateRecoveryCodes(
        RecoveryCodesRequest request, HttpContext http, OwnerService owner, CancellationToken cancel) =>
        new(await owner.GenerateRecoveryCodesAsync(Session(http), request.Password, cancel));

    private static SessionState Session(HttpContext http) => http.Features.GetRequiredFeature<SessionState>();
}
