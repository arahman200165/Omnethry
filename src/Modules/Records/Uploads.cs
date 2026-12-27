using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using NodaTime;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public sealed record ReserveUpload(Guid AttachmentId, long Bytes, string Digest);

/// <param name="UploadId">None where there is nothing to send: the file is already stored or refused.</param>
/// <param name="Parts">The numbers of the parts already accepted, counting from one.</param>
public sealed record UploadStatus(
    AttachmentState State, Guid? UploadId = null, int? PartBytes = null, IReadOnlyList<int>? Parts = null,
    AttachmentProblem? Problem = null);

/// <summary>
/// Takes a declared file's bytes in parts, checks them and stores them. Only the last step marks a
/// file ready, and only after its bytes are where they belong.
/// </summary>
public sealed partial class Uploads
{
    /// <summary>Checking that stops the host this often is not tried again.</summary>
    private const int Checks = 2;

    private readonly RecordsDbContext database;
    private readonly IUnitOfWork unitOfWork;
    private readonly ICredentialCheck credentials;
    private readonly FileStores stores;
    private readonly FileStorageOptions options;
    private readonly IDiskSpace disk;
    private readonly IStorageGuard guard;
    private readonly FileGate gate;
    private readonly ISearchIndex search;
    private readonly IChangeNotices notices;
    private readonly IFaultPoints faults;
    private readonly IClock clock;
    private readonly ILogger<Uploads> logger;

    public Uploads(
        RecordsDbContext database, IUnitOfWork unitOfWork, ICredentialCheck credentials, FileStores stores,
        FileStorageOptions options, IDiskSpace disk, IStorageGuard guard, FileGate gate, ISearchIndex search,
        IChangeNotices notices, IFaultPoints faults, IClock clock, ILogger<Uploads> logger)
    {
        this.database = database;
        this.unitOfWork = unitOfWork;
        this.credentials = credentials;
        this.stores = stores;
        this.options = options;
        this.disk = disk;
        this.guard = guard;
        this.gate = gate;
        this.search = search;
        this.notices = notices;
        this.faults = faults;
        this.clock = clock;
        this.logger = logger;
    }

    /// <summary>Starts an upload, or says how far one has come.</summary>
    public async Task<UploadStatus> ReserveAsync(
        ReserveUpload request, Guid epoch, CommandContext context, CancellationToken cancellationToken)
    {
        RequireRoomOnDisk();
        var store = await stores.OpenAsync(cancellationToken);
        return await StorageAsync(() => unitOfWork.ExecuteAsync(async cancel =>
        {
            await HoldCredentialAsync(context, cancel);
            var file = await database.Attachments.SingleOrDefaultAsync(
                    a => a.Id == request.AttachmentId && a.OwnerId == context.ActorId, cancel)
                ?? throw NotFound("resource.not_found");
            if (file.RemovedAt is not null)
            {
                throw new RequestRefusedException("file.removed", FailureKind.Conflict);
            }

            if (file.State != AttachmentState.Pending)
            {
                return new UploadStatus(file.State, Problem: file.Problem);
            }

            if (file.Bytes != request.Bytes || file.Digest != request.Digest)
            {
                throw new RequestRefusedException("upload.mismatch", FailureKind.Conflict);
            }

            var now = clock.GetCurrentInstant();
            var upload = await database.Uploads.SingleOrDefaultAsync(u => u.AttachmentId == file.Id, cancel);
            if (upload is not null && upload.Epoch != epoch)
            {
                database.Uploads.Remove(upload);
                await database.SaveChangesAsync(cancel);
                upload = null;
            }

            if (upload is null)
            {
                await RequireSpaceForAsync(file, context.ActorId, cancel);
                upload = new StoredUpload
                {
                    Id = Guid.CreateVersion7(),
                    AttachmentId = file.Id,
                    Epoch = epoch,
                    PartBytes = options.PartBytes,
                    CreatedAt = now,
                    TouchedAt = now,
                };
                database.Uploads.Add(upload);
            }
            else
            {
                upload.TouchedAt = now;
            }

            await database.SaveChangesAsync(cancel);
            return new UploadStatus(AttachmentState.Pending, upload.Id, upload.PartBytes, store.Parts(upload.Id));
        }, cancellationToken));
    }

