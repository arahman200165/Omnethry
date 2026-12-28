using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Npgsql;
using Omnethry.Infrastructure.Files;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

/// <summary>Deleting records for good, and what is left of them.</summary>
[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class PurgeTests(PostgresFixture postgres)
{
    private const string Canary = "quokkacanary";

    private static readonly Guid Editor = Guid.CreateVersion7();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres, builder =>
        builder.UseSetting("Jobs:Enabled", "false"));

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync(Cancel);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode} {text}");
        return JsonSerializer.Deserialize<JsonElement>(text);
    }

    private static async Task<Guid> CreateAsync(Browser browser, string type, object payload)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(type, payload, id));
        return id;
    }

    private static Task<Guid> NoteAsync(Browser browser, string title, string body = "", string[]? tags = null) =>
        CreateAsync(browser, "note.create", new { title, body, editorId = Editor, tags });

    private static Task<JsonElement> RecordAsync(Browser browser, Guid id) => browser.GetAsync($"/api/v1/records/{id}");

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("revision").GetInt64();

    private static async Task DoAsync(Browser browser, string type, Guid id, object? payload = null) =>
        await BodyAsync(await browser.CommandAsync(type, payload, id, await RevisionAsync(browser, id)));

    private static async Task<HttpResponseMessage> AskAsync(Browser browser, string path, object body) =>
        await browser.PostAsync(path, body, await browser.EpochAsync());

    private static async Task OpenAsync(Browser browser) =>
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/protected/open", new { password = TestHost.Password }));

    private static async Task ApproveAsync(Browser browser) =>
        await BodyAsync(await AskAsync(browser, "/api/v1/auth/approve", new { password = TestHost.Password }));

    private static async Task<object> ChosenAsync(Browser browser, params Guid[] ids)
    {
        var items = new List<object>();
        foreach (var id in ids)
        {
            items.Add(new { id, revision = await RevisionAsync(browser, id) });
        }

        return new { items };
    }

    private static async Task PurgeAsync(Browser browser, params Guid[] ids)
    {
        var chosen = await ChosenAsync(browser, ids);
        await ApproveAsync(browser);
        await BodyAsync(await browser.CommandAsync("record.purge", chosen));
    }

    private static async Task DrainJobsAsync(TestHost host)
    {
        host.Clock.Advance(Duration.FromSeconds(1));
        while (true)
        {
            await using var scope = host.Factory.Services.CreateAsyncScope();
            if (!await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel))
            {
                return;
            }
        }
    }

    /// <summary>A file sent whole, in one part.</summary>
    internal static async Task UploadAsync(Browser browser, SyntheticFile file)
    {
        var epoch = await browser.EpochAsync();
        var reserved = await BodyAsync(await browser.PostAsync(
            "/api/v1/uploads", new { attachmentId = file.Id, bytes = file.Content.Length, digest = file.Digest },
            epoch));
        var upload = reserved.GetProperty("uploadId").GetGuid();
        using var request = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/uploads/{upload}/parts/1")
        {
            Content = new ByteArrayContent(file.Content),
        };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        request.Headers.Add("Origin", Browser.Origin);
        request.Headers.Add("X-Omnethry-Antiforgery", await browser.AntiforgeryAsync());
        request.Headers.Add("If-Omnethry-Epoch", epoch.ToString());
        request.Headers.Add("X-Omnethry-Part-Digest", file.Digest);
        Assert.Equal(HttpStatusCode.NoContent, (await browser.Client.SendAsync(request, Cancel)).StatusCode);
        await BodyAsync(await browser.PostAsync($"/api/v1/uploads/{upload}/complete", new { }, epoch));
    }

    /// <summary>Every table whose rows say the word, read as the role that can see all of them.</summary>
    private static async Task<List<string>> TablesSayingAsync(TestHost host, string word)
    {
        await using var connection = new NpgsqlConnection(host.Database.Migrator);
        await connection.OpenAsync(Cancel);
        var tables = new List<string>();
        await using (var list = new NpgsqlCommand(
            """
            SELECT format('%I.%I', schemaname, tablename) FROM pg_tables
            WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1
            """,
            connection))
        await using (var reader = await list.ExecuteReaderAsync(Cancel))
        {
            while (await reader.ReadAsync(Cancel))
            {
                tables.Add(reader.GetString(0));
            }
        }

        var saying = new List<string>();
        foreach (var table in tables)
        {
            await using var command = new NpgsqlCommand(
                $"SELECT count(*) FROM {table} t WHERE t::text ILIKE $1", connection);
            command.Parameters.Add(new NpgsqlParameter<string> { TypedValue = $"%{word}%" });
            if ((long)(await command.ExecuteScalarAsync(Cancel))! > 0)
            {
                saying.Add(table);
            }
        }

        return saying;
    }

    private static IEnumerable<string> StoredFiles(TestHost host)
    {
        var root = host.Factory.Services.GetRequiredService<FileStorageOptions>().Root;
        return Directory.Exists(root) ? Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories) : [];
    }

    private static bool Holds(string path, SyntheticFile file) =>
        Path.GetFileName(path).Contains(file.Digest, StringComparison.Ordinal)
        || SyntheticFiles.Digest(File.ReadAllBytes(path)) == file.Digest;

    [Fact]
    public async Task Nothing_of_a_purged_record_is_left_in_any_table_or_file()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var image = SyntheticFile.Png($"{Canary}-scan.png", seed: 7);

        // Every field that can hold something the owner wrote.
        var project = await CreateAsync(browser, "project.create",
            new { title = $"{Canary} project", editorId = Editor, outcome = $"{Canary} outcome" });
        var task = await CreateAsync(browser, "task.create", new
        {
            title = $"{Canary} task",
            editorId = Editor,
            projectId = project,
            due = "2030-01-01",
            body = $"{Canary} description",
        });
        await DoAsync(browser, "task.add_item", task, new { itemId = Guid.CreateVersion7(), text = $"{Canary} step" });
        await DoAsync(browser, "reminder.add", task, new { reminderId = Guid.CreateVersion7(), before = new { days = 1 } });
        await DoAsync(browser, "task.set_status", task, new { status = "waiting", waitingReason = $"{Canary} reason" });
        var note = await NoteAsync(browser, $"{Canary} note", $"{Canary} first words", [$"{Canary}-tag"]);
        await BodyAsync(await browser.CommandAsync(
            "note.save_version",
            new { title = $"{Canary} note", body = $"{Canary} second words", baseVersion = 1, editorId = Editor, name = $"{Canary} draft" },
            note));
        var capture = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create",
            new
            {
                text = $"{Canary} thought",
                source = "web",
                capturedAt = Browser.OccurredAt,
                sourceTitle = $"{Canary} page",
                files = new[] { image.Declaration },
            },
            capture));
        await UploadAsync(browser, image);

        // What stays, and names what goes.
        var open = await NoteAsync(browser, "Open note", $"See [{Canary} note](omn:{note} \"{Canary} note\").", ["kept"]);
        await DoAsync(browser, "note.save_version", open, new
        {
            title = "Open note",
            body = $"Still [{Canary} note](omn:{note}).",
            baseVersion = 1,
            editorId = Editor,
        });
        await BodyAsync(await browser.CommandAsync(
            "relation.add", new { predicate = "references", toId = capture }, open));
        var view = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "view.create", new { name = "Synthetic view", definition = new { query = Canary, pinned = new[] { note, open } } },
            view));
        await DrainJobsAsync(host);
        Assert.NotEmpty(await TablesSayingAsync(host, Canary));
        Assert.Contains(StoredFiles(host), path => Holds(path, image));

        // The note is protected first, so that its name is also set aside from the text that says it.
        await DoAsync(browser, "record.set_sensitivity", note, new { sensitivity = "restricted" });
        await OpenAsync(browser);
        foreach (var id in new[] { task, project, note, capture })
        {
            await DoAsync(browser, "record.trash", id);
        }

        var preview = await BodyAsync(await AskAsync(
            browser, "/api/v1/records/purge-preview", new { ids = new[] { note, capture, task, project, open } }));
        Assert.Equal(open, preview.GetProperty("unavailable")[0].GetGuid());
        Dictionary<string, int> Effects(Guid id) => preview.GetProperty("items").EnumerateArray()
            .Single(i => i.GetProperty("id").GetGuid() == id).GetProperty("effects").EnumerateArray()
            .ToDictionary(e => e.GetProperty("code").GetString()!, e => e.GetProperty("count").GetInt32());
        Assert.Equal(1, Effects(note)["savedViews"]);
        Assert.Equal(1, Effects(capture)["files"]);
        Assert.Equal(1, Effects(capture)["linkedFrom"]);
        Assert.Equal(1, Effects(task)["checklist"]);
        Assert.Equal(1, Effects(task)["reminders"]);

        await PurgeAsync(browser, note, capture, task, project);
        await DrainJobsAsync(host);

        Assert.Empty(await TablesSayingAsync(host, Canary));
        Assert.DoesNotContain(StoredFiles(host), path => Holds(path, image));

        var kept = (await RecordAsync(browser, open)).GetProperty("note").GetProperty("body").GetString();
        Assert.Equal($"Still [Deleted item](omn:{note}).", kept);
        var saved = (await browser.GetAsync("/api/v1/views")).GetProperty("items")[0].GetProperty("definition");
        Assert.False(saved.TryGetProperty("query", out var query) && query.ValueKind == JsonValueKind.String);
        Assert.Equal(open, Assert.Single(saved.GetProperty("pinned").EnumerateArray()).GetGuid());
        Assert.DoesNotContain(
            $"{Canary}-tag", (await browser.GetAsync("/api/v1/tags")).GetRawText(), StringComparison.Ordinal);
        foreach (var id in new[] { task, project, note, capture })
        {
            var response = await browser.Client.GetAsync($"/api/v1/records/{id}", Cancel);
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        }

        var history = (await browser.GetAsync("/api/v1/history")).GetProperty("items").EnumerateArray()
            .Where(e => e.GetProperty("recordId").GetGuid() == capture).ToList();
        Assert.Equal("record.purge", Assert.Single(history).GetProperty("action").GetString());
    }

    [Fact]
    public async Task Purge_takes_only_trashed_records_as_they_were_seen_and_asks_every_time()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var note = await NoteAsync(browser, "Synthetic subject");
        var other = await NoteAsync(browser, "Synthetic other");

        await ApproveAsync(browser);
        await (await browser.CommandAsync("record.purge", await ChosenAsync(browser, note)))
            .AssertAsync(HttpStatusCode.Conflict, "record.not_trashed");
        await DoAsync(browser, "record.trash", note);
        await DoAsync(browser, "record.trash", other);
        await (await browser.CommandAsync("record.purge", new { items = new[] { new { id = note, revision = 1 } } }))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");

        // The approval was not spent on a purge that did not happen, and does for one that does.
        var command = Guid.NewGuid();
        var chosen = await ChosenAsync(browser, note);
        var first = await BodyAsync(await browser.CommandAsync("record.purge", chosen, commandId: command));
        var again = await BodyAsync(await browser.CommandAsync("record.purge", chosen, commandId: command));
        Assert.Equal(first.GetRawText(), again.GetRawText());
        await (await browser.CommandAsync("record.purge", await ChosenAsync(browser, other)))
            .AssertAsync(HttpStatusCode.Forbidden, "auth.approval_required");
    }

    [Fact]
    public async Task A_device_is_told_what_to_drop_and_the_trash_is_counted_after_thirty_days()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var gone = await NoteAsync(browser, "Synthetic gone");
        var closed = await NoteAsync(browser, "Synthetic closed");
        var old = await NoteAsync(browser, "Synthetic old");
        await DoAsync(browser, "record.set_sensitivity", closed, new { sensitivity = "restricted" });
        await DoAsync(browser, "record.trash", old);
        await DoAsync(browser, "record.trash", gone);
        async Task<int> DueAsync() =>
            (await browser.GetAsync("/api/v1/records/trash-review")).GetProperty("due").GetInt32();
        async Task<JsonElement> CheckAsync() => await BodyAsync(await AskAsync(
            browser, "/api/v1/records/purge-check", new { ids = new[] { gone, closed, old, Guid.CreateVersion7() } }));

        Assert.Equal(0, await DueAsync());
        host.Clock.Advance(Duration.FromDays(30));
        browser = await host.SignInAsync();
        Assert.Equal(2, await DueAsync());
        Assert.Equal(JsonValueKind.Null, (await CheckAsync()).GetProperty("latest").ValueKind);

        await PurgeAsync(browser, gone);

        var check = await CheckAsync();
        Assert.Equal(gone, Assert.Single(check.GetProperty("purged").EnumerateArray()).GetGuid());
        Assert.Equal(closed, Assert.Single(check.GetProperty("restricted").EnumerateArray()).GetGuid());
        Assert.Equal(JsonValueKind.String, check.GetProperty("latest").ValueKind);
        Assert.Equal(1, await DueAsync());
    }

    [Fact]
    public async Task A_purged_identifier_is_never_given_to_anything_again()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var payload = new { text = "Synthetic thought", source = "web", capturedAt = Browser.OccurredAt };
        var command = Guid.NewGuid();
        await BodyAsync(await browser.CommandAsync("capture.create", payload, id, commandId: command));
        await DoAsync(browser, "record.trash", id);
        await PurgeAsync(browser, id);

        // A phone that never heard the answer sends the same capture again.
        await (await browser.CommandAsync("capture.create", payload, id, commandId: command))
            .AssertAsync(HttpStatusCode.Conflict, "record.purged");
        await (await browser.CommandAsync("note.create", new { title = "Synthetic", body = "", editorId = Editor }, id))
            .AssertAsync(HttpStatusCode.Conflict, "record.purged");
    }

    [Fact]
    public async Task What_a_purged_record_protected_stays_protected_and_what_it_held_stays()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await CreateAsync(browser, "project.create",
            new { title = "Synthetic project", editorId = Editor, outcome = "Synthetic outcome" });
        var member = await NoteAsync(browser, "Synthetic member");
        var source = await NoteAsync(browser, "Synthetic source");
        var derived = await NoteAsync(browser, "Synthetic derived");
        await DoAsync(browser, "project.assign", member, new { projectId = project });
        await BodyAsync(await browser.CommandAsync(
            "relation.add", new { predicate = "derived-from", toId = source }, derived));
        await DoAsync(browser, "record.set_sensitivity", project, new { sensitivity = "restricted" });
        await DoAsync(browser, "record.set_sensitivity", source, new { sensitivity = "private" });
        await OpenAsync(browser);
        await DoAsync(browser, "record.trash", project);
        await DoAsync(browser, "record.trash", source);

        await PurgeAsync(browser, project, source);

        var held = await RecordAsync(browser, member);
        Assert.Equal(("restricted", "restricted"), (
            held.GetProperty("sensitivity").GetString(), held.GetProperty("ownSensitivity").GetString()));
        Assert.Equal(JsonValueKind.Null, (await browser.GetAsync($"/api/v1/records/{member}/planning"))
            .GetProperty("project").ValueKind);
        var made = await RecordAsync(browser, derived);
        Assert.Equal(("private", "private"), (
            made.GetProperty("sensitivity").GetString(), made.GetProperty("ownSensitivity").GetString()));

        // Closed again, the history does not tell that there was a restricted record.
        await AskAsync(browser, "/api/v1/auth/protected/close", new { });
        var history = (await browser.GetAsync("/api/v1/history")).GetRawText();
        Assert.DoesNotContain(project.ToString(), history, StringComparison.Ordinal);
        Assert.Contains(source.ToString(), history, StringComparison.Ordinal);
    }
}
