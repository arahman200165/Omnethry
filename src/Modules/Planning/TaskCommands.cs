using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

internal sealed record TaskCreatePayload(
    string Title,
    Guid EditorId,
    string Body = "",
    Guid? ProjectId = null,
    int? Priority = null,
    int? EstimateMinutes = null,
    DateOnly? Due = null,
    DateOnly? Planned = null,
    IReadOnlyList<string>? Tags = null,
    Guid? FromId = null,
    string? DueTime = null,
    string? DueZone = null,
    bool DueLater = false);

/// <summary>What a task is planned as. Every field is given; one left out is cleared.</summary>
/// <param name="DueTime">On the due date, as HH:mm. Without a zone it is the owner's.</param>
/// <param name="DueLater">The second time, where the clock shows it twice.</param>
internal sealed record TaskUpdatePayload(
    int? Priority = null, int? EstimateMinutes = null, DateOnly? Due = null, DateOnly? Planned = null,
    string? DueTime = null, string? DueZone = null, bool DueLater = false);

internal sealed record TaskStatusPayload(TaskState Status, string? WaitingReason = null);

internal sealed record TaskCompletePayload(DateTimeOffset? CompletedAt = null, bool ConfirmUnfinished = false);

internal sealed record ChecklistPayload(
    Guid ItemId, string? Text = null, bool? Done = null, Guid? BeforeId = null);

/// <summary>Makes a task directly, or a second one linked to the record it came from.</summary>
internal sealed class CreateTask(
    PlanningDbContext database,
    Planner planner,
    IRecordRegistry records,
    IRecordContent content,
    IOwnerCalendar calendar,
    IClock clock) : ICommandHandler
{
    public const string Name = "task.create";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<TaskCreatePayload>();
        var when = await DueChoice.ReadAsync(
            calendar, payload.Due, payload.DueTime, payload.DueZone, payload.DueLater, cancellationToken);
        var task = new StoredTask
        {
            EntityId = id,
            OwnerId = context.ActorId,
            CreatedAt = clock.GetCurrentInstant(),
            Priority = Planner.Priority(payload.Priority),
            EstimateMinutes = Planner.Estimate(payload.EstimateMinutes),
            Due = when.Date,
            DueTime = when.Time,
            DueZone = when.Zone,
            DueAt = when.At,
            Planned = Planner.Date(payload.Planned, "planned"),
        };

        await planner.SerializeAsync(cancellationToken);
        var revision = await records.CreateAsync(
            new NewRecord(id, PlanningModule.TaskKind, payload.Title), context, cancellationToken);
        await content.AddTextAsync(id, payload.Body, payload.EditorId, context, cancellationToken);
        if (payload.Tags is { Count: > 0 } tags)
        {
            await content.TagAsync(id, tags, context, cancellationToken);
        }

        database.Tasks.Add(task);
        await database.SaveChangesAsync(cancellationToken);

        var project = payload.ProjectId;
        if (payload.FromId is { } from)
        {
            // It refuses a record that is not there.
            await content.DeriveAsync(id, from, context, cancellationToken);

            // It goes where the first one is, if that still takes anything new.
            if (project is null && await planner.ProjectOfAsync(from, cancellationToken) is { } its
                && await planner.AcceptsAsync(its, context, cancellationToken))
            {
                project = its;
            }
        }

        if (project is { } chosen)
        {
            if (!await planner.AcceptsAsync(chosen, context, cancellationToken))
            {
                throw new RequestRefusedException("project.closed", FailureKind.Conflict);
            }

            await planner.AnnounceAsync(
                await planner.PlaceAsync(id, chosen, context, cancellationToken), cancellationToken);
        }

        return new CommandResult(revision, ContentVersion: 1);
    }
}

