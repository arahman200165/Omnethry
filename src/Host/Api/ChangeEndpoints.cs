using System.Net.ServerSentEvents;
using System.Runtime.CompilerServices;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Omnethry.Host.Network;
using Omnethry.Host.Security;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Api;

/// <summary>
/// Server-sent notices that something changed. Listening never counts as activity, so it cannot
/// hold off the idle lock.
/// </summary>
internal static partial class ChangeEndpoints
{
    private const double DefaultHeartbeatSeconds = 20;

    /// <summary>How long without another record notice counts as the end of a burst.</summary>
    private static readonly TimeSpan Settle = TimeSpan.FromMilliseconds(150);

    private const int MostSettles = 20;

    public static void MapChanges(this IEndpointRouteBuilder api) =>
        // Declared as a plain result, or the description would show the stream's envelope rather than
        // the notice that each event's data holds.
        api.MapGet("/changes", IResult (
                    HttpContext http, ChangeHub hub, IServiceScopeFactory scopes, LanListener listener,
                    IHostApplicationLifetime lifetime, IConfiguration configuration, ILoggerFactory logs) =>
                Changes(http, hub, scopes, listener, lifetime, configuration, logs.CreateLogger("Omnethry.Host.Changes")))
            .WithName("getChanges").WithTags("Changes")
            .RequireAuthorization(Policies.AnySession)
            .Produces<ChangeNotice>(StatusCodes.Status200OK, "text/event-stream");

    private static ServerSentEventsResult<ChangeNotice> Changes(
        HttpContext http,
        ChangeHub hub,
        IServiceScopeFactory scopes,
        LanListener listener,
        IHostApplicationLifetime lifetime,
        IConfiguration configuration,
        ILogger logger)
    {
        http.Response.Headers.CacheControl = "no-store";
        var heartbeat = TimeSpan.FromSeconds(
            configuration.GetValue("Changes:HeartbeatSeconds", DefaultHeartbeatSeconds));
        var device = http.Features.Get<DeviceState>();
        var token = device is null ? http.Request.Cookies[SessionCookie.Name(http.Request)]! : null;
        var locked = device is null && http.Features.GetRequiredFeature<SessionState>().Locked;

        // A stream over the network ends when the network listener does.
        var closed = http.IsLocal() ? CancellationToken.None : listener.Closing;

        // Once the stream has started, an exception would be logged whole by the server, so none
        // leaves here. A stream that cannot check its credential ends, and the client connects again.
        async Task<(bool Known, bool? Locked)> ResolveAsync(CancellationToken cancellationToken)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                if (device is not null)
                {
                    // The access token may run out while the stream is open; the pairing is what counts.
                    var paired = await scope.ServiceProvider.GetRequiredService<DeviceRegistry>()
                        .IsPairedAsync(device.DeviceId, cancellationToken);
                    return (true, paired ? false : null);
                }

                var session = await scope.ServiceProvider.GetRequiredService<Sessions>()
                    .ResolveAsync(token!, cancellationToken);
                return (true, session?.Locked);
            }
            catch (Exception exception)
            {
                if (!cancellationToken.IsCancellationRequested)
                {
                    LogCheckFailed(logger, exception.GetType().Name);
                }

                return (false, null);
            }
        }

        return TypedResults.ServerSentEvents(StreamAsync(
            hub, ResolveAsync, locked, heartbeat, lifetime.ApplicationStopping, closed, http.RequestAborted));
    }

    private static async IAsyncEnumerable<SseItem<ChangeNotice>> StreamAsync(
        ChangeHub hub,
        Func<CancellationToken, Task<(bool Known, bool? Locked)>> resolveAsync,
        bool locked,
        TimeSpan heartbeat,
        CancellationToken stopping,
        CancellationToken closed,
        [EnumeratorCancellation] CancellationToken aborted)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(stopping, closed, aborted);
        using var subscription = hub.Subscribe();

        // Sends the headers at once, so that the client knows it is listening.
        yield return Item(new ChangeNotice(ChangeTopics.Ping));

        var pending = new Queue<ChangeNotice>();
        while (true)
        {
            var (open, notice) = pending.TryDequeue(out var queued)
                ? (true, queued)
                : await NextAsync(subscription.Notices, heartbeat, stop.Token);
            if (!open)
            {
                yield break;
            }

            // A bulk change sends a notice per record. A client reads its list again either way.
            if (notice is { Topic: ChangeTopics.Record })
            {
                notice = await CollapseAsync(notice, subscription.Notices, pending, stop.Token);
            }

            // Checked before anything is sent: a session or pairing that has ended hears nothing more.
            var (known, nowLocked) = await resolveAsync(stop.Token);
            if (!known)
            {
                yield break;
            }

            if (nowLocked is null)
            {
                yield return Item(new ChangeNotice(ChangeTopics.Session));
                yield break;
            }

            // Idle locking happens without any request, so it is noticed here.
            if (nowLocked.Value != locked)
            {
                locked = nowLocked.Value;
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

    /// <summary>
    /// Waits for record notices to stop arriving. Several records changed at once then become one
    /// notice that names none of them.
    /// </summary>
    private static async Task<ChangeNotice> CollapseAsync(
        ChangeNotice first, ChannelReader<ChangeNotice> notices, Queue<ChangeNotice> others,
        CancellationToken stop)
    {
        var several = false;
        for (var quiet = 0; quiet < MostSettles; quiet++)
        {
            var more = false;
            while (notices.TryRead(out var next))
            {
                if (next.Topic == ChangeTopics.Record)
                {
                    more = true;
                    several |= next.Id != first.Id;
                    first = several ? first : next;
                }
                else
                {
                    others.Enqueue(next);
                }
            }

            if (quiet > 0 && !more)
            {
                break;
            }

            // Cancelled when the stream is ending, which the caller then notices.
            await Task.Delay(Settle, stop).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }

        return several ? new ChangeNotice(ChangeTopics.Record) : first;
    }

    private static SseItem<ChangeNotice> Item(ChangeNotice notice) => new(notice);

    [LoggerMessage(EventId = 2005, Level = LogLevel.Warning,
        Message = "Closing a change stream: its session could not be checked ({ExceptionType})")]
    private static partial void LogCheckFailed(ILogger logger, string exceptionType);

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
