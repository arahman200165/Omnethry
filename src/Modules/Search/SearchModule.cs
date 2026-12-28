using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Npgsql;
using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

public static class SearchModule
{
    public static readonly ModuleManifest Manifest = new("search")
    {
        DependsOn = [new("operations")],
        Schema = SearchDbContext.Schema,
        Commands = [RebuildSearch.Name, CreateView.Name, SaveView.Name, DeleteView.Name],
        Jobs = [IndexRebuild.JobKind],
    };

    public static IServiceCollection AddSearchModule(this IServiceCollection services)
    {
        services.AddSingleton(Manifest);
        services.AddModuleDbContext<SearchDbContext>(SearchDbContext.Schema);
        services.AddScoped<SearchIndexer>();
        services.AddScoped<ISearchIndex>(provider => provider.GetRequiredService<SearchIndexer>());
        services.AddScoped(provider => new SearchQueries(
            provider.GetRequiredService<NpgsqlConnection>(), provider.GetRequiredService<SearchDbContext>(),
            provider.GetRequiredService<ISearchSource>(), provider.GetRequiredService<IOwnerCalendar>(),
            provider.GetRequiredService<ProtectedAccess>(), provider.GetRequiredService<IClock>()));
        services.AddScoped(provider => new ViewQueries(
            provider.GetRequiredService<SearchDbContext>(), provider.GetRequiredService<SearchQueries>()));
        services.AddScoped<IndexRebuild>();
        services.AddScoped<IRecordPurge, SearchPurge>();
        services.AddScoped<ICommandHandler, RebuildSearch>();
        services.AddScoped<ICommandHandler>(provider => new CreateView(
            provider.GetRequiredService<SearchDbContext>(), provider.GetRequiredService<SearchQueries>(),
            provider.GetRequiredService<IChangeNotices>(), provider.GetRequiredService<IClock>()));
        services.AddScoped<ICommandHandler>(provider => new SaveView(
            provider.GetRequiredService<SearchDbContext>(), provider.GetRequiredService<SearchQueries>(),
            provider.GetRequiredService<IChangeNotices>(), provider.GetRequiredService<IClock>()));
        services.AddScoped<ICommandHandler, DeleteView>();
        services.AddScoped<IJobHandler, RebuildJob>();
        services.AddScoped<IRetentionTask, FirstBuild>();
        return services;
    }
}
