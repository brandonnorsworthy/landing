using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using Microsoft.Extensions.Options;

namespace Landing.Api.Services;

public sealed class AddressGuardOptions
{
    /// <summary>
    /// Tests and development only: lets lookups and status checks reach loopback, where the tests' fake
    /// sites listen. Leave it false on a real deployment. It opens nothing else.
    /// </summary>
    public bool AllowLoopback { get; set; }
}

/// <summary>An <see cref="HttpRequestException"/> for a host with no address the site may connect to.</summary>
public sealed class AddressRefusedException() : HttpRequestException("address not allowed");

/// <summary>
/// Keeps lookups and status checks away from the site's own container and Docker's networks (server-side
/// request forgery). Runs at connect time, on the address actually used, so redirects are covered and a
/// name can't resolve differently between the check and the connection. LAN addresses stay reachable.
/// </summary>
public sealed class AddressGuard(IOptions<AddressGuardOptions> options, ILogger<AddressGuard> log)
{
    private static readonly IPNetwork[] AlwaysRefused =
    [
        IPNetwork.Parse("0.0.0.0/8"),
        IPNetwork.Parse("169.254.0.0/16"), // link-local, including the usual cloud metadata address
        IPNetwork.Parse("172.16.0.0/12"), // Docker's default ranges
        IPNetwork.Parse("224.0.0.0/4"), // multicast
        IPNetwork.Parse("255.255.255.255/32"),
        IPNetwork.Parse("::/128"),
        IPNetwork.Parse("fe80::/10"),
        IPNetwork.Parse("ff00::/8"),
        IPNetwork.Parse("fd00:ec2::254/128"), // cloud metadata over IPv6
    ];

    private readonly bool _inContainer = string.Equals(
        Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER"), "true", StringComparison.OrdinalIgnoreCase);

    /// <summary>The decision itself. <paramref name="attached"/> only counts inside a container.</summary>
    public static bool Refuses(IPAddress address, bool inContainer, IEnumerable<IPNetwork> attached, bool allowLoopback)
    {
        var a = Unwrap(address);
        if (IPAddress.IsLoopback(a))
        {
            return !allowLoopback;
        }

        return AlwaysRefused.Any(n => n.Contains(a)) || (inContainer && attached.Any(n => n.Contains(a)));
    }

    /// <summary>For <see cref="SocketsHttpHandler.ConnectCallback"/>: resolve, drop refused addresses, connect to what's left.</summary>
    public async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken ct)
    {
        var (host, port) = (context.DnsEndPoint.Host, context.DnsEndPoint.Port);
        IPAddress[] resolved = IPAddress.TryParse(host, out var literal) ? [literal] : await Dns.GetHostAddressesAsync(host, ct);
        IReadOnlyList<IPNetwork> attached = _inContainer ? AttachedNetworks() : [];

        SocketException? failure = null;
        var refused = false;
        foreach (var address in resolved.Select(Unwrap))
        {
            if (Refuses(address, _inContainer, attached, options.Value.AllowLoopback))
            {
                log.LogDebug("Refused to connect to {Host} at {Address}", host, address);
                refused = true;
                continue;
            }

            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, port), ct);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException ex)
            {
                socket.Dispose();
                failure = ex;
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }

        // An allowed address that didn't answer says more than "refused"; the probe reads the socket error.
        if (failure is not null)
        {
            throw failure;
        }

        throw refused ? new AddressRefusedException() : new SocketException((int)SocketError.HostNotFound);
    }

    private static IPAddress Unwrap(IPAddress a) => a.IsIPv4MappedToIPv6 ? a.MapToIPv4() : a;

    /// <summary>Every subnet this machine's interfaces are on. Read per connection: networks can be attached later.</summary>
    private static List<IPNetwork> AttachedNetworks() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(i => i.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(i => i.GetIPProperties().UnicastAddresses)
            .Where(u => u.PrefixLength > 0)
            .Select(u => Subnet(u.Address, u.PrefixLength))
            .ToList();

    /// <summary>The network an interface address belongs to: the address with its host bits cleared.</summary>
    public static IPNetwork Subnet(IPAddress address, int prefixLength)
    {
        var bytes = address.GetAddressBytes();
        for (var i = 0; i < bytes.Length; i++)
        {
            var keep = Math.Clamp(prefixLength - (i * 8), 0, 8);
            bytes[i] &= (byte)(0xFF << (8 - keep));
        }

        return new IPNetwork(new IPAddress(bytes), prefixLength);
    }
}
