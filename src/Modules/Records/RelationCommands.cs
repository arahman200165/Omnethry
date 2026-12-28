using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

internal sealed record RelationPayload(string Predicate, Guid ToId);

/// <summary>
/// Adds or removes a relation made by hand. Relations only accumulate, so no revision is asked
/// for: two clients adding different ones do not collide.
/// </summary>
internal abstract class RelationCommand(
    RecordsDbContext database, RecordRegistry records, IChangeNotices notices, IRecordProtection protection)
    : ICommandHandler
{
    public abstract string Type { get; }

    protected RecordsDbContext Database => database;

    public async Task<CommandResult> ExecuteAsync(
        CommandEnvelope command, CommandContext context, CancellationToken cancellationToken)
    {
        var from = command.SubjectId ?? throw RequestRefusedException.Field("subjectId", "record.required");
        var payload = command.PayloadAs<RelationPayload>();
        if (!Predicates.All.Contains(payload.Predicate, StringComparer.Ordinal))
        {
            throw RequestRefusedException.Field("predicate", "predicate.unsupported");
        }

        var record = await records.LockAsync(from, context, cancellationToken);
        RecordRegistry.RequireNotTrashed(record);
        var existing = await database.Relations.SingleOrDefaultAsync(
            r => r.FromId == from && r.Predicate == payload.Predicate && r.ToId == payload.ToId
                && r.Origin == RelationOrigin.Manual,
            cancellationToken);
        if (!await ApplyAsync(payload, existing, record, context, cancellationToken))
        {
            return new CommandResult(record.Revision);
        }

        await database.SaveChangesAsync(cancellationToken);
        if (payload.Predicate == Predicates.Derived)
        {
            await protection.RefreshAsync(from, context.ActorId, cancellationToken);
        }

        await notices.AnnounceAsync(new ChangeNotice(ChangeTopics.Record, payload.ToId), cancellationToken);
        return new CommandResult(
            await records.AcceptAsync(
                record, RecordEvents.Updated, ["links"], cancellationToken, references: [payload.ToId]));
    }

    /// <summary>Whether anything changed.</summary>
    protected abstract Task<bool> ApplyAsync(
        RelationPayload payload, StoredRelation? existing, StoredRecord from, CommandContext context,
        CancellationToken cancellationToken);
}

internal sealed class AddRelation(
    RecordsDbContext database, RecordRegistry records, IChangeNotices notices, IRecordProtection protection,
    ProtectedAccess access, IClock clock)
    : RelationCommand(database, records, notices, protection)
{
    public const string Name = "relation.add";

    /// <summary>How far a chain is followed when looking for a cycle.</summary>
    private const int Depth = 100;

    public override string Type => Name;

    protected override async Task<bool> ApplyAsync(
        RelationPayload payload, StoredRelation? existing, StoredRecord from, CommandContext context,
        CancellationToken cancellationToken)
    {
        if (payload.ToId == from.Id)
        {
            throw RequestRefusedException.Field("toId", "relation.self");
        }

        if (existing is not null)
        {
            return false;
        }

        if (!await Database.Records.AnyAsync(
                r => r.Id == payload.ToId && r.OwnerId == context.ActorId && r.TrashedAt == null
                    && (access.Revealed || r.Sensitivity != Sensitivity.Restricted),
                cancellationToken))
        {
            throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);
        }

        if (Predicates.Acyclic(payload.Predicate))
        {
            // Two additions of one type queue here, or each could miss the other's half of a cycle.
            var key = $"relation:{context.ActorId}:{payload.Predicate}";
            await Database.Database.ExecuteSqlAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", cancellationToken);
            await RefuseCycleAsync(payload, from.Id, cancellationToken);
        }

        Database.Relations.Add(new StoredRelation
        {
            OwnerId = context.ActorId,
            FromId = from.Id,
            Predicate = payload.Predicate,
            ToId = payload.ToId,
            Origin = RelationOrigin.Manual,
            CreatedAt = clock.GetCurrentInstant(),
        });
        return true;
    }

    /// <summary>Refuses a relation whose target already leads back, naming the way round.</summary>
    private async Task RefuseCycleAsync(RelationPayload payload, Guid from, CancellationToken cancellationToken)
    {
        var reached = new Dictionary<Guid, Guid> { [payload.ToId] = from };
        var frontier = new List<Guid> { payload.ToId };
        for (var depth = 0; depth < Depth && frontier.Count > 0; depth++)
        {
            var edges = await Database.Relations.AsNoTracking()
                .Where(r => r.Predicate == payload.Predicate && r.Origin == RelationOrigin.Manual
                    && frontier.Contains(r.FromId))
                .Select(r => new { r.FromId, r.ToId })
                .ToListAsync(cancellationToken);
            frontier = [];
            foreach (var edge in edges)
            {
                if (edge.ToId == from)
                {
                    var path = new List<Guid> { from };
                    for (var at = edge.FromId; at != from; at = reached[at])
                    {
                        path.Add(at);
                    }

                    path.Add(from);
                    path.Reverse();
                    throw new RequestRefusedException("relation.cycle", FailureKind.Conflict) { Path = path };
                }

                if (reached.TryAdd(edge.ToId, edge.FromId))
                {
                    frontier.Add(edge.ToId);
                }
            }
        }

        if (frontier.Count > 0)
        {
            throw new RequestRefusedException("relation.too_deep", FailureKind.Conflict);
        }
    }
}

internal sealed class RemoveRelation(
    RecordsDbContext database, RecordRegistry records, IChangeNotices notices, IRecordProtection protection)
    : RelationCommand(database, records, notices, protection)
{
    public const string Name = "relation.remove";

    public override string Type => Name;

    protected override Task<bool> ApplyAsync(
        RelationPayload payload, StoredRelation? existing, StoredRecord from, CommandContext context,
        CancellationToken cancellationToken)
    {
        if (existing is not null)
        {
            Database.Relations.Remove(existing);
        }

        return Task.FromResult(existing is not null);
    }
}
