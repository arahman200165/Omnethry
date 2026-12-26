using Microsoft.AspNetCore.Http.HttpResults;
using Omnethry.Infrastructure.Database;

namespace Omnethry.Host;

/// <summary>Anonymous probes, so they report a status word and nothing else.</summary>
public sealed record HealthReport(HealthStatus Status);

public enum HealthStatus
{
    Ok,
    Unavailable,
}

public static class Health
{
    public static void MapHealth(this IEndpointRouteBuilder routes)
    {
        var health = routes.MapGroup("/health").WithTags("Health");

        health.MapGet("/live", () => TypedResults.Ok(new HealthReport(HealthStatus.Ok)))
            .WithName("getLiveness");

        health.MapGet("/ready", GetReadiness).WithName("getReadiness")
            .Produces<HealthReport>(StatusCodes.Status503ServiceUnavailable);
    }

    private static async Task<Results<Ok<HealthReport>, JsonHttpResult<HealthReport>>> GetReadiness(
        DatabaseReadiness readiness, CancellationToken cancellationToken) =>
        await readiness.IsReadyAsync(cancellationToken)
            ? TypedResults.Ok(new HealthReport(HealthStatus.Ok))
            : TypedResults.Json(new HealthReport(HealthStatus.Unavailable),
                statusCode: StatusCodes.Status503ServiceUnavailable);
}
