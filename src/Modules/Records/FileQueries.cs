using Microsoft.EntityFrameworkCore;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>A file of a record, as a client sees it.</summary>
public sealed record AttachmentInfo(
    Guid Id,
    string Name,
    string ContentType,
    long Bytes,
    string Digest,
    AttachmentState State,
    bool HasPreview,
    DateTimeOffset AddedAt,
    AttachmentProblem? Problem = null,
    DateTimeOffset? RemovedAt = null);

public enum StorageState
{
    Ok,

    /// <summary>Text is saved; new files are not accepted until there is room.</summary>
    Full,

    /// <summary>The disk is so full that the host only reads.</summary>
    Critical,
}

/// <param name="UsedBytes">Stored and quarantined files, and room held for uploads under way.</param>
/// <param name="Revision">Zero while nothing has ever been changed.</param>
public sealed record FileOverview(
    long UsedBytes,
    long CapBytes,
    bool RemoveLocation,
    long Revision,
    StorageState State,
    long MaximumFileBytes,
    int MaximumPerRecord,
    IReadOnlyList<string> Types);

public sealed record QuarantinedFile(AttachmentInfo File, Guid RecordId, string RecordTitle);

public sealed record QuarantineList(IReadOnlyList<QuarantinedFile> Items);

/// <summary>A file to send back.</summary>
/// <param name="Inline">Whether a browser may show it, rather than only save it.</param>
public sealed record FileContent(Stream Content, string ContentType, string Name, bool Inline);

/// <summary>Reads files for their owner.</summary>
public sealed class FileQueries
{
    private readonly RecordsDbContext database;
    private readonly FileStores stores;
    private readonly FileStorageOptions options;
    private readonly IDiskSpace disk;
    private readonly IStorageGuard guard;
    private readonly FileGate gate;
    private readonly ProtectedAccess access;

    public FileQueries(
        RecordsDbContext database, FileStores stores, FileStorageOptions options, IDiskSpace disk,
        IStorageGuard guard, FileGate gate, ProtectedAccess access)
    {
        this.access = access;
        this.database = database;
        this.stores = stores;
        this.options = options;
        this.disk = disk;
        this.guard = guard;
        this.gate = gate;
    }

    internal static async Task<long> UsedBytesAsync(RecordsDbContext database, CancellationToken cancellationToken)
    {
        var stored = await database.Blobs.SumAsync(b => (long?)b.Bytes, cancellationToken) ?? 0;
        var apart = await database.Attachments.Where(a => a.State == AttachmentState.Quarantined)
            .SumAsync(a => (long?)a.Bytes, cancellationToken) ?? 0;
        var held = await (
                from upload in database.Uploads
                join file in database.Attachments on upload.AttachmentId equals file.Id
                select (long?)file.Bytes)
            .SumAsync(cancellationToken) ?? 0;
        return stored + apart + held;
    }

