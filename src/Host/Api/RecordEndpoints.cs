using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Omnethry.Host.Security;
using Omnethry.Kernel;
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
        api.MapGet("/records/{id:guid}/revisions",
                (Guid id, HttpContext http, KnowledgeQueries knowledge, CancellationToken cancel,
                        string? cursor = null) =>
                    knowledge.RevisionsAsync(id, Owner(http), cursor, cancel))
            .WithName("getNoteRevisions").WithTags("Records").RequireAuthorization();
        api.MapGet("/records/{id:guid}/revisions/{revisionId:guid}",
                (Guid id, Guid revisionId, HttpContext http, KnowledgeQueries knowledge, CancellationToken cancel) =>
                    knowledge.RevisionAsync(id, revisionId, Owner(http), cancel))
            .WithName("getNoteRevision").WithTags("Records").RequireAuthorization();

        // It changes nothing. The records asked about are in the body, as there can be a hundred.
        api.MapPost("/records/purge-preview",
                (PurgePreviewRequest request, HttpContext http, PurgeQueries purge, CancellationToken cancel) =>
                    purge.PreviewAsync(request, Owner(http), cancel))
            .WithName("previewPurge").WithTags("Records").RequireAuthorization();

        api.MapPost("/records/purge-check",
                (PurgeCheckRequest request, HttpContext http, PurgeQueries purge, CancellationToken cancel) =>
                    purge.CheckAsync(request, Owner(http), cancel))
            .WithName("checkPurged").WithTags("Records").RequireAuthorization();
        api.MapGet("/records/trash-review",
                (HttpContext http, PurgeQueries purge, CancellationToken cancel) =>
                    purge.ReviewAsync(Owner(http), cancel))
            .WithName("getTrashReview").WithTags("Records").RequireAuthorization();

        // A query in the body, so that what the owner types never appears in a URL.
        api.MapPost("/records/lookup",
                (LookupRequest request, HttpContext http, KnowledgeQueries knowledge, CancellationToken cancel) =>
                    knowledge.LookupAsync(request, Owner(http), cancel))
            .WithName("lookupRecords").WithTags("Records").RequireAuthorization();
        api.MapGet("/tags",
                (HttpContext http, KnowledgeQueries knowledge, CancellationToken cancel) =>
                    knowledge.TagsAsync(Owner(http), cancel))
            .WithName("getTags").WithTags("Records").RequireAuthorization();
        api.MapGet("/lenses",
                (HttpContext http, KnowledgeQueries knowledge, CancellationToken cancel) =>
                    knowledge.LensesAsync(Owner(http), cancel))
            .WithName("getLenses").WithTags("Records").RequireAuthorization();
    }

    private static void List(IEndpointRouteBuilder api, string path, string name, RecordView view) =>
        api.MapGet(path,
                (HttpContext http, RecordQueries records, CancellationToken cancel, string? cursor = null,
                    int? limit = null, string? lens = null) =>
                    records.ListAsync(view, Owner(http), cursor, limit, Named(lens), cancel))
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

        // Links, tags and the Inbox state can all change without a new revision of this record, so
        // the tag is made from everything the answer says.
        var json = http.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
        var digest = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(record, json));
        var tag = new EntityTagHeaderValue($"\"{record.Revision}-{Convert.ToHexStringLower(digest, 0, 12)}\"");
        http.Response.GetTypedHeaders().ETag = tag;
        return http.Request.GetTypedHeaders().IfNoneMatch.Any(t => t.Compare(tag, useStrongComparison: true))
            ? TypedResults.StatusCode(StatusCodes.Status304NotModified)
            : TypedResults.Ok(record);
    }

    private static Lens? Named(string? lens) => lens switch
    {
        null or "" => null,
        "work" => Lens.Work,
        "personal" => Lens.Personal,
        _ => throw RequestRefusedException.Field("lens", "lens.unsupported"),
    };

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;
}
