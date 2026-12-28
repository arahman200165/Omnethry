using Markdig;
using Markdig.Syntax;
using Markdig.Syntax.Inlines;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>The records a note's text links to, written as <c>[label](omn:ID)</c>.</summary>
internal static class NoteLinks
{
    public const string Scheme = "omn:";

    public static HashSet<Guid> In(string markdown)
    {
        var document = Markdown.Parse(markdown);
        var targets = new HashSet<Guid>();
        foreach (var inline in document.Descendants())
        {
            var url = inline switch
            {
                LinkInline { IsImage: false } link => link.Url,
                AutolinkInline { IsEmail: false } link => link.Url,
                _ => null,
            };
            if (url?.StartsWith(Scheme, StringComparison.Ordinal) == true
                && Guid.TryParseExact(url.AsSpan(Scheme.Length), "D", out var id))
            {
                targets.Add(id);
            }
        }

        return targets;
    }
}

/// <summary>Every change to a note's title or text passes through here.</summary>
internal sealed class Notes(
    RecordsDbContext database,
    RecordRegistry records,
    IChangeNotices notices,
    LinkMasking masking,
    IClock clock)
{
    /// <summary>How long one run of changes by one editor makes a single history entry.</summary>
    public static readonly Duration Session = Duration.FromMinutes(10);

    public static void Validate(string body)
    {
        if (body.Length > StoredNote.BodyLength)
        {
            throw RequestRefusedException.Field("body", "body.too_long");
        }

        // PostgreSQL text cannot hold it.
        if (body.Contains('\0', StringComparison.Ordinal))
        {
            throw RequestRefusedException.Field("body", "body.invalid");
        }
    }

    public Task<StoredNote?> FindAsync(Guid id, CancellationToken cancellationToken) =>
        database.Notes.SingleOrDefaultAsync(n => n.EntityId == id, cancellationToken);

    /// <summary>Holds a note that can be edited until the transaction ends.</summary>
    public async Task<(StoredRecord Record, StoredNote Note)> LockAsync(
        Guid id, CommandContext context, CancellationToken cancellationToken)
    {
        var record = await records.LockAsync(id, context, cancellationToken);
        if (!records.HasText(record.Kind))
        {
            throw new RequestRefusedException("record.not_note", FailureKind.Conflict);
        }

        RecordRegistry.RequireNotTrashed(record);
        var note = await FindAsync(id, cancellationToken)
            ?? throw new InvalidOperationException("A note has no text row.");
        return (record, note);
    }

    /// <summary>Gives a record its text. Links in it are kept as they may be said.</summary>
    public async Task<StoredNote> AddAsync(
        Guid id, string body, Guid? editorId, CommandContext context, CancellationToken cancellationToken)
    {
        body = await masking.ApplyAsync(context.ActorId, id, id, LinkText.Body, body, cancellationToken);
        var now = clock.GetCurrentInstant();
        var note = new StoredNote
        {
            EntityId = id,
            OwnerId = context.ActorId,
            Body = body,
            Version = 1,
            EditedAt = now,
            DeviceId = context.DeviceId,
            EditorId = editorId,
            SessionStartedAt = now,
        };
        database.Notes.Add(note);
        return note;
    }

    /// <summary>
    /// Replaces the title and text. Asking for what the note already says succeeds from any version,
    /// so that two editors making the same change do not collide.
    /// </summary>
    public async Task ApplyAsync(
        StoredRecord record, StoredNote note, string title, string body, long baseVersion, Guid editorId,
        CommandContext context, CancellationToken cancellationToken, Guid? restored = null)
    {
        title = RecordRegistry.Title(title);
        Validate(body);
        var sent = body;
        body = await masking.ApplyAsync(
            record.OwnerId, record.Id, record.Id, LinkText.Body, body, cancellationToken);
        title = LinkMasking.Retitled(title, sent, body);
        var retitled = title != record.Title;
        var rewritten = !string.Equals(body, note.Body, StringComparison.Ordinal);
        if (!retitled && !rewritten)
        {
            return;
        }

        if (baseVersion != note.Version)
        {
            throw RequestRefusedException.RevisionConflict(record.Id, note.Version);
        }

        // What another editor wrote, or an earlier stretch of this one, is kept before it changes.
        var now = clock.GetCurrentInstant();
        if (note.EditorId != editorId || now - note.SessionStartedAt >= Session)
        {
            Keep(note, record.Title);
            note.SessionStartedAt = now;
        }

        note.Body = body;
        note.Version++;
        note.EditedAt = now;
        note.DeviceId = context.DeviceId;
        note.EditorId = editorId;
        record.Title = title;

        List<string> changed = retitled ? ["title"] : [];
        if (rewritten)
        {
            changed.Add("body");
            await SyncLinksAsync(record.Id, body, context, cancellationToken);
        }

        await records.AcceptAsync(
            record, RecordEvents.Updated, changed, cancellationToken,
            references: restored is { } version ? [version] : null);
    }

    /// <summary>Adds the note as it now stands to its history, unless that version is there already.</summary>
    public void Keep(StoredNote note, string title)
    {
        if (note.KeptVersion == note.Version)
        {
            return;
        }

        database.NoteRevisions.Add(new StoredNoteRevision
        {
            Id = Guid.CreateVersion7(),
            EntityId = note.EntityId,
            OwnerId = note.OwnerId,
            Version = note.Version,
            Title = title,
            Body = note.Body,
            AuthoredAt = note.EditedAt,
            DeviceId = note.DeviceId,
        });
        note.KeptVersion = note.Version;
    }

    /// <summary>Keeps the note as it now stands under a name, so that cleanup never removes it.</summary>
    public async Task<bool> PinAsync(
        StoredNote note, string title, string? name, CancellationToken cancellationToken)
    {
        var kept = note.KeptVersion == note.Version
            ? await database.NoteRevisions.SingleAsync(
                r => r.EntityId == note.EntityId && r.Version == note.Version, cancellationToken)
            : null;
        if (kept is null)
        {
            Keep(note, title);
            kept = database.NoteRevisions.Local.Single(
                r => r.EntityId == note.EntityId && r.Version == note.Version);
        }

        if (kept.Pinned && (name is null || kept.Name == name))
        {
            return false;
        }

        kept.Pinned = true;
        kept.Name = name ?? kept.Name;
        return true;
    }

    /// <summary>Makes the links found in the text match what is stored.</summary>
    public async Task SyncLinksAsync(
        Guid id, string body, CommandContext context, CancellationToken cancellationToken)
    {
        var wanted = NoteLinks.In(body);
        wanted.Remove(id);
        var existing = await database.Relations
            .Where(r => r.FromId == id && r.Origin == RelationOrigin.Text)
            .ToListAsync(cancellationToken);
        var gone = existing.Where(r => !wanted.Contains(r.ToId)).ToList();
        var added = wanted.Except(existing.Select(r => r.ToId)).ToList();
        database.Relations.RemoveRange(gone);
        database.Relations.AddRange(added.Select(target => new StoredRelation
        {
            OwnerId = context.ActorId,
            FromId = id,
            Predicate = Predicates.References,
            ToId = target,
            Origin = RelationOrigin.Text,
            CreatedAt = clock.GetCurrentInstant(),
        }));

        // Their backlinks changed, though they did not.
        foreach (var target in added.Concat(gone.Select(r => r.ToId)))
        {
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Record, target), cancellationToken);
        }
    }
}
