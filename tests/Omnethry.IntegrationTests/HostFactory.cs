using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Omnethry.IntegrationTests;

internal static class HostFactory
{
    public static WebApplicationFactory<Program> Create(string runtime, string? migrator = null, string? webRoot = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            // Not Development, so the developer's local settings never reach a test.
            builder.UseEnvironment("Testing");
            builder.UseSetting("ConnectionStrings:Runtime", runtime);
            builder.UseSetting("ConnectionStrings:Migrator", migrator);
            builder.UseSetting("Web:RootPath", webRoot);
        });
}
