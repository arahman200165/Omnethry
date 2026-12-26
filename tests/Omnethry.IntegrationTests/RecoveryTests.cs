using System.Net;
using NodaTime;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class RecoveryTests(PostgresFixture postgres)
{
    private const string Recover = "/api/v1/auth/recover";
    private const string Next = "a recovered synthetic passphrase";

    private static object Request(string code, string newPassword = Next) => new { code, newPassword };

    [Fact]
    public async Task A_recovery_code_resets_the_password_once()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var owner = await host.ClaimAsync();
        var codes = await owner.GenerateRecoveryCodesAsync();

        var recovered = host.NewBrowser();
        Assert.Equal(HttpStatusCode.NoContent, (await recovered.PostAsync(Recover, Request(codes[0]))).StatusCode);

        Assert.Equal("active", await recovered.StatusAsync());
        Assert.Equal("signedOut", await owner.StatusAsync());
        Assert.Equal(9, (await recovered.SessionAsync()).GetProperty("recoveryCodesRemaining").GetInt32());
        await host.SignInAsync(Next);
        await (await host.NewBrowser().SignInAsync(TestHost.Password))
            .AssertAsync(HttpStatusCode.Unauthorized, "auth.invalid_credentials");
        await (await host.NewBrowser().PostAsync(Recover, Request(codes[0])))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "recovery.code_invalid");
    }

    [Fact]
    public async Task A_weak_new_password_leaves_the_code_unspent()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var owner = await host.ClaimAsync();
        var codes = await owner.GenerateRecoveryCodesAsync();
        var browser = host.NewBrowser();

        await (await browser.PostAsync(Recover, Request(codes[0], "short")))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        await host.SignInAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await browser.PostAsync(Recover, Request(codes[0]))).StatusCode);
    }

    [Fact]
    public async Task New_codes_replace_old_ones_and_need_the_password_after_setup()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var owner = await host.ClaimAsync();
        var first = await owner.GenerateRecoveryCodesAsync();
        await owner.CommandAsync("recovery_codes.confirm");

        await (await owner.PostAsync("/api/v1/auth/recovery-codes", new { }, await owner.EpochAsync()))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
        var second = await owner.GenerateRecoveryCodesAsync(TestHost.Password);

        await (await host.NewBrowser().PostAsync(Recover, Request(first[0])))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "recovery.code_invalid");
        Assert.Equal(HttpStatusCode.NoContent,
            (await host.NewBrowser().PostAsync(Recover, Request(second[0]))).StatusCode);
    }

    [Fact]
    public async Task With_every_code_lost_the_host_console_can_reset()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var owner = await host.ClaimAsync();

        var code = await host.ResetCodeAsync();

        Assert.Equal("signedOut", await owner.StatusAsync());
        var browser = host.NewBrowser();
        Assert.Equal(HttpStatusCode.NoContent, (await browser.PostAsync(Recover, Request(code))).StatusCode);
        await host.SignInAsync(Next);
        await (await host.NewBrowser().PostAsync(Recover, Request(code)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "recovery.code_invalid");

        var expired = await host.ResetCodeAsync();
        host.Clock.Advance(Duration.FromMinutes(15));
        await (await host.NewBrowser().PostAsync(Recover, Request(expired)))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "recovery.code_invalid");
    }

    /// <summary>A backup leaves the secret schema behind, so this is what a restore looks like.</summary>
    [Fact]
    public async Task A_restored_host_stays_claimed_and_is_reopened_from_the_console()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var owner = await host.ClaimAsync();
        await owner.GenerateRecoveryCodesAsync();
        await owner.CommandAsync("recovery_codes.confirm");
        await host.Database.ExecuteAsMigratorAsync(
            """
            TRUNCATE identity_secrets.credential, identity_secrets.recovery_code, identity_secrets.session,
              identity_secrets.host_code, identity_secrets.throttle
            """, TestContext.Current.CancellationToken);

        var browser = host.NewBrowser();
        var session = await browser.SessionAsync();
        Assert.Equal("signedOut", session.GetProperty("status").GetString());
        Assert.True(session.GetProperty("passwordResetRequired").GetBoolean());
        await (await browser.SignInAsync(TestHost.Password))
            .AssertAsync(HttpStatusCode.Conflict, "auth.password_reset_required");
        await Assert.ThrowsAsync<Kernel.RequestRefusedException>(() => host.SetupCodeAsync());

        var response = await browser.PostAsync(Recover, Request(await host.ResetCodeAsync()));

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal("recoveryCodes", (await browser.SessionAsync()).GetProperty("setupStep").GetString());
    }
}
