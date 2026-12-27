using System.Diagnostics;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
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
            .RequireAuthorization(Policies.AnySession)
            .WithMetadata(new RequestSizeLimitAttribute(DeviceEndpoints.MaximumCommandBytes));
        api.MapGet("/commands/{id:guid}", Receipt).WithName("getCommandReceipt").WithTags("Commands")
            .RequireAuthorization().RequireEpoch();
        api.MapGet("/jobs/{id:guid}", (Guid id, JobQuery jobs, CancellationToken cancel) => jobs.GetAsync(id, cancel))
            .WithName("getJob").WithTags("Jobs").RequireAuthorization();

        var preferences = api.MapGroup("/preferences").WithTags("Preferences").RequireAuthorization();
        preferences.MapGet("", (PreferencesQuery query, CancellationToken cancel) => query.GetAsync(cancel))
            .WithName("getPreferences");
        preferences.MapGet("/options", () => PreferenceOptions.Current).WithName("getPreferenceOptions");

        api.MapGet("/shortcuts",
                (HttpContext http, ShortcutQuery shortcuts, CancellationToken cancel) => shortcuts.GetAsync(
                    http.Features.Get<DeviceState>()?.OwnerId
                        ?? http.Features.GetRequiredFeature<SessionState>().OwnerId,
                    cancel))
            .WithName("getShortcuts").WithTags("Preferences").RequireAuthorization();

        // Not a command: the answer is a secret, and nothing the owner did changes.
        api.MapPost("/drafts/key",
                (HttpContext http, DraftKeys keys, CancellationToken cancel) =>
                    keys.GetAsync(http.Features.GetRequiredFeature<SessionState>().OwnerId, cancel))
            .WithName("getDraftKey").WithTags("Security").RequireAuthorization(Policies.WebSession).RequireEpoch();
        api.MapGet("/sessions",
                (HttpContext http, Sessions sessions, CancellationToken cancel) =>
                    sessions.ListAsync(http.Features.Get<SessionState>()?.SessionId ?? Guid.Empty, cancel))
            .WithName("getSessions").WithTags("Security").RequireAuthorization();
        api.MapGet("/security-events",
                (SecurityLog log, CancellationToken cancel) => log.RecentAsync(RecentEvents, cancel))
            .WithName("getSecurityEvents").WithTags("Security").RequireAuthorization();
    }

    private static async Task<CommandReceipt> Command(
        CommandEnvelope command, HttpContext http, CommandDispatcher dispatcher, CancellationToken cancel)
    {
        var session = http.Features.Get<SessionState>();
        var receipt = await dispatcher.DispatchAsync(command, Context(http), cancel);

        // A command that ended this session leaves nothing for the cookie to point at.
        if (session is not null && (command.Type is "session.revoke_all"
            || (command.Type is "session.revoke" && command.SubjectId == session.SessionId)))
        {
            SessionCookie.Clear(http);
        }

        return receipt;
    }

    /// <summary>For a client whose command may or may not have arrived.</summary>
    private static async Task<CommandReceipt> Receipt(
        Guid id, HttpContext http, CommandDispatcher dispatcher, HostEpoch epoch, CancellationToken cancel) =>
        await dispatcher.FindAsync(id, await epoch.CurrentAsync(cancel), Context(http), cancel);

    /// <summary>Who is asking, taken from the credential that authenticated the request.</summary>
    private static CommandContext Context(HttpContext http)
    {
        var correlation = Activity.Current?.TraceId.ToString() ?? http.TraceIdentifier;
        if (http.Features.Get<DeviceState>() is { } device)
        {
            return new CommandContext(device.OwnerId, null, false, device.DeviceId, correlation, http.IsLocal());
        }

        var session = http.Features.GetRequiredFeature<SessionState>();
        return new CommandContext(
            session.OwnerId, session.SessionId, session.Locked, Devices.Browser, correlation, http.IsLocal());
    }
}
