using System.Text.RegularExpressions;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Omnethry.IntegrationTests;

/// <summary>One server for all database tests; they run in turn.</summary>
[CollectionDefinition(Name)]
public sealed class SharedDatabase : ICollectionFixture<PostgresFixture>
{
    public const string Name = "Database";
}

public sealed partial class PostgresFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer container = new PostgreSqlBuilder(PinnedImage())
        .WithEnvironment("POSTGRES_HOST_AUTH_METHOD", "trust")
        .WithResourceMapping(
            new FileInfo(Path.Combine(AppContext.BaseDirectory, "init.sql")),
            new DirectoryInfo("/docker-entrypoint-initdb.d/"))
        .Build();

    public async ValueTask InitializeAsync() => await container.StartAsync();

    public async ValueTask DisposeAsync() => await container.DisposeAsync();

    /// <summary>A blank database with the same role grants as development.</summary>
    public async Task<TestDatabase> CreateDatabaseAsync(CancellationToken cancellationToken)
    {
        var name = $"test_{Guid.NewGuid():N}";
        await ExecuteAsync(container.GetConnectionString(),
            $"CREATE DATABASE {name} OWNER omnethry_migrator", cancellationToken);

        var grants = (await File.ReadAllLinesAsync(Path.Combine(AppContext.BaseDirectory, "init.sql"), cancellationToken))
            .Where(line => line.StartsWith("ALTER DEFAULT PRIVILEGES", StringComparison.Ordinal));
        // Unpooled, or every database would leave a connection open and the server would run out.
        var owner = new NpgsqlConnectionStringBuilder(container.GetConnectionString()) { Database = name, Pooling = false };
        await ExecuteAsync(owner.ConnectionString, string.Join('\n', grants), cancellationToken);

        return new TestDatabase(ConnectionString("omnethry_app", name), ConnectionString("omnethry_migrator", name));
    }

    public static async Task ExecuteAsync(string connectionString, string sql, CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private string ConnectionString(string role, string database) =>
        new NpgsqlConnectionStringBuilder(container.GetConnectionString())
        {
            Database = database,
            Username = role,
            Password = null,
            // A new connection for every query leaves so many ports waiting to close that Windows runs
            // out. Each test has its own database, so what a pool holds is let go of quickly.
            MaxPoolSize = 10,
            ConnectionIdleLifetime = 2,
            ConnectionPruningInterval = 1,
        }.ConnectionString;

    private static string PinnedImage() =>
        ImageLine().Match(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "compose.dev.yaml")))
            .Groups[1].Value;

    [GeneratedRegex(@"image:\s*(\S+)")]
    private static partial Regex ImageLine();
}

public sealed record TestDatabase(string Runtime, string Migrator)
{
    public Task ExecuteAsMigratorAsync(string sql, CancellationToken cancellationToken) =>
        PostgresFixture.ExecuteAsync(Migrator, sql, cancellationToken);
}
