using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Omnethry.Infrastructure.Database;

/// <summary>Ready means reachable and at exactly the schema this release expects.</summary>
public sealed partial class DatabaseReadiness(
    IServiceScopeFactory scopes,
    IEnumerable<ModuleDatabase> modules,
    ILogger<DatabaseReadiness> logger)
{
    public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        try
        {
            foreach (var module in modules)
            {
                await using var scope = scopes.CreateAsyncScope();
                var context = (DbContext)scope.ServiceProvider.GetRequiredService(module.ContextType);
                var applied = await context.Database.GetAppliedMigrationsAsync(cancellationToken);
                if (!applied.SequenceEqual(context.Database.GetMigrations()))
                {
                    return false;
                }
            }

            return true;
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            // The exception message can carry connection details, so only its type is logged.
            LogUnavailable(exception.GetType().Name);
            return false;
        }
    }

    [LoggerMessage(EventId = 1002, Level = LogLevel.Warning, Message = "Database not ready ({ExceptionType})")]
    private partial void LogUnavailable(string exceptionType);
}
