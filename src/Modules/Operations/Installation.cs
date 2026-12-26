using NodaTime;

namespace Omnethry.Modules.Operations;

/// <summary>The identity of this installation. There is exactly one row.</summary>
public sealed class Installation
{
    public required Guid Id { get; init; }

    public required Instant CreatedAt { get; init; }

    /// <summary>
    /// One continuous history of this installation. A restore or rollback gets a new one, so that
    /// nothing prepared against the old history is applied to it.
    /// </summary>
    public required Guid Epoch { get; set; }

    public bool Singleton { get; private set; } = true;
}
