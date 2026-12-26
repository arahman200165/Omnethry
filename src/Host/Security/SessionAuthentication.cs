using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;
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

    public static IServiceCollection AddSessionAuthentication(this IServiceCollection services)
    {
        services.AddAuthentication(SessionAuthentication.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, SessionAuthentication>(SessionAuthentication.SchemeName, null);
        services.AddAuthorizationBuilder()
            .AddPolicy(AnySession, policy => policy.RequireAuthenticatedUser())
            .SetDefaultPolicy(new AuthorizationPolicyBuilder()
                .RequireAuthenticatedUser()
                .RequireAssertion(context =>
                    context.Resource is HttpContext http && http.Features.Get<SessionState>() is { Locked: false })
                .Build());
        return services;
    }
}
