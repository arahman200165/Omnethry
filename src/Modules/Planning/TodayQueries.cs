using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>The time on a due date, where it has one.</summary>
/// <param name="Time">On the clock of its zone, as HH:mm.</param>
/// <param name="At">The instant it was taken to mean.</param>
/// <param name="Repeats">The clock shows this time twice that day.</param>
/// <param name="Later">The second of the two was chosen.</param>
public sealed record DueTimeInfo(string Time, string Zone, DateTimeOffset At, bool Repeats, bool Later);

/// <summary>A task, or a capture given a due date, as Today lists it.</summary>
public sealed record TodayTask(
    Guid Id,
    string Kind,
    string Title,
    long Revision,
    TaskState Status,
    int ChecklistDone,
    int ChecklistTotal,
    int? Priority = null,
    int? EstimateMinutes = null,
    DateOnly? Due = null,
    DueTimeInfo? DueTime = null,
    DateOnly? Planned = null,
    string? WaitingReason = null,
    Guid? ProjectId = null,
    string? ProjectTitle = null,
    bool Private = false);

/// <param name="Total">How many there are; the items may be fewer.</param>
public sealed record TodaySection(IReadOnlyList<TodayTask> Items, int Total);

public enum TimelineKind
{
    Deadline,
    Reminder,
}

/// <summary>Something that happens at a time on the day shown.</summary>
public sealed record TimelineItem(
    DateTimeOffset At, TimelineKind Kind, Guid RecordId, string Title, bool Private = false);

/// <summary>A reminder waiting in the queue.</summary>
/// <param name="Status">Of a task, so that it can be completed from the queue.</param>
public sealed record DueReminder(
    Guid ReminderId,
    Guid RecordId,
    string Kind,
    string Title,
    long Revision,
    DateTimeOffset FiredAt,
    TaskState? Status = null,
    bool Private = false);

/// <param name="NextAt">When the queue next changes by itself, if anything is still to come.</param>
public sealed record DueReminders(IReadOnlyList<DueReminder> Items, DateTimeOffset? NextAt = null);

/// <summary>Only what a phone needs to set an alarm: no title and no record.</summary>
public sealed record UpcomingReminder(Guid ReminderId, DateTimeOffset At);

public sealed record UpcomingReminders(IReadOnlyList<UpcomingReminder> Items);

/// <summary>
/// How much fits in the day. Demand is the estimates of the pinned and listed tasks that are not
/// finished; overdue work is counted apart.
/// </summary>
/// <param name="Configured">Working hours have been set.</param>
/// <param name="AvailableMinutes">What is left of the day's hours, less the buffer.</param>
public sealed record TodayCapacity(
    bool Configured,
    int DemandMinutes,
    int Unestimated,
    int OverdueMinutes,
    int OverdueUnestimated,
    int? AvailableMinutes = null);

/// <summary>One day. Today has everything; a future day has no overdue; a past day is what was.</summary>
/// <param name="OfferAgain">Yesterday's commitments that were not finished, on today only.</param>
/// <param name="NextChangeAt">When the answer next changes by itself.</param>
public sealed record TodayView(
    DateOnly Date,
    DateOnly Today,
    string Zone,
    DateTimeOffset GeneratedAt,
    IReadOnlyList<TodayTask> Commitments,
    IReadOnlyList<TodayTask> OfferAgain,
    TodaySection Remaining,
    TodaySection PastDue,
    TodaySection PlannedEarlier,
    TodaySection Completed,
    IReadOnlyList<TimelineItem> Timeline,
    TodayCapacity Capacity,
    int InboxCount,
    IReadOnlyList<DueReminder> Due,
    DateTimeOffset NextChangeAt);

public sealed record WorkingDay(IsoDayOfWeek Day, string Start, string End);

public sealed record WorkingHours(long Revision, int BufferMinutes, IReadOnlyList<WorkingDay> Days);

/// <summary>Reads Today and the reminder queue. Restricted records appear in neither.</summary>
public sealed class TodayQueries
{
    /// <summary>The most listed in a section.</summary>
    private const int SectionLimit = 100;

    /// <summary>The most alarms a phone is given at once.</summary>
    private const int UpcomingLimit = 100;

    private static readonly Duration UpcomingWindow = Duration.FromDays(30);

    private readonly PlanningDbContext database;
    private readonly IRecordReader reader;
    private readonly IOwnerCalendar calendar;
    private readonly IInboxSummary inbox;
    private readonly IClock clock;

