using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>A due date, with the time and zone where it has one.</summary>
internal readonly record struct DueChoice(LocalDate? Date, LocalTime? Time, string? Zone, Instant? At)
{
    public static async Task<DueChoice> ReadAsync(
        IOwnerCalendar calendar, DateOnly? due, string? time, string? zone, bool later,
        CancellationToken cancellationToken)
    {
        var date = Planner.Date(due, "due");
        if (time is null)
        {
            return zone is null && !later
                ? new DueChoice(date, null, null, null)
                : throw RequestRefusedException.Field("dueTime", "time.required");
        }

        if (date is not { } day)
        {
            throw RequestRefusedException.Field("due", "date.required");
        }

        var chosen = Times.Zone(zone, await calendar.ZoneAsync(cancellationToken), "dueZone");
        var clock = Times.Parse(time, "dueTime");
        return new DueChoice(date, clock, chosen.Id, Times.Resolve(day, clock, chosen, later).At);
    }
}

/// <summary>The rules the task and project commands share.</summary>
internal sealed class Planner(
    PlanningDbContext database,
    IRecordRegistry records,
    IRecordReader reader,
    IChangeNotices notices,
    IRecordProtection protection,
    ProtectedAccess access,
    IClock clock)
{
    /// <summary>Between items, so that a new one can go last without moving the others.</summary>
    private const int Step = 1;

    public static Guid Subject(CommandEnvelope command) =>
        command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");

    public static long Expected(CommandEnvelope command) =>
        command.ExpectedRevision ?? throw RequestRefusedException.Field("expectedRevision", "revision.required");

    public static void RequireRevision(RecordHeader record, long expected)
    {
        if (record.Revision != expected)
        {
            throw RequestRefusedException.RevisionConflict(record.Id, record.Revision);
        }
    }

    public static void RequireNotTrashed(RecordHeader record)
    {
        if (record.Trashed)
        {
            throw new RequestRefusedException("record.trashed", FailureKind.Conflict);
        }
    }

    public static LocalDate? Date(DateOnly? date, string field) => date switch
    {
        null => null,
        { Year: >= 1900 and <= 9000 } value => LocalDate.FromDateOnly(value),
        _ => throw RequestRefusedException.Field(field, "date.invalid"),
    };

    public static int? Priority(int? priority) => priority is null or >= 1 and <= 4
        ? priority
        : throw RequestRefusedException.Field("priority", "priority.invalid");

    public static int? Estimate(int? minutes) => minutes is null or >= 0 and <= StoredTask.LargestEstimate
        ? minutes
        : throw RequestRefusedException.Field("estimateMinutes", "estimate.invalid");

    /// <summary>A line of the owner's words: trimmed, and no longer than the column.</summary>
    public static string Text(string? value, int length, string field)
    {
        var text = value?.Trim() ?? string.Empty;
        if (text.Length > length)
        {
            throw RequestRefusedException.Field(field, "text.too_long");
        }

        // PostgreSQL text cannot hold it.
        return text.Contains('\0', StringComparison.Ordinal)
            ? throw RequestRefusedException.Field(field, "text.invalid")
            : text;
    }

    /// <summary>
    /// Held by every command that changes what belongs to a project or what state it is in, so that
    /// one cannot add to a project while another closes it.
    /// </summary>
    public Task SerializeAsync(CancellationToken cancellationToken) =>
        database.Database.ExecuteSqlRawAsync(
            "SELECT pg_advisory_xact_lock(hashtextextended('planning-projects', 0))", cancellationToken);

    /// <summary>The task of a record that is one, held until the transaction ends.</summary>
    public async Task<(RecordHeader Record, StoredTask Task)> HoldTaskAsync(
        Guid id, CommandContext context, CancellationToken cancellationToken)
    {
        var record = await records.HoldAsync(id, context, cancellationToken);
        if (record.Kind != PlanningModule.TaskKind)
        {
            throw new RequestRefusedException("record.not_task", FailureKind.Conflict);
        }

        var task = await database.Tasks.SingleOrDefaultAsync(t => t.EntityId == id, cancellationToken)
            ?? throw new InvalidOperationException("A task has no task row.");
        return (record, task);
    }

    public async Task<(RecordHeader Record, StoredProject Project)> HoldProjectAsync(
        Guid id, CommandContext context, CancellationToken cancellationToken)
    {
        var record = await records.HoldAsync(id, context, cancellationToken);
        var project = record.Kind == PlanningModule.ProjectKind
            ? await database.Projects.SingleOrDefaultAsync(p => p.EntityId == id, cancellationToken)
            : null;
        return project is null
            ? throw new RequestRefusedException("record.not_project", FailureKind.Conflict)
            : (record, project);
    }

    /// <summary>Whether something new may join the project: it is there, and not closed or put away.</summary>
    /// <param name="filing">
    /// A new capture, which may be filed under a protected project that is not open.
    /// </param>
    public async Task<bool> AcceptsAsync(
        Guid projectId, CommandContext context, CancellationToken cancellationToken, bool filing = false)
    {
        var found = await reader.ReadAsync([projectId], context.ActorId, cancellationToken);
        if (found.Count == 0 || found[0].Kind != PlanningModule.ProjectKind
            || !(filing || access.Shows(found[0].Sensitivity)))
        {
            return false;
        }

        var record = filing
            ? await records.HoldForFilingAsync(projectId, context, cancellationToken)
            : await records.HoldAsync(projectId, context, cancellationToken);
        var project = await database.Projects.SingleOrDefaultAsync(p => p.EntityId == projectId, cancellationToken);
        return project is not null && !record.Archived && !record.Trashed && !StateNames.Closed(project.State);
    }

    /// <summary>
    /// Puts a held record in a project, at the end, or takes it out of the one it is in. The caller
    /// records the change to the record itself.
    /// </summary>
    /// <returns>The projects whose contents changed.</returns>
    public async Task<IReadOnlyList<Guid>> PlaceAsync(
        Guid recordId, Guid? projectId, CommandContext context, CancellationToken cancellationToken)
    {
        var item = await database.ProjectItems.SingleOrDefaultAsync(i => i.RecordId == recordId, cancellationToken);
        if (item?.ProjectId == projectId)
        {
            return [];
        }

        List<Guid> changed = [];
        if (item is not null)
        {
            changed.Add(item.ProjectId);
        }

        if (projectId is not { } target)
        {
            database.ProjectItems.Remove(item!);
        }
        else
        {
            var last = await database.ProjectItems.Where(i => i.ProjectId == target)
                .Select(i => (int?)i.Position).MaxAsync(cancellationToken);
            var local = database.ProjectItems.Local.Where(i => i.ProjectId == target)
                .Select(i => (int?)i.Position).Max();
            var position = Math.Max(last ?? -Step, local ?? -Step) + Step;
            if (item is null)
            {
                database.ProjectItems.Add(new StoredProjectItem
                {
                    RecordId = recordId,
                    OwnerId = context.ActorId,
                    ProjectId = target,
                    Position = position,
                });
            }
            else
            {
                item.ProjectId = target;
                item.Position = position;
            }

            changed.Add(target);
        }

        await database.SaveChangesAsync(cancellationToken);

        // What a protected project holds is protected while it is in it.
        await protection.RefreshAsync(recordId, context.ActorId, cancellationToken);
        return changed;
    }

    /// <summary>Their counts and lists changed, though the projects did not.</summary>
    public async Task AnnounceAsync(IEnumerable<Guid> projects, CancellationToken cancellationToken)
    {
        foreach (var id in projects.Distinct())
        {
            await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Record, id), cancellationToken);
        }
    }

    public Task<Guid?> ProjectOfAsync(Guid recordId, CancellationToken cancellationToken) =>
        database.ProjectItems.Where(i => i.RecordId == recordId).Select(i => (Guid?)i.ProjectId)
            .SingleOrDefaultAsync(cancellationToken);

    /// <summary>
    /// The unfinished tasks of a project that are neither archived nor trashed, in order of ID, so
    /// that they can be held one after another. Protected ones that are not open are left out, and
    /// so left alone.
    /// </summary>
    public async Task<IReadOnlyList<Guid>> OpenTasksAsync(
        Guid projectId, Guid ownerId, CancellationToken cancellationToken)
    {
        var ids = await (
                from item in database.ProjectItems
                join task in database.Tasks on item.RecordId equals task.EntityId
                where item.ProjectId == projectId && task.State != TaskState.Done && task.State != TaskState.Cancelled
                select item.RecordId)
            .ToListAsync(cancellationToken);
        if (ids.Count == 0)
        {
            return [];
        }

        var live = await reader.ReadAsync(ids, ownerId, cancellationToken);
        return
        [
            .. live.Where(r => r.Kind == PlanningModule.TaskKind && !r.Archived && !r.Trashed
                    && access.Shows(r.Sensitivity))
                .Select(r => r.Id).Order(),
        ];
    }

    /// <summary>Whether a task has checklist items that are not ticked.</summary>
    public Task<bool> UnfinishedAsync(IReadOnlyCollection<Guid> tasks, CancellationToken cancellationToken) =>
        database.ChecklistItems.AnyAsync(i => tasks.Contains(i.EntityId) && !i.Done, cancellationToken);

    /// <summary>Moves a task to a state and keeps the log. It does not check whether it may.</summary>
    public void Enter(StoredTask task, TaskState state, string? reason, Instant? completedAt)
    {
        if (task.State != state)
        {
            Log(task.EntityId, task.OwnerId, StateNames.Of(task.State), StateNames.Of(state),
                StateNames.Finished(task.State));
        }

        task.State = state;
        task.WaitingReason = state == TaskState.Waiting ? reason : null;
        task.CompletedAt = state == TaskState.Done ? completedAt ?? clock.GetCurrentInstant() : null;
    }

    public void Log(Guid id, Guid ownerId, string from, string to, bool correction) =>
        database.StatusChanges.Add(new StoredStatusChange
        {
            Id = Guid.CreateVersion7(),
            EntityId = id,
            OwnerId = ownerId,
            FromState = from,
            ToState = to,
            Correction = correction,
            At = clock.GetCurrentInstant(),
        });

    public static string ReasonRequired(string? reason)
    {
        var text = Text(reason, StoredTask.ReasonLength, "waitingReason");
        return text.Length > 0
            ? text
            : throw RequestRefusedException.Field("waitingReason", "task.reason_required");
    }
}
