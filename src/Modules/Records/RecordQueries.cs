using System.Buffers.Text;
using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

public enum InboxState
{
    Open,
    Deferred,
    Filed,
}

/// <summary>Which of the Inbox's lists is wanted.</summary>
public enum InboxView
{
    Open,
    Deferred,
}

/// <summary>Which of the Library's lists is wanted.</summary>
public enum RecordView
{
    Active,
    Archived,
    Trash,
}

/// <param name="Until">The day it was deferred to, if it was.</param>
public sealed record InboxInfo(InboxState State, DateOnly? Until = null);

public sealed record CaptureInfo(
    string Text,
    CaptureSource Source,
    DateTimeOffset CapturedAt,
    DateTimeOffset ReceivedAt,
    string? SourceTitle = null,
    string? SourceApp = null);

/// <param name="Preview">The start of the captured text, or of the record's own.</param>
/// <param name="At">The time the list is sorted by.</param>
public sealed record RecordSummary(
    Guid Id,
    string Kind,
    string Title,
    long Revision,
    DateTimeOffset At,
    string? Preview = null,
    CaptureSource? Source = null,
    InboxInfo? Inbox = null,
    DateTimeOffset? ArchivedAt = null,
    DateTimeOffset? TrashedAt = null,
    IReadOnlyList<string>? Tags = null,
    int FileCount = 0,
    Guid? Thumbnail = null,
    Sensitivity Sensitivity = Sensitivity.Ordinary);

/// <param name="NextCursor">Asks for the items after these, or null when there are none.</param>
public sealed record RecordPage(IReadOnlyList<RecordSummary> Items, string? NextCursor = null);

public sealed record RecordDetail(
    Guid Id,
    string Kind,
    string Title,
    Sensitivity Sensitivity,
    long Revision,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<string> Tags,
    RecordLinks Links,
    DateTimeOffset? ArchivedAt = null,
    DateTimeOffset? TrashedAt = null,
    InboxInfo? Inbox = null,
    CaptureInfo? Capture = null,
    NoteInfo? Note = null,
    IReadOnlyList<AttachmentInfo>? Files = null,
    Sensitivity OwnSensitivity = Sensitivity.Ordinary);

/// <summary>Reads records for their owner. A record that is not theirs does not exist.</summary>
internal sealed class InboxSummary(RecordsDbContext database, IClock clock) : IInboxSummary
{
    public Task<int> OpenCountAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        return (
                from entry in database.InboxEntries
                join record in database.Records on entry.EntityId equals record.Id
                where entry.OwnerId == ownerId && entry.FiledAt == null && entry.SurfacedAt <= now
                    && record.ArchivedAt == null && record.TrashedAt == null
                    // It is shown on Today, which never includes protected records, opened or not.
                    && record.Sensitivity != Sensitivity.Restricted
                select entry)
            .CountAsync(cancellationToken);
    }
}

public sealed class RecordQueries
{
    public const int DefaultPageSize = 50;
    public const int LargestPageSize = 100;

    private const int PreviewLength = 300;

    private readonly RecordsDbContext database;
    private readonly IClock clock;
    private readonly KnowledgeQueries knowledge;
    private readonly FileQueries files;

    private readonly TextKinds texts;
    private readonly ProtectedAccess access;

    public RecordQueries(
        RecordsDbContext database, IClock clock, KnowledgeQueries knowledge, FileQueries files, TextKinds texts,
        ProtectedAccess access)
    {
        this.access = access;
        this.texts = texts;
        this.files = files;
        this.database = database;
        this.clock = clock;
        this.knowledge = knowledge;
    }

    public async Task<RecordDetail> GetAsync(Guid id, Guid ownerId, CancellationToken cancellationToken)
    {
        var found = await (
                from record in database.Records.AsNoTracking()
                where record.Id == id && record.OwnerId == ownerId
                from capture in database.Captures.Where(c => c.EntityId == record.Id).DefaultIfEmpty()
                from entry in database.InboxEntries.Where(e => e.EntityId == record.Id).DefaultIfEmpty()
                select new { record, capture, entry })
            .AsNoTracking()
            .SingleOrDefaultAsync(cancellationToken);
        if (found is null || !access.Shows(found.record.Sensitivity))
        {
            // A protected record that is not open answers as one that does not exist.
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }

        var (r, c, e) = (found.record, found.capture, found.entry);

        // Text stays while the record is a capture again, but is not shown then.
        var note = texts.Contains(r.Kind)
            ? await database.Notes.AsNoTracking().SingleOrDefaultAsync(n => n.EntityId == id, cancellationToken)
            : null;
        var tags = await knowledge.TagPathsAsync([id], cancellationToken);
        var links = await knowledge.LinksAsync(id, ownerId, cancellationToken);
        var attached = await files.ForRecordAsync(id, cancellationToken);
        return new RecordDetail(
            r.Id, r.Kind, r.Title, r.Sensitivity, r.Revision, r.CreatedAt.ToDateTimeOffset(),
            r.UpdatedAt.ToDateTimeOffset(), [.. tags[id]], links, r.ArchivedAt?.ToDateTimeOffset(),
            r.TrashedAt?.ToDateTimeOffset(),
            Info(e, clock.GetCurrentInstant()),
            c is null
                ? null
                : new CaptureInfo(
                    c.Text, c.Source, c.CapturedAt.ToDateTimeOffset(), c.ReceivedAt.ToDateTimeOffset(),
                    c.SourceTitle, c.SourceApp),
            note is null ? null : new NoteInfo(note.Body, note.Version, note.EditedAt.ToDateTimeOffset()),
            attached,
            r.OwnSensitivity);
    }

