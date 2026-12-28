using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>
/// Planning's rows about records that are deleted for good. What belongs to a deleted project stays
/// and is no longer in one.
/// </summary>
internal sealed class PlanningPurge(
    PlanningDbContext database,
    Planner planner,
    IRecordRegistry records,
    IRecordReader reader,
    ProtectedAccess access) : IRecordPurge
{
    public async Task<IReadOnlyList<PurgeEffect>> EffectsAsync(
        IReadOnlyList<RecordKindOf> purged, Guid ownerId, CancellationToken cancellationToken)
    {
        var ids = purged.Select(r => r.Id).ToArray();
        List<PurgeEffect> effects = [];
        var items = await database.ProjectItems.AsNoTracking()
            .Where(i => i.OwnerId == ownerId && ids.Contains(i.ProjectId) && !ids.Contains(i.RecordId))
            .ToListAsync(cancellationToken);
        var shown = (await reader.ReadAsync([.. items.Select(i => i.RecordId)], ownerId, cancellationToken))
            .Where(r => access.Shows(r.Sensitivity)).Select(r => r.Id).ToHashSet();
        effects.AddRange(items.Where(i => shown.Contains(i.RecordId)).GroupBy(i => i.ProjectId)
            .Select(g => new PurgeEffect(g.Key, "members", g.Count())));

        var steps = await database.ChecklistItems.Where(i => ids.Contains(i.EntityId)).GroupBy(i => i.EntityId)
            .Select(g => new { g.Key, Count = g.Count() }).ToListAsync(cancellationToken);
        effects.AddRange(steps.Select(s => new PurgeEffect(s.Key, "checklist", s.Count)));
        var reminders = await database.Reminders.Where(r => ids.Contains(r.RecordId)).GroupBy(r => r.RecordId)
            .Select(g => new { g.Key, Count = g.Count() }).ToListAsync(cancellationToken);
        effects.AddRange(reminders.Select(r => new PurgeEffect(r.Key, "reminders", r.Count)));
        return effects;
    }

    public async Task PurgeAsync(
        IReadOnlyList<RecordKindOf> purged, CommandContext context, CancellationToken cancellationToken)
    {
        var ids = purged.Select(r => r.Id).ToArray();
        var owner = context.ActorId;
        await planner.SerializeAsync(cancellationToken);
        var left = await database.ProjectItems.AsNoTracking()
            .Where(i => i.OwnerId == owner && ids.Contains(i.ProjectId) && !ids.Contains(i.RecordId))
            .Select(i => i.RecordId).ToListAsync(cancellationToken);

        await database.ProjectItems
            .Where(i => i.OwnerId == owner && (ids.Contains(i.RecordId) || ids.Contains(i.ProjectId)))
            .ExecuteDeleteAsync(cancellationToken);
        await database.ChecklistItems.Where(i => i.OwnerId == owner && ids.Contains(i.EntityId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.Tasks.Where(t => t.OwnerId == owner && ids.Contains(t.EntityId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.Projects.Where(p => p.OwnerId == owner && ids.Contains(p.EntityId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.StatusChanges.Where(c => c.OwnerId == owner && ids.Contains(c.EntityId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.Commitments.Where(c => c.OwnerId == owner && ids.Contains(c.RecordId))
            .ExecuteDeleteAsync(cancellationToken);
        await database.Reminders.Where(r => r.OwnerId == owner && ids.Contains(r.RecordId))
            .ExecuteDeleteAsync(cancellationToken);

        foreach (var member in left.Order())
        {
            // Allowed while protected records are closed: it says only that they are in no project.
            await records.HoldForFilingAsync(member, context, cancellationToken);
            await records.TouchAsync(member, new RecordChange(null, ["project"]), cancellationToken);
        }
    }
}
