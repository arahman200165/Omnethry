using Microsoft.AspNetCore.Http.Features;
using Omnethry.Host.Security;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Search;

namespace Omnethry.Host.Api;

/// <summary>Searching and the saved views. Every change to a view is a command.</summary>
internal static class SearchEndpoints
{
    public static void MapSearch(this IEndpointRouteBuilder api)
    {
        // A query in the body, so that what the owner types never appears in a URL.
        api.MapPost("/search",
                (SearchRequest request, HttpContext http, SearchQueries search, CancellationToken cancel) =>
                    search.SearchAsync(request, Owner(http), cancel))
            .WithName("search").WithTags("Search").RequireAuthorization();
        api.MapGet("/search/index",
                (HttpContext http, SearchQueries search, CancellationToken cancel) =>
                    search.StatusAsync(Owner(http), cancel))
            .WithName("getSearchIndex").WithTags("Search").RequireAuthorization();
        api.MapGet("/views",
                (HttpContext http, ViewQueries views, CancellationToken cancel) =>
                    views.ListAsync(Owner(http), cancel))
            .WithName("getViews").WithTags("Search").RequireAuthorization();
    }

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