    /// <summary>
    /// The open Inbox, newest first, or what has been deferred, the soonest first. Archived and
    /// trashed records are in neither.
    /// </summary>
    public async Task<RecordPage> InboxAsync(
        InboxView view, Guid ownerId, string? cursor, int? limit, CancellationToken cancellationToken)
    {
        var size = Size(limit);
        var after = Cursor(cursor);
        var now = clock.GetCurrentInstant();
        var rows =
            from entry in database.InboxEntries
            join record in database.Records on entry.EntityId equals record.Id
            where entry.OwnerId == ownerId && entry.FiledAt == null
                && record.ArchivedAt == null && record.TrashedAt == null
                && (access.Revealed || record.Sensitivity != Sensitivity.Restricted)
            select new { record, entry };

        if (view == InboxView.Open)
        {
            rows = rows.Where(x => x.entry.SurfacedAt <= now);
            if (after is var (at, id))
            {
                rows = rows.Where(x => EF.Functions.LessThan(
                    ValueTuple.Create(x.entry.SurfacedAt, x.record.Id), ValueTuple.Create(at, id)));
            }

            rows = rows.OrderByDescending(x => x.entry.SurfacedAt).ThenByDescending(x => x.record.Id);
        }
        else
        {
            rows = rows.Where(x => x.entry.SurfacedAt > now);
            if (after is var (at, id))
            {
                rows = rows.Where(x => EF.Functions.GreaterThan(
                    ValueTuple.Create(x.entry.SurfacedAt, x.record.Id), ValueTuple.Create(at, id)));
            }

            rows = rows.OrderBy(x => x.entry.SurfacedAt).ThenBy(x => x.record.Id);
        }

        var found = await (
                from row in rows.Take(size + 1)
                from capture in database.Captures.Where(c => c.EntityId == row.record.Id).DefaultIfEmpty()
                select new Row(
                    row.record, row.entry, row.entry.SurfacedAt,
                    capture == null ? null : capture.Text.Substring(0, Math.Min(capture.Text.Length, PreviewLength)),
                    capture == null ? null : capture.Source))
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        // The join does not promise to keep the order.
        var ordered = view == InboxView.Open
            ? found.OrderByDescending(x => x.At).ThenByDescending(x => x.Record.Id.ToString())
            : found.OrderBy(x => x.At).ThenBy(x => x.Record.Id.ToString());
        return await PageAsync([.. ordered], size, now, cancellationToken);
    }

    /// <summary>Every record, whatever its kind, newest first.</summary>
    public async Task<RecordPage> ListAsync(
        RecordView view, Guid ownerId, string? cursor, int? limit, Lens? lens, CancellationToken cancellationToken)
    {
        var size = Size(limit);
        var after = Cursor(cursor);
        var rows = database.Records.Where(r => r.OwnerId == ownerId
            && (access.Revealed || r.Sensitivity != Sensitivity.Restricted));
        rows = view switch
        {
            RecordView.Active => rows.Where(r => r.ArchivedAt == null && r.TrashedAt == null),
            RecordView.Archived => rows.Where(r => r.ArchivedAt != null && r.TrashedAt == null),
            _ => rows.Where(r => r.TrashedAt != null),
        };

        if (lens is { } shown)
        {
            var tags = await knowledge.LensTagsAsync(shown, ownerId, cancellationToken);
            rows = rows.Where(r => database.TagMemberships.Any(m => m.EntityId == r.Id && tags.Contains(m.TagId)));
        }

        if (after is var (at, id))
        {
            rows = view switch
            {
                RecordView.Active => rows.Where(r => EF.Functions.LessThan(
                    ValueTuple.Create(r.CreatedAt, r.Id), ValueTuple.Create(at, id))),
                RecordView.Archived => rows.Where(r => EF.Functions.LessThan(
                    ValueTuple.Create(r.ArchivedAt!.Value, r.Id), ValueTuple.Create(at, id))),
                _ => rows.Where(r => EF.Functions.LessThan(
                    ValueTuple.Create(r.TrashedAt!.Value, r.Id), ValueTuple.Create(at, id))),
            };
        }

        rows = view switch
        {
            RecordView.Active => rows.OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id),
            RecordView.Archived => rows.OrderByDescending(r => r.ArchivedAt).ThenByDescending(r => r.Id),
            _ => rows.OrderByDescending(r => r.TrashedAt).ThenByDescending(r => r.Id),
        };

