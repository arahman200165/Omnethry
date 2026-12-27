using System.Diagnostics;

namespace Omnethry.Corpus;

/// <param name="Category">What kind of question it is. Never anything from the data.</param>
public sealed record Query(string Category, object Request);

/// <summary>Milliseconds from sending a query to holding its whole answer.</summary>
public sealed record Timing(string Category, int Samples, double P50, double P95, double Max, double Hits);

/// <summary>The mixed queries the keyword search budget is measured with.</summary>
public static class QuerySet
{
    private static readonly string[] Notes = ["note"];
    private static readonly string[] AnyFile = ["any"];
    private static readonly string[] Tasks = ["task"];
    private static readonly string[] Unfinished = ["open", "doing", "waiting"];
    private static readonly string[] No = ["no"];
    private static readonly string[] Urgent = ["p1", "p2"];
    private static readonly string[] OneQuarter = ["2024-01-01", "2024-03-31"];

    public static IReadOnlyList<Query> For(Corpus corpus)
    {
        var queries = new List<Query>();
        void Add(string category, int count, Func<int, object> make) =>
            queries.AddRange(Enumerable.Range(0, count).Select(i => new Query(category, make(i))));

        string Common(int i) => corpus.CommonWords[i % corpus.CommonWords.Count];
        string Word(int i) => corpus.Words[i % corpus.Words.Count];
        object Text(string query) => new { query };

        Add("common word", 15, i => Text(Common(i)));
        Add("word", 10, i => Text(Word(i)));
        Add("prefix", 10, i => Text(Word(i + 10)[..3]));
        Add("rare word", 10, i => Text(corpus.RareWords[i % corpus.RareWords.Count]));
        Add("two words", 10, i => Text($"{Common(i)} {Word(i + 20)}"));
        Add("phrase", 10, i => Text($"\"{corpus.Phrases[i % corpus.Phrases.Count]}\""));
        Add("word and kind", 5, i => new { query = Common(i), filter = new { field = "kind", values = Notes } });
        Add("word and tag", 5, i => new
        {
            query = Common(i + 5),
            filter = new { field = "tag", values = new[] { corpus.Tags[i % corpus.Tags.Count].ToString() } },
        });
        Add("word and dates", 5, i => new
        {
            query = Common(i + 10),
            filter = new { field = "created", values = OneQuarter },
        });
        Add("filters only", 5, i => new
        {
            filter = new { field = "kind", values = new[] { i % 2 == 0 ? "task" : "capture" } },
        });
        // The Tasks list and the board, as the clients ask for them.
        Add("task list", 6, i => new
        {
            filter = new
            {
                all = new object[]
                {
                    new { field = "kind", values = Tasks },
                    new { field = "status", values = Unfinished },
                    new { field = "onHold", values = No },
                },
            },
            sort = "priority",
            group = i % 2 == 0 ? "status" : "project",
        });
        Add("one project", 5, i => new
        {
            filter = new { field = "project", values = new[] { corpus.Projects[i % corpus.Projects.Count].ToString() } },
            sort = "due",
        });
        Add("word and planning", 5, i => new
        {
            query = Common(i + 15),
            filter = new { field = "priority", values = Urgent },
        });
        Add("inside a word", 5, i => Text(Word(i + 30)[1..]));
        Add("typo", 4, i =>
        {
            // Two neighbouring letters the wrong way round.
            var word = corpus.CommonWords[(i * 3) + 2];
            return Text($"{word[..2]}{word[3]}{word[2]}{word[4..]}");
        });
        Add("identifier", 3, i => Text(corpus.Ids[i].ToString()));
        Add("nothing", 3, i => Text($"zzyzx{i}none"));
        if (corpus.FileNames.Count > 0)
        {
            Add("file name", 5, i => Text(corpus.FileNames[i % corpus.FileNames.Count]));
            Add("word with a file", 5, i => new
            {
                query = Common(i),
                filter = new { field = "file", values = AnyFile },
            });
        }
        return queries;
    }

    /// <summary>
    /// What Today and the reminder queue are read with: today, a day ahead, a day gone, the queue and
    /// a phone's alarms. The request is the address.
    /// </summary>
    public static IReadOnlyList<Query> Days(DateOnly today)
    {
        string Day(int from) => $"/api/v1/today?date={today.AddDays(from):yyyy-MM-dd}";
        return
        [
            new("today", "/api/v1/today"),
            new("a day ahead", Day(3)),
            new("a day gone", Day(-30)),
            new("due queue", "/api/v1/reminders"),
            new("phone alarms", "/api/v1/reminders/upcoming"),
        ];
    }

    /// <summary>Other ways of asking, reported beside the budgeted queries.</summary>
    public static IReadOnlyList<Query> Layouts(Corpus corpus) =>
    [
        new("sorted by title", new { query = corpus.CommonWords[0], sort = "title" }),
        new("sorted by change", new { query = corpus.CommonWords[1], sort = "updated" }),
        new("grouped by tag", new { query = corpus.CommonWords[2], group = "tag" }),
        new("grouped by month", new { group = "month" }),
    ];

    /// <summary>
    /// Runs each query once to warm up, then times the given number of rounds. A failed query stops
    /// the run: a fast wrong answer is not a result.
    /// </summary>
    public static async Task<IReadOnlyList<Timing>> TimeAsync(
        IReadOnlyList<Query> queries, int rounds, Func<object, CancellationToken, Task<int>> search,
        CancellationToken cancellationToken)
    {
        foreach (var query in queries)
        {
            await search(query.Request, cancellationToken);
        }

        var samples = new List<(string Category, double Milliseconds, int Hits)>();
        for (var round = 0; round < rounds; round++)
        {
            foreach (var query in queries)
            {
                var watch = Stopwatch.StartNew();
                var hits = await search(query.Request, cancellationToken);
                samples.Add((query.Category, watch.Elapsed.TotalMilliseconds, hits));
            }
        }

        return
        [
            Summary("all", samples),
            .. samples.GroupBy(s => s.Category).Select(g => Summary(g.Key, [.. g])),
        ];
    }

    private static Timing Summary(
        string category, IReadOnlyList<(string Category, double Milliseconds, int Hits)> samples)
    {
        var sorted = samples.Select(s => s.Milliseconds).Order().ToList();
        double At(double share) => Math.Round(sorted[(int)Math.Ceiling(share * sorted.Count) - 1], 1);
        return new Timing(
            category, sorted.Count, At(0.5), At(0.95), At(1), Math.Round(samples.Average(s => s.Hits), 1));
    }
}
