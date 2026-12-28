using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
#pragma warning disable CA1861 // Payloads and expected lists read best where they are used.
public sealed class SearchTests(PostgresFixture postgres)
{
    private static readonly Guid Editor = Guid.Parse("11111111-1111-4111-8111-111111111111");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync(Action<Microsoft.AspNetCore.Hosting.IWebHostBuilder>? configure = null) =>
        TestHost.StartAsync(postgres, configure);

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<Guid> NoteAsync(Browser browser, string title, string body = "", params string[] tags)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "note.create", new { title, body, editorId = Editor, tags }, id));
        return id;
    }

    private static async Task<Guid> CaptureAsync(Browser browser, string text, string? sourceTitle = null)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", new { text, source = "web", capturedAt = Browser.OccurredAt, sourceTitle }, id));
        return id;
    }

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await browser.GetAsync($"/api/v1/records/{id}")).GetProperty("revision").GetInt64();

    private static async Task CommandAsync(Browser browser, string type, Guid id, object? payload = null) =>
        await BodyAsync(await browser.CommandAsync(type, payload, id, await RevisionAsync(browser, id)));

    private static async Task<JsonElement> SearchAsync(Browser browser, object request) =>
        await BodyAsync(await browser.PostAsync("/api/v1/search", request));

    private static List<JsonElement> Items(JsonElement page) => [.. page.GetProperty("items").EnumerateArray()];

    private static List<Guid> Ids(JsonElement page) => [.. Items(page).Select(i => i.GetProperty("id").GetGuid())];

    private static async Task<List<Guid>> FindAsync(Browser browser, string query) =>
        Ids(await SearchAsync(browser, new { query }));

    private static string Match(JsonElement page, Guid id) =>
        Items(page).Single(i => i.GetProperty("id").GetGuid() == id).GetProperty("match").GetString()!;

    private static object Only(string field, params string[] values) => new { field, values };

    private static async Task<Guid> TagAsync(Browser browser, string path) =>
        (await browser.GetAsync("/api/v1/tags")).GetProperty("items").EnumerateArray()
            .Single(t => t.GetProperty("path").GetString() == path).GetProperty("id").GetGuid();

    [Fact]
    public async Task Results_come_in_their_tiers()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();

        // Made in the reverse of the order expected, so that recency alone would get it wrong.
        var exact = await NoteAsync(browser, "Warranty");
        var starts = await NoteAsync(browser, "Warranty for the kettle");
        var within = await NoteAsync(browser, "Kettle warranty");
        var tagged = await NoteAsync(browser, "Kettle papers", "", "warranty");
        var text = await NoteAsync(browser, "Receipt", "Keep for the warranty claim.");
        var longer = await NoteAsync(browser, "Codes", "INVwarranty4471");

        var page = await SearchAsync(browser, new { query = "warranty" });

        Assert.Equal([exact, starts, within, tagged, text, longer], Ids(page));
        Assert.Equal(
            ["exactTitle", "titleStart", "title", "tag", "text", "inside"],
            Items(page).Select(i => i.GetProperty("match").GetString()!));
    }

    [Fact]
    public async Task Words_are_found_whatever_their_case_accents_or_english_form()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var cafe = await NoteAsync(browser, "Café Zoë", "The runner was running late.");
        var other = await NoteAsync(browser, "Other");

        Assert.Equal([cafe], await FindAsync(browser, "cafe zoe"));
        Assert.Equal([cafe], await FindAsync(browser, "CAFÉ"));
        Assert.Equal([cafe], await FindAsync(browser, "runn"));
        var forms = await SearchAsync(browser, new { query = "runs" });
        Assert.Equal("wordForm", Match(forms, cafe));
        Assert.DoesNotContain(other, await FindAsync(browser, "runs"));
    }

    [Fact]
    public async Task A_quoted_phrase_is_exact_and_a_typed_title_may_be_slightly_wrong()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Warranty", "the blue kettle");
        await NoteAsync(browser, "Another", "the kettle is blue");

        Assert.Equal([note], await FindAsync(browser, "\"blue kettle\""));
        Assert.Empty(await FindAsync(browser, "\"blu\""));
        var typo = await SearchAsync(browser, new { query = "waranty" });
        Assert.Equal("typo", Match(typo, note));
    }

    [Fact]
    public async Task Unsupported_syntax_is_refused_and_can_be_searched_literally()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Quote", "tag: said \"unfinished");

        await (await browser.PostAsync("/api/v1/search", new { query = "\"unfinished" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await browser.PostAsync("/api/v1/search", new { query = "tag:work" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        Assert.Equal([note], Ids(await SearchAsync(browser, new { query = "\"unfinished", literal = true })));
    }

    [Fact]
    public async Task A_record_is_found_by_its_identifier()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Synthetic");

        var page = await SearchAsync(browser, new { query = note.ToString() });

        Assert.Equal([note], Ids(page));
        Assert.Equal("id", Match(page, note));
        Assert.Equal([note], await FindAsync(browser, $"omn:{note}"));
    }

    [Fact]
    public async Task Archived_trashed_and_restricted_records_need_asking_for()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var live = await NoteAsync(browser, "Ledger live");
        var archived = await NoteAsync(browser, "Ledger archived");
        var trashed = await NoteAsync(browser, "Ledger trashed");
        var restricted = await NoteAsync(browser, "Ledger restricted");
        await CommandAsync(browser, "record.archive", archived);
        await CommandAsync(browser, "record.trash", trashed);
        await CommandAsync(browser, "record.set_sensitivity", restricted, new { sensitivity = "restricted" });

        Assert.Equal([live], await FindAsync(browser, "ledger"));
        Assert.Empty(await FindAsync(browser, restricted.ToString()));
        Assert.Equal(
            [archived],
            Ids(await SearchAsync(browser, new { query = "ledger", filter = Only("state", "archived") })));
        Assert.Equal(
            [trashed], Ids(await SearchAsync(browser, new { query = "ledger", filter = Only("state", "trashed") })));

        // Asking is not enough until the protected records are opened.
        Assert.DoesNotContain(
            restricted, Ids(await SearchAsync(browser, new { query = "ledger", includeRestricted = true })));
        Assert.True((await browser.PostAsync(
            "/api/v1/auth/protected/open", new { password = TestHost.Password }, await browser.EpochAsync()))
            .IsSuccessStatusCode);
        Assert.Contains(
            restricted, Ids(await SearchAsync(browser, new { query = "ledger", includeRestricted = true })));
    }

    [Fact]
    public async Task Filters_combine_and_an_unknown_one_fails_closed()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Alpha note", "", "work/client");
        var capture = await CaptureAsync(browser, "Alpha capture");
        var tag = await TagAsync(browser, "work");

        async Task<List<Guid>> WithAsync(object filter) => Ids(await SearchAsync(browser, new { filter }));

        Assert.Equal([note], await WithAsync(Only("kind", "note")));
        // A tag brings the tags under it.
        Assert.Equal([note], await WithAsync(Only("tag", tag.ToString())));
        Assert.Equal([note], await WithAsync(Only("lens", "work")));
        Assert.Equal([capture], await WithAsync(Only("inbox", "inbox")));
        Assert.Equal([capture], await WithAsync(Only("source", "web")));
        Assert.Equal([capture], await WithAsync(new { not = Only("kind", "note") }));
        Assert.Equal(2, (await WithAsync(new { any = new[] { Only("kind", "note"), Only("kind", "capture") } })).Count);
        Assert.Empty(await WithAsync(new { all = new[] { Only("kind", "note"), Only("kind", "capture") } }));
        Assert.Empty(await WithAsync(Only("updated", string.Empty, "2000-01-01")));
        await (await browser.PostAsync("/api/v1/search", new { filter = Only("project", "x") }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await browser.PostAsync("/api/v1/search", new { filter = Only("tag", Guid.NewGuid().ToString()) }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task Tag_changes_reach_the_index()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var first = await NoteAsync(browser, "One", "", "garden");
        var second = await NoteAsync(browser, "Two", "", "yard");

        await BodyAsync(await browser.CommandAsync(
            "tag.rename", new { path = "allotment" }, await TagAsync(browser, "garden")));
        Assert.Equal([first], await FindAsync(browser, "allotment"));
        Assert.Empty(await FindAsync(browser, "garden"));

        await BodyAsync(await browser.CommandAsync(
            "tag.rename", new { path = "allotment", merge = true }, await TagAsync(browser, "yard")));
        var both = Ids(await SearchAsync(
            browser, new { filter = Only("tag", (await TagAsync(browser, "allotment")).ToString()) }));
        Assert.Equal([second, first], both);

        await BodyAsync(await browser.CommandAsync("tag.delete", null, await TagAsync(browser, "allotment")));
        Assert.Empty(await FindAsync(browser, "allotment"));
    }

    [Fact]
    public async Task Removed_words_are_found_in_earlier_versions_and_hidden_text_is_not()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser, "Original zeppelin idea");
        await CommandAsync(browser, "record.convert", id, new { to = "note" });
        await BodyAsync(await browser.CommandAsync(
            "note.save",
            new { title = "Airship", body = "Rewritten [link](omn:" + Guid.NewGuid() + ")", baseVersion = 1, editorId = Editor },
            id));

        // What was first captured still finds it, and so does the version before the rewrite.
        Assert.Equal([id], await FindAsync(browser, "zeppelin"));
        Assert.Equal([id], await FindAsync(browser, "rewritten"));
        Assert.Empty(await FindAsync(browser, "omn"));
        await BodyAsync(await browser.CommandAsync(
            "note.save_version",
            new { title = "Airship", body = "Rewritten dirigible", baseVersion = 2, editorId = Editor }, id));
        await BodyAsync(await browser.CommandAsync(
            "note.save", new { title = "Airship", body = "Plain", baseVersion = 3, editorId = Editor }, id));
        var earlier = await SearchAsync(browser, new { query = "dirigible" });
        Assert.Equal("earlierVersion", Match(earlier, id));

        await CommandAsync(browser, "record.convert", id, new { to = "capture" });
        Assert.Empty(await FindAsync(browser, "dirigible"));
        Assert.Empty(await FindAsync(browser, "plain"));
        Assert.Equal([id], await FindAsync(browser, "zeppelin"));
    }

    [Fact]
    public async Task Pages_neither_repeat_nor_skip()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var made = new List<Guid>
        {
            await NoteAsync(browser, "Pebble"),
            await NoteAsync(browser, "Pebble beach"),
            await NoteAsync(browser, "A pebble"),
            await NoteAsync(browser, "Stones", "one pebble"),
            await NoteAsync(browser, "More stones", "two pebbles"),
            await NoteAsync(browser, "Shore", "beachpebble"),
        };

        foreach (var request in new (string? Sort, string? Group, string? Query)[]
                 {
                     (null, null, "pebble"), ("title", null, "pebble"), ("created", "kind", "pebble"),
                     (null, "month", "pebble"), ("relevance", "tag", "pebble"), (null, "state", null),
                 })
        {
            var seen = new List<Guid>();
            string? cursor = null;
            do
            {
                var page = await SearchAsync(browser, new
                {
                    query = request.Query,
                    sort = request.Sort ?? "relevance",
                    group = request.Group ?? "none",
                    limit = 2,
                    cursor,
                });
                seen.AddRange(Ids(page));
                cursor = page.TryGetProperty("nextCursor", out var next) ? next.GetString() : null;
            }
            while (cursor is not null);

            Assert.Equal(made.Order(), seen.Order());
        }
    }

    [Fact]
    public async Task Snippets_mark_what_matched_in_plain_text()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        await NoteAsync(browser, "Long", $"{new string('x', 500)} Zürich <b>platform</b> **seven**");

        var item = Items(await SearchAsync(browser, new { query = "zurich" })).Single();

        var snippet = item.GetProperty("snippet");
        var text = snippet.GetProperty("text").GetString()!;
        var mark = snippet.GetProperty("highlights").EnumerateArray().Single();
        Assert.Equal(
            "Zürich", text.Substring(mark.GetProperty("start").GetInt32(), mark.GetProperty("length").GetInt32()));
        Assert.DoesNotContain("**", text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_saved_view_keeps_pins_and_fails_closed_when_its_tag_goes()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Filed", "", "taxes");
        var pinned = await NoteAsync(browser, "Pinned elsewhere");
        var tag = await TagAsync(browser, "taxes");
        var view = Guid.CreateVersion7();
        var definition = new
        {
            filter = Only("tag", tag.ToString()),
            sort = "title",
            columns = new[] { "tags", "updated" },
            pinned = new[] { pinned },
        };

        await BodyAsync(await browser.CommandAsync("view.create", new { name = " Taxes ", definition }, view));
        var saved = (await browser.GetAsync("/api/v1/views")).GetProperty("items")[0];
        Assert.Equal("Taxes", saved.GetProperty("name").GetString());
        var page = await SearchAsync(browser, new { filter = Only("tag", tag.ToString()), pinned = new[] { pinned } });
        Assert.Equal([note], Ids(page));
        Assert.Equal(pinned, page.GetProperty("pinned")[0].GetProperty("id").GetGuid());

        await (await browser.CommandAsync("view.save", new { name = "Taxes", definition }, view, expectedRevision: 7))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        // Searching restricted records is never part of a view, even when a client sends it.
        var other = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "view.create", new { name = "Other", definition = new { includeRestricted = true } }, other));
        Assert.DoesNotContain(
            "includeRestricted", (await browser.GetAsync("/api/v1/views")).GetRawText(), StringComparison.Ordinal);
        await BodyAsync(await browser.CommandAsync("view.delete", null, other));

        await BodyAsync(await browser.CommandAsync("tag.delete", null, tag));
        saved = (await browser.GetAsync("/api/v1/views")).GetProperty("items")[0];
        Assert.Equal("filter.tag_missing", saved.GetProperty("problem").GetString());

        await BodyAsync(await browser.CommandAsync("view.delete", null, view));
        Assert.Empty((await browser.GetAsync("/api/v1/views")).GetProperty("items").EnumerateArray());
    }

    private static async Task DrainJobsAsync(TestHost host)
    {
        while (true)
        {
            await using var scope = host.Factory.Services.CreateAsyncScope();
            if (!await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel))
            {
                return;
            }
        }
    }

    [Fact]
    public async Task A_rebuild_replaces_the_index_and_loses_nothing_made_meanwhile()
    {
        await using var host = await StartAsync(builder => builder.UseSetting("Jobs:Enabled", "false"));
        var browser = await host.ClaimAsync();
        var before = await NoteAsync(browser, "Lantern before", "", "home");
        // As if the index had been damaged.
        await host.Database.ExecuteAsMigratorAsync("DELETE FROM search.document_a; DELETE FROM search.tag", Cancel);
        Assert.Empty(await FindAsync(browser, "lantern"));

        await BodyAsync(await browser.CommandAsync("search.rebuild"));
        var during = await NoteAsync(browser, "Lantern during");
        Assert.True((await browser.GetAsync("/api/v1/search/index")).GetProperty("building").GetBoolean());
        Assert.Equal([during], await FindAsync(browser, "lantern"));

        host.Clock.Advance(Duration.FromSeconds(1));
        await DrainJobsAsync(host);

        var status = await browser.GetAsync("/api/v1/search/index");
        Assert.False(status.GetProperty("building").GetBoolean());
        Assert.False(status.GetProperty("failed").GetBoolean());
        Assert.Equal(2, status.GetProperty("records").GetInt64());
        Assert.Equal([during, before], await FindAsync(browser, "lantern"));
        Assert.Equal([before], await FindAsync(browser, "home"));
    }

    [Fact]
    public async Task A_fragment_is_found_inside_a_word_of_any_script_and_still_after_a_rebuild()
    {
        await using var host = await StartAsync(builder => builder.UseSetting("Jobs:Enabled", "false"));
        var browser = await host.ClaimAsync();
        var german = await NoteAsync(browser, "Note one", "Die Waschmaschinenreparatur");
        var hindi = await NoteAsync(browser, "Note two", "हिन्दुस्तान");
        var arabic = await NoteAsync(browser, "Note three", "المكتبة");
        var tamil = await NoteAsync(browser, "Note four", "பல்கலைக்கழகம்");

        async Task FoundAsync()
        {
            Assert.Equal([german], await FindAsync(browser, "maschine"));
            Assert.Equal([hindi], await FindAsync(browser, "स्तान"));
            Assert.Equal([arabic], await FindAsync(browser, "كتب"));
            Assert.Equal([tamil], await FindAsync(browser, "கலைக்"));
        }

        await FoundAsync();
        await BodyAsync(await browser.CommandAsync("search.rebuild"));
        await DrainJobsAsync(host);
        await FoundAsync();
    }

    /// <summary>More words hold the fragment than are spelled out, so the text itself is read.</summary>
    [Fact]
    public async Task A_fragment_in_very_many_words_is_still_found()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var words = string.Join(' ', Enumerable.Range(0, 250).Select(i => $"w{i:000}zebra"));
        var note = await NoteAsync(browser, "Many words", words);

        Assert.Equal([note], await FindAsync(browser, "zebr"));
        Assert.Equal([note], await FindAsync(browser, "007zeb"));
    }

    [Fact]
    public async Task Search_needs_an_unlocked_session_and_leaves_no_query_in_the_log()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        await NoteAsync(browser, "Unloggable heliotrope");

        await FindAsync(browser, "heliotrope");

        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains("heliotrope", StringComparison.OrdinalIgnoreCase));
        var stranger = host.NewBrowser();
        var refused = await stranger.PostAsync("/api/v1/search", new { query = "heliotrope" });
        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        var session = (await browser.SessionAsync()).GetProperty("sessionId").GetGuid();
        await BodyAsync(await browser.CommandAsync("session.lock", subjectId: session));
        var locked = await browser.PostAsync("/api/v1/search", new { query = "heliotrope" });
        Assert.Equal(HttpStatusCode.Locked, locked.StatusCode);
    }
}
