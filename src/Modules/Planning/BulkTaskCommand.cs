using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

internal enum BulkTaskAction
{
    Project,
    Status,
    Priority,
    Planned,
}

/// <param name="Revision">The revision the owner saw when choosing it.</param>
/// <param name="ProjectId">This and what follows are what to put back, when undoing.</param>
internal sealed record BulkTaskItem(
    Guid Id,
    long Revision,
    Guid? ProjectId = null,
    TaskState? Status = null,
    string? WaitingReason = null,
    int? Priority = null,
    DateOnly? Planned = null);

/// <param name="Undo">
/// Each item then says what it was before, and a finished task may change, as a correction.
/// </param>
internal sealed record BulkTaskPayload(
    BulkTaskAction Action,
    IReadOnlyList<BulkTaskItem> Items,
    Guid? ProjectId = null,
    TaskState? Status = null,
    string? WaitingReason = null,
    int? Priority = null,
    DateOnly? Planned = null,
    bool ConfirmUnfinished = false,
    bool Undo = false);

/// <summary>
/// One planning change to up to a hundred records, in one transaction. A record that changed since
/// it was chosen is left alone and reported; the others are still changed.
/// </summary>
internal sealed class BulkTasks(
    PlanningDbContext database, Planner planner, IRecordRegistry records, IRecordReader reader,
    ReminderBook reminders,
    ProtectedAccess access) : ICommandHandler
{
    public const string Name = "task.bulk";

    public const int Limit = 100;

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<BulkTaskPayload>();
        if (payload.Items.Count is 0 or > Limit || payload.Items.Any(i => i is null))
        {
            throw RequestRefusedException.Field("items", "items.count");
        }

        var ids = payload.Items.Select(i => i.Id).Distinct().ToArray();
        if (ids.Length != payload.Items.Count)
        {
            throw RequestRefusedException.Field("items", "items.repeated");
        }

        await planner.SerializeAsync(cancellationToken);
        if (payload is { Action: BulkTaskAction.Project, Undo: false, ProjectId: { } chosen }
            && !await planner.AcceptsAsync(chosen, context, cancellationToken))
        {
            throw new RequestRefusedException("project.closed", FailureKind.Conflict);
        }

        // Held in one order, so that two bulk commands cannot wait on each other.
        var existing = (await reader.ReadAsync(ids, context.ActorId, cancellationToken))
            .Where(r => access.Shows(r.Sensitivity)).Select(r => r.Id).Order();
        var found = new Dictionary<Guid, RecordHeader>();
        foreach (var id in existing)
        {
            found[id] = await records.HoldAsync(id, context, cancellationToken);
        }

        var tasks = await database.Tasks.Where(t => ids.Contains(t.EntityId))
            .ToDictionaryAsync(t => t.EntityId, cancellationToken);
        if (!payload.ConfirmUnfinished && !payload.Undo
            && payload is { Action: BulkTaskAction.Status, Status: TaskState.Done }
            && await planner.UnfinishedAsync(
                [.. tasks.Values.Where(t => !StateNames.Finished(t.State)).Select(t => t.EntityId)],
                cancellationToken))
        {
            throw new RequestRefusedException("task.items_unfinished", FailureKind.Conflict);
        }

        var outcomes = new List<CommandItem>();
        HashSet<Guid> projects = [];
        foreach (var item in payload.Items)
        {
            if (!found.TryGetValue(item.Id, out var record))
            {
                outcomes.Add(new CommandItem(item.Id, ItemOutcome.Missing));
                continue;
            }

            var (outcome, apply, field, target) = await PlanAsync(
                payload, item, record, tasks.GetValueOrDefault(item.Id), context, cancellationToken);
            if (outcome == ItemOutcome.Changed && (record.Revision != item.Revision || record.Trashed))
            {
                outcome = ItemOutcome.Conflict;
            }

            if (outcome != ItemOutcome.Changed)
            {
                outcomes.Add(new CommandItem(item.Id, outcome, record.Revision));
                continue;
            }

            var before = await planner.ProjectOfAsync(item.Id, cancellationToken);
            if (before is { } held)
            {
                projects.Add(held);
            }

            var wasFinished = tasks.GetValueOrDefault(item.Id) is { } was && StateNames.Finished(was.State);
            await apply!();
            await database.SaveChangesAsync(cancellationToken);
            if (wasFinished && !StateNames.Finished(tasks[item.Id].State))
            {
                await reminders.BroughtBackAsync(item.Id, cancellationToken);
            }
            var revision = await records.TouchAsync(
                item.Id, new RecordChange(null, [field]) { References = target is { } to ? [to] : [] },
                cancellationToken);
            outcomes.Add(new CommandItem(
                item.Id, ItemOutcome.Changed, revision,
                PreviousContainerId: payload.Action == BulkTaskAction.Project ? before : null));
        }

        await planner.AnnounceAsync(projects, cancellationToken);
        return new CommandResult(Items: outcomes);
    }

    /// <summary>What would happen to one record, and how.</summary>
    private async Task<(ItemOutcome Outcome, Func<Task>? Apply, string Field, Guid? Target)> PlanAsync(
        BulkTaskPayload payload, BulkTaskItem item, RecordHeader record, StoredTask? task, CommandContext context,
        CancellationToken cancellationToken)
    {
        if (payload.Action == BulkTaskAction.Project)
        {
            var target = payload.Undo ? item.ProjectId : payload.ProjectId;
            if (record.Kind == PlanningModule.ProjectKind)
            {
                return (ItemOutcome.Refused, null, string.Empty, null);
            }

            if (await planner.ProjectOfAsync(item.Id, cancellationToken) == target)
            {
                return (ItemOutcome.Unchanged, null, string.Empty, null);
            }

            if (payload.Undo && target is { } back && !await planner.AcceptsAsync(back, context, cancellationToken))
            {
                return (ItemOutcome.Refused, null, string.Empty, null);
            }

            return (ItemOutcome.Changed,
                async () =>
                {
                    var changed = await planner.PlaceAsync(item.Id, target, context, cancellationToken);
                    await planner.AnnounceAsync(changed, cancellationToken);
                },
                "project", target);
        }

        // Everything else is only for tasks.
        if (record.Kind != PlanningModule.TaskKind || task is null)
        {
            return (ItemOutcome.Refused, null, string.Empty, null);
        }

        Func<Task> Set(Action change) => () =>
        {
            change();
            return Task.CompletedTask;
        };

        if (payload.Action == BulkTaskAction.Priority)
        {
            var priority = Planner.Priority(payload.Undo ? item.Priority : payload.Priority);
            return task.Priority == priority
                ? (ItemOutcome.Unchanged, null, string.Empty, null)
                : (ItemOutcome.Changed, Set(() => task.Priority = priority), "priority", null);
        }

        if (payload.Action == BulkTaskAction.Planned)
        {
            var planned = Planner.Date(payload.Undo ? item.Planned : payload.Planned, "planned");
            return task.Planned == planned
                ? (ItemOutcome.Unchanged, null, string.Empty, null)
                : (ItemOutcome.Changed, Set(() => task.Planned = planned), "planned", null);
        }

        var state = (payload.Undo ? item.Status : payload.Status)
            ?? throw RequestRefusedException.Field("status", "task.status_invalid");
        if (!Enum.IsDefined(state))
        {
            throw RequestRefusedException.Field("status", "task.status_invalid");
        }

        var reason = state == TaskState.Waiting
            ? Planner.ReasonRequired(payload.Undo ? item.WaitingReason : payload.WaitingReason)
            : null;
        if (task.State == state && task.WaitingReason == reason)
        {
            return (ItemOutcome.Unchanged, null, string.Empty, null);
        }

        // A finished task is only taken back by saying so, which undoing does.
        return StateNames.Finished(task.State) && !payload.Undo
            ? (ItemOutcome.Refused, null, string.Empty, null)
            : (ItemOutcome.Changed, Set(() => planner.Enter(task, state, reason, null)), "status", null);
    }
}
