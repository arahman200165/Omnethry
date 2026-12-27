namespace Omnethry.Kernel;

/// <summary>
/// Tells open clients that something changed, so that they can read it again. It never carries
/// content.
/// </summary>
/// <param name="Topic">One of <see cref="ChangeTopics"/>.</param>
public sealed record ChangeNotice(string Topic, Guid? Id = null, long? Revision = null);

public static class ChangeTopics
{
    public const string Record = "record";
    public const string Preferences = "preferences";

    /// <summary>The tags or the lenses changed.</summary>
    public const string Tags = "tags";

    /// <summary>A session began, ended, locked or unlocked. A locked client hears only this.</summary>
    public const string Session = "session";

    /// <summary>A device was paired, renamed or unpaired.</summary>
    public const string Devices = "devices";

    /// <summary>The home-network listener was turned on or off, or failed to start.</summary>
    public const string Network = "network";

    /// <summary>The search index began or finished building.</summary>
    public const string Search = "search";

    /// <summary>A saved view was made, changed or removed.</summary>
    public const string Views = "views";

    /// <summary>Commitments, working hours or the reminder queue changed.</summary>
    public const string Planning = "planning";

    /// <summary>The owner's choices about files changed.</summary>
    public const string Files = "files";

    /// <summary>Keeps an idle connection open.</summary>
    public const string Ping = "ping";
}

/// <summary>For changes that record no event. The notice is sent once the change commits.</summary>
public interface IChangeNotices
{
    Task AnnounceAsync(ChangeNotice notice, CancellationToken cancellationToken);
}
