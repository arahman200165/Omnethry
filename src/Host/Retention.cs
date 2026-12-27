using Omnethry.Kernel;

namespace Omnethry.Host;

/// <summary>Runs each module's expiry rules at startup and then daily.</summary>
internal sealed partial class RetentionService(IServiceScopeFactory scopes, ILogger<RetentionService> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromDays(1));
        do
        {
            await using var scope = scopes.CreateAsyncScope();
            foreach (var task in scope.ServiceProvider.GetServices<IRetentionTask>())
            {
                // One module's failure, such as a disk it cannot read, does not stop the others.
                try
                {
                    await task.PruneAsync(stoppingToken);
                }
                catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
                {
                    // Tried again tomorrow. The message can carry connection details.
                    LogFailed(exception.GetType().Name);
                }
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    [LoggerMessage(EventId = 2002, Level = LogLevel.Warning, Message = "Retention did not run ({ExceptionType})")]
    private partial void LogFailed(string exceptionType);
}
