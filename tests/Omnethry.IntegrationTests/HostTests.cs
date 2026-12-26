using System.Net;
using System.Text.Json;

namespace Omnethry.IntegrationTests;

/// <summary>Behaviour that needs no database.</summary>
public sealed class HostTests : IDisposable
{
    private const string NoDatabase = "Host=127.0.0.1;Port=1;Database=none;Username=none;Timeout=2";

    private readonly string webRoot = Directory.CreateTempSubdirectory("omnethry-web-").FullName;

    public HostTests() => File.WriteAllText(Path.Combine(webRoot, "index.html"), "<title>shell</title>");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(webRoot, recursive: true);

    [Fact]
    public async Task Live_without_a_database_but_not_ready()
    {
        await using var host = HostFactory.Create(NoDatabase);
        using var client = host.CreateClient();

        Assert.Equal("""{"status":"ok"}""", await client.GetStringAsync("/health/live", Cancel));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await client.GetAsync("/health/ready", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Deep_links_serve_the_web_shell_and_must_revalidate()
    {
        await using var host = HostFactory.Create(NoDatabase, webRoot: webRoot);
        using var client = host.CreateClient();

        var response = await client.GetAsync("/inbox", Cancel);

        Assert.Equal("<title>shell</title>", await response.Content.ReadAsStringAsync(Cancel));
        Assert.True(response.Headers.CacheControl!.NoCache);
    }

    [Theory]
    [InlineData("/api/v1/nothing")]
    [InlineData("/health/nothing")]
    public async Task Unknown_api_paths_are_problem_details_not_the_web_shell(string path)
    {
        await using var host = HostFactory.Create(NoDatabase, webRoot: webRoot);
        using var client = host.CreateClient();

        var response = await client.GetAsync(path, Cancel);
        using var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync(Cancel));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal("resource.not_found", problem.RootElement.GetProperty("code").GetString());
        Assert.NotEmpty(problem.RootElement.GetProperty("correlationId").GetString()!);
    }

    [Fact]
    public async Task The_page_gets_a_fresh_style_nonce_and_a_policy_that_names_it()
    {
        File.WriteAllText(Path.Combine(webRoot, "index.html"), "<app-root></app-root>");
        await using var host = HostFactory.Create(NoDatabase, webRoot: webRoot);
        using var client = host.CreateClient();

        var first = await LoadAsync("/");
        var second = await LoadAsync("/index.html");

        Assert.NotEqual(first, second);

        async Task<string> LoadAsync(string path)
        {
            var response = await client.GetAsync(path, Cancel);
            var policy = Assert.Single(response.Headers.GetValues("Content-Security-Policy"));
            var html = await response.Content.ReadAsStringAsync(Cancel);
            var nonce = html.Split('"')[1];

            Assert.Equal($"<app-root ngCspNonce=\"{nonce}\"></app-root>", html);
            Assert.Contains($"style-src 'self' 'nonce-{nonce}'", policy, StringComparison.Ordinal);
            Assert.Contains("default-src 'none'", policy, StringComparison.Ordinal);
            Assert.DoesNotContain("unsafe", policy, StringComparison.Ordinal);
            Assert.Equal("DENY", Assert.Single(response.Headers.GetValues("X-Frame-Options")));
            return nonce;
        }
    }

    [Theory]
    [InlineData("http://127.0.0.1:5180", true)]
    [InlineData("http://localhost:5180", true)]
    [InlineData("http://[::1]:5180", true)]
    [InlineData("http://0.0.0.0:5180", false)]
    [InlineData("http://[::]:5180", false)]
    [InlineData("http://*:80", false)]
    [InlineData("http://192.168.1.20:5180", false)]
    [InlineData("http://omnethry.example", false)]
    public void Only_loopback_addresses_may_be_listened_on(string url, bool allowed) =>
        Assert.Equal(allowed, Omnethry.Host.Security.WebSecurity.IsLoopbackAddress(url));

    [Fact]
    public async Task Unexpected_host_names_are_refused()
    {
        await using var host = HostFactory.Create(NoDatabase);
        using var client = host.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        request.Headers.Host = "attacker.example";

        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(request, Cancel)).StatusCode);
    }
}
