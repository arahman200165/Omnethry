using System.Security.Cryptography;
using Omnethry.Kernel;

namespace Omnethry.Infrastructure.Files;

public enum PartWrite
{
    Stored,

    /// <summary>The same bytes were accepted before.</summary>
    AlreadyThere,

    /// <summary>Other bytes were accepted for this part, and they stand.</summary>
    Conflict,

    WrongSize,

    /// <summary>What arrived is not what the sender said it sent.</summary>
    WrongDigest,
}

/// <param name="Path">The joined file, still in staging.</param>
public sealed record Assembled(string Path, long Bytes, string Digest);

/// <summary>
/// Files on private disk. An original is stored under the digest of its bytes and never changes.
/// Every name on disk is made here from an identifier or a digest, never from what a client said.
/// Everything becomes visible by a rename within one volume, after its bytes are on disk.
/// </summary>
public sealed class FileStore(string root, IFaultPoints faults)
{
    private const int Buffer = 128 * 1024;

    private string Staging => Path.Combine(root, "staging");

    private string Blobs => Path.Combine(root, "blobs");

    private string Previews => Path.Combine(root, "previews");

    private string Quarantined => Path.Combine(root, "quarantine");

    /// <summary>A SHA-256 digest written as 64 lowercase hexadecimal digits.</summary>
    public static bool IsDigest(string? value) =>
        value is { Length: 64 } && value.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f'));

    private string UploadFolder(Guid upload) => Path.Combine(Staging, upload.ToString("N"));