    public TodayQueries(
        PlanningDbContext database, IRecordReader reader, IOwnerCalendar calendar, IInboxSummary inbox, IClock clock)
    {
        this.database = database;
        this.reader = reader;
        this.calendar = calendar;
        this.inbox = inbox;
        this.clock = clock;
    }

    public async Task<WorkingHours> HoursAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var week = await database.WorkWeeks.AsNoTracking()
            .SingleOrDefaultAsync(w => w.OwnerId == ownerId, cancellationToken);
        if (week is null)
        {
            return new WorkingHours(0, 0, []);
        }

        return new WorkingHours(week.Revision, week.BufferMinutes,
        [
            .. Enumerable.Range(0, 7).Where(i => week.Starts[i] != StoredWorkWeek.Off).Select(i => new WorkingDay(
                (IsoDayOfWeek)(i + 1), Times.Format(Clock(week.Starts[i])), Times.Format(Clock(week.Ends[i])))),
        ]);
    }

    public async Task<TodayView> ForDayAsync(Guid ownerId, DateOnly? asked, CancellationToken cancellationToken)
    {
        var zone = await calendar.ZoneAsync(cancellationToken);
        var now = clock.GetCurrentInstant();
        var today = now.InZone(zone).Date;
        var date = asked is { } given ? Planner.Date(given, "date")!.Value : today;
        var dayStart = Times.StartOfDay(date, zone);
        var dayEnd = Times.StartOfDay(date.PlusDays(1), zone);
        var past = date < today;

        var pinned = await PinsAsync(ownerId, date, cancellationToken);
        var yesterday = date == today ? await PinsAsync(ownerId, today.PlusDays(-1), cancellationToken) : [];

        // Past days show what was pinned and finished. Other days show what is still to do.
        List<StoredTask> tasks;
        if (past)
        {
            tasks = await database.Tasks.AsNoTracking()
                .Where(t => t.OwnerId == ownerId && t.CompletedAt >= dayStart && t.CompletedAt < dayEnd)
                .ToListAsync(cancellationToken);
        }
        else
        {
            // A time in another zone can fall on a neighbouring day here.
            var from = date.PlusDays(-2);
            var to = date.PlusDays(2);
            var through = today.PlusDays(2);
            var overdue = date == today;
            tasks = await database.Tasks.AsNoTracking()
                .Where(t => t.OwnerId == ownerId && t.State != TaskState.Done && t.State != TaskState.Cancelled
                    && ((t.Due >= from && t.Due <= to) || t.Planned == date
                        || (overdue && (t.Due <= through || t.Planned < date))))
                .ToListAsync(cancellationToken);
        }

        var wanted = pinned.Concat(yesterday).Except(tasks.Select(t => t.EntityId)).Distinct().ToList();
        if (wanted.Count > 0)
        {
            tasks.AddRange(await database.Tasks.AsNoTracking().Where(t => wanted.Contains(t.EntityId))
                .ToListAsync(cancellationToken));
        }

        var shown = await ShownAsync(tasks, ownerId, cancellationToken);
        var commitments = pinned.Where(shown.ContainsKey).Select(id => shown[id])
            .Where(t => t.Task.State != TaskState.Cancelled && t.Record.Kind == PlanningModule.TaskKind).ToList();
        var taken = commitments.Select(t => t.Task.EntityId).ToHashSet();
        var again = yesterday.Where(id => !taken.Contains(id) && shown.ContainsKey(id)).Select(id => shown[id])
            .Where(t => !StateNames.Finished(t.Task.State) && !t.Record.Archived
                && t.Record.Kind == PlanningModule.TaskKind).ToList();

        List<Item> remaining = [];
        List<Item> pastDue = [];
        List<Item> earlier = [];
        List<Item> completed = [];
        foreach (var item in shown.Values.Where(i => !taken.Contains(i.Task.EntityId)))
        {
            var task = item.Task;
            if (item.Record.Archived)
            {
                continue;
            }

            if (past)
            {
                if (task.State == TaskState.Done && task.CompletedAt >= dayStart && task.CompletedAt < dayEnd)
                {
                    completed.Add(item);
                }

                continue;
            }

            if (StateNames.Finished(task.State) || item.OnHold)
            {
                continue;
            }

            var due = DueDay(task, zone);
            if (date == today && (task.DueAt is { } at ? at <= now : due < today))
            {
                pastDue.Add(item);
            }
            else if (due == date || task.Planned == date)
            {
                remaining.Add(item);
            }
            else if (date == today && task.Planned < today)
            {
                earlier.Add(item);
            }
        }

        var open = commitments.Where(t => !StateNames.Finished(t.Task.State)).Concat(remaining).ToList();
        var late = pastDue.Concat(earlier).ToList();
        var reminders = await RemindersAsync(ownerId, zone, now, cancellationToken);
        var queue = date == today ? Queue(reminders, now) : [];

        var timeline = new List<TimelineItem>();
        foreach (var item in commitments.Concat(remaining).Concat(pastDue))
        {
            if (!StateNames.Finished(item.Task.State) && item.Task.DueAt is { } at && at >= dayStart && at < dayEnd)
            {
                timeline.Add(new TimelineItem(
                    at.ToDateTimeOffset(), TimelineKind.Deadline, item.Task.EntityId, item.Record.Title,
                    item.Record.Sensitivity == Sensitivity.Private));
            }
        }

        timeline.AddRange(reminders
            .Where(r => r.State is ReminderState.Pending or ReminderState.Due
                && r.FiresAt >= dayStart && r.FiresAt < dayEnd)
            .Select(r => new TimelineItem(
                r.FiresAt!.Value.ToDateTimeOffset(), TimelineKind.Reminder, r.Record.Id, r.Record.Title,
                r.Record.Sensitivity == Sensitivity.Private)));

        var next = new[] { Times.StartOfDay(today.PlusDays(1), zone) }
            .Concat(reminders.Where(r => r.State == ReminderState.Pending).Select(r => r.FiresAt!.Value))
            .Concat(shown.Values.Where(i => !StateNames.Finished(i.Task.State) && i.Task.DueAt > now)
                .Select(i => i.Task.DueAt!.Value))
            .Min();

        var cards = await CardsAsync(
            [
                .. commitments, .. again, .. Page(Ordered(remaining)), .. Page(OrderedByDue(pastDue)),
                .. Page(OrderedByPlanned(earlier)), .. Page(completed.OrderBy(i => i.Task.CompletedAt)),
            ],
            cancellationToken);
        TodaySection Section(IEnumerable<Item> items, int total) =>
            new([.. Page(items).Select(i => cards[i.Task.EntityId])], total);

        return new TodayView(
            date.ToDateOnly(),
            today.ToDateOnly(),
            zone.Id,
            now.ToDateTimeOffset(),
            [.. commitments.Select(i => cards[i.Task.EntityId])],
            [.. again.Select(i => cards[i.Task.EntityId])],
            Section(Ordered(remaining), remaining.Count),
            Section(OrderedByDue(pastDue), pastDue.Count),
            Section(OrderedByPlanned(earlier), earlier.Count),
            Section(completed.OrderBy(i => i.Task.CompletedAt), completed.Count),
            [.. timeline.OrderBy(t => t.At).ThenBy(t => t.RecordId)],
            await CapacityAsync(ownerId, zone, now, date, past ? [] : open, late, cancellationToken),
            await inbox.OpenCountAsync(ownerId, cancellationToken),
            queue,
            next.ToDateTimeOffset());
    }

    public async Task<DueReminders> DueAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var reminders = await RemindersAsync(
            ownerId, await calendar.ZoneAsync(cancellationToken), now, cancellationToken);
        var next = reminders.Where(r => r.State == ReminderState.Pending).Select(r => r.FiresAt).Min();
        return new DueReminders(Queue(reminders, now), next?.ToDateTimeOffset());
    }

    public async Task<UpcomingReminders> UpcomingAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var reminders = await RemindersAsync(
            ownerId, await calendar.ZoneAsync(cancellationToken), now, cancellationToken);
        return new UpcomingReminders(
        [
            .. reminders.Where(r => r.State == ReminderState.Pending && r.FiresAt <= now + UpcomingWindow)
                .OrderBy(r => r.FiresAt).ThenBy(r => r.Reminder.Id).Take(UpcomingLimit)
                .Select(r => new UpcomingReminder(r.Reminder.Id, r.FiresAt!.Value.ToDateTimeOffset())),
        ]);
    }

    internal static DueTimeInfo? TimeOf(StoredTask? task)
    {
        if (task is not { Due: { } due, DueTime: { } time, DueZone: { } zoneId, DueAt: { } at })
        {
            return null;
        }

        var mapping = DateTimeZoneProviders.Tzdb[zoneId].MapLocal(due.At(time));
        var repeats = mapping.Count == 2;
        return new DueTimeInfo(
            Times.Format(time), zoneId, at.ToDateTimeOffset(), repeats,
            repeats && at != mapping.First().ToInstant());
    }

    private static List<DueReminder> Queue(IReadOnlyList<Reminding> reminders, Instant now) =>
    [
        .. reminders.Where(r => r.State == ReminderState.Due && r.FiresAt <= now)
            .OrderBy(r => r.FiresAt).ThenBy(r => r.Reminder.Id).Take(SectionLimit)
            .Select(r => new DueReminder(
                r.Reminder.Id, r.Record.Id, r.Record.Kind, r.Record.Title, r.Record.Revision,
                r.FiresAt!.Value.ToDateTimeOffset(),
                r.Record.Kind == PlanningModule.TaskKind ? r.Task?.State : null,
                r.Record.Sensitivity == Sensitivity.Private)),
    ];

    /// <summary>The day a task is due on where the owner is.</summary>
    private static LocalDate? DueDay(StoredTask task, DateTimeZone zone) =>
        task.DueAt is { } at ? at.InZone(zone).Date : task.Due;

    private static LocalTime Clock(int minutes) => new(minutes / 60, minutes % 60);

    private static IEnumerable<Item> Page(IEnumerable<Item> items) => items.Take(SectionLimit);

    /// <summary>By priority, then estimate, then planned date, with blanks last.</summary>
    private static IOrderedEnumerable<Item> Ordered(IEnumerable<Item> items) => items
        .OrderBy(i => i.Task.Priority ?? int.MaxValue)
        .ThenBy(i => i.Task.EstimateMinutes ?? int.MaxValue)
        .ThenBy(i => i.Task.Planned ?? LocalDate.MaxIsoValue)
        .ThenBy(i => i.Task.EntityId);

    private static IOrderedEnumerable<Item> OrderedByDue(IEnumerable<Item> items) => items
        .OrderBy(i => i.Task.Due)
        .ThenBy(i => i.Task.DueAt ?? Instant.MaxValue)
        .ThenBy(i => i.Task.Priority ?? int.MaxValue)
        .ThenBy(i => i.Task.EntityId);

    private static IOrderedEnumerable<Item> OrderedByPlanned(IEnumerable<Item> items) => items
        .OrderBy(i => i.Task.Planned)
        .ThenBy(i => i.Task.Priority ?? int.MaxValue)
        .ThenBy(i => i.Task.EntityId);

    private Task<List<Guid>> PinsAsync(Guid ownerId, LocalDate date, CancellationToken cancellationToken) =>
        database.Commitments.AsNoTracking().Where(c => c.OwnerId == ownerId && c.Date == date)
            .OrderBy(c => c.Slot).Select(c => c.RecordId).ToListAsync(cancellationToken);

    /// <summary>
    /// The tasks and dated captures that may be shown, with their record and project. A note that
    /// was once a task keeps its row and is left out.
    /// </summary>
    private async Task<Dictionary<Guid, Item>> ShownAsync(
        List<StoredTask> tasks, Guid ownerId, CancellationToken cancellationToken)
    {
        var records = (await reader.ReadAsync([.. tasks.Select(t => t.EntityId)], ownerId, cancellationToken))
            .Where(r => !r.Trashed && r.Sensitivity != Sensitivity.Restricted
                && r.Kind is PlanningModule.TaskKind or PlanningModule.CaptureKind)
            .ToDictionary(r => r.Id);
        var ids = records.Keys.ToArray();
        var places = await (
                from item in database.ProjectItems
                join project in database.Projects on item.ProjectId equals project.EntityId
                where ids.Contains(item.RecordId)
                select new { item.RecordId, item.ProjectId, project.State })
            .ToDictionaryAsync(p => p.RecordId, cancellationToken);
        return tasks.Where(t => records.ContainsKey(t.EntityId)).ToDictionary(t => t.EntityId, t =>
        {
            var place = places.GetValueOrDefault(t.EntityId);
            return new Item(t, records[t.EntityId], place?.ProjectId, place?.State == ProjectState.OnHold);
        });
    }

    private async Task<Dictionary<Guid, TodayTask>> CardsAsync(
        List<Item> items, CancellationToken cancellationToken)
    {
        var ids = items.Select(i => i.Task.EntityId).Distinct().ToArray();
        var steps = await database.ChecklistItems.Where(i => ids.Contains(i.EntityId)).GroupBy(i => i.EntityId)
            .Select(g => new { g.Key, Total = g.Count(), Done = g.Count(i => i.Done) })
            .ToDictionaryAsync(i => i.Key, cancellationToken);
        var projectIds = items.Select(i => i.ProjectId).OfType<Guid>().Distinct().ToArray();
        var projects = projectIds.Length == 0
            ? []
            : (await reader.ReadAsync(projectIds, items[0].OwnerId, cancellationToken))
                .Where(r => !r.Trashed && r.Sensitivity != Sensitivity.Restricted)
                .ToDictionary(r => r.Id, r => r.Title);
        return items.DistinctBy(i => i.Task.EntityId).ToDictionary(i => i.Task.EntityId, i =>
        {
            var task = i.Task;
            var checklist = steps.GetValueOrDefault(task.EntityId);
            var title = i.ProjectId is { } project ? projects.GetValueOrDefault(project) : null;
            return new TodayTask(
                task.EntityId, i.Record.Kind, i.Record.Title, i.Record.Revision, task.State, checklist?.Done ?? 0,
                checklist?.Total ?? 0, task.Priority, task.EstimateMinutes, task.Due?.ToDateOnly(), TimeOf(task),
                task.Planned?.ToDateOnly(), task.WaitingReason, title is null ? null : i.ProjectId, title,
                i.Record.Sensitivity == Sensitivity.Private);
        });
    }

    private async Task<TodayCapacity> CapacityAsync(
        Guid ownerId, DateTimeZone zone, Instant now, LocalDate date, List<Item> open, List<Item> late,
        CancellationToken cancellationToken)
    {
        var week = await database.WorkWeeks.AsNoTracking()
            .SingleOrDefaultAsync(w => w.OwnerId == ownerId, cancellationToken);
        int? available = null;
        if (week is not null)
        {
            var day = (int)date.DayOfWeek - 1;
            var minutes = 0;
            if (week.Starts[day] != StoredWorkWeek.Off)
            {
                // As instants, so a day the clocks change has its real length.
                var start = Times.Lenient(date.At(Clock(week.Starts[day])), zone);
                var end = Times.Lenient(date.At(Clock(week.Ends[day])), zone);
                var from = Instant.Max(start, now);
                if (end > from)
                {
                    minutes = (int)(end - from).TotalMinutes;
                }
            }

            available = Math.Max(0, minutes - week.BufferMinutes);
        }

        return new TodayCapacity(
            week is not null,
            open.Sum(i => i.Task.EstimateMinutes ?? 0),
            open.Count(i => i.Task.EstimateMinutes is null),
            late.Sum(i => i.Task.EstimateMinutes ?? 0),
            late.Count(i => i.Task.EstimateMinutes is null),
            available);
    }

    /// <summary>Every reminder with where it stands.</summary>
    private async Task<IReadOnlyList<Reminding>> RemindersAsync(
        Guid ownerId, DateTimeZone zone, Instant now, CancellationToken cancellationToken)
    {
        var reminders = await database.Reminders.AsNoTracking().Where(r => r.OwnerId == ownerId)
            .ToListAsync(cancellationToken);
        if (reminders.Count == 0)
        {
            return [];
        }

        var ids = reminders.Select(r => r.RecordId).Distinct().ToArray();
        var records = (await reader.ReadAsync(ids, ownerId, cancellationToken)).ToDictionary(r => r.Id);
        var tasks = await database.Tasks.AsNoTracking().Where(t => ids.Contains(t.EntityId))
            .ToDictionaryAsync(t => t.EntityId, cancellationToken);
        var closed = (await database.Projects.AsNoTracking()
                .Where(p => ids.Contains(p.EntityId)
                    && (p.State == ProjectState.Completed || p.State == ProjectState.Cancelled))
                .Select(p => p.EntityId).ToListAsync(cancellationToken))
            .ToHashSet();

        List<Reminding> result = [];
        foreach (var reminder in reminders)
        {
            if (!records.TryGetValue(reminder.RecordId, out var record)
                || record.Sensitivity == Sensitivity.Restricted)
            {
                continue;
            }

            // A row outlives a task turned back into a capture or note.
            var task = record.Kind is PlanningModule.TaskKind or PlanningModule.CaptureKind
                ? tasks.GetValueOrDefault(record.Id)
                : null;
            var fires = ReminderRules.FiresAt(reminder, ReminderRules.SetFor(reminder, task, zone));
            var silenced = ReminderRules.Silenced(record, task, closed.Contains(record.Id));
            result.Add(new Reminding(
                reminder, record, task, fires, ReminderRules.State(reminder, fires, silenced, now)));
        }

        return result;
    }

    private sealed record Item(StoredTask Task, RecordHeader Record, Guid? ProjectId, bool OnHold)
    {
        public Guid OwnerId => Task.OwnerId;
    }

    private sealed record Reminding(
        StoredReminder Reminder, RecordHeader Record, StoredTask? Task, Instant? FiresAt, ReminderState State);
}
