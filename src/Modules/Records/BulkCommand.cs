using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal enum BulkAction
{
    Archive,
    Unarchive,
    Defer,
    Tag,
    Untag,
}

/// <param name="Revision">The revision the owner saw when choosing it.</param>
/// <param name="Until">For deferring: the day it should come back, or null to bring it back now.</param>
internal sealed record BulkItem(Guid Id, long Revision, DateOnly? Until = null);

/// <param name="Tag">The tag to add or take off, for those two actions.</param>
internal sealed record BulkPayload(BulkAction Action, IReadOnlyList<BulkItem> Items, string? Tag = null);

/// <summary>
/// One change to up to a hundred records, in one transaction. A record that changed since it was
/// chosen is left alone and reported; the others are still changed.
/// </summary>
internal sealed class BulkRecords(
    RecordsDbContext database,
    RecordRegistry records,
    Inbox inbox,
    Tags tags,
    IEnumerable<ILifecycleGuard> guards,
    IEnumerable<ILifecycleObserver> observers,
    IClock clock,
    ProtectedAccess access) : ICommandHandler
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
            .Where(r => access.Shows(r.Sensitivity))
            .ToDictionary(r => r.Id);
        var entries = await database.InboxEntries.Where(e => ids.Contains(e.EntityId))
            .ToDictionaryAsync(e => e.EntityId, cancellationToken);

        var tag = payload.Action switch
        {
            BulkAction.Tag or BulkAction.Untag => payload.Tag
                ?? throw RequestRefusedException.Field("tag", "tag.invalid"),
            _ => null,
        };
        var tagKey = tag is null ? null : TagPaths.Key(TagPaths.Clean(tag));
        var tagged = tagKey is null
            ? []
            : (await (
                    from membership in database.TagMemberships
                    join named in database.Tags on membership.TagId equals named.Id
                    where ids.Contains(membership.EntityId) && named.OwnerId == context.ActorId && named.Key == tagKey
                    select membership.EntityId)
                .ToListAsync(cancellationToken))
                .ToHashSet();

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
                BulkAction.Tag => tagged.Contains(item.Id),
                BulkAction.Untag => !tagged.Contains(item.Id),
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

            if (payload.Action == BulkAction.Archive
                && await guards.RefusalAsync(record, PutAway.Archive, cancellationToken) is not null)
            {
                outcomes.Add(new CommandItem(item.Id, ItemOutcome.Refused, record.Revision, previous));
                continue;
            }

            long revision;
            switch (payload.Action)
            {
                case BulkAction.Defer:
                    await inbox.DeferAsync(entry!, until, cancellationToken);
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Updated, ["inbox"], cancellationToken,
                        action: until is null ? HistoryActions.Undeferred : DeferInboxEntry.Name);
                    break;
                case BulkAction.Archive:
                    record.ArchivedAt = clock.GetCurrentInstant();
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Archived, ["lifecycle"], cancellationToken,
                        action: ArchiveRecord.Name);
                    break;
                case BulkAction.Tag:
                    var gained = await tags.AddAsync(item.Id, [tag!], context, cancellationToken);
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Updated, ["tags"], cancellationToken,
                        references: gained, action: HistoryActions.Tagged);
                    break;
                case BulkAction.Untag:
                    var lost = await tags.RemoveAsync(item.Id, [tag!], context, cancellationToken);
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Updated, ["tags"], cancellationToken,
                        references: lost, action: HistoryActions.Untagged);
                    break;
                default:
                    record.ArchivedAt = null;
                    await observers.BroughtBackAsync(record.Id, cancellationToken);
                    revision = await records.AcceptAsync(
                        record, RecordEvents.Unarchived, ["lifecycle"], cancellationToken,
                        action: UnarchiveRecord.Name);
                    break;
            }

            outcomes.Add(new CommandItem(item.Id, ItemOutcome.Changed, revision, previous));
        }

        return new CommandResult(Items: outcomes);
    }
}
