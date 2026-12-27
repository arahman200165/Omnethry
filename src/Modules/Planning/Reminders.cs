using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>Where a reminder stands.</summary>
public enum ReminderState
{
    Pending,

    /// <summary>Its time has come and it waits in the queue.</summary>
    Due,

    Dismissed,

    /// <summary>It says nothing: the record is finished or put away, or has no due date to count from.</summary>
    Silent,
}

public enum SnoozeChoice
{
    Hour,
    Tomorrow,
    At,
}

/// <summary>A wall-clock time to be reminded at. Without a zone it is the owner's.</summary>
internal sealed record ReminderAt(DateOnly Date, string Time, string? Zone = null, bool Later = false);

/// <summary>So long before the record is due.</summary>
internal sealed record ReminderBefore(int Days = 0, int Minutes = 0);

internal sealed record ReminderAddPayload(Guid ReminderId, ReminderAt? At = null, ReminderBefore? Before = null);

internal sealed record ReminderRemovePayload(Guid ReminderId);

/// <param name="FiredAt">The time the reminder being answered was for.</param>
internal sealed record ReminderDismissPayload(Guid ReminderId, DateTimeOffset FiredAt);

internal sealed record ReminderSnoozePayload(
    Guid ReminderId, DateTimeOffset FiredAt, SnoozeChoice Until, ReminderAt? At = null);

/// <summary>When reminders fire. Nothing is scheduled: it is worked out whenever it is asked.</summary>
internal static class ReminderRules
{
    /// <summary>The time it is set for, before any snooze.</summary>
    /// <param name="task">The record's planning row, where it has a due date that counts.</param>
    public static Instant? SetFor(StoredReminder reminder, StoredTask? task, DateTimeZone owner)
    {
        if (reminder.At is { } at)
        {
            return at;
        }

        if (task?.Due is not { } due)
        {
            return null;
        }

        var days = reminder.DaysBefore!.Value;
        var earlier = Duration.FromMinutes(reminder.MinutesBefore!.Value);
        if (task.DueAt is not { } dueAt)
        {
            return Times.Lenient(due.PlusDays(-days).At(Times.Morning), owner) - earlier;
        }

        if (days == 0)
        {
            return dueAt - earlier;
        }

        // A day before means the same time on the clock, not twenty-four hours.
        var zone = DateTimeZoneProviders.Tzdb[task.DueZone!];
        return Times.Lenient(dueAt.InZone(zone).LocalDateTime.PlusDays(-days), zone) - earlier;
    }

    /// <summary>A finished or put away record says nothing.</summary>
    /// <param name="closedProject">The record is a project that was completed or cancelled.</param>
    public static bool Silenced(RecordHeader record, StoredTask? task, bool closedProject) =>
        record.Trashed || record.Archived
        || (record.Kind == PlanningModule.TaskKind && task is not null && StateNames.Finished(task.State))
        || (record.Kind == PlanningModule.ProjectKind && closedProject);

    public static Instant? FiresAt(StoredReminder reminder, Instant? setFor) =>
        setFor is { } at && reminder.SnoozedFrom == at && reminder.SnoozedUntil is { } until ? until : setFor;

    public static ReminderState State(StoredReminder reminder, Instant? firesAt, bool silenced, Instant now) =>
        firesAt is not { } at || silenced ? ReminderState.Silent
        : reminder.DismissedFor == at || (reminder.ClearedBefore is { } cleared && at <= cleared) ? ReminderState.Dismissed
        : at <= now ? ReminderState.Due
        : ReminderState.Pending;
}

