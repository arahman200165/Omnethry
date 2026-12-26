using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Configuration;
using Omnethry.Kernel;
using Omnethry.Modules.Operations;

namespace Omnethry.Host.Network;

/// <summary>
/// The one part of Kestrel's configuration that changes while the host runs. Kestrel adds and
/// removes the endpoint as it reloads, and leaves the loopback address alone.
/// </summary>
internal sealed class ListenerConfiguration : ConfigurationProvider, IConfigurationSource
{
    public ListenerConfiguration() => Root = new ConfigurationBuilder().Add(this).Build();

    public IConfiguration Root { get; }

    public IConfigurationProvider Build(IConfigurationBuilder builder) => this;

    public void Set(string? url)
    {
        var data = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
        if (url is not null)
        {
            data["Kestrel:Endpoints:Lan:Url"] = url;
        }

        Data = data;
        OnReload();
    }
}

public enum LanState
{
    Off,
    Listening,
    Failed,
}

/// <param name="Problem">A stable code, when the listener should be on and is not.</param>
internal sealed record LanStatus(LanState State, string? Address = null, int? Port = null, string? Problem = null);

/// <summary>Brings the home-network listener into line with what the owner chose.</summary>
internal sealed partial class LanListener(
    ListenerConfiguration configuration,
    HostCertificate certificate,
    INetworkAdapters adapters,
    LanSignal signal,
    IServiceScopeFactory scopes,
    ILogger<LanListener> logger) : BackgroundService
{
    /// <summary>How often an address that has come or gone is noticed.</summary>
    private static readonly TimeSpan Recheck = TimeSpan.FromSeconds(30);

    private static readonly TimeSpan BindWait = TimeSpan.FromSeconds(10);

    private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);

    private CancellationTokenSource closing = new();

    public static string HostName => Environment.MachineName.ToLowerInvariant();

    public LanStatus Status { get; private set; } = new(LanState.Off);

    /// <summary>The endpoint requests may arrive on from the network, while there is one.</summary>
    public IPEndPoint? Active { get; private set; }

    /// <summary>Cancelled when the listener closes, so that long responses end with it.</summary>
    public CancellationToken Closing => closing.Token;

    /// <summary>Called once the host has checked that its own addresses are safe.</summary>
    public void Allow() => ready.TrySetResult();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await ready.Task.WaitAsync(stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var before = Status;
                await ApplyAsync(stoppingToken);
                if (Status != before)
                {
                    await AnnounceAsync(stoppingToken);
                }
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                LogFailed(logger, exception.GetType().Name);
            }

            using var due = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            due.CancelAfter(Recheck);
            try
            {
                await signal.WaitAsync(due.Token);
            }
            catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
            {
                // Time to look again.
            }
        }
    }

    private async Task ApplyAsync(CancellationToken cancellationToken)
    {
        LanEndpoint? wanted;
        Guid installation;
        await using (var scope = scopes.CreateAsyncScope())
        {
            wanted = await scope.ServiceProvider.GetRequiredService<LanSettings>().GetAsync(cancellationToken);
            installation = wanted is null
                ? Guid.Empty
                : (await scope.ServiceProvider.GetRequiredService<HostEpoch>()
                    .InstallationAsync(cancellationToken)).InstallationId;
        }

        if (wanted is null)
        {
            Close(new LanStatus(LanState.Off));
            return;
        }

        var address = IPAddress.Parse(wanted.Address);
        if (!adapters.PrivateAddresses().Any(a => a.Address == wanted.Address))
        {
            Close(new LanStatus(LanState.Failed, wanted.Address, wanted.Port, "network.address_unavailable"));
            return;
        }

        var endpoint = new IPEndPoint(address, wanted.Port);
        if (endpoint.Equals(Active) && Status.State == LanState.Listening)
        {
            return;
        }

        Close(new LanStatus(LanState.Off));

        // Kestrel only logs an endpoint it cannot open on reload, so the answer is found first.
        if (!await CanBindAsync(endpoint, cancellationToken))
        {
            Status = new LanStatus(LanState.Failed, wanted.Address, wanted.Port, "network.port_in_use");
            return;
        }

        certificate.Load(installation, address, HostName);
        closing = new CancellationTokenSource();
        Active = endpoint;
        configuration.Set($"https://{endpoint}");
        Status = await AcceptsAsync(endpoint, cancellationToken)
            ? new LanStatus(LanState.Listening, wanted.Address, wanted.Port)
            : new LanStatus(LanState.Failed, wanted.Address, wanted.Port, "network.listen_failed");
    }

    private void Close(LanStatus next)
    {
        Status = next;
        if (Active is null)
        {
            return;
        }

        Active = null;
        closing.Cancel();
        configuration.Set(null);
    }

    private async Task AnnounceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<IChangeNotices>()
            .AnnounceAsync(new ChangeNotice(ChangeTopics.Network), cancellationToken);
    }

    /// <summary>A port just released can take a moment to be free again.</summary>
    private static async Task<bool> CanBindAsync(IPEndPoint endpoint, CancellationToken cancellationToken)
    {
        for (var attempt = 0; attempt < 20; attempt++)
        {
            using var probe = new Socket(endpoint.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
            try
            {
                probe.Bind(endpoint);
                return true;
            }
            catch (SocketException)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(250), cancellationToken);
            }
        }

        return false;
    }

    private static async Task<bool> AcceptsAsync(IPEndPoint endpoint, CancellationToken cancellationToken)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(BindWait);
        while (!limit.IsCancellationRequested)
        {
            using var client = new TcpClient();
            try
            {
                await client.ConnectAsync(endpoint, limit.Token);
                return true;
            }
            catch (SocketException)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(100), cancellationToken);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                break;
            }
        }

        return false;
    }

    [LoggerMessage(EventId = 2009, Level = LogLevel.Warning,
        Message = "The home-network listener could not be updated ({ExceptionType}); it will be tried again")]
    private static partial void LogFailed(ILogger logger, string exceptionType);
}
