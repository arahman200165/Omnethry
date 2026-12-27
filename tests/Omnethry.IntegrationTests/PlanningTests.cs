using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Omnethry.Modules.Planning;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class PlanningTests(PostgresFixture postgres)
{
    private static readonly Guid Editor = Guid.Parse("11111111-1111-4111-8111-111111111111");

    private static readonly string[] Errand = ["errand"];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres);

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.True(response.StatusCode == HttpStatusCode.OK, body.ToString());
        return body;
    }

    private static Task<JsonElement> RecordAsync(Browser browser, Guid id) => browser.GetAsync($"/api/v1/records/{id}");

    private static Task<JsonElement> PlanningAsync(Browser browser, Guid id) =>
        browser.GetAsync($"/api/v1/records/{id}/planning");

    private static async Task<long> RevisionAsync(Browser browser, Guid id) =>
        (await RecordAsync(browser, id)).GetProperty("revision").GetInt64();

    /// <summary>Sends a command against the record's current revision.</summary>
    private static async Task<HttpResponseMessage> SendAsync(
        Browser browser, string type, Guid id, object? payload = null) =>
        await browser.CommandAsync(type, payload, id, await RevisionAsync(browser, id));

    private static async Task<JsonElement> DoAsync(Browser browser, string type, Guid id, object? payload = null) =>
        await BodyAsync(await SendAsync(browser, type, id, payload));

    private static async Task RefusedAsync(
        Browser browser, string type, Guid id, string code, object? payload = null,
        HttpStatusCode status = HttpStatusCode.Conflict) =>
        await (await SendAsync(browser, type, id, payload)).AssertAsync(status, code);

    private static async Task<Guid> TaskAsync(Browser browser, string title = "Synthetic task", object? extra = null)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync("task.create", Merge(new { title, editorId = Editor }, extra), id));
        return id;
    }

    private static async Task<Guid> ProjectAsync(Browser browser, string title = "Synthetic project")
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "project.create", new { title, editorId = Editor, outcome = "Synthetic outcome" }, id));
        return id;
    }

    private static async Task<Guid> CaptureAsync(Browser browser, string text = "Synthetic capture", object? extra = null)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", Merge(new { text, source = "web", capturedAt = Browser.OccurredAt }, extra), id));
        return id;
    }

    private static Dictionary<string, object?> Merge(object first, object? second) =>
        new[] { first, second }.Where(o => o is not null)
            .SelectMany(o => JsonSerializer.SerializeToElement(o, JsonSerializerOptions.Web).EnumerateObject())
            .ToDictionary(p => p.Name, p => (object?)p.Value);

    private static async Task<string> StatusOfAsync(Browser browser, Guid id) =>
        (await PlanningAsync(browser, id)).GetProperty("task").GetProperty("status").GetString()!;

    private static async Task<Guid?> ProjectOfAsync(Browser browser, Guid id) =>
        (await PlanningAsync(browser, id)).GetProperty("project") is { ValueKind: JsonValueKind.Object } project
            ? project.GetProperty("id").GetGuid()
            : null;

    private static async Task<List<StoredStatusChange>> ChangesAsync(TestHost host, Guid id)
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<PlanningDbContext>().StatusChanges.AsNoTracking()
            .Where(c => c.EntityId == id).OrderBy(c => c.At).ThenBy(c => c.Id).ToListAsync(Cancel);
    }

    /// <summary>Puts a new task in one state.</summary>
    private static async Task<Guid> InStateAsync(Browser browser, string state)
    {
        var id = await TaskAsync(browser);
        switch (state)
        {
            case "doing":
                await DoAsync(browser, "task.set_status", id, new { status = "doing" });
                break;
            case "waiting":
                await DoAsync(browser, "task.set_status", id, new { status = "waiting", waitingReason = "A reply" });
                break;
            case "done":
                await DoAsync(browser, "task.complete", id);
                break;
            case "cancelled":
                await DoAsync(browser, "task.cancel", id);
                break;
        }

        return id;
    }

    [Fact]
    public async Task Every_change_of_state_is_allowed_or_refused_as_the_rules_say()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        string[] states = ["open", "doing", "waiting", "done", "cancelled"];
        (string Name, string Command, object Payload, string To)[] actions =
        [
            ("open", "task.set_status", new { status = "open" }, "open"),
            ("doing", "task.set_status", new { status = "doing" }, "doing"),
            ("waiting", "task.set_status", new { status = "waiting", waitingReason = "A reply" }, "waiting"),
            ("complete", "task.complete", new { }, "done"),
            ("cancel", "task.cancel", new { }, "cancelled"),
            ("reopen", "task.reopen", new { }, "open"),
        ];

        foreach (var from in states)
        {
            foreach (var action in actions)
            {
                var id = await InStateAsync(browser, from);
                var before = await RevisionAsync(browser, id);
                var finished = from is "done" or "cancelled";
                var same = from == action.To || (action.Name == "reopen" && !finished);
                var refused = finished && !same && action.Name != "reopen";

                var response = await browser.CommandAsync(action.Command, action.Payload, id, before);

                var what = $"{from} then {action.Name}";
                if (refused)
                {
                    await response.AssertAsync(HttpStatusCode.Conflict, "task.reopen_first");
                    Assert.True(from == await StatusOfAsync(browser, id), what);
                    continue;
                }

                var revision = (await BodyAsync(response)).GetProperty("revision").GetInt64();
                Assert.True((same ? before : before + 1) == revision, what);
                Assert.True((same ? from : action.To) == await StatusOfAsync(browser, id), what);
                var task = (await PlanningAsync(browser, id)).GetProperty("task");
                Assert.True(
                    (await StatusOfAsync(browser, id) == "waiting") ==
                    (task.GetProperty("waitingReason").ValueKind == JsonValueKind.String), what);
                Assert.True(
                    (await StatusOfAsync(browser, id) == "done") ==
                    (task.GetProperty("completedAt").ValueKind == JsonValueKind.String), what);
            }
        }
    }

    [Fact]
    public async Task Waiting_needs_a_reason_and_leaving_it_clears_the_reason()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await TaskAsync(browser);

        await RefusedAsync(
            browser, "task.set_status", id, "request.invalid_fields", new { status = "waiting", waitingReason = "  " },
            HttpStatusCode.UnprocessableEntity);
        await RefusedAsync(
            browser, "task.set_status", id, "request.invalid_fields", new { status = "done" },
            HttpStatusCode.UnprocessableEntity);
        await DoAsync(browser, "task.set_status", id, new { status = "waiting", waitingReason = "First" });
        await DoAsync(browser, "task.set_status", id, new { status = "waiting", waitingReason = "Second" });
        Assert.Equal("Second", (await PlanningAsync(browser, id)).GetProperty("task")
            .GetProperty("waitingReason").GetString());
        await DoAsync(browser, "task.set_status", id, new { status = "doing" });

        Assert.Equal(
            JsonValueKind.Null,
            (await PlanningAsync(browser, id)).GetProperty("task").GetProperty("waitingReason").ValueKind);
    }

    [Fact]
    public async Task Reopening_is_logged_as_a_correction()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await InStateAsync(browser, "done");

        await DoAsync(browser, "task.reopen", id);
        await DoAsync(browser, "task.cancel", id);

        Assert.Equal(
            [("open", "done", false), ("done", "open", true), ("open", "cancelled", false)],
            (await ChangesAsync(host, id)).Select(c => (c.FromState, c.ToState, c.Correction)));
    }

    [Fact]
    public async Task A_state_already_reached_succeeds_from_an_old_revision_and_a_stale_change_does_not()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await TaskAsync(browser);
        var command = Guid.NewGuid();

        var first = await BodyAsync(await browser.CommandAsync("task.complete", null, id, 1, command));
        var replayed = await BodyAsync(await browser.CommandAsync("task.complete", null, id, 1, command));
        var elsewhere = await BodyAsync(await browser.CommandAsync("task.complete", null, id, 1));

        Assert.Equal(2, first.GetProperty("revision").GetInt64());
        Assert.Equal(2, replayed.GetProperty("revision").GetInt64());
        Assert.Equal(2, elsewhere.GetProperty("revision").GetInt64());
        Assert.Single(await ChangesAsync(host, id));
        await (await browser.CommandAsync("task.reopen", null, id, 1))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
    }

    [Fact]
    public async Task A_checklist_is_edited_in_order_and_completing_with_items_left_asks_first()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await TaskAsync(browser);
        var (first, second) = (Guid.CreateVersion7(), Guid.CreateVersion7());

        await DoAsync(browser, "task.add_item", id, new { itemId = first, text = "First step" });
        await DoAsync(browser, "task.add_item", id, new { itemId = second, text = "Second step" });
        await DoAsync(browser, "task.move_item", id, new { itemId = second, beforeId = first });
        await DoAsync(browser, "task.change_item", id, new { itemId = second, done = true });

        var items = (await PlanningAsync(browser, id)).GetProperty("task").GetProperty("checklist")
            .EnumerateArray().Select(i => (i.GetProperty("text").GetString(), i.GetProperty("done").GetBoolean()));
        Assert.Equal([("Second step", true), ("First step", false)], items);
        await RefusedAsync(browser, "task.complete", id, "task.items_unfinished");
        await DoAsync(browser, "task.complete", id, new { confirmUnfinished = true });
        Assert.Equal("done", await StatusOfAsync(browser, id));

        await DoAsync(browser, "task.remove_item", id, new { itemId = first });
        Assert.Equal(1, (await PlanningAsync(browser, id)).GetProperty("task").GetProperty("checklist")
            .GetArrayLength());
    }

    [Fact]
    public async Task A_completion_time_is_kept_but_never_in_the_future()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var earlier = DateTimeOffset.Parse("2026-01-02T03:04:05Z", System.Globalization.CultureInfo.InvariantCulture);
        var id = await TaskAsync(browser);
        var other = await TaskAsync(browser);

        await DoAsync(browser, "task.complete", id, new { completedAt = earlier });
        await DoAsync(browser, "task.complete", other, new { completedAt = DateTimeOffset.UtcNow.AddYears(1) });

        DateTimeOffset At(JsonElement planning) =>
            planning.GetProperty("task").GetProperty("completedAt").GetDateTimeOffset();
        Assert.Equal(earlier, At(await PlanningAsync(browser, id)));
        Assert.True(At(await PlanningAsync(browser, other)) <= host.Clock.GetCurrentInstant().ToDateTimeOffset());
    }

    [Fact]
    public async Task Planning_fields_are_replaced_together_and_a_capture_takes_only_a_due_date()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await TaskAsync(browser);
        var capture = await CaptureAsync(browser);

        await DoAsync(browser, "task.update", id,
            new { priority = 2, estimateMinutes = 90, due = "2027-01-05", planned = "2027-01-04" });
        await DoAsync(browser, "task.update", id, new { priority = 2 });
        await DoAsync(browser, "task.update", capture, new { due = "2027-02-01" });

        var task = (await PlanningAsync(browser, id)).GetProperty("task");
        Assert.Equal(2, task.GetProperty("priority").GetInt32());
        Assert.Equal(JsonValueKind.Null, task.GetProperty("estimateMinutes").ValueKind);
        Assert.Equal(JsonValueKind.Null, (await PlanningAsync(browser, id)).GetProperty("due").ValueKind);
        Assert.Equal("2027-02-01", (await PlanningAsync(browser, capture)).GetProperty("due").GetString());
        await RefusedAsync(browser, "task.update", capture, "record.not_task", new { priority = 1 });
        await RefusedAsync(
            browser, "task.update", id, "request.invalid_fields", new { priority = 9 },
            HttpStatusCode.UnprocessableEntity);
        await RefusedAsync(
            browser, "task.update", id, "request.invalid_fields", new { estimateMinutes = -1 },
            HttpStatusCode.UnprocessableEntity);
    }

    [Fact]
    public async Task A_trashed_task_changes_in_nothing()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await TaskAsync(browser);
        await DoAsync(browser, "record.trash", id);

        await RefusedAsync(browser, "task.complete", id, "record.trashed");
        await RefusedAsync(browser, "task.update", id, "record.trashed", new { priority = 1 });
        await RefusedAsync(
            browser, "task.add_item", id, "record.trashed", new { itemId = Guid.CreateVersion7(), text = "x" });
        await DoAsync(browser, "record.restore", id);
        Assert.Equal("open", await StatusOfAsync(browser, id));
        Assert.Empty(await ChangesAsync(host, id));
    }

    [Fact]
    public async Task A_converted_capture_seeds_the_description_and_keeps_its_details_when_turned_back()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser, "Synthetic first line\nmore detail", new { due = "2027-03-01" });

        await DoAsync(browser, "record.convert", id, new { to = "task" });
        Assert.Equal("Synthetic first line\nmore detail",
            (await RecordAsync(browser, id)).GetProperty("note").GetProperty("body").GetString());
        Assert.Equal("2027-03-01", (await PlanningAsync(browser, id)).GetProperty("due").GetString());
        await DoAsync(browser, "task.update", id, new { priority = 3, due = "2027-03-01" });
        await DoAsync(browser, "task.add_item", id, new { itemId = Guid.CreateVersion7(), text = "Kept" });
        await DoAsync(browser, "record.rename", id, new { title = "Renamed task" });
        var version = (await RecordAsync(browser, id)).GetProperty("note").GetProperty("version").GetInt64();
        await DoAsync(browser, "note.save", id,
            new { title = "Renamed task", body = "Edited description", baseVersion = version, editorId = Editor });

        await DoAsync(browser, "record.convert", id, new { to = "capture" });
        var planning = await PlanningAsync(browser, id);
        Assert.Equal(JsonValueKind.Null, planning.GetProperty("task").ValueKind);
        Assert.Equal("2027-03-01", planning.GetProperty("due").GetString());

        await DoAsync(browser, "record.convert", id, new { to = "task" });
        var record = await RecordAsync(browser, id);
        Assert.Equal("Renamed task", record.GetProperty("title").GetString());
        Assert.Equal("Edited description", record.GetProperty("note").GetProperty("body").GetString());
        planning = await PlanningAsync(browser, id);
        Assert.Equal(3, planning.GetProperty("task").GetProperty("priority").GetInt32());
        Assert.Equal(1, planning.GetProperty("task").GetProperty("checklist").GetArrayLength());
        Assert.NotEqual(0, (await browser.GetAsync($"/api/v1/records/{id}/revisions"))
            .GetProperty("items").GetArrayLength());
    }

    [Fact]
    public async Task A_second_action_is_derived_from_the_first_with_its_tags_and_project()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var source = await CaptureAsync(browser);
        await DoAsync(browser, "record.tag", source, new { add = Errand });
        await DoAsync(browser, "project.assign", source, new { projectId = project });

        var second = await TaskAsync(browser, "Second action", new { fromId = source });

        var record = await RecordAsync(browser, second);
        Assert.Equal(["errand"], record.GetProperty("tags").EnumerateArray().Select(t => t.GetString()));
        var link = record.GetProperty("links").GetProperty("outgoing")[0];
        Assert.Equal("derived-from", link.GetProperty("predicate").GetString());
        Assert.Equal(source, link.GetProperty("id").GetGuid());
        Assert.Equal(project, await ProjectOfAsync(browser, second));
    }

    [Fact]
    public async Task Any_record_but_a_project_can_belong_to_one_project()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var other = await ProjectAsync(browser, "Other");
        var capture = await CaptureAsync(browser);
        var task = await TaskAsync(browser);
        var note = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "note.create", new { title = "Note", body = "", editorId = Editor }, note));

        foreach (var id in new[] { capture, task, note })
        {
            await DoAsync(browser, "project.assign", id, new { projectId = project });
        }

        await RefusedAsync(browser, "project.assign", other, "project.not_nested", new { projectId = project });
        await DoAsync(browser, "project.assign", note, new { projectId = other });
        await DoAsync(browser, "project.assign", capture, new { projectId = (Guid?)null });

        var members = (await browser.GetAsync($"/api/v1/projects/{project}/items")).GetProperty("items");
        Assert.Equal([task], members.EnumerateArray().Select(i => i.GetProperty("id").GetGuid()));
        Assert.Equal(other, await ProjectOfAsync(browser, note));
        Assert.Null(await ProjectOfAsync(browser, capture));
    }

    [Fact]
    public async Task A_project_counts_its_open_and_waiting_tasks_and_keeps_its_own_order()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var (a, b, c) = (
            await TaskAsync(browser, "A", new { projectId = project }),
            await TaskAsync(browser, "B", new { projectId = project }),
            await TaskAsync(browser, "C", new { projectId = project }));
        await DoAsync(browser, "task.set_status", a, new { status = "doing" });
        await DoAsync(browser, "task.set_status", b, new { status = "waiting", waitingReason = "x" });
        await DoAsync(browser, "record.archive", c);

        await DoAsync(browser, "project.move_item", project, new { itemId = b, beforeId = a });

        var summary = (await browser.GetAsync("/api/v1/projects")).GetProperty("items")[0];
        Assert.Equal((1, 1), (summary.GetProperty("openCount").GetInt32(), summary.GetProperty("waitingCount").GetInt32()));
        var members = (await browser.GetAsync($"/api/v1/projects/{project}/items")).GetProperty("items");
        Assert.Equal([b, a, c], members.EnumerateArray().Select(i => i.GetProperty("id").GetGuid()));
    }

    [Theory]
    [InlineData("completed", "done")]
    [InlineData("cancelled", "cancelled")]
    public async Task Ending_a_project_asks_what_happens_to_its_open_tasks(string status, string ended)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var target = await ProjectAsync(browser, "Target");
        foreach (var choice in new[] { "detach", "move", "close" })
        {
            var project = await ProjectAsync(browser);
            var open = await TaskAsync(browser, "Open", new { projectId = project });
            var finished = await TaskAsync(browser, "Finished", new { projectId = project });
            await DoAsync(browser, "task.complete", finished);
            await RefusedAsync(browser, "project.set_status", project, "project.has_open_tasks", new { status });

            await DoAsync(browser, "project.set_status", project,
                new { status, openTasks = choice, moveTo = choice == "move" ? target : (Guid?)null });

            Assert.Equal(choice == "close" ? ended : "open", await StatusOfAsync(browser, open));
            Assert.Equal(
                choice switch { "detach" => null, "move" => target, _ => project },
                await ProjectOfAsync(browser, open));
            Assert.Equal(project, await ProjectOfAsync(browser, finished));
        }
    }

    [Fact]
    public async Task Completing_a_project_asks_again_about_unfinished_checklists()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var task = await TaskAsync(browser, "Open", new { projectId = project });
        await DoAsync(browser, "task.add_item", task, new { itemId = Guid.CreateVersion7(), text = "Left" });

        await RefusedAsync(browser, "project.set_status", project, "task.items_unfinished",
            new { status = "completed", openTasks = "close" });
        await DoAsync(browser, "project.set_status", project,
            new { status = "completed", openTasks = "close", confirmUnfinished = true });

        Assert.Equal("done", await StatusOfAsync(browser, task));
    }

    [Theory]
    [InlineData("archive")]
    [InlineData("trash")]
    public async Task A_project_with_open_tasks_is_put_away_only_with_a_choice(string how)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var task = await TaskAsync(browser, "Open", new { projectId = project });

        await RefusedAsync(browser, $"record.{how}", project, "project.has_open_tasks");
        await RefusedAsync(browser, "project.put_away", project, "project.has_open_tasks", new { how });
        if (how == "archive")
        {
            var bulk = await BodyAsync(await browser.CommandAsync(
                "record.bulk", new { action = "archive", items = new[] { new { id = project, revision = 1 } } }));
            Assert.Equal("refused", bulk.GetProperty("items")[0].GetProperty("outcome").GetString());
        }

        await DoAsync(browser, "project.put_away", project, new { how, openTasks = "close" });

        var key = how == "archive" ? "archivedAt" : "trashedAt";
        Assert.Equal(JsonValueKind.String, (await RecordAsync(browser, task)).GetProperty(key).ValueKind);
        Assert.Equal(JsonValueKind.String, (await RecordAsync(browser, project)).GetProperty(key).ValueKind);
    }

    [Fact]
    public async Task A_closed_project_takes_nothing_new()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var task = await TaskAsync(browser);
        await DoAsync(browser, "project.set_status", project, new { status = "completed" });

        await RefusedAsync(browser, "project.assign", task, "project.closed", new { projectId = project });
        await (await browser.CommandAsync(
                "task.create", new { title = "x", editorId = Editor, projectId = project }, Guid.CreateVersion7()))
            .AssertAsync(HttpStatusCode.Conflict, "project.closed");
        await DoAsync(browser, "project.set_status", project, new { status = "onHold" });
        await DoAsync(browser, "project.assign", task, new { projectId = project });
    }

    [Fact]
    public async Task A_capture_takes_its_project_and_due_date_and_is_kept_when_the_project_is_gone()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var closed = await ProjectAsync(browser, "Closed");
        await DoAsync(browser, "project.set_status", closed, new { status = "cancelled" });
        var id = Guid.CreateVersion7();
        object Payload(Guid chosen) => new
        {
            text = "Synthetic",
            source = "web",
            capturedAt = Browser.OccurredAt,
            projectId = chosen,
            due = "2027-01-09",
        };

        var sent = await BodyAsync(await browser.CommandAsync("capture.create", Payload(project), id));
        var again = await BodyAsync(await browser.CommandAsync("capture.create", Payload(project), id));
        var other = Guid.CreateVersion7();
        var refused = await BodyAsync(await browser.CommandAsync("capture.create", Payload(closed), other));
        var missing = Guid.CreateVersion7();
        var gone = await BodyAsync(
            await browser.CommandAsync("capture.create", Payload(Guid.CreateVersion7()), missing));

        Assert.Equal(JsonValueKind.Null, sent.GetProperty("warnings").ValueKind);
        Assert.Equal(sent.GetProperty("revision").GetInt64(), again.GetProperty("revision").GetInt64());
        Assert.Equal(project, await ProjectOfAsync(browser, id));
        Assert.Equal("2027-01-09", (await PlanningAsync(browser, id)).GetProperty("due").GetString());
        foreach (var (receipt, capture) in new[] { (refused, other), (gone, missing) })
        {
            Assert.Equal(
                ["capture.project_unavailable"],
                receipt.GetProperty("warnings").EnumerateArray().Select(w => w.GetString()));
            Assert.Null(await ProjectOfAsync(browser, capture));
            Assert.Equal("2027-01-09", (await PlanningAsync(browser, capture)).GetProperty("due").GetString());
        }
    }

    private static Dictionary<string, object?> Bulk(string action, object values, params object[] items) =>
        Merge(new { action, items }, values);

    private static List<string> Outcomes(JsonElement receipt) =>
        [.. receipt.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("outcome").GetString()!)];

    [Fact]
    public async Task A_bulk_change_reports_each_record_and_can_be_undone()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        var open = await TaskAsync(browser);
        var done = await InStateAsync(browser, "done");
        var stale = await TaskAsync(browser);
        await DoAsync(browser, "task.update", stale, new { priority = 4 });
        var capture = await CaptureAsync(browser);

        var changed = await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "status", new { status = "doing" },
            new { id = open, revision = 1 }, new { id = done, revision = 2 }, new { id = stale, revision = 1 },
            new { id = capture, revision = 1 }, new { id = Guid.CreateVersion7(), revision = 1 })));
        Assert.Equal("changed refused conflict refused missing", string.Join(' ', Outcomes(changed)));

        // Finishing, then undoing, is a correction that the single commands would not allow.
        await DoAsync(browser, "task.bulk", open,
            Bulk("status", new { status = "done" }, new { id = open, revision = 2 }));
        Assert.Equal("done", await StatusOfAsync(browser, open));
        var undone = await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "status", new { undo = true }, new { id = open, revision = 3, status = "doing" })));
        Assert.Equal(["changed"], Outcomes(undone));
        Assert.Equal("doing", await StatusOfAsync(browser, open));
        Assert.True((await ChangesAsync(host, open))[^1].Correction);

        var moved = await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "project", new { projectId = project },
            new { id = open, revision = 4 }, new { id = capture, revision = 1 })));
        Assert.Equal(["changed", "changed"], Outcomes(moved));
        Assert.Equal(
            JsonValueKind.Null, moved.GetProperty("items")[0].GetProperty("previousContainerId").ValueKind);
        await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "project", new { undo = true },
            new { id = open, revision = 5 }, new { id = capture, revision = 2 })));
        Assert.Null(await ProjectOfAsync(browser, open));

        await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "priority", new { priority = 1 }, new { id = open, revision = 6 })));
        await BodyAsync(await browser.CommandAsync("task.bulk", Bulk(
            "planned", new { planned = "2027-01-11" }, new { id = open, revision = 7 })));
        var task = (await PlanningAsync(browser, open)).GetProperty("task");
        Assert.Equal((1, "2027-01-11"),
            (task.GetProperty("priority").GetInt32(), task.GetProperty("planned").GetString()));
    }

    [Fact]
    public async Task Completing_in_bulk_asks_about_unfinished_checklists_before_changing_anything()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var plain = await TaskAsync(browser);
        var listed = await TaskAsync(browser);
        await DoAsync(browser, "task.add_item", listed, new { itemId = Guid.CreateVersion7(), text = "Left" });
        object[] items = [new { id = plain, revision = 1 }, new { id = listed, revision = 2 }];

        await (await browser.CommandAsync("task.bulk", Bulk("status", new { status = "done" }, items)))
            .AssertAsync(HttpStatusCode.Conflict, "task.items_unfinished");
        Assert.Equal("open", await StatusOfAsync(browser, plain));
        var done = await BodyAsync(await browser.CommandAsync(
            "task.bulk", Bulk("status", new { status = "done", confirmUnfinished = true }, items)));

        Assert.Equal(["changed", "changed"], Outcomes(done));
    }

    private static async Task<List<JsonElement>> SearchAsync(Browser browser, object request)
    {
        var response = await browser.PostAsync("/api/v1/search", request, await browser.EpochAsync());
        return [.. (await BodyAsync(response)).GetProperty("items").EnumerateArray()];
    }

    private static List<Guid> Ids(IEnumerable<JsonElement> items) => [.. items.Select(i => i.GetProperty("id").GetGuid())];

    private static object Only(string field, params string[] values) => new { field, values };

    private static object All(params object[] conditions) => new { all = conditions };

    /// <summary>The list the Library shows for tasks.</summary>
    private static object OpenTasks => All(
        Only("kind", "task"), Only("status", "open", "doing", "waiting"), Only("onHold", "no"));

    [Fact]
    public async Task Open_tasks_come_by_priority_then_estimate_then_planned_day_with_blanks_last()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var none = await TaskAsync(browser, "none");
        var late = await TaskAsync(browser, "late", new { priority = 1, estimateMinutes = 30, planned = "2027-02-02" });
        var soon = await TaskAsync(browser, "soon", new { priority = 1, estimateMinutes = 30, planned = "2027-02-01" });
        var unplanned = await TaskAsync(browser, "unplanned", new { priority = 1, estimateMinutes = 30 });
        var unsized = await TaskAsync(browser, "unsized", new { priority = 1 });
        var small = await TaskAsync(browser, "small", new { priority = 1, estimateMinutes = 5 });
        var low = await TaskAsync(browser, "low", new { priority = 4 });
        await InStateAsync(browser, "done");

        var all = await SearchAsync(browser, new { filter = OpenTasks, sort = "priority" });

        Assert.Equal([small, soon, late, unplanned, unsized, low, none], Ids(all));

        // The same order, a page at a time.
        List<Guid> paged = [];
        string? cursor = null;
        do
        {
            var response = await browser.PostAsync(
                "/api/v1/search", new { filter = OpenTasks, sort = "priority", limit = 2, cursor },
                await browser.EpochAsync());
            var page = await BodyAsync(response);
            paged.AddRange(Ids(page.GetProperty("items").EnumerateArray()));
            cursor = page.GetProperty("nextCursor").GetString();
        }
        while (cursor is not null);

        Assert.Equal(Ids(all), paged);
    }

    [Fact]
    public async Task Search_filters_groups_and_shows_what_planning_knows()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser, "Lantern project");
        var held = await ProjectAsync(browser, "Held");
        var inside = await TaskAsync(browser, "inside",
            new { projectId = project, priority = 2, due = "2027-05-05" });
        var waiting = await TaskAsync(browser, "waiting");
        var parked = await TaskAsync(browser, "parked", new { projectId = held });
        var item = Guid.CreateVersion7();
        await DoAsync(browser, "task.add_item", inside, new { itemId = item, text = "Buy a gasket" });
        await DoAsync(browser, "task.change_item", inside, new { itemId = item, done = true });
        await DoAsync(browser, "task.set_status", waiting,
            new { status = "waiting", waitingReason = "Quotation from the glazier" });
        await DoAsync(browser, "project.set_status", held, new { status = "onHold" });

        var found = Assert.Single(await SearchAsync(browser, new { query = "gasket" }));
        Assert.Equal(inside, found.GetProperty("id").GetGuid());
        var plan = found.GetProperty("plan");
        Assert.Equal(("open", 2, "2027-05-05", "Lantern project", 1, 1), (
            plan.GetProperty("status").GetString(), plan.GetProperty("priority").GetInt32(),
            plan.GetProperty("due").GetString(), plan.GetProperty("projectTitle").GetString(),
            plan.GetProperty("checklistDone").GetInt32(), plan.GetProperty("checklistTotal").GetInt32()));
        Assert.Equal(await RevisionAsync(browser, inside), found.GetProperty("revision").GetInt64());
        Assert.Equal([waiting], Ids(await SearchAsync(browser, new { query = "glazier" })));

        async Task<List<Guid>> WithAsync(object filter) => Ids(await SearchAsync(browser, new { filter }));
        Assert.Equal([inside], await WithAsync(All(Only("kind", "task"), Only("project", project.ToString()))));
        Assert.Equal([waiting], await WithAsync(All(Only("kind", "task"), Only("project", "none"))));
        Assert.Equal([inside], await WithAsync(Only("priority", "p2")));
        Assert.Equal([inside], await WithAsync(All(Only("kind", "task"), Only("due", "2027-05-01", "2027-05-05"))));
        Assert.Empty(await WithAsync(All(Only("kind", "task"), Only("due", "2027-05-06", ""))));
        Assert.Equal([parked], await WithAsync(Only("onHold", "yes")));
        Assert.DoesNotContain(parked, await WithAsync(OpenTasks));
        Assert.Equal([held], await WithAsync(Only("projectStatus", "onHold")));

        async Task<List<(Guid, string?)>> GroupedAsync(string group) =>
        [
            .. (await SearchAsync(browser, new { filter = Only("kind", "task"), group, sort = "priority" }))
                .Select(i => (i.GetProperty("id").GetGuid(), i.GetProperty("group").GetString())),
        ];
        Assert.Equal([(inside, "open"), (parked, "open"), (waiting, "waiting")], await GroupedAsync("status"));
        Assert.Equal([(inside, "p2"), (waiting, "none"), (parked, "none")], await GroupedAsync("priority"));
        Assert.Equal(
            [(parked, "Held"), (inside, "Lantern project"), (waiting, string.Empty)], await GroupedAsync("project"));

        await DoAsync(browser, "record.tag", parked, new { add = Errand });
        Assert.Equal(
            [(parked, "errand"), (inside, string.Empty), (waiting, string.Empty)], await GroupedAsync("tag"));

        // The project's status changes what its tasks are filtered by, without touching them.
        await DoAsync(browser, "project.set_status", held, new { status = "active" });
        Assert.Contains(parked, await WithAsync(OpenTasks));
    }

    [Fact]
    public async Task A_saved_view_keeps_its_project_filter_and_says_when_the_project_is_unknown()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var project = await ProjectAsync(browser);
        object Definition(Guid id) => new
        {
            name = "Synthetic view",
            definition = new
            {
                filter = Only("project", id.ToString()),
                sort = "priority",
                group = "status",
                columns = new[] { "status", "priority", "estimate", "due", "planned", "project" },
            },
        };

        await BodyAsync(await browser.CommandAsync("view.create", Definition(project), Guid.CreateVersion7()));
        await (await browser.CommandAsync("view.create", Definition(Guid.CreateVersion7()), Guid.CreateVersion7()))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        var view = (await browser.GetAsync("/api/v1/views")).GetProperty("items")[0];
        Assert.Equal(JsonValueKind.Null, view.GetProperty("problem").ValueKind);
    }
}
