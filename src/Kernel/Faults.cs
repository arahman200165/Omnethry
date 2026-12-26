namespace Omnethry.Kernel;

/// <summary>Named places where a test can stop the host, to prove nothing is lost or repeated.</summary>
public interface IFaultPoints
{
    Task ReachAsync(string point, CancellationToken cancellationToken);
}

public static class FaultPoints
{
    public const string CommandBeforeCommit = "command.before_commit";

    /// <summary>The change is durable but the client has heard nothing.</summary>
    public const string CommandAfterCommit = "command.after_commit";

    public const string JobBeforeAcknowledge = "job.before_acknowledge";
}

public sealed class NoFaults : IFaultPoints
{
    public Task ReachAsync(string point, CancellationToken cancellationToken) => Task.CompletedTask;
}
