using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Every authenticated mutation states the epoch it was prepared against.</summary>
public sealed class HostEpoch(OperationsDbContext database)
{
    public Task<Guid> CurrentAsync(CancellationToken cancellationToken) =>
        database.Installations.Select(i => i.Epoch).SingleAsync(cancellationToken);

    /// <summary>The current epoch is never substituted for one that is missing or stale.</summary>
    public async Task RequireAsync(Guid? supplied, CancellationToken cancellationToken)
    {
        if (supplied is null || supplied == Guid.Empty)
        {
            throw new RequestRefusedException("epoch_required", FailureKind.PreconditionRequired);
        }

        if (supplied != await CurrentAsync(cancellationToken))
        {
            throw new RequestRefusedException("epoch_mismatch", FailureKind.Conflict);
        }
    }
}
