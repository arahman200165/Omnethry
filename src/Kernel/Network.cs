namespace Omnethry.Kernel;

/// <summary>An address of this computer on a private network.</summary>
public sealed record PrivateAddress(string Address, string Adapter);

public interface INetworkAdapters
{
    IReadOnlyList<PrivateAddress> PrivateAddresses();
}
