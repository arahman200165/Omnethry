using Markdig;
using Microsoft.EntityFrameworkCore;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>What the search index reads about records, tags and lenses.</summary>
internal sealed class RecordSearchSource(RecordsDbContext database, KnowledgeQueries knowledge, TextKinds texts)
    : ISearchSource
{
    public async Task<IReadOnlyList<SearchableRecord>> ReadAsync(
        IReadOnlyCollection<Guid> ids, IReadOnlyDictionary<Guid, long> versionsAfter,
        CancellationToken cancellationToken)
    {
        var wanted = ids.ToArray();
        var records = await database.Records.AsNoTracking().Where(r => wanted.Contains(r.Id))
            .ToListAsync(cancellationToken);
        var captures = await database.Captures.AsNoTracking().Where(c => wanted.Contains(c.EntityId))
            .ToDictionaryAsync(c => c.EntityId, cancellationToken);
        var entries = await database.InboxEntries.AsNoTracking().Where(e => wanted.Contains(e.EntityId))
            .ToDictionaryAsync(e => e.EntityId, cancellationToken);
        var tags = (await database.TagMemberships.AsNoTracking().Where(m => wanted.Contains(m.EntityId))
                .ToListAsync(cancellationToken))
            .ToLookup(m => m.EntityId, m => m.TagId);

        var files = (await database.Attachments.AsNoTracking()
                .Where(a => wanted.Contains(a.EntityId) && a.RemovedAt == null)
                .OrderBy(a => a.AddedAt).ThenBy(a => a.Position)
                .Select(a => new { a.EntityId, a.Name, a.ContentType, a.State })
                .ToListAsync(cancellationToken))
            .ToLookup(a => a.EntityId);

        // Text kept while a record is a capture again is unseen, so neither it nor its history is found.
        var notes = records.Where(r => texts.Contains(r.Kind)).Select(r => r.Id).ToArray();
        var bodies = await database.Notes.AsNoTracking().Where(n => notes.Contains(n.EntityId))
            .ToDictionaryAsync(n => n.EntityId, n => n.Body, cancellationToken);
        var versions = await VersionsAsync(notes, versionsAfter, cancellationToken);

        return
        [
            .. records.Select(record =>
            {
                var capture = captures.GetValueOrDefault(record.Id);
                var entry = entries.GetValueOrDefault(record.Id);
                var isNote = texts.Contains(record.Kind);
                var text = isNote ? Plain(bodies.GetValueOrDefault(record.Id, string.Empty)) : capture?.Text;

                List<string> details = [];
                if (capture is not null)
                {
                    // The text may have been rewritten since; what was first captured still finds it.
                    if (isNote && capture.Text != bodies.GetValueOrDefault(record.Id))
                    {
                        details.Add(capture.Text);
                    }

                    if (capture.SourceTitle is { } sourceTitle)
                    {
                        details.Add(sourceTitle);
                    }

                    if (capture.SourceApp is { } sourceApp)
                    {
                        details.Add(sourceApp);
                    }
                }

                details.AddRange(files[record.Id].Select(f => f.Name));

                return new SearchableRecord(
                    record.Id, record.OwnerId, record.Kind, record.Title, record.Sensitivity, record.CreatedAt,
                    record.UpdatedAt, text ?? string.Empty)
                {
                    Archived = record.ArchivedAt is not null,
                    Trashed = record.TrashedAt is not null,
                    Revision = record.Revision,
                    InboxOpen = entry?.Open,
                    InboxAt = entry?.SurfacedAt,
                    Source = capture is null ? null : capture.Source.ToString().ToLowerInvariant(),
                    Details = details,
                    FileKinds =
                    [
                        .. files[record.Id].Where(f => f.State != AttachmentState.Quarantined)
                            .Select(f => f.ContentType == FileInspector.Pdf ? "pdf" : "image").Distinct().Order(),
                    ],
                    TagIds = [.. tags[record.Id]],
                    KeepsVersions = isNote,
                    Versions = versions[record.Id].ToList(),
                };
            }),
        ];
    }

    private async Task<ILookup<Guid, SearchableVersion>> VersionsAsync(
        Guid[] notes, IReadOnlyDictionary<Guid, long> after, CancellationToken cancellationToken)
    {
        // Only the headers first: the text of what is already indexed is not read again.
        var headers = await database.NoteRevisions.AsNoTracking().Where(r => notes.Contains(r.EntityId))
            .Select(r => new { r.Id, r.EntityId, r.Version })
            .ToListAsync(cancellationToken);
        var newer = headers.Where(r => r.Version > after.GetValueOrDefault(r.EntityId)).Select(r => r.Id).ToArray();
        var found = newer.Length == 0
            ? []
            : await database.NoteRevisions.AsNoTracking().Where(r => newer.Contains(r.Id))
                .ToListAsync(cancellationToken);
        return found.ToLookup(r => r.EntityId, r => new SearchableVersion(r.Version, r.Title, Plain(r.Body)));
    }

    public async Task<IReadOnlyList<Guid>> IdsAfterAsync(
        Guid after, int count, CancellationToken cancellationToken) =>
        await database.Records.AsNoTracking().Where(r => r.Id.CompareTo(after) > 0).OrderBy(r => r.Id)
            .Take(count).Select(r => r.Id).ToListAsync(cancellationToken);

    public Task<long> CountAsync(CancellationToken cancellationToken) =>
        database.Records.LongCountAsync(cancellationToken);

    public async Task<IReadOnlyList<SearchTag>> TagsAsync(CancellationToken cancellationToken) =>
        await database.Tags.AsNoTracking().Select(t => new SearchTag(t.Id, t.OwnerId, t.Path))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Guid>> LensTagsAsync(
        string lens, Guid ownerId, CancellationToken cancellationToken) =>
        await knowledge.LensTagsAsync(Enum.Parse<Lens>(lens, ignoreCase: true), ownerId, cancellationToken);

    /// <summary>Markdown without its syntax and link addresses.</summary>
    private static string Plain(string markdown) => markdown.Length == 0 ? markdown : Markdown.ToPlainText(markdown);
}
