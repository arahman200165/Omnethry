using Microsoft.AspNetCore.Http.Features;
using Omnethry.Host.Security;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Api;

internal static class OwnerEndpoints
{
    /// <summary>How many security events the client shows.</summary>
    private const int RecentEvents = 20;

    public const string EpochHeader = "If-Omnethry-Epoch";

    /// <summary>For authenticated changes outside the command envelope, which carries its own.</summary>
    public static RouteHandlerBuilder RequireEpoch(this RouteHandlerBuilder endpoint) =>
        endpoint.AddEndpointFilter(async (context, next) =>
        {
            var header = context.HttpContext.Request.Headers[EpochHeader].ToString();
            Guid? supplied = Guid.TryParse(header, out var value) ? value : null;
            await context.HttpContext.RequestServices.GetRequiredService<HostEpoch>()
                .RequireAsync(supplied, context.HttpContext.RequestAborted);
            return await next(context);
        });

    public static void MapOwner(this IEndpointRouteBuilder api)
    {
        api.MapPost("/commands", Command).WithName("runCommand").WithTags("Commands")
            .RequireAuthorization(Policies.AnySession);

        var preferences = api.MapGroup("/preferences").WithTags("Preferences").RequireAuthorization();
        preferences.MapGet("", (PreferencesQuery query, CancellationToken cancel) => query.GetAsync(cancel))
            .WithName("getPreferences");
        preferences.MapGet("/options", () => PreferenceOptions.Current).WithName("getPreferenceOptions");

        api.MapGet("/sessions",
                (HttpContext http, Sessions sessions, CancellationToken cancel) =>
                    sessions.ListAsync(http.Features.GetRequiredFeature<SessionState>().SessionId, cancel))
            .WithName("getSessions").WithTags("Security").RequireAuthorization();
        api.MapGet("/security-events",
                (SecurityLog log, CancellationToken cancel) => log.RecentAsync(RecentEvents, cancel))
            .WithName("getSecurityEvents").WithTags("Security").RequireAuthorization();
    }

    private static async Task<CommandReceipt> Command(
        CommandEnvelope command, HttpContext http, CommandDispatcher dispatcher, Sessions sessions,
        CancellationToken cancel)
    {
        var session = http.Features.GetRequiredFeature<SessionState>();
        var receipt = await dispatcher.DispatchAsync(
            command, new CommandContext(session.OwnerId, session.SessionId, session.Locked), cancel);

        // A command that ended this session leaves nothing for the cookie to point at.
        if (command.Type is "session.revoke_all" || (command.Type is "session.revoke" && command.SubjectId == session.SessionId))
        {
            SessionCookie.Clear(http);
        }

        return receipt;
    }
}
