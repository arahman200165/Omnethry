using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>
/// Takes one due job under a lease and runs it. Use a new service scope for each, so that one job
/// cannot see another's tracked rows.
/// </summary>
public sealed partial class JobRunner(
    OperationsDbContext database,
    IServiceProvider services,
    ChangeScope scope,
    IUnitOfWork unitOfWork,
    IFaultPoints faults,
    IClock clock,
    ILogger<JobRunner> logger)
{
    public const int MaxAttempts = 8;

    public static readonly Duration Lease = Duration.FromMinutes(1);

    private sealed record Work(JobEffect Effect, Func<CancellationToken, Task> RunAsync);

    private sealed class LeaseLostException : Exception;

    /// <returns>False when nothing is due.</returns>
    public async Task<bool> RunNextAsync(CancellationToken cancellationToken)
    {
        if (await ClaimAsync(cancellationToken) is not { } job)
        {
            return false;
        }

        try
        {
            await RunAsync(job, cancellationToken);
        }
        catch (LeaseLostException)
        {
            // Another worker has it now, and only that one may say how it went.
        }

        return true;
    }

    private async Task<StoredJob?> ClaimAsync(CancellationToken cancellationToken)
    {
        var now = clock.GetCurrentInstant();
        var until = now + Lease;
        var token = Guid.NewGuid();

        // One statement, so two workers cannot take the same row.
        return (await database.Jobs.FromSql(
            $"""
            UPDATE operations.job
            SET state = {JobStates.Running}, lease_token = {token}, lease_until = {until}, attempts = attempts + 1
            WHERE id = (
                SELECT id FROM operations.job
                WHERE (state = 'pending' AND next_try_at <= {now}) OR (state = 'running' AND lease_until <= {now})
                ORDER BY next_try_at
                FOR UPDATE SKIP LOCKED
                LIMIT 1)
            RETURNING *
            """).AsNoTracking().ToListAsync(cancellationToken)).SingleOrDefault();
    }

    private async Task RunAsync(StoredJob job, CancellationToken cancellationToken)
    {
        if (await ResolveAsync(job, cancellationToken) is not { } work)
        {
            await FinishAsync(job, JobStates.Failed, "job.unknown_kind", cancellationToken);
            return;
        }

        if (work.Effect == JobEffect.External && job.StartedAt is not null)
        {
            await FinishAsync(job, JobStates.Unknown, "job.outcome_unknown", cancellationToken);
            return;
        }

        // Only a job that keeps taking the process down with it gets this far.
        if (job.Attempts > MaxAttempts)
        {
            await FinishAsync(job, JobStates.Failed, "job.attempts_exhausted", cancellationToken);
            return;
        }

        var started = false;
        try
        {
            switch (work.Effect)
            {
                case JobEffect.Transactional:
                    await unitOfWork.ExecuteAsync(async cancel =>
                    {
                        // Held until the commit, so the job is not taken again meanwhile.
                        await HoldAsync(job, cancel);
                        await work.RunAsync(cancel);
                        await faults.ReachAsync(FaultPoints.JobBeforeAcknowledge, cancel);
                        await FinishAsync(job, JobStates.Succeeded, null, cancel);
                        return true;
                    }, cancellationToken);
                    return;

                case JobEffect.External:
                    await MarkStartedAsync(job, clock.GetCurrentInstant(), cancellationToken);
                    started = true;
                    break;
            }

            await work.RunAsync(cancellationToken);
            await faults.ReachAsync(FaultPoints.JobBeforeAcknowledge, cancellationToken);
            await FinishAsync(job, JobStates.Succeeded, null, cancellationToken);
        }
        catch (Exception exception) when (exception is not (OperationCanceledException or LeaseLostException))
        {
            // The message can quote content, so only the type is logged.
            LogFailed(job.Id, job.Kind, exception.GetType().Name, job.CorrelationId);
            if (started && exception is not EffectNotPerformedException)
            {
                await FinishAsync(job, JobStates.Unknown, "job.outcome_unknown", cancellationToken);
            }
            else if (job.Attempts >= MaxAttempts)
            {
                await FinishAsync(job, JobStates.Failed, "job.failed", cancellationToken);
            }
            else
            {
                await RetryAsync(job, cancellationToken);
            }
        }

        // Abandoned work keeps its lease and is taken again when that expires.
    }

    private async Task<Work?> ResolveAsync(StoredJob job, CancellationToken cancellationToken)
    {
        if (JobKinds.SubscriberName(job.Kind) is { } name)
        {
            if (services.GetServices<IEventSubscriber>().SingleOrDefault(s => s.Name == name) is not { } subscriber)
            {
                return null;
            }

            var delivery = JsonSerializer.Deserialize<EventDelivery>(job.Payload)!;
            var recorded = await database.Events.AsNoTracking()
                .SingleOrDefaultAsync(e => e.EventId == delivery.EventId, cancellationToken);
            return new Work(subscriber.Effect, cancel =>
            {
                // A purged event leaves nothing to react to.
                if (recorded is null)
                {
                    return Task.CompletedTask;
                }

                scope.Begin(new Cause(
                    recorded.EventId, recorded.OwnerId, recorded.CorrelationId,
                    StoredTime.From(clock.GetCurrentInstant()), Cause.Job));
                return subscriber.HandleAsync(recorded.ToRecorded(), cancel);
            });
        }

        if (services.GetServices<IJobHandler>().SingleOrDefault(h => h.Kind == job.Kind) is not { } handler)
        {
            return null;
        }

        return new Work(handler.Effect, cancel =>
        {
            if (job.OwnerId is { } owner)
            {
                scope.Begin(new Cause(
                    job.Id, owner, job.CorrelationId, StoredTime.From(clock.GetCurrentInstant()), Cause.Job));
            }

            using var payload = JsonDocument.Parse(job.Payload);
            return handler.RunAsync(
                new JobRun(job.Id, job.EffectKey, payload.RootElement.Clone(), job.Attempts,
                    renew => RenewAsync(job, renew)),
                cancel);
        });
    }

    private IQueryable<StoredJob> Leased(StoredJob job) =>
        database.Jobs.Where(j => j.Id == job.Id && j.LeaseToken == job.LeaseToken);

    private async Task HoldAsync(StoredJob job, CancellationToken cancellationToken)
    {
        var held = await database.Jobs
            .FromSql($"SELECT * FROM operations.job WHERE id = {job.Id} AND lease_token = {job.LeaseToken} FOR UPDATE")
            .AsNoTracking()
            .ToListAsync(cancellationToken);
        if (held.Count == 0)
        {
            throw new LeaseLostException();
        }
    }

    private async Task RenewAsync(StoredJob job, CancellationToken cancellationToken)
    {
        Instant? until = clock.GetCurrentInstant() + Lease;
        Require(await Leased(job).ExecuteUpdateAsync(
            set => set.SetProperty(j => j.LeaseUntil, until), cancellationToken));
    }

    private async Task MarkStartedAsync(StoredJob job, Instant now, CancellationToken cancellationToken)
    {
        Instant? startedAt = StoredTime.From(now);
        Require(await Leased(job).ExecuteUpdateAsync(
            set => set.SetProperty(j => j.StartedAt, startedAt), cancellationToken));
    }

    private async Task FinishAsync(
        StoredJob job, string state, string? errorCode, CancellationToken cancellationToken)
    {
        Instant? finished = StoredTime.From(clock.GetCurrentInstant());
        Require(await Leased(job).ExecuteUpdateAsync(
            set => set
                .SetProperty(j => j.State, state)
                .SetProperty(j => j.FinishedAt, finished)
                .SetProperty(j => j.ErrorCode, errorCode)
                .SetProperty(j => j.LeaseToken, (Guid?)null)
                .SetProperty(j => j.LeaseUntil, (Instant?)null),
            cancellationToken));
    }

    private async Task RetryAsync(StoredJob job, CancellationToken cancellationToken)
    {
        // Doubles from five seconds to an hour at most, spread so that failures do not realign.
        var seconds = Math.Min(3600, 5 * Math.Pow(2, job.Attempts - 1)) * (1 + Random.Shared.NextDouble() / 5);
        var next = StoredTime.From(clock.GetCurrentInstant() + Duration.FromSeconds(seconds));
        Require(await Leased(job).ExecuteUpdateAsync(
            set => set
                .SetProperty(j => j.State, JobStates.Pending)
                .SetProperty(j => j.NextTryAt, next)
                .SetProperty(j => j.StartedAt, (Instant?)null)
                .SetProperty(j => j.ErrorCode, "job.failed")
                .SetProperty(j => j.LeaseToken, (Guid?)null)
                .SetProperty(j => j.LeaseUntil, (Instant?)null),
            cancellationToken));
    }

    private static void Require(int rows)
    {
        if (rows == 0)
        {
            throw new LeaseLostException();
        }
    }

    [LoggerMessage(EventId = 3001, Level = LogLevel.Warning,
        Message = "Job {JobId} of kind {Kind} failed ({ExceptionType}), correlation {CorrelationId}")]
    private partial void LogFailed(Guid jobId, string kind, string exceptionType, string correlationId);
}
