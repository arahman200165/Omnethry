using Microsoft.AspNetCore.Http.Features;
using Microsoft.Net.Http.Headers;
using Omnethry.Host.Security;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Records;

namespace Omnethry.Host.Api;

/// <summary>Reading records. Every change to one is a command.</summary>
internal static class RecordEndpoints
{
    public static void MapRecords(this IEndpointRouteBuilder api)
    {
        api.MapGet("/records/{id:guid}", Record).WithName("getRecord").WithTags("Records")
            .RequireAuthorization().Produces<RecordDetail>().Produces(StatusCodes.Status304NotModified);
        // A path for each list, because query values would be matched by their C# names.
        List(api, "/records", "getRecords", RecordView.Active);
        List(api, "/records/archived", "getArchivedRecords", RecordView.Archived);
        List(api, "/records/trashed", "getTrashedRecords", RecordView.Trash);
        Inbox(api, "/inbox", "getInbox", InboxView.Open);
        Inbox(api, "/inbox/deferred", "getDeferredInbox", InboxView.Deferred);
    }

    private static void List(IEndpointRouteBuilder api, string path, string name, RecordView view) =>
        api.MapGet(path,
                (HttpContext http, RecordQueries records, CancellationToken cancel, string? cursor = null,
                    int? limit = null) => records.ListAsync(view, Owner(http), cursor, limit, cancel))
            .WithName(name).WithTags("Records").RequireAuthorization();

    private static void Inbox(IEndpointRouteBuilder api, string path, string name, InboxView view) =>
        api.MapGet(path,
                (HttpContext http, RecordQueries records, CancellationToken cancel, string? cursor = null,
                    int? limit = null) => records.InboxAsync(view, Owner(http), cursor, limit, cancel))
            .WithName(name).WithTags("Records").RequireAuthorization();

    private static async Task<IResult> Record(
        Guid id, HttpContext http, RecordQueries records, CancellationToken cancel)
    {
        var record = await records.GetAsync(id, Owner(http), cancel);

        // The Inbox state can change with the day alone, without a new revision.
        var tag = new EntityTagHeaderValue(
            $"\"{record.Revision}-{record.Inbox?.State.ToString() ?? "none"}\"");
        http.Response.GetTypedHeaders().ETag = tag;
        return http.Request.GetTypedHeaders().IfNoneMatch.Any(t => t.Compare(tag, useStrongComparison: true))
            ? TypedResults.StatusCode(StatusCodes.Status304NotModified)
            : TypedResults.Ok(record);
    }

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
