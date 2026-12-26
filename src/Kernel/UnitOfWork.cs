namespace Omnethry.Kernel;

/// <summary>
/// One short database transaction shared by every module it touches. A call made inside another
/// joins it. Never call the network or run model inference inside one.
/// </summary>
public interface IUnitOfWork
{
    Task<T> ExecuteAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken cancellationToken);

    /// <summary>
    /// Runs once the current transaction has committed, and never if it rolls back. With no
    /// transaction open it runs at once.
    /// </summary>
    void AfterCommit(Action action);
}

/// <summary>A module's own expiry rules, run at startup and then daily.</summary>
public interface IRetentionTask
{
    Task PruneAsync(CancellationToken cancellationToken);
}