    public async Task PutPartAsync(
        Guid uploadId, int number, Stream content, string digest, Guid epoch, CommandContext context,
        CancellationToken cancellationToken)
    {
        RequireRoomOnDisk();
        var (upload, file) = await FindAsync(uploadId, epoch, context.ActorId, cancellationToken);
        var parts = PartCount(file.Bytes, upload.PartBytes);
        if (number < 1 || number > parts)
        {
            throw RequestRefusedException.Field("part", "upload.part_number");
        }

        if (!FileStore.IsDigest(digest))
        {
            throw RequestRefusedException.Field("digest", "file.digest_invalid");
        }

        var expected = number < parts ? upload.PartBytes : file.Bytes - ((long)(parts - 1) * upload.PartBytes);
        var store = await stores.OpenAsync(cancellationToken);
        var written = await StorageAsync(
            () => store.WritePartAsync(upload.Id, number, content, expected, digest, cancellationToken));
        switch (written)
        {
            case PartWrite.Conflict:
                throw new RequestRefusedException("upload.part_conflict", FailureKind.Conflict);
            case PartWrite.WrongSize:
                throw new RequestRefusedException("upload.part_size");
            case PartWrite.WrongDigest:
                throw new RequestRefusedException("upload.part_digest");
        }

        var now = clock.GetCurrentInstant();
        await database.Uploads.Where(u => u.Id == upload.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(u => u.TouchedAt, now), cancellationToken);
    }

    /// <summary>Joins the parts, checks the file and stores it, or quarantines it.</summary>
    public async Task<UploadStatus> CompleteAsync(
        Guid uploadId, Guid epoch, CommandContext context, CancellationToken cancellationToken)
    {
        RequireRoomOnDisk();
        using var held = await gate.EnterAsync(cancellationToken);
        var (upload, file) = await FindAsync(uploadId, epoch, context.ActorId, cancellationToken);
        var store = await stores.OpenAsync(cancellationToken);
        var parts = PartCount(file.Bytes, upload.PartBytes);
        if (store.Parts(upload.Id).Count != parts)
        {
            throw new RequestRefusedException("upload.incomplete", FailureKind.Conflict);
        }

        // Counted, and committed, before the file is opened: it might stop the host.
        var before = upload.Checks;
        await CountAsync(upload.Id, before + 1, cancellationToken);
        try
        {
            return await StorageAsync(() => CheckAndStoreAsync(upload, file, before, store, context, cancellationToken));
        }
        catch
        {
            // The host is still running, so it was not the file that stopped it. Where the upload
            // was dropped there is no row left to change.
            await CountAsync(upload.Id, before, CancellationToken.None);
            throw;
        }
    }

    private Task<int> CountAsync(Guid uploadId, int checks, CancellationToken cancellationToken) =>
        database.Uploads.Where(u => u.Id == uploadId)
            .ExecuteUpdateAsync(set => set.SetProperty(u => u.Checks, checks), cancellationToken);

    private async Task<UploadStatus> CheckAndStoreAsync(
        StoredUpload upload, StoredAttachment file, int before, FileStore store, CommandContext context,
        CancellationToken cancellationToken)
    {
        var parts = PartCount(file.Bytes, upload.PartBytes);
        var joined = await store.AssembleAsync(upload.Id, parts, cancellationToken);
        if (joined.Digest != file.Digest || joined.Bytes != file.Bytes)
        {
            await DropAsync(upload.Id, cancellationToken);
            store.RemoveUpload(upload.Id);
            throw new RequestRefusedException("upload.digest_mismatch");
        }

        var inspection = before >= Checks ? null : Inspect(joined.Path, file.ContentType);
        if (inspection is not { Verdict: FileVerdict.Accepted })
        {
            var problem = inspection?.Verdict switch
            {
                FileVerdict.TypeMismatch => AttachmentProblem.TypeMismatch,
                FileVerdict.Damaged => AttachmentProblem.Damaged,
                FileVerdict.TooManyPixels => AttachmentProblem.TooManyPixels,
                _ => AttachmentProblem.Unreadable,
            };
            store.Quarantine(joined, file.Id);
            await FinishAsync(file.Id, upload.Id, AttachmentState.Quarantined, problem, null, context,
                cancellationToken);
            store.RemoveUpload(upload.Id);
            return new UploadStatus(AttachmentState.Quarantined, Problem: problem);
        }

        if (inspection.Preview is { } preview)
        {
            await store.SavePreviewAsync(joined.Digest, preview, cancellationToken);
        }

        await store.PublishAsync(joined, cancellationToken);
        var blob = new StoredBlob
        {
            Digest = joined.Digest,
            Bytes = joined.Bytes,
            ContentType = file.ContentType,
            HasPreview = inspection.Preview is not null,
            CreatedAt = clock.GetCurrentInstant(),
        };
        await FinishAsync(file.Id, upload.Id, AttachmentState.Ready, null, blob, context, cancellationToken);
        store.RemoveUpload(upload.Id);
        return new UploadStatus(AttachmentState.Ready);
    }

    /// <summary>None where the file could not be checked at all.</summary>
    private Inspection? Inspect(string path, string contentType)
    {
        try
        {
            return FileInspector.Inspect(path, contentType);
        }
        catch (Exception exception) when (exception is not (IOException or UnauthorizedAccessException
            or OutOfMemoryException or OperationCanceledException))
        {
            LogUnreadable(exception.GetType().Name);
            return null;
        }
    }

