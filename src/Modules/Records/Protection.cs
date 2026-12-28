using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>
/// A record is as protected as the most protected of itself, what it is inside of and what it was
/// derived from, however far back. When that changes for one record it can change for others, and
/// for what may be written in links to them.
/// </summary>
internal sealed class Protection(
    RecordsDbContext database,
    RecordRegistry records,
    IEnumerable<IRecordContainment> containment,
    LinkMasking masking,
    ISearchIndex search) : IRecordProtection
{
    public async Task RefreshAsync(Guid recordId, Guid ownerId, CancellationToken cancellationToken)
    {
        await database.SaveChangesAsync(cancellationToken);
        var affected = await ReachAsync([recordId], DependentsAsync, cancellationToken);
        var ids = affected.ToArray();

        // In one order, so that two changes cannot hold each other's records.
        var rows = await database.Records
            .FromSql($"SELECT * FROM records.entity WHERE id = ANY({ids}) AND owner_id = {ownerId} ORDER BY id FOR UPDATE")
            .ToListAsync(cancellationToken);
        var flipped = new List<Guid>();
        foreach (var record in rows.OrderBy(r => r.Id))
        {
            var inherited = await ReachAsync([record.Id], SourcesAsync, cancellationToken);
            var chosen = await database.Records.AsNoTracking()
                .Where(r => r.OwnerId == ownerId && inherited.Contains(r.Id))
                .Select(r => r.OwnSensitivity)
                .ToListAsync(cancellationToken);
            var effective = chosen.Append(record.OwnSensitivity).Max();
            if (effective == record.Sensitivity)
            {
                continue;
            }

            if ((effective == Sensitivity.Restricted) != (record.Sensitivity == Sensitivity.Restricted))
            {
                flipped.Add(record.Id);
            }

            record.Sensitivity = effective;
            if (record.Id == recordId)
            {
                await database.SaveChangesAsync(cancellationToken);
                search.Changed(record.Id);
            }
            else
            {
                await records.AcceptAsync(
                    record, RecordEvents.SensitivityChanged, ["sensitivity"], cancellationToken);
            }
        }

        if (flipped.Count > 0)
        {
            await RelabelAsync(flipped, ownerId, cancellationToken);
        }
    }

    /// <summary>
    /// Before records are deleted: what took its protection from them keeps it as its own, so that
    /// deleting one thing never uncovers another.
    /// </summary>
    public async Task HandDownAsync(
        IReadOnlyList<StoredRecord> going, Guid ownerId, CancellationToken cancellationToken)
    {
        var leaving = going.Select(r => r.Id).ToHashSet();
        foreach (var source in going.Where(r => r.Sensitivity > Sensitivity.Ordinary))
        {
            var dependents = (await DependentsAsync([source.Id], cancellationToken))
                .Where(id => !leaving.Contains(id)).Distinct().ToArray();
            var lower = await database.Records
                .Where(r => r.OwnerId == ownerId && dependents.Contains(r.Id)).Select(r => r.Id)
                .ToListAsync(cancellationToken);
            foreach (var id in lower.Order())
            {
                var record = await records.LockAnyAsync(id, ownerId, cancellationToken);
                if (record.OwnSensitivity < source.Sensitivity)
                {
                    record.OwnSensitivity = source.Sensitivity;
                    await records.AcceptAsync(
                        record, RecordEvents.SensitivityChanged, ["sensitivity"], cancellationToken);
                }
            }
        }
    }

    private static async Task<HashSet<Guid>> ReachAsync(
        IReadOnlyList<Guid> start,
        Func<IReadOnlyList<Guid>, CancellationToken, Task<IReadOnlyList<Guid>>> next,
        CancellationToken cancellationToken)
    {
        var reached = start.ToHashSet();
        var frontier = start;
        while (frontier.Count > 0)
        {
            var found = await next(frontier, cancellationToken);
            frontier = [.. found.Where(reached.Add)];
        }

        return reached;
    }

    /// <summary>What takes after these: what is inside them and what was derived from them.</summary>
    private async Task<IReadOnlyList<Guid>> DependentsAsync(
        IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
    {
        var found = await database.Relations.AsNoTracking()
            .Where(r => r.Predicate == Predicates.Derived && ids.Contains(r.ToId))
            .Select(r => r.FromId)
            .ToListAsync(cancellationToken);
        foreach (var containers in containment)
        {
            found.AddRange(await containers.MembersAsync(ids, cancellationToken));
        }

        return found;
    }

    /// <summary>What these take after.</summary>
    private async Task<IReadOnlyList<Guid>> SourcesAsync(IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
    {
        var found = await database.Relations.AsNoTracking()
            .Where(r => r.Predicate == Predicates.Derived && ids.Contains(r.FromId))
            .Select(r => r.ToId)
            .ToListAsync(cancellationToken);
        foreach (var containers in containment)
        {
            found.AddRange((await containers.ContainersAsync(ids, cancellationToken)).Values);
        }

        return found;
    }

    /// <summary>Rewrites every piece of text that links to one of these records.</summary>
    public async Task RelabelAsync(
        IReadOnlyCollection<Guid> targets, Guid ownerId, CancellationToken cancellationToken)
    {
        await database.SaveChangesAsync(cancellationToken);
        var holders = new HashSet<Guid>();
        foreach (var target in targets)
        {
            var link = $"{NoteLinks.Scheme}{target:D}";
            holders.UnionWith(await database.Notes
                .Where(n => n.OwnerId == ownerId && n.Body.Contains(link))
                .Select(n => n.EntityId).ToListAsync(cancellationToken));
            holders.UnionWith(await database.NoteRevisions
                .Where(r => r.OwnerId == ownerId && (r.Body.Contains(link) || r.Title.Contains(link)))
                .Select(r => r.EntityId).ToListAsync(cancellationToken));
            holders.UnionWith(await database.Captures
                .Where(c => c.Text.Contains(link))
                .Select(c => c.EntityId).ToListAsync(cancellationToken));
            holders.UnionWith(await database.Records
                .Where(r => r.OwnerId == ownerId && r.Title.Contains(link))
                .Select(r => r.Id).ToListAsync(cancellationToken));
        }

        foreach (var holder in holders.Order())
        {
            await RelabelHolderAsync(holder, ownerId, cancellationToken);
        }
    }

    /// <summary>A label that stands for a name can be longer than the name was.</summary>
    private static string Fitted(string title) =>
        title.Length <= StoredRecord.TitleLength ? title : title[..StoredRecord.TitleLength].TrimEnd();

    private async Task RelabelHolderAsync(Guid holderId, Guid ownerId, CancellationToken cancellationToken)
    {
        var record = await records.LockAnyAsync(holderId, ownerId, cancellationToken);
        Task<string> Masked(Guid sourceId, LinkText part, string text) =>
            masking.ApplyAsync(ownerId, holderId, sourceId, part, text, cancellationToken);

        var changed = false;
        var capture = await database.Captures.SingleOrDefaultAsync(c => c.EntityId == holderId, cancellationToken);
        if (capture is not null)
        {
            var text = await Masked(holderId, LinkText.Capture, capture.Text);
            if (text != capture.Text)
            {
                capture.Text = text;
                changed = true;
            }
        }

        var note = await database.Notes.SingleOrDefaultAsync(n => n.EntityId == holderId, cancellationToken);
        var taken = record.Title;
        if (note is not null)
        {
            var body = await Masked(holderId, LinkText.Body, note.Body);
            if (body != note.Body)
            {
                taken = LinkMasking.Retitled(record.Title, note.Body, body);
                // So that an editor holding the old text cannot save over this.
                note.Body = body;
                note.Version++;
                changed = true;
            }
        }

        // A capture is named after its text, which may just have changed.
        var title = record.Kind == RecordsModule.CaptureKind && capture is not null
            ? CreateCapture.Title(capture.SourceTitle, capture.Text)
            : await Masked(holderId, LinkText.Title, taken);
        title = Fitted(title);
        if (title != record.Title)
        {
            record.Title = title;
            changed = true;
        }

        foreach (var revision in await database.NoteRevisions.Where(r => r.EntityId == holderId)
            .ToListAsync(cancellationToken))
        {
            var body = await Masked(revision.Id, LinkText.Body, revision.Body);
            var named = Fitted(await Masked(
                revision.Id, LinkText.Title, LinkMasking.Retitled(revision.Title, revision.Body, body)));
            if (body != revision.Body || named != revision.Title)
            {
                revision.Body = body;
                revision.Title = named;
                changed = true;
            }
        }

        await database.SaveChangesAsync(cancellationToken);
        if (changed)
        {
            await search.ForgetAsync(holderId, cancellationToken);
            await records.AcceptAsync(record, RecordEvents.Updated, ["links"], cancellationToken);
        }
    }
}
