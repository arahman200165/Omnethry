using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal sealed record ConvertPayload(string To);

/// <summary>
/// Turns a capture into a note or a task in place, so that its ID, source, links and history stay.
/// Converting back to a capture undoes it.
/// </summary>
internal sealed class ConvertRecord(
    RecordsDbContext database,
    RecordRegistry records,
    Inbox inbox,
    IEnumerable<IRecordKindExtension> extensions,
    IClock clock) : ICommandHandler
{
    public const string Name = "record.convert";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        var to = command.PayloadAs<ConvertPayload>().To;
        if (to is not (RecordsModule.CaptureKind or RecordsModule.NoteKind) && extensions.All(e => e.Kind != to))
        {
            throw RequestRefusedException.Field("to", "kind.unsupported");
        }

        var record = await records.LockAsync(subject, context, cancellationToken);
        if (record.Kind == to)
        {
            return new CommandResult(record.Revision);
        }

        if (record.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
        }

        RecordRegistry.RequireNotTrashed(record);
        var capture = await database.Captures.AsNoTracking()
            .SingleOrDefaultAsync(c => c.EntityId == subject, cancellationToken);

        // Only something captured can be converted, and only back to what it was.
        if (capture is null || (record.Kind != RecordsModule.CaptureKind && to != RecordsModule.CaptureKind))
        {
            throw new RequestRefusedException("record.not_convertible", FailureKind.Conflict);
        }

        var entry = await inbox.FindAsync(subject, cancellationToken);
        if (to == RecordsModule.CaptureKind)
        {
            if (extensions.SingleOrDefault(e => e.Kind == record.Kind) is { } leaving)
            {
                await leaving.DetachAsync(subject, cancellationToken);
            }

            record.Title = CreateCapture.Title(capture.SourceTitle, capture.Text);
            if (entry is { ClosedByConversion: true })
            {
                entry.FiledAt = null;
                entry.ClosedByConversion = false;
            }
        }
        else
        {
            if (extensions.SingleOrDefault(e => e.Kind == to) is { } joining)
            {
                await joining.AttachAsync(subject, context, cancellationToken);
            }

            if (entry is { Open: true })
            {
                entry.FiledAt = clock.GetCurrentInstant();
                entry.ClosedByConversion = true;
            }
        }

        record.Kind = to;
        return new CommandResult(await records.AcceptAsync(
            record, RecordEvents.Updated, ["kind", "title", "inbox"], cancellationToken));
    }
}

internal sealed record TitlePayload(string Title);

/// <summary>A capture's title comes from its text, so only converted records are renamed.</summary>
internal sealed class RenameRecord(RecordRegistry records) : ICommandHandler
{
    public const string Name = "record.rename";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        var title = command.PayloadAs<TitlePayload>().Title;
        var record = await records.LockAsync(subject, context, cancellationToken);
        if (record.Kind == RecordsModule.CaptureKind)
        {
            throw new RequestRefusedException("record.read_only", FailureKind.Conflict);
        }

        return new CommandResult(await records.ReviseAsync(
            subject, record.Kind, expected, new RecordChange(title, []), context, cancellationToken));
    }
}
