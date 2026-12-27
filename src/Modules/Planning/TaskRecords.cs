using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Planning;

/// <summary>Gives a converted capture its task. One it had before is still there.</summary>
internal sealed class TaskRecords(PlanningDbContext database, IClock clock) : IRecordKindExtension
{
    public string Kind => PlanningModule.TaskKind;

    public async Task AttachAsync(Guid recordId, CommandContext context, CancellationToken cancellationToken)
    {
        if (await database.Tasks.FindAsync([recordId], cancellationToken) is null)
        {
            database.Tasks.Add(new StoredTask
            {
                EntityId = recordId,
                OwnerId = context.ActorId,
                CreatedAt = clock.GetCurrentInstant(),
            });
            await database.SaveChangesAsync(cancellationToken);
        }
    }
}
