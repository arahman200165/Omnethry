using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Proof that a command was applied. It holds a digest of the request, not its content.</summary>
public sealed class StoredReceipt
{
    public required Guid Epoch { get; init; }

    public required Guid OwnerId { get; init; }

    public required Guid DeviceId { get; init; }

    public required Guid CommandId { get; init; }

    public required string Type { get; init; }

    public required byte[] Digest { get; init; }

    public Guid? SubjectId { get; init; }

    public long? Revision { get; init; }

    public long? ContentVersion { get; init; }

    public required List<Guid> EventIds { get; init; }

    /// <summary>For a command that covers several records: what became of each, as JSON.</summary>
    public string? Items { get; init; }

    /// <summary>Stable codes for parts of the request that could not be done.</summary>
    public List<string>? Warnings { get; init; }

    public required Instant RecordedAt { get; init; }
}

internal sealed class ReceiptRetention(OperationsDbContext database, IClock clock) : IRetentionTask
{
    /// <summary>How long a retry is recognised. An older command is refused.</summary>
    public static readonly Duration Horizon = Duration.FromDays(90);

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var cutoff = clock.GetCurrentInstant() - Horizon;
        await database.Receipts.Where(r => r.RecordedAt < cutoff).ExecuteDeleteAsync(cancellationToken);
    }
}
