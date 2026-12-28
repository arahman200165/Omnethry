using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

public sealed record ChecklistItemInfo(Guid Id, string Text, bool Done);

public sealed record TaskInfo(
    TaskState Status,
    IReadOnlyList<ChecklistItemInfo> Checklist,
    int? Priority = null,
    int? EstimateMinutes = null,
    DateOnly? Planned = null,
    string? WaitingReason = null,
    DateTimeOffset? CompletedAt = null);

/// <param name="Open">Open and doing together.</param>
public sealed record ProjectCounts(int Open, int Waiting, int Done, int Cancelled);

public sealed record ProjectInfo(
    ProjectState Status, string Outcome, ProjectCounts Counts, DateOnly? TargetDate = null);

/// <param name="Closed">It takes nothing new: completed, cancelled, archived or trashed.</param>
public sealed record ProjectRef(Guid Id, string Title, ProjectState Status, bool Closed);

/// <summary>A reminder of one record, as its page shows it.</summary>
/// <param name="Date">Set with the time and zone where it is at a set time.</param>
/// <param name="DaysBefore">Set with the minutes where it counts back from the due date.</param>
/// <param name="FiresAt">None when it counts from a due date the record no longer has.</param>
public sealed record ReminderInfo(
    Guid Id,
    ReminderState State,
    DateTimeOffset? FiresAt = null,
    DateOnly? Date = null,
    string? Time = null,
    string? Zone = null,
    int? DaysBefore = null,
    int? MinutesBefore = null);

/// <summary>What planning knows about one record.</summary>
/// <param name="Due">Of a task, or of a capture that was given one.</param>
/// <param name="PinnedOn">The days from today on that the task is committed to.</param>
public sealed record RecordPlanning(
    IReadOnlyList<ReminderInfo> Reminders,
    IReadOnlyList<DateOnly> PinnedOn,
    ProjectRef? Project = null,
    DateOnly? Due = null,
    DueTimeInfo? DueTime = null,
    TaskInfo? Task = null,
    ProjectInfo? Contents = null);

public sealed record ProjectSummary(
    Guid Id,
    string Title,
    ProjectState Status,
    long Revision,
    bool Archived,
    int OpenCount,
    int WaitingCount,
    DateOnly? TargetDate = null,
    Sensitivity Sensitivity = Sensitivity.Ordinary);

public sealed record ProjectList(IReadOnlyList<ProjectSummary> Items);

public sealed record ProjectMember(
    Guid Id,
    string Kind,
    string Title,
    long Revision,
    bool Archived,
    TaskState? Status = null,
    int? Priority = null,
    int? EstimateMinutes = null,
    DateOnly? Due = null,
    DateOnly? Planned = null,
    string? WaitingReason = null,
    int ChecklistDone = 0,
    int ChecklistTotal = 0,
    Sensitivity Sensitivity = Sensitivity.Ordinary);

/// <summary>Everything in a project that is not trashed, in its order.</summary>
public sealed record ProjectMembers(IReadOnlyList<ProjectMember> Items);

/// <summary>Reads planning for its owner. Titles and lifecycles come from the records' owner.</summary>
public sealed class PlanningQueries
{
    private readonly PlanningDbContext database;
    private readonly IRecordReader reader;
    private readonly IOwnerCalendar calendar;
    private readonly IClock clock;
    private readonly ProtectedAccess access;

    public PlanningQueries(
        PlanningDbContext database, IRecordReader reader, IOwnerCalendar calendar, IClock clock,
        ProtectedAccess access)
    {
        this.access = access;
        this.database = database;
        this.reader = reader;
        this.calendar = calendar;
        this.clock = clock;
    }

    public async Task<RecordPlanning> ForRecordAsync(Guid id, Guid ownerId, CancellationToken cancellationToken)
    {
        var record = await RequireAsync(id, ownerId, cancellationToken);
        var task = await database.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.EntityId == id, cancellationToken);
        var projectId = await database.ProjectItems.Where(i => i.RecordId == id).Select(i => (Guid?)i.ProjectId)
            .SingleOrDefaultAsync(cancellationToken);
        ProjectRef? project = null;
        if (projectId is { } its
            && (await reader.ReadAsync([its], ownerId, cancellationToken)).SingleOrDefault() is { } held
            && access.Shows(held.Sensitivity))
        {
            var state = await database.Projects.Where(p => p.EntityId == its).Select(p => p.State)
                .SingleAsync(cancellationToken);
            project = new ProjectRef(
                its, held.Title, state, held.Archived || held.Trashed || StateNames.Closed(state));
        }

