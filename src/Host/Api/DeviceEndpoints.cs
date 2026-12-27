using System.Buffers.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using NodaTime;
using Omnethry.Host.Network;
using Omnethry.Host.Security;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Api;

/// <param name="Payload">What the QR code holds.</param>
/// <param name="Address">What to type where the camera cannot be used, with <paramref name="Code"/>.</param>
public sealed record PairingReply(
    string Payload, string Address, string Code, string Fingerprint, DateTimeOffset ExpiresAt);

public sealed record RedeemRequest(string Code, string PublicKey, string Signature, string Label);

public sealed record RedeemReply(
    Guid DeviceId, string RefreshToken, string AccessToken, DateTimeOffset AccessExpiresAt,
    Guid InstallationId, Guid Epoch);

public sealed record DeviceTokenRequest(Guid DeviceId, string RefreshToken, string Signature);

public sealed record DeviceStatusReport(int PendingCaptures);

public sealed record DeviceTokenReply(string RefreshToken, string AccessToken, DateTimeOffset AccessExpiresAt);

/// <param name="ContractVersion">The API contract this host speaks.</param>
/// <param name="MinimumContractVersion">The oldest a client may have been built against.</param>
/// <param name="DeviceId">The paired device asking, or none for a browser.</param>
/// <param name="Addresses">Where a paired device can currently try to reach the host.</param>
public sealed record Capabilities(
    Guid InstallationId, Guid Epoch, int ContractVersion, int MinimumContractVersion, long MaximumRequestBytes,
    IReadOnlyList<string> Features, IReadOnlyList<string> Addresses, Guid? DeviceId = null);

/// <param name="Windows">Which kind of firewall command to show the owner.</param>
public sealed record NetworkReport(
    LanState State, string HostName, bool Windows, IReadOnlyList<PrivateAddress> Adapters,
    string? Address = null, int? Port = null, string? Fingerprint = null, string? Problem = null);

/// <summary>Pairing, device tokens, and what a client needs to know about this host.</summary>
internal static class DeviceEndpoints
{
    public const long MaximumRequestBytes = 64 * 1024;

    /// <summary>A command can carry a long note, whose characters may each be escaped.</summary>
    public const long MaximumCommandBytes = 768 * 1024;

    private const int ContractVersion = 1;

    /// <summary>Marks a QR code as ours. Not a web address, so nothing outside the app can open it.</summary>
    private const string PayloadPrefix = "omnethry-pair:1:";

    public static void MapDevices(this IEndpointRouteBuilder api)
    {
        api.MapPost("/pairings", Invite).WithName("createPairing").WithTags("Devices")
            .RequireAuthorization(Policies.WebSession).RequireEpoch().RequireLocal();
        api.MapPost("/pairings/redeem", Redeem).WithName("redeemPairing").WithTags("Devices");
        api.MapPost("/device/token", Renew).WithName("renewDeviceToken").WithTags("Devices");
        api.MapPost("/device/status", ReportStatus).WithName("reportDeviceStatus").WithTags("Devices")
            .RequireAuthorization().RequireEpoch();
        api.MapGet("/devices",
                (HttpContext http, DeviceRegistry devices, CancellationToken cancel) =>
                    devices.ListAsync(http.Features.Get<DeviceState>()?.DeviceId, cancel))
            .WithName("getDevices").WithTags("Devices").RequireAuthorization();
        api.MapGet("/capabilities", GetCapabilities).WithName("getCapabilities").WithTags("Devices")
            .RequireAuthorization(Policies.AnySession);
        api.MapGet("/network", Network).WithName("getNetwork").WithTags("Devices")
            .RequireAuthorization(Policies.WebSession);
    }

    private static async Task<PairingReply> Invite(
        HttpContext http, PairingService pairing, LanListener listener, HostCertificate certificate,
        HostEpoch epoch, IClock clock, CancellationToken cancel)
    {
        var session = http.Features.GetRequiredFeature<SessionState>();
        if (clock.GetCurrentInstant() - session.AuthenticatedAt > Sessions.RecentPassword)
        {
            throw new RequestRefusedException("auth.password_required", FailureKind.Forbidden);
        }

        if (listener.Status.State != LanState.Listening || listener.Active is not { } endpoint)
        {
            throw new RequestRefusedException("network.off", FailureKind.Conflict);
        }

        var installation = await epoch.InstallationAsync(cancel);
        var invitation = await pairing.InviteAsync(session.SessionId, cancel);
        var address = endpoint.ToString();
        var payload = JsonSerializer.SerializeToUtf8Bytes(new
        {
            a = Addresses(listener),
            f = certificate.Fingerprint,
            c = invitation.Code,
            i = installation.InstallationId,
            e = installation.Epoch,
        });
        return new PairingReply(
            PayloadPrefix + Base64Url.EncodeToString(payload), address, invitation.Code, certificate.Fingerprint!,
            invitation.ExpiresAt);
    }

    private static async Task<RedeemReply> Redeem(
        RedeemRequest request, PairingService pairing, HostEpoch epoch, CancellationToken cancel)
    {
        var grant = await pairing.RedeemAsync(
            request.Code, request.PublicKey, request.Signature, request.Label, cancel);
        var installation = await epoch.InstallationAsync(cancel);
        return new RedeemReply(
            grant.DeviceId, grant.RefreshToken, grant.AccessToken, grant.AccessExpiresAt,
            installation.InstallationId, installation.Epoch);
    }

    private static async Task<DeviceTokenReply> Renew(
        DeviceTokenRequest request, PairingService pairing, CancellationToken cancel)
    {
        var grant = await pairing.RenewAsync(request.DeviceId, request.RefreshToken, request.Signature, cancel);
        return new DeviceTokenReply(grant.RefreshToken, grant.AccessToken, grant.AccessExpiresAt);
    }

    private static async Task<IResult> ReportStatus(
        DeviceStatusReport report, HttpContext http, DeviceRegistry devices, CancellationToken cancel)
    {
        // Only a paired device has anything to report about itself.
        var device = http.Features.Get<DeviceState>()
            ?? throw new RequestRefusedException("auth.forbidden", FailureKind.Forbidden);
        await devices.ReportPendingAsync(device.DeviceId, report.PendingCaptures, cancel);
        return TypedResults.NoContent();
    }

    private static async Task<Capabilities> GetCapabilities(
        HttpContext http, HostEpoch epoch, LanListener listener, CancellationToken cancel)
    {
        var installation = await epoch.InstallationAsync(cancel);
        return new Capabilities(
            installation.InstallationId, installation.Epoch, ContractVersion, ContractVersion, MaximumCommandBytes,
            ["files"], Addresses(listener), http.Features.Get<DeviceState>()?.DeviceId);
    }

    private static NetworkReport Network(
        LanListener listener, HostCertificate certificate, INetworkAdapters adapters)
    {
        var status = listener.Status;
        return new NetworkReport(
            status.State, LanListener.HostName, OperatingSystem.IsWindows(), adapters.PrivateAddresses(),
            status.Address, status.Port,
            status.State == LanState.Listening ? certificate.Fingerprint : null, status.Problem);
    }

    /// <summary>The address first, then names that may still work after the router moves it.</summary>
    private static string[] Addresses(LanListener listener) => listener.Active is { } endpoint
        ? [endpoint.ToString(), $"{LanListener.HostName}.local:{endpoint.Port}", $"{LanListener.HostName}:{endpoint.Port}"]
        : [];
}
