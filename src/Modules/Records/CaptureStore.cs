using NodaTime;

namespace Omnethry.Modules.Records;

/// <summary>Where a capture came from.</summary>
public enum CaptureSource
{
    Web,
    Android,

    /// <summary>Shared into the Android app from another one.</summary>
    AndroidShare,
}

/// <summary>
/// What the owner captured, exactly as it arrived. It is never rewritten, and it stays when the
/// record is filed or turned into something else.
/// </summary>
public sealed class StoredCapture
{
    public const int TextLength = 50_000;
    public const int SourceAppLength = 100;

    public required Guid EntityId { get; init; }

    public required string Text { get; init; }

    public required CaptureSource Source { get; init; }

    /// <summary>A title the sharing app supplied.</summary>
    public string? SourceTitle { get; init; }

    public string? SourceApp { get; init; }

    /// <summary>When the client says it was captured, which can be long before it arrived.</summary>
    public required Instant CapturedAt { get; init; }

    public required Instant ReceivedAt { get; init; }

    /// <summary>The project asked for, whether or not it could be given. It recognises a repeat.</summary>
    public Guid? ChosenProject { get; init; }

    public LocalDate? ChosenDue { get; init; }
}

/// <summary>A record's place in the Inbox. It is independent of what kind of record it is.</summary>
public sealed class InboxEntry
{
    public required Guid EntityId { get; init; }

    public required Guid OwnerId { get; init; }

    /// <summary>When the entry was closed, or none while it is in the Inbox.</summary>
    public Instant? FiledAt { get; set; }

    /// <summary>Closed by a conversion, so undoing the conversion opens it again.</summary>
    public bool ClosedByConversion { get; set; }

    public LocalDate? DeferUntil { get; set; }

    /// <summary>
    /// Where it sorts, and from when it shows: the capture's arrival, or the start of the day it
    /// was deferred to.
    /// </summary>
    public required Instant SurfacedAt { get; set; }

    public bool Open => FiledAt is null;
}
