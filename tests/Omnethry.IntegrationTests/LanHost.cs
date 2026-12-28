using System.Buffers.Text;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;

namespace Omnethry.IntegrationTests;

/// <summary>
/// A real host whose "home network" is a second loopback address, so that pairing runs over real
/// TLS without touching the machine's adapters.
/// </summary>
internal sealed class LanHost : IAsyncDisposable
{
    public const string Address = "127.0.0.2";

    private readonly string data;

    private LanHost(TestHost host, string data)
    {
        Host = host;
        this.data = data;
        var listening = host.Factory.Services.GetRequiredService<IServer>().Features
            .Get<IServerAddressesFeature>()!.Addresses.First();
        LocalUri = new Uri($"http://127.0.0.1:{new Uri(listening).Port}");
        Port = FreePort();
    }

    public TestHost Host { get; }

    public Uri LocalUri { get; }

    public int Port { get; }

    public Uri NetworkUri => new($"https://{Address}:{Port}");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public static async Task<LanHost> StartAsync(PostgresFixture postgres)
    {
        var data = Directory.CreateTempSubdirectory("omnethry-test-").FullName;
        var host = await TestHost.StartAsync(
            postgres,
            builder =>
            {
                builder.UseSetting("Data:Directory", data);
                builder.UseSetting("Changes:HeartbeatSeconds", "0.2");
                builder.ConfigureTestServices(services => services.AddSingleton<INetworkAdapters, LoopbackAdapter>());
            },
            kestrel: true);
        return new LanHost(host, data);
    }

    /// <summary>A browser on the host computer.</summary>
    public Browser LocalBrowser() => new(new HttpClient(new HttpClientHandler()) { BaseAddress = LocalUri });

    /// <summary>A browser elsewhere in the home, which has clicked past the certificate warning.</summary>
    public Browser NetworkBrowser() => new(new HttpClient(new HttpClientHandler
    {
        ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
    })
    { BaseAddress = NetworkUri });

    public async Task<Browser> ClaimAsync()
    {
        var browser = LocalBrowser();
        var response = await browser.PostAsync("/api/v1/setup/claim",
            new { setupCode = await Host.SetupCodeAsync(), userName = TestHost.UserName, password = TestHost.Password });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        return browser;
    }

    public async Task<HttpResponseMessage> EnableAsync(Browser browser, int? port = null) =>
        await browser.CommandAsync("network.lan.enable", new { address = Address, port = port ?? Port });

    /// <summary>Turns the listener on and waits until it answers.</summary>
    public async Task<JsonElement> ListenAsync(Browser browser)
    {
        Assert.Equal(HttpStatusCode.OK, (await EnableAsync(browser)).StatusCode);
        return await NetworkAsync(browser, "listening");
    }

    public static async Task<JsonElement> NetworkAsync(Browser browser, string state)
    {
        for (var attempt = 0; ; attempt++)
        {
            var network = await browser.GetAsync("/api/v1/network");
            if (network.GetProperty("state").GetString() == state)
            {
                return network;
            }

            Assert.True(attempt < 100, $"The listener stayed {network.GetProperty("state").GetString()}.");
            await Task.Delay(100, Cancel);
        }
    }

    public static async Task<JsonElement> InviteAsync(Browser browser)
    {
        var response = await browser.PostAsync("/api/v1/pairings", new { }, await browser.EpochAsync());
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    public async Task<Phone> PairAsync(Browser browser, string label = "Synthetic phone")
    {
        var invitation = await InviteAsync(browser);
        var phone = new Phone(NetworkUri, invitation.GetProperty("fingerprint").GetString()!);
        var response = await phone.RedeemAsync(invitation.GetProperty("code").GetString()!, label);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return phone;
    }

    public async ValueTask DisposeAsync()
    {
        await Host.DisposeAsync();
        Directory.Delete(data, recursive: true);
    }

    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Parse(Address), 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private sealed class LoopbackAdapter : INetworkAdapters
    {
        public IReadOnlyList<PrivateAddress> PrivateAddresses() => [new(Address, "Test")];
    }
}

/// <summary>Behaves as the app does: a key of its own, a pinned host key and bearer tokens.</summary>
internal sealed class Phone : IDisposable
{
    private readonly ECDsa key = ECDsa.Create(ECCurve.NamedCurves.nistP256);

