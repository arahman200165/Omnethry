using System.Text.Json;
using NodaTime;

namespace Omnethry.Kernel;

/// <summary>What running a job can do, which decides how an interrupted one is treated.</summary>
public enum JobEffect
{
    /// <summary>Database changes only. They commit together with the job's completion.</summary>
    Transactional,

    /// <summary>Has no lasting effect worth protecting, so running it again is harmless.</summary>
    Repeatable,

    /// <summary>
    /// May act outside the database. An interrupted run is left for the owner to reconcile rather
    /// than run again.
    /// </summary>
    External,
}

/// <param name="EffectKey">
/// Names one intended effect. A second request with the same key is ignored.
/// </param>
/// <param name="Payload">Identifiers only, never record content or secrets.</param>
public sealed record JobRequest(string Kind, string EffectKey, JsonElement Payload, Instant? DueAt = null);

/// <summary>The outbox: work that is owed once the current change commits.</summary>
public interface IOutbox
{
    Task EnqueueAsync(JobRequest job, CancellationToken cancellationToken);
}

/// <param name="Attempt">Counts from one.</param>
public sealed record JobRun(
    Guid Id,
    string EffectKey,
    JsonElement Payload,
    int Attempt,
    Func<CancellationToken, Task> RenewLeaseAsync);

public interface IJobHandler
{
    string Kind { get; }

    JobEffect Effect { get; }

    Task RunAsync(JobRun job, CancellationToken cancellationToken);
}

/// <summary>Reacts to committed events, each delivered through its own job.</summary>
public interface IEventSubscriber
{
    string Name { get; }

    JobEffect Effect { get; }

    bool Accepts(string eventKind);

    Task HandleAsync(RecordedEvent recorded, CancellationToken cancellationToken);
}

/// <summary>
/// Thrown by an external job that knows nothing happened outside, so that it can safely be retried.
/// </summary>
public sealed class EffectNotPerformedException : Exception;
