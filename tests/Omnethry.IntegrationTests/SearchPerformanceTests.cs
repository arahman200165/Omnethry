using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Omnethry.Corpus;
using Omnethry.Modules.Operations;

namespace Omnethry.IntegrationTests;

/// <summary>
/// A small run of the benchmark, to catch a query that stopped working or became far slower. The
/// budget itself is measured with `node ops/perf/run.mjs`, on 100,000 records.
/// </summary>
[Collection(SharedDatabase.Name)]
[Trait("Category", "Database")]
public sealed class SearchPerformanceTests(PostgresFixture postgres)
{
    private const int Records = 3000;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_benchmark_query_answers_over_a_built_corpus()
    {
        await using var host = await TestHost.StartAsync(
            postgres, builder => builder.UseSetting("Jobs:Enabled", "false"));
        var browser = await host.ClaimAsync();
        await using var connection = new NpgsqlConnection(host.Database.Migrator);
        await connection.OpenAsync(Cancel);
        await using var owner = new NpgsqlCommand("SELECT id FROM identity.owner", connection);
        var ownerId = (Guid)(await owner.ExecuteScalarAsync(Cancel))!;
        var corpus = await CorpusGenerator.WriteAsync(
            host.Database.Migrator, ownerId, Records, 7, Cancel, new CorpusFiles(300, 300 * 1024));

        var response = await browser.CommandAsync("search.rebuild");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        while (true)
        {
            await using var scope = host.Factory.Services.CreateAsyncScope();
            if (!await scope.ServiceProvider.GetRequiredService<JobRunner>().RunNextAsync(Cancel))
            {
                break;
            }
        }

        var status = await browser.GetAsync("/api/v1/search/index");
        Assert.False(status.GetProperty("failed").GetBoolean());
        Assert.Equal(Records, status.GetProperty("records").GetInt64());

        async Task<int> SearchAsync(object request, CancellationToken cancel)
        {
            var found = await browser.PostAsync("/api/v1/search", request);
            Assert.Equal(HttpStatusCode.OK, found.StatusCode);
            var page = await found.Content.ReadFromJsonAsync<JsonElement>(cancel);
            return page.GetProperty("items").GetArrayLength();
        }

        var queries = QuerySet.For(corpus);
        Assert.Equal(126, queries.Count);
        var timings = await QuerySet.TimeAsync(queries, 1, SearchAsync, Cancel);
        await QuerySet.TimeAsync(QuerySet.Layouts(corpus), 1, SearchAsync, Cancel);

        var days = await QuerySet.TimeAsync(
            QuerySet.Days(DateOnly.FromDateTime(DateTime.UtcNow)), 1,
            async (path, _) => (await browser.GetAsync((string)path)).ToString().Length, Cancel);
        Assert.True(days[0].P95 < 5000, $"Today's p95 was {days[0].P95} ms");

        // Generous, because a shared build machine is slow and noisy.
        Assert.True(timings[0].P95 < 2000, $"p95 was {timings[0].P95} ms");
        foreach (var category in (string[])["common word", "rare word", "phrase", "identifier", "typo", "file name", "word with a file"])
        {
            Assert.True(timings.Single(t => t.Category == category).Hits > 0, $"{category} found nothing");
        }

        Assert.Equal(0, timings.Single(t => t.Category == "nothing").Hits);
    }
}