/// <summary>What the reminder commands share.</summary>
internal sealed class ReminderBook(
    PlanningDbContext database, IOwnerCalendar calendar, IChangeNotices notices, IClock clock)
    : ILifecycleObserver
{
    /// <summary>
    /// Called when a record comes back into use: what fired while it was away stays dealt with, and
    /// what is still to come is live again.
    /// </summary>
    public async Task BroughtBackAsync(Guid recordId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        foreach (var reminder in await database.Reminders.Where(r => r.RecordId == recordId)
                     .ToListAsync(cancellationToken))
        {
            reminder.ClearedBefore = now;
        }

        await database.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The task row whose due date a record's reminders count from, if it has one.</summary>
    public async Task<StoredTask?> DatedAsync(RecordHeader record, CancellationToken cancellationToken) =>
        record.Kind is PlanningModule.TaskKind or PlanningModule.CaptureKind
            ? await database.Tasks.SingleOrDefaultAsync(t => t.EntityId == record.Id, cancellationToken)
            : null;

    public async Task<Instant?> FiresAtAsync(
        StoredReminder reminder, RecordHeader record, CancellationToken cancellationToken) =>
        ReminderRules.FiresAt(reminder, ReminderRules.SetFor(
            reminder, await DatedAsync(record, cancellationToken), await calendar.ZoneAsync(cancellationToken)));

    public async Task<Instant> ResolveAsync(ReminderAt at, string field, CancellationToken cancellationToken)
    {
        var zone = Times.Zone(at.Zone, await calendar.ZoneAsync(cancellationToken), field + ".zone");
        var date = Planner.Date(at.Date, field + ".date")!.Value;
        return Times.Resolve(date, Times.Parse(at.Time, field + ".time"), zone, at.Later).At;
    }

    public Task AnnounceAsync(Guid recordId, CancellationToken cancellationToken) =>
        notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Planning, recordId), cancellationToken);
}

internal sealed class AddReminder(
    PlanningDbContext database,
    ReminderBook book,
    IRecordRegistry records,
    IOwnerCalendar calendar,
    IClock clock) : ICommandHandler
{
    public const string Name = "reminder.add";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ReminderAddPayload>();
        if ((payload.At is null) == (payload.Before is null))
        {
            throw RequestRefusedException.Field("at", "reminder.when");
        }

        if (payload.Before is { } given && (given.Days is < 0 or > 365 || given.Minutes is < 0 or > 10_080))
        {
            throw RequestRefusedException.Field("before", "reminder.when");
        }

        var record = await records.HoldAsync(id, context, cancellationToken);
        var at = payload.At is { } chosen ? await book.ResolveAsync(chosen, "at", cancellationToken) : (Instant?)null;
        var existing = await database.Reminders.SingleOrDefaultAsync(r => r.Id == payload.ReminderId, cancellationToken);
        if (existing is not null)
        {
            return existing.RecordId == id && existing.At == at && existing.DaysBefore == payload.Before?.Days
                   && existing.MinutesBefore == payload.Before?.Minutes
                ? new CommandResult(record.Revision)
                : throw new RequestRefusedException("record.id_in_use", FailureKind.Conflict);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        if (record.Sensitivity == Sensitivity.Restricted)
        {
            throw new RequestRefusedException("reminder.restricted", FailureKind.Conflict);
        }

        if (await database.Reminders.CountAsync(
                r => r.RecordId == id && r.DismissedFor == null, cancellationToken) >= StoredReminder.Limit)
        {
            throw RequestRefusedException.Field("at", "reminder.full");
        }

        var reminder = new StoredReminder
        {
            Id = payload.ReminderId,
            OwnerId = context.ActorId,
            RecordId = id,
            AtDate = payload.At is { } set ? LocalDate.FromDateOnly(set.Date) : null,
            AtTime = payload.At is { } clockTime ? Times.Parse(clockTime.Time, "at.time") : null,
            AtZone = payload.At is { } zoned
                ? zoned.Zone ?? (await calendar.ZoneAsync(cancellationToken)).Id
                : null,
            At = at,
            DaysBefore = payload.Before?.Days,
            MinutesBefore = payload.Before?.Minutes,
            CreatedAt = clock.GetCurrentInstant(),
        };
        var fires = await book.FiresAtAsync(reminder, record, cancellationToken)
            ?? throw RequestRefusedException.Field("before", "reminder.no_due");
        if (fires <= clock.GetCurrentInstant())
        {
            throw RequestRefusedException.Field(payload.At is null ? "before" : "at", "reminder.past");
        }

        database.Reminders.Add(reminder);
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["reminders"]), cancellationToken));
    }
}

