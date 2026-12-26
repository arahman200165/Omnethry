using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Omnethry.Infrastructure.Database;

public sealed class NewerSchemaException(string schema)
    : InvalidOperationException($"Schema '{schema}' was migrated by a newer release. Upgrade the host.");

public sealed partial class DatabaseMigrator(
    IServiceScopeFactory scopes,
    DatabaseOptions options,
    IEnumerable<ModuleDatabase> modules,
    ILogger<DatabaseMigrator> logger)
{
    // Any constant works; it only has to be the same for every Omnethry process.
    private const long DeploymentLockKey = 0x4F4D4E45;

    public async Task MigrateAsync(CancellationToken cancellationToken = default)
    {
        var connectionString = options.MigratorConnectionString
            ?? throw new InvalidOperationException("ConnectionStrings:Migrator is required to migrate.");

        // Unpooled, so that closing the connection really does release the lock.
        var unpooled = new NpgsqlConnectionStringBuilder(connectionString) { Pooling = false };
        await using var lockConnection = new NpgsqlConnection(unpooled.ConnectionString);
        await lockConnection.OpenAsync(cancellationToken);
        await using (var command = new NpgsqlCommand("SELECT pg_advisory_lock($1)", lockConnection))
        {
            command.Parameters.AddWithValue(DeploymentLockKey);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        foreach (var module in modules)
        {
            await using var scope = scopes.CreateAsyncScope();
            await using var context = module.Connect(connectionString);

            var applied = await context.Database.GetAppliedMigrationsAsync(cancellationToken);
            if (applied.Except(context.Database.GetMigrations()).Any())
            {
                throw new NewerSchemaException(module.Schema);
            }

            await context.Database.MigrateAsync(cancellationToken);
            foreach (var seeder in scope.ServiceProvider.GetServices<IModuleSeeder>()
                         .Where(s => s.ContextType == module.ContextType))
            {
                await seeder.SeedAsync(context, cancellationToken);
            }

            LogMigrated(module.Schema);
        }
    }

    [LoggerMessage(EventId = 1001, Level = LogLevel.Information, Message = "Schema {Schema} is current")]
    private partial void LogMigrated(string schema);
}
