using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NodaTime;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class TodayTests(PostgresFixture postgres)
{
    private const string Toronto = "America/Toronto";

    private static readonly Guid Editor = Guid.Parse("11111111-1111-4111-8111-111111111111");

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>A claimed host whose clock shows a chosen time, and its owner in a zone.</summary>
    private sealed class World(TestHost host) : IAsyncDisposable
    {
        public TestHost Host => host;

        public Browser Browser { get; private set; } = null!;

        public static async Task<World> StartAsync(PostgresFixture postgres, string now, string zone = Toronto)
        {
            var host = await TestHost.StartAsync(postgres);
            host.Clock.Set(At(now));
            var world = new World(host) { Browser = await host.ClaimAsync() };
            await world.ZoneAsync(zone);
            return world;
        }

        /// <summary>Moving the clock idles the session out, so the owner signs in again.</summary>
        public async Task MoveToAsync(string now)
        {
            host.Clock.Set(At(now));
            Browser = await host.SignInAsync();
        }

        public async Task<HttpResponseMessage> CommandAsync(
            string type, object? payload = null, Guid? subject = null, long? expected = null) =>
            await Browser.CommandAsync(
                type, payload, subject, expected, occurredAt: host.Clock.GetCurrentInstant().ToDateTimeOffset());

        public async Task<JsonElement> RunAsync(
            string type, object? payload = null, Guid? subject = null, long? expected = null)
        {
            var response = await CommandAsync(type, payload, subject, expected);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
            Assert.True(response.StatusCode == HttpStatusCode.OK, body.ToString());
            return body;
        }

        /// <summary>A command against the record's current revision.</summary>
        public async Task<JsonElement> DoAsync(string type, Guid id, object? payload = null) =>
            await RunAsync(type, payload, id, await RevisionAsync(id));

        public async Task<HttpResponseMessage> TryAsync(string type, Guid id, object? payload = null) =>
            await CommandAsync(type, payload, id, await RevisionAsync(id));

        public async Task<long> RevisionAsync(Guid id) =>
            (await Browser.GetAsync($"/api/v1/records/{id}")).GetProperty("revision").GetInt64();

        public async Task ZoneAsync(string zone)
        {
            var preferences = await Browser.GetAsync("/api/v1/preferences");
            await RunAsync("preferences.update", new
            {
                language = "en",
                region = "en-CA",
                timeZone = zone,
                weekStart = "monday",
                currency = "CAD",
                theme = "system",
            }, expected: preferences.GetProperty("revision").GetInt64());
        }

        public async Task<Guid> TaskAsync(
            string title = "Synthetic task", string? due = null, string? dueTime = null, string? dueZone = null,
            string? planned = null, int? estimate = null, int? priority = null, Guid? project = null)
        {
            var id = Guid.CreateVersion7();
            await RunAsync("task.create", new
            {
                title,
                editorId = Editor,
                due,
                dueTime,
                dueZone,
                planned,
                estimateMinutes = estimate,
                priority,
                projectId = project,
            }, id);
            return id;
        }

        public Task<JsonElement> PlanningAsync(Guid id) => Browser.GetAsync($"/api/v1/records/{id}/planning");

        public Task<JsonElement> TodayAsync(string? date = null) =>
            Browser.GetAsync(date is null ? "/api/v1/today" : $"/api/v1/today?date={date}");

        public async Task<Guid> RemindAsync(
            Guid record, object? at = null, object? before = null)
        {
            var id = Guid.CreateVersion7();
            await DoAsync("reminder.add", record, new { reminderId = id, at, before });
            return id;
        }

        public async Task<List<JsonElement>> DueAsync() =>
            [.. (await Browser.GetAsync("/api/v1/reminders")).GetProperty("items").EnumerateArray()];

        public async Task<List<(Guid Id, string At)>> UpcomingAsync() =>
        [
            .. (await Browser.GetAsync("/api/v1/reminders/upcoming")).GetProperty("items").EnumerateArray()
                .Select(i => (i.GetProperty("reminderId").GetGuid(), Utc(i.GetProperty("at")))),
        ];

        /// <summary>The state and time of a record's only reminder.</summary>
        public async Task<(string State, string? At)> ReminderAsync(Guid record)
        {
            var reminder = Assert.Single((await PlanningAsync(record)).GetProperty("reminders").EnumerateArray());
            var at = reminder.GetProperty("firesAt");
            return (reminder.GetProperty("state").GetString()!,
                at.ValueKind == JsonValueKind.String ? Utc(at) : null);
        }

        public ValueTask DisposeAsync() => host.DisposeAsync();
    }

    private static Instant At(string utc) =>
        Instant.FromDateTimeOffset(DateTimeOffset.Parse(utc, CultureInfo.InvariantCulture));

    private static string Utc(JsonElement at) =>
        at.GetDateTimeOffset().UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static List<Guid> Ids(JsonElement items) =>
        [.. items.EnumerateArray().Select(i => i.GetProperty("id").GetGuid())];

    private static List<Guid> Section(JsonElement today, string name) => Ids(today.GetProperty(name).GetProperty("items"));

    /// <summary>The examples every client is checked against too.</summary>
    private static JsonElement Examples()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(directory.FullName, "packages", "contracts", "fixtures", "times.json")))
        {
            directory = directory.Parent ?? throw new FileNotFoundException("times.json");
        }

        return JsonDocument.Parse(File.ReadAllText(
            Path.Combine(directory.FullName, "packages", "contracts", "fixtures", "times.json"))).RootElement;
    }

    [Fact]
    public async Task Times_of_day_mean_what_the_shared_examples_say()
    {
        await using var world = await World.StartAsync(postgres, "2027-12-01T12:00:00Z");
        var examples = Examples();

        foreach (var example in examples.GetProperty("resolved").EnumerateArray())
        {
            var later = example.TryGetProperty("later", out var chosen) && chosen.GetBoolean();
            var id = Guid.CreateVersion7();
            await world.RunAsync("task.create", new
            {
                title = "Synthetic deadline",
                editorId = Editor,
                due = example.GetProperty("date").GetString(),
                dueTime = example.GetProperty("time").GetString(),
                dueZone = example.GetProperty("zone").GetString(),
                dueLater = later,
            }, id);
            var time = (await world.PlanningAsync(id)).GetProperty("dueTime");
            var name = example.GetProperty("name").GetString();
            Assert.True(
                Utc(time.GetProperty("at")) == example.GetProperty("at").GetString(), $"{name}: {time}");
            Assert.True(
                time.GetProperty("repeats").GetBoolean() == example.GetProperty("repeats").GetBoolean(), name);
            Assert.True(time.GetProperty("later").GetBoolean() == later, name);
        }

        foreach (var example in examples.GetProperty("skipped").EnumerateArray())
        {
            var response = await world.CommandAsync("task.create", new
            {
                title = "Synthetic deadline",
                editorId = Editor,
                due = example.GetProperty("date").GetString(),
                dueTime = example.GetProperty("time").GetString(),
                dueZone = example.GetProperty("zone").GetString(),
            }, Guid.CreateVersion7());
            var body = await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal("time.skipped", body.GetProperty("code").GetString());
            Assert.Equal(example.GetProperty("suggestion").GetString(), body.GetProperty("suggestion").GetString());
        }
    }

    [Fact]
    public async Task A_due_time_needs_a_date_and_a_known_zone_and_is_cleared_with_the_rest()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");
        var id = await world.TaskAsync();

        await (await world.TryAsync("task.update", id, new { dueTime = "10:00" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await world.TryAsync("task.update", id, new { due = "2028-01-12", dueTime = "25:00" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await world.TryAsync(
                "task.update", id, new { due = "2028-01-12", dueTime = "10:00", dueZone = "Nowhere/Town" }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        await world.DoAsync("task.update", id, new { due = "2028-01-12", dueTime = "10:00" });
        var planning = await world.PlanningAsync(id);
        Assert.Equal(Toronto, planning.GetProperty("dueTime").GetProperty("zone").GetString());
        Assert.Equal("2028-01-12T15:00:00Z", Utc(planning.GetProperty("dueTime").GetProperty("at")));

        // The same again changes nothing.
        var revision = await world.RevisionAsync(id);
        await world.DoAsync("task.update", id, new { due = "2028-01-12", dueTime = "10:00", dueZone = Toronto });
        Assert.Equal(revision, await world.RevisionAsync(id));

        await world.DoAsync("task.update", id, new { due = "2028-01-12" });
        Assert.Equal(JsonValueKind.Null, (await world.PlanningAsync(id)).GetProperty("dueTime").ValueKind);
    }

    [Fact]
    public async Task A_change_of_the_owners_zone_moves_dates_but_no_times()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");
        var timed = await world.TaskAsync(due: "2028-02-01", dueTime: "10:00");
        var dated = await world.TaskAsync(due: "2028-02-01");
        await world.RemindAsync(timed, before: new { minutes = 60 });
        await world.RemindAsync(dated, before: new { });

        Assert.Equal(("pending", "2028-02-01T14:00:00Z"), await world.ReminderAsync(timed));
        Assert.Equal(("pending", "2028-02-01T14:00:00Z"), await world.ReminderAsync(dated));

        await world.ZoneAsync("Asia/Kolkata");

        Assert.Equal(("pending", "2028-02-01T14:00:00Z"), await world.ReminderAsync(timed));
        Assert.Equal(("pending", "2028-02-01T03:30:00Z"), await world.ReminderAsync(dated));
        Assert.Equal(
            "2028-02-01T15:00:00Z", Utc((await world.PlanningAsync(timed)).GetProperty("dueTime").GetProperty("at")));
    }

    [Fact]
    public async Task A_day_before_is_the_same_time_on_the_clock_across_a_change_and_a_leap_day()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");

        var spring = await world.TaskAsync(due: "2028-03-12", dueTime: "09:00");
        await world.RemindAsync(spring, before: new { days = 1 });
        Assert.Equal("2028-03-11T14:00:00Z", (await world.ReminderAsync(spring)).At);

        var leap = await world.TaskAsync(due: "2028-03-01");
        await world.RemindAsync(leap, before: new { days = 1 });
        Assert.Equal("2028-02-29T14:00:00Z", (await world.ReminderAsync(leap)).At);

        var month = await world.TaskAsync(due: "2028-05-01", dueTime: "00:30", dueZone: "Asia/Kolkata");
        await world.RemindAsync(month, before: new { days = 1, minutes = 30 });
        Assert.Equal("2028-04-29T18:30:00Z", (await world.ReminderAsync(month)).At);

        // Moving the deadline moves what counts from it.
        await world.DoAsync("task.update", leap, new { due = "2028-03-03" });
        Assert.Equal("2028-03-02T14:00:00Z", (await world.ReminderAsync(leap)).At);

        // Without a due date there is nothing to count from.
        await world.DoAsync("task.update", leap, new { });
        Assert.Equal(("silent", null), await world.ReminderAsync(leap));
    }

    [Fact]
    public async Task Reminders_wait_in_the_queue_until_dismissed_or_snoozed()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");
        var id = await world.TaskAsync("Synthetic call");
        var reminder = await world.RemindAsync(id, at: new { date = "2028-01-10", time = "08:00" });

        Assert.Empty(await world.DueAsync());
        Assert.Equal([(reminder, "2028-01-10T13:00:00Z")], await world.UpcomingAsync());

        await world.MoveToAsync("2028-01-10T13:00:00Z");
        var due = Assert.Single(await world.DueAsync());
        Assert.Equal("Synthetic call", due.GetProperty("title").GetString());
        Assert.Equal("open", due.GetProperty("status").GetString());
        Assert.Empty(await world.UpcomingAsync());

        var fired = due.GetProperty("firedAt").GetDateTimeOffset();
        await world.RunAsync(
            "reminder.snooze", new { reminderId = reminder, firedAt = fired, until = "hour" }, id);
        Assert.Empty(await world.DueAsync());
        Assert.Equal([(reminder, "2028-01-10T14:00:00Z")], await world.UpcomingAsync());

        // An answer to the old showing does nothing to the new one, and a second snooze is refused.
        await world.RunAsync("reminder.dismiss", new { reminderId = reminder, firedAt = fired }, id);
        await (await world.CommandAsync(
                "reminder.snooze", new { reminderId = reminder, firedAt = fired, until = "tomorrow" }, id))
            .AssertAsync(HttpStatusCode.Conflict, "reminder.changed");
        Assert.Equal([(reminder, "2028-01-10T14:00:00Z")], await world.UpcomingAsync());

        await world.MoveToAsync("2028-01-10T14:00:00Z");
        fired = Assert.Single(await world.DueAsync()).GetProperty("firedAt").GetDateTimeOffset();
        await world.RunAsync(
            "reminder.snooze", new { reminderId = reminder, firedAt = fired, until = "tomorrow" }, id);
        Assert.Equal([(reminder, "2028-01-11T14:00:00Z")], await world.UpcomingAsync());

        await world.MoveToAsync("2028-01-11T14:00:00Z");
        fired = Assert.Single(await world.DueAsync()).GetProperty("firedAt").GetDateTimeOffset();
        await world.RunAsync("reminder.dismiss", new { reminderId = reminder, firedAt = fired }, id);
        await world.RunAsync("reminder.dismiss", new { reminderId = reminder, firedAt = fired }, id);
        Assert.Empty(await world.DueAsync());
        Assert.Equal("dismissed", (await world.ReminderAsync(id)).State);
    }

    [Fact]
    public async Task Ending_or_putting_away_silences_and_coming_back_revives_only_what_is_to_come()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");

        foreach (var (away, back) in new[]
                 {
                     ("task.complete", "task.reopen"), ("task.cancel", "task.reopen"),
                     ("record.trash", "record.restore"), ("record.archive", "record.unarchive"),
                 })
        {
            await world.MoveToAsync("2028-01-10T12:00:00Z");
            var id = await world.TaskAsync();
            var early = await world.RemindAsync(id, at: new { date = "2028-01-10", time = "08:00" });
            var late = await world.RemindAsync(id, at: new { date = "2028-01-20", time = "08:00" });
            await world.DoAsync(away, id);

            await world.MoveToAsync("2028-01-11T12:00:00Z");
            Assert.DoesNotContain(await world.DueAsync(), d => d.GetProperty("recordId").GetGuid() == id);
            Assert.DoesNotContain(await world.UpcomingAsync(), u => u.Id == late);

            await world.DoAsync(back, id);
            Assert.True(
                (await world.DueAsync()).All(d => d.GetProperty("reminderId").GetGuid() != early), away);
            Assert.True((await world.UpcomingAsync()).Any(u => u.Id == late), away);
            await world.DoAsync("record.trash", id);
        }
    }

    [Fact]
    public async Task Any_record_takes_a_reminder_but_a_restricted_one_shows_nothing()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T12:00:00Z");
        var note = Guid.CreateVersion7();
        await world.RunAsync("note.create", new { title = "Synthetic note", editorId = Editor, body = "" }, note);
        await world.RemindAsync(note, at: new { date = "2028-01-10", time = "08:00" });

        await (await world.TryAsync("reminder.add", note, new { reminderId = Guid.CreateVersion7(), before = new { } }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await world.TryAsync(
                "reminder.add", note,
                new { reminderId = Guid.CreateVersion7(), at = new { date = "2028-01-09", time = "08:00" } }))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        var secret = await world.TaskAsync("Synthetic secret", due: "2028-01-10");
        await world.RemindAsync(secret, at: new { date = "2028-01-10", time = "08:00" });
        await world.DoAsync("record.set_sensitivity", secret, new { sensitivity = "restricted" });
        await world.MoveToAsync("2028-01-10T13:00:00Z");

        var due = Assert.Single(await world.DueAsync());
        Assert.Equal(note, due.GetProperty("recordId").GetGuid());
        var today = await world.TodayAsync();
        Assert.DoesNotContain("Synthetic secret", today.ToString(), StringComparison.Ordinal);
        Assert.True((await world.Browser.PostAsync(
            "/api/v1/auth/protected/open", new { password = TestHost.Password }, await world.Browser.EpochAsync()))
            .IsSuccessStatusCode);
        await (await world.TryAsync(
                "reminder.add", secret,
                new { reminderId = Guid.CreateVersion7(), at = new { date = "2028-01-12", time = "08:00" } }))
            .AssertAsync(HttpStatusCode.Conflict, "reminder.restricted");
    }

    [Fact]
    public async Task Today_sorts_open_work_into_overdue_and_remaining()
    {
        // Noon in Toronto on Monday 10 January.
        await using var world = await World.StartAsync(postgres, "2028-01-10T17:00:00Z");
        var late = await world.TaskAsync(due: "2028-01-07", estimate: 30);
        var passed = await world.TaskAsync(due: "2028-01-10", dueTime: "09:00");
        var earlier = await world.TaskAsync(planned: "2028-01-05", estimate: 20);
        var both = await world.TaskAsync(due: "2028-01-09", planned: "2028-01-05");
        var dueToday = await world.TaskAsync(due: "2028-01-10", priority: 2, estimate: 45);
        var planned = await world.TaskAsync(planned: "2028-01-10", priority: 1);
        var tonight = await world.TaskAsync(due: "2028-01-10", dueTime: "18:00", priority: 3, estimate: 15);
        var tomorrow = await world.TaskAsync(due: "2028-01-11", estimate: 10);
        var undated = await world.TaskAsync();
        var done = await world.TaskAsync(planned: "2028-01-10");
        await world.DoAsync("task.complete", done);
        var away = await world.TaskAsync(planned: "2028-01-10");
        await world.DoAsync("record.archive", away);

        var project = Guid.CreateVersion7();
        await world.RunAsync(
            "project.create", new { title = "Synthetic project", editorId = Editor, outcome = "Outcome" }, project);
        var held = await world.TaskAsync(due: "2028-01-07", project: project);
        await world.DoAsync("project.set_status", project, new { status = "onHold" });

        var capture = Guid.CreateVersion7();
        await world.RunAsync("capture.create", new
        {
            text = "Synthetic bill",
            source = "web",
            capturedAt = world.Host.Clock.GetCurrentInstant().ToDateTimeOffset(),
            due = "2028-01-08",
        }, capture);

        var today = await world.TodayAsync();

        Assert.Equal("2028-01-10", today.GetProperty("today").GetString());
        Assert.Equal(Toronto, today.GetProperty("zone").GetString());
        Assert.Equal([late, capture, both, passed], Section(today, "pastDue"));
        Assert.Equal([earlier], Section(today, "plannedEarlier"));
        Assert.Equal([planned, dueToday, tonight], Section(today, "remaining"));
        Assert.Equal(1, today.GetProperty("inboxCount").GetInt32());
        var capacity = today.GetProperty("capacity");
        Assert.False(capacity.GetProperty("configured").GetBoolean());
        Assert.Equal(60, capacity.GetProperty("demandMinutes").GetInt32());
        Assert.Equal(1, capacity.GetProperty("unestimated").GetInt32());
        Assert.Equal(50, capacity.GetProperty("overdueMinutes").GetInt32());
        Assert.Equal(
            ["2028-01-10T14:00:00Z", "2028-01-10T23:00:00Z"],
            today.GetProperty("timeline").EnumerateArray().Select(t => Utc(t.GetProperty("at"))).Order());

        var next = await world.TodayAsync("2028-01-11");
        Assert.Equal([tomorrow], Section(next, "remaining"));
        Assert.Empty(Section(next, "pastDue"));
        Assert.Empty(Section(next, "plannedEarlier"));
        Assert.DoesNotContain(undated.ToString(), today.ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain(held.ToString(), today.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Three_tasks_can_be_committed_to_a_day_and_a_fourth_takes_the_place_of_one()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T17:00:00Z");
        var first = await world.TaskAsync();
        var second = await world.TaskAsync();
        var third = await world.TaskAsync();
        var fourth = await world.TaskAsync();

        async Task PinAsync(Guid id, string date = "2028-01-10", Guid? replaces = null) =>
            await world.RunAsync("commitment.pin", new { date, replaces }, id);
        async Task RefusedAsync(Guid id, string code, string date = "2028-01-10", Guid? replaces = null) =>
            await (await world.CommandAsync("commitment.pin", new { date, replaces }, id))
                .AssertAsync(HttpStatusCode.Conflict, code);
        async Task<List<Guid>> PinsAsync(string? date = null) =>
            Ids((await world.TodayAsync(date)).GetProperty("commitments"));

        await PinAsync(first);
        await PinAsync(second);
        await PinAsync(third);
        await PinAsync(third);
        await RefusedAsync(fourth, "commitment.full");
        await PinAsync(fourth, replaces: second);
        Assert.Equal([first, fourth, third], await PinsAsync());
        await RefusedAsync(second, "commitment.changed", replaces: second);
        await RefusedAsync(second, "commitment.past", "2028-01-09");
        Assert.Equal(["2028-01-10"], (await world.PlanningAsync(first)).GetProperty("pinnedOn")
            .EnumerateArray().Select(d => d.GetString()));

        // A finished one keeps its place; a cancelled one gives it up.
        await world.DoAsync("task.complete", first);
        await RefusedAsync(second, "commitment.full");
        await world.DoAsync("task.cancel", fourth);
        await PinAsync(second);
        Assert.Equal([first, second, third], await PinsAsync());
        await RefusedAsync(fourth, "task.reopen_first");

        await PinAsync(second, "2028-01-11");
        Assert.Equal([second], await PinsAsync("2028-01-11"));
        await world.RunAsync("commitment.unpin", new { date = "2028-01-11" }, second);
        Assert.Empty(await PinsAsync("2028-01-11"));

        // The next day starts empty and offers what was not finished.
        await world.MoveToAsync("2028-01-11T17:00:00Z");
        var today = await world.TodayAsync();
        Assert.Empty(today.GetProperty("commitments").EnumerateArray());
        Assert.Equal([second, third], Ids(today.GetProperty("offerAgain")));

        // The past day stays as it was.
        var yesterday = await world.TodayAsync("2028-01-10");
        Assert.Equal([first, second, third], Ids(yesterday.GetProperty("commitments")));
        Assert.Empty(Section(yesterday, "remaining"));
        await (await world.CommandAsync("commitment.unpin", new { date = "2028-01-10" }, second))
            .AssertAsync(HttpStatusCode.Conflict, "commitment.past");
    }

    [Fact]
    public async Task Available_time_is_what_is_left_of_the_working_hours_less_the_buffer()
    {
        // 10:00 on Friday 10 March 2028 in Toronto.
        await using var world = await World.StartAsync(postgres, "2028-03-10T15:00:00Z");
        var hours = new
        {
            bufferMinutes = 30,
            days = new[]
            {
                new { day = "friday", start = "09:00", end = "17:00" },
                new { day = "sunday", start = "00:00", end = "08:00" },
                new { day = "monday", start = "09:00", end = "12:00" },
            },
        };
        await world.RunAsync("planning.set_hours", hours, expected: 0);
        await world.RunAsync("planning.set_hours", hours, expected: 0);
        var stored = await world.Browser.GetAsync("/api/v1/planning/hours");
        Assert.Equal(1, stored.GetProperty("revision").GetInt64());
        Assert.Equal(3, stored.GetProperty("days").GetArrayLength());
        await (await world.CommandAsync("planning.set_hours", new { bufferMinutes = 0, days = hours.days }, expected: 0))
            .AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        await (await world.CommandAsync(
                "planning.set_hours",
                new { bufferMinutes = 0, days = new[] { new { day = "monday", start = "12:00", end = "09:00" } } },
                expected: 1))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");

        async Task<int> AvailableAsync(string? date = null) =>
            (await world.TodayAsync(date)).GetProperty("capacity").GetProperty("availableMinutes").GetInt32();

        Assert.Equal((7 * 60) - 30, await AvailableAsync());
        Assert.Equal(0, await AvailableAsync("2028-03-11"));
        // The clocks skip an hour that night.
        Assert.Equal((7 * 60) - 30, await AvailableAsync("2028-03-12"));
        Assert.Equal((3 * 60) - 30, await AvailableAsync("2028-03-13"));
        Assert.Equal(0, await AvailableAsync("2028-03-03"));
    }

    [Fact]
    public async Task Today_answers_not_modified_until_something_changes()
    {
        await using var world = await World.StartAsync(postgres, "2028-01-10T17:00:00Z");

        async Task<HttpResponseMessage> AskAsync(string? tag)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/today");
            if (tag is not null)
            {
                request.Headers.TryAddWithoutValidation("If-None-Match", tag);
            }

            return await world.Browser.Client.SendAsync(request, Cancel);
        }

        var first = await AskAsync(null);
        var tag = first.Headers.ETag!.ToString();
        Assert.Equal(HttpStatusCode.NotModified, (await AskAsync(tag)).StatusCode);
        await world.TaskAsync(planned: "2028-01-10");
        Assert.Equal(HttpStatusCode.OK, (await AskAsync(tag)).StatusCode);
    }
}
