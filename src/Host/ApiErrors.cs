using System.Diagnostics;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace Omnethry.Host;

/// <summary>Every error is problem details with a stable code and a correlation ID.</summary>
public static class ApiErrors
{
    public static IServiceCollection AddApiErrors(this IServiceCollection services)
    {
        services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
        {
            var problem = context.ProblemDetails;
            problem.Extensions.TryAdd("code", CodeFor(problem.Status));
            problem.Extensions["correlationId"] = Activity.Current?.Id ?? context.HttpContext.TraceIdentifier;
            problem.Extensions.Remove("traceId");
        });
        services.AddExceptionHandler<UnhandledErrorHandler>();
        return services;
    }

    private static string CodeFor(int? status) => status switch
    {
        400 => "request.invalid",
        404 => "resource.not_found",
        405 => "request.method_not_allowed",
        _ => "server.error",
    };
}

internal sealed partial class UnhandledErrorHandler(
    IProblemDetailsService problems,
    ILogger<UnhandledErrorHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        // Exception messages can quote record content, so only the type and origin are logged.
        LogUnhandled(exception.GetType().FullName, exception.TargetSite?.DeclaringType?.FullName,
            Activity.Current?.Id ?? httpContext.TraceIdentifier);

        httpContext.Response.StatusCode = StatusCodes.Status500InternalServerError;
        await problems.WriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails = new ProblemDetails { Status = StatusCodes.Status500InternalServerError },
        });
        return true;
    }

    [LoggerMessage(EventId = 2001, Level = LogLevel.Error,
        Message = "Unhandled {ExceptionType} from {Origin}, correlation {CorrelationId}")]
    private partial void LogUnhandled(string? exceptionType, string? origin, string correlationId);
}
