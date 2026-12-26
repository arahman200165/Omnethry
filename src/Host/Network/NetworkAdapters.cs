using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using Omnethry.Kernel;

namespace Omnethry.Host.Network;

/// <summary>Only IPv4 private ranges: nothing the internet can route to is ever offered.</summary>
internal sealed class NetworkAdapters : INetworkAdapters
{
    public IReadOnlyList<PrivateAddress> PrivateAddresses() =>
    [
        .. NetworkInterface.GetAllNetworkInterfaces()
            .Where(adapter => adapter.OperationalStatus == OperationalStatus.Up
                && adapter.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(adapter => adapter.GetIPProperties().UnicastAddresses
                .Where(unicast => IsPrivate(unicast.Address))
                .Select(unicast => new PrivateAddress(unicast.Address.ToString(), adapter.Name))),
    ];

    public static bool IsPrivate(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (address.AddressFamily != AddressFamily.InterNetwork)
        {
            return false;
        }

        var bytes = address.GetAddressBytes();
        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }
}
