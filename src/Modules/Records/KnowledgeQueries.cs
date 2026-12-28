using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <param name="EditedAt">When the title or text last changed.</param>
public sealed record NoteInfo(string Body, long Version, DateTimeOffset EditedAt);

/// <summary>Whether the other end of a link can be shown.</summary>
public enum LinkState
{
    Active,
    Trashed,

    /// <summary>Too sensitive to name here.</summary>
    Hidden,

    /// <summary>There is no such record.</summary>
    Missing,
}

/// <param name="Id">The record at the other end.</param>
/// <param name="Lenses">The lenses the other record shows under.</param>
public sealed record LinkInfo(
    Guid Id,
    string Predicate,
    RelationOrigin Origin,
    LinkState State,
    IReadOnlyList<Lens> Lenses,
    string? Title = null,
    string? Kind = null);

/// <param name="Outgoing">Links from this record.</param>
/// <param name="Incoming">Links to it, which are its backlinks.</param>
public sealed record RecordLinks(IReadOnlyList<LinkInfo> Outgoing, IReadOnlyList<LinkInfo> Incoming);

/// <param name="Count">The records that carry it or a tag under it, not counting trashed ones.</param>
public sealed record TagInfo(Guid Id, string Path, int Count);

public sealed record TagList(IReadOnlyList<TagInfo> Items);

public sealed record LensInfo(Lens Lens, IReadOnlyList<string> Tags);

public sealed record LensList(IReadOnlyList<LensInfo> Items);

/// <param name="Name">What the owner called it, if they saved it on purpose.</param>
public sealed record NoteRevisionSummary(
    Guid Id, long Version, DateTimeOffset At, string Title, bool Pinned, string? Name = null);

/// <param name="Oldest">When the oldest version that can still be brought back was written.</param>
public sealed record NoteRevisionPage(
    IReadOnlyList<NoteRevisionSummary> Items, string? NextCursor = null, DateTimeOffset? Oldest = null);

public sealed record NoteRevisionDetail(
    Guid Id, long Version, DateTimeOffset At, string Title, string Body, bool Pinned, string? Name = null);

/// <param name="Query">Part of a title.</param>
/// <param name="Exclude">A record to leave out, such as the one linking.</param>
public sealed record LookupRequest(string Query, Guid? Exclude = null, Lens? Lens = null);

public sealed record LookupItem(Guid Id, string Title, string Kind);

public sealed record LookupResult(IReadOnlyList<LookupItem> Items);

/// <summary>Reads notes, tags and links for their owner.</summary>
public sealed class KnowledgeQueries(RecordsDbContext database, TextKinds texts, ProtectedAccess access)
{
    private const int LookupSize = 20;
    private const int RevisionPageSize = 50;

