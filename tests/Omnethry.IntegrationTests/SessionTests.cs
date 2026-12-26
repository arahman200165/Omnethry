using System.Net;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class SessionTests(PostgresFixture postgres)
{
    private const string Sessions = "/api/v1/sessions";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<HttpStatusCode> ReadAsync(Browser browser, string path = Sessions) =>
        (await browser.Client.GetAsync(path, Cancel)).StatusCode;

    [Fact]
    public async Task Owner_data_needs_a_session()
    {
        await using var host = await TestHost.StartAsync(postgres);
        await host.ClaimAsync();
        var stranger = host.NewBrowser();

        foreach (var path in new[] { Sessions, "/api/v1/preferences", "/api/v1/security-events" })
        {
            await (await stranger.Client.GetAsync(path, Cancel))
                .AssertAsync(HttpStatusCode.Unauthorized, "auth.required");
        }

        var session = await stranger.SessionAsync();
        Assert.Equal("signedOut", session.GetProperty("status").GetString());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, session.GetProperty("userName").ValueKind);
    }

    [Fact]
    public async Task Idle_sessions_lock_and_only_the_password_opens_them()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();

        host.Clock.Advance(Duration.FromMinutes(14));
        Assert.Equal(HttpStatusCode.NoContent,
            (await browser.PostAsync("/api/v1/auth/activity", new { }, epoch)).StatusCode);
        host.Clock.Advance(Duration.FromMinutes(14));
        Assert.Equal("active", await browser.StatusAsync());

        host.Clock.Advance(Duration.FromMinutes(1));
        Assert.Equal("locked", await browser.StatusAsync());
        await (await browser.Client.GetAsync("/api/v1/preferences", Cancel))
            .AssertAsync(HttpStatusCode.Locked, "session.locked");
        await (await browser.PostAsync("/api/v1/auth/activity", new { }, epoch))
            .AssertAsync(HttpStatusCode.Locked, "session.locked");
        await (await browser.CommandAsync("session.revoke_all"))
            .AssertAsync(HttpStatusCode.Locked, "session.locked");
        await (await browser.PostAsync("/api/v1/auth/unlock", new { password = "not the passphrase" }, epoch))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        Assert.Equal(HttpStatusCode.NoContent,
            (await browser.PostAsync("/api/v1/auth/unlock", new { password = TestHost.Password }, epoch)).StatusCode);
        Assert.Equal("active", await browser.StatusAsync());
    }

    [Fact]
    public async Task A_locked_session_can_sign_itself_out_but_nothing_else()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var first = await host.ClaimAsync();
        var second = await host.SignInAsync();
        var firstId = (await first.SessionAsync()).GetProperty("sessionId").GetGuid();
        var secondId = (await second.SessionAsync()).GetProperty("sessionId").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await first.CommandAsync("session.lock", subjectId: firstId)).StatusCode);
        Assert.Equal("locked", await first.StatusAsync());

        await (await first.CommandAsync("session.revoke", subjectId: secondId))
            .AssertAsync(HttpStatusCode.Locked, "session.locked");
        Assert.Equal(HttpStatusCode.OK, (await first.CommandAsync("session.revoke", subjectId: firstId)).StatusCode);

        Assert.Equal("signedOut", await first.StatusAsync());
        Assert.Equal("active", await second.StatusAsync());
    }

    [Fact]
    public async Task Revoking_takes_effect_on_the_next_request()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var first = await host.ClaimAsync();
        var second = await host.SignInAsync();
        var third = await host.SignInAsync();
        var secondId = (await second.SessionAsync()).GetProperty("sessionId").GetGuid();
        Assert.Equal(3, (await first.GetAsync(Sessions)).GetArrayLength());

        await first.CommandAsync("session.revoke", subjectId: secondId);
        Assert.Equal(HttpStatusCode.Unauthorized, await ReadAsync(second));
        Assert.Equal(HttpStatusCode.OK, await ReadAsync(third));

        Assert.Equal(HttpStatusCode.OK, (await first.CommandAsync("session.revoke_all")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await ReadAsync(first));
        Assert.Equal(HttpStatusCode.Unauthorized, await ReadAsync(third));
    }

    [Fact]
    public async Task Sessions_expire_after_30_idle_days_and_90_days_at_most()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var idle = await host.ClaimAsync();
        var used = await host.SignInAsync();
        var epoch = await used.EpochAsync();

        for (var day = 29; day < 90; day += 29)
        {
            host.Clock.Advance(Duration.FromDays(29));
            Assert.Equal("locked", await used.StatusAsync());
            await used.PostAsync("/api/v1/auth/unlock", new { password = TestHost.Password }, epoch);
        }

        Assert.Equal("signedOut", await idle.StatusAsync());
        host.Clock.Advance(Duration.FromDays(4));
        Assert.Equal("signedOut", await used.StatusAsync());
    }

    [Fact]
    public async Task Repeated_wrong_passwords_are_slowed_but_never_locked_out()
    {
        await using var host = await TestHost.StartAsync(postgres);
        await host.ClaimAsync();
        var browser = host.NewBrowser();

        for (var attempt = 0; attempt < 5; attempt++)
        {
            await (await browser.SignInAsync("wrong"))
                .AssertAsync(HttpStatusCode.Unauthorized, "auth.invalid_credentials");
        }

        var slowed = await browser.SignInAsync(TestHost.Password);
        await slowed.AssertAsync(HttpStatusCode.TooManyRequests, "rate_limited");
        Assert.Equal(2, slowed.Headers.RetryAfter!.Delta!.Value.TotalSeconds);

        for (var attempt = 0; attempt < 15; attempt++)
        {
            host.Clock.Advance(Duration.FromMinutes(5));
            await browser.SignInAsync("wrong");
        }

        host.Clock.Advance(Duration.FromMinutes(5));
        Assert.Equal(HttpStatusCode.NoContent, (await browser.SignInAsync(TestHost.Password)).StatusCode);
    }

    [Fact]
    public async Task An_unknown_user_name_reads_the_same_as_a_wrong_password()
    {
        await using var host = await TestHost.StartAsync(postgres);
        await host.ClaimAsync();

        await (await host.NewBrowser().SignInAsync(TestHost.Password, userName: "somebody-else"))
            .AssertAsync(HttpStatusCode.Unauthorized, "auth.invalid_credentials");
    }

    [Fact]
    public async Task Changing_the_password_signs_out_the_other_sessions()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var first = await host.ClaimAsync();
        var second = await host.SignInAsync();
        var epoch = await first.EpochAsync();
        const string next = "a second synthetic passphrase";

        await (await first.PostAsync("/api/v1/auth/password",
                new { currentPassword = "wrong", newPassword = next }, epoch))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        Assert.Equal(HttpStatusCode.NoContent, (await first.PostAsync("/api/v1/auth/password",
            new { currentPassword = TestHost.Password, newPassword = next }, epoch)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, await ReadAsync(first));
        Assert.Equal(HttpStatusCode.Unauthorized, await ReadAsync(second));
        await (await host.NewBrowser().SignInAsync(TestHost.Password))
            .AssertAsync(HttpStatusCode.Unauthorized, "auth.invalid_credentials");
        await host.SignInAsync(next);
    }

    [Fact]
    public async Task Security_events_are_listed_without_secrets_and_kept_180_days()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        await host.NewBrowser().SignInAsync("wrong");

        var types = (await browser.GetAsync("/api/v1/security-events")).EnumerateArray()
            .Select(e => e.GetProperty("type").GetString()).ToList();
        Assert.Equal(["sign_in.failed", "owner.claimed", "host.setup_code_issued"], types);

        host.Clock.Advance(Duration.FromDays(181));
        await using (var scope = host.Factory.Services.CreateAsyncScope())
        {
            foreach (var task in scope.ServiceProvider.GetServices<Kernel.IRetentionTask>())
            {
                await task.PruneAsync(Cancel);
            }
        }

        var later = await host.SignInAsync();
        var remaining = (await later.GetAsync("/api/v1/security-events")).EnumerateArray()
            .Select(e => e.GetProperty("type").GetString()).ToList();
        Assert.Equal(["sign_in.succeeded"], remaining);
    }
}