internal sealed class RemoveReminder(PlanningDbContext database, IRecordRegistry records) : ICommandHandler
{
    public const string Name = "reminder.remove";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ReminderRemovePayload>();
        var record = await records.HoldAsync(id, context, cancellationToken);
        var reminder = await database.Reminders.SingleOrDefaultAsync(
            r => r.Id == payload.ReminderId && r.RecordId == id, cancellationToken);
        if (reminder is null)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        database.Reminders.Remove(reminder);
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["reminders"]), cancellationToken));
    }
}

/// <summary>
/// An answer to a reminder in the queue. It names the time being answered instead of a revision, so
/// that an answer to an old showing does nothing to a newer one. The record does not change.
/// </summary>
internal sealed class DismissReminder(
    PlanningDbContext database, ReminderBook book, IRecordRegistry records) : ICommandHandler
{
    public const string Name = "reminder.dismiss";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<ReminderDismissPayload>();
        var record = await records.HoldAsync(id, context, cancellationToken);
        var reminder = await database.Reminders.SingleOrDefaultAsync(
            r => r.Id == payload.ReminderId && r.RecordId == id, cancellationToken);
        var fires = reminder is null ? null : await book.FiresAtAsync(reminder, record, cancellationToken);
        if (fires is { } at && at == Instant.FromDateTimeOffset(payload.FiredAt) && reminder!.DismissedFor != at)
        {
            reminder.DismissedFor = at;
            await database.SaveChangesAsync(cancellationToken);
            await book.AnnounceAsync(id, cancellationToken);
        }

        return new CommandResult(record.Revision);
    }
}

internal sealed class SnoozeReminder(
    PlanningDbContext database,
    ReminderBook book,
    IRecordRegistry records,
    IOwnerCalendar calendar,
    IClock clock) : ICommandHandler
{
    public const string Name = "reminder.snooze";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<ReminderSnoozePayload>();
        if ((payload.Until == SnoozeChoice.At) != (payload.At is not null) || !Enum.IsDefined(payload.Until))
        {
            throw RequestRefusedException.Field("until", "reminder.when");
        }

        var record = await records.HoldAsync(id, context, cancellationToken);
        var reminder = await database.Reminders.SingleOrDefaultAsync(
            r => r.Id == payload.ReminderId && r.RecordId == id, cancellationToken)
            ?? throw new RequestRefusedException("reminder.changed", FailureKind.Conflict);
        var zone = await calendar.ZoneAsync(cancellationToken);
        var setFor = ReminderRules.SetFor(reminder, await book.DatedAsync(record, cancellationToken), zone);
        var fires = ReminderRules.FiresAt(reminder, setFor);
        if (fires != Instant.FromDateTimeOffset(payload.FiredAt) || reminder.DismissedFor == fires)
        {
            throw new RequestRefusedException("reminder.changed", FailureKind.Conflict);
        }

        var now = clock.GetCurrentInstant();
        var until = payload.Until switch
        {
            SnoozeChoice.Hour => WholeMinute(now + Duration.FromHours(1)),
            SnoozeChoice.Tomorrow =>
                Times.Lenient(now.InZone(zone).Date.PlusDays(1).At(Times.Morning), zone),
            _ => await book.ResolveAsync(payload.At!, "at", cancellationToken),
        };
        if (until <= now)
        {
            throw RequestRefusedException.Field("at", "reminder.past");
        }

        (reminder.SnoozedFrom, reminder.SnoozedUntil) = (setFor, until);
        await database.SaveChangesAsync(cancellationToken);
        await book.AnnounceAsync(id, cancellationToken);
        return new CommandResult(record.Revision);
    }

    /// <summary>Alarms and the queue work to the minute.</summary>
    private static Instant WholeMinute(Instant at)
    {
        var seconds = at.ToUnixTimeSeconds();
        var minute = Instant.FromUnixTimeSeconds(seconds - (seconds % 60));
        return at > minute ? minute + Duration.FromMinutes(1) : minute;
    }
}
