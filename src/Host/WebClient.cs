using Microsoft.Extensions.FileProviders;

namespace Omnethry.Host;

/// <summary>Serves the built Angular client from the same origin as the API.</summary>
public static class WebClient
{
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

        app.UseDefaultFiles();
        app.UseStaticFiles(Options(app));
    }

    public static void MapWebClientFallback(this WebApplication app)
    {
        foreach (var prefix in ApiPrefixes)
        {
            app.Map($"{prefix}/{{**rest}}", () => TypedResults.NotFound()).ExcludeFromDescription();
        }

        if (app.Environment.WebRootFileProvider.GetFileInfo("index.html").Exists)
        {
            app.MapFallbackToFile("index.html", Options(app));
        }
    }

    private static StaticFileOptions Options(WebApplication app) => new()
    {
        FileProvider = app.Environment.WebRootFileProvider,
        // Built assets carry a content hash in their name; the page that names them must be revalidated.
        OnPrepareResponse = context => context.Context.Response.Headers.CacheControl =
            context.File.Name == "index.html" ? "no-cache" : "public,max-age=31536000,immutable",
    };
}
