using System.Net.ServerSentEvents;
using System.Runtime.CompilerServices;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Omnethry.Host.Security;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Api;

/// <summary>
/// Server-sent notices that something changed. Listening never counts as activity, so it cannot
/// hold off the idle lock.
/// </summary>
internal static class ChangeEndpoints
{
    private const double DefaultHeartbeatSeconds = 20;

    public static void MapChanges(this IEndpointRouteBuilder api) =>
        // Declared as a plain result, or the description would show the stream's envelope rather than
        // the notice that each event's data holds.
        api.MapGet("/changes", IResult (
                    HttpContext http, ChangeHub hub, IServiceScopeFactory scopes,
                    IHostApplicationLifetime lifetime, IConfiguration configuration) =>
                Changes(http, hub, scopes, lifetime, configuration))
            .WithName("getChanges").WithTags("Changes")
            .RequireAuthorization(Policies.AnySession)
            .Produces<ChangeNotice>(StatusCodes.Status200OK, "text/event-stream");

    private static ServerSentEventsResult<ChangeNotice> Changes(
        HttpContext http,
        ChangeHub hub,
        IServiceScopeFactory scopes,
        IHostApplicationLifetime lifetime,
        IConfiguration configuration)
    {
        http.Response.Headers.CacheControl = "no-store";
        var heartbeat = TimeSpan.FromSeconds(
            configuration.GetValue("Changes:HeartbeatSeconds", DefaultHeartbeatSeconds));
        var token = http.Request.Cookies[SessionCookie.Name(http.Request)]!;
        var locked = http.Features.GetRequiredFeature<SessionState>().Locked;

        async Task<SessionState?> ResolveAsync(CancellationToken cancellationToken)
        {
            await using var scope = scopes.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<Sessions>()
                .ResolveAsync(token, cancellationToken);
        }

        return TypedResults.ServerSentEvents(StreamAsync(
            hub, ResolveAsync, locked, heartbeat, lifetime.ApplicationStopping, http.RequestAborted));
    }

    private static async IAsyncEnumerable<SseItem<ChangeNotice>> StreamAsync(
        ChangeHub hub,
        Func<CancellationToken, Task<SessionState?>> resolveAsync,
        bool locked,
        TimeSpan heartbeat,
        CancellationToken stopping,
        [EnumeratorCancellation] CancellationToken aborted)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(stopping, aborted);
        using var subscription = hub.Subscribe();

        // Sends the headers at once, so that the client knows it is listening.
        yield return Item(new ChangeNotice(ChangeTopics.Ping));

        while (true)
        {
            var (open, notice) = await NextAsync(subscription.Notices, heartbeat, stop.Token);
            if (!open)
            {
                yield break;
            }

            // Checked before anything is sent: a session that has ended hears nothing more.
            if (await resolveAsync(stop.Token) is not { } session)
            {
                yield return Item(new ChangeNotice(ChangeTopics.Session));
                yield break;
            }

            // Idle locking happens without any request, so it is noticed here.
            if (session.Locked != locked)
            {
                locked = session.Locked;
                yield return Item(new ChangeNotice(ChangeTopics.Session));
            }

            if (notice is null)
            {
                yield return Item(new ChangeNotice(ChangeTopics.Ping));
            }
            else if (!locked || notice.Topic == ChangeTopics.Session)
            {
                yield return Item(notice);
            }
        }
    }

    private static SseItem<ChangeNotice> Item(ChangeNotice notice) => new(notice);

    /// <summary>The next notice, or none when a heartbeat is due.</summary>
    private static async Task<(bool Open, ChangeNotice? Notice)> NextAsync(
        ChannelReader<ChangeNotice> notices, TimeSpan heartbeat, CancellationToken stop)
    {
        using var due = CancellationTokenSource.CreateLinkedTokenSource(stop);
        due.CancelAfter(heartbeat);
        try
        {
            return (true, await notices.ReadAsync(due.Token));
        }
        catch (ChannelClosedException)
        {
            return (false, null);
        }
        catch (OperationCanceledException)
        {
            return (!stop.IsCancellationRequested, null);
        }
    }
}
