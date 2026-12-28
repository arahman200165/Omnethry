using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>
/// What is left of a record that was deleted for good: enough to refuse its ID ever after, and
/// nothing that was in it.
/// </summary>
public sealed class StoredTombstone
{
    public required Guid Id { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Kind { get; init; }

    /// <summary>So that a client with protected records closed is not told that there was one.</summary>
    public required bool Restricted { get; init; }

    public required Instant PurgedAt { get; init; }
}

public sealed record PurgePreviewEffect(string Code, int Count);

public sealed record PurgePreviewItem(
    Guid Id, string Kind, string Title, long Revision, IReadOnlyList<PurgePreviewEffect> Effects);

/// <param name="Unavailable">Those asked about that cannot be deleted: not in the Trash, or not there.</param>
public sealed record PurgePreview(IReadOnlyList<PurgePreviewItem> Items, IReadOnlyList<Guid> Unavailable);

public sealed record PurgePreviewRequest(IReadOnlyList<Guid> Ids);

/// <param name="Ids">Records a device still keeps something of.</param>
public sealed record PurgeCheckRequest(IReadOnlyList<Guid> Ids);

/// <summary>What a device has to drop, asked when it is back in reach of the host.</summary>
/// <param name="Purged">Those deleted for good, to be wiped altogether.</param>
/// <param name="Restricted">Those now protected, to be kept out of sight.</param>
/// <param name="Latest">When anything was last deleted for good.</param>
public sealed record PurgeCheck(
    IReadOnlyList<Guid> Purged, IReadOnlyList<Guid> Restricted, DateTimeOffset? Latest);

/// <param name="Due">How many have been in the Trash long enough to be looked over.</param>
public sealed record TrashReview(int Due);

/// <summary>What clients ask about deleting records for good. None of it changes anything.</summary>
public sealed class PurgeQueries
{
    private readonly RecordsDbContext database;
    private readonly IEnumerable<IRecordPurge> participants;
    private readonly ProtectedAccess access;
    private readonly IClock clock;

    public PurgeQueries(
        RecordsDbContext database, IEnumerable<IRecordPurge> participants, ProtectedAccess access, IClock clock)
    {
        this.database = database;
        this.participants = participants;
        this.access = access;
        this.clock = clock;
    }

    /// <summary>How long a record sits in the Trash before the owner is asked about it.</summary>
    private static readonly Duration ReviewAfter = Duration.FromDays(30);

    /// <summary>How many records one device may ask about at once.</summary>
    private const int LargestCheck = 1000;

    public async Task<PurgeCheck> CheckAsync(
        PurgeCheckRequest request, Guid ownerId, CancellationToken cancellationToken)
    {
        if (request.Ids is not { Count: <= LargestCheck })
        {
            throw RequestRefusedException.Field("ids", "items.count");
        }

        var ids = request.Ids.Distinct().ToArray();
        var purged = await database.Tombstones.Where(t => t.OwnerId == ownerId && ids.Contains(t.Id))
            .Select(t => t.Id).ToListAsync(cancellationToken);

        // Told whether or not they are opened here, as a device keeps nothing of them either way.
        var restricted = await database.Records
            .Where(r => r.OwnerId == ownerId && ids.Contains(r.Id) && r.Sensitivity == Sensitivity.Restricted)
            .Select(r => r.Id).ToListAsync(cancellationToken);
        var latest = await database.Tombstones.Where(t => t.OwnerId == ownerId)
            .OrderByDescending(t => t.PurgedAt).Select(t => (Instant?)t.PurgedAt)
            .FirstOrDefaultAsync(cancellationToken);
        return new PurgeCheck(purged, restricted, latest?.ToDateTimeOffset());
    }

    /// <summary>Restricted records are never counted, as the answer reaches places that keep it.</summary>
    public async Task<TrashReview> ReviewAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var before = clock.GetCurrentInstant() - ReviewAfter;
        return new TrashReview(await database.Records.CountAsync(
            r => r.OwnerId == ownerId && r.TrashedAt <= before && r.Sensitivity != Sensitivity.Restricted,
            cancellationToken));
    }

    public async Task<PurgePreview> PreviewAsync(
        PurgePreviewRequest request, Guid ownerId, CancellationToken cancellationToken)
    {
        if (request.Ids is not { Count: > 0 and <= PurgeRecords.Limit })
        {
            throw RequestRefusedException.Field("ids", "items.count");
        }

        var ids = request.Ids.Distinct().ToArray();
        var found = (await database.Records.AsNoTracking()
                .Where(r => r.OwnerId == ownerId && ids.Contains(r.Id) && r.TrashedAt != null)
                .ToListAsync(cancellationToken))
            .Where(r => access.Shows(r.Sensitivity))
            .ToDictionary(r => r.Id);
        var available = found.Keys.ToArray();
        var kinds = found.Values.Select(r => new RecordKindOf(r.Id, r.Kind)).ToList();

        var effects = new List<PurgeEffect>();
        effects.AddRange(await OwnEffectsAsync(available, ownerId, cancellationToken));
        foreach (var participant in participants)
        {
            effects.AddRange(await participant.EffectsAsync(kinds, ownerId, cancellationToken));
        }

        var about = effects.Where(e => e.Count > 0).ToLookup(e => e.RecordId);
        return new PurgePreview(
            [
                .. ids.Where(found.ContainsKey).Select(id => found[id]).Select(record => new PurgePreviewItem(
                    record.Id, record.Kind, record.Title, record.Revision,
                    [.. about[record.Id].Select(e => new PurgePreviewEffect(e.Code, e.Count))])),
            ],
            [.. ids.Where(id => !found.ContainsKey(id))]);
    }

