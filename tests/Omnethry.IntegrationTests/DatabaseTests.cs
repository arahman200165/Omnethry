using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Omnethry.Infrastructure.Database;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

/// <summary>These share one database and run in order of need, so each sets up its own state.</summary>
public sealed class DatabaseTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migration_creates_one_installation_identity_and_keeps_it()
    {
        await using var host = HostFactory.Create(postgres.Runtime, postgres.Migrator);
        var migrator = host.Services.GetRequiredService<DatabaseMigrator>();

        await migrator.MigrateAsync(Cancel);
        var first = await InstallationIdsAsync(host.Services);
        await migrator.MigrateAsync(Cancel);
        var second = await InstallationIdsAsync(host.Services);

        Assert.Equal(7, Assert.Single(first).Version);
        Assert.Equal(first, second);
    }

    [Fact]
    public async Task Ready_only_when_the_schema_matches_this_release()
    {
        await using var host = HostFactory.Create(postgres.Runtime, postgres.Migrator);
        var migrator = host.Services.GetRequiredService<DatabaseMigrator>();
        using var client = host.CreateClient();
        await migrator.MigrateAsync(Cancel);

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health/ready", Cancel)).StatusCode);

        const string newer = "99999999999999_FromANewerRelease";
        await ExecuteAsync(postgres.Migrator,
            $"INSERT INTO operations.__ef_migrations_history VALUES ('{newer}', '99.0.0')");
        try
        {
            var response = await client.GetAsync("/health/ready", Cancel);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.Equal("""{"status":"unavailable"}""", await response.Content.ReadAsStringAsync(Cancel));
            await Assert.ThrowsAsync<NewerSchemaException>(() => migrator.MigrateAsync(Cancel));
        }
        finally
        {
            await ExecuteAsync(postgres.Migrator,
                $"DELETE FROM operations.__ef_migrations_history WHERE migration_id = '{newer}'");
        }
    }

    [Fact]
    public async Task Runtime_role_cannot_change_the_schema()
    {
        await using var host = HostFactory.Create(postgres.Runtime, postgres.Migrator);
        await host.Services.GetRequiredService<DatabaseMigrator>().MigrateAsync(Cancel);

        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            ExecuteAsync(postgres.Runtime, "CREATE TABLE operations.intruder (id int)"));

        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    private static async Task<List<Guid>> InstallationIdsAsync(IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<OperationsDbContext>();
        return await context.Installations.Select(i => i.Id).ToListAsync(Cancel);
    }

    private static async Task ExecuteAsync(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(Cancel);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(Cancel);
    }
}
