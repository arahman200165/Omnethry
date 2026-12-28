using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>The owner's tags and which records carry them.</summary>
internal sealed class Tags(RecordsDbContext database, ISearchIndex search, IChangeNotices notices, IClock clock)
{
    /// <summary>How many tags one command may name.</summary>
    public const int PerCommand = 20;

    /// <summary>Changes to the tags themselves queue here, so that a name is never made twice.</summary>
    public Task HoldAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var key = $"tags:{ownerId}";
        return database.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", cancellationToken);
    }

    /// <summary>The tags of these paths, making any that are missing together with those above them.</summary>
    public async Task<List<StoredTag>> EnsureAsync(
        IReadOnlyList<string> paths, CommandContext context, CancellationToken cancellationToken)
    {
        if (paths.Count > PerCommand || paths.Any(p => p is null))
        {
            throw RequestRefusedException.Field("tags", "items.count");
        }

        await HoldAsync(context.ActorId, cancellationToken);
        var wanted = paths.Select(p => TagPaths.Clean(p, "tags")).DistinctBy(TagPaths.Key).ToList();
        var all = await database.Tags.Where(t => t.OwnerId == context.ActorId)
            .ToDictionaryAsync(t => t.Key, cancellationToken);
        var created = new List<StoredTag>();
        var found = new List<StoredTag>();
        foreach (var path in wanted)
        {
            StoredTag? tag = null;
            var spelled = new List<string>();
            var levels = path.Split('/');
            foreach (var (level, index) in levels.Select((level, index) => (level, index)))
            {
                var key = TagPaths.Key(string.Join('/', levels.Take(index + 1)));
                if (!all.TryGetValue(key, out tag))
                {
                    // Under an existing tag, its spelling stays.
                    tag = new StoredTag
                    {
                        Id = Guid.CreateVersion7(),
                        OwnerId = context.ActorId,
                        Path = string.Join('/', spelled.Append(level)),
                        Key = key,
                        CreatedAt = clock.GetCurrentInstant(),
                    };
                    database.Tags.Add(tag);
                    all[key] = tag;
                    created.Add(tag);
                }

                spelled = [.. tag.Path.Split('/')];
            }

            found.Add(tag!);
        }

        if (created.Count > 0)
        {
            await database.SaveChangesAsync(cancellationToken);
            await search.PutTagsAsync([.. created.Select(t => new SearchTag(t.Id, t.OwnerId, t.Path))], cancellationToken);
            await AnnounceAsync(cancellationToken);
        }

        return found;
    }

    /// <summary>The tags the record gained.</summary>
    public async Task<List<Guid>> AddAsync(
        Guid recordId, IReadOnlyList<string> paths, CommandContext context, CancellationToken cancellationToken)
    {
        var tags = await EnsureAsync(paths, context, cancellationToken);
        var held = await database.TagMemberships.Where(m => m.EntityId == recordId)
            .Select(m => m.TagId).ToListAsync(cancellationToken);
        var added = tags.Where(t => !held.Contains(t.Id)).ToList();
        database.TagMemberships.AddRange(added.Select(t => new StoredTagMembership
        {
            EntityId = recordId,
            TagId = t.Id,
            OwnerId = context.ActorId,
        }));
        return [.. added.Select(t => t.Id)];
    }

    /// <summary>The tags the record lost.</summary>
    public async Task<List<Guid>> RemoveAsync(
        Guid recordId, IReadOnlyList<string> paths, CommandContext context, CancellationToken cancellationToken)
    {
        if (paths.Count > PerCommand || paths.Any(p => p is null))
        {
            throw RequestRefusedException.Field("tags", "items.count");
        }

        var keys = paths.Select(p => TagPaths.Key(TagPaths.Clean(p, "tags"))).ToList();
        var removed = await (
                from membership in database.TagMemberships
                join tag in database.Tags on membership.TagId equals tag.Id
                where membership.EntityId == recordId && tag.OwnerId == context.ActorId && keys.Contains(tag.Key)
                select membership)
            .ToListAsync(cancellationToken);
        database.TagMemberships.RemoveRange(removed);
        return [.. removed.Select(m => m.TagId)];
    }

    /// <summary>
    /// Removes those of these tags that no record carries any more, unless one under it is left.
    /// </summary>
    public async Task DropUnusedAsync(
        IReadOnlyCollection<Guid> candidates, Guid ownerId, CancellationToken cancellationToken)
    {
        if (candidates.Count == 0)
        {
            return;
        }

        await HoldAsync(ownerId, cancellationToken);
        var all = await database.Tags.Where(t => t.OwnerId == ownerId).ToListAsync(cancellationToken);
        var carried = (await database.TagMemberships.Where(m => m.OwnerId == ownerId).Select(m => m.TagId)
            .Distinct().ToListAsync(cancellationToken)).ToHashSet();
        var removed = new List<StoredTag>();

        // The deepest first, so that a name is not kept only by one that goes too.
        foreach (var tag in all.Where(t => candidates.Contains(t.Id)).OrderByDescending(t => t.Key.Length))
        {
            if (!carried.Contains(tag.Id)
                && !all.Except(removed).Any(other => other != tag && TagPaths.Within(other.Key, tag.Key)))
            {
                removed.Add(tag);
            }
        }

        if (removed.Count == 0)
        {
            return;
        }

        var ids = removed.Select(t => t.Id).ToList();
        foreach (var lens in await database.Lenses.Where(l => l.OwnerId == ownerId).ToListAsync(cancellationToken))
        {
            lens.TagIds = [.. lens.TagIds.Except(ids)];
        }

        database.Tags.RemoveRange(removed);
        await database.SaveChangesAsync(cancellationToken);
        await search.RemoveTagsAsync(ids, cancellationToken);
        await AnnounceAsync(cancellationToken);
    }

    public Task AnnounceAsync(CancellationToken cancellationToken) =>
        notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Tags), cancellationToken);
}

