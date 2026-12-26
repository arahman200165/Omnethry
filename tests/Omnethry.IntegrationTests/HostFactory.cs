using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace Omnethry.IntegrationTests;

internal static class HostFactory
{
    public static WebApplicationFactory<Program> Create(
        string runtime, string? migrator = null, string? webRoot = null,
        IClock? clock = null, ILoggerProvider? logs = null, Action<IWebHostBuilder>? configure = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            // Not Development, so the developer's local settings never reach a test.
            builder.UseEnvironment("Testing");
            builder.UseSetting("ConnectionStrings:Runtime", runtime);
            builder.UseSetting("ConnectionStrings:Migrator", migrator);
            builder.UseSetting("Web:RootPath", webRoot);
            configure?.Invoke(builder);
            builder.ConfigureTestServices(services =>
            {
                if (clock is not null)
                {
                    services.AddSingleton(clock);
                }

                if (logs is not null)
                {
                    services.AddSingleton(logs);
                }
            });
        });
}
