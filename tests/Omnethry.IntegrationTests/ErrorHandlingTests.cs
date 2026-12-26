using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Omnethry.Host;

namespace Omnethry.IntegrationTests;

public sealed class ErrorHandlingTests
{
    [Fact]
    public async Task Unhandled_errors_are_logged_without_their_message()
    {
        const string content = "SYNTHETIC-RECORD-CONTENT";
        var logger = new RecordingLogger();
        var problems = new RecordingProblems();
        var handler = new UnhandledErrorHandler(problems, logger);

        var handled = await handler.TryHandleAsync(
            new DefaultHttpContext(), new InvalidOperationException(content), TestContext.Current.CancellationToken);

        Assert.True(handled);
        Assert.Equal(500, problems.Written!.ProblemDetails.Status);
        Assert.Null(problems.Written.ProblemDetails.Detail);
        var line = Assert.Single(logger.Lines);
        Assert.Contains(nameof(InvalidOperationException), line, StringComparison.Ordinal);
        Assert.DoesNotContain(content, line, StringComparison.Ordinal);
    }

    private sealed class RecordingProblems : IProblemDetailsService
    {
        public ProblemDetailsContext? Written { get; private set; }

        public ValueTask WriteAsync(ProblemDetailsContext context)
        {
            Written = context;
            return ValueTask.CompletedTask;
        }
    }

    private sealed class RecordingLogger : ILogger<UnhandledErrorHandler>
    {
        public List<string> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception) + exception);
    }
}
