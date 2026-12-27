using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Omnethry.Host.Security;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Planning;

namespace Omnethry.Host.Api;

/// <summary>Reading tasks and projects. Every change is a command, and task lists are searches.</summary>
internal static class PlanningEndpoints
{
    public static void MapPlanning(this IEndpointRouteBuilder api)
    {
        api.MapGet("/records/{id:guid}/planning",
                (Guid id, HttpContext http, PlanningQueries planning, CancellationToken cancel) =>
                    planning.ForRecordAsync(id, Owner(http), cancel))
            .WithName("getRecordPlanning").WithTags("Planning").RequireAuthorization();
        api.MapGet("/projects",
                (HttpContext http, PlanningQueries planning, CancellationToken cancel) =>
                    planning.ProjectsAsync(Owner(http), cancel))
            .WithName("getProjects").WithTags("Planning").RequireAuthorization();
        api.MapGet("/projects/{id:guid}/items",
                (Guid id, HttpContext http, PlanningQueries planning, CancellationToken cancel) =>
                    planning.MembersAsync(id, Owner(http), cancel))
            .WithName("getProjectMembers").WithTags("Planning").RequireAuthorization();
        api.MapGet("/today",
                async (HttpContext http, TodayQueries today, CancellationToken cancel, DateOnly? date = null) =>
                    Tagged(http, await today.ForDayAsync(Owner(http), date, cancel)))
            .WithName("getToday").WithTags("Planning").RequireAuthorization()
            .Produces<TodayView>().Produces(StatusCodes.Status304NotModified);
        api.MapGet("/reminders",
                (HttpContext http, TodayQueries today, CancellationToken cancel) =>
                    today.DueAsync(Owner(http), cancel))
            .WithName("getDueReminders").WithTags("Planning").RequireAuthorization();
        api.MapGet("/reminders/upcoming",
                (HttpContext http, TodayQueries today, CancellationToken cancel) =>
                    today.UpcomingAsync(Owner(http), cancel))
            .WithName("getUpcomingReminders").WithTags("Planning").RequireAuthorization();
        api.MapGet("/planning/hours",
                (HttpContext http, TodayQueries today, CancellationToken cancel) =>
                    today.HoursAsync(Owner(http), cancel))
            .WithName("getWorkingHours").WithTags("Planning").RequireAuthorization();
    }

    /// <summary>
    /// Today changes by the clock as well as by commands, so its tag is made from what it says, apart
    /// from when it said it.
    /// </summary>
    private static IResult Tagged(HttpContext http, TodayView view)
    {
        var json = http.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
        var digest = SHA256.HashData(
            JsonSerializer.SerializeToUtf8Bytes(view with { GeneratedAt = default }, json));
        var tag = new EntityTagHeaderValue($"\"{Convert.ToHexStringLower(digest, 0, 16)}\"");
        http.Response.GetTypedHeaders().ETag = tag;
        return http.Request.GetTypedHeaders().IfNoneMatch.Any(t => t.Compare(tag, useStrongComparison: true))
            ? TypedResults.StatusCode(StatusCodes.Status304NotModified)
            : TypedResults.Ok(view);
    }

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