    public Phone(Uri host, string fingerprint)
    {
        Client = new HttpClient(new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback = (_, certificate, _, _) =>
                Base64Url.EncodeToString(SHA256.HashData(certificate!.PublicKey.ExportSubjectPublicKeyInfo()))
                    == fingerprint,
        })
        { BaseAddress = host };
    }

    public HttpClient Client { get; }

    public Guid DeviceId { get; private set; }

    public string RefreshToken { get; private set; } = "";

    public string AccessToken { get; private set; } = "";

    public Guid Epoch { get; private set; }

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private string PublicKey => Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());

    private string Sign(byte[] message) => Convert.ToBase64String(
        key.SignData(message, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));

    public async Task<HttpResponseMessage> RedeemAsync(string code, string label = "Synthetic phone")
    {
        var publicKey = PublicKey;
        var response = await Client.PostAsJsonAsync("/api/v1/pairings/redeem",
            new { code, publicKey, label, signature = Sign(PairingService.RedeemMessage(code, publicKey)) }, Cancel);
        if (response.IsSuccessStatusCode)
        {
            var body = await ReadAsync(response);
            DeviceId = body.GetProperty("deviceId").GetGuid();
            Epoch = body.GetProperty("epoch").GetGuid();
            Keep(body);
        }

        return response;
    }

    /// <param name="refreshToken">Another token than the latest, to play a lost reply or a theft.</param>
    public async Task<HttpResponseMessage> RenewAsync(string? refreshToken = null)
    {
        var token = refreshToken ?? RefreshToken;
        var response = await Client.PostAsJsonAsync("/api/v1/device/token",
            new { deviceId = DeviceId, refreshToken = token, signature = Sign(PairingService.RenewMessage(DeviceId, token)) },
            Cancel);
        if (response.IsSuccessStatusCode)
        {
            Keep(await ReadAsync(response));
        }

        return response;
    }

    public async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", AccessToken);
        request.Headers.Add("If-Omnethry-Epoch", Epoch.ToString());
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, Cancel);
    }

    public Task<HttpResponseMessage> GetAsync(string path) => SendAsync(HttpMethod.Get, path);

    public Task<HttpResponseMessage> PostAsync(string path, object? body = null) =>
        SendAsync(HttpMethod.Post, path, body ?? new { });

    public Task<HttpResponseMessage> ConfirmPasswordAsync(string password = TestHost.Password) =>
        SendAsync(HttpMethod.Post, "/api/v1/auth/confirm", new { password });

    public Task<HttpResponseMessage> CommandAsync(
        string type, object? payload = null, Guid? subjectId = null, long? expectedRevision = null,
        Guid? commandId = null) =>
        SendAsync(HttpMethod.Post, "/api/v1/commands", new
        {
            commandId = commandId ?? Guid.NewGuid(),
            epoch = Epoch,
            type,
            version = 1,
            subjectId,
            expectedRevision,
            occurredAt = Browser.OccurredAt,
            payload = payload ?? new { },
        });

    public static Task<JsonElement> ReadAsync(HttpResponseMessage response) =>
        response.Content.ReadFromJsonAsync<JsonElement>(Cancel);

    public void Dispose()
    {
        Client.Dispose();
        key.Dispose();
    }

    private void Keep(JsonElement body)
    {
        RefreshToken = body.GetProperty("refreshToken").GetString()!;
        AccessToken = body.GetProperty("accessToken").GetString()!;
    }
}
