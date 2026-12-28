using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;

namespace Omnethry.Host.Security;

/// <summary>
/// A paired device sends a short-lived access token. It is looked up on every request, so
/// unpairing takes effect at once.
/// </summary>
internal sealed class DeviceAuthentication(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    DeviceRegistry devices) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Device";

    private const string Prefix = "Bearer ";

    public static bool IsBearer(HttpRequest request) =>
        request.Headers.Authorization.ToString().StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers.Authorization.ToString();
        if (!Request.Path.StartsWithSegments("/api")
            || !IsBearer(Request)
            || header.Length > 200
            || await devices.ResolveAsync(header[Prefix.Length..], Context.RequestAborted) is not { } device)
        {
            return AuthenticateResult.NoResult();
        }

        Context.Features.Set(device);
        Context.RequestServices.GetRequiredService<ProtectedAccess>().Revealed = device.ProtectedUntil is not null;
        var identity = new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, device.OwnerId.ToString())], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }
}
