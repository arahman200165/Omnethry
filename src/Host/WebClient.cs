using System.Security.Cryptography;
using Microsoft.Extensions.FileProviders;
using Omnethry.Host.Security;

namespace Omnethry.Host;

/// <summary>Serves the built Angular client from the same origin as the API.</summary>
public static class WebClient
{
    private const string Page = "index.html";

    private static readonly string[] ApiPrefixes = ["/api", "/health"];

    public static void UseWebClient(this WebApplication app, string? rootPath)
    {
        if (rootPath is not null)
        {
            var fullPath = Path.GetFullPath(rootPath, app.Environment.ContentRootPath);
            if (!Directory.Exists(fullPath))
            {
                throw new DirectoryNotFoundException("Web:RootPath does not exist. Build the web client first.");
            }

            app.Environment.WebRootFileProvider = new PhysicalFileProvider(fullPath);
        }
        else if (!Directory.Exists(app.Environment.WebRootPath))
        {
            return; // Development: the Angular dev server serves the client.
        }

        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = app.Environment.WebRootFileProvider,
            // Built assets carry a content hash in their name. The page itself is served below, with a nonce.
            OnPrepareResponse = context =>
                context.Context.Response.Headers.CacheControl = "public,max-age=31536000,immutable",
        });
    }

    public static void MapWebClientFallback(this WebApplication app)
    {
        foreach (var prefix in ApiPrefixes)
        {
            app.Map($"{prefix}/{{**rest}}", () => TypedResults.NotFound()).ExcludeFromDescription();
        }

        if (app.Environment.WebRootFileProvider.GetFileInfo(Page).Exists)
        {
            Delegate page = (HttpContext context) => ServePage(context, app.Environment.WebRootFileProvider);
            app.MapFallback(page);
            app.MapGet($"/{Page}", page).ExcludeFromDescription();
        }
    }

    /// <summary>
    /// Angular adds its component styles as it runs. A fresh nonce on each response lets those
    /// through without allowing any other inline style.
    /// </summary>
    private static async Task<IResult> ServePage(HttpContext context, IFileProvider files)
    {
        await using var stream = files.GetFileInfo(Page).CreateReadStream();
        using var reader = new StreamReader(stream);
        var html = await reader.ReadToEndAsync(context.RequestAborted);

        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
        context.Response.Headers.ContentSecurityPolicy = WebSecurity.PagePolicy(nonce);
        context.Response.Headers.CacheControl = "no-cache, no-store";
        return TypedResults.Content(
            html.Replace("<app-root", $"<app-root ngCspNonce=\"{nonce}\"", StringComparison.Ordinal),
            "text/html; charset=utf-8");
    }
}
