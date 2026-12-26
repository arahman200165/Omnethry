using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Omnethry.Kernel;
using Omnethry.Modules.Operations;
using Omnethry.Modules.Records;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class RecordTests(PostgresFixture postgres)
{
    private const string Title = "Synthetic canary title";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly ScriptedFaults faults = new();

    private Task<TestHost> StartAsync() => TestHost.StartAsync(postgres, TestModule.Configure(faults: faults));

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
    }

    private static Task<HttpResponseMessage> CreateAsync(
        Browser browser, Guid id, string title = Title, Guid? commandId = null, bool explode = false) =>
        browser.CommandAsync(TestModule.Create, new { title, explode }, id, commandId: commandId);

    private static Task<HttpResponseMessage> RenameAsync(Browser browser, Guid id, long revision, string title) =>
        browser.CommandAsync(TestModule.Rename, new { title }, id, revision);

    private static async Task<(long Revision, int Events)> OutcomeAsync(HttpResponseMessage response)
    {
        var receipt = await BodyAsync(response);
        return (receipt.GetProperty("revision").GetInt64(), receipt.GetProperty("eventIds").GetArrayLength());
    }

    private static async Task<T> ReadAsync<TContext, T>(TestHost host, Func<TContext, Task<T>> query)
        where TContext : DbContext
    {
        await using var scope = host.Factory.Services.CreateAsyncScope();
        return await query(scope.ServiceProvider.GetRequiredService<TContext>());
    }

    private static Task<StoredRecord> RecordAsync(TestHost host, Guid id) =>
        ReadAsync<RecordsDbContext, StoredRecord>(host, db => db.Records.SingleAsync(r => r.Id == id, Cancel));

    private static Task<List<StoredEvent>> EventsAsync(TestHost host) =>
        ReadAsync<OperationsDbContext, List<StoredEvent>>(
            host, db => db.Events.OrderBy(e => e.Revision).ToListAsync(Cancel));

    private static async Task<(int Records, int Events, int Jobs, int Receipts)> CountAsync(TestHost host)
    {
        var records = await ReadAsync<RecordsDbContext, int>(host, db => db.Records.CountAsync(Cancel));
        return await ReadAsync<OperationsDbContext, (int, int, int, int)>(host, async db => (
            records,
            await db.Events.CountAsync(Cancel),
            await db.Jobs.CountAsync(j => j.Kind.StartsWith("event:"), Cancel),
            await db.Receipts.CountAsync(r => r.Type == TestModule.Create, Cancel)));
    }

    [Fact]
    public async Task A_new_record_takes_its_kinds_sensitivity_and_records_one_event()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();

        var receipt = await BodyAsync(await CreateAsync(browser, id, $"  {Title} "));

        var record = await RecordAsync(host, id);
        Assert.Equal((TestModule.Kind, Title, Sensitivity.Private, 1L),
            (record.Kind, record.Title, record.Sensitivity, record.Revision));
        var stored = Assert.Single(await EventsAsync(host));
        Assert.Equal(("record.created", id, 1L, "command"),
            (stored.Kind, stored.SubjectId, stored.Revision, stored.Origin));
        Assert.Equal(stored.EventId, receipt.GetProperty("eventIds")[0].GetGuid());
        Assert.Equal(receipt.GetProperty("commandId").GetGuid(), stored.CauseId);
        Assert.DoesNotContain(host.Logs.Lines, line => line.Contains(Title, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Replay_returns_the_receipt_and_an_altered_replay_is_refused()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var (id, command) = (Guid.CreateVersion7(), Guid.NewGuid());

        var first = await BodyAsync(await CreateAsync(browser, id, commandId: command));
        var replay = await BodyAsync(await CreateAsync(browser, id, commandId: command));

        Assert.Equal(first.ToString(), replay.ToString());
        await (await CreateAsync(browser, id, "Synthetic other title", command))
            .AssertAsync(HttpStatusCode.Conflict, "command_id_reused");
        Assert.Equal((1, 1, 2, 1), await CountAsync(host));
    }

    [Fact]
    public async Task A_stale_edit_is_refused_with_a_comparison_token()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        await BodyAsync(await CreateAsync(browser, id));
        Assert.Equal((2, 1), await OutcomeAsync(await RenameAsync(browser, id, 1, "Synthetic second")));

        var stale = await RenameAsync(browser, id, 1, "Synthetic third");

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var problem = await stale.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.Equal("revision_conflict", problem.GetProperty("code").GetString());
        Assert.NotEmpty(problem.GetProperty("comparisonToken").GetString()!);
        Assert.Equal("Synthetic second", (await RecordAsync(host, id)).Title);
        Assert.Equal(["title"], (await EventsAsync(host))[^1].ChangedFields);
    }

    [Fact]
    public async Task An_edit_that_changes_nothing_is_receipted_without_an_event()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        await BodyAsync(await CreateAsync(browser, id));

        Assert.Equal((1, 0), await OutcomeAsync(await RenameAsync(browser, id, 1, Title)));
    }

    [Fact]
    public async Task An_identifier_is_used_once_and_must_be_a_client_uuid()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.NewGuid();
        await BodyAsync(await CreateAsync(browser, id));

        await (await CreateAsync(browser, id)).AssertAsync(HttpStatusCode.Conflict, "record.id_in_use");
        await (await CreateAsync(browser, new Guid("00000000-0000-1000-8000-000000000001")))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
        await (await CreateAsync(browser, Guid.NewGuid(), "   "))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task Restoring_returns_to_the_archive_and_repeats_succeed_quietly()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        await BodyAsync(await CreateAsync(browser, id));
        Task<HttpResponseMessage> Do(string command, long revision) =>
            browser.CommandAsync(command, subjectId: id, expectedRevision: revision);

        Assert.Equal((2, 1), await OutcomeAsync(await Do("record.archive", 1)));
        // A second window that had not heard.
        Assert.Equal((2, 0), await OutcomeAsync(await Do("record.archive", 1)));
        Assert.Equal((3, 1), await OutcomeAsync(await Do("record.trash", 2)));
        Assert.Equal((3, 0), await OutcomeAsync(await Do("record.trash", 1)));
        await (await Do("record.unarchive", 3)).AssertAsync(HttpStatusCode.Conflict, "record.trashed");
        await (await RenameAsync(browser, id, 3, "Synthetic edit"))
            .AssertAsync(HttpStatusCode.Conflict, "record.trashed");
        await (await Do("record.restore", 2)).AssertAsync(HttpStatusCode.Conflict, "revision_conflict");
        Assert.Equal((4, 1), await OutcomeAsync(await Do("record.restore", 3)));

        var restored = await RecordAsync(host, id);
        Assert.NotNull(restored.ArchivedAt);
        Assert.Null(restored.TrashedAt);
        Assert.Equal((5, 1), await OutcomeAsync(await Do("record.unarchive", 4)));
        Assert.Equal(
            ["record.created", "record.archived", "record.trashed", "record.restored", "record.unarchived"],
            (await EventsAsync(host)).Select(e => e.Kind));
    }

    [Fact]
    public async Task The_owner_can_change_one_records_sensitivity()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var id = Guid.CreateVersion7();
        await BodyAsync(await CreateAsync(browser, id));

        await BodyAsync(await browser.CommandAsync(
            "record.set_sensitivity", new { sensitivity = "restricted" }, id, 1));

        Assert.Equal(Sensitivity.Restricted, (await RecordAsync(host, id)).Sensitivity);
        await (await browser.CommandAsync("record.set_sensitivity", new { sensitivity = "secret" }, id, 2))
            .AssertAsync(HttpStatusCode.UnprocessableEntity, "request.invalid_fields");
    }

    [Fact]
    public async Task A_failing_module_leaves_no_trace()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();

        var response = await CreateAsync(browser, Guid.CreateVersion7(), explode: true);

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal((0, 0, 0, 0), await CountAsync(host));
    }

    [Fact]
    public async Task A_crash_before_the_commit_applies_nothing_and_the_retry_applies_once()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var (id, command) = (Guid.CreateVersion7(), Guid.NewGuid());
        faults.Arm(FaultPoints.CommandBeforeCommit);

        Assert.Equal(HttpStatusCode.InternalServerError,
            (await CreateAsync(browser, id, commandId: command)).StatusCode);
        Assert.Equal((0, 0, 0, 0), await CountAsync(host));

        await BodyAsync(await CreateAsync(browser, id, commandId: command));
        Assert.Equal((1, 1, 2, 1), await CountAsync(host));
    }

    [Fact]
    public async Task A_crash_before_the_acknowledgment_leaves_a_receipt_to_replay()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var (id, command) = (Guid.CreateVersion7(), Guid.NewGuid());
        faults.Arm(FaultPoints.CommandAfterCommit);

        Assert.Equal(HttpStatusCode.InternalServerError,
            (await CreateAsync(browser, id, commandId: command)).StatusCode);

        var looked = await BodyAsync(await LookUpAsync(browser, command));
        var replay = await BodyAsync(await CreateAsync(browser, id, commandId: command));
        Assert.Equal(looked.ToString(), replay.ToString());
        Assert.Equal((1, 1, 2, 1), await CountAsync(host));
    }

    private static async Task<HttpResponseMessage> LookUpAsync(Browser browser, Guid command, Guid? epoch = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/commands/{command}");
        request.Headers.Add("If-Omnethry-Epoch", (epoch ?? await browser.EpochAsync()).ToString());
        return await browser.Client.SendAsync(request, Cancel);
    }

    [Fact]
    public async Task A_receipt_lookup_states_when_it_has_none_and_needs_the_current_epoch()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();

        await (await LookUpAsync(browser, Guid.NewGuid()))
            .AssertAsync(HttpStatusCode.NotFound, "receipt.unavailable");
        await (await LookUpAsync(browser, Guid.NewGuid(), Guid.NewGuid()))
            .AssertAsync(HttpStatusCode.Conflict, "epoch_mismatch");
        await (await browser.Client.GetAsync($"/api/v1/commands/{Guid.NewGuid()}", Cancel))
            .AssertAsync((HttpStatusCode)428, "epoch_required");
        await (await host.NewBrowser().Client.GetAsync($"/api/v1/commands/{Guid.NewGuid()}", Cancel))
            .AssertAsync(HttpStatusCode.Unauthorized, "auth.required");
    }

    [Fact]
    public async Task A_command_older_than_the_retry_window_is_refused_unless_its_receipt_remains()
    {
        await using var host = await StartAsync();
        var browser = await host.ClaimAsync();
        var (id, command) = (Guid.CreateVersion7(), Guid.NewGuid());
        var old = host.Clock.GetCurrentInstant().ToDateTimeOffset().AddDays(-91);
        var recent = old.AddDays(2);

        await (await browser.CommandAsync(TestModule.Create, new { title = Title }, id, occurredAt: old))
            .AssertAsync(HttpStatusCode.Conflict, "command.expired");
        var first = await BodyAsync(await browser.CommandAsync(
            TestModule.Create, new { title = Title }, id, commandId: command, occurredAt: recent));

        // The command is now past the window, and the owner has signed in again since.
        host.Clock.Advance(NodaTime.Duration.FromDays(2));
        var again = await host.SignInAsync();
        var replay = await BodyAsync(await again.CommandAsync(
            TestModule.Create, new { title = Title }, id, commandId: command, occurredAt: recent));
        Assert.Equal(first.ToString(), replay.ToString());
    }

    [Fact]
    public async Task The_host_cannot_rewrite_history()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        await host.Services.GetRequiredService<Omnethry.Infrastructure.Database.DatabaseMigrator>()
            .MigrateAsync(Cancel);

        var refused = await Assert.ThrowsAsync<PostgresException>(() => PostgresFixture.ExecuteAsync(
            database.Runtime, "UPDATE operations.event SET kind = 'record.updated'", Cancel));

        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
    }
}