    private async Task<IReadOnlyList<PurgeEffect>> OwnEffectsAsync(
        Guid[] ids, Guid ownerId, CancellationToken cancellationToken)
    {
        List<PurgeEffect> effects = [];
        var files = await database.Attachments.Where(a => ids.Contains(a.EntityId)).GroupBy(a => a.EntityId)
            .Select(g => new { g.Key, Count = g.Count() }).ToListAsync(cancellationToken);
        effects.AddRange(files.Select(f => new PurgeEffect(f.Key, "files", f.Count)));
        var versions = await database.NoteRevisions.Where(r => ids.Contains(r.EntityId)).GroupBy(r => r.EntityId)
            .Select(g => new { g.Key, Count = g.Count() }).ToListAsync(cancellationToken);
        effects.AddRange(versions.Select(v => new PurgeEffect(v.Key, "versions", v.Count)));

        // Records that stay, and only those this caller may know of.
        var pointing = await (
                from relation in database.Relations.AsNoTracking()
                join record in database.Records.AsNoTracking() on relation.FromId equals record.Id
                where relation.OwnerId == ownerId && ids.Contains(relation.ToId) && !ids.Contains(relation.FromId)
                select new { relation.ToId, relation.FromId, relation.Predicate, record.Sensitivity })
            .ToListAsync(cancellationToken);
        foreach (var group in pointing.Where(p => access.Shows(p.Sensitivity)).GroupBy(p => p.ToId))
        {
            var derived = group.Where(p => p.Predicate == Predicates.Derived).Select(p => p.FromId).Distinct().Count();
            var linked = group.Where(p => p.Predicate != Predicates.Derived).Select(p => p.FromId).Distinct().Count();
            effects.Add(new PurgeEffect(group.Key, "derived", derived));
            effects.Add(new PurgeEffect(group.Key, "linkedFrom", linked));
        }

        return effects;
    }
}

internal sealed record PurgeItem(Guid Id, long Revision);

internal sealed record PurgePayload(IReadOnlyList<PurgeItem> Items);

/// <summary>Where the bytes of deleted records are. Names of files, never anything that was in them.</summary>
internal sealed record PurgedFiles(
    IReadOnlyList<string> Digests, IReadOnlyList<Guid> Attachments, IReadOnlyList<Guid> Uploads);

