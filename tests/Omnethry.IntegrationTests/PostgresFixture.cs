using System.Text.RegularExpressions;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Omnethry.IntegrationTests;

public sealed partial class PostgresFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer container = new PostgreSqlBuilder(PinnedImage())
        .WithEnvironment("POSTGRES_HOST_AUTH_METHOD", "trust")
        .WithResourceMapping(
            new FileInfo(Path.Combine(AppContext.BaseDirectory, "init.sql")),
            new DirectoryInfo("/docker-entrypoint-initdb.d/"))
        .Build();

    public string Runtime => ConnectionString("omnethry_app");

    public string Migrator => ConnectionString("omnethry_migrator");

    public async ValueTask InitializeAsync() => await container.StartAsync();

    public async ValueTask DisposeAsync() => await container.DisposeAsync();

    private string ConnectionString(string role) =>
        new NpgsqlConnectionStringBuilder(container.GetConnectionString())
        {
            Database = "omnethry",
            Username = role,
            Password = null,
        }.ConnectionString;

    private static string PinnedImage() =>
        ImageLine().Match(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "compose.dev.yaml")))
            .Groups[1].Value;

    [GeneratedRegex(@"image:\s*(\S+)")]
    private static partial Regex ImageLine();
}
