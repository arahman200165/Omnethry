using System.Diagnostics;
using System.Globalization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using Omnethry.Kernel;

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
        401 => "auth.required",
        403 => "auth.forbidden",
        404 => "resource.not_found",
        405 => "request.method_not_allowed",
        413 => "request.too_large",
        415 => "request.unsupported_media_type",
        423 => "session.locked",
        503 => "service.unavailable",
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
        var problem = new ProblemDetails();
        switch (exception)
        {
            case RequestRefusedException refusal:
                Describe(problem, refusal, httpContext.Response);
                break;
            case BadHttpRequestException bad:
                problem.Status = bad.StatusCode;
                break;
            default:
                // Exception messages can quote record content, so only the type and origin are logged.
                LogUnhandled(exception.GetType().FullName, exception.TargetSite?.DeclaringType?.FullName,
                    Activity.Current?.Id ?? httpContext.TraceIdentifier);
                problem.Status = exception is NpgsqlException { IsTransient: true }
                    ? StatusCodes.Status503ServiceUnavailable
                    : StatusCodes.Status500InternalServerError;
                break;
        }

        httpContext.Response.StatusCode = problem.Status!.Value;
        await problems.WriteAsync(new ProblemDetailsContext { HttpContext = httpContext, ProblemDetails = problem });
        return true;
    }

    private static void Describe(ProblemDetails problem, RequestRefusedException refusal, HttpResponse response)
    {
        problem.Status = refusal.Kind switch
        {
            FailureKind.Invalid => StatusCodes.Status422UnprocessableEntity,
            FailureKind.Unauthenticated => StatusCodes.Status401Unauthorized,
            FailureKind.Forbidden => StatusCodes.Status403Forbidden,
            FailureKind.NotFound => StatusCodes.Status404NotFound,
            FailureKind.Conflict => StatusCodes.Status409Conflict,
            FailureKind.Locked => StatusCodes.Status423Locked,
            FailureKind.PreconditionRequired => StatusCodes.Status428PreconditionRequired,
            FailureKind.Throttled => StatusCodes.Status429TooManyRequests,
            FailureKind.Unavailable => StatusCodes.Status503ServiceUnavailable,
            FailureKind.InsufficientStorage => StatusCodes.Status507InsufficientStorage,
            _ => StatusCodes.Status500InternalServerError,
        };
        problem.Extensions["code"] = refusal.Code;
        if (refusal.ComparisonToken is { } token)
        {
            problem.Extensions["comparisonToken"] = token;
        }

        if (refusal.Suggestion is { } suggestion)
        {
            problem.Extensions["suggestion"] = suggestion;
        }

        if (refusal.Path is { } path)
        {
            problem.Extensions["path"] = path;
        }

        if (refusal.Errors is not null)
        {
            problem.Extensions["errors"] = refusal.Errors;
        }

        if (refusal.RetryAfter is { } retry)
        {
            var seconds = (int)Math.Ceiling(retry.TotalSeconds);
            response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
            problem.Extensions["retryAfterSeconds"] = seconds;
        }
    }

    [LoggerMessage(EventId = 2001, Level = LogLevel.Error,
        Message = "Unhandled {ExceptionType} from {Origin}, correlation {CorrelationId}")]
    private partial void LogUnhandled(string? exceptionType, string? origin, string correlationId);
}