        TaskInfo? info = null;
        if (record.Kind == PlanningModule.TaskKind && task is not null)
        {
            var items = await database.ChecklistItems.AsNoTracking().Where(i => i.EntityId == id)
                .OrderBy(i => i.Position).Select(i => new ChecklistItemInfo(i.Id, i.Text, i.Done))
                .ToListAsync(cancellationToken);
            info = new TaskInfo(
                task.State, items, task.Priority, task.EstimateMinutes, task.Planned?.ToDateOnly(),
                task.WaitingReason, task.CompletedAt?.ToDateTimeOffset());
        }

        ProjectInfo? contents = null;
        if (record.Kind == PlanningModule.ProjectKind)
        {
            var own = await database.Projects.AsNoTracking().SingleAsync(p => p.EntityId == id, cancellationToken);
            var counts = await CountsAsync([id], ownerId, cancellationToken);
            contents = new ProjectInfo(
                own.State, own.Outcome, counts.GetValueOrDefault(id) ?? new ProjectCounts(0, 0, 0, 0),
                own.TargetDate?.ToDateOnly());
        }

        // A note has no due date, even if it was once a task that had one.
        var dated = record.Kind is PlanningModule.TaskKind or PlanningModule.CaptureKind ? task : null;
        var zone = await calendar.ZoneAsync(cancellationToken);
        var today = clock.GetCurrentInstant().InZone(zone).Date;
        var pinned = await database.Commitments.AsNoTracking().Where(c => c.RecordId == id && c.Date >= today)
            .OrderBy(c => c.Date).Select(c => c.Date).ToListAsync(cancellationToken);
        return new RecordPlanning(
            await RemindersAsync(record, dated, contents, zone, cancellationToken),
            [.. pinned.Select(d => d.ToDateOnly())],
            project,
            dated?.Due?.ToDateOnly(),
            TodayQueries.TimeOf(dated),
            info,
            contents);
    }

    private async Task<IReadOnlyList<ReminderInfo>> RemindersAsync(
        RecordHeader record, StoredTask? dated, ProjectInfo? contents, DateTimeZone zone,
        CancellationToken cancellationToken)
    {
        var reminders = await database.Reminders.AsNoTracking().Where(r => r.RecordId == record.Id)
            .ToListAsync(cancellationToken);
        var now = clock.GetCurrentInstant();
        var silenced = record.Sensitivity == Sensitivity.Restricted || ReminderRules.Silenced(
            record, dated, contents is not null && StateNames.Closed(contents.Status));
        return
        [
            .. reminders
                .Select(r => (Reminder: r, At: ReminderRules.FiresAt(r, ReminderRules.SetFor(r, dated, zone))))
                .OrderBy(r => r.At ?? Instant.MaxValue).ThenBy(r => r.Reminder.Id)
                .Select(r => new ReminderInfo(
                    r.Reminder.Id,
                    ReminderRules.State(r.Reminder, r.At, silenced, now),
                    r.At?.ToDateTimeOffset(),
                    r.Reminder.AtDate?.ToDateOnly(),
                    r.Reminder.AtTime is { } time ? Times.Format(time) : null,
                    r.Reminder.AtZone,
                    r.Reminder.DaysBefore,
                    r.Reminder.MinutesBefore)),
        ];
    }

    /// <summary>Every project that is not trashed, by title.</summary>
    public async Task<ProjectList> ProjectsAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var projects = await database.Projects.AsNoTracking().Where(p => p.OwnerId == ownerId)
            .ToDictionaryAsync(p => p.EntityId, cancellationToken);
        var records = await reader.ReadAsync([.. projects.Keys], ownerId, cancellationToken);
        var counts = await CountsAsync([.. projects.Keys], ownerId, cancellationToken);
        return new ProjectList(
        [
            .. records.Where(r => !r.Trashed && r.Kind == PlanningModule.ProjectKind && access.Shows(r.Sensitivity))
                .OrderBy(r => r.Title, StringComparer.CurrentCultureIgnoreCase).ThenBy(r => r.Id)
                .Select(r =>
                {
                    var project = projects[r.Id];
                    var held = counts.GetValueOrDefault(r.Id);
                    return new ProjectSummary(
                        r.Id, r.Title, project.State, r.Revision, r.Archived, held?.Open ?? 0, held?.Waiting ?? 0,
                        project.TargetDate?.ToDateOnly(), r.Sensitivity);
                }),
        ]);
    }

    public async Task<ProjectMembers> MembersAsync(Guid projectId, Guid ownerId, CancellationToken cancellationToken)
    {
        var record = await RequireAsync(projectId, ownerId, cancellationToken);
        if (record.Kind != PlanningModule.ProjectKind)
        {
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }

        var ids = await database.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId)
            .OrderBy(i => i.Position).ThenBy(i => i.RecordId).Select(i => i.RecordId)
            .ToListAsync(cancellationToken);
        var records = (await reader.ReadAsync(ids, ownerId, cancellationToken)).ToDictionary(r => r.Id);
        var tasks = await database.Tasks.AsNoTracking().Where(t => ids.Contains(t.EntityId))
            .ToDictionaryAsync(t => t.EntityId, cancellationToken);
        var items = (await database.ChecklistItems.Where(i => ids.Contains(i.EntityId))
                .GroupBy(i => i.EntityId)
                .Select(g => new { g.Key, Total = g.Count(), Done = g.Count(i => i.Done) })
                .ToListAsync(cancellationToken))
            .ToDictionary(i => i.Key);

        List<ProjectMember> members = [];
        foreach (var id in ids)
        {
            if (!records.TryGetValue(id, out var found) || found.Trashed || !access.Shows(found.Sensitivity))
            {
                continue;
            }

            var task = found.Kind == PlanningModule.TaskKind ? tasks.GetValueOrDefault(id) : null;
            var due = found.Kind == PlanningModule.CaptureKind ? tasks.GetValueOrDefault(id)?.Due : task?.Due;
            members.Add(new ProjectMember(
                id, found.Kind, found.Title, found.Revision, found.Archived, task?.State, task?.Priority,
                task?.EstimateMinutes, due?.ToDateOnly(), task?.Planned?.ToDateOnly(), task?.WaitingReason,
                task is null ? 0 : items.GetValueOrDefault(id)?.Done ?? 0,
                task is null ? 0 : items.GetValueOrDefault(id)?.Total ?? 0, found.Sensitivity));
        }

        return new ProjectMembers(members);
    }

    private async Task<RecordHeader> RequireAsync(Guid id, Guid ownerId, CancellationToken cancellationToken) =>
        (await reader.ReadAsync([id], ownerId, cancellationToken)).SingleOrDefault() is { } found
        && access.Shows(found.Sensitivity)
            ? found
            : throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

    /// <summary>The tasks of each project by state, without those archived or trashed.</summary>
    private async Task<Dictionary<Guid, ProjectCounts>> CountsAsync(
        Guid[] projects, Guid ownerId, CancellationToken cancellationToken)
    {
        var rows = await (
                from item in database.ProjectItems
                join task in database.Tasks on item.RecordId equals task.EntityId
                where projects.Contains(item.ProjectId)
                select new { item.ProjectId, item.RecordId, task.State })
            .ToListAsync(cancellationToken);
        var live = (await reader.ReadAsync([.. rows.Select(r => r.RecordId)], ownerId, cancellationToken))
            .Where(r => r.Kind == PlanningModule.TaskKind && !r.Archived && !r.Trashed && access.Shows(r.Sensitivity))
            .Select(r => r.Id).ToHashSet();
        return rows.Where(r => live.Contains(r.RecordId)).GroupBy(r => r.ProjectId).ToDictionary(
            g => g.Key,
            g => new ProjectCounts(
                g.Count(r => r.State is TaskState.Open or TaskState.Doing),
                g.Count(r => r.State == TaskState.Waiting),
                g.Count(r => r.State == TaskState.Done),
                g.Count(r => r.State == TaskState.Cancelled)));
    }
}
