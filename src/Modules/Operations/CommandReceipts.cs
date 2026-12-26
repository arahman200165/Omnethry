using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Proof that a command was applied. It holds a digest of the request, not its content.</summary>
public sealed class StoredReceipt
{
    public required Guid CommandId { get; init; }

    public required Guid ActorId { get; init; }

    public required Guid Epoch { get; init; }

    public required string Type { get; init; }

    public required byte[] Digest { get; init; }

    public long? Revision { get; init; }

    public required Instant RecordedAt { get; init; }
}

internal sealed class ReceiptRetention(OperationsDbContext database, IClock clock) : IRetentionTask
{
    private static readonly Duration Horizon = Duration.FromDays(90);

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var cutoff = clock.GetCurrentInstant() - Horizon;
        await database.Receipts.Where(r => r.RecordedAt < cutoff).ExecuteDeleteAsync(cancellationToken);
    }
}