internal sealed class UpdateTask(
    PlanningDbContext database, IRecordRegistry records, IOwnerCalendar calendar, IClock clock) : ICommandHandler
{
    public const string Name = "task.update";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<TaskUpdatePayload>();
        var priority = Planner.Priority(payload.Priority);
        var estimate = Planner.Estimate(payload.EstimateMinutes);
        var when = await DueChoice.ReadAsync(
            calendar, payload.Due, payload.DueTime, payload.DueZone, payload.DueLater, cancellationToken);
        var planned = Planner.Date(payload.Planned, "planned");

        var record = await records.HoldAsync(id, context, cancellationToken);
        var capture = record.Kind == PlanningModule.CaptureKind;
        if (!capture && record.Kind != PlanningModule.TaskKind)
        {
            throw new RequestRefusedException("record.not_task", FailureKind.Conflict);
        }

        // A capture can only be given when it is due.
        if (capture && (priority ?? estimate) is not null || capture && planned is not null)
        {
            throw new RequestRefusedException("record.not_task", FailureKind.Conflict);
        }

        var task = await database.Tasks.SingleOrDefaultAsync(t => t.EntityId == id, cancellationToken);
        List<string> changed = [];
        if (task?.Priority != priority)
        {
            changed.Add("priority");
        }

        if (task?.EstimateMinutes != estimate)
        {
            changed.Add("estimate");
        }

        if (task?.Due != when.Date || task?.DueTime != when.Time || task?.DueZone != when.Zone
            || task?.DueAt != when.At)
        {
            changed.Add("due");
        }

        if (task?.Planned != planned)
        {
            changed.Add("planned");
        }

        if (changed.Count == 0)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        if (task is null)
        {
            task = new StoredTask { EntityId = id, OwnerId = context.ActorId, CreatedAt = clock.GetCurrentInstant() };
            database.Tasks.Add(task);
        }

        (task.Priority, task.EstimateMinutes, task.Planned) = (priority, estimate, planned);
        (task.Due, task.DueTime, task.DueZone, task.DueAt) = (when.Date, when.Time, when.Zone, when.At);
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, changed), cancellationToken));
    }
}

/// <summary>A change of state. Asking for the state a task is already in succeeds and changes nothing.</summary>
internal abstract class TaskStateCommand(
    PlanningDbContext database, Planner planner, IRecordRegistry records) : ICommandHandler
{
    public abstract string Type { get; }

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var (record, task) = await planner.HoldTaskAsync(id, context, cancellationToken);
        if (await ApplyAsync(command, task, cancellationToken) is not { } apply)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        apply();
        await database.SaveChangesAsync(cancellationToken);
        await planner.AnnounceAsync(
            await planner.ProjectOfAsync(id, cancellationToken) is { } project ? [project] : [], cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["status"]), cancellationToken));
    }

    /// <summary>The change to make, or null when there is none, or a refusal.</summary>
    protected abstract Task<Action?> ApplyAsync(
        CommandEnvelope command, StoredTask task, CancellationToken cancellationToken);

    protected static void RequireUnfinished(StoredTask task)
    {
        if (StateNames.Finished(task.State))
        {
            throw new RequestRefusedException("task.reopen_first", FailureKind.Conflict);
        }
    }
}

internal sealed class SetTaskStatus(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : TaskStateCommand(database, planner, records)
{
    public const string Name = "task.set_status";

    private readonly Planner planner = planner;

    public override string Type => Name;

    protected override Task<Action?> ApplyAsync(
        CommandEnvelope command, StoredTask task, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<TaskStatusPayload>();

        // Ending a task has commands of its own.
        if (StateNames.Finished(payload.Status) || !Enum.IsDefined(payload.Status))
        {
            throw RequestRefusedException.Field("status", "task.status_invalid");
        }

        var reason = payload.Status == TaskState.Waiting ? Planner.ReasonRequired(payload.WaitingReason) : null;
        if (task.State == payload.Status && task.WaitingReason == reason)
        {
            return Task.FromResult<Action?>(null);
        }

        RequireUnfinished(task);
        return Task.FromResult<Action?>(() => planner.Enter(task, payload.Status, reason, null));
    }
}

internal sealed class CompleteTask(
    PlanningDbContext database, Planner planner, IRecordRegistry records, IClock clock)
    : TaskStateCommand(database, planner, records)
{
    public const string Name = "task.complete";

    private readonly Planner planner = planner;

    public override string Type => Name;

    protected override async Task<Action?> ApplyAsync(
        CommandEnvelope command, StoredTask task, CancellationToken cancellationToken)
    {
        var payload = command.PayloadAs<TaskCompletePayload>();
        if (task.State == TaskState.Done)
        {
            return null;
        }

        RequireUnfinished(task);
        if (!payload.ConfirmUnfinished && await planner.UnfinishedAsync([task.EntityId], cancellationToken))
        {
            throw new RequestRefusedException("task.items_unfinished", FailureKind.Conflict);
        }

        // It may have been finished a while before the request arrived, never after.
        var now = clock.GetCurrentInstant();
        var at = payload.CompletedAt is { } given ? Instant.FromDateTimeOffset(given) : now;
        return () => planner.Enter(task, TaskState.Done, null, Instant.Min(at, now));
    }
}

internal sealed class CancelTask(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : TaskStateCommand(database, planner, records)
{
    public const string Name = "task.cancel";

    private readonly Planner planner = planner;

    public override string Type => Name;

    protected override Task<Action?> ApplyAsync(
        CommandEnvelope command, StoredTask task, CancellationToken cancellationToken)
    {
        if (task.State == TaskState.Cancelled)
        {
            return Task.FromResult<Action?>(null);
        }

        RequireUnfinished(task);
        return Task.FromResult<Action?>(() => planner.Enter(task, TaskState.Cancelled, null, null));
    }
}

/// <summary>Takes back the end of a task. The log marks it as a correction.</summary>
internal sealed class ReopenTask(
    PlanningDbContext database, Planner planner, IRecordRegistry records, ReminderBook reminders)
    : TaskStateCommand(database, planner, records)
{
    public const string Name = "task.reopen";

    private readonly Planner planner = planner;

    public override string Type => Name;

    protected override async Task<Action?> ApplyAsync(
        CommandEnvelope command, StoredTask task, CancellationToken cancellationToken)
    {
        if (!StateNames.Finished(task.State))
        {
            return null;
        }

        await reminders.BroughtBackAsync(task.EntityId, cancellationToken);
        return () => planner.Enter(task, TaskState.Open, null, null);
    }
}

/// <summary>A change to a task's checklist. Its items are not tasks.</summary>
internal abstract class ChecklistCommand(
    PlanningDbContext database, Planner planner, IRecordRegistry records) : ICommandHandler
{
    public abstract string Type { get; }

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ChecklistPayload>();
        var (record, task) = await planner.HoldTaskAsync(id, context, cancellationToken);
        var items = await database.ChecklistItems.Where(i => i.EntityId == id).OrderBy(i => i.Position)
            .ToListAsync(cancellationToken);
        if (Apply(payload, task, items) is not { } apply)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        apply();
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["checklist"]), cancellationToken));
    }

    /// <param name="items">The checklist in order.</param>
    protected abstract Action? Apply(ChecklistPayload payload, StoredTask task, List<StoredChecklistItem> items);

    protected static StoredChecklistItem Find(List<StoredChecklistItem> items, Guid id) =>
        items.SingleOrDefault(i => i.Id == id)
        ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

    protected static string Named(string? text) =>
        Planner.Text(text, StoredChecklistItem.TextLength, "text") is { Length: > 0 } named
            ? named
            : throw RequestRefusedException.Field("text", "text.required");
}

