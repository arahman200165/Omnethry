using System.Net;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class ShortcutTests(PostgresFixture postgres)
{
    private static object Bindings(params (string Action, string Keys)[] bindings) =>
        new { bindings = bindings.ToDictionary(b => b.Action, b => b.Keys) };

    [Fact]
    public async Task Changed_keys_are_kept_for_every_browser_and_guarded_by_revision()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();

        var none = await browser.GetAsync("/api/v1/shortcuts");
        Assert.Equal(0, none.GetProperty("revision").GetInt64());
        Assert.Empty(none.GetProperty("bindings").EnumerateObject());

        var first = await browser.CommandAsync(
            "shortcuts.set", Bindings(("palette.open", "Mod+P"), ("lock.now", "")), expectedRevision: 0);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var stored = await browser.GetAsync("/api/v1/shortcuts");
        Assert.Equal(1, stored.GetProperty("revision").GetInt64());
        Assert.Equal("Mod+P", stored.GetProperty("bindings").GetProperty("palette.open").GetString());

        await (await browser.CommandAsync("shortcuts.set", Bindings(), expectedRevision: 0))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        Assert.Equal(
            HttpStatusCode.OK,
            (await browser.CommandAsync("shortcuts.set", Bindings(), expectedRevision: 1)).StatusCode);
        Assert.Empty((await browser.GetAsync("/api/v1/shortcuts")).GetProperty("bindings").EnumerateObject());
    }

    [Theory]
    [InlineData("palette.open", "Mod+<script>")]
    [InlineData("Not An Action", "Mod+P")]
    [InlineData("palette.open", "P\n")]
    public async Task Anything_but_an_action_and_keys_is_refused(string action, string keys)
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();

        await (await browser.CommandAsync("shortcuts.set", Bindings((action, keys)), expectedRevision: 0))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }
}
