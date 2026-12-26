using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Npgsql.EntityFrameworkCore.PostgreSQL.Infrastructure;
using Omnethry.Kernel;

namespace Omnethry.Infrastructure.Database;

/// <summary>A module's own schema and migration history.</summary>
/// <param name="Connect">
/// Builds a context for a given role. Changing the connection string of an existing
/// context would silently drop the NodaTime type mapping.
/// </param>
public sealed record ModuleDatabase(Type ContextType, string Schema, Func<string, DbContext> Connect);

/// <summary>Runs after a module's migrations, with the migration role.</summary>
public interface IModuleSeeder
{
    Task SeedAsync(DbContext context, CancellationToken cancellationToken);

    Type ContextType { get; }
}

public static class ModuleDatabaseRegistration
{
    public static IServiceCollection AddModuleDbContext<TContext>(this IServiceCollection services, string schema)
        where TContext : DbContext
    {
        services.TryAddSingleton(provider =>
        {
            var builder = new NpgsqlDataSourceBuilder(
                provider.GetRequiredService<DatabaseOptions>().RuntimeConnectionString);
            builder.UseNodaTime();
            return builder.Build();
        });
        services.TryAddScoped(provider => provider.GetRequiredService<NpgsqlDataSource>().CreateConnection());
        services.TryAddScoped<IUnitOfWork, UnitOfWork>();
        services.AddDbContext<TContext>((provider, options) => options
            .UseNpgsql(provider.GetRequiredService<NpgsqlConnection>(), npgsql => npgsql.Configure(schema))
            .UseSnakeCaseNamingConvention());
        services.AddSingleton(new ModuleDatabase(typeof(TContext), schema, connectionString =>
        {
            var options = new DbContextOptionsBuilder<TContext>();
            options.UseModuleDatabase(connectionString, schema);
            return (DbContext)Activator.CreateInstance(typeof(TContext), options.Options)!;
        }));
        return services;
    }

    /// <summary>Shared by the host, the migration step and design-time tooling.</summary>
    public static DbContextOptionsBuilder UseModuleDatabase(
        this DbContextOptionsBuilder options, string connectionString, string schema) =>
        options
            .UseNpgsql(connectionString, npgsql => npgsql.Configure(schema))
            .UseSnakeCaseNamingConvention();

    private static void Configure(this NpgsqlDbContextOptionsBuilder npgsql, string schema) =>
        npgsql.UseNodaTime().MigrationsHistoryTable("__ef_migrations_history", schema);
}
