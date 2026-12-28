using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;

namespace Omnethry.Host.Security;

/// <summary>The cookie holds an opaque token; everything about the session stays on the server.</summary>
internal static class SessionCookie
{
    public static string Name(HttpRequest request) =>
        request.IsHttps ? "__Host-omnethry_session" : "omnethry_session";

    public static void Set(HttpContext context, IssuedSession session)
    {
        var options = Options(context.Request);
        options.Expires = session.ExpiresAt;
        context.Response.Cookies.Append(Name(context.Request), session.Token, options);
    }

    public static void Clear(HttpContext context) =>
        context.Response.Cookies.Delete(Name(context.Request), Options(context.Request));

    private static CookieOptions Options(HttpRequest request) => new()
    {
        HttpOnly = true,
        Secure = request.IsHttps,
        SameSite = SameSiteMode.Strict,
        Path = "/",
        IsEssential = true,
    };
}

internal sealed class SessionAuthentication(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    Sessions sessions) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "Session";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Pages and health probes need no session, and must work without a database.
        if (!Request.Path.StartsWithSegments("/api")
            || Request.Cookies[SessionCookie.Name(Request)] is not { Length: > 0 and < 100 } token
            || await sessions.ResolveAsync(token, Context.RequestAborted) is not { } session)
        {
            return AuthenticateResult.NoResult();
        }

        Context.Features.Set(session);
        Context.RequestServices.GetRequiredService<ProtectedAccess>().Revealed = session.ProtectedUntil is not null;
        var identity = new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, session.OwnerId.ToString())], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = Context.Features.Get<SessionState>() is { Locked: true }
            ? StatusCodes.Status423Locked
            : StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    }
}

internal static class Policies
{
    /// <summary>A signed-in session, locked or not. For the few things a lock screen can do.</summary>
    public const string AnySession = "any-session";

    /// <summary>A browser session that is not locked. Paired devices are not enough.</summary>
    public const string WebSession = "web-session";

    /// <summary>A browser session, locked or not.</summary>
    public const string AnyWebSession = "any-web-session";

    private const string Caller = "Caller";

    public static IServiceCollection AddSessionAuthentication(this IServiceCollection services)
    {
        // A request is a paired device if it carries a token, and a browser otherwise.
        services.AddAuthentication(Caller)
            .AddPolicyScheme(Caller, null, options => options.ForwardDefaultSelector = context =>
                DeviceAuthentication.IsBearer(context.Request)
                    ? DeviceAuthentication.SchemeName
                    : SessionAuthentication.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, SessionAuthentication>(SessionAuthentication.SchemeName, null)
            .AddScheme<AuthenticationSchemeOptions, DeviceAuthentication>(DeviceAuthentication.SchemeName, null);
        services.AddAuthorizationBuilder()
            .AddPolicy(AnySession, policy => policy.RequireAuthenticatedUser())
            .AddPolicy(WebSession, policy => policy.RequireAuthenticatedUser()
                .RequireAssertion(context => Session(context) is { Locked: false }))
            .AddPolicy(AnyWebSession, policy => policy.RequireAuthenticatedUser()
                .RequireAssertion(context => Session(context) is not null))
            .SetDefaultPolicy(new AuthorizationPolicyBuilder()
                .RequireAuthenticatedUser()
                .RequireAssertion(context => Session(context) is { Locked: false }
                    || (context.Resource is HttpContext http && http.Features.Get<DeviceState>() is not null))
                .Build());
        return services;
    }

    private static SessionState? Session(AuthorizationHandlerContext context) =>
        context.Resource is HttpContext http ? http.Features.Get<SessionState>() : null;
}