    public async Task<TagList> TagsAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var tags = await VisibleTagsAsync(ownerId, cancellationToken);
        var memberships = await (
                from membership in database.TagMemberships
                join record in database.Records on membership.EntityId equals record.Id
                where membership.OwnerId == ownerId && record.TrashedAt == null
                    && (access.Revealed || record.Sensitivity != Sensitivity.Restricted)
                select new { membership.TagId, membership.EntityId })
            .ToListAsync(cancellationToken);
        var carried = memberships.ToLookup(m => m.TagId, m => m.EntityId);
        return new TagList([.. tags
            .OrderBy(t => t.Key, StringComparer.Ordinal)
            .Select(t => new TagInfo(
                t.Id,
                t.Path,
                tags.Where(other => TagPaths.Within(other.Key, t.Key))
                    .SelectMany(other => carried[other.Id]).Distinct().Count()))]);
    }

    public async Task<LensList> LensesAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var tags = (await VisibleTagsAsync(ownerId, cancellationToken)).ToDictionary(t => t.Id);
        var stored = await database.Lenses.AsNoTracking().Where(l => l.OwnerId == ownerId)
            .ToDictionaryAsync(l => l.Lens, cancellationToken);
        return new LensList([.. Enum.GetValues<Lens>().Select(lens => new LensInfo(
            lens,
            stored.TryGetValue(lens, out var row)
                ? [.. row.TagIds.Where(tags.ContainsKey).Select(id => tags[id].Path)]
                : [Default(lens)]))]);
    }

    /// <summary>
    /// The tags, without those that only protected records carry while they are closed. A tag's
    /// name can say as much as a title.
    /// </summary>
    private async Task<List<StoredTag>> VisibleTagsAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var tags = await database.Tags.AsNoTracking().Where(t => t.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        if (access.Revealed)
        {
            return tags;
        }

        var carried = await (
                from membership in database.TagMemberships
                join record in database.Records on membership.EntityId equals record.Id
                where membership.OwnerId == ownerId
                group record by membership.TagId into held
                select new
                {
                    held.Key,
                    Open = held.Any(r => r.Sensitivity != Sensitivity.Restricted),
                })
            .ToDictionaryAsync(t => t.Key, t => t.Open, cancellationToken);

        // A tag above one that shows stays, and one that nothing carries stays.
        return [.. tags.Where(tag =>
        {
            var within = tags.Where(other => TagPaths.Within(other.Key, tag.Key))
                .Where(other => carried.ContainsKey(other.Id)).ToList();
            return within.Count == 0 || within.Any(other => carried[other.Id]);
        })];
    }

    /// <summary>The tags a record needs one of to show under a lens.</summary>
    internal async Task<List<Guid>> LensTagsAsync(Lens lens, Guid ownerId, CancellationToken cancellationToken)
    {
        var tags = await database.Tags.AsNoTracking().Where(t => t.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        var roots = await RootKeysAsync(lens, ownerId, tags, cancellationToken);
        return [.. tags.Where(t => roots.Any(root => TagPaths.Within(t.Key, root))).Select(t => t.Id)];
    }

    private async Task<List<string>> RootKeysAsync(
        Lens lens, Guid ownerId, IReadOnlyList<StoredTag> tags, CancellationToken cancellationToken)
    {
        var row = await database.Lenses.AsNoTracking()
            .SingleOrDefaultAsync(l => l.OwnerId == ownerId && l.Lens == lens, cancellationToken);
        return row is null
            ? [TagPaths.Key(Default(lens))]
            : [.. tags.Where(t => row.TagIds.Contains(t.Id)).Select(t => t.Key)];
    }

    private static string Default(Lens lens) => lens.ToString().ToLowerInvariant();

    /// <summary>The tag paths of each record that has any.</summary>
    internal async Task<ILookup<Guid, string>> TagPathsAsync(
        IReadOnlyCollection<Guid> records, CancellationToken cancellationToken)
    {
        var found = await (
                from membership in database.TagMemberships
                join tag in database.Tags on membership.TagId equals tag.Id
                where records.Contains(membership.EntityId)
                orderby tag.Key
                select new { membership.EntityId, tag.Path })
            .ToListAsync(cancellationToken);
        return found.ToLookup(x => x.EntityId, x => x.Path);
    }

    internal async Task<RecordLinks> LinksAsync(Guid id, Guid ownerId, CancellationToken cancellationToken)
    {
        var relations = await database.Relations.AsNoTracking()
            .Where(r => r.OwnerId == ownerId && (r.FromId == id || r.ToId == id))
            .OrderBy(r => r.CreatedAt).ThenBy(r => r.Predicate)
            .ToListAsync(cancellationToken);
        var others = relations.Select(r => r.FromId == id ? r.ToId : r.FromId).Distinct().ToList();
        var records = await database.Records.AsNoTracking()
            .Where(r => r.OwnerId == ownerId && others.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, cancellationToken);
        var tags = await TagPathsAsync(others, cancellationToken);
        var allTags = await database.Tags.AsNoTracking().Where(t => t.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        var lenses = new List<(Lens Lens, List<string> Roots)>();
        foreach (var lens in Enum.GetValues<Lens>())
        {
            lenses.Add((lens, await RootKeysAsync(lens, ownerId, allTags, cancellationToken)));
        }

        LinkInfo Link(StoredRelation relation, Guid other)
        {
            var record = records.GetValueOrDefault(other);
            var keys = tags[other].Select(TagPaths.Key).ToList();
            var shown = lenses
                .Where(l => keys.Any(key => l.Roots.Any(root => TagPaths.Within(key, root))))
                .Select(l => l.Lens)
                .ToList();
            var state = record switch
            {
                null => LinkState.Missing,
                _ when !access.Shows(record.Sensitivity) => LinkState.Hidden,
                { TrashedAt: not null } => LinkState.Trashed,
                _ => LinkState.Active,
            };
            var named = state is LinkState.Active or LinkState.Trashed;
            return new LinkInfo(
                other, relation.Predicate, relation.Origin, state, named ? shown : [],
                named ? record!.Title : null, named ? record!.Kind : null);
        }

        return new RecordLinks(
            // A link in the text shows there, masked. One made by hand to a closed record is not told.
            [.. relations.Where(r => r.FromId == id)
                .Where(r => r.Origin == RelationOrigin.Text || records.GetValueOrDefault(r.ToId) is not { } to
                    || access.Shows(to.Sensitivity))
                .Select(r => Link(r, r.ToId))],
            // A trashed source links nothing, and a closed one is not to be known of from here.
            [.. relations.Where(r => r.ToId == id)
                .Where(r => records.GetValueOrDefault(r.FromId) is { TrashedAt: null } from
                    && access.Shows(from.Sensitivity))
                .Select(r => Link(r, r.FromId))]);
    }

    public async Task<LookupResult> LookupAsync(
        LookupRequest request, Guid ownerId, CancellationToken cancellationToken)
    {
        var query = request.Query.Trim();
        if (query.Length > StoredRecord.TitleLength || query.Contains('\0', StringComparison.Ordinal))
        {
            throw RequestRefusedException.Field("query", "title.too_long");
        }

        var escaped = query.Replace("\\", @"\\", StringComparison.Ordinal)
            .Replace("%", @"\%", StringComparison.Ordinal)
            .Replace("_", @"\_", StringComparison.Ordinal);
        var rows = database.Records.AsNoTracking().Where(r => r.OwnerId == ownerId && r.TrashedAt == null
            && (access.Revealed || r.Sensitivity != Sensitivity.Restricted));
        if (request.Exclude is { } excluded)
        {
            rows = rows.Where(r => r.Id != excluded);
        }

        if (request.Lens is { } lens)
        {
            var tags = await LensTagsAsync(lens, ownerId, cancellationToken);
            rows = rows.Where(r => database.TagMemberships.Any(m => m.EntityId == r.Id && tags.Contains(m.TagId)));
        }

        var contains = $"%{escaped}%";
        var starts = $"{escaped}%";
        var found = await rows
            .Where(r => EF.Functions.ILike(r.Title, contains, @"\"))
            .OrderByDescending(r => EF.Functions.ILike(r.Title, escaped, @"\"))
            .ThenByDescending(r => EF.Functions.ILike(r.Title, starts, @"\"))
            .ThenByDescending(r => r.UpdatedAt)
            .ThenByDescending(r => r.Id)
            .Take(LookupSize)
            .Select(r => new LookupItem(r.Id, r.Title, r.Kind))
            .ToListAsync(cancellationToken);
        return new LookupResult(found);
    }

    public async Task<NoteRevisionPage> RevisionsAsync(
        Guid id, Guid ownerId, string? cursor, CancellationToken cancellationToken)
    {
        await RequireAsync(id, ownerId, cancellationToken);
        var rows = database.NoteRevisions.AsNoTracking().Where(r => r.EntityId == id && r.OwnerId == ownerId);
        if (!string.IsNullOrEmpty(cursor))
        {
            var before = long.TryParse(cursor, NumberStyles.None, CultureInfo.InvariantCulture, out var version)
                ? version
                : throw RequestRefusedException.Field("cursor", "cursor.invalid");
            rows = rows.Where(r => r.Version < before);
        }

        var found = await rows.OrderByDescending(r => r.Version)
            .Take(RevisionPageSize + 1)
            .Select(r => new { r.Id, r.Version, r.AuthoredAt, r.Title, r.Pinned, r.Name })
            .ToListAsync(cancellationToken);
        var items = found.Take(RevisionPageSize)
            .Select(r => new NoteRevisionSummary(
                r.Id, r.Version, r.AuthoredAt.ToDateTimeOffset(), r.Title, r.Pinned, r.Name))
            .ToList();
        var oldest = await database.NoteRevisions.AsNoTracking()
            .Where(r => r.EntityId == id && r.OwnerId == ownerId)
            .OrderBy(r => r.Version)
            .Select(r => (NodaTime.Instant?)r.AuthoredAt)
            .FirstOrDefaultAsync(cancellationToken);
        return new NoteRevisionPage(
            items,
            found.Count > RevisionPageSize ? items[^1].Version.ToString(CultureInfo.InvariantCulture) : null,
            oldest?.ToDateTimeOffset());
    }

    public async Task<NoteRevisionDetail> RevisionAsync(
        Guid id, Guid revisionId, Guid ownerId, CancellationToken cancellationToken)
    {
        await RequireAsync(id, ownerId, cancellationToken);
        var found = await database.NoteRevisions.AsNoTracking().SingleOrDefaultAsync(
                r => r.Id == revisionId && r.EntityId == id && r.OwnerId == ownerId, cancellationToken)
            ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        return new NoteRevisionDetail(
            found.Id, found.Version, found.AuthoredAt.ToDateTimeOffset(), found.Title, found.Body, found.Pinned,
            found.Name);
    }

    /// <summary>History belongs to a record that has text now.</summary>
    private async Task RequireAsync(Guid id, Guid ownerId, CancellationToken cancellationToken)
    {
        var kinds = texts.All;
        if (!await database.Records.AnyAsync(
                r => r.Id == id && r.OwnerId == ownerId && kinds.Contains(r.Kind)
                    && (access.Revealed || r.Sensitivity != Sensitivity.Restricted),
                cancellationToken))
        {
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }
    }
}