    private Task<bool> FinishAsync(
        Guid attachmentId, Guid uploadId, AttachmentState state, AttachmentProblem? problem, StoredBlob? blob,
        CommandContext context, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async cancel =>
        {
            await HoldCredentialAsync(context, cancel);
            var file = await database.Attachments.SingleAsync(a => a.Id == attachmentId, cancel);
            if (blob is not null)
            {
                // Shared, so that the sweep cannot remove the file while this records its use.
                await database.Database.ExecuteSqlRawAsync(
                    "SELECT pg_advisory_xact_lock_shared(hashtextextended('files-publish', 0))", cancel);
                var store = await stores.OpenAsync(cancel);
                if (!store.HasBlob(blob.Digest, blob.Bytes))
                {
                    throw new RequestRefusedException("files.storage_failed", FailureKind.Unavailable);
                }

                var existing = await database.Blobs.SingleOrDefaultAsync(b => b.Digest == blob.Digest, cancel);
                if (existing is null)
                {
                    database.Blobs.Add(blob);
                }
                else
                {
                    existing.HasPreview |= blob.HasPreview;
                }
            }

            file.State = state;
            file.Problem = problem;
            await database.Uploads.Where(u => u.Id == uploadId).ExecuteDeleteAsync(cancel);
            await database.SaveChangesAsync(cancel);
            search.Changed(file.EntityId);
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Record, file.EntityId), cancel);
            await faults.ReachAsync(FaultPoints.FileBeforeCommit, cancel);
            return true;
        }, cancellationToken);

    private Task<int> DropAsync(Guid uploadId, CancellationToken cancellationToken) =>
        database.Uploads.Where(u => u.Id == uploadId).ExecuteDeleteAsync(cancellationToken);

    private async Task<(StoredUpload, StoredAttachment)> FindAsync(
        Guid uploadId, Guid epoch, Guid ownerId, CancellationToken cancellationToken)
    {
        var found = await (
                from upload in database.Uploads.AsNoTracking()
                join file in database.Attachments.AsNoTracking() on upload.AttachmentId equals file.Id
                where upload.Id == uploadId && file.OwnerId == ownerId
                select new { upload, file })
            .SingleOrDefaultAsync(cancellationToken)
            ?? throw NotFound("upload.not_found");
        return found.upload.Epoch == epoch
            ? (found.upload, found.file)
            : throw new RequestRefusedException("epoch_mismatch", FailureKind.Conflict);
    }

    /// <summary>The cap on all files, and the free space that is kept.</summary>
    private async Task RequireSpaceForAsync(StoredAttachment file, Guid ownerId, CancellationToken cancellationToken)
    {
        // One reservation at a time, so that two cannot both take the last of the room.
        await database.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtextextended('files-quota', 0))", cancellationToken);
        var cap = await database.FileSettings.Where(s => s.OwnerId == ownerId).Select(s => (long?)s.CapBytes)
            .SingleOrDefaultAsync(cancellationToken) ?? StoredFileSettings.DefaultCapBytes;
        var used = await FileQueries.UsedBytesAsync(database, cancellationToken);
        if (used + file.Bytes > cap)
        {
            throw new RequestRefusedException("files.quota_exceeded", FailureKind.InsufficientStorage);
        }

        // Twice, because the parts and the joined file are both on disk for a moment.
        if (Available() is { } free && free - (2 * file.Bytes) < options.ReserveBytes)
        {
            throw new RequestRefusedException("files.disk_reserve", FailureKind.InsufficientStorage);
        }
    }

    private long? Available()
    {
        try
        {
            return disk.AvailableBytes(options.Root);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }

    private void RequireRoomOnDisk()
    {
        if (guard.Critical)
        {
            throw new RequestRefusedException("storage.critical", FailureKind.Unavailable);
        }
    }

    private async Task HoldCredentialAsync(CommandContext context, CancellationToken cancellationToken)
    {
        if ((await credentials.HoldAsync(context, exclusive: false, cancellationToken)).Locked)
        {
            throw new RequestRefusedException("session.locked", FailureKind.Locked);
        }
    }

    /// <summary>A disk that is full or forbidden is a condition to report, and nothing is marked ready.</summary>
    private async Task<T> StorageAsync<T>(Func<Task<T>> work)
    {
        try
        {
            return await work();
        }
        catch (Exception exception) when (exception is UnauthorizedAccessException
            or (IOException and not BadHttpRequestException))
        {
            // The message would name a path.
            LogStorageFailed(exception.GetType().Name);
            throw new RequestRefusedException("files.storage_failed", FailureKind.Unavailable);
        }
    }

    private static int PartCount(long bytes, int partBytes) => (int)((bytes + partBytes - 1) / partBytes);

    private static RequestRefusedException NotFound(string code) => new(code, FailureKind.NotFound);

    [LoggerMessage(EventId = 3001, Level = LogLevel.Warning, Message = "A file could not be stored ({ExceptionType})")]
    private partial void LogStorageFailed(string exceptionType);

    [LoggerMessage(EventId = 3002, Level = LogLevel.Warning, Message = "A file could not be checked ({ExceptionType})")]
    private partial void LogUnreadable(string exceptionType);
}
