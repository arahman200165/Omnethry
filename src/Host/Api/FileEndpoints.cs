using System.Diagnostics;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;
using Omnethry.Host.Security;
using Omnethry.Infrastructure.Files;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;
using Omnethry.Modules.Records;

namespace Omnethry.Host.Api;

/// <summary>
/// Reading files, and sending their bytes. Which files a record has is changed by commands; only
/// the bytes come this way, under the epoch (decision 0023).
/// </summary>
internal static class FileEndpoints
{
    public const string PartDigestHeader = "X-Omnethry-Part-Digest";

    public static void MapFiles(this IEndpointRouteBuilder api)
    {
        api.MapGet("/files",
                (HttpContext http, FileQueries files, CancellationToken cancel) =>
                    files.OverviewAsync(Owner(http), cancel))
            .WithName("getFiles").WithTags("Files").RequireAuthorization();
        api.MapGet("/files/quarantine",
                (HttpContext http, FileQueries files, CancellationToken cancel) =>
                    files.QuarantineAsync(Owner(http), cancel))
            .WithName("getQuarantine").WithTags("Files").RequireAuthorization();

        api.MapPost("/uploads",
                (ReserveUpload request, HttpContext http, Uploads uploads, CancellationToken cancel) =>
                    uploads.ReserveAsync(request, Epoch(http), Context(http), cancel))
            .WithName("reserveUpload").WithTags("Files").RequireAuthorization().RequireEpoch();
        api.MapPut("/uploads/{id:guid}/parts/{part:int}", Part)
            .WithName("putUploadPart").WithTags("Files").RequireAuthorization().RequireEpoch()
            .Accepts<Stream>("application/octet-stream")
            .Produces(StatusCodes.Status204NoContent)
            .WithMetadata(new RequestSizeLimitAttribute(FileStorageOptions.DefaultPartBytes + 1024));
        api.MapPost("/uploads/{id:guid}/complete",
                (Guid id, HttpContext http, Uploads uploads, CancellationToken cancel) =>
                    uploads.CompleteAsync(id, Epoch(http), Context(http), cancel))
            .WithName("completeUpload").WithTags("Files").RequireAuthorization().RequireEpoch();

        api.MapGet("/attachments/{id:guid}/content", Content)
            .WithName("getAttachmentContent").WithTags("Files").RequireAuthorization()
            .Produces<Stream>(StatusCodes.Status200OK, "application/octet-stream");
        api.MapGet("/attachments/{id:guid}/preview",
                async (Guid id, HttpContext http, FileQueries files, CancellationToken cancel) =>
                    Results.Stream(await files.PreviewAsync(id, Owner(http), cancel), "image/jpeg"))
            .WithName("getAttachmentPreview").WithTags("Files").RequireAuthorization()
            .Produces<Stream>(StatusCodes.Status200OK, "image/jpeg");
    }

    private static async Task<IResult> Part(
        Guid id, int part, HttpContext http, Uploads uploads, CancellationToken cancel)
    {
        await uploads.PutPartAsync(
            id, part, http.Request.Body, http.Request.Headers[PartDigestHeader].ToString(), Epoch(http),
            Context(http), cancel);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> Content(
        Guid id, HttpContext http, FileQueries files, CancellationToken cancel, bool download = false)
    {
        var file = await files.OpenAsync(id, Owner(http), cancel);

        // The header carries the name, so that it is in no URL.
        var disposition = new ContentDispositionHeaderValue(file.Inline && !download ? "inline" : "attachment");
        disposition.SetHttpFileName(file.Name);
        http.Response.Headers.ContentDisposition = disposition.ToString();
        return Results.Stream(file.Content, file.ContentType, enableRangeProcessing: true);
    }

    /// <summary>Checked by the endpoint's filter before this is read.</summary>
    private static Guid Epoch(HttpContext http) => Guid.Parse(http.Request.Headers[OwnerEndpoints.EpochHeader]!);

    private static Guid Owner(HttpContext http) =>
        http.Features.Get<DeviceState>()?.OwnerId ?? http.Features.GetRequiredFeature<SessionState>().OwnerId;

    private static CommandContext Context(HttpContext http)
    {
        var correlation = Activity.Current?.TraceId.ToString() ?? http.TraceIdentifier;
        if (http.Features.Get<DeviceState>() is { } device)
        {
            return new CommandContext(device.OwnerId, null, false, device.DeviceId, correlation, http.IsLocal());
        }

        var session = http.Features.GetRequiredFeature<SessionState>();
        return new CommandContext(
            session.OwnerId, session.SessionId, session.Locked, Devices.Browser, correlation, http.IsLocal());
    }
}
