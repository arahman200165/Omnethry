using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <param name="EditorId">Chosen by the open editor, so that its run of changes is one history entry.</param>
/// <param name="Tags">Given to the new note, such as the tag of the lens it was made under.</param>
internal sealed record NoteCreatePayload(
    string Title, string Body, Guid EditorId, IReadOnlyList<string>? Tags = null);

/// <param name="BaseVersion">The version of the text the editor started from.</param>
internal sealed record NoteSavePayload(string Title, string Body, long BaseVersion, Guid EditorId);

internal sealed record NoteVersionPayload(
    string Title, string Body, long BaseVersion, Guid EditorId, string? Name = null);

internal sealed record NoteRestorePayload(Guid RevisionId, long BaseVersion);

internal static class NoteCommandResults
{
    public static Guid Subject(CommandEnvelope command) =>
        command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");

    public static CommandResult Of(StoredRecord record, StoredNote note) =>
        new(record.Revision, ContentVersion: note.Version);
}

internal sealed class CreateNote(
    RecordsDbContext database, IRecordRegistry records, Notes notes, Tags tags) : ICommandHandler
{
    public const string Name = "note.create";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = NoteCommandResults.Subject(command);
        var payload = command.PayloadAs<NoteCreatePayload>();
        Notes.Validate(payload.Body);
        var revision = await records.CreateAsync(
            new NewRecord(id, RecordsModule.NoteKind, payload.Title), context, cancellationToken);
        var note = await notes.AddAsync(id, payload.Body, payload.EditorId, context, cancellationToken);
        await notes.SyncLinksAsync(id, note.Body, context, cancellationToken);
        if (payload.Tags is { Count: > 0 } paths)
        {
            await tags.AddAsync(id, paths, context, cancellationToken);
        }

        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(revision, ContentVersion: 1);
    }
}

internal sealed class SaveNote(RecordsDbContext database, Notes notes) : ICommandHandler
{
    public const string Name = "note.save";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = NoteCommandResults.Subject(command);
        var payload = command.PayloadAs<NoteSavePayload>();
        var (record, note) = await notes.LockAsync(id, context, cancellationToken);
        await notes.ApplyAsync(
            record, note, payload.Title, payload.Body, payload.BaseVersion, payload.EditorId, context,
            cancellationToken);
        await database.SaveChangesAsync(cancellationToken);
        return NoteCommandResults.Of(record, note);
    }
}

/// <summary>Saves, and marks what was saved as a version to keep.</summary>
internal sealed class SaveNoteVersion(RecordsDbContext database, RecordRegistry records, Notes notes)
    : ICommandHandler
{
    public const string Name = "note.save_version";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = NoteCommandResults.Subject(command);
        var payload = command.PayloadAs<NoteVersionPayload>();
        var name = string.IsNullOrWhiteSpace(payload.Name) ? null : payload.Name.Trim();
        if (name is { Length: > StoredNoteRevision.NameLength }
            || name?.Contains('\0', StringComparison.Ordinal) == true)
        {
            throw RequestRefusedException.Field("name", "title.too_long");
        }

        var (record, note) = await notes.LockAsync(id, context, cancellationToken);
        await notes.ApplyAsync(
            record, note, payload.Title, payload.Body, payload.BaseVersion, payload.EditorId, context,
            cancellationToken);
        if (await notes.PinAsync(note, record.Title, name, cancellationToken))
        {
            await records.AcceptAsync(record, RecordEvents.Updated, ["history"], cancellationToken);
        }

        await database.SaveChangesAsync(cancellationToken);
        return NoteCommandResults.Of(record, note);
    }
}

/// <summary>Puts an earlier version back as a new one. Nothing in the history is removed.</summary>
internal sealed class RestoreNote(RecordsDbContext database, Notes notes) : ICommandHandler
{
    public const string Name = "note.restore";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = NoteCommandResults.Subject(command);
        var payload = command.PayloadAs<NoteRestorePayload>();
        var (record, note) = await notes.LockAsync(id, context, cancellationToken);
        var kept = await database.NoteRevisions.AsNoTracking().SingleOrDefaultAsync(
                r => r.Id == payload.RevisionId && r.EntityId == id, cancellationToken)
            ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

        // Its own editor ID, so that what it replaces is kept and the next edit starts a new entry.
        await notes.ApplyAsync(
            record, note, kept.Title, kept.Body, payload.BaseVersion, command.CommandId!.Value, context,
            cancellationToken, restored: kept.Id);
        await database.SaveChangesAsync(cancellationToken);
        return NoteCommandResults.Of(record, note);
    }
}
