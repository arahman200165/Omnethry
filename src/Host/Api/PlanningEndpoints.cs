using Microsoft.AspNetCore.Http.Features;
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
    }

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
