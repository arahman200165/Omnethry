using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Kernel;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
#pragma warning disable CA1861 // Payloads and expected lists read best where they are used.
public sealed class NoteTests(PostgresFixture postgres)
{
    private static readonly Guid First = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid Second = Guid.Parse("22222222-2222-4222-8222-222222222222");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres);

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<Guid> NoteAsync(
        Browser browser, string title, string body = "", params string[] tags)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "note.create", new { title, body, editorId = First, tags }, id));
        return id;
    }

    private static async Task<Guid> CaptureAsync(Browser browser, string text)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", new { text, source = "web", capturedAt = Browser.OccurredAt }, id));
        return id;
    }

    private static Task<HttpResponseMessage> SaveAsync(
        Browser browser, Guid id, string body, long version, Guid? editor = null, string title = "Synthetic note") =>
        browser.CommandAsync(
            "note.save", new { title, body, baseVersion = version, editorId = editor ?? First }, id);

    private static Task<JsonElement> RecordAsync(Browser browser, Guid id) => browser.GetAsync($"/api/v1/records/{id}");

    private static async Task<string> TextAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("note").GetProperty("body").GetString()!;

    private static async Task<long> VersionAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("note").GetProperty("version").GetInt64();

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("revision").GetInt64();

    private static async Task<List<JsonElement>> HistoryAsync(Browser browser, Guid id) =>
        [.. (await browser.GetAsync($"/api/v1/records/{id}/revisions")).GetProperty("items").EnumerateArray()];

    private static async Task<List<string>> HistoryBodiesAsync(Browser browser, Guid id)
    {
        var bodies = new List<string>();
        foreach (var item in await HistoryAsync(browser, id))
        {
            var revision = await browser.GetAsync(
                $"/api/v1/records/{id}/revisions/{item.GetProperty("id").GetGuid()}");
            bodies.Add(revision.GetProperty("body").GetString()!);
        }

        return bodies;
    }

    private static List<JsonElement> Links(JsonElement record, string side) =>
        [.. record.GetProperty("links").GetProperty(side).EnumerateArray()];

    private static List<string> Strings(JsonElement array) => [.. array.EnumerateArray().Select(e => e.GetString()!)];

    private static async Task<List<Guid>> IdsAsync(Browser browser, string path) =>
        [.. (await browser.GetAsync(path)).GetProperty("items").EnumerateArray()
            .Select(i => i.GetProperty("id").GetGuid())];

    private static string Link(Guid id, string label) => $"[{label}](omn:{id} \"{label}\")";

    [Fact]
    public async Task Two_editors_of_one_version_lose_nothing()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "start");

        var saved = await BodyAsync(await SaveAsync(browser, id, "from the first tab", 1));
        Assert.Equal(2, saved.GetProperty("contentVersion").GetInt64());

        var stale = await SaveAsync(browser, id, "from the second tab", 1, Second);
        var problem = await stale.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("revision_conflict", problem.GetProperty("code").GetString());
        Assert.Equal("from the first tab", await TextAsync(browser, id));

        // Keeping the second text is a save against what is there now, and the first is in history.
        await BodyAsync(await SaveAsync(browser, id, "from the second tab", 2, Second));
        Assert.Equal(["from the first tab"], await HistoryBodiesAsync(browser, id));
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains("tab", StringComparison.Ordinal)
            && line.Contains("from the", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_same_text_is_no_collision_and_a_repeated_command_is_applied_once()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "start");
        var command = Guid.NewGuid();
        var payload = new { title = "Synthetic note", body = "changed", baseVersion = 1, editorId = First };

        var once = await BodyAsync(await browser.CommandAsync("note.save", payload, id, commandId: command));
        var replay = await BodyAsync(await browser.CommandAsync("note.save", payload, id, commandId: command));
        var same = await BodyAsync(await SaveAsync(browser, id, "changed", 1, Second));

        Assert.Equal(once.ToString(), replay.ToString());
        Assert.Equal(2, same.GetProperty("contentVersion").GetInt64());
        Assert.Equal(0, same.GetProperty("eventIds").GetArrayLength());
    }

    [Fact]
    public async Task Tagging_archiving_and_linking_do_not_collide_with_typing()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "start");
        var other = await NoteAsync(browser, "Synthetic other");

        await BodyAsync(await browser.CommandAsync("record.tag", new { add = new[] { "alpha" } }, id));
        await BodyAsync(await browser.CommandAsync(
            "relation.add", new { predicate = "supports", toId = other }, id));
        await BodyAsync(await browser.CommandAsync(
            "record.archive", subjectId: id, expectedRevision: await RevisionAsync(browser, id)));

        await BodyAsync(await SaveAsync(browser, id, "still typing", 1));
        Assert.Equal("still typing", await TextAsync(browser, id));
    }

    [Fact]
    public async Task History_has_one_entry_for_each_run_of_one_editor_and_keeps_named_versions()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "a");

        await BodyAsync(await SaveAsync(browser, id, "ab", 1));
        await BodyAsync(await SaveAsync(browser, id, "abc", 2));
        Assert.Empty(await HistoryAsync(browser, id));

        host.Clock.Advance(Duration.FromMinutes(11));
        await BodyAsync(await SaveAsync(browser, id, "abcd", 3));
        Assert.Equal(["abc"], await HistoryBodiesAsync(browser, id));

        await BodyAsync(await browser.CommandAsync(
            "note.save_version",
            new { title = "Synthetic note", body = "abcde", baseVersion = 4, editorId = First, name = "draft one" },
            id));
        var named = (await HistoryAsync(browser, id))[0];
        Assert.Equal("draft one", named.GetProperty("name").GetString());
        Assert.True(named.GetProperty("pinned").GetBoolean());

        // Naming again what is already kept only renames it.
        await BodyAsync(await browser.CommandAsync(
            "note.save_version",
            new { title = "Synthetic note", body = "abcde", baseVersion = 5, editorId = First, name = "draft two" },
            id));
        Assert.Equal(2, (await HistoryAsync(browser, id)).Count);
        Assert.Equal("draft two", (await HistoryAsync(browser, id))[0].GetProperty("name").GetString());
    }

    private static async Task PruneAsync(TestHost host)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        foreach (var task in scope.ServiceProvider.GetServices<IRetentionTask>())
        {
            await task.PruneAsync(Cancel);
        }
    }

    [Fact]
    public async Task Versions_go_ninety_days_after_they_were_replaced_unless_pinned()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "first");
        await BodyAsync(await SaveAsync(browser, id, "second", 1, Second));
        await BodyAsync(await browser.CommandAsync(
            "note.save_version",
            new { title = "Synthetic note", body = "pinned", baseVersion = 2, editorId = First, name = "kept" },
            id));
        await BodyAsync(await SaveAsync(browser, id, "fourth", 3, Second));
        await BodyAsync(await SaveAsync(browser, id, "fifth", 4, First));

        host.Clock.Advance(Duration.FromDays(89));
        await PruneAsync(host);
        browser = await host.SignInAsync();
        Assert.Equal(["fourth", "pinned", "second", "first"], await HistoryBodiesAsync(browser, id));

        // The next change replaces the text that had stood all along, which stays another ninety days.
        host.Clock.Advance(Duration.FromDays(2));
        browser = await host.SignInAsync();
        // Made now, or the host would refuse it as too old to send.
        await BodyAsync(await browser.CommandAsync(
            "note.save", new { title = "Synthetic note", body = "sixth", baseVersion = 5, editorId = Second }, id,
            occurredAt: host.Clock.GetCurrentInstant().ToDateTimeOffset()));
        await PruneAsync(host);

        Assert.Equal(["fifth", "pinned"], await HistoryBodiesAsync(browser, id));
        var page = await browser.GetAsync($"/api/v1/records/{id}/revisions");
        var oldest = page.GetProperty("items").EnumerateArray().Last().GetProperty("at").GetDateTimeOffset();
        Assert.Equal(oldest, page.GetProperty("oldest").GetDateTimeOffset());
    }

    [Fact]
    public async Task Restoring_writes_forward_and_keeps_what_it_replaced()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await NoteAsync(browser, "Synthetic note", "first text");
        await BodyAsync(await SaveAsync(browser, id, "second text", 1, Second));
        var first = (await HistoryAsync(browser, id)).Single().GetProperty("id").GetGuid();

        await (await browser.CommandAsync("note.restore", new { revisionId = first, baseVersion = 1 }, id))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        await BodyAsync(await browser.CommandAsync("note.restore", new { revisionId = first, baseVersion = 2 }, id));

        Assert.Equal("first text", await TextAsync(browser, id));
        Assert.Equal(3, await VersionAsync(browser, id));
        Assert.Equal(["second text", "first text"], await HistoryBodiesAsync(browser, id));
    }

    [Fact]
    public async Task Renaming_keeps_links_and_a_trashed_target_stays_readable()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var target = await NoteAsync(browser, "Trip ideas");
        var source = await NoteAsync(browser, "Synthetic source", $"See {Link(target, "Trip ideas")}. `{Link(Guid.CreateVersion7(), "code")}`");

        await BodyAsync(await SaveAsync(browser, target, "", 1, title: "Japan"));

        var link = Assert.Single(Links(await RecordAsync(browser, source), "outgoing"));
        Assert.Equal((target, "Japan", "active", "text"),
            (link.GetProperty("id").GetGuid(), link.GetProperty("title").GetString(),
                link.GetProperty("state").GetString(), link.GetProperty("origin").GetString()));
        var back = Assert.Single(Links(await RecordAsync(browser, target), "incoming"));
        Assert.Equal(source, back.GetProperty("id").GetGuid());

        await BodyAsync(await browser.CommandAsync(
            "record.trash", subjectId: target, expectedRevision: await RevisionAsync(browser, target)));
        link = Assert.Single(Links(await RecordAsync(browser, source), "outgoing"));
        Assert.Equal(("Japan", "trashed"),
            (link.GetProperty("title").GetString(), link.GetProperty("state").GetString()));

        // Taking the link out of the text takes the backlink with it.
        await BodyAsync(await SaveAsync(browser, source, "nothing", 1));
        Assert.Empty(Links(await RecordAsync(browser, source), "outgoing"));
        Assert.Empty(Links(await RecordAsync(browser, target), "incoming"));
    }

    [Fact]
    public async Task A_restricted_record_is_neither_named_nor_known_of()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var secret = await NoteAsync(browser, "Synthetic restricted");
        var open = await NoteAsync(browser, "Synthetic open", Link(secret, "a label"));
        await BodyAsync(await browser.CommandAsync(
            "relation.add", new { predicate = "supports", toId = open }, secret));
        await BodyAsync(await browser.CommandAsync("record.set_sensitivity", new { sensitivity = "restricted" },
            secret, await RevisionAsync(browser, secret)));

        var record = await RecordAsync(browser, open);
        var link = Assert.Single(Links(record, "outgoing"));
        Assert.Equal("hidden", link.GetProperty("state").GetString());
        Assert.False(link.TryGetProperty("title", out var title) && title.ValueKind == JsonValueKind.String);
        Assert.Empty(Links(record, "incoming"));
    }

    [Fact]
    public async Task A_chain_that_would_close_on_itself_is_refused_with_the_way_round()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var a = await NoteAsync(browser, "Synthetic a");
        var b = await NoteAsync(browser, "Synthetic b");
        var c = await NoteAsync(browser, "Synthetic c");
        await BodyAsync(await browser.CommandAsync("relation.add", new { predicate = "part-of", toId = b }, a));
        await BodyAsync(await browser.CommandAsync("relation.add", new { predicate = "part-of", toId = c }, b));

        var refused = await browser.CommandAsync("relation.add", new { predicate = "part-of", toId = a }, c);
        var problem = await refused.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.Equal("relation.cycle", problem.GetProperty("code").GetString());
        Assert.Equal([c, a, b, c], problem.GetProperty("path").EnumerateArray().Select(e => e.GetGuid()));

        // A reference may go round, and nothing relates to itself.
        await BodyAsync(await browser.CommandAsync("relation.add", new { predicate = "references", toId = a }, c));
        await BodyAsync(await browser.CommandAsync("relation.add", new { predicate = "references", toId = c }, a));
        await (await browser.CommandAsync("relation.add", new { predicate = "references", toId = a }, a))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        await BodyAsync(await browser.CommandAsync("relation.remove", new { predicate = "part-of", toId = b }, a));
        await BodyAsync(await browser.CommandAsync("relation.add", new { predicate = "part-of", toId = a }, c));
    }

    [Fact]
    public async Task Tags_nest_and_rename_merge_and_delete_carry_what_is_under_them()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var client = await NoteAsync(browser, "Synthetic client", "", "Work/Client A");
        var plain = await NoteAsync(browser, "Synthetic plain", "", "work");
        var other = await NoteAsync(browser, "Synthetic other", "", "Archive/client a");

        async Task<Dictionary<string, (Guid Id, int Count)>> TagsAsync() =>
            (await browser.GetAsync("/api/v1/tags")).GetProperty("items").EnumerateArray().ToDictionary(
                t => t.GetProperty("path").GetString()!,
                t => (t.GetProperty("id").GetGuid(), t.GetProperty("count").GetInt32()));

        var tags = await TagsAsync();
        Assert.Equal(["Archive", "Archive/client a", "Work", "Work/Client A"],
            tags.Keys.Order(StringComparer.OrdinalIgnoreCase));
        Assert.Equal(2, tags["Work"].Count);

        await (await browser.CommandAsync("tag.rename", new { path = "work" }, tags["Archive"].Id))
            .AssertAsync(HttpStatusCode.Conflict, "tag.exists");
        await BodyAsync(await browser.CommandAsync(
            "tag.rename", new { path = "work", merge = true }, tags["Archive"].Id));

        tags = await TagsAsync();
        Assert.Equal(["Work", "Work/Client A"], tags.Keys.Order(StringComparer.OrdinalIgnoreCase));
        Assert.Equal((3, 2), (tags["Work"].Count, tags["Work/Client A"].Count));
        Assert.Equal(["Work/Client A"], Strings((await RecordAsync(browser, other)).GetProperty("tags")));

        await BodyAsync(await browser.CommandAsync("tag.rename", new { path = "Job" }, tags["Work"].Id));
        Assert.Equal(["Job/Client A"], Strings((await RecordAsync(browser, client)).GetProperty("tags")));

        await BodyAsync(await browser.CommandAsync("tag.delete", subjectId: (await TagsAsync())["Job"].Id));
        Assert.Empty(await TagsAsync());
        Assert.Empty((await RecordAsync(browser, plain)).GetProperty("tags").EnumerateArray());
    }

    [Fact]
    public async Task A_lens_shows_its_tags_and_what_is_under_them()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var work = await NoteAsync(browser, "Synthetic work", "", "work/client");
        var home = await NoteAsync(browser, "Synthetic home", "", "personal");
        var none = await NoteAsync(browser, "Synthetic none", $"{Link(work, "w")} {Link(home, "h")}");

        Assert.Equal([work], await IdsAsync(browser, "/api/v1/records?lens=work"));
        Assert.Equal([home], await IdsAsync(browser, "/api/v1/records?lens=personal"));
        Assert.Equal(3, (await IdsAsync(browser, "/api/v1/records")).Count);
        Assert.Equal(["work"], Links(await RecordAsync(browser, none), "outgoing")
            .Single(l => l.GetProperty("id").GetGuid() == work).GetProperty("lenses").EnumerateArray()
            .Select(e => e.GetString()));

        await BodyAsync(await browser.CommandAsync("lens.set", new { lens = "work", tags = new[] { "personal" } }));
        Assert.Equal([home], await IdsAsync(browser, "/api/v1/records?lens=work"));
    }

    [Fact]
    public async Task Bulk_tagging_reports_what_changed_elsewhere_and_can_be_undone()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var fresh = await CaptureAsync(browser, "Synthetic one");
        var already = await NoteAsync(browser, "Synthetic two", "", "errand");
        var moved = await CaptureAsync(browser, "Synthetic three");
        await BodyAsync(await browser.CommandAsync("record.archive", subjectId: moved, expectedRevision: 1));

        var items = new[] { new { id = fresh, revision = 1 }, new { id = already, revision = 1 }, new { id = moved, revision = 1 } };
        var result = await BodyAsync(await browser.CommandAsync(
            "record.bulk", new { action = "tag", tag = "Errand", items }));
        Assert.Equal(["changed", "unchanged", "conflict"], result.GetProperty("items").EnumerateArray()
            .Select(i => i.GetProperty("outcome").GetString()));
        Assert.Equal(["errand"], Strings((await RecordAsync(browser, fresh)).GetProperty("tags")));

        await BodyAsync(await browser.CommandAsync(
            "record.bulk",
            new { action = "untag", tag = "errand", items = new[] { new { id = fresh, revision = 2 } } }));
        Assert.Empty((await RecordAsync(browser, fresh)).GetProperty("tags").EnumerateArray());
        Assert.Equal(["errand"], Strings((await RecordAsync(browser, already)).GetProperty("tags")));
    }

    [Fact]
    public async Task A_converted_note_keeps_its_text_for_the_next_time()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser, "Synthetic captured line");
        await BodyAsync(await browser.CommandAsync("record.convert", new { to = "note" }, id, 1));
        Assert.Equal("Synthetic captured line", await TextAsync(browser, id));

        await BodyAsync(await SaveAsync(browser, id, "edited text", 1, title: "Edited title"));
        await BodyAsync(await browser.CommandAsync(
            "record.convert", new { to = "capture" }, id, await RevisionAsync(browser, id)));

        var capture = await RecordAsync(browser, id);
        Assert.Equal("Synthetic captured line", capture.GetProperty("title").GetString());
        Assert.Equal("Synthetic captured line", capture.GetProperty("capture").GetProperty("text").GetString());
        Assert.False(capture.TryGetProperty("note", out var note) && note.ValueKind == JsonValueKind.Object);
        await (await SaveAsync(browser, id, "no", 2)).AssertAsync(HttpStatusCode.Conflict, "record.not_note");

        await BodyAsync(await browser.CommandAsync(
            "record.convert", new { to = "note" }, id, await RevisionAsync(browser, id)));
        Assert.Equal("edited text", await TextAsync(browser, id));
        Assert.Equal("Edited title", (await RecordAsync(browser, id)).GetProperty("title").GetString());
        Assert.Equal(["edited text", "Synthetic captured line"], await HistoryBodiesAsync(browser, id));
    }

    [Fact]
    public async Task Titles_are_found_from_a_request_body_and_long_notes_are_bounded()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var exact = await NoteAsync(browser, "Plan_100%");
        await NoteAsync(browser, "Plan of the week");
        var longer = await NoteAsync(browser, "A plan_100% copy");

        var found = await BodyAsync(await browser.PostAsync("/api/v1/records/lookup", new { query = "plan_100%" }));
        Assert.Equal([exact, longer],
            found.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetGuid()));

        // The longest note fits in one command even when every character needs escaping.
        await BodyAsync(await SaveAsync(browser, exact, new string('é', 100_000), 1));
        await (await SaveAsync(browser, exact, new string('a', 100_001), 2))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task Only_an_unlocked_browser_gets_the_draft_key()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var epoch = await browser.EpochAsync();

        var key = (await BodyAsync(await browser.PostAsync("/api/v1/drafts/key", new { }, epoch)))
            .GetProperty("key").GetString()!;
        Assert.Equal(32, Convert.FromBase64String(key).Length);
        var again = await BodyAsync(await browser.PostAsync("/api/v1/drafts/key", new { }, epoch));
        Assert.Equal(key, again.GetProperty("key").GetString());
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains(key, StringComparison.Ordinal));

        var sessions = await browser.GetAsync("/api/v1/sessions");
        var current = sessions.EnumerateArray().Single(s => s.GetProperty("current").GetBoolean());
        await BodyAsync(await browser.CommandAsync("session.lock", subjectId: current.GetProperty("id").GetGuid()));
        Assert.Equal((HttpStatusCode)423, (await browser.PostAsync("/api/v1/drafts/key", new { }, epoch)).StatusCode);
    }
}
