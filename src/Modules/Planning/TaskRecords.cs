using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>The planning side of a task. Its title and lifecycle belong to the record.</summary>
public sealed class StoredTask
{
    public const string Open = "open";

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public required string State { get; set; }

    public required Instant CreatedAt { get; init; }
}

internal sealed class TaskRecords(PlanningDbContext database, IClock clock) : IRecordKindExtension
{
    public string Kind => PlanningModule.TaskKind;

    public async Task AttachAsync(Guid recordId, CommandContext context, CancellationToken cancellationToken)
    {
        database.Tasks.Add(new StoredTask
        {
            EntityId = recordId,
            OwnerId = context.ActorId,
            State = StoredTask.Open,
            CreatedAt = clock.GetCurrentInstant(),
        });
        await database.SaveChangesAsync(cancellationToken);
    }

    public async Task DetachAsync(Guid recordId, CancellationToken cancellationToken)
    {
        await database.Tasks.Where(t => t.EntityId == recordId).ExecuteDeleteAsync(cancellationToken);

        // The delete bypassed tracking, and the same context may attach the row again.
        database.ChangeTracker.Clear();
    }
}
