using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
#pragma warning disable CA1861 // Payloads and expected lists read best where they are used.
public sealed class HistoryTests(PostgresFixture postgres)
{
    private static readonly Guid Editor = Guid.Parse("11111111-1111-4111-8111-111111111111");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<Guid> NoteAsync(Browser browser, string title, string body = "Synthetic body")
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync("note.create", new { title, body, editorId = Editor }, id));
        return id;
    }

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await browser.GetAsync($"/api/v1/records/{id}")).GetProperty("revision").GetInt64();

    private static async Task CommandAsync(Browser browser, string type, Guid id, object? payload = null) =>
        await BodyAsync(await browser.CommandAsync(type, payload, id, await RevisionAsync(browser, id)));

    private static async Task<List<JsonElement>> HistoryAsync(Browser browser, string query = "") =>
        [.. (await browser.GetAsync($"/api/v1/history{query}")).GetProperty("items").EnumerateArray()];

    private static string? Action(JsonElement entry) => entry.GetProperty("action").GetString();

    private static string? Title(JsonElement entry) =>
        entry.TryGetProperty("title", out var title) ? title.GetString() : null;

    [Fact]
    public async Task It_says_what_was_done_to_which_record_and_by_what_without_any_values()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Kettle", "A secret passage");
        var other = await NoteAsync(browser, "Toaster");
        await CommandAsync(browser, "relation.add", note, new { predicate = "references", toId = other });
        await CommandAsync(browser, "record.tag", note, new { add = new[] { "appliances" } });
        await CommandAsync(browser, "record.archive", note);

        var entries = await HistoryAsync(browser);
        Assert.Equal(
            ["record.archive", "record.tag", "relation.add", "note.create", "note.create"],
            entries.Select(Action));
        Assert.All(entries, e => Assert.Equal("browser", e.GetProperty("device").GetProperty("type").GetString()));
        Assert.Equal("Kettle", Title(entries[0]));
        Assert.Equal("note", entries[0].GetProperty("kind").GetString());
        var tag = Assert.Single(entries[1].GetProperty("references").EnumerateArray());
        Assert.Equal(("tag", "appliances"), (tag.GetProperty("type").GetString(), tag.GetProperty("title").GetString()));
        var link = Assert.Single(entries[2].GetProperty("references").EnumerateArray());
        Assert.Equal((other, "Toaster"), (link.GetProperty("id").GetGuid(), link.GetProperty("title").GetString()));

        var raw = await browser.Client.GetStringAsync("/api/v1/history", Cancel);
        Assert.DoesNotContain("secret passage", raw, StringComparison.Ordinal);

        var own = (await browser.GetAsync($"/api/v1/records/{other}/history")).GetProperty("items");
        Assert.Equal("note.create", Action(Assert.Single(own.EnumerateArray())));
    }

    [Fact]
    public async Task Titles_of_restricted_and_trashed_records_stay_out_of_the_list()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var restricted = await NoteAsync(browser, "Restricted subject");
        var trashed = await NoteAsync(browser, "Trashed subject");
        var linker = await NoteAsync(browser, "Linker");
        await CommandAsync(browser, "relation.add", linker, new { predicate = "references", toId = restricted });
        await CommandAsync(browser, "record.set_sensitivity", restricted, new { sensitivity = "restricted" });
        await CommandAsync(browser, "record.trash", trashed);

        var raw = await browser.Client.GetStringAsync("/api/v1/history", Cancel);
        Assert.DoesNotContain("Restricted subject", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("Trashed subject", raw, StringComparison.Ordinal);
        var entries = await HistoryAsync(browser);

        // Nothing says that a restricted record was ever there, until it is opened.
        Assert.DoesNotContain(entries, e => e.GetProperty("recordId").GetGuid() == restricted);
        Assert.Equal("trashed", entries[0].GetProperty("state").GetString());

        Assert.True((await browser.PostAsync(
            "/api/v1/auth/protected/open", new { password = TestHost.Password }, await browser.EpochAsync()))
            .IsSuccessStatusCode);
        Assert.Equal(
            "available",
            (await HistoryAsync(browser)).First(e => e.GetProperty("recordId").GetGuid() == restricted)
                .GetProperty("state").GetString());
    }

    [Fact]
    public async Task Saves_of_one_sitting_are_shown_as_one()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Draft");
        for (var version = 1; version <= 3; version++)
        {
            await BodyAsync(await browser.CommandAsync(
                "note.save",
                new { title = "Draft", body = $"Text {version}", baseVersion = version, editorId = Editor }, note,
                occurredAt: DateTimeOffset.UtcNow));
        }

        var entries = await HistoryAsync(browser);
        Assert.Equal(["note.save", "note.create"], entries.Select(Action));
        Assert.Equal(3, entries[0].GetProperty("count").GetInt32());
        Assert.True(entries[0].GetProperty("since").GetDateTimeOffset() <= entries[0].GetProperty("at").GetDateTimeOffset());

        // One to a page: the three saves still arrive together.
        var first = await browser.GetAsync("/api/v1/history?limit=1");
        Assert.Equal(3, Assert.Single(first.GetProperty("items").EnumerateArray()).GetProperty("count").GetInt32());
        var cursor = first.GetProperty("nextCursor").GetString();
        var second = await browser.GetAsync($"/api/v1/history?limit=1&cursor={cursor}");
        Assert.Equal("note.create", Action(Assert.Single(second.GetProperty("items").EnumerateArray())));
        Assert.False(second.TryGetProperty("nextCursor", out var none) && none.ValueKind != JsonValueKind.Null);
    }

    [Fact]
    public async Task It_filters_by_kind_action_device_and_day()
    {
        await using var host = await TestHost.StartAsync(postgres);
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "A note");
        var capture = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", new { text = "A capture", source = "web", capturedAt = Browser.OccurredAt }, capture));
        await CommandAsync(browser, "inbox.defer", capture, new { until = "2099-01-01" });
        await CommandAsync(browser, "inbox.defer", capture, new { until = (string?)null });

        Assert.Equal(note, Assert.Single(await HistoryAsync(browser, "?kind=note")).GetProperty("recordId").GetGuid());
        Assert.Equal(3, (await HistoryAsync(browser, "?kind=capture")).Count);
        Assert.Equal(
            ["inbox.undefer", "inbox.defer"],
            (await HistoryAsync(browser, "?action=inbox.defer&action=inbox.undefer")).Select(Action));

        var devices = (await browser.GetAsync("/api/v1/history/devices")).GetProperty("items");
        var device = Assert.Single(devices.EnumerateArray()).GetProperty("id").GetGuid();
        Assert.Equal(4, (await HistoryAsync(browser, $"?device={device}")).Count);
        Assert.Empty(await HistoryAsync(browser, $"?device={Guid.NewGuid()}"));

        var today = DateOnly.FromDateTime(Browser.OccurredAt.UtcDateTime);
        Assert.NotEmpty(await HistoryAsync(browser, $"?from={today.AddDays(-1):yyyy-MM-dd}"));
        Assert.Empty(await HistoryAsync(browser, $"?to={today.AddDays(-2):yyyy-MM-dd}"));
    }

    [Fact]
    public async Task A_phone_keeps_its_name_after_it_is_unpaired()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner, "Old synthetic phone");
        var capture = Guid.CreateVersion7();
        await BodyAsync(await phone.CommandAsync(
            "capture.create", new { text = "From the phone", source = "android", capturedAt = Browser.OccurredAt },
            capture));
        await BodyAsync(await phone.CommandAsync(
            "device.rename", new { label = "Renamed synthetic phone" }, phone.DeviceId));
        await BodyAsync(await owner.CommandAsync("device.revoke", subjectId: phone.DeviceId));

        var entry = Assert.Single(await HistoryAsync(owner));
        var device = entry.GetProperty("device");
        Assert.Equal("phone", device.GetProperty("type").GetString());
        Assert.Equal("Renamed synthetic phone", device.GetProperty("name").GetString());
    }

    [Fact]
    public async Task It_is_only_for_the_owner()
    {
        await using var host = await TestHost.StartAsync(postgres);
        await host.ClaimAsync();
        var stranger = host.NewBrowser();

        Assert.Equal(
            HttpStatusCode.Unauthorized, (await stranger.Client.GetAsync("/api/v1/history", Cancel)).StatusCode);
    }
}
