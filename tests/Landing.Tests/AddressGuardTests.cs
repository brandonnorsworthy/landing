using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using Landing.Api.Domain;
using Landing.Api.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Landing.Tests;

public sealed class AddressGuardTests
{
    // What a container on one user-defined IPv4 and IPv6 network would report.
    private static readonly IPNetwork[] Attached =
    [
        AddressGuard.Subnet(IPAddress.Parse("192.168.144.2"), 20),
        AddressGuard.Subnet(IPAddress.Parse("fd12:3456::2"), 64),
    ];

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("127.200.3.4")]
    [InlineData("::1")]
    [InlineData("0.0.0.0")]
    [InlineData("0.1.2.3")]
    [InlineData("::")]
    [InlineData("169.254.169.254")]
    [InlineData("fe80::1")]
    [InlineData("fd00:ec2::254")]
    [InlineData("224.0.0.1")]
    [InlineData("239.255.255.250")]
    [InlineData("ff02::1")]
    [InlineData("255.255.255.255")]
    [InlineData("172.16.0.1")]
    [InlineData("172.17.0.1")]
    [InlineData("172.31.255.254")]
    [InlineData("::ffff:127.0.0.1")]
    [InlineData("::ffff:172.18.0.5")]
    [InlineData("::ffff:169.254.169.254")]
    public void Refused_everywhere(string address)
    {
        Assert.True(AddressGuard.Refuses(IPAddress.Parse(address), false, [], false));
        Assert.True(AddressGuard.Refuses(IPAddress.Parse(address), true, Attached, false));
    }

    [Theory]
    [InlineData("192.168.5.100")]
    [InlineData("192.168.1.1")]
    [InlineData("192.168.143.255")]
    [InlineData("192.168.160.1")]
    [InlineData("10.0.0.5")]
    [InlineData("172.15.255.255")]
    [InlineData("172.32.0.1")]
    [InlineData("93.184.216.34")]
    [InlineData("::ffff:192.168.5.100")]
    [InlineData("fd12:3457::1")]
    [InlineData("2001:db8::1")]
    public void Allowed_everywhere(string address)
    {
        Assert.False(AddressGuard.Refuses(IPAddress.Parse(address), false, [], false));
        Assert.False(AddressGuard.Refuses(IPAddress.Parse(address), true, Attached, false));
    }

    [Theory]
    [InlineData("192.168.144.1")]
    [InlineData("192.168.159.254")]
    [InlineData("::ffff:192.168.144.9")]
    [InlineData("fd12:3456::1")]
    public void Own_subnets_are_refused_only_in_a_container(string address)
    {
        Assert.True(AddressGuard.Refuses(IPAddress.Parse(address), true, Attached, false));
        Assert.False(AddressGuard.Refuses(IPAddress.Parse(address), false, Attached, false));
    }

    [Fact]
    public void Test_switch_allows_loopback_and_nothing_else()
    {
        Assert.False(new AddressGuardOptions().AllowLoopback);
        Assert.False(AddressGuard.Refuses(IPAddress.Loopback, false, [], true));
        Assert.False(AddressGuard.Refuses(IPAddress.IPv6Loopback, true, Attached, true));
        Assert.True(AddressGuard.Refuses(IPAddress.Any, false, [], true));
        Assert.True(AddressGuard.Refuses(IPAddress.Parse("172.17.0.1"), false, [], true));
    }

    private static ServiceProvider Clients(bool allowLoopback) => new ServiceCollection()
        .AddLandingHttpClients()
        .Configure<AddressGuardOptions>(o => o.AllowLoopback = allowLoopback)
        .BuildServiceProvider();

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("localhost")]
    [InlineData("[::1]")]
    [InlineData("[::ffff:127.0.0.1]")]
    [InlineData("0.0.0.0")]
    public async Task Refused_status_check_says_why(string host)
    {
        await using var site = await FakeSite.StartAsync();
        await using var services = Clients(allowLoopback: false);
        var probe = new LinkProbe(services.GetRequiredService<IHttpClientFactory>(), Options.Create(new StatusCheckerOptions()));

        var result = await probe.ProbeAsync($"http://{host}:{new Uri(site.BaseUrl).Port}/ok", CancellationToken.None);

        Assert.Equal(LinkStatus.Down, result.Status);
        Assert.Equal("address not allowed", result.Detail);
    }

    [Fact]
    public async Task Redirect_to_a_refused_address_is_not_followed()
    {
        // The mapped form of 0.0.0.0 reaches the same local server, so only the guard stands between
        // the redirect and a 200. (A plain HttpClient refuses to dial the bare 0.0.0.0 by itself.)
        await using var site = await FakeSite.StartAsync();
        var target = $"http://[::ffff:0.0.0.0]:{new Uri(site.BaseUrl).Port}/ok";
        var url = new Uri($"{site.BaseUrl}/redirect?to={Uri.EscapeDataString(target)}");

        using var unguarded = new HttpClient();
        Assert.Equal("fine", await unguarded.GetStringAsync(url));

        await using var services = Clients(allowLoopback: true);
        var http = services.GetRequiredService<IHttpClientFactory>().CreateClient(HttpClientSetup.Inspector);
        var ex = await Assert.ThrowsAsync<HttpRequestException>(() => http.GetAsync(url));
        Assert.IsType<AddressRefusedException>(ex.InnerException);
    }

    [Fact]
    public async Task Tls_still_names_the_original_host()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var sni = new TaskCompletionSource<string>();
        var server = Task.Run(async () =>
        {
            using var client = await listener.AcceptTcpClientAsync();
            await using var tls = new SslStream(client.GetStream());
            try
            {
                // Record the name the client asked for, then give up: no certificate needed.
                await tls.AuthenticateAsServerAsync(new SslServerAuthenticationOptions
                {
                    ServerCertificateSelectionCallback = (_, name) =>
                    {
                        sni.TrySetResult(name ?? "");
                        return null!;
                    },
                });
            }
            catch (Exception ex) when (ex is System.Security.Authentication.AuthenticationException or NotSupportedException)
            {
            }
        });

        await using var services = Clients(allowLoopback: true);
        var http = services.GetRequiredService<IHttpClientFactory>().CreateClient(HttpClientSetup.Probe);
        http.Timeout = TimeSpan.FromSeconds(10);
        await Assert.ThrowsAsync<HttpRequestException>(() => http.GetAsync(new Uri($"https://localhost:{port}/")));

        Assert.Equal("localhost", await sni.Task.WaitAsync(TimeSpan.FromSeconds(5)));
        await server;
    }
}
