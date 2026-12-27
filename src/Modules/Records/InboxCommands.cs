using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>What the Inbox commands and the bulk command do to an entry.</summary>
internal sealed class Inbox(RecordsDbContext database, IOwnerCalendar calendar)
{
    /// <summary>Refuses a date that cannot be turned into a time.</summary>
    public static LocalDate? Date(DateOnly? until)
    {
        if (until is { Year: < 2000 or > 9999 })
        {
            throw RequestRefusedException.Field("until", "date.out_of_range");
        }

        return until is { } date ? LocalDate.FromDateOnly(date) : null;
    }

    /// <summary>Moves an entry to the day it should come back, or back to when it arrived.</summary>
    public async Task DeferAsync(InboxEntry entry, LocalDate? until, CancellationToken cancellationToken)
    {
        entry.DeferUntil = until;
        if (until is { } date)
        {
            var zone = await calendar.ZoneAsync(cancellationToken);
            entry.SurfacedAt = zone.AtStartOfDay(date).ToInstant();
        }
        else
        {
            entry.SurfacedAt = await database.Captures.Where(c => c.EntityId == entry.EntityId)
                .Select(c => c.ReceivedAt).SingleAsync(cancellationToken);
        }
    }

    public Task<InboxEntry?> FindAsync(Guid id, CancellationToken cancellationToken) =>
        database.InboxEntries.SingleOrDefaultAsync(e => e.EntityId == id, cancellationToken);
}

/// <summary>
/// A change to a record's Inbox entry. Like the other state commands, asking for what is already
/// so succeeds, and anything else needs the current revision.
/// </summary>
internal abstract class InboxStateCommand(RecordRegistry records, Inbox inbox) : ICommandHandler
{
    public abstract string Type { get; }

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var subject = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var expected = command.ExpectedRevision
            ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");
        var satisfied = Prepare(command);

        var record = await records.LockAsync(subject, context, cancellationToken);
        var entry = await inbox.FindAsync(subject, cancellationToken)
            ?? throw new RequestRefusedException("inbox.none", FailureKind.Conflict);
        if (satisfied(entry))
        {
            return new CommandResult(record.Revision);
        }

        if (record.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
        }

        RecordRegistry.RequireNotTrashed(record);
        await ApplyAsync(command, entry, cancellationToken);
        return new CommandResult(await records.AcceptAsync(
            record, RecordEvents.Updated, ["inbox"], cancellationToken, action: HistoryAction(command)));
    }

    /// <summary>What the history calls it, where that is not the command's own name.</summary>
    protected virtual string? HistoryAction(CommandEnvelope command) => null;

    protected abstract Func<InboxEntry, bool> Prepare(CommandEnvelope command);

    protected abstract Task ApplyAsync(
        CommandEnvelope command, InboxEntry entry, CancellationToken cancellationToken);
}

internal sealed class FileInboxEntry(RecordRegistry records, Inbox inbox, IClock clock)
    : InboxStateCommand(records, inbox)
{
    public const string Name = "inbox.file";

    public override string Type => Name;

    protected override Func<InboxEntry, bool> Prepare(CommandEnvelope command) => e => !e.Open;

    protected override Task ApplyAsync(
        CommandEnvelope command, InboxEntry entry, CancellationToken cancellationToken)
    {
        entry.FiledAt = clock.GetCurrentInstant();
        entry.ClosedByConversion = false;
        return Task.CompletedTask;
    }
}

internal sealed class ReopenInboxEntry(RecordRegistry records, Inbox inbox) : InboxStateCommand(records, inbox)
{
    public const string Name = "inbox.reopen";

    public override string Type => Name;

    protected override Func<InboxEntry, bool> Prepare(CommandEnvelope command) => e => e.Open;

    protected override Task ApplyAsync(
        CommandEnvelope command, InboxEntry entry, CancellationToken cancellationToken)
    {
        entry.FiledAt = null;
        entry.ClosedByConversion = false;
        return Task.CompletedTask;
    }
}

/// <param name="Until">The day it should come back, or null to bring it back now.</param>
internal sealed record DeferPayload(DateOnly? Until);

internal sealed class DeferInboxEntry(RecordRegistry records, Inbox inbox) : InboxStateCommand(records, inbox)
{
    public const string Name = "inbox.defer";

    private readonly Inbox inbox = inbox;

    protected override string? HistoryAction(CommandEnvelope command) =>
        command.PayloadAs<DeferPayload>().Until is null ? HistoryActions.Undeferred : null;

    public override string Type => Name;

    protected override Func<InboxEntry, bool> Prepare(CommandEnvelope command)
    {
        var until = Inbox.Date(command.PayloadAs<DeferPayload>().Until);
        return e => e.Open && e.DeferUntil == until;
    }

    protected override Task ApplyAsync(
        CommandEnvelope command, InboxEntry entry, CancellationToken cancellationToken)
    {
        if (!entry.Open)
        {
            throw new RequestRefusedException("inbox.closed", FailureKind.Conflict);
        }

        return inbox.DeferAsync(entry, Inbox.Date(command.PayloadAs<DeferPayload>().Until), cancellationToken);
    }
}
