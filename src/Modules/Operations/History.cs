using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

internal sealed class HistoryReader(OperationsDbContext database) : IHistory
{
    public async Task<IReadOnlyList<HistoryRow>> ReadAsync(
        HistoryFilter filter, HistoryPosition? after, int take, CancellationToken cancellationToken)
    {
        var events = database.Events.AsNoTracking().Where(e => e.OwnerId == filter.OwnerId);
        if (filter.SubjectId is { } subject)
        {
            events = events.Where(e => e.SubjectId == subject);
        }

        if (filter.From is { } from)
        {
            events = events.Where(e => e.OccurredAt >= from);
        }

        if (filter.Until is { } until)
        {
            events = events.Where(e => e.OccurredAt < until);
        }

        if (filter.SubjectKinds is { Count: > 0 } kinds)
        {
            events = events.Where(e => e.SubjectKind != null && kinds.Contains(e.SubjectKind));
        }

        if (filter.Actions is { Count: > 0 } actions)
        {
            events = events.Where(e => e.Action != null && actions.Contains(e.Action));
        }

        if (filter.DeviceId is { } device)
        {
            events = events.Where(e => e.DeviceId == device);
        }

        if (after is not null)
        {
            events = events.Where(e => e.OccurredAt < after.OccurredAt
                || (e.OccurredAt == after.OccurredAt && (e.RecordedAt < after.RecordedAt
                    || (e.RecordedAt == after.RecordedAt && e.EventId.CompareTo(after.EventId) < 0))));
        }

        // By when it was done. Changes done at one time keep the order the host took them in.
        var page = await events.OrderByDescending(e => e.OccurredAt).ThenByDescending(e => e.RecordedAt)
            .ThenByDescending(e => e.EventId).Take(take).ToListAsync(cancellationToken);
        return
        [
            .. page.Select(e => new HistoryRow(
                e.EventId, e.Kind, e.SubjectId, e.SubjectKind, e.Action, e.ReferenceIds ?? [], e.ChangedFields,
                e.OccurredAt, e.RecordedAt, e.Origin, e.DeviceId, e.CauseId)),
        ];
    }

    public async Task<IReadOnlyList<Guid>> DevicesAsync(Guid ownerId, CancellationToken cancellationToken) =>
        await database.Events.AsNoTracking().Where(e => e.OwnerId == ownerId && e.DeviceId != null)
            .Select(e => e.DeviceId!.Value).Distinct().ToListAsync(cancellationToken);
}
