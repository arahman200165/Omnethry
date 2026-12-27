using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal sealed record AddFilesPayload(IReadOnlyList<FileDeclaration> Files);

internal sealed record FilePayload(Guid AttachmentId);

internal sealed record FileSettingsPayload(long CapBytes, bool RemoveLocation);

/// <summary>
/// Adds, removes or puts back files. Like relations they only accumulate, so no revision is asked
/// for, and two clients adding different files do not collide.
/// </summary>
internal abstract class AttachmentCommand(RecordsDbContext database, RecordRegistry records) : ICommandHandler
{
    public abstract string Type { get; }

    protected RecordsDbContext Database => database;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var record = await records.LockAsync(id, context, cancellationToken);
        RecordRegistry.RequireNotTrashed(record);
        var changed = await ApplyAsync(command, context, record, cancellationToken);
        if (changed.Count == 0)
        {
            return new CommandResult(record.Revision);
        }

        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.AcceptAsync(
                record, RecordEvents.Updated, ["files"], cancellationToken, references: changed));
    }

    /// <summary>The files that changed.</summary>
    protected abstract Task<IReadOnlyList<Guid>> ApplyAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken);

    protected async Task<StoredAttachment> FindAsync(
        Guid recordId, Guid attachmentId, CancellationToken cancellationToken) =>
        await database.Attachments.SingleOrDefaultAsync(
            a => a.Id == attachmentId && a.EntityId == recordId, cancellationToken)
        ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

    protected async Task RequireRoomAsync(Guid recordId, int adding, CancellationToken cancellationToken)
    {
        var there = await database.Attachments.CountAsync(
            a => a.EntityId == recordId && a.RemovedAt == null, cancellationToken);
        if (there + adding > StoredAttachment.MostPerRecord)
        {
            throw RequestRefusedException.Field("files", "file.count");
        }
    }
}

internal sealed class AddAttachments(RecordsDbContext database, RecordRegistry records, Attachments attachments)
    : AttachmentCommand(database, records)
{
    public const string Name = "attachment.add";

    public override string Type => Name;

    protected override async Task<IReadOnlyList<Guid>> ApplyAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken)
    {
        var files = command.PayloadAs<AddFilesPayload>().Files;
        Attachments.Validate(files);
        if (files.Count == 0)
        {
            throw RequestRefusedException.Field("files", "file.required");
        }

        var ids = files.Select(f => f.Id).ToList();
        var existing = await Database.Attachments.AsNoTracking()
            .Where(a => a.EntityId == record.Id && ids.Contains(a.Id))
            .ToListAsync(cancellationToken);
        if (existing.Count == files.Count && Attachments.Same(existing, files))
        {
            return [];
        }

        await RequireRoomAsync(record.Id, files.Count, cancellationToken);
        await attachments.AddAsync(record.Id, context.ActorId, files, withCapture: false, cancellationToken);
        return ids;
    }
}

internal sealed class RemoveAttachment(RecordsDbContext database, RecordRegistry records, IClock clock)
    : AttachmentCommand(database, records)
{
    public const string Name = "attachment.remove";

    public override string Type => Name;

    protected override async Task<IReadOnlyList<Guid>> ApplyAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken)
    {
        var file = await FindAsync(record.Id, command.PayloadAs<FilePayload>().AttachmentId, cancellationToken);
        if (file.RemovedAt is not null)
        {
            return [];
        }

        file.RemovedAt = clock.GetCurrentInstant();

        // Whatever had arrived is cleared away later.
        await Database.Uploads.Where(u => u.AttachmentId == file.Id).ExecuteDeleteAsync(cancellationToken);
        return [file.Id];
    }
}

internal sealed class RestoreAttachment(RecordsDbContext database, RecordRegistry records)
    : AttachmentCommand(database, records)
{
    public const string Name = "attachment.restore";

    public override string Type => Name;

    protected override async Task<IReadOnlyList<Guid>> ApplyAsync(
        CommandEnvelope command, CommandContext context, StoredRecord record, CancellationToken cancellationToken)
    {
        var file = await FindAsync(record.Id, command.PayloadAs<FilePayload>().AttachmentId, cancellationToken);
        if (file.RemovedAt is null)
        {
            return [];
        }

        await RequireRoomAsync(record.Id, 1, cancellationToken);
        file.RemovedAt = null;
        return [file.Id];
    }
}

/// <summary>Deletes a quarantined file for good. It is the one removal that cannot be undone.</summary>
internal sealed class DiscardAttachment(
    RecordsDbContext database, RecordRegistry records, FileStores stores, IUnitOfWork unitOfWork) : ICommandHandler
{
    public const string Name = "attachment.discard";

    public string Type => Name;

    /// <summary>It frees space.</summary>
    public bool AllowedWhenStorageCritical => true;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var attachmentId = command.PayloadAs<FilePayload>().AttachmentId;
        var record = await records.LockAsync(id, context, cancellationToken);
        var file = await database.Attachments.SingleOrDefaultAsync(
            a => a.Id == attachmentId && a.EntityId == id, cancellationToken);
        if (file is null)
        {
            return new CommandResult(record.Revision);
        }

        if (file.State != AttachmentState.Quarantined)
        {
            throw new RequestRefusedException("file.not_quarantined", FailureKind.Conflict);
        }

        var store = await stores.OpenAsync(cancellationToken);
        database.Attachments.Remove(file);
        await database.SaveChangesAsync(cancellationToken);
        var revision = await records.AcceptAsync(
            record, RecordEvents.Updated, ["files"], cancellationToken, references: [attachmentId]);
        unitOfWork.AfterCommit(() =>
        {
            try
            {
                store.DeleteQuarantined(attachmentId);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                // The change stands. The sweep removes what is left.
            }
        });
        return new CommandResult(revision);
    }
}

internal sealed class SetFileSettings(RecordsDbContext database, IChangeNotices notices) : ICommandHandler
{
    public const string Name = "files.set_settings";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<FileSettingsPayload>();
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        if (payload.CapBytes is < 0 or > StoredFileSettings.LargestCapBytes)
        {
            throw RequestRefusedException.Field("capBytes", "files.cap_out_of_range");
        }

        // Two first changes would each find no row to lock.
        var key = $"file-settings:{context.ActorId}";
        await database.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", cancellationToken);
        var stored = await database.FileSettings.SingleOrDefaultAsync(
            s => s.OwnerId == context.ActorId, cancellationToken);
        if ((stored?.Revision ?? 0) != expected)
        {
            throw RequestRefusedException.RevisionConflict("file-settings", stored?.Revision ?? 0);
        }

        if (stored is null)
        {
            stored = new StoredFileSettings
            {
                OwnerId = context.ActorId,
                CapBytes = payload.CapBytes,
                RemoveLocation = payload.RemoveLocation,
                Revision = 1,
            };
            database.FileSettings.Add(stored);
        }
        else
        {
            stored.CapBytes = payload.CapBytes;
            stored.RemoveLocation = payload.RemoveLocation;
            stored.Revision++;
        }

        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Files, Revision: stored.Revision), cancellationToken);
        return new CommandResult(stored.Revision);
    }
}
