using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal enum BulkAction
{
    Archive,
    Unarchive,
    Defer,
}

/// <param name="Revision">The revision the owner saw when choosing it.</param>
/// <param name="Until">For deferring: the day it should come back, or null to bring it back now.</param>
internal sealed record BulkItem(Guid Id, long Revision, DateOnly? Until = null);

internal sealed record BulkPayload(BulkAction Action, IReadOnlyList<BulkItem> Items);

/// <summary>
/// One change to up to a hundred records, in one transaction. A record that changed since it was
/// chosen is left alone and reported; the others are still changed.
/// </summary>
internal sealed class BulkRecords(
    RecordsDbContext database,
    RecordRegistry records,
    Inbox inbox,
    IClock clock) : ICommandHandler
{
    public const string Name = "record.bulk";

    public const int Limit = 100;

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<BulkPayload>();
        if (payload.Items.Count is 0 or > Limit || payload.Items.Any(i => i is null))
        {
            throw RequestRefusedException.Field("items", "items.count");
        }

        var ids = payload.Items.Select(i => i.Id).Distinct().ToArray();
        if (ids.Length != payload.Items.Count)
        {
            throw RequestRefusedException.Field("items", "items.repeated");
        }

        var dates = payload.Items.ToDictionary(i => i.Id, i => Inbox.Date(i.Until));

        // Held in one order, so that two bulk commands cannot wait on each other.
        var found = (await database.Records
                .FromSql($"SELECT * FROM records.entity WHERE id = ANY({ids}) AND owner_id = {context.ActorId} ORDER BY id FOR UPDATE")
                .ToListAsync(cancellationToken))
            .ToDictionary(r => r.Id);
        var entries = await database.InboxEntries.Where(e => ids.Contains(e.EntityId))
            .ToDictionaryAsync(e => e.EntityId, cancellationToken);

        var outcomes = new List<CommandItem>();
        foreach (var item in payload.Items)
        {
            if (!found.TryGetValue(item.Id, out var record))
            {
                outcomes.Add(new CommandItem(item.Id, ItemOutcome.Missing));
                continue;
            }

            var entry = entries.GetValueOrDefault(item.Id);
            var until = dates[item.Id];
            var previous = entry?.DeferUntil?.ToDateOnly();
            var satisfied = payload.Action switch
            {
                BulkAction.Archive => record.ArchivedAt is not null,
                BulkAction.Unarchive => record.ArchivedAt is null,
                _ => entry is { Open: true } && entry.DeferUntil == until,
            };
            if (satisfied)
            {
                outcomes.Add(new CommandItem(item.Id, ItemOutcome.Unchanged, record.Revision, previous));
                continue;
            }

            if (record.Revision != item.Revision || record.TrashedAt is not null
                || (payload.Action == BulkAction.Defer && entry is not { Open: true }))
            {
                outcomes.Add(new CommandItem(item.Id, ItemOutcome.Conflict, record.Revision, previous));
                continue;
            }

            long revision;
            switch (payload.Action)
            {
                case BulkAction.Defer:
                    await inbox.DeferAsync(entry!, until, cancellationToken);
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Updated, ["inbox"], cancellationToken);
                    break;
                case BulkAction.Archive:
                    record.ArchivedAt = clock.GetCurrentInstant();
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Archived, ["lifecycle"], cancellationToken);
                    break;
                default:
                    record.ArchivedAt = null;
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Unarchived, ["lifecycle"], cancellationToken);
                    break;
            }

            outcomes.Add(new CommandItem(item.Id, ItemOutcome.Changed, revision, previous));
        }

        return new CommandResult(Items: outcomes);
    }
}
