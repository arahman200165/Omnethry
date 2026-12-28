using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>
/// Removes earlier versions of notes once they are no longer kept: ninety days after they were
/// replaced. A pinned version and the text as it stands are never removed.
/// </summary>
/// <remarks>
/// The days are counted from when a version was replaced and not from when it was written, so that the
/// first change to an old note can still be undone. When it was replaced is not recorded; the writing
/// of the version after it is no earlier, so nothing is removed too soon.
/// </remarks>
internal sealed class RevisionCleanup(
    RecordsDbContext database, IUnitOfWork unitOfWork, ISearchIndex search, IClock clock) : IRetentionTask
{
    public static readonly Duration Kept = Duration.FromDays(90);

    /// <summary>How many notes one transaction tidies.</summary>
    private const int Batch = 100;

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var before = clock.GetCurrentInstant() - Kept;
        // Only a note with a version at least this old can have one to remove.
        var notes = await database.NoteRevisions.Where(r => !r.Pinned && r.AuthoredAt < before)
            .Select(r => r.EntityId).Distinct().ToListAsync(cancellationToken);

        foreach (var batch in notes.Chunk(Batch))
        {
            await unitOfWork.ExecuteAsync(
                async cancel =>
                {
                    await RemoveAsync(batch, before, cancel);
                    return true;
                },
                cancellationToken);
        }
    }

    private async Task RemoveAsync(Guid[] notes, Instant before, CancellationToken cancellationToken)
    {
        var current = await database.Notes.AsNoTracking().Where(n => notes.Contains(n.EntityId))
            .ToDictionaryAsync(n => n.EntityId, n => new { n.Version, n.EditedAt }, cancellationToken);
        var versions = await database.NoteRevisions.AsNoTracking().Where(r => notes.Contains(r.EntityId))
            .Select(r => new { r.Id, r.EntityId, r.Version, r.AuthoredAt, r.Pinned })
            .ToListAsync(cancellationToken);

        List<Guid> gone = [];
        HashSet<Guid> tidied = [];
        foreach (var history in versions.GroupBy(r => r.EntityId))
        {
            if (!current.TryGetValue(history.Key, out var note))
            {
                continue;
            }

            var replaced = note.EditedAt;
            foreach (var version in history.OrderByDescending(r => r.Version))
            {
                if (version.Version != note.Version)
                {
                    if (!version.Pinned && replaced < before)
                    {
                        gone.Add(version.Id);
                        tidied.Add(history.Key);
                    }

                    replaced = version.AuthoredAt;
                }
            }
        }

        if (gone.Count == 0)
        {
            return;
        }

        // Pinned since it was read, it stays.
        await database.NoteRevisions.Where(r => gone.Contains(r.Id) && !r.Pinned)
            .ExecuteDeleteAsync(cancellationToken);
        await database.LinkLabels
            .Where(l => gone.Contains(l.SourceId) && !database.NoteRevisions.Any(r => r.Id == l.SourceId))
            .ExecuteDeleteAsync(cancellationToken);

        // The words only they held stop being found.
        foreach (var note in tidied)
        {
            await search.ForgetAsync(note, cancellationToken);
        }
    }
}
