using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.Modules.Operations;

/// <summary>Append-only history of what changed. It names fields and holds no values.</summary>
public sealed class StoredEvent
{
    public required Guid EventId { get; init; }

    public required string Kind { get; init; }

    public required int SchemaVersion { get; init; }

    public required Guid SubjectId { get; init; }

    public required long Revision { get; init; }

    public required Instant OccurredAt { get; init; }

    public required Instant RecordedAt { get; init; }

    public required string CorrelationId { get; init; }

    public required Guid CauseId { get; init; }

    public required string Origin { get; init; }

    public required Guid OwnerId { get; init; }

    /// <summary>The device whose command caused it. None for work the host did by itself.</summary>
    public Guid? DeviceId { get; init; }

    public required List<string> ChangedFields { get; init; }

    public string? SubjectKind { get; init; }

    /// <summary>The command that was asked for, or what it did to this subject.</summary>
    public string? Action { get; init; }

    public List<Guid>? ReferenceIds { get; init; }

    internal RecordedEvent ToRecorded() =>
        new(EventId, Kind, SchemaVersion, SubjectId, Revision, ChangedFields, CorrelationId, CauseId);
}

internal sealed record EventDelivery(Guid EventId);

internal sealed class EventLog(
    OperationsDbContext database,
    ChangeScope scope,
    IOutbox jobs,
    IServiceProvider services,
    IEnumerable<ModuleManifest> modules,
    IClock clock) : IEventLog
{
    public async Task AppendAsync(DomainEvent domainEvent, CancellationToken cancellationToken)
    {
        var cause = scope.Current
            ?? throw new InvalidOperationException("Events are appended only while a change is being made.");
        if (!modules.Any(m => m.Events.Contains(domainEvent.Kind)))
        {
            throw new InvalidOperationException($"No module declares the event '{domainEvent.Kind}'.");
        }

        var stored = new StoredEvent
        {
            EventId = OpaqueId.New(),
            Kind = domainEvent.Kind,
            SchemaVersion = domainEvent.SchemaVersion,
            SubjectId = domainEvent.SubjectId,
            Revision = domainEvent.Revision,
            OccurredAt = cause.OccurredAt,
            RecordedAt = StoredTime.From(clock.GetCurrentInstant()),
            CorrelationId = cause.CorrelationId,
            CauseId = cause.Id,
            Origin = cause.Origin,
            OwnerId = cause.OwnerId,
            DeviceId = cause.DeviceId,
            ChangedFields = [.. domainEvent.ChangedFields],
            SubjectKind = domainEvent.SubjectKind,
            Action = domainEvent.Action ?? cause.Action,
            ReferenceIds = domainEvent.References.Count == 0 ? null : [.. domainEvent.References],
        };
        database.Events.Add(stored);
        await database.SaveChangesAsync(cancellationToken);
        scope.Add(stored.EventId);

        // Resolved here, because a subscriber may itself append events.
        foreach (var subscriber in services.GetServices<IEventSubscriber>().Where(s => s.Accepts(stored.Kind)))
        {
            await jobs.EnqueueAsync(
                new JobRequest(
                    JobKinds.ForSubscriber(subscriber.Name),
                    $"{subscriber.Name}:{stored.EventId:N}",
                    JsonSerializer.SerializeToElement(new EventDelivery(stored.EventId))),
                cancellationToken);
        }
    }
}
