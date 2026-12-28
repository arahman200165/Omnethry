using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>The kinds of record that have text, whichever module owns them.</summary>
public sealed class TextKinds(IEnumerable<ModuleManifest> modules)
{
    public string[] All { get; } =
        [.. modules.SelectMany(m => m.RecordKinds).Where(k => k.HasText).Select(k => k.Name)];

    public bool Contains(string kind) => All.Contains(kind, StringComparer.Ordinal);
}

internal sealed class RecordReader(RecordsDbContext database) : IRecordReader
{
    public async Task<IReadOnlyList<RecordHeader>> ReadAsync(
        IReadOnlyCollection<Guid> ids, Guid ownerId, CancellationToken cancellationToken)
    {
        var wanted = ids.ToArray();
        return wanted.Length == 0
            ? []
            : (await database.Records.AsNoTracking()
                    .Where(r => r.OwnerId == ownerId && wanted.Contains(r.Id))
                    .ToListAsync(cancellationToken))
                .ConvertAll(RecordRegistry.Header);
    }
}

/// <summary>Text, tags and derivation for records that another module makes.</summary>
internal sealed class RecordContent(
    RecordsDbContext database,
    RecordRegistry records,
    Notes notes,
    Tags tags,
    IChangeNotices notices,
    IRecordProtection protection,
    IClock clock) : IRecordContent
{
    public async Task AddTextAsync(
        Guid id, string body, Guid editorId, CommandContext context, CancellationToken cancellationToken)
    {
        Notes.Validate(body);
        var note = await notes.AddAsync(id, body, editorId, context, cancellationToken);
        await notes.SyncLinksAsync(id, note.Body, context, cancellationToken);
        await database.SaveChangesAsync(cancellationToken);
    }

    public async Task TagAsync(
        Guid id, IReadOnlyList<string> paths, CommandContext context, CancellationToken cancellationToken)
    {
        await tags.AddAsync(id, paths, context, cancellationToken);
        await database.SaveChangesAsync(cancellationToken);
    }

    public async Task DeriveAsync(Guid id, Guid fromId, CommandContext context, CancellationToken cancellationToken)
    {
        var source = await records.LockAsync(fromId, context, cancellationToken);
        RecordRegistry.RequireNotTrashed(source);
        database.Relations.Add(new StoredRelation
        {
            OwnerId = context.ActorId,
            FromId = id,
            Predicate = Predicates.Derived,
            ToId = fromId,
            Origin = RelationOrigin.Manual,
            CreatedAt = clock.GetCurrentInstant(),
        });
        var paths = await (
                from membership in database.TagMemberships
                join tag in database.Tags on membership.TagId equals tag.Id
                where membership.EntityId == fromId
                orderby tag.Path
                select tag.Path)
            .ToListAsync(cancellationToken);
        foreach (var batch in paths.Chunk(Tags.PerCommand))
        {
            await tags.AddAsync(id, batch, context, cancellationToken);
        }

        await database.SaveChangesAsync(cancellationToken);
        await protection.RefreshAsync(id, context.ActorId, cancellationToken);

        // Its backlinks changed, though it did not.
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Record, fromId), cancellationToken);
    }
}
