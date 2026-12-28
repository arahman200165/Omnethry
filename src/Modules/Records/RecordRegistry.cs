using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal static class RecordEvents
{
    public const string Created = "record.created";
    public const string Updated = "record.updated";
    public const string Archived = "record.archived";
    public const string Unarchived = "record.unarchived";
    public const string Trashed = "record.trashed";
    public const string Restored = "record.restored";
    public const string SensitivityChanged = "record.sensitivity_changed";
    public const string Purged = "record.purged";

    public static IReadOnlyList<string> All { get; } =
        [Created, Updated, Archived, Unarchived, Trashed, Restored, SensitivityChanged, Purged];
}

/// <summary>What the history calls a change that no one command name describes.</summary>
internal static class HistoryActions
{
    public const string Tagged = "record.tag";
    public const string Untagged = "record.untag";
    public const string Retagged = "record.retag";
    public const string Undeferred = "inbox.undefer";
}

/// <summary>The note commands that history treats in their own way.</summary>
internal static class NoteActions
{
    public const string Save = SaveNote.Name;
    public const string Restore = RestoreNote.Name;
}

internal sealed class RecordRegistry(
    RecordsDbContext database,
    IEventLog events,
    IUnitOfWork unitOfWork,
    IEnumerable<ModuleManifest> modules,
    ISearchIndex search,
    TextKinds texts,
    ProtectedAccess access,
    IClock clock) : IRecordRegistry
{
    internal bool HasText(string kind) => texts.Contains(kind);

    public Task<long> CreateAsync(NewRecord record, CommandContext context, CancellationToken cancellationToken)
    {
        var kind = modules.SelectMany(m => m.RecordKinds).SingleOrDefault(k => k.Name == record.Kind)
            ?? throw new InvalidOperationException($"No module declares the record kind '{record.Kind}'.");
        RequireClientId(record.Id);
        var title = Title(record.Title);

        return unitOfWork.ExecuteAsync(async cancel =>
        {
            // An ID that was deleted for good is never given to anything again.
            if (await database.Tombstones.AnyAsync(t => t.Id == record.Id, cancel))
            {
                throw new RequestRefusedException("record.purged", FailureKind.Conflict);
            }

            var now = clock.GetCurrentInstant();
            database.Records.Add(new StoredRecord
            {
                Id = record.Id,
                OwnerId = context.ActorId,
                Kind = kind.Name,
                Title = title,
                Sensitivity = record.Sensitivity ?? kind.DefaultSensitivity,
                OwnSensitivity = record.Sensitivity ?? kind.DefaultSensitivity,
                Revision = 1,
                CreatedAt = now,
                UpdatedAt = now,
                SourceId = record.SourceId,
            });
            try
            {
                await database.SaveChangesAsync(cancel);
            }
            catch (DbUpdateException exception)
                when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // A record that exists is never silently replaced.
                throw new RequestRefusedException("record.id_in_use", FailureKind.Conflict);
            }

            await events.AppendAsync(
                new DomainEvent(RecordEvents.Created, record.Id, 1, []) { SubjectKind = kind.Name }, cancel);
            search.Changed(record.Id);
            return 1L;
        }, cancellationToken);
    }

    public Task<long> ReviseAsync(
        Guid id, string kind, long expectedRevision, RecordChange change, CommandContext context,
        CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            var record = await LockAsync(id, context, cancel);
            if (record.Kind != kind)
            {
                throw NotFound();
            }

            RequireNotTrashed(record);
            if (record.Revision != expectedRevision)
            {
                throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
            }

            var changed = new List<string>(change.ChangedFields);
            if (change.Title is not null && Title(change.Title) is var title && title != record.Title)
            {
                record.Title = title;
                changed.Insert(0, "title");
            }

            return changed.Count == 0
                ? record.Revision
                : await AcceptAsync(record, RecordEvents.Updated, changed, cancel, change.References);
        }, cancellationToken);

    public async Task<RecordHeader> HoldAsync(Guid id, CommandContext context, CancellationToken cancellationToken) =>
        Header(await LockAsync(id, context, cancellationToken));

    public async Task<RecordHeader> HoldForFilingAsync(
        Guid id, CommandContext context, CancellationToken cancellationToken) =>
        Header(await LockAnyAsync(id, context.ActorId, cancellationToken));

    public Task<long> TouchAsync(Guid id, RecordChange change, CancellationToken cancellationToken) =>
        AcceptAsync(Held(id), RecordEvents.Updated, change.ChangedFields, cancellationToken, change.References);

    public Task<long> PutAwayAsync(Guid id, PutAway how, CancellationToken cancellationToken)
    {
        var record = Held(id);
        var now = clock.GetCurrentInstant();
        if (how == PutAway.Archive)
        {
            record.ArchivedAt = now;
        }
        else
        {
            record.TrashedAt = now;
        }

        return AcceptAsync(
            record, how == PutAway.Archive ? RecordEvents.Archived : RecordEvents.Trashed, ["lifecycle"],
            cancellationToken);
    }

    internal static RecordHeader Header(StoredRecord record) => new(
        record.Id, record.Kind, record.Title, record.Revision, record.Sensitivity, record.ArchivedAt is not null,
        record.TrashedAt is not null);

    /// <summary>A record that <see cref="LockAsync"/> has read in this transaction.</summary>
    private StoredRecord Held(Guid id) =>
        database.Records.Local.SingleOrDefault(r => r.Id == id)
        ?? throw new InvalidOperationException("The record is not held.");

    /// <summary>
    /// Holds a record that the caller may see until the transaction ends. A protected record that
    /// they have not opened is as good as missing.
    /// </summary>
    internal async Task<StoredRecord> LockAsync(
        Guid id, CommandContext context, CancellationToken cancellationToken)
    {
        var record = await LockAnyAsync(id, context.ActorId, cancellationToken);
        return access.Shows(record.Sensitivity) ? record : throw NotFound();
    }

    /// <summary>Holds a record whether or not it is protected, for what the host does by itself.</summary>
    internal async Task<StoredRecord> LockAnyAsync(Guid id, Guid ownerId, CancellationToken cancellationToken) =>
        (await database.Records
            .FromSql($"SELECT * FROM records.entity WHERE id = {id} AND owner_id = {ownerId} FOR UPDATE")
            .ToListAsync(cancellationToken)).SingleOrDefault()
        ?? throw NotFound();

    /// <summary>Gives the change its revision and its event.</summary>
    internal async Task<long> AcceptAsync(
        StoredRecord record, string eventKind, IReadOnlyList<string> changed, CancellationToken cancellationToken,
        IReadOnlyList<Guid>? references = null, string? action = null)
    {
        record.Revision++;
        record.UpdatedAt = clock.GetCurrentInstant();
        await database.SaveChangesAsync(cancellationToken);
        await events.AppendAsync(
            new DomainEvent(eventKind, record.Id, record.Revision, changed)
            {
                SubjectKind = record.Kind,
                References = references ?? [],
                Action = action,
            },
            cancellationToken);
        search.Changed(record.Id);
        return record.Revision;
    }

    internal static void RequireNotTrashed(StoredRecord record)
    {
        if (record.TrashedAt is not null)
        {
            throw new RequestRefusedException("record.trashed", FailureKind.Conflict);
        }
    }

    private static RequestRefusedException NotFound() => new("resource.not_found", FailureKind.NotFound);

    /// <summary>Clients choose identifiers, so that they can create records while offline.</summary>
    private static void RequireClientId(Guid id)
    {
        if (id.Version is not (4 or 7) || (id.Variant & 0xC) != 0x8)
        {
            throw RequestRefusedException.Field("subjectId", "record.id_invalid");
        }
    }

    internal static string Title(string title)
    {
        var trimmed = title.Trim();
        return trimmed.Length switch
        {
            0 => throw RequestRefusedException.Field("title", "title.required"),
            > StoredRecord.TitleLength => throw RequestRefusedException.Field("title", "title.too_long"),
            _ when trimmed.Contains('\0', StringComparison.Ordinal) =>
                throw RequestRefusedException.Field("title", "title.required"),
            _ => trimmed,
        };
    }
}
