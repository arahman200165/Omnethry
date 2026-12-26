using System.Net;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Http.Features;
using Omnethry.Kernel;

namespace Omnethry.Host.Security;

/// <summary>The browser is told to load nothing from anywhere else, and changes are checked for forgery.</summary>
public static class WebSecurity
{
    public const string AntiforgeryHeader = "X-Omnethry-Antiforgery";

    /// <summary>For everything that is not the web page itself.</summary>
    private const string NothingAllowed = "default-src 'none'; frame-ancestors 'none'";

    public static IServiceCollection AddWebSecurity(this IServiceCollection services)
    {
        services.AddAntiforgery(options =>
        {
            options.HeaderName = AntiforgeryHeader;
            options.Cookie.Name = "omnethry_antiforgery";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
            options.SuppressXFrameOptionsHeader = true;
        });
        return services;
    }

    public static string PagePolicy(string nonce) =>
        "default-src 'none'; script-src 'self'; " +
        $"style-src 'self' 'nonce-{nonce}'; " +
        "img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; " +
        "base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    public static void UseSecurityHeaders(this IApplicationBuilder app) => app.Use((context, next) =>
    {
        // Added as the response starts, so that error handling cannot drop them.
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers.TryAdd("Content-Security-Policy", NothingAllowed);
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "DENY";
            // Not no-referrer: browsers would then send "Origin: null" with our own changes.
            headers["Referrer-Policy"] = "same-origin";
            headers["Cross-Origin-Opener-Policy"] = "same-origin";
            headers["Cross-Origin-Resource-Policy"] = "same-origin";
            headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                headers.CacheControl = "no-store";
            }

            return Task.CompletedTask;
        });
        return next(context);
    });

    public static bool IsLoopbackAddress(string url)
    {
        var host = BindingAddress.Parse(url).Host.Trim('[', ']');
        return string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
            || (IPAddress.TryParse(host, out var address) && IPAddress.IsLoopback(address));
    }

    /// <summary>
    /// A change must come from the page this host served. Another program on the same computer
    /// counts as the same site to the browser, so the cookie alone is not enough.
    /// </summary>
    public static void UseSameOrigin(this IApplicationBuilder app) => app.Use((context, next) =>
    {
        var request = context.Request;
        if (IsMutation(request.Method) && UsesCookies(request)
            && !string.Equals(request.Headers.Origin, $"{request.Scheme}://{request.Host}", StringComparison.OrdinalIgnoreCase))
        {
            throw new RequestRefusedException("origin.rejected", FailureKind.Forbidden);
        }

        return next(context);
    });

    public static void UseAntiforgeryCheck(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        if (IsMutation(context.Request.Method) && UsesCookies(context.Request))
        {
            try
            {
                await context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context);
            }
            catch (AntiforgeryValidationException)
            {
                throw new RequestRefusedException("antiforgery.invalid", FailureKind.Forbidden);
            }
        }

        await next(context);
    });

    /// <summary>
    /// Forgery rides on a cookie the browser attaches by itself. A device sends its token on
    /// purpose, and the two ceremonies that give it one carry their own signed proof.
    /// </summary>
    private static bool UsesCookies(HttpRequest request) =>
        !DeviceAuthentication.IsBearer(request)
        && !request.Path.Equals("/api/v1/pairings/redeem", StringComparison.OrdinalIgnoreCase)
        && !request.Path.Equals("/api/v1/device/token", StringComparison.OrdinalIgnoreCase);

    private static bool IsMutation(string method) =>
        !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));
}