internal sealed record TagPayload(IReadOnlyList<string>? Add = null, IReadOnlyList<string>? Remove = null);

/// <summary>
/// Adds tags to a record or takes them off. Each change stands on its own, so no revision is asked
/// for: two clients tagging one record do not collide.
/// </summary>
internal sealed class TagRecord(RecordsDbContext database, RecordRegistry records, Tags tags) : ICommandHandler
{
    public const string Name = "record.tag";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var payload = command.PayloadAs<TagPayload>();
        var record = await records.LockAsync(subject, context, cancellationToken);
        RecordRegistry.RequireNotTrashed(record);
        List<Guid> removed = payload.Remove is { Count: > 0 } remove
            ? await tags.RemoveAsync(subject, remove, context, cancellationToken)
            : [];
        List<Guid> added = payload.Add is { Count: > 0 } add
            ? await tags.AddAsync(subject, add, context, cancellationToken)
            : [];
        if (removed.Count == 0 && added.Count == 0)
        {
            return new CommandResult(record.Revision);
        }

        await database.SaveChangesAsync(cancellationToken);
        var action = removed.Count == 0 ? HistoryActions.Tagged
            : added.Count == 0 ? HistoryActions.Untagged
            : HistoryActions.Retagged;
        return new CommandResult(await records.AcceptAsync(
            record, RecordEvents.Updated, ["tags"], cancellationToken,
            references: [.. added, .. removed], action: action));
    }
}

/// <param name="Path">The new path, which moves the tags under this one with it.</param>
/// <param name="Merge">Whether to join tags that already have the new names.</param>
internal sealed record RenameTagPayload(string Path, bool Merge = false);

