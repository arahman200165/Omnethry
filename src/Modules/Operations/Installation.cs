using NodaTime;

namespace Omnethry.Modules.Operations;

/// <summary>The identity of this installation. There is exactly one row.</summary>
public sealed class Installation
{
    public required Guid Id { get; init; }

    public required Instant CreatedAt { get; init; }

    public bool Singleton { get; private set; } = true;
}
