using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NodaTime;

namespace Omnethry.IntegrationTests;

/// <summary>Restricted records, to a client that has not opened them and to one that has.</summary>
[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class ProtectedTests(PostgresFixture postgres)
{
    private const string Secret = "zebracanary";

    private static readonly Guid Editor = Guid.CreateVersion7();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres);

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<Guid> CreateAsync(Browser browser, string type, object payload)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(type, payload, id));
        return id;
    }

    private static Task<Guid> NoteAsync(Browser browser, string title, string body = "", string[]? tags = null) =>
        CreateAsync(browser, "note.create", new { title, body, editorId = Editor, tags });

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("revision").GetInt64();

    private static Task<JsonElement> RecordAsync(Browser browser, Guid id) => browser.GetAsync($"/api/v1/records/{id}");

    private static async Task<HttpResponseMessage> AskAsync(Browser browser, string path, object body) =>
        await browser.PostAsync(path, body, await browser.EpochAsync());

    private static async Task OpenAsync(Browser browser) =>
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/protected/open", new { password = TestHost.Password }));

    private static async Task CloseAsync(Browser browser) => Assert.Equal(
        HttpStatusCode.NoContent, (await AskAsync(browser, "/api/v1/auth/protected/close", new { })).StatusCode);

    private static async Task SetAsync(Browser browser, Guid id, string sensitivity) =>
        await BodyAsync(await browser.CommandAsync(
            "record.set_sensitivity", new { sensitivity }, id, await RevisionAsync(browser, id)));

    private static async Task RestrictAsync(Browser browser, params Guid[] ids)
    {
        foreach (var id in ids)
        {
            await SetAsync(browser, id, "restricted");
        }
    }

    private static async Task<string> RawAsync(Browser browser, string path)
    {
        var response = await browser.Client.GetAsync(path, Cancel);
        return await response.Content.ReadAsStringAsync(Cancel);
    }

    private static async Task<string> SearchAsync(Browser browser, string query = Secret)
    {
        var response = await browser.PostAsync("/api/v1/search", new { query, includeRestricted = true });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadAsStringAsync(Cancel);
    }

    /// <summary>Everything a client can read that could name a record.</summary>
    private static async Task<string> EverythingAsync(Browser browser, params Guid[] ids)
    {
        List<string> paths =
        [
            "/api/v1/records", "/api/v1/records/archived", "/api/v1/records/trashed", "/api/v1/inbox",
            "/api/v1/inbox/deferred", "/api/v1/history", "/api/v1/history/devices", "/api/v1/tags",
            "/api/v1/lenses", "/api/v1/projects", "/api/v1/today", "/api/v1/reminders",
            "/api/v1/reminders/upcoming", "/api/v1/views", "/api/v1/search/index", "/api/v1/files",
            "/api/v1/files/quarantine", "/api/v1/security-events", "/api/v1/records/trash-review",
        ];
        // Each of those answers, so that none of them says nothing only for being asked wrongly.
        foreach (var path in paths)
        {
            Assert.Equal(HttpStatusCode.OK, (await browser.Client.GetAsync(path, Cancel)).StatusCode);
        }

        foreach (var id in ids)
        {
            paths.AddRange(
            [
                $"/api/v1/records/{id}", $"/api/v1/records/{id}/history", $"/api/v1/records/{id}/planning",
                $"/api/v1/records/{id}/revisions", $"/api/v1/projects/{id}/items",
            ]);
        }

        var all = new List<string>();
        foreach (var path in paths)
        {
            all.Add(await RawAsync(browser, path));
        }

        all.Add(await SearchAsync(browser));
        all.Add(await (await browser.PostAsync("/api/v1/records/lookup", new { query = Secret }))
            .Content.ReadAsStringAsync(Cancel));
        all.Add(await (await AskAsync(browser, "/api/v1/records/purge-preview", new { ids }))
            .Content.ReadAsStringAsync(Cancel));
        all.Add(await (await AskAsync(browser, "/api/v1/records/purge-check", new { ids }))
            .Content.ReadAsStringAsync(Cancel));
        return string.Join('\n', all);
    }

    [Fact]
    public async Task Nothing_of_a_restricted_record_reaches_a_client_that_has_not_opened_it()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await CreateAsync(browser, "project.create",
            new { title = $"{Secret} project", editorId = Editor, outcome = $"{Secret} outcome" });
        var task = await CreateAsync(browser, "task.create", new
        {
            title = $"{Secret} task",
            editorId = Editor,
            projectId = project,
            due = "2026-12-28",
            body = $"{Secret} description",
        });
        await BodyAsync(await browser.CommandAsync(
            "task.add_item", new { itemId = Guid.CreateVersion7(), text = $"{Secret} step" }, task,
            await RevisionAsync(browser, task)));
        var note = await NoteAsync(browser, $"{Secret} note", $"{Secret} body", [$"{Secret}-tag"]);
        var open = await NoteAsync(browser, "Open note", $"See [{Secret} note](omn:{note}).");
        var trashed = await NoteAsync(browser, $"{Secret} binned");

        // An earlier version and a file, each with an address of its own.
        await BodyAsync(await browser.CommandAsync(
            "note.save", new { title = $"{Secret} note", body = $"{Secret} body, again", baseVersion = 1, editorId = Guid.NewGuid() },
            note));
        var version = (await browser.GetAsync($"/api/v1/records/{note}/revisions"))
            .GetProperty("items")[0].GetProperty("id").GetGuid();
        var file = SyntheticFile.Png($"{Secret}.png");
        var captured = await CreateAsync(browser, "capture.create", new
        {
            text = $"{Secret} picture",
            source = "web",
            capturedAt = Browser.OccurredAt,
            files = new[] { file.Declaration },
        });
        await PurgeTests.UploadAsync(browser, file);
        string[] addresses =
        [
            $"/api/v1/records/{note}/revisions/{version}", $"/api/v1/attachments/{file.Id}/content",
            $"/api/v1/attachments/{file.Id}/preview",
        ];

        // The task and the description are covered by their project.
        await RestrictAsync(browser, note, project, trashed, captured);
        foreach (var address in addresses)
        {
            Assert.Equal(HttpStatusCode.NotFound, (await browser.Client.GetAsync(address, Cancel)).StatusCode);
        }

        await OpenAsync(browser);
        foreach (var address in addresses)
        {
            Assert.Equal(HttpStatusCode.OK, (await browser.Client.GetAsync(address, Cancel)).StatusCode);
        }

        await BodyAsync(await browser.CommandAsync(
            "record.trash", subjectId: trashed, expectedRevision: await RevisionAsync(browser, trashed)));
        await CloseAsync(browser);

        var closed = await EverythingAsync(browser, project, task, note, open, trashed, captured);
        Assert.DoesNotContain(Secret, closed, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Protected item", closed, StringComparison.Ordinal);

        await (await browser.CommandAsync("record.archive", subjectId: note, expectedRevision: 1))
            .AssertAsync(HttpStatusCode.NotFound, "resource.not_found");

        await OpenAsync(browser);
        var record = await RecordAsync(browser, note);
        Assert.Equal("restricted", record.GetProperty("ownSensitivity").GetString());
        var member = await RecordAsync(browser, task);
        Assert.Equal(("restricted", "ordinary"), (
            member.GetProperty("sensitivity").GetString(),
            member.GetProperty("ownSensitivity").GetString()));

        // The label comes back with the record it names.
        var body = (await RecordAsync(browser, open)).GetProperty("note").GetProperty("body").GetString();
        Assert.Equal($"See [Protected item](omn:{note}).", body);

        var found = await SearchAsync(browser);
        Assert.Contains($"{Secret} note", found.Replace("\",\"", string.Empty, StringComparison.Ordinal),
            StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain($"{Secret} body", found, StringComparison.Ordinal);
        Assert.Contains($"{Secret}-tag", await RawAsync(browser, "/api/v1/tags"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Lowering_needs_the_password_at_the_moment_and_brings_labels_back()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Synthetic subject");
        var open = await NoteAsync(browser, "Open note", $"See [my own words](omn:{note}).");
        await RestrictAsync(browser, note);
        await OpenAsync(browser);
        var revision = await RevisionAsync(browser, note);

        await (await browser.CommandAsync("record.set_sensitivity", new { sensitivity = "private" }, note, revision))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.approval_required");
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/approve", new { password = TestHost.Password }));
        await SetAsync(browser, note, "private");

        var body = (await RecordAsync(browser, open)).GetProperty("note").GetProperty("body").GetString();
        Assert.Equal($"See [my own words](omn:{note}).", body);

        // One approval does for one change.
        await RestrictAsync(browser, note);
        await (await browser.CommandAsync(
                "record.set_sensitivity", new { sensitivity = "private" }, note, await RevisionAsync(browser, note)))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.approval_required");
    }

    [Fact]
    public async Task No_form_of_a_link_keeps_saying_what_is_restricted()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var secret = await NoteAsync(browser, $"{Secret} subject");
        var picked = $"[{Secret} subject](omn:{secret} \"{Secret} subject\")";
        var body = $"{picked} first\n\nThen [a](omn:{secret} \"{Secret} subject\"), [{Secret}][r] and `{secret}`."
            + $"\n\n[r]: omn:{secret} \"{Secret} subject\"";

        // Named after its first line, as the clients name a note that was given no title.
        var holder = await NoteAsync(browser, $"{Secret} subject first", body);
        await RestrictAsync(browser, secret);

        var closed = await EverythingAsync(browser, holder);
        Assert.DoesNotContain($"{Secret} subject", closed, StringComparison.OrdinalIgnoreCase);

        await OpenAsync(browser);
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/approve", new { password = TestHost.Password }));
        await SetAsync(browser, secret, "ordinary");
        var restored = (await RecordAsync(browser, holder)).GetProperty("note").GetProperty("body").GetString()!;
        Assert.StartsWith(picked, restored, StringComparison.Ordinal);
        Assert.Contains($"[r]: omn:{secret} \"{Secret} subject\"", restored, StringComparison.Ordinal);
    }

    [Fact]
    public async Task What_was_opened_closes_after_five_idle_minutes()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Synthetic subject");
        await RestrictAsync(browser, note);
        await (await AskAsync(browser, "/api/v1/auth/protected/open", new { password = "not the password" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        Assert.Equal(HttpStatusCode.NotFound, (await browser.Client.GetAsync($"/api/v1/records/{note}", Cancel)).StatusCode);

        await OpenAsync(browser);
        host.Clock.Advance(Duration.FromMinutes(4));
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/protected/keep", new { }));
        host.Clock.Advance(Duration.FromMinutes(4));
        await RecordAsync(browser, note);

        host.Clock.Advance(Duration.FromMinutes(2));
        Assert.Equal(HttpStatusCode.NotFound, (await browser.Client.GetAsync($"/api/v1/records/{note}", Cancel)).StatusCode);
        await (await AskAsync(browser, "/api/v1/auth/protected/keep", new { }))
            .AssertAsync(HttpStatusCode.Forbidden, "protected.closed");

        // Another browser opening them does not open them here.
        var second = await host.SignInAsync();
        await OpenAsync(second);
        Assert.Equal(HttpStatusCode.NotFound, (await browser.Client.GetAsync($"/api/v1/records/{note}", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Protection_follows_membership_and_derivation()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await CreateAsync(browser, "project.create",
            new { title = "Synthetic project", editorId = Editor, outcome = "Synthetic outcome" });
        var source = await NoteAsync(browser, "Synthetic source");
        var derived = await NoteAsync(browser, "Synthetic derived");
        await BodyAsync(await browser.CommandAsync(
            "relation.add", new { predicate = "derived-from", toId = source }, derived));
        await RestrictAsync(browser, project);
        await OpenAsync(browser);

        await BodyAsync(await browser.CommandAsync(
            "project.assign", new { projectId = project }, source, await RevisionAsync(browser, source)));
        async Task<string?> LevelAsync(Guid id) =>
            (await RecordAsync(browser, id)).GetProperty("sensitivity").GetString();
        Assert.Equal(("restricted", "restricted"), (await LevelAsync(source), await LevelAsync(derived)));

        await BodyAsync(await browser.CommandAsync(
            "project.assign", new { projectId = (Guid?)null }, source, await RevisionAsync(browser, source)));
        Assert.Equal(("ordinary", "ordinary"), (await LevelAsync(source), await LevelAsync(derived)));
    }

    [Fact]
    public async Task A_restricted_capture_can_be_made_without_opening_anything()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var payload = new
        {
            text = $"{Secret} thought",
            source = "web",
            capturedAt = Browser.OccurredAt,
            restricted = true,
        };
        var command = Guid.NewGuid();

        await BodyAsync(await browser.CommandAsync("capture.create", payload, id, commandId: command));
        await BodyAsync(await browser.CommandAsync("capture.create", payload, id, commandId: command));
        await BodyAsync(await browser.CommandAsync("capture.create", payload, id));

        Assert.DoesNotContain(Secret, await EverythingAsync(browser, id), StringComparison.OrdinalIgnoreCase);
        await OpenAsync(browser);
        Assert.Contains(Secret, await RawAsync(browser, "/api/v1/inbox"), StringComparison.Ordinal);
    }
}
