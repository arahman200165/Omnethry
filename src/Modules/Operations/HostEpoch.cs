using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

public sealed record InstallationIdentity(Guid InstallationId, Guid Epoch);

/// <summary>Every authenticated mutation states the epoch it was prepared against.</summary>
public sealed class HostEpoch(OperationsDbContext database) : IInstallationIdentity
{
    public async Task<Guid> InstallationIdAsync(CancellationToken cancellationToken) =>
        (await InstallationAsync(cancellationToken)).InstallationId;

    public Task<InstallationIdentity> InstallationAsync(CancellationToken cancellationToken) =>
        database.Installations.Select(i => new InstallationIdentity(i.Id, i.Epoch)).SingleAsync(cancellationToken);

    public Task<Guid> CurrentAsync(CancellationToken cancellationToken) =>
        database.Installations.Select(i => i.Epoch).SingleAsync(cancellationToken);

    /// <summary>The current epoch is never substituted for one that is missing or stale.</summary>
    public async Task RequireAsync(Guid? supplied, CancellationToken cancellationToken) =>
        Require(supplied, await CurrentAsync(cancellationToken));

    /// <summary>
    /// The same, inside a write transaction: the epoch cannot then change before it commits.
    /// </summary>
    internal async Task RequireAndHoldAsync(Guid? supplied, CancellationToken cancellationToken) =>
        Require(supplied, (await database.Database
            .SqlQueryRaw<Guid>("SELECT epoch FROM operations.installation FOR SHARE")
            .ToListAsync(cancellationToken)).Single());

    private static void Require(Guid? supplied, Guid current)
    {
        if (supplied is null || supplied == Guid.Empty)
        {
            throw new RequestRefusedException("epoch_required", FailureKind.PreconditionRequired);
        }

        if (supplied != current)
        {
            throw new RequestRefusedException("epoch_mismatch", FailureKind.Conflict);
        }
    }
}
