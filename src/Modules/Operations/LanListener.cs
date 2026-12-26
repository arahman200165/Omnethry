using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Where the host listens on the home network. No row means it does not.</summary>
public sealed class LanListenerSetting
{
    public required string Address { get; set; }

    public required int Port { get; set; }

    public required Instant UpdatedAt { get; set; }

    public bool Singleton { get; private set; } = true;
}

public sealed record LanEndpoint(string Address, int Port);

/// <summary>Tells the host that the setting changed, once the change has committed.</summary>
public sealed class LanSignal
{
    private readonly Channel<bool> changes = Channel.CreateBounded<bool>(
        new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });

    public void Raise() => changes.Writer.TryWrite(true);

    public async Task WaitAsync(CancellationToken cancellationToken) =>
        await changes.Reader.ReadAsync(cancellationToken);
}

public sealed class LanSettings(OperationsDbContext database)
{
    public async Task<LanEndpoint?> GetAsync(CancellationToken cancellationToken) =>
        await database.LanListeners.AsNoTracking().SingleOrDefaultAsync(cancellationToken) is { } setting
            ? new LanEndpoint(setting.Address, setting.Port)
            : null;
}

internal static class LanEvents
{
    public const string Enabled = "network.lan_enabled";
    public const string Disabled = "network.lan_disabled";
}

/// <summary>
/// Opens the host to the home network. Only from the computer itself, and only with the password:
/// it decides who can even try to connect.
/// </summary>
internal sealed class EnableLan(
    OperationsDbContext database, INetworkAdapters adapters, ISecurityAudit audit, IChangeNotices notices,
    IUnitOfWork unitOfWork, LanSignal signal, IClock clock) : ICommandHandler
{
    public const string Name = "network.lan.enable";

    private const int LowestPort = 1024;

    public string Type => Name;

    public bool LocalOnly(CommandEnvelope command, CommandContext context) => true;

    public bool NeedsRecentPassword(CommandEnvelope command, CommandContext context) => true;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var endpoint = command.PayloadAs<LanEndpoint>();
        if (!adapters.PrivateAddresses().Any(a => a.Address == endpoint.Address))
        {
            throw RequestRefusedException.Field("address", "network.address_unavailable");
        }

        if (endpoint.Port is < LowestPort or > ushort.MaxValue)
        {
            throw RequestRefusedException.Field("port", "network.port_invalid");
        }

        var setting = await database.LanListeners.SingleOrDefaultAsync(cancellationToken);
        if (setting is null)
        {
            database.LanListeners.Add(new LanListenerSetting
            {
                Address = endpoint.Address,
                Port = endpoint.Port,
                UpdatedAt = clock.GetCurrentInstant(),
            });
        }
        else
        {
            setting.Address = endpoint.Address;
            setting.Port = endpoint.Port;
            setting.UpdatedAt = clock.GetCurrentInstant();
        }

        await database.SaveChangesAsync(cancellationToken);
        await audit.RecordAsync(LanEvents.Enabled, context, cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Network), cancellationToken);
        unitOfWork.AfterCommit(signal.Raise);
        return new CommandResult();
    }
}

internal sealed class DisableLan(
    OperationsDbContext database, ISecurityAudit audit, IChangeNotices notices, IUnitOfWork unitOfWork,
    LanSignal signal) : ICommandHandler
{
    public const string Name = "network.lan.disable";

    public string Type => Name;

    public bool LocalOnly(CommandEnvelope command, CommandContext context) => true;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        if (await database.LanListeners.ExecuteDeleteAsync(cancellationToken) > 0)
        {
            await audit.RecordAsync(LanEvents.Disabled, context, cancellationToken);
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Network), cancellationToken);
            unitOfWork.AfterCommit(signal.Raise);
        }

        return new CommandResult();
    }
}
