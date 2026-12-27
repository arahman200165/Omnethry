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
    private const string UserName = "synthetic-owner";
    private const string Password = "synthetic passphrase 1";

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

        // The reference profile: 10,000 attachments of 10 GiB in all. Their bytes are written only
        // where the folder the host keeps files in can be reached.
        var fileCount = int.Parse(Setting("--files", "10000"), System.Globalization.CultureInfo.InvariantCulture);
        var fileBytes = long.Parse(
            Setting("--file-bytes", "10737418240"), System.Globalization.CultureInfo.InvariantCulture);
        var folder = settings.GetValueOrDefault("--files-directory");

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

        // A host that has just been started is still applying migrations.
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var ready = await client.GetAsync("/health/ready", cancel);
                if (ready.IsSuccessStatusCode || attempt >= 120)
                {
                    break;
                }
            }
            catch (HttpRequestException) when (attempt < 120)
            {
            }

            await Task.Delay(TimeSpan.FromSeconds(1), cancel);
        }

        // What an earlier run wrote, so that a change to the queries can be measured without
        // writing and indexing everything again.
        var reuse = settings.GetValueOrDefault("--reuse");
        if (reuse is null)
        {
            await PostAsync("/api/v1/setup/claim", new
            {
                setupCode = Setting("--setup-code"),
                userName = UserName,
                password = Password,
            });
        }
        else
        {
            await PostAsync("/api/v1/auth/sign-in", new { userName = UserName, password = Password });
        }

        async Task<T> ScalarAsync<T>(string sql)
        {
            await using var connection = new NpgsqlConnection(database);
            await connection.OpenAsync(cancel);
            await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 0 };
            return (T)(await command.ExecuteScalarAsync(cancel) ?? default(T)!);
        }

        Built made;
        if (reuse is null)
        {
            var ownerId = await ScalarAsync<Guid>("SELECT id FROM identity.owner");
            var epoch = (await GetAsync("/api/v1/auth/session")).GetProperty("epoch").GetGuid();

            Console.WriteLine($"Writing {records} synthetic records, seed {seed}.");
            var watch = Stopwatch.StartNew();
            var installation = await ScalarAsync<Guid>("SELECT id FROM operations.installation");
            var written = await CorpusGenerator.WriteAsync(
                database, ownerId, records, seed, cancel,
                new CorpusFiles(
                    fileCount, fileBytes,
                    folder is null ? null : Path.Combine(folder, installation.ToString("N"))));
            var writeSeconds = Math.Round(watch.Elapsed.TotalSeconds);

            Console.WriteLine($"Written in {writeSeconds} s. Building the index.");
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

            made = new Built(written, writeSeconds, Math.Round(watch.Elapsed.TotalSeconds));
            Console.WriteLine($"Built in {made.BuildSeconds} s.");
            await ScalarAsync<object>("VACUUM ANALYZE");
            if (settings.TryGetValue("--keep-corpus", out var kept))
            {
                await File.WriteAllTextAsync(kept, JsonSerializer.Serialize(made, Indented), cancel);
            }
        }
        else
        {
            made = JsonSerializer.Deserialize<Built>(await File.ReadAllTextAsync(reuse, cancel), Indented)!;
        }

        var corpus = made.Corpus;

        async Task<int> SearchAsync(object request, CancellationToken _) =>
            (await PostAsync("/api/v1/search", request))!.Value.GetProperty("items").GetArrayLength();

        // Adding up what files use is asked for whenever the storage page is open.
        var overview = Stopwatch.StartNew();
        await GetAsync("/api/v1/files");
        var overviewMs = Math.Round(overview.Elapsed.TotalMilliseconds, 1);

        var queries = QuerySet.For(corpus);
        var timings = await QuerySet.TimeAsync(queries, rounds, SearchAsync, cancel);
        var layouts = await QuerySet.TimeAsync(QuerySet.Layouts(corpus), rounds, SearchAsync, cancel);

        // Each of these is one request, so they are asked more often to make a p95 of it.
        async Task<int> ReadAsync(object path, CancellationToken _) => (await GetAsync((string)path)).ToString().Length;
        var days = await QuerySet.TimeAsync(
            QuerySet.Days(DateOnly.FromDateTime(DateTime.UtcNow)), 50, ReadAsync, cancel);

        var report = new
        {
            measuredAt = DateTimeOffset.UtcNow,
            corpus = new
            {
                corpus.Records,
                corpus.Seed,
                corpus.Relations,
                corpus.Revisions,
                tags = 500,
                corpus.Files,
                corpus.FileBytes,
                fileBytesOnDisk = folder is not null,
            },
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
            made.WriteSeconds,
            made.BuildSeconds,
            distinctQueries = queries.Count,
            rounds,
            keywordSearch = timings,
            today = days,
            otherLayouts = layouts,
            fileOverviewMs = overviewMs,
        };
        var json = JsonSerializer.Serialize(report, Indented);
        if (settings.TryGetValue("--out", out var path))
        {
            await File.WriteAllTextAsync(path, json + "\n", cancel);
        }

        Console.WriteLine($"{"Category",-20}{"n",6}{"p50",9}{"p95",9}{"max",9}{"hits",7}");
        foreach (var timing in timings.Concat(layouts.Skip(1)).Concat(days.Skip(1)))
        {
            Console.WriteLine(
                $"{timing.Category,-20}{timing.Samples,6}{timing.P50,9}{timing.P95,9}{timing.Max,9}{timing.Hits,7}");
        }

        // The budgets at the host: 95 of every 100 keyword searches within 250 ms, and Today within 500.
        return timings[0].P95 <= 250 && days.Single(t => t.Category == "today").P95 <= 500 ? 0 : 2;
    }

    private sealed record Built(Corpus Corpus, double WriteSeconds, double BuildSeconds);
}
