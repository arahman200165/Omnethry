using System.Net;
using Omnethry.Host.Network;

namespace Omnethry.Host.Security;

/// <summary>Whether a request came from this computer or over the home network.</summary>
internal sealed record Reach(bool Local);

internal static class RequestReach
{
    private static readonly string[] LocalHosts = ["localhost", "127.0.0.1", "[::1]", "::1"];

    /// <summary>
    /// Holds each door to its own rules. The loopback listener takes this computer only; the
    /// network listener takes private addresses only. Each answers only to its own names, so that
    /// a web page cannot reach either through a name of its own (DNS rebinding).
    /// </summary>
    public static void UseReach(this IApplicationBuilder app) => app.Use((context, next) =>
    {
        var connection = context.Connection;
        var listener = context.RequestServices.GetRequiredService<LanListener>().Active;

        // In-memory transports have no addresses.
        var network = listener is not null
            && connection.LocalPort == listener.Port
            && listener.Address.Equals(Plain(connection.LocalIpAddress));
        var remote = Plain(connection.RemoteIpAddress);
        var allowed = remote is null || IPAddress.IsLoopback(remote) || (network && NetworkAdapters.IsPrivate(remote));
        if (!allowed)
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        }

        var host = context.Request.Host.Host;
        var named = network
            ? string.Equals(host, listener!.Address.ToString(), StringComparison.OrdinalIgnoreCase)
                || string.Equals(host, LanListener.HostName, StringComparison.OrdinalIgnoreCase)
                || string.Equals(host, $"{LanListener.HostName}.local", StringComparison.OrdinalIgnoreCase)
            : LocalHosts.Contains(host, StringComparer.OrdinalIgnoreCase);
        if (!named)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return Task.CompletedTask;
        }

        context.Features.Set(new Reach(!network));
        return next(context);
    });

    public static bool IsLocal(this HttpContext context) => context.Features.Get<Reach>() is not { Local: false };

    /// <summary>For what only someone at the computer may do.</summary>
    public static RouteHandlerBuilder RequireLocal(this RouteHandlerBuilder endpoint) =>
        endpoint.AddEndpointFilter(async (context, next) => context.HttpContext.IsLocal()
            ? await next(context)
            : throw new Omnethry.Kernel.RequestRefusedException("host.local_only", Omnethry.Kernel.FailureKind.Forbidden));

    private static IPAddress? Plain(IPAddress? address) =>
        address is { IsIPv4MappedToIPv6: true } ? address.MapToIPv4() : address;
}
