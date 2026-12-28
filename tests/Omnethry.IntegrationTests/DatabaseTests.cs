using System.Globalization;
using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Npgsql;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Operations;
using Omnethry.Modules.Planning;
using Omnethry.Modules.Records;
using Omnethry.Modules.Search;

namespace Omnethry.IntegrationTests;

[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class DatabaseTests(PostgresFixture postgres)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migration_creates_one_installation_identity_and_keeps_it()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        var migrator = host.Services.GetRequiredService<DatabaseMigrator>();

        await migrator.MigrateAsync(Cancel);
        var first = await InstallationAsync(host.Services);
        await migrator.MigrateAsync(Cancel);
        var second = await InstallationAsync(host.Services);

        Assert.Equal(7, first.Id.Version);
        Assert.NotEqual(Guid.Empty, first.Epoch);
        Assert.Equal((first.Id, first.Epoch), (second.Id, second.Epoch));
    }

    [Fact]
    public async Task Upgrading_from_the_first_release_keeps_the_identity_and_starts_an_epoch()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        var module = host.Services.GetServices<ModuleDatabase>()
            .Single(m => m.ContextType == typeof(OperationsDbContext));
        await using (var context = module.Connect(database.Migrator))
        {
            await context.GetService<IMigrator>().MigrateAsync("InitialOperations", Cancel);
        }

        var id = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"INSERT INTO operations.installation (id, created_at, singleton) VALUES ('{id}', now(), true)", Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        var installation = await InstallationAsync(host.Services);
        Assert.Equal(id, installation.Id);
        Assert.NotEqual(Guid.Empty, installation.Epoch);
    }

    [Fact]
    public async Task Upgrading_from_the_previous_milestone_keeps_receipts_with_their_owner()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        var module = host.Services.GetServices<ModuleDatabase>()
            .Single(m => m.ContextType == typeof(OperationsDbContext));
        await using (var context = module.Connect(database.Migrator))
        {
            await context.GetService<IMigrator>().MigrateAsync("EpochAndCommandReceipts", Cancel);
        }

        var owner = Guid.CreateVersion7();
        var command = Guid.NewGuid();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO operations.command_receipt (command_id, actor_id, epoch, type, digest, revision, recorded_at)
            VALUES ('{command}', '{owner}', gen_random_uuid(), 'preferences.update', '\x01', 2, now())
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var receipt = await scope.ServiceProvider.GetRequiredService<OperationsDbContext>()
            .Receipts.SingleAsync(Cancel);
        Assert.Equal((command, owner, Devices.Browser), (receipt.CommandId, receipt.OwnerId, receipt.DeviceId));
        Assert.Empty(receipt.EventIds);
    }

    [Fact]
    public async Task Upgrading_from_the_fourth_milestone_keeps_records_and_devices()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "LanListenerAndEventDevice"),
            (typeof(RecordsDbContext), "InitialRecords"),
            (typeof(IdentityStoreContext), "PairedDevices"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var record = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{record}', '{owner}', 'test.item', 'Synthetic', 'private', 3, now(), now());
            INSERT INTO operations.command_receipt
                (epoch, owner_id, device_id, command_id, type, digest, event_ids, recorded_at)
            VALUES (gen_random_uuid(), '{owner}', gen_random_uuid(), gen_random_uuid(), 'record.archive', '\x01',
                    ARRAY[]::uuid[], now())
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var kept = await scope.ServiceProvider.GetRequiredService<RecordsDbContext>().Records.SingleAsync(Cancel);
        var receipt = await scope.ServiceProvider.GetRequiredService<OperationsDbContext>()
            .Receipts.SingleAsync(Cancel);
        Assert.Equal((record, 3L), (kept.Id, kept.Revision));
        Assert.Null(receipt.Items);
    }

    [Fact]
    public async Task Upgrading_from_the_fifth_milestone_gives_converted_notes_their_text()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "ReceiptItems"),
            (typeof(RecordsDbContext), "CapturesAndInbox"),
            (typeof(IdentityStoreContext), "RevocationAndPendingCaptures"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var note = Guid.CreateVersion7();
        var capture = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{note}', '{owner}', 'note', 'Synthetic', 'ordinary', 2, now(), now()),
                   ('{capture}', '{owner}', 'capture', 'Synthetic', 'ordinary', 1, now(), now());
            INSERT INTO records.capture (entity_id, text, source, captured_at, received_at)
            VALUES ('{note}', 'Synthetic note text', 'web', now(), now()),
                   ('{capture}', 'Synthetic capture text', 'web', now(), now())
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var kept = await scope.ServiceProvider.GetRequiredService<RecordsDbContext>().Notes.SingleAsync(Cancel);
        Assert.Equal((note, "Synthetic note text", 1L), (kept.EntityId, kept.Body, kept.Version));
    }

    [Fact]
    public async Task Upgrading_from_the_sixth_milestone_indexes_what_is_there_and_keeps_old_history()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(
            database.Runtime, database.Migrator, configure: builder => builder.UseSetting("Jobs:Enabled", "false"));
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "ReceiptContentVersion"),
            (typeof(RecordsDbContext), "Knowledge"),
            (typeof(IdentityStoreContext), "DraftKeys"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var note = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{note}', '{owner}', 'note', 'Synthetic upgrade note', 'ordinary', 1, now(), now());
            INSERT INTO records.note (entity_id, owner_id, body, version, edited_at, device_id,
                                      session_started_at, kept_version)
            VALUES ('{note}', '{owner}', 'Synthetic body', 1, now(), gen_random_uuid(), now(), 0);
            INSERT INTO operations.event (event_id, kind, schema_version, subject_id, revision, occurred_at,
                                          recorded_at, correlation_id, cause_id, origin, owner_id, changed_fields)
            VALUES (gen_random_uuid(), 'record.created', 1, '{note}', 1, now(), now(), 'synthetic',
                    gen_random_uuid(), 'owner', '{owner}', ARRAY[]::text[])
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        // What the host does when it starts, then the jobs that leaves behind.
        await using (var scope = host.Services.CreateAsyncScope())
        {
            foreach (var task in scope.ServiceProvider.GetServices<IRetentionTask>())
            {
                await task.PruneAsync(Cancel);
            }
        }

        while (true)
        {
            await using var scope = host.Services.CreateAsyncScope();
            if (!await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel))
            {
                break;
            }
        }

        await using var connection = new NpgsqlConnection(database.Migrator);
        await connection.OpenAsync(Cancel);
        await using var indexed = new NpgsqlCommand(
            $"""
            SELECT (SELECT COUNT(*) FROM search.document_a WHERE record_id = '{note}')
                 + (SELECT COUNT(*) FROM search.document_b WHERE record_id = '{note}')
            """, connection);
        Assert.Equal(1L, Convert.ToInt64(await indexed.ExecuteScalarAsync(Cancel), CultureInfo.InvariantCulture));
        await using var old = new NpgsqlCommand(
            $"SELECT COUNT(*) FROM operations.event WHERE subject_id = '{note}' AND action IS NULL", connection);
        Assert.Equal(1L, await old.ExecuteScalarAsync(Cancel));
    }

    [Fact]
    public async Task Upgrading_from_the_seventh_milestone_keeps_captures_and_their_index()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(
            database.Runtime, database.Migrator, configure: builder => builder.UseSetting("Jobs:Enabled", "false"));
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "HistoryFields"),
            (typeof(RecordsDbContext), "Knowledge"),
            (typeof(IdentityStoreContext), "Shortcuts"),
            (typeof(SearchDbContext), "TitleOrder"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var capture = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{capture}', '{owner}', 'capture', 'Synthetic', 'ordinary', 1, now(), now());
            INSERT INTO records.capture (entity_id, text, source, captured_at, received_at)
            VALUES ('{capture}', 'Synthetic capture text', 'web', now(), now());
            INSERT INTO search.document_a (record_id, owner_id, kind, sensitivity, created_at, updated_at, archived,
                trashed, title, title_words, body, words, past_words, history_words, history_version, tag_ids,
                title_vector, text_vector, stem_vector)
            VALUES ('{capture}', '{owner}', 'capture', 'ordinary', now(), now(), false, false, 'Synthetic',
                ' synthetic ', 'Synthetic capture text', ' synthetic ', '', '', 0, ARRAY[]::uuid[], ''::tsvector,
                ''::tsvector, ''::tsvector)
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var records = scope.ServiceProvider.GetRequiredService<RecordsDbContext>();
        Assert.Equal("Synthetic capture text", (await records.Captures.SingleAsync(Cancel)).Text);
        Assert.Empty(await records.Attachments.ToListAsync(Cancel));

        await using var connection = new NpgsqlConnection(database.Migrator);
        await connection.OpenAsync(Cancel);
        await using var kinds = new NpgsqlCommand(
            $"SELECT cardinality(file_kinds) FROM search.document_a WHERE record_id = '{capture}'", connection);
        Assert.Equal(0, await kinds.ExecuteScalarAsync(Cancel));
    }

    [Fact]
    public async Task Upgrading_from_the_eighth_milestone_gives_tasks_their_text_and_facets()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(
            database.Runtime, database.Migrator, configure: builder => builder.UseSetting("Jobs:Enabled", "false"));
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "HistoryFields"),
            (typeof(RecordsDbContext), "Files"),
            (typeof(IdentityStoreContext), "Shortcuts"),
            (typeof(SearchDbContext), "FileKinds"),
            (typeof(PlanningDbContext), "InitialPlanning"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var task = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{task}', '{owner}', 'task', 'Synthetic upgrade task', 'ordinary', 2, now(), now());
            INSERT INTO records.capture (entity_id, text, source, captured_at, received_at)
            VALUES ('{task}', 'Synthetic upgrade task and more', 'web', now(), now());
            INSERT INTO planning.task (entity_id, owner_id, state, created_at)
            VALUES ('{task}', '{owner}', 'open', now());
            UPDATE search.index_state SET built_at = now()
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);
        await using (var scope = host.Services.CreateAsyncScope())
        {
            foreach (var retention in scope.ServiceProvider.GetServices<IRetentionTask>())
            {
                await retention.PruneAsync(Cancel);
            }
        }

        while (true)
        {
            await using var scope = host.Services.CreateAsyncScope();
            if (!await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel))
            {
                break;
            }
        }

        await using var checked_ = host.Services.CreateAsyncScope();
        var note = await checked_.ServiceProvider.GetRequiredService<RecordsDbContext>().Notes.SingleAsync(Cancel);
        Assert.Equal((task, "Synthetic upgrade task and more", 1L), (note.EntityId, note.Body, note.Version));
        var kept = await checked_.ServiceProvider.GetRequiredService<PlanningDbContext>().Tasks.SingleAsync(Cancel);
        Assert.Equal(TaskState.Open, kept.State);

        await using var connection = new NpgsqlConnection(database.Migrator);
        await connection.OpenAsync(Cancel);
        await using var indexed = new NpgsqlCommand(
            $"""
            SELECT status || ' ' || rank FROM search.document_a WHERE record_id = '{task}'
            UNION ALL SELECT status || ' ' || rank FROM search.document_b WHERE record_id = '{task}'
            """, connection);
        Assert.Equal("open 5", await indexed.ExecuteScalarAsync(Cancel));
    }

    [Fact]
    public async Task Upgrading_from_the_ninth_milestone_keeps_tasks_and_their_due_dates()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(
            database.Runtime, database.Migrator, configure: builder => builder.UseSetting("Jobs:Enabled", "false"));
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "ReceiptWarnings"),
            (typeof(RecordsDbContext), "CaptureChoices"),
            (typeof(IdentityStoreContext), "Shortcuts"),
            (typeof(SearchDbContext), "ProjectIndex"),
            (typeof(PlanningDbContext), "TasksAndProjects"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var task = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{task}', '{owner}', 'task', 'Synthetic upgrade task', 'ordinary', 2, now(), now());
            INSERT INTO planning.task (entity_id, owner_id, state, due, planned, created_at)
            VALUES ('{task}', '{owner}', 'open', DATE '2026-03-29', DATE '2026-03-28', now())
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var planning = scope.ServiceProvider.GetRequiredService<PlanningDbContext>();
        var kept = await planning.Tasks.SingleAsync(Cancel);
        // A date from before stays a date, with no time or zone made up for it.
        Assert.Equal((new LocalDate(2026, 3, 29), new LocalDate(2026, 3, 28)), (kept.Due, kept.Planned));
        Assert.Equal((null, null, null), (kept.DueTime, kept.DueZone, kept.DueAt));
        Assert.Empty(await planning.Reminders.ToListAsync(Cancel));
        Assert.Empty(await planning.Commitments.ToListAsync(Cancel));
        Assert.Empty(await planning.WorkWeeks.ToListAsync(Cancel));
    }

    [Fact]
    public async Task Upgrading_from_the_tenth_milestone_keeps_how_protected_a_record_is()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(
            database.Runtime, database.Migrator, configure: builder => builder.UseSetting("Jobs:Enabled", "false"));
        foreach (var (type, last) in new[]
        {
            (typeof(OperationsDbContext), "ReceiptWarnings"),
            (typeof(RecordsDbContext), "CaptureChoices"),
            (typeof(IdentityStoreContext), "Shortcuts"),
            (typeof(SearchDbContext), "ProjectIndex"),
            (typeof(PlanningDbContext), "TodayAndReminders"),
        })
        {
            var module = host.Services.GetServices<ModuleDatabase>().Single(m => m.ContextType == type);
            await using var context = module.Connect(database.Migrator);
            await context.GetService<IMigrator>().MigrateAsync(last, Cancel);
        }

        var owner = Guid.CreateVersion7();
        var note = Guid.CreateVersion7();
        await database.ExecuteAsMigratorAsync(
            $"""
            INSERT INTO records.entity (id, owner_id, kind, title, sensitivity, revision, created_at, updated_at)
            VALUES ('{note}', '{owner}', 'note', 'Synthetic upgrade note', 'private', 3, now(), now());
            INSERT INTO records.note
                (entity_id, owner_id, body, version, edited_at, device_id, session_started_at, kept_version)
            VALUES ('{note}', '{owner}', 'Synthetic text now', 2, now() - interval '200 days', '{owner}',
                now() - interval '200 days', 1);
            INSERT INTO records.note_revision
                (id, entity_id, owner_id, version, title, body, authored_at, device_id, pinned)
            VALUES ('{Guid.CreateVersion7()}', '{note}', '{owner}', 1, 'Synthetic upgrade note',
                'Synthetic text before', now() - interval '300 days', '{owner}', false)
            """, Cancel);

        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        await using var scope = host.Services.CreateAsyncScope();
        var records = scope.ServiceProvider.GetRequiredService<RecordsDbContext>();
        await using var connection = new NpgsqlConnection(database.Migrator);
        await connection.OpenAsync(Cancel);
        await using var own = new NpgsqlCommand(
            $"SELECT own_sensitivity || ' ' || sensitivity FROM records.entity WHERE id = '{note}'", connection);
        Assert.Equal("private private", await own.ExecuteScalarAsync(Cancel));

        // Versions from before are tidied by the same rule, from the day they were replaced.
        foreach (var retention in scope.ServiceProvider.GetServices<IRetentionTask>())
        {
            await retention.PruneAsync(Cancel);
        }

        Assert.Empty(await records.NoteRevisions.ToListAsync(Cancel));
        Assert.Equal("Synthetic text now", (await records.Notes.SingleAsync(Cancel)).Body);

        // The host can add to what is left of deleted records, and never take from it.
        await using var runtime = new NpgsqlConnection(database.Runtime);
        await runtime.OpenAsync(Cancel);
        await using var forget = new NpgsqlCommand("DELETE FROM records.tombstone", runtime);
        var refused = await Assert.ThrowsAsync<PostgresException>(() => forget.ExecuteNonQueryAsync(Cancel));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
    }

    [Fact]
    public async Task Ready_only_when_the_schema_matches_this_release()
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        var migrator = host.Services.GetRequiredService<DatabaseMigrator>();
        using var client = host.CreateClient();
        await migrator.MigrateAsync(Cancel);

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health/ready", Cancel)).StatusCode);

        await database.ExecuteAsMigratorAsync(
            "INSERT INTO operations.__ef_migrations_history VALUES ('99999999999999_FromANewerRelease', '99.0.0')",
            Cancel);

        var response = await client.GetAsync("/health/ready", Cancel);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("""{"status":"unavailable"}""", await response.Content.ReadAsStringAsync(Cancel));
        await Assert.ThrowsAsync<NewerSchemaException>(() => migrator.MigrateAsync(Cancel));
    }

    [Theory]
    [InlineData("CREATE TABLE operations.intruder (id int)")]
    [InlineData("CREATE TABLE identity_secrets.intruder (id int)")]
    [InlineData("UPDATE identity.security_event SET type = 'edited'")]
    // The text of a version can be rewritten, to take a title out of a link. Nothing else about it can.
    [InlineData("UPDATE records.note_revision SET version = 2")]
    [InlineData("UPDATE records.note_revision SET authored_at = now()")]
    public async Task Runtime_role_cannot_change_the_schema_or_rewrite_what_is_append_only(string statement)
    {
        var database = await postgres.CreateDatabaseAsync(Cancel);
        await using var host = HostFactory.Create(database.Runtime, database.Migrator);
        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            PostgresFixture.ExecuteAsync(database.Runtime, statement, Cancel));

        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    private static async Task<Installation> InstallationAsync(IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<OperationsDbContext>();
        return await context.Installations.AsNoTracking().SingleAsync(Cancel);
    }
}
