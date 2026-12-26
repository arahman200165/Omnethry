using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class CommandTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static object Values(string currency) => new
    {
        language = "en",
        region = "en-US",
        timeZone = "UTC",
        weekStart = "sunday",
        currency,
        theme = "light",
    };

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<(string Currency, long Revision)> SavedAsync(Browser browser)
    {
        var saved = await browser.GetAsync("/api/v1/preferences");
        return (saved.GetProperty("values").GetProperty("currency").GetString()!,
            saved.GetProperty("revision").GetInt64());
    }

    [Fact]
    public async Task A_repeat_returns_the_first_receipt_even_after_later_changes()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();

        var first = await BodyAsync(await browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id));
        await BodyAsync(await browser.CommandAsync("preferences.update", Values("JPY"), expectedRevision: 2));
        var replay = await BodyAsync(await browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id));

        Assert.Equal(first.ToString(), replay.ToString());
        Assert.Equal(2, replay.GetProperty("revision").GetInt64());
        Assert.Equal(("JPY", 3L), await SavedAsync(browser));
    }

    [Fact]
    public async Task Simultaneous_submissions_of_one_command_apply_once()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();

        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id)));

        Assert.All(responses, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        Assert.Equal(("EUR", 2L), await SavedAsync(browser));
    }

    [Fact]
    public async Task An_altered_repeat_and_a_stale_revision_are_refused()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();
        await BodyAsync(await browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id));

        await (await browser.CommandAsync("preferences.update", Values("GBP"), expectedRevision: 1, commandId: id))
            .AssertAsync(HttpStatusCode.Conflict, "command_id_reused");
        await (await browser.CommandAsync("preferences.update", Values("GBP"), expectedRevision: 1))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        Assert.Equal(("EUR", 2L), await SavedAsync(browser));
    }

    [Fact]
    public async Task A_refused_command_leaves_no_receipt()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();

        await (await browser.CommandAsync("preferences.update", Values("???"), expectedRevision: 1, commandId: id))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        await BodyAsync(await browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id));
    }

    [Fact]
    public async Task The_epoch_must_be_present_and_current()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();
        var epoch = await browser.EpochAsync();
        await BodyAsync(await browser.CommandAsync(
            "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id));

        await host.Database.ExecuteAsMigratorAsync(
            "UPDATE operations.installation SET epoch = gen_random_uuid()", Cancel);

        await (await browser.CommandAsync(
                "preferences.update", Values("EUR"), expectedRevision: 1, commandId: id, epoch: epoch))
            .AssertAsync(HttpStatusCode.Conflict, "epoch_mismatch");
        await (await browser.PostAsync("/api/v1/commands", new { type = "preferences.update", version = 1 }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await browser.PostAsync("/api/v1/commands",
                new { type = "preferences.update", version = 1, commandId = Guid.NewGuid() }))
            .AssertAsync((HttpStatusCode)428, "epoch_required");
        await (await browser.PostAsync("/api/v1/commands",
                new { type = "preferences.update", version = 1, commandId = Guid.NewGuid(), epoch = await browser.EpochAsync() }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await browser.PostAsync("/api/v1/auth/activity", new { }))
            .AssertAsync((HttpStatusCode)428, "epoch_required");
        await (await browser.PostAsync("/api/v1/auth/activity", new { }, epoch))
            .AssertAsync(HttpStatusCode.Conflict, "epoch_mismatch");
    }

    [Fact]
    public async Task Unknown_commands_are_refused()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();

        await (await browser.CommandAsync("owner.delete"))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "command.unsupported");
    }
}
