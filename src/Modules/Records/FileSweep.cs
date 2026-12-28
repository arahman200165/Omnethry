using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>
/// Removes what no record refers to: uploads that were given up, and files left by an interrupted
/// change. Only after a grace period, and never a file that a record still has, removed or not.
/// </summary>
internal sealed class FileSweep(
    RecordsDbContext database, FileStores stores, IUnitOfWork unitOfWork, IEnumerable<IBlobHold> holds, IClock clock)
    : IRetentionTask
{
    public static readonly Duration UploadKept = Duration.FromDays(7);

    public static readonly Duration Grace = Duration.FromHours(24);

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var store = await stores.OpenAsync(cancellationToken);
        var now = clock.GetCurrentInstant();
        var abandoned = now - UploadKept;
        var old = (now - Grace).ToDateTimeUtc();

        var expired = await database.Uploads.Where(u => u.TouchedAt < abandoned).Select(u => u.Id)
            .ToListAsync(cancellationToken);
        await database.Uploads.Where(u => u.TouchedAt < abandoned).ExecuteDeleteAsync(cancellationToken);
        foreach (var upload in expired)
        {
            store.RemoveUpload(upload);
        }

        var under = (await database.Uploads.Select(u => u.Id).ToListAsync(cancellationToken)).ToHashSet();
        foreach (var (upload, written) in store.StagedUploads().ToList())
        {
            if (!under.Contains(upload) && written < old)
            {
                store.RemoveUpload(upload);
            }
        }

        store.RemoveUnfinishedPreviews(old);

        foreach (var hold in holds)
        {
            if (await hold.HeldAsync(cancellationToken))
            {
                return;
            }
        }

        await unitOfWork.ExecuteAsync(async cancel =>
        {
            // Nothing is published while files are being chosen and removed.
            await database.Database.ExecuteSqlRawAsync(
                "SELECT pg_advisory_xact_lock(hashtextextended('files-publish', 0))", cancel);
            var used = (await database.Attachments.Where(a => a.State == AttachmentState.Ready)
                .Select(a => a.Digest).Distinct().ToListAsync(cancel)).ToHashSet(StringComparer.Ordinal);
            var kept = new HashSet<string>(used, StringComparer.Ordinal);
            foreach (var (digest, written) in store.StoredBlobs().ToList())
            {
                if (!used.Contains(digest))
                {
                    if (written < old)
                    {
                        store.DeleteBlob(digest);
                    }
                    else
                    {
                        kept.Add(digest);
                    }
                }
            }

            var rows = await database.Blobs.ToListAsync(cancel);
            database.Blobs.RemoveRange(rows.Where(b => !kept.Contains(b.Digest)));
            await database.SaveChangesAsync(cancel);

            foreach (var (digest, written) in store.StoredPreviews().ToList())
            {
                if (!kept.Contains(digest) && written < old)
                {
                    store.DeletePreview(digest);
                }
            }

            var apart = (await database.Attachments.Where(a => a.State == AttachmentState.Quarantined)
                .Select(a => a.Id).ToListAsync(cancel)).ToHashSet();
            foreach (var (attachment, written) in store.QuarantinedFiles().ToList())
            {
                if (!apart.Contains(attachment) && written < old)
                {
                    store.DeleteQuarantined(attachment);
                }
            }

            return true;
        }, cancellationToken);
    }
}
