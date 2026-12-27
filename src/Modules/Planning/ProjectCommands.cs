using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

internal sealed record ProjectCreatePayload(
    string Title,
    Guid EditorId,
    string Outcome = "",
    string Body = "",
    DateOnly? TargetDate = null,
    IReadOnlyList<string>? Tags = null);

internal sealed record ProjectUpdatePayload(string Outcome, DateOnly? TargetDate = null);

/// <summary>What to do with a project's unfinished tasks when it ends or is put away.</summary>
internal enum OpenTasks
{
    /// <summary>They stay as they are, in no project.</summary>
    Detach,

    /// <summary>They go to another project.</summary>
    Move,

    /// <summary>They end as the project does: done, cancelled, archived or trashed.</summary>
    Close,
}

internal sealed record ProjectStatusPayload(
    ProjectState Status, OpenTasks? OpenTasks = null, Guid? MoveTo = null, bool ConfirmUnfinished = false);

internal sealed record ProjectPutAwayPayload(PutAway How, OpenTasks? OpenTasks = null, Guid? MoveTo = null);

internal sealed record ProjectAssignPayload(Guid? ProjectId = null);

internal sealed record ProjectMovePayload(Guid ItemId, Guid? BeforeId = null);

internal sealed class CreateProject(
    PlanningDbContext database, IRecordRegistry records, IRecordContent content, IClock clock) : ICommandHandler
{
    public const string Name = "project.create";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var payload = command.PayloadAs<ProjectCreatePayload>();
        var project = new StoredProject
        {
            EntityId = id,
            OwnerId = context.ActorId,
            Outcome = Planner.Text(payload.Outcome, StoredProject.OutcomeLength, "outcome"),
            TargetDate = Planner.Date(payload.TargetDate, "targetDate"),
            CreatedAt = clock.GetCurrentInstant(),
        };
        var revision = await records.CreateAsync(
            new NewRecord(id, PlanningModule.ProjectKind, payload.Title), context, cancellationToken);
        await content.AddTextAsync(id, payload.Body, payload.EditorId, context, cancellationToken);
        if (payload.Tags is { Count: > 0 } tags)
        {
            await content.TagAsync(id, tags, context, cancellationToken);
        }

        database.Projects.Add(project);
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(revision, ContentVersion: 1);
    }
}

internal sealed class UpdateProject(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ICommandHandler
{
    public const string Name = "project.update";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ProjectUpdatePayload>();
        var outcome = Planner.Text(payload.Outcome, StoredProject.OutcomeLength, "outcome");
        var target = Planner.Date(payload.TargetDate, "targetDate");

        var (record, project) = await planner.HoldProjectAsync(id, context, cancellationToken);
        List<string> changed = [];
        if (project.Outcome != outcome)
        {
            changed.Add("outcome");
        }

        if (project.TargetDate != target)
        {
            changed.Add("targetDate");
        }

        if (changed.Count == 0)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        (project.Outcome, project.TargetDate) = (outcome, target);
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, changed), cancellationToken));
    }
}

/// <summary>Deals with a project's unfinished tasks, in the transaction that ends the project.</summary>
internal sealed class ProjectEnding(PlanningDbContext database, Planner planner, IRecordRegistry records)
{
    public async Task SettleAsync(
        Guid projectId, OpenTasks? choice, Guid? moveTo, Func<StoredTask, RecordHeader, Task> close,
        CommandContext context, CancellationToken cancellationToken, bool confirmUnfinished = true)
    {
        var open = await planner.OpenTasksAsync(projectId, context.ActorId, cancellationToken);
        if (open.Count == 0)
        {
            return;
        }

        if (choice is not { } chosen)
        {
            throw new RequestRefusedException("project.has_open_tasks", FailureKind.Conflict);
        }

        if (chosen == OpenTasks.Move)
        {
            if (moveTo is not { } target || target == projectId
                || !await planner.AcceptsAsync(target, context, cancellationToken))
            {
                throw new RequestRefusedException("project.closed", FailureKind.Conflict);
            }
        }

        if (chosen == OpenTasks.Close && !confirmUnfinished
            && await planner.UnfinishedAsync(open, cancellationToken))
        {
            throw new RequestRefusedException("task.items_unfinished", FailureKind.Conflict);
        }

        List<Guid> changed = [projectId];
        foreach (var id in open)
        {
            var (record, task) = await planner.HoldTaskAsync(id, context, cancellationToken);
            if (chosen == OpenTasks.Close)
            {
                await close(task, record);
                continue;
            }

            var target = chosen == OpenTasks.Move ? moveTo : null;
            changed.AddRange(await planner.PlaceAsync(id, target, context, cancellationToken));
            await records.TouchAsync(
                id, new RecordChange(null, ["project"]) { References = target is { } to ? [to] : [] },
                cancellationToken);
        }

        await database.SaveChangesAsync(cancellationToken);
        await planner.AnnounceAsync(changed, cancellationToken);
    }
}

