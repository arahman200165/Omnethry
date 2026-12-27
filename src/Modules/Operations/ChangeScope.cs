using NodaTime;

namespace Omnethry.Modules.Operations;

/// <summary>What is making the current change: a command, or a job reacting to one.</summary>
public sealed record Cause(
    Guid Id, Guid OwnerId, string CorrelationId, Instant OccurredAt, string Origin, Guid? DeviceId = null,
    string? Action = null)
{
    public const string Command = "command";
    public const string Job = "job";
}

/// <summary>Collects the events of one change, for its receipt.</summary>
public sealed class ChangeScope
{
    private readonly List<Guid> eventIds = [];

    public Cause? Current { get; private set; }

    public IReadOnlyList<Guid> EventIds => eventIds;

    internal void Begin(Cause cause)
    {
        Current = cause;
        eventIds.Clear();
    }

    internal void Add(Guid eventId) => eventIds.Add(eventId);
}

internal static class StoredTime
{
    /// <summary>PostgreSQL keeps microseconds. A time must read back exactly as it was returned.</summary>
    public static Instant From(Instant instant) => Instant.FromUnixTimeTicks(instant.ToUnixTimeTicks() / 10 * 10);
}
