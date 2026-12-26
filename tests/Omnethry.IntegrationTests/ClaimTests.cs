using System.Net;
using NodaTime;
using Omnethry.Modules.Identity;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class ClaimTests(PostgresFixture postgres)
{
    private const string Claim = "/api/v1/setup/claim";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static object Request(string setupCode, string password = TestHost.Password) =>
        new { setupCode, userName = TestHost.UserName, password };

    [Fact]
    public async Task A_fresh_host_is_claimed_exactly_once()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = host.NewBrowser();
        Assert.Equal("unclaimed", await browser.StatusAsync());
        var code = await host.SetupCodeAsync();

        // Typed by hand: lower case and no dashes.
        var response = await browser.PostAsync(Claim, Request(code.Replace("-", "").ToLowerInvariant()));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var session = await browser.SessionAsync();
        Assert.Equal("active", session.GetProperty("status").GetString());
        Assert.Equal("recoveryCodes", session.GetProperty("setupStep").GetString());
        await (await host.NewBrowser().PostAsync(Claim, Request(code)))
            .AssertAsync(HttpStatusCode.Conflict, "setup.already_claimed");
        var refused = await Assert.ThrowsAsync<Kernel.RequestRefusedException>(() => host.SetupCodeAsync());
        Assert.Equal("setup.already_claimed", refused.Code);
    }

    [Fact]
    public async Task Simultaneous_claims_leave_one_owner()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var code = await host.SetupCodeAsync();
        var browsers = Enumerable.Range(0, 4).Select(_ => host.NewBrowser()).ToList();

        var responses = await Task.WhenAll(browsers.Select(b => b.PostAsync(Claim, Request(code))));

        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.All(responses, r => Assert.True((int)r.StatusCode < 500, r.StatusCode.ToString()));
    }

    [Fact]
    public async Task Without_the_current_code_nobody_can_claim()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = host.NewBrowser();
        await (await browser.PostAsync(Claim, Request("AAAA-AAAA-AAAA")))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "setup.code_invalid");

        var replaced = await host.SetupCodeAsync();
        var expired = await host.SetupCodeAsync();
        await (await browser.PostAsync(Claim, Request(replaced)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "setup.code_invalid");
        host.Clock.Advance(Duration.FromMinutes(15));
        await (await browser.PostAsync(Claim, Request(expired)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "setup.code_invalid");
    }

    [Fact]
    public async Task Five_wrong_guesses_burn_the_setup_code()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = host.NewBrowser();
        var code = await host.SetupCodeAsync();

        for (var guess = 0; guess < 5; guess++)
        {
            host.Clock.Advance(Duration.FromSeconds(10));
            await (await browser.PostAsync(Claim, Request("AAAA-AAAA-AAAA")))
                .AssertAsync(HttpStatusCode.UnprocessableEntity, "setup.code_invalid");
        }

        host.Clock.Advance(Duration.FromSeconds(10));
        await (await browser.PostAsync(Claim, Request(code)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "setup.code_invalid");
    }

    [Theory]
    [InlineData("seven77")]
    [InlineData("password123")]
    [InlineData("aaaaaaaaaaaa")]
    [InlineData(TestHost.UserName)]
    public async Task A_weak_password_is_refused_and_the_code_survives(string password)
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = host.NewBrowser();
        var code = await host.SetupCodeAsync();

        await (await browser.PostAsync(Claim, Request(code, password)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        Assert.Equal("unclaimed", await browser.StatusAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await browser.PostAsync(Claim, Request(code))).StatusCode);
    }

    [Fact]
    public async Task Setup_resumes_at_the_step_it_stopped_at()
    {
        await using var host = await TestHost.StartAsync(postgres);
        await host.ClaimAsync();
        var values = new
        {
            language = "en",
            region = "en-GB",
            timeZone = "Europe/London",
            weekStart = "monday",
            currency = "GBP",
            theme = "dark",
        };

        // The browser was closed after claiming; signing in again picks the step up.
        var browser = await host.SignInAsync();
        await (await browser.CommandAsync("setup.complete", values, expectedRevision: 1))
            .AssertAsync(HttpStatusCode.Conflict, "setup.recovery_codes_required");
        await (await browser.CommandAsync("recovery_codes.confirm"))
            .AssertAsync(HttpStatusCode.Conflict, "setup.recovery_codes_required");

        var codes = await browser.GenerateRecoveryCodesAsync();
        Assert.Equal(OwnerService.RecoveryCodeCount, codes.Distinct().Count());
        Assert.Equal(HttpStatusCode.OK, (await browser.CommandAsync("recovery_codes.confirm")).StatusCode);
        Assert.Equal("preferences", (await browser.SessionAsync()).GetProperty("setupStep").GetString());

        Assert.Equal(HttpStatusCode.OK,
            (await browser.CommandAsync("setup.complete", values, expectedRevision: 1)).StatusCode);

        Assert.Equal("complete", (await browser.SessionAsync()).GetProperty("setupStep").GetString());
        var saved = await browser.GetAsync("/api/v1/preferences");
        Assert.Equal(2, saved.GetProperty("revision").GetInt64());
        Assert.Equal("Europe/London", saved.GetProperty("values").GetProperty("timeZone").GetString());
    }

    [Fact]
    public async Task Stored_secrets_are_hashes_and_never_reach_a_log()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var setupCode = await host.SetupCodeAsync();
        var browser = host.NewBrowser();
        await browser.PostAsync(Claim, Request(setupCode));
        var codes = await browser.GenerateRecoveryCodesAsync();
        await browser.SignInAsync("wrong synthetic passphrase");
        var resetCode = await host.ResetCodeAsync();
        const string next = "another synthetic passphrase";
        await host.NewBrowser().PostAsync("/api/v1/auth/recover", new { code = codes[0], newPassword = next });

        var log = string.Join('\n', host.Logs.Lines);
        var secrets = new[] { setupCode, resetCode, TestHost.Password, next, TestHost.UserName, "wrong synthetic" };
        Assert.All(secrets.Concat(codes), secret => Assert.DoesNotContain(secret, log, StringComparison.Ordinal));

        await using var connection = new Npgsql.NpgsqlConnection(host.Database.Runtime);
        await connection.OpenAsync(Cancel);
        await using var command = new Npgsql.NpgsqlCommand(
            """
            SELECT coalesce(string_agg(row_to_json(t)::text, ''), '') FROM (
              SELECT to_jsonb(c) AS row FROM identity_secrets.credential c
              UNION ALL SELECT to_jsonb(r) FROM identity_secrets.recovery_code r
              UNION ALL SELECT to_jsonb(s) FROM identity_secrets.session s
              UNION ALL SELECT to_jsonb(e) FROM identity.security_event e) t
            """, connection);
        var stored = (string)(await command.ExecuteScalarAsync(Cancel))!;
        Assert.All(codes.Append(next), secret =>
        {
            Assert.DoesNotContain(secret, stored, StringComparison.Ordinal);
            Assert.DoesNotContain(secret.Replace("-", ""), stored, StringComparison.Ordinal);
        });
    }
}
