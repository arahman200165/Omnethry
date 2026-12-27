namespace Omnethry.Kernel;

/// <summary>
/// Whether the disk that holds managed files is so full that the host only reads. Changes that free
/// space or take access away are still allowed.
/// </summary>
public interface IStorageGuard
{
    bool Critical { get; }
}

/// <summary>Which installation this is, so that files of one are never taken for another's.</summary>
public interface IInstallationIdentity
{
    Task<Guid> InstallationIdAsync(CancellationToken cancellationToken);
}

/// <summary>
/// Stops unreferenced files from being removed for a while, such as during a backup that may still
/// need them. None is registered until backups exist.
/// </summary>
public interface IBlobHold
{
    Task<bool> HeldAsync(CancellationToken cancellationToken);
}
