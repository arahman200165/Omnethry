namespace Omnethry.Host.Security;

/// <summary>"Edge on Windows": enough to recognise a session, without keeping the whole header.</summary>
internal static class ClientLabel
{
    public static string From(HttpRequest request)
    {
        var agent = request.Headers.UserAgent.ToString();
        var browser = Has(agent, "Edg/") ? "Edge"
            : Has(agent, "Firefox/") ? "Firefox"
            : Has(agent, "OPR/") ? "Opera"
            : Has(agent, "Chrome/") ? "Chrome"
            : Has(agent, "Safari/") ? "Safari"
            : "Browser";
        var system = Has(agent, "Android") ? "Android"
            : Has(agent, "iPhone") || Has(agent, "iPad") ? "iOS"
            : Has(agent, "Windows") ? "Windows"
            : Has(agent, "Mac OS") ? "macOS"
            : Has(agent, "Linux") ? "Linux"
            : null;
        return system is null ? browser : $"{browser} on {system}";
    }

    private static bool Has(string agent, string part) => agent.Contains(part, StringComparison.Ordinal);
}
