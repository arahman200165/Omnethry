using System.Net;
using System.Security.Cryptography;
using System.Text;
using NodaTime;

namespace Omnethry.IntegrationTests;

/// <summary>A phone proving its owner with a key that only their fingerprint lets it use.</summary>
[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class FingerprintTests(PostgresFixture postgres)
{
    private static string PublicKey(ECDsa key) => Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());

    private static async Task<string> SignAsync(Phone phone, ECDsa key, string purpose)
    {
        var challenge = (await Phone.ReadAsync(await phone.PostAsync("/api/v1/auth/fingerprint/challenge")))
            .GetProperty("challenge").GetString()!;
        var message = Encoding.UTF8.GetBytes($"omnethry-{purpose}-v1\n{phone.DeviceId:D}\n{challenge}");
        return Convert.ToBase64String(
            key.SignData(message, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));
    }

    [Fact]
    public async Task A_fingerprint_key_added_with_the_password_opens_and_approves()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var other = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        await (await phone.PostAsync("/api/v1/auth/fingerprint",
                new { password = "not the password", publicKey = PublicKey(key) }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        Assert.Equal(HttpStatusCode.NoContent, (await phone.PostAsync(
            "/api/v1/auth/fingerprint", new { password = TestHost.Password, publicKey = PublicKey(key) })).StatusCode);

        // Signed for one purpose, it proves nothing for the other, and either way only once.
        var forOpening = await SignAsync(phone, key, "open");
        await (await phone.PostAsync("/api/v1/auth/approve", new { signature = forOpening }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");
        await (await phone.PostAsync("/api/v1/auth/protected/open", new { signature = forOpening }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");

        var good = await SignAsync(phone, key, "open");
        Assert.Equal(HttpStatusCode.OK,
            (await phone.PostAsync("/api/v1/auth/protected/open", new { signature = good })).StatusCode);
        await (await phone.PostAsync("/api/v1/auth/protected/open", new { signature = good }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");
        Assert.Equal(HttpStatusCode.OK, (await phone.PostAsync(
            "/api/v1/auth/approve", new { signature = await SignAsync(phone, key, "approve") })).StatusCode);
        await (await phone.PostAsync(
                "/api/v1/auth/protected/open", new { signature = await SignAsync(phone, other, "open") }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");

        // A challenge does not wait for ever.
        var late = await SignAsync(phone, key, "open");
        lan.Host.Clock.Advance(Duration.FromMinutes(3));
        await (await phone.PostAsync("/api/v1/auth/protected/open", new { signature = late }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");

        // It never stands in for the password where devices are managed.
        lan.Host.Clock.Advance(Duration.FromMinutes(20));
        Assert.Equal(HttpStatusCode.OK, (await phone.RenewAsync()).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await phone.PostAsync(
            "/api/v1/auth/protected/open", new { signature = await SignAsync(phone, key, "open") })).StatusCode);
        await (await phone.CommandAsync("device.rename", new { label = "Synthetic other" }, Guid.CreateVersion7()))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.password_required");
    }

    [Fact]
    public async Task A_changed_password_forgets_the_fingerprint_key()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        await phone.PostAsync(
            "/api/v1/auth/fingerprint", new { password = TestHost.Password, publicKey = PublicKey(key) });

        Assert.Equal(HttpStatusCode.NoContent, (await owner.PostAsync(
            "/api/v1/auth/password",
            new { currentPassword = TestHost.Password, newPassword = "a different synthetic passphrase" },
            await owner.EpochAsync())).StatusCode);

        await (await phone.PostAsync(
                "/api/v1/auth/protected/open", new { signature = await SignAsync(phone, key, "open") }))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.fingerprint_refused");
    }
}