internal sealed class AddChecklistItem(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ChecklistCommand(database, planner, records)
{
    public const string Name = "task.add_item";

    private readonly PlanningDbContext database = database;

    public override string Type => Name;

    protected override Action? Apply(ChecklistPayload payload, StoredTask task, List<StoredChecklistItem> items)
    {
        var text = Named(payload.Text);
        if (items.SingleOrDefault(i => i.Id == payload.ItemId) is { } existing)
        {
            return existing.Text == text
                ? null
                : throw new RequestRefusedException("record.id_in_use", FailureKind.Conflict);
        }

        if (items.Count >= StoredChecklistItem.Limit)
        {
            throw RequestRefusedException.Field("text", "checklist.full");
        }

        return () => database.ChecklistItems.Add(new StoredChecklistItem
        {
            Id = payload.ItemId,
            EntityId = task.EntityId,
            OwnerId = task.OwnerId,
            Text = text,
            Position = items.Count == 0 ? 0 : items[^1].Position + 1,
        });
    }
}

internal sealed class ChangeChecklistItem(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ChecklistCommand(database, planner, records)
{
    public const string Name = "task.change_item";

    public override string Type => Name;

    protected override Action? Apply(ChecklistPayload payload, StoredTask task, List<StoredChecklistItem> items)
    {
        var item = Find(items, payload.ItemId);
        var text = payload.Text is null ? item.Text : Named(payload.Text);
        var done = payload.Done ?? item.Done;
        return text == item.Text && done == item.Done ? null : () => (item.Text, item.Done) = (text, done);
    }
}

internal sealed class RemoveChecklistItem(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ChecklistCommand(database, planner, records)
{
    public const string Name = "task.remove_item";

    private readonly PlanningDbContext database = database;

    public override string Type => Name;

    protected override Action? Apply(ChecklistPayload payload, StoredTask task, List<StoredChecklistItem> items) =>
        items.SingleOrDefault(i => i.Id == payload.ItemId) is { } item
            ? () => database.ChecklistItems.Remove(item)
            : null;
}

internal sealed class MoveChecklistItem(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ChecklistCommand(database, planner, records)
{
    public const string Name = "task.move_item";

    public override string Type => Name;

    protected override Action? Apply(ChecklistPayload payload, StoredTask task, List<StoredChecklistItem> items)
    {
        var item = Find(items, payload.ItemId);
        var order = items.Where(i => i != item).ToList();
        var at = payload.BeforeId is { } before ? order.IndexOf(Find(order, before)) : order.Count;
        order.Insert(at, item);
        return order.SequenceEqual(items)
            ? null
            : () =>
            {
                for (var position = 0; position < order.Count; position++)
                {
                    order[position].Position = position;
                }
            };
    }
}