        var found = await (
                from record in rows.Take(size + 1)
                from capture in database.Captures.Where(c => c.EntityId == record.Id).DefaultIfEmpty()
                from entry in database.InboxEntries.Where(e => e.EntityId == record.Id).DefaultIfEmpty()
                select new
                {
                    record,
                    entry,
                    Preview = capture == null
                        ? null
                        : capture.Text.Substring(0, Math.Min(capture.Text.Length, PreviewLength)),
                    Source = capture == null ? (CaptureSource?)null : capture.Source,
                })
            .AsNoTracking()
            .ToListAsync(cancellationToken);
        var ordered = found
            .Select(x => new Row(
                x.record, x.entry,
                view switch
                {
                    RecordView.Active => x.record.CreatedAt,
                    RecordView.Archived => x.record.ArchivedAt!.Value,
                    _ => x.record.TrashedAt!.Value,
                },
                x.Preview, x.Source))
            .OrderByDescending(x => x.At).ThenByDescending(x => x.Record.Id.ToString());
        return await PageAsync([.. ordered], size, clock.GetCurrentInstant(), cancellationToken);
    }

    private sealed record Row(
        StoredRecord Record, InboxEntry? Entry, Instant At, string? Preview, CaptureSource? Source);

    private async Task<RecordPage> PageAsync(
        IReadOnlyList<Row> rows, int size, Instant now, CancellationToken cancellationToken)
    {
        var ids = rows.Take(size).Select(x => x.Record.Id).ToList();
        var tags = await knowledge.TagPathsAsync(ids, cancellationToken);
        var notes = rows.Take(size).Where(x => texts.Contains(x.Record.Kind)).Select(x => x.Record.Id)
            .ToList();
        var bodies = await database.Notes.Where(n => notes.Contains(n.EntityId))
            .Select(n => new { n.EntityId, Start = n.Body.Substring(0, Math.Min(n.Body.Length, PreviewLength)) })
            .ToDictionaryAsync(n => n.EntityId, n => n.Start, cancellationToken);
        var attached = (await database.Attachments.AsNoTracking()
                .Where(a => ids.Contains(a.EntityId) && a.RemovedAt == null)
                .OrderBy(a => a.AddedAt).ThenBy(a => a.Position)
                .Select(a => new
                {
                    a.Id,
                    a.EntityId,
                    Previewed = a.State == AttachmentState.Ready
                        && database.Blobs.Any(b => b.Digest == a.Digest && b.HasPreview),
                })
                .ToListAsync(cancellationToken))
            .ToLookup(a => a.EntityId);
        var items = rows.Take(size)
            .Select(x => new RecordSummary(
                x.Record.Id, x.Record.Kind, x.Record.Title, x.Record.Revision, x.At.ToDateTimeOffset(),
                bodies.TryGetValue(x.Record.Id, out var body) && body.Length > 0 ? body : x.Preview, x.Source, Info(x.Entry, now),
                x.Record.ArchivedAt?.ToDateTimeOffset(), x.Record.TrashedAt?.ToDateTimeOffset(),
                [.. tags[x.Record.Id]],
                attached[x.Record.Id].Count(),
                // A protected record shows nothing of its files in a list.
                x.Record.Sensitivity == Sensitivity.Restricted
                    ? null
                    : attached[x.Record.Id].FirstOrDefault(a => a.Previewed)?.Id,
                x.Record.Sensitivity))
            .ToList();
        var next = rows.Count > size ? Encode(rows[size - 1].At, rows[size - 1].Record.Id) : null;
        return new RecordPage(items, next);
    }

    private static InboxInfo? Info(InboxEntry? entry, Instant now) => entry is null
        ? null
        : new InboxInfo(
            !entry.Open ? InboxState.Filed : entry.SurfacedAt > now ? InboxState.Deferred : InboxState.Open,
            entry.DeferUntil?.ToDateOnly());

    private static int Size(int? limit) => limit switch
    {
        null => DefaultPageSize,
        >= 1 and <= LargestPageSize => limit.Value,
        _ => throw RequestRefusedException.Field("limit", "limit.out_of_range"),
    };

    /// <summary>A time and an ID, which hold no content and so may appear in a URL.</summary>
    private static string Encode(Instant at, Guid id) => Base64Url.EncodeToString(
        Encoding.ASCII.GetBytes(FormattableString.Invariant($"{at.ToUnixTimeTicks()}:{id:N}")));

    private static (Instant At, Guid Id)? Cursor(string? cursor)
    {
        if (string.IsNullOrEmpty(cursor))
        {
            return null;
        }

        try
        {
            var parts = Encoding.ASCII.GetString(Base64Url.DecodeFromChars(cursor)).Split(':');
            return parts.Length == 2
                ? (Instant.FromUnixTimeTicks(long.Parse(parts[0], CultureInfo.InvariantCulture)),
                    Guid.ParseExact(parts[1], "N"))
                : throw RequestRefusedException.Field("cursor", "cursor.invalid");
        }
        catch (Exception exception) when (exception is FormatException or OverflowException or ArgumentException)
        {
            throw RequestRefusedException.Field("cursor", "cursor.invalid");
        }
    }
}