    public async Task<FileOverview> OverviewAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var settings = await database.FileSettings.AsNoTracking()
            .SingleOrDefaultAsync(s => s.OwnerId == ownerId, cancellationToken);
        var used = await UsedBytesAsync(database, cancellationToken);
        var cap = settings?.CapBytes ?? StoredFileSettings.DefaultCapBytes;
        return new FileOverview(
            used, cap, settings?.RemoveLocation ?? true, settings?.Revision ?? 0, State(used, cap),
            StoredAttachment.MostBytes, StoredAttachment.MostPerRecord, FileInspector.Types);
    }

    private StorageState State(long used, long cap)
    {
        if (guard.Critical)
        {
            return StorageState.Critical;
        }

        try
        {
            return used >= cap || disk.AvailableBytes(options.Root) < options.ReserveBytes
                ? StorageState.Full
                : StorageState.Ok;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return StorageState.Full;
        }
    }

    /// <summary>A record's files in the order they were added, removed ones included.</summary>
    internal async Task<IReadOnlyList<AttachmentInfo>> ForRecordAsync(
        Guid recordId, CancellationToken cancellationToken)
    {
        var files = await database.Attachments.AsNoTracking().Where(a => a.EntityId == recordId)
            .OrderBy(a => a.AddedAt).ThenBy(a => a.Position).ThenBy(a => a.Id)
            .ToListAsync(cancellationToken);
        return await DescribeAsync(files, cancellationToken);
    }

    public async Task<QuarantineList> QuarantineAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var found = await (
                from file in database.Attachments.AsNoTracking()
                join record in database.Records.AsNoTracking() on file.EntityId equals record.Id
                where file.OwnerId == ownerId && file.State == AttachmentState.Quarantined
                    && (access.Revealed || record.Sensitivity != Sensitivity.Restricted)
                orderby file.AddedAt descending, file.Id
                select new { file, record.Title })
            .ToListAsync(cancellationToken);
        var described = await DescribeAsync([.. found.Select(f => f.file)], cancellationToken);
        return new QuarantineList(
        [
            .. found.Select((f, i) => new QuarantinedFile(described[i], f.file.EntityId, f.Title)),
        ]);
    }

    private async Task<IReadOnlyList<AttachmentInfo>> DescribeAsync(
        List<StoredAttachment> files, CancellationToken cancellationToken)
    {
        if (files.Count == 0)
        {
            return [];
        }

        var digests = files.Select(f => f.Digest).ToList();
        var previewed = await database.Blobs.AsNoTracking().Where(b => digests.Contains(b.Digest) && b.HasPreview)
            .Select(b => b.Digest).ToListAsync(cancellationToken);
        var store = await stores.OpenAsync(cancellationToken);
        return
        [
            .. files.Select(file =>
            {
                // Ready means the bytes are there now, not only that they once were.
                var state = file.State == AttachmentState.Ready && !store.HasBlob(file.Digest, file.Bytes)
                    ? AttachmentState.Missing
                    : file.State;
                return new AttachmentInfo(
                    file.Id, file.Name, file.ContentType, file.Bytes, file.Digest, state,
                    state == AttachmentState.Ready && previewed.Contains(file.Digest),
                    file.AddedAt.ToDateTimeOffset(), file.Problem, file.RemovedAt?.ToDateTimeOffset());
            }),
        ];
    }

    public async Task<FileContent> OpenAsync(Guid attachmentId, Guid ownerId, CancellationToken cancellationToken)
    {
        var file = await FindAsync(attachmentId, ownerId, cancellationToken);
        var store = await stores.OpenAsync(cancellationToken);
        return file.State switch
        {
            AttachmentState.Ready when store.HasBlob(file.Digest, file.Bytes) =>
                new FileContent(store.OpenBlob(file.Digest), file.ContentType, file.Name, Inline: true),

            // Never shown in place: it is not what it says it is.
            AttachmentState.Quarantined when store.HasQuarantined(file.Id) =>
                new FileContent(store.OpenQuarantined(file.Id), "application/octet-stream", file.Name, Inline: false),
            AttachmentState.Pending => throw new RequestRefusedException("file.not_ready", FailureKind.Conflict),
            _ => throw Unavailable(),
        };
    }

    /// <summary>The small picture, drawn again if it has been lost.</summary>
    public async Task<Stream> PreviewAsync(Guid attachmentId, Guid ownerId, CancellationToken cancellationToken)
    {
        var file = await FindAsync(attachmentId, ownerId, cancellationToken);
        var store = await stores.OpenAsync(cancellationToken);
        if (file.State != AttachmentState.Ready
            || !await database.Blobs.AnyAsync(b => b.Digest == file.Digest && b.HasPreview, cancellationToken))
        {
            throw new RequestRefusedException("file.no_preview", FailureKind.NotFound);
        }

        if (store.OpenPreview(file.Digest) is { } kept)
        {
            return kept;
        }

        if (!store.HasBlob(file.Digest, file.Bytes))
        {
            throw Unavailable();
        }

        using var held = await gate.EnterAsync(cancellationToken);
        if (FileInspector.Inspect(store.BlobFile(file.Digest), file.ContentType).Preview is not { } preview)
        {
            throw Unavailable();
        }

        await store.SavePreviewAsync(file.Digest, preview, cancellationToken);
        return new MemoryStream(preview, writable: false);
    }

    /// <summary>The bytes of a protected record's file need it to be open, as the record does.</summary>
    private async Task<StoredAttachment> FindAsync(Guid id, Guid ownerId, CancellationToken cancellationToken) =>
        await database.Attachments.AsNoTracking()
            .SingleOrDefaultAsync(
                a => a.Id == id && a.OwnerId == ownerId && (access.Revealed || database.Records.Any(
                    r => r.Id == a.EntityId && r.Sensitivity != Sensitivity.Restricted)),
                cancellationToken)
        ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

    private static RequestRefusedException Unavailable() => new("file.unavailable", FailureKind.Conflict);
}