/// <summary>
/// Deletes trashed records for good, all or none, in one transaction. Each module removes what it
/// keeps. What names them in other records' text stops doing so, and their IDs are not used again.
/// </summary>
internal sealed class PurgeRecords(
    RecordsDbContext database,
    RecordRegistry records,
    Protection protection,
    Tags tags,
    IEnumerable<IRecordPurge> participants,
    IApproval approval,
    IEventLog events,
    ISearchIndex search,
    IOutbox jobs,
    IClock clock) : ICommandHandler
{
    public const string Name = "record.purge";

    public const int Limit = 100;

    public string Type => Name;

    /// <summary>It only frees room.</summary>
    public bool AllowedWhenStorageCritical => true;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<PurgePayload>();
        if (payload.Items.Count is 0 or > Limit || payload.Items.Any(i => i is null))
        {
            throw RequestRefusedException.Field("items", "items.count");
        }

        if (payload.Items.Select(i => i.Id).Distinct().Count() != payload.Items.Count)
        {
            throw RequestRefusedException.Field("items", "items.repeated");
        }

        var going = new List<StoredRecord>();
        foreach (var item in payload.Items.OrderBy(i => i.Id))
        {
            var record = await records.LockAsync(item.Id, context, cancellationToken);
            if (record.TrashedAt is null)
            {
                throw new RequestRefusedException("record.not_trashed", FailureKind.Conflict);
            }

            if (record.Revision != item.Revision)
            {
                throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
            }

            going.Add(record);
        }

        await approval.SpendAsync(context, cancellationToken);

        // While what is inside them and derived from them can still be told.
        await protection.HandDownAsync(going, context.ActorId, cancellationToken);
        var kinds = going.Select(r => new RecordKindOf(r.Id, r.Kind)).ToList();
        foreach (var participant in participants)
        {
            await participant.PurgeAsync(kinds, context, cancellationToken);
        }

        await RemoveAsync(going, context.ActorId, cancellationToken);
        return new CommandResult(
            Items: [.. payload.Items.Select(i => new CommandItem(i.Id, ItemOutcome.Changed))]);
    }

    private async Task RemoveAsync(List<StoredRecord> going, Guid ownerId, CancellationToken cancellationToken)
    {
        await database.SaveChangesAsync(cancellationToken);
        var ids = going.Select(r => r.Id).ToArray();

        var files = await database.Attachments.AsNoTracking().Where(a => ids.Contains(a.EntityId))
            .Select(a => new { a.Id, a.Digest }).ToListAsync(cancellationToken);
        var attachments = files.Select(f => f.Id).ToArray();
        var uploads = await database.Uploads.Where(u => attachments.Contains(u.AttachmentId)).Select(u => u.Id)
            .ToListAsync(cancellationToken);
        var tagged = await database.TagMemberships.AsNoTracking().Where(m => ids.Contains(m.EntityId))
            .Select(m => m.TagId).Distinct().ToListAsync(cancellationToken);

        // A link written in text stays with its text. One made by hand, or by derivation, goes.
        var pointing = database.Relations.Where(r => r.OwnerId == ownerId && ids.Contains(r.ToId)
            && (r.Origin == RelationOrigin.Manual || r.Predicate == Predicates.Derived));
        var unlinked = await pointing.AsNoTracking().Where(r => !ids.Contains(r.FromId)).Select(r => r.FromId)
            .Distinct().ToListAsync(cancellationToken);
        await pointing.ExecuteDeleteAsync(cancellationToken);

        // What their names were, set aside from other records' text while they were protected.
        await database.LinkLabels.Where(l => l.OwnerId == ownerId && ids.Contains(l.TargetId))
            .ExecuteDeleteAsync(cancellationToken);

        var now = clock.GetCurrentInstant();
        database.Tombstones.AddRange(going.Select(r => new StoredTombstone
        {
            Id = r.Id,
            OwnerId = ownerId,
            Kind = r.Kind,
            Restricted = r.Sensitivity == Sensitivity.Restricted,
            PurgedAt = now,
        }));

        // Everything that hangs from a record goes with its row.
        database.Records.RemoveRange(going);
        await database.SaveChangesAsync(cancellationToken);

        foreach (var record in going)
        {
            await events.AppendAsync(
                new DomainEvent(RecordEvents.Purged, record.Id, record.Revision + 1, []) { SubjectKind = record.Kind },
                cancellationToken);
            await search.ForgetAsync(record.Id, cancellationToken);
        }

        foreach (var id in unlinked.Order())
        {
            var source = await records.LockAnyAsync(id, ownerId, cancellationToken);
            await records.AcceptAsync(source, RecordEvents.Updated, ["links"], cancellationToken);
        }

        await tags.DropUnusedAsync(tagged, ownerId, cancellationToken);
        await protection.RelabelAsync(ids, ownerId, cancellationToken);

        var left = new PurgedFiles([.. files.Select(f => f.Digest).Distinct()], attachments, uploads);
        if (left.Attachments.Count > 0)
        {
            await jobs.EnqueueAsync(
                new JobRequest(
                    PurgeFilesJob.JobKind, $"{PurgeFilesJob.JobKind}:{Guid.NewGuid():N}",
                    JsonSerializer.SerializeToElement(left)),
                cancellationToken);
        }
    }
}

/// <summary>
/// Deletes the files of records that were deleted for good, at once rather than after the sweep's
/// grace. A file that another record also has stays.
/// </summary>
internal sealed class PurgeFilesJob(
    RecordsDbContext database, FileStores stores, IUnitOfWork unitOfWork, IEnumerable<IBlobHold> holds)
    : IJobHandler
{
    public const string JobKind = "records.purge_files";

    public string Kind => JobKind;

    public JobEffect Effect => JobEffect.Repeatable;

    public async Task RunAsync(JobRun job, CancellationToken cancellationToken)
    {
        var gone = job.Payload.Deserialize<PurgedFiles>()!;
        foreach (var hold in holds)
        {
            if (await hold.HeldAsync(cancellationToken))
            {
                throw new EffectNotPerformedException();
            }
        }

        var store = await stores.OpenAsync(cancellationToken);
        foreach (var upload in gone.Uploads)
        {
            store.RemoveUpload(upload);
        }

        foreach (var attachment in gone.Attachments)
        {
            store.DeleteQuarantined(attachment);
        }

        await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Nothing is published while it is decided which files anything still has.
            await database.Database.ExecuteSqlRawAsync(
                "SELECT pg_advisory_xact_lock(hashtextextended('files-publish', 0))", cancel);
            var digests = gone.Digests.ToArray();
            var used = await database.Attachments
                .Where(a => a.State == AttachmentState.Ready && digests.Contains(a.Digest))
                .Select(a => a.Digest).Distinct().ToListAsync(cancel);
            var unused = digests.Except(used, StringComparer.Ordinal).ToArray();
            foreach (var digest in unused)
            {
                store.DeleteBlob(digest);
            }

            await database.Blobs.Where(b => unused.Contains(b.Digest)).ExecuteDeleteAsync(cancel);
            return true;
        }, cancellationToken);
    }
}
