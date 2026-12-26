using Microsoft.EntityFrameworkCore;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Host;

/// <summary>Checks the built-in modules against each other as the host starts.</summary>
internal static class Composition
{
    public static void Verify(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var provider = scope.ServiceProvider;

        ModuleComposition.Verify(
            [.. provider.GetServices<ModuleManifest>()],
            new ModuleRegistrations(
                [.. provider.GetServices<ICommandHandler>()
                    .Select(h => h.Version == 1 ? h.Type : $"{h.Type}@{h.Version}")],
                [.. provider.GetServices<IJobHandler>().Select(h => h.Kind)],
                [.. provider.GetServices<IEventSubscriber>().Select(s => s.Name)],
                [.. provider.GetServices<ModuleDatabase>().Where(HasMigrations).Select(m => m.Schema)]));
    }

    private static bool HasMigrations(ModuleDatabase module)
    {
        // Reads the compiled migrations; nothing connects.
        using var context = module.Connect("Host=unused");
        return context.Database.GetMigrations().Any();
    }
}
