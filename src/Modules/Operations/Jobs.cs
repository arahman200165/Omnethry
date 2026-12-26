using Microsoft.EntityFrameworkCore;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

public static class JobStates
{
    public const string Pending = "pending";
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";

    /// <summary>It may or may not have acted outside. Only the owner can say.</summary>
    public const string Unknown = "unknown";
}

internal static class JobKinds
{
    private const string SubscriberPrefix = "event:";

    public static string ForSubscriber(string name) => SubscriberPrefix + name;

    public static string? SubscriberName(string kind) =>
        kind.StartsWith(SubscriberPrefix, StringComparison.Ordinal) ? kind[SubscriberPrefix.Length..] : null;
}

/// <summary>One piece of owed work, from the transaction that asked for it until it is done.</summary>
public sealed class StoredJob
{
    public required Guid Id { get; init; }

    public required string Kind { get; init; }

    public required string Payload { get; init; }

    public required string EffectKey { get; init; }

    public Guid? OwnerId { get; init; }

    public required string CorrelationId { get; init; }

    public required Instant CreatedAt { get; init; }

    public required Instant DueAt { get; init; }

    public required Instant NextTryAt { get; init; }

    public Instant? LeaseUntil { get; init; }

    /// <summary>Only the holder of the current token can acknowledge the job.</summary>
    public Guid? LeaseToken { get; init; }

    /// <summary>Set just before an external effect, so that an interrupted one is never repeated.</summary>
    public Instant? StartedAt { get; init; }

    public int Attempts { get; init; }

    public required string State { get; init; }

    public Instant? FinishedAt { get; init; }

    public string? ErrorCode { get; init; }
}

public sealed record JobView(
    Guid Id,
    string Kind,
    string State,
    int Attempts,
    DateTimeOffset CreatedAt,
    DateTimeOffset NextTryAt,
    DateTimeOffset? FinishedAt,
    bool Cancellable,
    string? ErrorCode,
    string CorrelationId);

public sealed class JobQuery(OperationsDbContext database)
{
    public async Task<JobView> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var job = await database.Jobs.AsNoTracking().SingleOrDefaultAsync(j => j.Id == id, cancellationToken)
            ?? throw new RequestRefusedException("resource.not_found", FailureKind.NotFound);

        // Nothing that runs yet can be stopped part way.
        return new JobView(
            job.Id, job.Kind, job.State, job.Attempts, job.CreatedAt.ToDateTimeOffset(),
            job.NextTryAt.ToDateTimeOffset(), job.FinishedAt?.ToDateTimeOffset(), false, job.ErrorCode,
            job.CorrelationId);
    }
}

/// <summary>Wakes the worker when work commits in this process. Other processes are polled for.</summary>
public sealed class JobSignal : IDisposable
{
    private readonly SemaphoreSlim available = new(0, 1);
    private readonly Lock gate = new();

    public void Set()
    {
        lock (gate)
        {
            if (available.CurrentCount == 0)
            {
                available.Release();
            }
        }
    }

    public Task WaitAsync(TimeSpan atMost, CancellationToken cancellationToken) =>
        available.WaitAsync(atMost, cancellationToken);

    public void Dispose() => available.Dispose();
}

internal sealed class Outbox(
    OperationsDbContext database, ChangeScope scope, IUnitOfWork unitOfWork, JobSignal signal, IClock clock)
    : IOutbox
{
    public async Task EnqueueAsync(JobRequest job, CancellationToken cancellationToken)
    {
        var now = StoredTime.From(clock.GetCurrentInstant());
        var due = job.DueAt is { } requested ? StoredTime.From(requested) : now;
        var correlation = scope.Current?.CorrelationId ?? Guid.NewGuid().ToString("N");

        // Raw, so that a second request for the same effect is ignored rather than failing.
        await database.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO operations.job
                (id, kind, payload, effect_key, owner_id, correlation_id, created_at, due_at, next_try_at,
                 attempts, state)
            VALUES
                ({OpaqueId.New()}, {job.Kind}, {job.Payload.GetRawText()}::jsonb, {job.EffectKey},
                 {scope.Current?.OwnerId}, {correlation}, {now}, {due}, {due}, 0, {JobStates.Pending})
            ON CONFLICT (effect_key) DO NOTHING
            """,
            cancellationToken);
        unitOfWork.AfterCommit(signal.Set);
    }
}

internal sealed class JobRetention(OperationsDbContext database, IClock clock) : IRetentionTask
{
    private static readonly Duration Horizon = Duration.FromDays(30);

    // An unknown outcome stays until the owner has looked at it.
    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var cutoff = clock.GetCurrentInstant() - Horizon;
        await database.Jobs
            .Where(j => (j.State == JobStates.Succeeded || j.State == JobStates.Failed) && j.FinishedAt < cutoff)
            .ExecuteDeleteAsync(cancellationToken);
    }
}