internal sealed class SetProjectStatus(
    PlanningDbContext database, Planner planner, ProjectEnding ending, IRecordRegistry records) : ICommandHandler
{
    public const string Name = "project.set_status";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ProjectStatusPayload>();
        if (!Enum.IsDefined(payload.Status))
        {
            throw RequestRefusedException.Field("status", "task.status_invalid");
        }

        await planner.SerializeAsync(cancellationToken);
        var (record, project) = await planner.HoldProjectAsync(id, context, cancellationToken);
        if (project.State == payload.Status)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        if (StateNames.Closed(payload.Status))
        {
            var end = payload.Status == ProjectState.Completed ? TaskState.Done : TaskState.Cancelled;
            await ending.SettleAsync(
                id, payload.OpenTasks, payload.MoveTo,
                async (task, held) =>
                {
                    planner.Enter(task, end, null, null);
                    await records.TouchAsync(held.Id, new RecordChange(null, ["status"]), cancellationToken);
                },
                context, cancellationToken, payload.Status != ProjectState.Completed || payload.ConfirmUnfinished);
        }

        planner.Log(
            id, context.ActorId, StateNames.Of(project.State), StateNames.Of(payload.Status),
            StateNames.Closed(project.State));
        project.State = payload.Status;
        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["status"]), cancellationToken));
    }
}

/// <summary>Archives or trashes a project that may still have unfinished tasks.</summary>
internal sealed class PutProjectAway(Planner planner, ProjectEnding ending, IRecordRegistry records)
    : ICommandHandler
{
    public const string Name = "project.put_away";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ProjectPutAwayPayload>();
        if (!Enum.IsDefined(payload.How))
        {
            throw RequestRefusedException.Field("how", "payload.invalid");
        }

        await planner.SerializeAsync(cancellationToken);
        var (record, _) = await planner.HoldProjectAsync(id, context, cancellationToken);
        if (payload.How == PutAway.Archive ? record.Archived : record.Trashed)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        if (payload.How == PutAway.Archive)
        {
            Planner.RequireNotTrashed(record);
        }

        await ending.SettleAsync(
            id, payload.OpenTasks, payload.MoveTo,
            async (_, held) => await records.PutAwayAsync(held.Id, payload.How, cancellationToken),
            context, cancellationToken);
        return new CommandResult(await records.PutAwayAsync(id, payload.How, cancellationToken));
    }
}

/// <summary>Puts a capture, note or task in a project, or takes it out.</summary>
internal sealed class AssignProject(Planner planner, IRecordRegistry records) : ICommandHandler
{
    public const string Name = "project.assign";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var projectId = command.PayloadAs<ProjectAssignPayload>().ProjectId;

        await planner.SerializeAsync(cancellationToken);
        var record = await records.HoldAsync(id, context, cancellationToken);
        if (record.Kind == PlanningModule.ProjectKind)
        {
            throw new RequestRefusedException("project.not_nested", FailureKind.Conflict);
        }

        if (await planner.ProjectOfAsync(id, cancellationToken) == projectId)
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        if (projectId is { } target && !await planner.AcceptsAsync(target, context, cancellationToken))
        {
            throw new RequestRefusedException("project.closed", FailureKind.Conflict);
        }

        await planner.AnnounceAsync(
            await planner.PlaceAsync(id, projectId, context, cancellationToken), cancellationToken);
        return new CommandResult(await records.TouchAsync(
            id, new RecordChange(null, ["project"]) { References = projectId is { } to ? [to] : [] },
            cancellationToken));
    }
}

/// <summary>Changes the order of what is in a project.</summary>
internal sealed class MoveProjectItem(PlanningDbContext database, Planner planner, IRecordRegistry records)
    : ICommandHandler
{
    public const string Name = "project.move_item";

    public string Type => Name;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var id = Planner.Subject(command);
        var expected = Planner.Expected(command);
        var payload = command.PayloadAs<ProjectMovePayload>();

        await planner.SerializeAsync(cancellationToken);
        var (record, _) = await planner.HoldProjectAsync(id, context, cancellationToken);
        var items = await database.ProjectItems.Where(i => i.ProjectId == id)
            .OrderBy(i => i.Position).ThenBy(i => i.RecordId).ToListAsync(cancellationToken);
        var item = Find(items, payload.ItemId);
        var order = items.Where(i => i != item).ToList();
        order.Insert(
            payload.BeforeId is { } before ? order.IndexOf(Find(order, before)) : order.Count, item);
        if (order.SequenceEqual(items))
        {
            return new CommandResult(record.Revision);
        }

        Planner.RequireRevision(record, expected);
        Planner.RequireNotTrashed(record);
        for (var position = 0; position < order.Count; position++)
        {
            order[position].Position = position;
        }

        await database.SaveChangesAsync(cancellationToken);
        return new CommandResult(
            await records.TouchAsync(id, new RecordChange(null, ["order"]), cancellationToken));
    }

    private static StoredProjectItem Find(List<StoredProjectItem> items, Guid id) =>
        items.SingleOrDefault(i => i.RecordId == id)
        ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
}
