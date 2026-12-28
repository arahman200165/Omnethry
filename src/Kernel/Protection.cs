namespace Omnethry.Kernel;

/// <summary>
/// Whether whoever this request or command is for has opened the protected records. Sign-in does
/// not open them. It is false outside a request, so that nothing is revealed by mistake.
/// </summary>
public sealed class ProtectedAccess
{
    public bool Revealed { get; set; }

    public bool Shows(Sensitivity sensitivity) => Revealed || sensitivity != Sensitivity.Restricted;
}

/// <summary>
/// What a module knows about one record being kept inside another, which passes protection on to
/// it. Implemented by the module that owns that membership.
/// </summary>
public interface IRecordContainment
{
    /// <summary>The containers of those records that are inside one.</summary>
    Task<IReadOnlyDictionary<Guid, Guid>> ContainersAsync(
        IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);

    /// <summary>Everything inside these containers.</summary>
    Task<IReadOnlyList<Guid>> MembersAsync(
        IReadOnlyCollection<Guid> containerIds, CancellationToken cancellationToken);
}

/// <summary>Keeps what records inherit up to date. It is implemented by the owner of the records.</summary>
public interface IRecordProtection
{
    /// <summary>
    /// Works out again how protected a record and everything that takes after it is, once what it
    /// is inside of or derived from has changed. Runs inside the change's transaction. The record
    /// itself gets no revision of its own, because the change that led here gives it one.
    /// </summary>
    Task RefreshAsync(Guid recordId, Guid ownerId, CancellationToken cancellationToken);
}

/// <summary>
/// The owner proving who they are for one change that cannot be taken lightly. It is asked for at
/// the moment, however recently they signed in.
/// </summary>
public interface IApproval
{
    /// <summary>Spends a fresh approval inside the command's transaction, or refuses.</summary>
    Task SpendAsync(CommandContext context, CancellationToken cancellationToken);
}
