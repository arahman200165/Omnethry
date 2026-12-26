using System.Net;
using System.Net.Http.Json;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class WebSecurityTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static HttpRequestMessage SignOutEverywhere(Guid epoch, string? origin, string? antiforgery)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/commands")
        {
            Content = JsonContent.Create(
                new { commandId = Guid.NewGuid(), epoch, type = "session.revoke_all", version = 1 }),
        };
        if (origin is not null)
        {
            request.Headers.Add("Origin", origin);
        }

        if (antiforgery is not null)
        {
            request.Headers.Add("X-Omnethry-Antiforgery", antiforgery);
        }

        return request;
    }

    [Theory]
    [InlineData(null)]
    [InlineData("null")]
    [InlineData("http://attacker.example")]
    [InlineData("http://localhost:3000")]
    [InlineData("https://localhost")]
    public async Task A_change_from_another_origin_is_refused(string? origin)
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        using var request = SignOutEverywhere(await browser.EpochAsync(), origin, await browser.AntiforgeryAsync());

        var response = await browser.Client.SendAsync(request, Cancel);

        await response.AssertAsync(HttpStatusCode.Forbidden, "origin.rejected");
        Assert.Equal("active", await browser.StatusAsync());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("forged-token")]
    public async Task A_change_without_the_antiforgery_token_is_refused(string? token)
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        await browser.AntiforgeryAsync();
        using var request = SignOutEverywhere(await browser.EpochAsync(), Browser.Origin, token);

        var response = await browser.Client.SendAsync(request, Cancel);

        await response.AssertAsync(HttpStatusCode.Forbidden, "antiforgery.invalid");
        Assert.Equal("active", await browser.StatusAsync());
    }

    [Fact]
    public async Task A_rebound_host_name_is_refused_even_with_a_session()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/sessions");
        request.Headers.Host = "attacker.example";

        Assert.Equal(HttpStatusCode.BadRequest, (await browser.Client.SendAsync(request, Cancel)).StatusCode);
    }

    [Fact]
    public async Task The_session_cookie_is_hidden_from_scripts_and_other_sites()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var response = await host.NewBrowser().PostAsync("/api/v1/setup/claim",
            new { setupCode = await host.SetupCodeAsync(), userName = TestHost.UserName, password = TestHost.Password });

        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"),
            c => c.StartsWith("omnethry_session=", StringComparison.Ordinal));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("domain=", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
    }
}
