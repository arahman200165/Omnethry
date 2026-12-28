namespace Omnethry.Kernel;

/// <summary>What the caller's credential allows at the moment a change is made.</summary>
public sealed record CredentialState(bool Locked, bool RecentPassword, bool Revealed = false);

/// <summary>
/// Asked inside a command's transaction, because a session or device can be ended between the
/// request being authenticated and the change committing.
/// </summary>
public interface ICredentialCheck
{
    /// <summary>
    /// Holds the credential still until the transaction ends. Refuses one that no longer exists.
    /// </summary>
    /// <param name="exclusive">For a change that itself ends credentials.</param>
    Task<CredentialState> HoldAsync(CommandContext context, bool exclusive, CancellationToken cancellationToken);
}

/// <summary>The security activity the owner can read. Identifiers only.</summary>
public interface ISecurityAudit
{
    Task RecordAsync(string type, CommandContext context, CancellationToken cancellationToken);
}