    private string PartPath(Guid upload, int number) =>
        Path.Combine(UploadFolder(upload), string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{number}.part"));

    private string BlobPath(string digest) => IsDigest(digest)
        ? Path.Combine(Blobs, digest[..2], digest)
        : throw new ArgumentException("Not a digest.", nameof(digest));

    private string PreviewPath(string digest) => IsDigest(digest)
        ? Path.Combine(Previews, digest[..2], digest)
        : throw new ArgumentException("Not a digest.", nameof(digest));

    private string QuarantinePath(Guid attachment) => Path.Combine(Quarantined, attachment.ToString("N"));

    public async Task<PartWrite> WritePartAsync(
        Guid upload, int number, Stream content, long expectedBytes, string expectedDigest,
        CancellationToken cancellationToken)
    {
        var folder = Make(UploadFolder(upload));
        var temporary = Path.Combine(folder, $"{Guid.NewGuid():N}.tmp");
        try
        {
            string digest;
            long length = 0;
            await using (var file = Create(temporary))
            {
                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                var buffer = new byte[Buffer];
                int read;
                while ((read = await content.ReadAsync(buffer, cancellationToken)) > 0)
                {
                    length += read;
                    if (length > expectedBytes)
                    {
                        return PartWrite.WrongSize;
                    }

                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                }

                digest = Convert.ToHexStringLower(hash.GetHashAndReset());
                file.Flush(flushToDisk: true);
            }

            if (length != expectedBytes)
            {
                return PartWrite.WrongSize;
            }

            if (digest != expectedDigest)
            {
                return PartWrite.WrongDigest;
            }

            await faults.ReachAsync(FaultPoints.FilePartBeforeRename, cancellationToken);
            var target = PartPath(upload, number);
            if (!File.Exists(target))
            {
                File.Move(temporary, target);
                return PartWrite.Stored;
            }

            return await DigestAsync(target, cancellationToken) == digest ? PartWrite.AlreadyThere : PartWrite.Conflict;
        }
        finally
        {
            Remove(temporary);
        }
    }

    /// <summary>The numbers of the parts that have been accepted.</summary>
    public IReadOnlyList<int> Parts(Guid upload) => !Directory.Exists(UploadFolder(upload))
        ? []
        : [.. Directory.EnumerateFiles(UploadFolder(upload), "*.part")
            .Select(path => int.Parse(
                Path.GetFileNameWithoutExtension(path), System.Globalization.CultureInfo.InvariantCulture))
            .Order()];

    /// <summary>Joins parts one to the last, which must all be there.</summary>
    public async Task<Assembled> AssembleAsync(Guid upload, int parts, CancellationToken cancellationToken)
    {
        var target = Path.Combine(Make(UploadFolder(upload)), "assembled");
        long length = 0;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        await using (var file = Create(target))
        {
            var buffer = new byte[Buffer];
            for (var number = 1; number <= parts; number++)
            {
                await using var part = Read(PartPath(upload, number));
                int read;
                while ((read = await part.ReadAsync(buffer, cancellationToken)) > 0)
                {
                    length += read;
                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                }
            }

            file.Flush(flushToDisk: true);
        }

        await faults.ReachAsync(FaultPoints.FileAssembled, cancellationToken);
        return new Assembled(target, length, Convert.ToHexStringLower(hash.GetHashAndReset()));
    }

    /// <summary>Puts a checked file where originals live.</summary>
    public async Task PublishAsync(Assembled file, CancellationToken cancellationToken)
    {
        var target = BlobPath(file.Digest);
        Make(Path.GetDirectoryName(target)!);
        await faults.ReachAsync(FaultPoints.FileBeforePublish, cancellationToken);
        if (HasBlob(file.Digest, file.Bytes) && await DigestAsync(target, cancellationToken) == file.Digest)
        {
            // Already stored. A fresh time keeps the sweep away until this use of it is recorded.
            File.SetLastWriteTimeUtc(target, DateTime.UtcNow);
            Remove(file.Path);
        }
        else
        {
            File.Move(file.Path, target, overwrite: true);
        }

        await faults.ReachAsync(FaultPoints.FilePublished, cancellationToken);
    }

    /// <summary>Whether an original is there and as long as it should be.</summary>
    public bool HasBlob(string digest, long bytes)
    {
        var file = new FileInfo(BlobPath(digest));
        return file.Exists && file.Length == bytes;
    }

    public FileStream OpenBlob(string digest) => Read(BlobPath(digest));

    /// <summary>Where an original is, for something that reads it by path.</summary>
    public string BlobFile(string digest) => BlobPath(digest);

    public void Quarantine(Assembled file, Guid attachment)
    {
        Make(Quarantined);
        File.Move(file.Path, QuarantinePath(attachment), overwrite: true);
    }

    public bool HasQuarantined(Guid attachment) => File.Exists(QuarantinePath(attachment));

    public FileStream OpenQuarantined(Guid attachment) => Read(QuarantinePath(attachment));

    public void DeleteQuarantined(Guid attachment) => Remove(QuarantinePath(attachment));

    /// <summary>A preview can always be made again, so it is not flushed with the same care.</summary>
    public async Task SavePreviewAsync(string digest, byte[] preview, CancellationToken cancellationToken)
    {
        var target = PreviewPath(digest);
        var folder = Make(Path.GetDirectoryName(target)!);
        var temporary = Path.Combine(folder, $"{Guid.NewGuid():N}.tmp");
        try
        {
            await File.WriteAllBytesAsync(temporary, preview, cancellationToken);
            await faults.ReachAsync(FaultPoints.FilePreview, cancellationToken);
            File.Move(temporary, target, overwrite: true);
        }
        finally
        {
            Remove(temporary);
        }
    }

    public FileStream? OpenPreview(string digest) => File.Exists(PreviewPath(digest)) ? Read(PreviewPath(digest)) : null;

    /// <summary>
    /// Tidying, which must not fail a request whose work is done. Windows will not delete a file that
    /// is open, as one still is while a request from a sender who has gone is being given up on: what
    /// stays is left for the sweep.
    /// </summary>
    public void RemoveUpload(Guid upload)
    {
        try
        {
            if (Directory.Exists(UploadFolder(upload)))
            {
                Directory.Delete(UploadFolder(upload), recursive: true);
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
        }
    }

    public void DeleteBlob(string digest)
    {
        Remove(BlobPath(digest));
        Remove(PreviewPath(digest));
    }

    /// <summary>Upload folders, with when each was last written to.</summary>
    public IEnumerable<(Guid Upload, DateTime WrittenUtc)> StagedUploads()
    {
        if (!Directory.Exists(Staging))
        {
            yield break;
        }

        foreach (var folder in Directory.EnumerateDirectories(Staging))
        {
            if (Guid.TryParseExact(Path.GetFileName(folder), "N", out var upload))
            {
                yield return (upload, Directory.GetLastWriteTimeUtc(folder));
            }
        }
    }

    public IEnumerable<(string Digest, DateTime WrittenUtc)> StoredBlobs() => Named(Blobs);

    public IEnumerable<(string Digest, DateTime WrittenUtc)> StoredPreviews() => Named(Previews);

    public void DeletePreview(string digest) => Remove(PreviewPath(digest));

    /// <summary>
    /// Removes previews that were being written when the host stopped. Each is a picture of a file,
    /// so none may outlive it.
    /// </summary>
    public void RemoveUnfinishedPreviews(DateTime writtenBefore)
    {
        if (!Directory.Exists(Previews))
        {
            return;
        }

        foreach (var file in Directory.EnumerateFiles(Previews, "*.tmp", SearchOption.AllDirectories).ToList())
        {
            if (File.GetLastWriteTimeUtc(file) < writtenBefore)
            {
                Remove(file);
            }
        }
    }

    public IEnumerable<(Guid Attachment, DateTime WrittenUtc)> QuarantinedFiles()
    {
        if (!Directory.Exists(Quarantined))
        {
            yield break;
        }

        foreach (var file in Directory.EnumerateFiles(Quarantined))
        {
            if (Guid.TryParseExact(Path.GetFileName(file), "N", out var attachment))
            {
                yield return (attachment, File.GetLastWriteTimeUtc(file));
            }
        }
    }

    private static IEnumerable<(string Digest, DateTime WrittenUtc)> Named(string folder)
    {
        if (!Directory.Exists(folder))
        {
            yield break;
        }

        foreach (var file in Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories))
        {
            var name = Path.GetFileName(file);
            if (IsDigest(name))
            {
                yield return (name, File.GetLastWriteTimeUtc(file));
            }
        }
    }

    /// <summary>Only this account may look inside, where the system can say so.</summary>
    private string Make(string folder)
    {
        if (OperatingSystem.IsWindows())
        {
            Directory.CreateDirectory(folder);
        }
        else
        {
            const UnixFileMode Own = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute;
            Directory.CreateDirectory(root, Own);
            Directory.CreateDirectory(folder, Own);
        }

        return folder;
    }

    private static FileStream Create(string path) =>
        new(path, FileMode.Create, FileAccess.Write, FileShare.None, Buffer, useAsync: true);

    // Shared for deletion, so that a download under way does not stop a rename or a removal.
    private static FileStream Read(string path) =>
        new(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, Buffer, useAsync: true);

    private static async Task<string> DigestAsync(string path, CancellationToken cancellationToken)
    {
        await using var file = Read(path);
        return Convert.ToHexStringLower(await SHA256.HashDataAsync(file, cancellationToken));
    }

    private static void Remove(string path)
    {
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }
}
