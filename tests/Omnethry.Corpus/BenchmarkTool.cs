using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Text.Json;
using Npgsql;
namespace Omnethry.Corpus;

/// <summary>
/// Claims a fresh host, fills it with synthetic records, has it build its index, and times queries
/// against it as a browser would send them. It refuses a host that already has an owner.
/// </summary>
internal static class BenchmarkTool
{
    private static readonly JsonSerializerOptions Indented = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public static async Task<int> Main(string[] args)
    {
        var settings = args.Chunk(2).Where(pair => pair.Length == 2).ToDictionary(pair => pair[0], pair => pair[1]);
        string Setting(string name, string? fallback = null) =>
            settings.GetValueOrDefault(name) ?? fallback ?? throw new ArgumentException($"{name} is required.");

        var address = new Uri(Setting("--url", "http://127.0.0.1:5180"));
        var database = Setting("--database");
        var records = int.Parse(Setting("--records", "100000"), System.Globalization.CultureInfo.InvariantCulture);
        var seed = int.Parse(Setting("--seed", "20261227"), System.Globalization.CultureInfo.InvariantCulture);
        var rounds = int.Parse(Setting("--rounds", "3"), System.Globalization.CultureInfo.InvariantCulture);
        var cancel = CancellationToken.None;

        using var client = new HttpClient(new HttpClientHandler { CookieContainer = new CookieContainer() })
        {
            BaseAddress = address,
            Timeout = TimeSpan.FromMinutes(2),
        };
        client.DefaultRequestHeaders.Add("Origin", address.GetLeftPart(UriPartial.Authority));

        async Task<JsonElement> GetAsync(string path)
        {
            using var response = await client.GetAsync(path, cancel);
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadFromJsonAsync<JsonElement>(cancel);
        }

        async Task<JsonElement?> PostAsync(string path, object body)
        {
            var token = (await GetAsync("/api/v1/auth/antiforgery")).GetProperty("token").GetString()!;
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
            request.Headers.Add("X-Omnethry-Antiforgery", token);
            using var response = await client.SendAsync(request, cancel);
            response.EnsureSuccessStatusCode();
            return response.StatusCode == HttpStatusCode.NoContent
                ? null
                : await response.Content.ReadFromJsonAsync<JsonElement>(cancel);
        }

        await PostAsync("/api/v1/setup/claim", new
        {
            setupCode = Setting("--setup-code"),
            userName = "synthetic-owner",
            password = "synthetic passphrase 1",
        });
        var epoch = (await GetAsync("/api/v1/auth/session")).GetProperty("epoch").GetGuid();

        async Task<T> ScalarAsync<T>(string sql)
        {
            await using var connection = new NpgsqlConnection(database);
            await connection.OpenAsync(cancel);
            await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 0 };
            return (T)(await command.ExecuteScalarAsync(cancel) ?? default(T)!);
        }

        var ownerId = await ScalarAsync<Guid>("SELECT id FROM identity.owner");

        Console.WriteLine($"Writing {records} synthetic records, seed {seed}.");
        var watch = Stopwatch.StartNew();
        var corpus = await CorpusGenerator.WriteAsync(database, ownerId, records, seed, cancel);
        var written = watch.Elapsed;

        Console.WriteLine($"Written in {written.TotalSeconds:0} s. Building the index.");
        watch.Restart();
        await PostAsync("/api/v1/commands", new
        {
            commandId = Guid.NewGuid(),
            epoch,
            type = "search.rebuild",
            version = 1,
            occurredAt = DateTimeOffset.UtcNow,
            payload = new { },
        });
        while (true)
        {
            await Task.Delay(TimeSpan.FromSeconds(2), cancel);
            var status = await GetAsync("/api/v1/search/index");
            if (status.GetProperty("failed").GetBoolean())
            {
                throw new InvalidOperationException("The rebuild failed.");
            }

            if (!status.GetProperty("building").GetBoolean())
            {
                break;
            }
        }

        var built = watch.Elapsed;
        Console.WriteLine($"Built in {built.TotalSeconds:0} s.");
        await ScalarAsync<object>("VACUUM ANALYZE");

        async Task<int> SearchAsync(object request, CancellationToken _) =>
            (await PostAsync("/api/v1/search", request))!.Value.GetProperty("items").GetArrayLength();

        var queries = QuerySet.For(corpus);
        var timings = await QuerySet.TimeAsync(queries, rounds, SearchAsync, cancel);
        var layouts = await QuerySet.TimeAsync(QuerySet.Layouts(corpus), rounds, SearchAsync, cancel);

        var report = new
        {
            measuredAt = DateTimeOffset.UtcNow,
            corpus = new { corpus.Records, corpus.Seed, corpus.Relations, corpus.Revisions, tags = 500 },
            environment = new
            {
                os = RuntimeInformation.OSDescription,
                architecture = RuntimeInformation.ProcessArchitecture.ToString(),
                postgres = await ScalarAsync<string>("SELECT version()"),
                databaseSize = await ScalarAsync<string>("SELECT pg_size_pretty(pg_database_size(current_database()))"),
                indexSize = await ScalarAsync<string>(
                    "SELECT pg_size_pretty(pg_total_relation_size('search.document_a') "
                    + "+ pg_total_relation_size('search.document_b'))"),
                limits = Setting("--limits", "not stated"),
            },
            writeSeconds = Math.Round(written.TotalSeconds),
            buildSeconds = Math.Round(built.TotalSeconds),
            distinctQueries = queries.Count,
            rounds,
            keywordSearch = timings,
            otherLayouts = layouts,
        };
        var json = JsonSerializer.Serialize(report, Indented);
        if (settings.TryGetValue("--out", out var path))
        {
            await File.WriteAllTextAsync(path, json + "\n", cancel);
        }

        Console.WriteLine($"{"Category",-20}{"n",6}{"p50",9}{"p95",9}{"max",9}{"hits",7}");
        foreach (var timing in timings.Concat(layouts.Skip(1)))
        {
            Console.WriteLine(
                $"{timing.Category,-20}{timing.Samples,6}{timing.P50,9}{timing.P95,9}{timing.Max,9}{timing.Hits,7}");
        }

        // The budget: 95 of every 100 keyword searches within 250 ms at the host.
        return timings[0].P95 <= 250 ? 0 : 2;
    }
}
