using Omnethry.Modules.Operations;

namespace Omnethry.Host;

/// <summary>Runs owed work one job at a time, for as long as the host is up.</summary>
internal sealed partial class JobWorker(IServiceScopeFactory scopes, JobSignal signal, ILogger<JobWorker> logger)
    : BackgroundService
{
    // Work committed by another process, such as a console command, is found by looking.
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(2);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Start-up must not wait for the first job.
        await Task.Yield();
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                while (await RunOneAsync(stoppingToken))
                {
                }

                await signal.WaitAsync(PollInterval, stoppingToken);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                // The database may be away. The message can carry connection details.
                LogFailed(exception.GetType().Name);
                await Task.Delay(PollInterval, stoppingToken);
            }
        }
    }

    private async Task<bool> RunOneAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(cancellationToken);
    }

    [LoggerMessage(EventId = 2004, Level = LogLevel.Warning, Message = "Jobs are not running ({ExceptionType})")]
    private partial void LogFailed(string exceptionType);
}
