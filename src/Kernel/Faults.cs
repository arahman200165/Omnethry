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

    /// <summary>A part is written but not yet accepted.</summary>
    public const string FilePartBeforeRename = "files.part_before_rename";

    /// <summary>The parts are joined but not yet checked.</summary>
    public const string FileAssembled = "files.assembled";

    /// <summary>The preview is made but not yet saved.</summary>
    public const string FilePreview = "files.preview";

    /// <summary>The file is checked but not yet in its place.</summary>
    public const string FileBeforePublish = "files.before_publish";

    /// <summary>The bytes are in place and the database does not yet know.</summary>
    public const string FilePublished = "files.published";

    /// <summary>The database change that marks a file ready has not yet committed.</summary>
    public const string FileBeforeCommit = "files.before_commit";
}

public sealed class NoFaults : IFaultPoints
{
    public Task ReachAsync(string point, CancellationToken cancellationToken) => Task.CompletedTask;
}
