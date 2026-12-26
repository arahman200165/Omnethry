namespace Omnethry.Kernel;

/// <summary>Identifiers are opaque UUIDs. Their order carries no authority.</summary>
public static class OpaqueId
{
    public static Guid New() => Guid.CreateVersion7();
}
