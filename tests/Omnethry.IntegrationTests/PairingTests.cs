using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Kernel;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class PairingTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_phone_pairs_over_the_network_and_reads_as_the_owner()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        var network = await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);

        var capabilities = await Phone.ReadAsync(await phone.GetAsync("/api/v1/capabilities"));
        Assert.Equal(phone.DeviceId, capabilities.GetProperty("deviceId").GetGuid());
        Assert.Equal(phone.Epoch, capabilities.GetProperty("epoch").GetGuid());
        Assert.NotEqual(Guid.Empty, capabilities.GetProperty("installationId").GetGuid());
        Assert.Contains($"{LanHost.Address}:{lan.Port}",
            capabilities.GetProperty("addresses").EnumerateArray().Select(a => a.GetString()));
        Assert.Equal(HttpStatusCode.OK, (await phone.GetAsync("/api/v1/preferences")).StatusCode);

        var devices = await owner.GetAsync("/api/v1/devices");
        Assert.Equal("Synthetic phone", Assert.Single(devices.EnumerateArray()).GetProperty("label").GetString());
        var events = await owner.GetAsync("/api/v1/security-events");
        var types = events.EnumerateArray().Select(e => e.GetProperty("type").GetString()).ToList();
        Assert.Contains("device.paired", types);
        Assert.Contains("pairing.invited", types);
        Assert.Contains("network.lan_enabled", types);
        Assert.NotNull(network.GetProperty("fingerprint").GetString());

        // Neither a token nor the code is ever logged.
        Assert.DoesNotContain(lan.Host.Logs.Lines, line =>
            line.Contains(phone.AccessToken, StringComparison.Ordinal)
            || line.Contains(phone.RefreshToken, StringComparison.Ordinal));
    }

    [Fact]
    public async Task An_invitation_works_once_and_only_for_five_minutes()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        var invitation = await LanHost.InviteAsync(owner);
        var code = invitation.GetProperty("code").GetString()!;
        var fingerprint = invitation.GetProperty("fingerprint").GetString()!;
        using var first = new Phone(lan.NetworkUri, fingerprint);
        using var second = new Phone(lan.NetworkUri, fingerprint);

        Assert.Equal(HttpStatusCode.OK, (await first.RedeemAsync(code)).StatusCode);
        await (await second.RedeemAsync(code))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "pairing.code_invalid");

        var later = (await LanHost.InviteAsync(owner)).GetProperty("code").GetString()!;
        lan.Host.Clock.Advance(Duration.FromMinutes(5));
        await (await second.RedeemAsync(later))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "pairing.code_invalid");
    }

    [Fact]
    public async Task A_phone_refuses_a_host_whose_key_it_did_not_pin()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var stranger = new Phone(lan.NetworkUri, "not-the-fingerprint");

        await Assert.ThrowsAsync<HttpRequestException>(() => stranger.GetAsync("/api/v1/capabilities"));
    }

    [Fact]
    public async Task Access_runs_out_and_is_renewed_with_a_rotating_token()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);

        lan.Host.Clock.Advance(Duration.FromMinutes(10));
        Assert.Equal(HttpStatusCode.Unauthorized, (await phone.GetAsync("/api/v1/capabilities")).StatusCode);

        var first = phone.RefreshToken;
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
        Assert.NotEqual(first, phone.RefreshToken);
        Assert.Equal(HttpStatusCode.OK, (await phone.GetAsync("/api/v1/capabilities")).StatusCode);

        // Once the new token has been used, the old one is spent.
        await (await phone.RenewAsync(first)).AssertAsync(HttpStatusCode.Unauthorized, "device.grant_invalid");
        Assert.Contains("device.renewal_refused", (await owner.GetAsync("/api/v1/security-events"))
            .EnumerateArray().Select(e => e.GetProperty("type").GetString()));
    }

    [Fact]
    public async Task A_lost_reply_can_be_asked_for_again()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        var held = phone.RefreshToken;

        // Twice the reply goes astray, and the phone still holds the token it started with.
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync(held)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync(held)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
    }

    [Fact]
    public async Task A_copied_token_is_useless_without_the_device_key()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        var network = await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        using var thief = new Phone(lan.NetworkUri, network.GetProperty("fingerprint").GetString()!);
        typeof(Phone).GetProperty(nameof(Phone.DeviceId))!.SetValue(thief, phone.DeviceId);

        await (await thief.RenewAsync(phone.RefreshToken))
            .AssertAsync(HttpStatusCode.Unauthorized, "device.grant_invalid");
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
    }

    [Fact]
    public async Task A_phone_away_for_90_days_must_pair_again()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);

        lan.Host.Clock.Advance(Duration.FromDays(89));
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
        lan.Host.Clock.Advance(Duration.FromDays(90));
        await (await phone.RenewAsync()).AssertAsync(HttpStatusCode.Unauthorized, "device.unpaired");
    }

    [Fact]
    public async Task An_unpaired_phone_is_refused_at_once_and_its_stream_ends()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        using var response = await phone.GetAsync("/api/v1/changes");
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(Cancel));
        Assert.StartsWith("data:", await reader.ReadLineAsync(Cancel), StringComparison.Ordinal);

        Assert.Equal(HttpStatusCode.OK,
            (await owner.CommandAsync("device.revoke", subjectId: phone.DeviceId)).StatusCode);

        var rest = await reader.ReadToEndAsync(Cancel).WaitAsync(TimeSpan.FromSeconds(10), Cancel);
        Assert.Contains("\"topic\":\"session\"", rest, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Unauthorized, (await phone.GetAsync("/api/v1/capabilities")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await phone.CommandAsync("preferences.update")).StatusCode);
        await (await phone.RenewAsync()).AssertAsync(HttpStatusCode.Unauthorized, "device.unpaired");
    }

    [Fact]
    public async Task A_credential_ended_after_authentication_cannot_commit()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        var epoch = await owner.EpochAsync();
        var ownerId = Guid.NewGuid();

        foreach (var context in new CommandContext[]
        {
            new(ownerId, null, false, Guid.NewGuid(), "test"),
            new(ownerId, Guid.NewGuid(), false, Devices.Browser, "test"),
        })
        {
            await using var scope = lan.Host.Factory.Services.CreateAsyncScope();
            var refused = await Assert.ThrowsAsync<RequestRefusedException>(() =>
                scope.ServiceProvider.GetRequiredService<CommandDispatcher>().DispatchAsync(
                    new CommandEnvelope("session.revoke_all", 1, Guid.NewGuid(), epoch,
                        OccurredAt: Browser.OccurredAt), context, Cancel));
            Assert.Equal("auth.required", refused.Code);
        }

        Assert.Equal("active", await owner.StatusAsync());
    }

    [Fact]
    public async Task Each_device_has_its_own_receipts()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        var commandId = Guid.NewGuid();

        var rename = await phone.CommandAsync(
            "device.rename", new { label = "Kitchen tablet" }, phone.DeviceId, commandId: commandId);
        Assert.Equal(HttpStatusCode.OK, rename.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await phone.GetAsync($"/api/v1/commands/{commandId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await owner.Client.SendAsync(Receipt(commandId, await owner.EpochAsync()), Cancel)).StatusCode);

        static HttpRequestMessage Receipt(Guid id, Guid epoch)
        {
            var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/commands/{id}");
            request.Headers.Add("If-Omnethry-Epoch", epoch.ToString());
            return request;
        }
    }

    [Fact]
    public async Task A_phone_needs_the_password_to_manage_anything_but_itself()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        using var other = await lan.PairAsync(owner, "Synthetic tablet");

        await (await phone.CommandAsync("device.revoke", subjectId: other.DeviceId))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
        await (await phone.CommandAsync("session.revoke_all"))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
        await (await phone.ConfirmPasswordAsync("wrong passphrase"))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        Assert.Equal(HttpStatusCode.NoContent, (await phone.ConfirmPasswordAsync()).StatusCode);
        Assert.Equal(HttpStatusCode.OK,
            (await phone.CommandAsync("device.revoke", subjectId: other.DeviceId)).StatusCode);

        // Signing out everywhere leaves phones paired unless asked, and a phone can always leave.
        Assert.Equal(HttpStatusCode.OK, (await phone.CommandAsync("session.revoke_all")).StatusCode);
        Assert.Equal("signedOut", await owner.StatusAsync());
        lan.Host.Clock.Advance(Duration.FromMinutes(16));
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
        Assert.Equal(HttpStatusCode.OK,
            (await phone.CommandAsync("device.revoke", subjectId: phone.DeviceId)).StatusCode);
    }

    [Fact]
    public async Task Guessing_from_the_network_does_not_lock_the_owner_out_at_home()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        var intruder = lan.NetworkBrowser();
        for (var i = 0; i < 5; i++)
        {
            await intruder.SignInAsync("wrong passphrase");
        }

        await (await intruder.SignInAsync("wrong passphrase"))
            .AssertAsync(HttpStatusCode.TooManyRequests, "rate_limited");
        Assert.Equal(HttpStatusCode.NoContent, (await lan.LocalBrowser().SignInAsync(TestHost.Password)).StatusCode);
    }

    [Fact]
    public async Task The_network_gets_the_web_app_but_not_what_belongs_to_the_computer()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        var laptop = lan.NetworkBrowser();
        Assert.Equal(HttpStatusCode.NoContent, (await laptop.SignInAsync(TestHost.Password)).StatusCode);
        var session = await laptop.SessionAsync();
        Assert.False(session.GetProperty("local").GetBoolean());
        Assert.True((await owner.SessionAsync()).GetProperty("local").GetBoolean());
        var epoch = session.GetProperty("epoch").GetGuid();

        foreach (var (path, body) in new (string, object)[]
        {
            ("/api/v1/pairings", new { }),
            ("/api/v1/auth/password", new { currentPassword = TestHost.Password, newPassword = "another passphrase 2" }),
            ("/api/v1/auth/recovery-codes", new { password = TestHost.Password }),
            ("/api/v1/auth/recover", new { code = "AAAA-AAAA-AAAA-AAAA", newPassword = "another passphrase 2" }),
            ("/api/v1/setup/claim", new { setupCode = "AAAA-AAAA-AAAA", userName = "x", password = TestHost.Password }),
        })
        {
            await (await laptop.PostAsync(path, body, epoch)).AssertAsync(HttpStatusCode.Forbidden, "host.local_only");
        }

        await (await laptop.CommandAsync("network.lan.disable"))
            .AssertAsync(HttpStatusCode.Forbidden, "host.local_only");

        // A page reaching the listener under a name of its own is turned away.
        using var rebound = new HttpRequestMessage(HttpMethod.Get, "/api/v1/auth/session");
        rebound.Headers.Host = "attacker.example";
        Assert.Equal(HttpStatusCode.BadRequest, (await laptop.Client.SendAsync(rebound, Cancel)).StatusCode);
    }

    [Fact]
    public async Task Turning_the_network_on_takes_the_password_and_off_closes_the_port()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        lan.Host.Clock.Advance(Duration.FromMinutes(14));
        Assert.Equal(HttpStatusCode.NoContent,
            (await owner.PostAsync("/api/v1/auth/activity", new { }, await owner.EpochAsync())).StatusCode);
        lan.Host.Clock.Advance(Duration.FromMinutes(2));

        await (await lan.EnableAsync(owner)).AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
        await (await owner.PostAsync("/api/v1/pairings", new { }, await owner.EpochAsync()))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
        Assert.Equal(HttpStatusCode.NoContent, (await owner.PostAsync(
            "/api/v1/auth/confirm", new { password = TestHost.Password }, await owner.EpochAsync())).StatusCode);
        await (await owner.PostAsync("/api/v1/pairings", new { }, await owner.EpochAsync()))
            .AssertAsync(HttpStatusCode.Conflict, "network.off");
        await (await owner.CommandAsync("network.lan.enable", new { address = "192.0.2.1", port = lan.Port }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        var first = (await lan.ListenAsync(owner)).GetProperty("fingerprint").GetString();
        Assert.Equal(HttpStatusCode.OK, (await owner.CommandAsync("network.lan.disable")).StatusCode);
        await LanHost.NetworkAsync(owner, "off");
        await Refused(lan.Port);
        Assert.Equal("active", await owner.StatusAsync());

        // The key is kept, so phones paired before still recognise the host.
        Assert.Equal(first, (await lan.ListenAsync(owner)).GetProperty("fingerprint").GetString());

        static async Task Refused(int port)
        {
            for (var attempt = 0; ; attempt++)
            {
                using var client = new TcpClient();
                try
                {
                    await client.ConnectAsync(IPAddress.Parse(LanHost.Address), port, Cancel);
                }
                catch (SocketException)
                {
                    return;
                }

                Assert.True(attempt < 50, "The port stayed open.");
                await Task.Delay(100, Cancel);
            }
        }
    }

    [Theory]
    [InlineData("recovery")]
    [InlineData("reset")]
    [InlineData("password")]
    [InlineData("signOut")]
    public async Task Account_actions_unpair_phones_only_when_they_should(string action)
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        var codes = await owner.GenerateRecoveryCodesAsync(TestHost.Password);
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        const string Next = "another passphrase 2";

        var survives = action switch
        {
            "recovery" or "reset" => false,
            _ => true,
        };
        if (action == "recovery")
        {
            Assert.Equal(HttpStatusCode.NoContent, (await lan.LocalBrowser().PostAsync(
                "/api/v1/auth/recover", new { code = codes[0], newPassword = Next })).StatusCode);
        }
        else if (action == "reset")
        {
            await lan.Host.ResetCodeAsync();
        }
        else if (action == "password")
        {
            Assert.Equal(HttpStatusCode.NoContent, (await owner.PostAsync("/api/v1/auth/password",
                new { currentPassword = TestHost.Password, newPassword = Next }, await owner.EpochAsync())).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await owner.PostAsync("/api/v1/auth/password",
                new { currentPassword = Next, newPassword = TestHost.Password, unpairDevices = true },
                await owner.EpochAsync())).StatusCode);
            survives = false;
        }
        else
        {
            Assert.Equal(HttpStatusCode.OK, (await owner.CommandAsync("session.revoke_all")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
            var again = lan.LocalBrowser();
            await again.SignInAsync(TestHost.Password);
            Assert.Equal(HttpStatusCode.OK,
                (await again.CommandAsync("session.revoke_all", new { unpairDevices = true })).StatusCode);
            survives = false;
        }

        Assert.Equal(survives ? HttpStatusCode.OK : HttpStatusCode.Unauthorized,
            (await phone.GetAsync("/api/v1/capabilities")).StatusCode);
    }
}
