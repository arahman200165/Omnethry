using Microsoft.AspNetCore.Http.Features;
using Omnethry.Host.Security;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Records;

namespace Omnethry.Host.Api;

/// <summary>Reading what happened. Only dates, kinds and identifiers appear in its addresses.</summary>
internal static class HistoryEndpoints
{
    public static void MapHistory(this IEndpointRouteBuilder api)
    {
        api.MapGet("/history",
                (HttpContext http, HistoryQueries history, CancellationToken cancel, DateOnly? from = null,
                    DateOnly? to = null, string[]? kind = null, string[]? action = null, Guid? device = null,
                    string? cursor = null, int? limit = null) =>
                    history.ReadAsync(
                        new HistoryQuery(null, from, to, kind, action, device, cursor, limit), Owner(http), cancel))
            .WithName("getHistory").WithTags("History").RequireAuthorization();
        api.MapGet("/records/{id:guid}/history",
                (Guid id, HttpContext http, HistoryQueries history, CancellationToken cancel, string? cursor = null,
                    int? limit = null) =>
                    history.ReadAsync(new HistoryQuery(id, Cursor: cursor, Limit: limit), Owner(http), cancel))
            .WithName("getRecordHistory").WithTags("History").RequireAuthorization();
        api.MapGet("/history/devices",
                (HttpContext http, HistoryQueries history, CancellationToken cancel) =>
                    history.DevicesAsync(Owner(http), cancel))
            .WithName("getHistoryDevices").WithTags("History").RequireAuthorization();
    }

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
