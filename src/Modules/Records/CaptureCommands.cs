using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal sealed record CapturePayload(
    string Text,
    CaptureSource Source,
    DateTimeOffset CapturedAt,
    string? SourceTitle = null,
    string? SourceApp = null,
    IReadOnlyList<FileDeclaration>? Files = null,
    string? Title = null,
    Guid? ProjectId = null,
    DateOnly? Due = null,
    bool Restricted = false);

/// <summary>
/// Stores a capture once. The client chooses the record's ID, so a repeat of the same capture is
/// recognised even when its receipt is gone or belongs to an earlier pairing.
/// </summary>
internal sealed class CreateCapture(
    RecordsDbContext database,
    IRecordRegistry records,
    Attachments attachments,
    IEnumerable<ICaptureExtension> extensions,
    LinkMasking masking,
    IClock clock) : ICommandHandler
{
    public const string Name = "capture.create";

    private const int TitleLength = 200;

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var payload = command.PayloadAs<CapturePayload>();
        Validate(payload);

        // The database keeps microseconds, and a repeat is compared with what it kept.
        var capturedAt = Instant.FromUnixTimeTicks(
            Instant.FromDateTimeOffset(payload.CapturedAt).ToUnixTimeTicks() / 10 * 10);
        var sourceTitle = Blank(payload.SourceTitle);
        var sourceApp = Blank(payload.SourceApp);
        var files = payload.Files ?? [];

        // A link pasted into a capture may name a protected record.
        payload = payload with
        {
            Text = await masking.ApplyAsync(context.ActorId, id, id, LinkText.Capture, payload.Text, cancellationToken),
        };

        if (await ExistingAsync(id, context, payload, capturedAt, sourceTitle, sourceApp, cancellationToken)
            is { } revision)
        {
            return new CommandResult(revision);
        }

        var created = await records.CreateAsync(
            new NewRecord(
                id, RecordsModule.CaptureKind, Title(sourceTitle, Named(payload)),
                Sensitivity: payload.Restricted ? Sensitivity.Restricted : null),
            context, cancellationToken);
        var now = clock.GetCurrentInstant();
        database.Captures.Add(new StoredCapture
        {
            EntityId = id,
            Text = payload.Text,
            Source = payload.Source,
            SourceTitle = sourceTitle,
            SourceApp = sourceApp,
            CapturedAt = capturedAt,
            ReceivedAt = now,
            ChosenProject = payload.ProjectId,
            ChosenDue = payload.Due is { } day ? LocalDate.FromDateOnly(day) : null,
        });
        database.InboxEntries.Add(new InboxEntry { EntityId = id, OwnerId = context.ActorId, SurfacedAt = now });
        await database.SaveChangesAsync(cancellationToken);
        if (files.Count > 0)
        {
            await attachments.AddAsync(id, context.ActorId, files, withCapture: true, cancellationToken);
        }

        List<string> warnings = [];
        if (payload is not { ProjectId: null, Due: null })
        {
            foreach (var extension in extensions)
            {
                warnings.AddRange(await extension.CapturedAsync(
                    id, new CaptureChoices(payload.ProjectId, payload.Due), context, cancellationToken));
            }
        }

        return new CommandResult(created, Warnings: warnings.Count > 0 ? warnings : null);
    }

    /// <summary>The revision of this very capture, if the host already has it.</summary>
    private async Task<long?> ExistingAsync(
        Guid id, CommandContext context, CapturePayload payload, Instant capturedAt, string? sourceTitle,
        string? sourceApp, CancellationToken cancellationToken)
    {
        var found = await (
                from record in database.Records.AsNoTracking()
                join capture in database.Captures.AsNoTracking() on record.Id equals capture.EntityId
                where record.Id == id && record.OwnerId == context.ActorId
                select new { record.Revision, record.OwnSensitivity, Capture = capture })
            .SingleOrDefaultAsync(cancellationToken);
        var sent = found is null
            ? []
            : await database.Attachments.AsNoTracking().Where(a => a.EntityId == id && a.WithCapture)
                .ToListAsync(cancellationToken);
        return found is not null
            && Attachments.Same(sent, payload.Files ?? [])
            && (found.OwnSensitivity == Sensitivity.Restricted || !payload.Restricted)
            && found.Capture.Text == payload.Text
            && found.Capture.Source == payload.Source
            && found.Capture.CapturedAt == capturedAt
            && found.Capture.SourceTitle == sourceTitle
            && found.Capture.SourceApp == sourceApp
            && found.Capture.ChosenProject == payload.ProjectId
            && found.Capture.ChosenDue?.ToDateOnly() == payload.Due
                ? found.Revision
                : null;
    }

    /// <summary>What a capture with no words of its own is named after.</summary>
    private static string Named(CapturePayload payload) =>
        !string.IsNullOrWhiteSpace(payload.Text) ? payload.Text
        : Blank(payload.Title) ?? payload.Files![0].Name;

    private static void Validate(CapturePayload payload)
    {
        Attachments.Validate(payload.Files ?? []);
        if (payload.Due is { Year: < 1900 or > 9000 })
        {
            throw RequestRefusedException.Field("due", "date.invalid");
        }

        if (string.IsNullOrWhiteSpace(payload.Text) && payload.Files is not { Count: > 0 })
        {
            throw RequestRefusedException.Field("text", "text.required");
        }

        if (payload.Text.Length > StoredCapture.TextLength)
        {
            throw RequestRefusedException.Field("text", "text.too_long");
        }

        // PostgreSQL text cannot hold it.
        if (payload.Text.Contains('\0', StringComparison.Ordinal)
            || payload.SourceTitle?.Contains('\0', StringComparison.Ordinal) == true
            || payload.SourceApp?.Contains('\0', StringComparison.Ordinal) == true
            || payload.Title?.Contains('\0', StringComparison.Ordinal) == true)
        {
            throw RequestRefusedException.Field("text", "text.invalid");
        }

        if (payload.Title?.Length > StoredRecord.TitleLength)
        {
            throw RequestRefusedException.Field("title", "title.too_long");
        }

        if (payload.SourceTitle?.Length > StoredRecord.TitleLength)
        {
            throw RequestRefusedException.Field("sourceTitle", "title.too_long");
        }

        if (payload.SourceApp?.Length > StoredCapture.SourceAppLength)
        {
            throw RequestRefusedException.Field("sourceApp", "title.too_long");
        }
    }

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value;

    /// <summary>The supplied title, or else the first line that says anything.</summary>
    internal static string Title(string? sourceTitle, string text)
    {
        var source = sourceTitle ?? text;
        var line = source.Split('\n', '\r').Select(Printable).FirstOrDefault(l => l.Length > 0)
            ?? Printable(source);
        if (line.Length == 0)
        {
            // Only control characters: still a capture, and it needs some label.
            return "…";
        }

        if (line.Length <= TitleLength)
        {
            return line;
        }

        // Never half of a surrogate pair.
        var end = char.IsHighSurrogate(line[TitleLength - 1]) ? TitleLength - 1 : TitleLength;
        return line[..end].TrimEnd();
    }

    private static string Printable(string line) =>
        new string([.. line.Select(c => char.IsControl(c) ? ' ' : c)]).Trim();
}
