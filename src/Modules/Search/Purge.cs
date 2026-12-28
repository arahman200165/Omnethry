using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>
/// What search keeps about records that are deleted for good: saved views that pin them or were
/// made to find them, and the words they added to the index. The records' own rows go as they do
/// for any change.
/// </summary>
internal sealed class SearchPurge(
    SearchDbContext database, SearchQueries search, IndexRebuild rebuild, IChangeNotices notices, IClock clock)
    : IRecordPurge
{
    public async Task<IReadOnlyList<PurgeEffect>> EffectsAsync(
        IReadOnlyList<RecordKindOf> records, Guid ownerId, CancellationToken cancellationToken)
    {
        var views = await database.Views.AsNoTracking().Where(v => v.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        var pins = views.Select(v => Read(v)?.Pinned ?? []).ToList();
        return [.. records.Select(r => new PurgeEffect(r.Id, "savedViews", pins.Count(p => p.Contains(r.Id))))];
    }

    public async Task PurgeAsync(
        IReadOnlyList<RecordKindOf> records, CommandContext context, CancellationToken cancellationToken)
    {
        var ids = records.Select(r => r.Id).ToHashSet();
        var changed = false;
        foreach (var view in await database.Views.Where(v => v.OwnerId == context.ActorId).OrderBy(v => v.Id)
                     .ToListAsync(cancellationToken))
        {
            if (Read(view) is not { } definition)
            {
                continue;
            }

            var wanted = definition;
            if (definition.Pinned is { } pinned && pinned.Any(ids.Contains))
            {
                wanted = wanted with { Pinned = [.. pinned.Where(p => !ids.Contains(p))] };
            }

            // Text typed to find only what is now gone says what was in it.
            if (!string.IsNullOrWhiteSpace(definition.Query)
                && await search.FindsOnlyAsync(
                    definition.Query, definition.Literal, context.ActorId, ids, cancellationToken))
            {
                wanted = wanted with { Query = null };
            }

            if (wanted != definition)
            {
                view.Definition = JsonSerializer.Serialize(wanted, ViewJson.Options);
                view.Revision++;
                view.UpdatedAt = clock.GetCurrentInstant();
                changed = true;
            }
        }

        if (changed)
        {
            await database.SaveChangesAsync(cancellationToken);
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Views), cancellationToken);
        }

        // Words are kept apart from the records they came from, so only building afresh drops them.
        await rebuild.StartAsync(cancellationToken);
    }

    private static ViewDefinition? Read(StoredView view)
    {
        try
        {
            return view.DefinitionVersion == ViewJson.Version
                ? JsonSerializer.Deserialize<ViewDefinition>(view.Definition, ViewJson.Options)
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
