using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>
/// The history and the receipts of a record that is deleted for good. A receipt holds a digest of
/// what was asked, which was made from the record's content.
/// </summary>
internal sealed class OperationsPurge(OperationsDbContext database) : IRecordPurge
{
    public Task<IReadOnlyList<PurgeEffect>> EffectsAsync(
        IReadOnlyList<RecordKindOf> records, Guid ownerId, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<PurgeEffect>>([]);

    public async Task PurgeAsync(
        IReadOnlyList<RecordKindOf> records, CommandContext context, CancellationToken cancellationToken)
    {
        var ids = records.Select(r => r.Id).ToArray();
        await database.Events.Where(e => e.OwnerId == context.ActorId && ids.Contains(e.SubjectId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.Receipts
            .Where(r => r.OwnerId == context.ActorId && r.SubjectId != null && ids.Contains(r.SubjectId.Value))
            .ExecuteDeleteAsync(cancellationToken);
    }
}
