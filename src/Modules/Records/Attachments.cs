using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>A file a client says it is going to send.</summary>
public sealed record FileDeclaration(Guid Id, string Name, string ContentType, long Bytes, string Digest);

/// <summary>Declared files on records. Their bytes arrive separately, as uploads.</summary>
internal sealed class Attachments(RecordsDbContext database, IClock clock)
{
    /// <summary>Refuses what could never be accepted, before anything is stored.</summary>
    public static void Validate(IReadOnlyList<FileDeclaration> files)
    {
        if (files.Count > StoredAttachment.MostPerRecord)
        {
            throw Refused("file.count");
        }

        if (files.Select(f => f?.Id).Distinct().Count() != files.Count)
        {
            throw Refused("file.id_invalid");
        }

        foreach (var file in files)
        {
            if (file is null || file.Id.Version is not (4 or 7) || (file.Id.Variant & 0xC) != 0x8)
            {
                throw Refused("file.id_invalid");
            }

            if (!FileInspector.Types.Contains(file.ContentType, StringComparer.Ordinal))
            {
                throw Refused("file.type_unsupported");
            }

            if (file.Bytes <= 0)
            {
                throw Refused("file.empty");
            }

            if (file.Bytes > StoredAttachment.MostBytes)
            {
                throw Refused("file.too_large");
            }

            if (!IsName(file.Name))
            {
                throw Refused("file.name_invalid");
            }

            if (!FileStore.IsDigest(file.Digest))
            {
                throw Refused("file.digest_invalid");
            }
        }
    }

    /// <summary>A file name, not a path.</summary>
    private static bool IsName(string? name) =>
        !string.IsNullOrWhiteSpace(name) && name.Length <= StoredAttachment.NameLength && name is not ("." or "..")
        && !name.Any(c => char.IsControl(c) || c is '/' or '\\');

    public async Task AddAsync(
        Guid recordId, Guid ownerId, IReadOnlyList<FileDeclaration> files, bool withCapture,
        CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        database.Attachments.AddRange(files.Select((file, position) => new StoredAttachment
        {
            Id = file.Id,
            EntityId = recordId,
            OwnerId = ownerId,
            Name = file.Name,
            ContentType = file.ContentType,
            Bytes = file.Bytes,
            Digest = file.Digest,
            State = AttachmentState.Pending,
            WithCapture = withCapture,
            AddedAt = now,
            Position = position,
        }));
        try
        {
            await database.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception)
            when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            throw new RequestRefusedException("file.id_in_use", FailureKind.Conflict);
        }
    }

    /// <summary>Whether these are exactly the files, as the record has them.</summary>
    public static bool Same(IEnumerable<StoredAttachment> stored, IReadOnlyList<FileDeclaration> files) =>
        stored.Select(a => new FileDeclaration(a.Id, a.Name, a.ContentType, a.Bytes, a.Digest)).ToHashSet()
            .SetEquals(files);

    private static RequestRefusedException Refused(string code) => RequestRefusedException.Field("files", code);
}
