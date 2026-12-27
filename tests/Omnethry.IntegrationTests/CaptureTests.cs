using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Omnethry.Modules.Operations;
using Omnethry.Modules.Planning;
using Omnethry.Modules.Records;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class CaptureTests(PostgresFixture postgres)
{
    private const string Canary = "Synthetic canary capture";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres);

    private static object Payload(
        string text = Canary, string source = "web", DateTimeOffset? capturedAt = null, string? sourceTitle = null) =>
        new { text, source, capturedAt = capturedAt ?? Browser.OccurredAt, sourceTitle };

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static async Task<Guid> CaptureAsync(Browser browser, string text = Canary)
    {
        var id = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync("capture.create", Payload(text), id));
        return id;
    }

    private static Task<JsonElement> RecordAsync(Browser browser, Guid id) => browser.GetAsync($"/api/v1/records/{id}");

    private static async Task<List<Guid>> IdsAsync(Browser browser, string path) =>
        [.. (await browser.GetAsync(path)).GetProperty("items").EnumerateArray()
            .Select(i => i.GetProperty("id").GetGuid())];

    private static async Task<T> ReadAsync<TContext, T>(TestHost host, Func<TContext, Task<T>> query)
        where TContext : DbContext
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await query(scope.ServiceProvider.GetRequiredService<TContext>());
    }

    private static Task<int> CountAsync(TestHost host) =>
        ReadAsync<RecordsDbContext, int>(host, db => db.Records.CountAsync(Cancel));

    private static Task<int> EventCountAsync(TestHost host) =>
        ReadAsync<OperationsDbContext, int>(host, db => db.Events.CountAsync(Cancel));

    private static Task<int> TaskCountAsync(TestHost host) =>
        ReadAsync<PlanningDbContext, int>(host, db => db.Tasks.CountAsync(Cancel));

    private static async Task<long> RevisionAsync(HttpResponseMessage response) =>
        (await BodyAsync(response)).GetProperty("revision").GetInt64();

    [Fact]
    public async Task A_capture_keeps_its_text_and_source_and_enters_the_inbox()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        const string text = "\n  Synthetic canary first line  \r\nsecond line\n";

        await BodyAsync(await browser.CommandAsync("capture.create", Payload(text), id));

        var record = await RecordAsync(browser, id);
        Assert.Equal("capture", record.GetProperty("kind").GetString());
        Assert.Equal("Synthetic canary first line", record.GetProperty("title").GetString());
        Assert.Equal(text, record.GetProperty("capture").GetProperty("text").GetString());
        Assert.Equal("web", record.GetProperty("capture").GetProperty("source").GetString());
        Assert.Equal("open", record.GetProperty("inbox").GetProperty("state").GetString());
        Assert.Equal([id], await IdsAsync(browser, "/api/v1/inbox"));
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains("canary", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_supplied_title_is_used_and_a_long_first_line_is_cut_between_characters()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var shared = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync(
            "capture.create", Payload("https://example.test/a", "androidShare", sourceTitle: "Shared page"), shared));
        var longLine = await CaptureAsync(browser, new string('a', 199) + "😀 and more");

        Assert.Equal("Shared page", (await RecordAsync(browser, shared)).GetProperty("title").GetString());
        Assert.Equal("androidShare",
            (await RecordAsync(browser, shared)).GetProperty("capture").GetProperty("source").GetString());
        Assert.Equal(new string('a', 199), (await RecordAsync(browser, longLine)).GetProperty("title").GetString());
    }

    [Fact]
    public async Task The_same_capture_sent_again_is_stored_once_even_under_another_command()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var command = Guid.NewGuid();

        var first = await BodyAsync(await browser.CommandAsync("capture.create", Payload(), id, commandId: command));
        var replay = await BodyAsync(await browser.CommandAsync("capture.create", Payload(), id, commandId: command));
        var events = await EventCountAsync(host);
        var again = await BodyAsync(await browser.CommandAsync("capture.create", Payload(), id));

        Assert.Equal(first.ToString(), replay.ToString());
        Assert.Equal(1, again.GetProperty("revision").GetInt64());
        Assert.Equal(0, again.GetProperty("eventIds").GetArrayLength());
        Assert.Equal((1, events), (await CountAsync(host), await EventCountAsync(host)));

        // A different text under the same ID is never merged or replaced.
        await (await browser.CommandAsync("capture.create", Payload("something else"), id))
            .AssertAsync(HttpStatusCode.Conflict, "record.id_in_use");
    }

    [Fact]
    public async Task A_phone_that_lost_its_receipt_and_paired_again_does_not_capture_twice()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        var id = Guid.CreateVersion7();
        var command = Guid.NewGuid();
        using (var before = await lan.PairAsync(owner))
        {
            await BodyAsync(await before.CommandAsync("capture.create", Payload(source: "android"), id, commandId: command));
        }

        using var after = await lan.PairAsync(owner);
        Assert.Equal(HttpStatusCode.NotFound, (await after.GetAsync($"/api/v1/commands/{command}")).StatusCode);
        var receipt = await BodyAsync(
            await after.CommandAsync("capture.create", Payload(source: "android"), id, commandId: command));

        Assert.Equal(0, receipt.GetProperty("eventIds").GetArrayLength());
        Assert.Equal(1, await CountAsync(lan.Host));
    }

    [Theory]
    [InlineData("")]
    [InlineData("  \n ")]
    [InlineData("nul\0byte")]
    public async Task Empty_or_unstorable_text_is_refused(string text)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();

        var response = await browser.CommandAsync("capture.create", Payload(text), Guid.CreateVersion7());

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal(0, await CountAsync(host));
    }

    [Fact]
    public async Task The_longest_text_fits_in_a_command_and_one_more_character_is_refused()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();

        // Each character is escaped in the request, which makes it far larger than the text.
        var longest = new string('\u0001', 1) + new string('é', 49_999);

        await BodyAsync(await browser.CommandAsync("capture.create", Payload(longest), Guid.CreateVersion7()));
        await (await browser.CommandAsync("capture.create", Payload(longest + "x"), Guid.CreateVersion7()))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task A_capture_older_than_the_retry_window_is_sent_again_under_a_new_command()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var captured = Browser.OccurredAt - TimeSpan.FromDays(100);

        await (await browser.CommandAsync("capture.create", Payload(capturedAt: captured), id, occurredAt: captured))
            .AssertAsync(HttpStatusCode.Conflict, "command.expired");
        await BodyAsync(await browser.CommandAsync("capture.create", Payload(capturedAt: captured), id));

        Assert.Equal(captured.ToUnixTimeSeconds(), (await RecordAsync(browser, id)).GetProperty("capture")
            .GetProperty("capturedAt").GetDateTimeOffset().ToUnixTimeSeconds());
    }

    [Fact]
    public async Task The_inbox_lists_newest_first_a_page_at_a_time()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var ids = new List<Guid>();
        for (var i = 0; i < 5; i++)
        {
            ids.Add(await CaptureAsync(browser, $"item {i}"));
            host.Clock.Advance(Duration.FromSeconds(1));
        }

        var seen = new List<Guid>();
        string? cursor = null;
        do
        {
            var page = await browser.GetAsync($"/api/v1/inbox?limit=2{(cursor is null ? "" : $"&cursor={cursor}")}");
            seen.AddRange(page.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()));
            cursor = page.TryGetProperty("nextCursor", out var next) ? next.GetString() : null;
        }
        while (cursor is not null);

        ids.Reverse();
        Assert.Equal(ids, seen);
        Assert.Equal(ids, await IdsAsync(browser, "/api/v1/records"));
        await (await browser.Client.GetAsync("/api/v1/inbox?cursor=nonsense", Cancel))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task Filing_closes_the_entry_and_can_be_undone()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser);

        var filed = await RevisionAsync(await browser.CommandAsync("inbox.file", subjectId: id, expectedRevision: 1));
        Assert.Empty(await IdsAsync(browser, "/api/v1/inbox"));
        Assert.Equal([id], await IdsAsync(browser, "/api/v1/records"));

        // Asking again for what is already so changes nothing, even from an old revision.
        Assert.Equal(filed,
            await RevisionAsync(await browser.CommandAsync("inbox.file", subjectId: id, expectedRevision: 1)));
        await (await browser.CommandAsync("inbox.reopen", subjectId: id, expectedRevision: 1))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");

        await BodyAsync(await browser.CommandAsync("inbox.reopen", subjectId: id, expectedRevision: filed));
        Assert.Equal([id], await IdsAsync(browser, "/api/v1/inbox"));
    }

    [Fact]
    public async Task Archived_and_trashed_records_leave_the_inbox_and_come_back_where_they_were()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var older = await CaptureAsync(browser, "older");
        host.Clock.Advance(Duration.FromSeconds(1));
        var newer = await CaptureAsync(browser, "newer");

        await BodyAsync(await browser.CommandAsync("record.archive", subjectId: older, expectedRevision: 1));
        await BodyAsync(await browser.CommandAsync("record.trash", subjectId: newer, expectedRevision: 1));
        Assert.Empty(await IdsAsync(browser, "/api/v1/inbox"));
        Assert.Empty(await IdsAsync(browser, "/api/v1/records"));
        Assert.Equal([older], await IdsAsync(browser, "/api/v1/records/archived"));
        Assert.Equal([newer], await IdsAsync(browser, "/api/v1/records/trashed"));

        await BodyAsync(await browser.CommandAsync("record.unarchive", subjectId: older, expectedRevision: 2));
        await BodyAsync(await browser.CommandAsync("record.restore", subjectId: newer, expectedRevision: 2));
        Assert.Equal([newer, older], await IdsAsync(browser, "/api/v1/inbox"));
    }

    [Fact]
    public async Task A_deferred_capture_returns_at_the_start_of_that_day_where_the_owner_is()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        await BodyAsync(await browser.CommandAsync("preferences.update", new
        {
            language = "en",
            region = "en-CA",
            timeZone = "America/Toronto",
            weekStart = "monday",
            currency = "CAD",
            theme = "system",
        }, expectedRevision: 1));
        var zone = DateTimeZoneProviders.Tzdb["America/Toronto"];
        var until = host.Clock.GetCurrentInstant().InZone(zone).Date.PlusDays(2);
        var first = await CaptureAsync(browser, "deferred");
        host.Clock.Advance(Duration.FromSeconds(1));
        var second = await CaptureAsync(browser, "stays");

        await BodyAsync(await browser.CommandAsync(
            "inbox.defer", new { until = until.ToDateOnly() }, first, 1));
        Assert.Equal([second], await IdsAsync(browser, "/api/v1/inbox"));
        Assert.Equal([first], await IdsAsync(browser, "/api/v1/inbox/deferred"));
        Assert.Equal("deferred", (await RecordAsync(browser, first)).GetProperty("inbox").GetProperty("state").GetString());

        // A second before the day begins there, and then as it does.
        var start = zone.AtStartOfDay(until).ToInstant();
        host.Clock.Advance(start - host.Clock.GetCurrentInstant() - Duration.FromSeconds(1));
        browser = await host.SignInAsync();
        Assert.Equal([second], await IdsAsync(browser, "/api/v1/inbox"));
        host.Clock.Advance(Duration.FromSeconds(1));
        Assert.Equal([first, second], await IdsAsync(browser, "/api/v1/inbox"));
        Assert.Empty(await IdsAsync(browser, "/api/v1/inbox/deferred"));

        // Clearing the date puts it back where its arrival had it.
        await BodyAsync(await browser.CommandAsync("inbox.defer", new { until = (string?)null }, first, 2));
        Assert.Equal([second, first], await IdsAsync(browser, "/api/v1/inbox"));
    }

    [Theory]
    [InlineData("task", 1)]
    [InlineData("note", 0)]
    public async Task Converting_keeps_the_record_and_its_source_and_can_be_undone(string kind, int tasks)
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser);
        await (await browser.CommandAsync("record.rename", new { title = "Renamed" }, id, 1))
            .AssertAsync(HttpStatusCode.Conflict, "record.read_only");

        var converted = await RevisionAsync(await browser.CommandAsync("record.convert", new { to = kind }, id, 1));
        var renamed = await RevisionAsync(
            await browser.CommandAsync("record.rename", new { title = "Renamed" }, id, converted));

        var record = await RecordAsync(browser, id);
        Assert.Equal((kind, "Renamed"),
            (record.GetProperty("kind").GetString(), record.GetProperty("title").GetString()));
        Assert.Equal(Canary, record.GetProperty("capture").GetProperty("text").GetString());
        Assert.Equal("filed", record.GetProperty("inbox").GetProperty("state").GetString());
        Assert.Equal(tasks, await TaskCountAsync(host));

        var undone = await RevisionAsync(
            await browser.CommandAsync("record.convert", new { to = "capture" }, id, renamed));
        record = await RecordAsync(browser, id);
        Assert.Equal(("capture", Canary),
            (record.GetProperty("kind").GetString(), record.GetProperty("title").GetString()));
        Assert.Equal("open", record.GetProperty("inbox").GetProperty("state").GetString());

        // The task's details stay, unseen.
        Assert.Equal(tasks, await TaskCountAsync(host));

        // And again, so that nothing of the first time is in the way.
        await BodyAsync(await browser.CommandAsync("record.convert", new { to = kind }, id, undone));
        Assert.Equal(tasks, await TaskCountAsync(host));
    }

    [Fact]
    public async Task A_filed_capture_stays_filed_when_its_conversion_is_undone()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser);
        await BodyAsync(await browser.CommandAsync("inbox.file", subjectId: id, expectedRevision: 1));
        await BodyAsync(await browser.CommandAsync("record.convert", new { to = "task" }, id, 2));
        await (await browser.CommandAsync("record.convert", new { to = "note" }, id, 3))
            .AssertAsync(HttpStatusCode.Conflict, "record.not_convertible");

        await BodyAsync(await browser.CommandAsync("record.convert", new { to = "capture" }, id, 3));

        Assert.Empty(await IdsAsync(browser, "/api/v1/inbox"));
    }

    private static object Bulk(string action, params (Guid Id, long Revision)[] items) =>
        new { action, items = items.Select(i => new { id = i.Id, revision = i.Revision }) };

    private static Dictionary<Guid, string> Outcomes(JsonElement receipt) =>
        receipt.GetProperty("items").EnumerateArray().ToDictionary(
            i => i.GetProperty("id").GetGuid(), i => i.GetProperty("outcome").GetString()!);

    [Fact]
    public async Task A_bulk_change_skips_what_changed_elsewhere_and_answers_the_same_when_repeated()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var clean = await CaptureAsync(browser, "clean");
        var stale = await CaptureAsync(browser, "stale");
        var done = await CaptureAsync(browser, "done");
        var missing = Guid.CreateVersion7();
        await BodyAsync(await browser.CommandAsync("inbox.file", subjectId: stale, expectedRevision: 1));
        await BodyAsync(await browser.CommandAsync("record.archive", subjectId: done, expectedRevision: 1));
        var command = Guid.NewGuid();
        var payload = Bulk("archive", (clean, 1), (stale, 1), (done, 1), (missing, 1));

        var receipt = await BodyAsync(await browser.CommandAsync("record.bulk", payload, commandId: command));
        var events = await EventCountAsync(host);
        var replay = await BodyAsync(await browser.CommandAsync("record.bulk", payload, commandId: command));
        var looked = await browser.Client.SendAsync(
            new HttpRequestMessage(HttpMethod.Get, $"/api/v1/commands/{command}")
            {
                Headers = { { "If-Omnethry-Epoch", (await browser.EpochAsync()).ToString() } },
            }, Cancel);

        Assert.Equal(
            new Dictionary<Guid, string>
            {
                [clean] = "changed",
                [stale] = "conflict",
                [done] = "unchanged",
                [missing] = "missing",
            },
            Outcomes(receipt));
        Assert.Equal(receipt.ToString(), replay.ToString());
        Assert.Equal(receipt.ToString(), (await BodyAsync(looked)).ToString());
        Assert.Equal(events, await EventCountAsync(host));
        Assert.Equal([stale], await IdsAsync(browser, "/api/v1/records"));
        Assert.DoesNotContain("canary", receipt.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_bulk_defer_is_undone_with_the_dates_it_replaced()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var plain = await CaptureAsync(browser, "plain");
        host.Clock.Advance(Duration.FromSeconds(1));
        var dated = await CaptureAsync(browser, "dated");
        var earlier = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(3);
        var later = earlier.AddDays(4);
        await BodyAsync(await browser.CommandAsync("inbox.defer", new { until = earlier }, dated, 1));

        var receipt = await BodyAsync(await browser.CommandAsync("record.bulk", new
        {
            action = "defer",
            items = new[] { new { id = plain, revision = 1, until = later }, new { id = dated, revision = 2, until = later } },
        }));
        Assert.Empty(await IdsAsync(browser, "/api/v1/inbox"));

        // What the client sends to undo: the receipt's revisions and previous dates.
        var undo = receipt.GetProperty("items").EnumerateArray().Select(i => new
        {
            id = i.GetProperty("id").GetGuid(),
            revision = i.GetProperty("revision").GetInt64(),
            until = i.TryGetProperty("previousUntil", out var until) ? until.GetString() : null,
        }).ToList();
        await BodyAsync(await browser.CommandAsync("record.bulk", new { action = "defer", items = undo }));

        Assert.Equal([plain], await IdsAsync(browser, "/api/v1/inbox"));
        Assert.Equal([dated], await IdsAsync(browser, "/api/v1/inbox/deferred"));
        Assert.Equal(earlier.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
            (await RecordAsync(browser, dated)).GetProperty("inbox").GetProperty("until").GetString());
    }

    [Fact]
    public async Task A_bulk_command_takes_at_most_a_hundred_different_records()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        var many = Enumerable.Range(0, 101).Select(_ => (Guid.CreateVersion7(), 1L)).ToArray();

        foreach (var payload in new[] { Bulk("archive", many), Bulk("archive"), Bulk("archive", (id, 1), (id, 1)) })
        {
            await (await browser.CommandAsync("record.bulk", payload))
                .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        }

        var hundred = await BodyAsync(await browser.CommandAsync("record.bulk", Bulk("archive", many[..100])));
        Assert.Equal(100, hundred.GetProperty("items").GetArrayLength());
    }

    [Fact]
    public async Task A_record_is_read_again_only_when_it_changed()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser);
        var first = await browser.Client.GetAsync($"/api/v1/records/{id}", Cancel);
        var tag = first.Headers.ETag!;

        async Task<HttpStatusCode> AgainAsync()
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/records/{id}");
            request.Headers.IfNoneMatch.Add(tag);
            return (await browser.Client.SendAsync(request, Cancel)).StatusCode;
        }

        Assert.Equal(HttpStatusCode.NotModified, await AgainAsync());
        await BodyAsync(await browser.CommandAsync("inbox.file", subjectId: id, expectedRevision: 1));
        Assert.Equal(HttpStatusCode.OK, await AgainAsync());
        await (await browser.Client.GetAsync($"/api/v1/records/{Guid.CreateVersion7()}", Cancel))
            .AssertAsync(HttpStatusCode.NotFound, "resource.not_found");
    }

    [Fact]
    public async Task A_locked_or_signed_out_browser_reads_no_records()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = await CaptureAsync(browser);
        var session = (await browser.SessionAsync()).GetProperty("sessionId").GetGuid();
        await BodyAsync(await browser.CommandAsync("session.lock", subjectId: session));

        foreach (var path in new[] { $"/api/v1/records/{id}", "/api/v1/records", "/api/v1/inbox" })
        {
            Assert.Equal(HttpStatusCode.Locked, (await browser.Client.GetAsync(path, Cancel)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized,
                (await host.NewBrowser().Client.GetAsync(path, Cancel)).StatusCode);
        }
    }

    private static async Task<JsonElement> DeviceAsync(Browser owner) =>
        (await owner.GetAsync("/api/v1/devices")).EnumerateArray().Single();

    [Fact]
    public async Task A_phone_reports_what_it_has_not_sent()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);
        Assert.Equal(JsonValueKind.Null, (await DeviceAsync(owner)).GetProperty("pendingCaptures").ValueKind);

        var response = await phone.SendAsync(HttpMethod.Post, "/api/v1/device/status", new { pendingCaptures = 3 });

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(3, (await DeviceAsync(owner)).GetProperty("pendingCaptures").GetInt32());
        Assert.Equal(HttpStatusCode.UnprocessableEntity,
            (await phone.SendAsync(HttpMethod.Post, "/api/v1/device/status", new { pendingCaptures = -1 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await owner.PostAsync("/api/v1/device/status", new { pendingCaptures = 1 }, await owner.EpochAsync()))
            .StatusCode);
    }

    [Fact]
    public async Task Only_a_deliberate_unpairing_tells_a_phone_it_was_revoked()
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var revoked = await lan.PairAsync(owner);
        using var itself = await lan.PairAsync(owner);
        using var lapsed = await lan.PairAsync(owner);

        await BodyAsync(await owner.CommandAsync("device.revoke", subjectId: revoked.DeviceId));
        await BodyAsync(await itself.CommandAsync("device.revoke", subjectId: itself.DeviceId));
        lan.Host.Clock.Advance(Duration.FromDays(90));

        await (await revoked.RenewAsync()).AssertAsync(HttpStatusCode.Unauthorized, "device.revoked");
        await (await itself.RenewAsync()).AssertAsync(HttpStatusCode.Unauthorized, "device.unpaired");
        await (await lapsed.RenewAsync()).AssertAsync(HttpStatusCode.Unauthorized, "device.unpaired");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Signing_out_everywhere_revokes_phones_and_a_reset_code_does_not(bool signOut)
    {
        await using var lan = await LanHost.StartAsync(postgres);
        var owner = await lan.ClaimAsync();
        await lan.ListenAsync(owner);
        using var phone = await lan.PairAsync(owner);

        if (signOut)
        {
            await BodyAsync(await owner.CommandAsync("session.revoke_all", new { unpairDevices = true }));
        }
        else
        {
            await lan.Host.ResetCodeAsync();
        }

        await (await phone.RenewAsync())
            .AssertAsync(HttpStatusCode.Unauthorized, signOut ? "device.revoked" : "device.unpaired");
    }
}