internal sealed class RenameTag(RecordsDbContext database, ISearchIndex search, Tags tags) : ICommandHandler
{
    public const string Name = "tag.rename";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "tag.required");
        var payload = command.PayloadAs<RenameTagPayload>();
        var path = TagPaths.Clean(payload.Path, "path");
        var key = TagPaths.Key(path);
        await tags.HoldAsync(context.ActorId, cancellationToken);
        var all = await database.Tags.Where(t => t.OwnerId == context.ActorId).ToListAsync(cancellationToken);
        var tag = all.SingleOrDefault(t => t.Id == subject)
            ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        if (tag.Path == path)
        {
            return new CommandResult();
        }

        var oldKey = tag.Key;
        if (key != oldKey && TagPaths.Within(key, oldKey))
        {
            throw RequestRefusedException.Field("path", "tag.inside_itself");
        }

        var moving = all.Where(t => TagPaths.Within(t.Key, oldKey)).OrderBy(t => TagPaths.Depth(t.Key)).ToList();
        var staying = all.Except(moving).ToDictionary(t => t.Key);
        var oldDepth = TagPaths.Depth(oldKey);
        var moves = moving
            .Select(t =>
            {
                var rest = t.Path.Split('/').Skip(oldDepth);
                var to = string.Join('/', rest.Prepend(path));
                return (Tag: t, Path: to, Key: TagPaths.Key(to));
            })
            .ToList();
        if (moves.Any(m => TagPaths.Depth(m.Path) > TagPaths.Levels))
        {
            throw RequestRefusedException.Field("path", "tag.too_long");
        }

        if (!payload.Merge && moves.Any(m => staying.ContainsKey(m.Key)))
        {
            throw new RequestRefusedException("tag.exists", FailureKind.Conflict);
        }

        // The levels above the new name are tags of their own.
        var above = path.Split('/')[..^1];
        if (above.Length > 0)
        {
            await tags.EnsureAsync([string.Join('/', above)], context, cancellationToken);
            staying = (await database.Tags.Where(t => t.OwnerId == context.ActorId).ToListAsync(cancellationToken))
                .Where(t => !moving.Contains(t))
                .ToDictionary(t => t.Key);
        }

        foreach (var move in moves)
        {
            if (staying.TryGetValue(move.Key, out var into))
            {
                await MergeAsync(move.Tag, into, context, cancellationToken);
            }
            else
            {
                move.Tag.Path = move.Path;
                move.Tag.Key = move.Key;
            }
        }

        await database.SaveChangesAsync(cancellationToken);
        await search.PutTagsAsync(
            [.. moves.Where(m => !staying.ContainsKey(m.Key)).Select(m => new SearchTag(m.Tag.Id, context.ActorId, m.Path))],
            cancellationToken);
        await tags.AnnounceAsync(cancellationToken);
        return new CommandResult();
    }

    private async Task MergeAsync(
        StoredTag from, StoredTag into, CommandContext context, CancellationToken cancellationToken)
    {
        var both = database.TagMemberships.Where(m => m.TagId == into.Id).Select(m => m.EntityId);
        var carried = await database.TagMemberships.Where(m => m.TagId == from.Id && !both.Contains(m.EntityId))
            .Select(m => m.EntityId).ToListAsync(cancellationToken);
        database.TagMemberships.AddRange(carried.Select(entity => new StoredTagMembership
        {
            EntityId = entity,
            TagId = into.Id,
            OwnerId = context.ActorId,
        }));
        database.TagMemberships.RemoveRange(
            await database.TagMemberships.Where(m => m.TagId == from.Id).ToListAsync(cancellationToken));
        foreach (var lens in await database.Lenses.Where(l => l.OwnerId == context.ActorId)
                     .ToListAsync(cancellationToken))
        {
            if (lens.TagIds.Contains(from.Id))
            {
                lens.TagIds = [.. lens.TagIds.Select(id => id == from.Id ? into.Id : id).Distinct()];
            }
        }

        // The memberships go first, since they point at the tag.
        await database.SaveChangesAsync(cancellationToken);
        database.Tags.Remove(from);
        await search.MergeTagAsync(from.Id, into.Id, cancellationToken);
    }
}

/// <summary>Removes a tag and those under it from every record. The records themselves stay.</summary>
internal sealed class DeleteTag(RecordsDbContext database, ISearchIndex search, Tags tags) : ICommandHandler
{
    public const string Name = "tag.delete";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "tag.required");
        await tags.HoldAsync(context.ActorId, cancellationToken);
        var all = await database.Tags.Where(t => t.OwnerId == context.ActorId).ToListAsync(cancellationToken);
        if (all.SingleOrDefault(t => t.Id == subject) is not { } tag)
        {
            // Already gone.
            return new CommandResult();
        }

        var removed = all.Where(t => TagPaths.Within(t.Key, tag.Key)).ToList();
        var ids = removed.Select(t => t.Id).ToList();
        await database.TagMemberships.Where(m => ids.Contains(m.TagId)).ExecuteDeleteAsync(cancellationToken);
        foreach (var lens in await database.Lenses.Where(l => l.OwnerId == context.ActorId)
                     .ToListAsync(cancellationToken))
        {
            lens.TagIds = [.. lens.TagIds.Except(ids)];
        }

        database.Tags.RemoveRange(removed);
        await database.SaveChangesAsync(cancellationToken);
        await search.RemoveTagsAsync(ids, cancellationToken);
        await tags.AnnounceAsync(cancellationToken);
        return new CommandResult();
    }
}

/// <param name="Tags">The tags whose records the lens shows, with everything under them.</param>
internal sealed record LensPayload(Lens Lens, IReadOnlyList<string> Tags);

internal sealed class SetLens(RecordsDbContext database, Tags tags) : ICommandHandler
{
    public const string Name = "lens.set";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<LensPayload>();
        var ids = (await tags.EnsureAsync(payload.Tags, context, cancellationToken)).Select(t => t.Id).ToList();
        var lens = await database.Lenses.SingleOrDefaultAsync(
            l => l.OwnerId == context.ActorId && l.Lens == payload.Lens, cancellationToken);
        if (lens is null)
        {
            database.Lenses.Add(new StoredLens { OwnerId = context.ActorId, Lens = payload.Lens, TagIds = ids });
        }
        else
        {
            lens.TagIds = ids;
        }

        await database.SaveChangesAsync(cancellationToken);
        await tags.AnnounceAsync(cancellationToken);
        return new CommandResult();
    }
}
