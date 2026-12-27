using NodaTime;

namespace Omnethry.Modules.Planning;

/// <summary>Where a task stands. Done and cancelled are left only by reopening.</summary>
public enum TaskState
{
    Open,
    Doing,
    Waiting,
    Done,
    Cancelled,
}

public enum ProjectState
{
    Active,
    OnHold,
    Completed,
    Cancelled,
}

/// <summary>The names states are stored and sent under.</summary>
public static class StateNames
{
    public static string Of(TaskState state) => state switch
    {
        TaskState.Open => "open",
        TaskState.Doing => "doing",
        TaskState.Waiting => "waiting",
        TaskState.Done => "done",
        _ => "cancelled",
    };

    public static string Of(ProjectState state) => state switch
    {
        ProjectState.Active => "active",
        ProjectState.OnHold => "onHold",
        ProjectState.Completed => "completed",
        _ => "cancelled",
    };

    public static bool Finished(TaskState state) => state is TaskState.Done or TaskState.Cancelled;

    public static bool Closed(ProjectState state) => state is ProjectState.Completed or ProjectState.Cancelled;
}

/// <summary>
/// The planning side of a task. Its title, lifecycle and text belong to the record. The row stays
/// while the record is a capture again, and a capture given a due date has one too.
/// </summary>
public sealed class StoredTask
{
    public const int ReasonLength = 500;
    public const int LargestEstimate = 1_000_000;

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public TaskState State { get; set; }

    public required Instant CreatedAt { get; init; }

    /// <summary>1 is highest, 4 lowest, or none.</summary>
    public int? Priority { get; set; }

    public int? EstimateMinutes { get; set; }

    public LocalDate? Due { get; set; }

    public LocalDate? Planned { get; set; }

    public string? WaitingReason { get; set; }

    public Instant? CompletedAt { get; set; }
}

public sealed class StoredChecklistItem
{
    public const int TextLength = 500;
    public const int Limit = 100;

    public required Guid Id { get; init; }

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public required string Text { get; set; }

    public bool Done { get; set; }

    public required int Position { get; set; }
}

public sealed class StoredProject
{
    public const int OutcomeLength = 2000;

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public ProjectState State { get; set; }

    public required string Outcome { get; set; }

    public LocalDate? TargetDate { get; set; }

    public required Instant CreatedAt { get; init; }
}

/// <summary>Which project a record belongs to, and where in its order. A record has at most one.</summary>
public sealed class StoredProjectItem
{
    public required Guid RecordId { get; init; }

    public required Guid OwnerId { get; init; }

    public required Guid ProjectId { get; set; }

    public required int Position { get; set; }
}

/// <summary>Every change of state, so that a later review can say what was finished when.</summary>
public sealed class StoredStatusChange
{
    public required Guid Id { get; init; }

    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    public required string FromState { get; init; }

    public required string ToState { get; init; }

    /// <summary>Whether it took back an earlier end.</summary>
    public bool Correction { get; init; }

    public required Instant At { get; init; }
}
