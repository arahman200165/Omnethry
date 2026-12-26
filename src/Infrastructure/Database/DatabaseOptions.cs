namespace Omnethry.Infrastructure.Database;

/// <summary>
/// The running host and the migration step use different database roles, so a
/// compromised request path cannot change the schema.
/// </summary>
public sealed record DatabaseOptions(string RuntimeConnectionString, string? MigratorConnectionString);
