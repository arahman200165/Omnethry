using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>A project with unfinished tasks is not put away without saying what happens to them.</summary>
internal sealed class ProjectGuard(Planner planner, PlanningDbContext database) : ILifecycleGuard
{
    public async Task<string?> RefusalAsync(RecordHeader record, PutAway how, CancellationToken cancellationToken)
    {
        if (record.Kind != PlanningModule.ProjectKind)
        {
            return null;
        }

        var owner = await database.Projects.Where(p => p.EntityId == record.Id).Select(p => p.OwnerId)
            .SingleAsync(cancellationToken);
        return (await planner.OpenTasksAsync(record.Id, owner, cancellationToken)).Count > 0
            ? "project.has_open_tasks"
            : null;
    }
}

/// <summary>Gives a new capture the project and due date chosen for it.</summary>
internal sealed class CapturePlanning(PlanningDbContext database, Planner planner, IClock clock) : ICaptureExtension
{
    public async Task<IReadOnlyList<string>> CapturedAsync(
        Guid id, CaptureChoices choices, CommandContext context, CancellationToken cancellationToken)
    {
        List<string> warnings = [];
        if (choices.Due is { } due)
        {
            database.Tasks.Add(new StoredTask
            {
                EntityId = id,
                OwnerId = context.ActorId,
                CreatedAt = clock.GetCurrentInstant(),
                Due = Planner.Date(due, "due"),
            });
            await database.SaveChangesAsync(cancellationToken);
        }

        if (choices.ContainerId is { } projectId)
        {
            await planner.SerializeAsync(cancellationToken);
            if (await planner.AcceptsAsync(projectId, context, cancellationToken, filing: true))
            {
                await planner.AnnounceAsync(
                    await planner.PlaceAsync(id, projectId, context, cancellationToken), cancellationToken);
            }
            else
            {
                warnings.Add("capture.project_unavailable");
            }
        }

        return warnings;
    }
}

/// <summary>A project passes its protection on to what is in it.</summary>
internal sealed class ProjectContainment(PlanningDbContext database) : IRecordContainment
{
    public async Task<IReadOnlyDictionary<Guid, Guid>> ContainersAsync(
        IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken) =>
        await database.ProjectItems.AsNoTracking().Where(i => ids.Contains(i.RecordId))
            .ToDictionaryAsync(i => i.RecordId, i => i.ProjectId, cancellationToken);

    public async Task<IReadOnlyList<Guid>> MembersAsync(
        IReadOnlyCollection<Guid> containerIds, CancellationToken cancellationToken) =>
        await database.ProjectItems.AsNoTracking().Where(i => containerIds.Contains(i.ProjectId))
            .Select(i => i.RecordId).ToListAsync(cancellationToken);
}

/// <summary>What search filters, sorts and shows that only planning knows.</summary>
internal sealed class PlanningFacets(PlanningDbContext database) : ISearchContributor
{
    public async Task<IReadOnlyDictionary<Guid, SearchFacets>> ReadAsync(
        IReadOnlyList<RecordKindOf> records, CancellationToken cancellationToken)
    {
        var ids = records.Select(r => r.Id).ToArray();
        var tasks = await database.Tasks.AsNoTracking().Where(t => ids.Contains(t.EntityId))
            .ToDictionaryAsync(t => t.EntityId, cancellationToken);
        var projects = await database.Projects.AsNoTracking().Where(p => ids.Contains(p.EntityId))
            .ToDictionaryAsync(p => p.EntityId, cancellationToken);
        var placed = await database.ProjectItems.AsNoTracking().Where(i => ids.Contains(i.RecordId))
            .ToDictionaryAsync(i => i.RecordId, i => i.ProjectId, cancellationToken);
        var items = (await database.ChecklistItems.AsNoTracking().Where(i => ids.Contains(i.EntityId))
                .OrderBy(i => i.Position).ToListAsync(cancellationToken))
            .ToLookup(i => i.EntityId);

        var facets = new Dictionary<Guid, SearchFacets>();
        foreach (var (id, kind) in records)
        {
            var task = tasks.GetValueOrDefault(id);
            var container = placed.TryGetValue(id, out var project) ? project : (Guid?)null;
            if (kind == PlanningModule.ProjectKind && projects.TryGetValue(id, out var own))
            {
                facets[id] = new SearchFacets
                {
                    Status = StateNames.Of(own.State),
                    Due = own.TargetDate,
                    Note = own.Outcome.Length > 0 ? own.Outcome : null,
                    Details = own.Outcome.Length > 0 ? [own.Outcome] : [],
                };
            }
            else if (kind == PlanningModule.TaskKind && task is not null)
            {
                var checklist = items[id].ToList();
                facets[id] = new SearchFacets
                {
                    Status = StateNames.Of(task.State),
                    Priority = task.Priority,
                    EstimateMinutes = task.EstimateMinutes,
                    Due = task.Due,
                    Planned = task.Planned,
                    ContainerId = container,
                    StepsDone = checklist.Count(i => i.Done),
                    StepsTotal = checklist.Count,
                    Note = task.WaitingReason,
                    Details =
                    [
                        .. checklist.Select(i => i.Text),
                        .. task.WaitingReason is { } reason ? [reason] : Array.Empty<string>(),
                    ],
                };
            }
            else if (container is not null || kind == PlanningModule.CaptureKind && task?.Due is not null)
            {
                facets[id] = new SearchFacets
                {
                    ContainerId = container,
                    Due = kind == PlanningModule.CaptureKind ? task?.Due : null,
                };
            }
        }

        return facets;
    }
}
