using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <param name="Replaces">The pinned task to give up its place, when all three are taken.</param>
internal sealed record CommitmentPinPayload(DateOnly Date, Guid? Replaces = null);

internal sealed record CommitmentUnpinPayload(DateOnly Date);

internal sealed record HoursDayPayload(IsoDayOfWeek Day, string Start, string End);

internal sealed record HoursPayload(int BufferMinutes, IReadOnlyList<HoursDayPayload> Days);

/// <summary>A day's commitments. Past days are a record of what was, and do not change.</summary>
internal static class CommitmentDays
{
    public static async Task<LocalDate> RequireOpenAsync(
        DateOnly date, IOwnerCalendar calendar, IClock clock, CancellationToken cancellationToken)
    {
        var day = Planner.Date(date, "date")!.Value;
        var today = clock.GetCurrentInstant().InZone(await calendar.ZoneAsync(cancellationToken)).Date;
        return day >= today
            ? day
            : throw new RequestRefusedException("commitment.past", FailureKind.Conflict);
    }
}

internal sealed class PinCommitment(
    PlanningDbContext database,
    Planner planner,
    IRecordReader reader,
    IOwnerCalendar calendar,
    IChangeNotices notices,
    IClock clock) : ICommandHandler
{
    public const string Name = "commitment.pin";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<CommitmentPinPayload>();
        var date = await CommitmentDays.RequireOpenAsync(payload.Date, calendar, clock, cancellationToken);

        // Two clients filling the last place must not both get it.
        await planner.SerializeAsync(cancellationToken);
        var (record, task) = await planner.HoldTaskAsync(id, context, cancellationToken);
        var pins = await database.Commitments.Where(c => c.OwnerId == context.ActorId && c.Date == date)
            .ToListAsync(cancellationToken);
        if (pins.Any(p => p.RecordId == id))
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireNotTrashed(record);
        if (record.Archived || record.Sensitivity == Sensitivity.Restricted)
        {
            throw new RequestRefusedException("commitment.unavailable", FailureKind.Conflict);
        }

        if (StateNames.Finished(task.State))
        {
            throw new RequestRefusedException("task.reopen_first", FailureKind.Conflict);
        }

        // A cancelled or trashed task gives up its place.
        var others = pins.Select(p => p.RecordId).ToArray();
        var live = (await reader.ReadAsync(others, context.ActorId, cancellationToken))
            .Where(r => r.Kind == PlanningModule.TaskKind && !r.Trashed).Select(r => r.Id).ToHashSet();
        var cancelled = await database.Tasks
            .Where(t => others.Contains(t.EntityId) && t.State == TaskState.Cancelled)
            .Select(t => t.EntityId).ToListAsync(cancellationToken);
        var gone = pins.Where(p => !live.Contains(p.RecordId) || cancelled.Contains(p.RecordId)).ToList();

        if (payload.Replaces is { } replaced)
        {
            var given = pins.SingleOrDefault(p => p.RecordId == replaced)
                ?? throw new RequestRefusedException("commitment.changed", FailureKind.Conflict);
            if (!gone.Contains(given))
            {
                gone.Add(given);
            }
        }

        var taken = pins.Except(gone).Select(p => p.Slot).ToHashSet();
        if (taken.Count >= StoredCommitment.Limit)
        {
            throw new RequestRefusedException("commitment.full", FailureKind.Conflict);
        }

        database.Commitments.RemoveRange(gone);
        await database.SaveChangesAsync(cancellationToken);
        database.Commitments.Add(new StoredCommitment
        {
            OwnerId = context.ActorId,
            Date = date,
            RecordId = id,
            Slot = Enumerable.Range(0, StoredCommitment.Limit).First(slot => !taken.Contains(slot)),
            PinnedAt = clock.GetCurrentInstant(),
        });
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Planning, id), cancellationToken);
        return new CommandResult(record.Revision);
    }
}

internal sealed class UnpinCommitment(
    PlanningDbContext database,
    Planner planner,
    IOwnerCalendar calendar,
    IChangeNotices notices,
    IClock clock) : ICommandHandler
{
    public const string Name = "commitment.unpin";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<CommitmentUnpinPayload>();
        var date = await CommitmentDays.RequireOpenAsync(payload.Date, calendar, clock, cancellationToken);
        await planner.SerializeAsync(cancellationToken);
        var pin = await database.Commitments.SingleOrDefaultAsync(
            c => c.OwnerId == context.ActorId && c.Date == date && c.RecordId == id, cancellationToken);
        if (pin is not null)
        {
            database.Commitments.Remove(pin);
            await database.SaveChangesAsync(cancellationToken);
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Planning, id), cancellationToken);
        }

        return new CommandResult();
    }
}

internal sealed class SetWorkingHours(
    PlanningDbContext database, Planner planner, IChangeNotices notices) : ICommandHandler
{
    public const string Name = "planning.set_hours";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<HoursPayload>();
        if (payload.BufferMinutes is < 0 or > 1440)
        {
            throw RequestRefusedException.Field("bufferMinutes", "hours.buffer");
        }

        var starts = Enumerable.Repeat(StoredWorkWeek.Off, 7).ToArray();
        var ends = Enumerable.Repeat(StoredWorkWeek.Off, 7).ToArray();
        foreach (var day in payload.Days)
        {
            var at = (int)day.Day - 1;
            if (at is < 0 or > 6 || starts[at] != StoredWorkWeek.Off)
            {
                throw RequestRefusedException.Field("days", "hours.day");
            }

            starts[at] = Minutes(Times.Parse(day.Start, "days.start"));
            ends[at] = Minutes(Times.Parse(day.End, "days.end"));
            if (ends[at] <= starts[at])
            {
                throw RequestRefusedException.Field("days", "hours.order");
            }
        }

        await planner.SerializeAsync(cancellationToken);
        var week = await database.WorkWeeks.SingleOrDefaultAsync(w => w.OwnerId == context.ActorId, cancellationToken);
        if (week is not null && week.BufferMinutes == payload.BufferMinutes && week.Starts.SequenceEqual(starts)
            && week.Ends.SequenceEqual(ends))
        {
            return new CommandResult(week.Revision);
        }

        if (expected != (week?.Revision ?? 0))
        {
            throw RequestRefusedException.RevisionConflict("hours", week?.Revision ?? 0);
        }

        if (week is null)
        {
            week = new StoredWorkWeek { OwnerId = context.ActorId, Starts = starts, Ends = ends };
            database.WorkWeeks.Add(week);
        }

        (week.BufferMinutes, week.Starts, week.Ends) = (payload.BufferMinutes, starts, ends);
        week.Revision++;
        await database.SaveChangesAsync(cancellationToken);
        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Planning), cancellationToken);
        return new CommandResult(week.Revision);
    }

    private static int Minutes(LocalTime time) => (time.Hour * 60) + time.Minute;
}
