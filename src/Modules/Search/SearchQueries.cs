using System.Buffers.Text;
using System.Data;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using Npgsql;
using NpgsqlTypes;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>
/// Searches the index for its owner. Results come in tiers: the ID, the exact title, the start of a
/// title, then matches in the text from the closest kind to the loosest, newest first within each.
/// </summary>
public sealed class SearchQueries
{
    public const int DefaultPageSize = 50;
    public const int LargestPageSize = 100;
    public const int PinLimit = 50;

    private const int SnippetRead = 2000;

    /// <summary>Lower than the default, so that a swapped or missing letter is still found.</summary>
    private const string TypoThreshold = "0.45";

    private readonly NpgsqlConnection connection;
    private readonly SearchDbContext database;
    private readonly ISearchSource source;
    private readonly IOwnerCalendar calendar;
    private readonly ProtectedAccess access;
    private readonly IClock clock;

    internal SearchQueries(
        NpgsqlConnection connection, SearchDbContext database, ISearchSource source, IOwnerCalendar calendar,
        ProtectedAccess access, IClock clock)
    {
        this.access = access;
        this.connection = connection;
        this.database = database;
        this.source = source;
        this.calendar = calendar;
        this.clock = clock;
    }

    public async Task<SearchIndexStatus> StatusAsync(Guid ownerId, CancellationToken cancellationToken)
    {
        var state = await database.State.AsNoTracking().SingleAsync(cancellationToken);
        var records = await source.CountAsync(cancellationToken);
        return Status(state, records);
    }

    private static SearchIndexStatus Status(IndexState state, long? records) => new(
        state.State == IndexState.Building, state.State == IndexState.Failed, state.BuiltAt?.ToDateTimeOffset(),
        records ?? 0);

    public async Task<SearchPage> SearchAsync(
        SearchRequest request, Guid ownerId, CancellationToken cancellationToken)
    {
        var size = request.Limit switch
        {
            null => DefaultPageSize,
            >= 1 and <= LargestPageSize => request.Limit.Value,
            _ => throw RequestRefusedException.Field("limit", "limit.out_of_range"),
        };
        var pinned = request.Pinned?.Distinct().ToList() ?? [];
        if (pinned.Count > PinLimit)
        {
            throw RequestRefusedException.Field("pinned", "items.count");
        }

        // Protected records have to be asked for and opened.
        request = request with { IncludeRestricted = request.IncludeRestricted && access.Revealed };
        var typed = request.Query?.Trim() ?? string.Empty;
        var id = AsId(typed);
        var terms = id is null ? QueryText.Parse(typed, request.Literal) : [];
        var cursor = ReadCursor(request.Cursor);

        // Read before the transaction, through other modules' own contexts.
        var lenses = new Dictionary<string, Guid[]>();
        foreach (var lens in FilterCompiler.LensesIn(request.Filter))
        {
            lenses[lens] = [.. await source.LensTagsAsync(lens, ownerId, cancellationToken)];
        }

        var zone = await calendar.ZoneAsync(cancellationToken);
        var state = await database.State.AsNoTracking().SingleAsync(cancellationToken);
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        try
        {
            // One picture of the index for every statement, even if a rebuild swaps it meanwhile.
            await using var transaction = await connection.BeginTransactionAsync(
                IsolationLevel.RepeatableRead, cancellationToken);
            await using (var settings = new NpgsqlCommand(
                $"SET LOCAL statement_timeout = '5s'; SET LOCAL pg_trgm.word_similarity_threshold = {TypoThreshold}",
                connection))
            {
                await settings.ExecuteNonQueryAsync(cancellationToken);
            }

            var run = await RunAsync(request, ownerId, state.Active, zone, lenses, cancellationToken);
            var page = await run.PageAsync(id, typed, terms, pinned, cursor, size, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return page with { Index = Status(state, null) };
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.QueryCanceled)
        {
            throw new RequestRefusedException("search.timed_out", FailureKind.Throttled);
        }
    }

    /// <summary>
    /// Whether the words find some of these records and no other, in anything they say or once
    /// said. It reads inside the caller's transaction.
    /// </summary>
    internal async Task<bool> FindsOnlyAsync(
        string query, bool literal, Guid ownerId, IReadOnlySet<Guid> ids, CancellationToken cancellationToken)
    {
        List<Term> terms;
        try
        {
            terms = QueryText.Parse(query.Trim(), literal);
        }
        catch (RequestRefusedException)
        {
            return false;
        }

        if (terms.Count == 0)
        {
            return false;
        }

        var active = await database.State.AsNoTracking().Select(s => s.Active).SingleAsync(cancellationToken);
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        var run = await RunAsync(
            new SearchRequest(IncludeRestricted: true), ownerId, active, DateTimeZone.Utc,
            new Dictionary<string, Guid[]>(), cancellationToken);

        // One more than there are, so that any other match shows.
        var found = await run.MatchingAsync(terms, ids.Count + 1, cancellationToken);
        return found.Count > 0 && found.All(ids.Contains);
    }

    /// <summary>Checks a filter as it would be run, without running it.</summary>
    internal async Task CheckAsync(FilterNode filter, Guid ownerId, CancellationToken cancellationToken)
    {
        var tags = await database.Tags.AsNoTracking().Where(t => t.OwnerId == ownerId)
            .ToDictionaryAsync(t => t.Id, cancellationToken);
        var lenses = FilterCompiler.LensesIn(filter).ToDictionary(l => l, _ => Array.Empty<Guid>());
        var active = await database.State.AsNoTracking().Select(s => s.Active).SingleAsync(cancellationToken);
        var rows = active == "a"
            ? database.Set<IndexRowA>().Where(r => r.OwnerId == ownerId && r.Kind == "project").Select(r => r.RecordId)
            : database.Set<IndexRowB>().Where(r => r.OwnerId == ownerId && r.Kind == "project").Select(r => r.RecordId);
        var projects = (await rows.ToListAsync(cancellationToken)).ToHashSet();
        var values = new SqlValues();
        new FilterCompiler(
                values, tags, lenses, DateTimeZone.Utc, clock.GetCurrentInstant(), SearchIndexer.Table(active),
                values.Id(ownerId), projects)
            .Compile(filter);
    }

    private async Task<Run> RunAsync(
        SearchRequest request, Guid ownerId, string table, DateTimeZone zone,
        IReadOnlyDictionary<string, Guid[]> lenses, CancellationToken cancellationToken)
    {
        var tags = new Dictionary<Guid, IndexedTag>();
        await using (var command = new NpgsqlCommand("SELECT id, path FROM search.tag WHERE owner_id = $1", connection))
        {
            command.Parameters.Add(new NpgsqlParameter<Guid> { TypedValue = ownerId });
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var tag = new IndexedTag { Id = reader.GetGuid(0), OwnerId = ownerId, Path = reader.GetString(1) };
                tags[tag.Id] = tag;
            }
        }

        var projects = new HashSet<Guid>();
        if (request.Filter is not null)
        {
            await using var command = new NpgsqlCommand(
                $"SELECT record_id FROM {SearchIndexer.Table(table)} WHERE owner_id = $1 AND kind = 'project'",
                connection);
            command.Parameters.Add(new NpgsqlParameter<Guid> { TypedValue = ownerId });
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                projects.Add(reader.GetGuid(0));
            }
        }

        var values = new SqlValues();
        var now = clock.GetCurrentInstant();
        var owner = values.Id(ownerId);
        var compiler = new FilterCompiler(
            values, tags, lenses, zone, now, SearchIndexer.Table(table), owner, projects);
        List<string> scope = [$"d.owner_id = {owner}"];
        if (request.Filter is { } filter)
        {
            scope.Add(compiler.Compile(filter));
        }

        // Archived, trashed and restricted records appear only when asked for.
        var visible = request.IncludeRestricted ? "true" : "d.sensitivity <> 'restricted'";
        scope.Add(visible);
        if (!compiler.NamesState)
        {
            scope.Add("NOT d.archived AND NOT d.trashed");
        }

        return new Run(
            connection, values, SearchIndexer.Table(table), SearchIndexer.Words(table), owner,
            string.Join(" AND ", scope),
            $"d.owner_id = {owner} AND {visible} AND NOT d.trashed", tags, request, zone, now);
    }

    private static Guid? AsId(string typed)
    {
        var text = typed.StartsWith("omn:", StringComparison.OrdinalIgnoreCase) ? typed[4..] : typed;
        return Guid.TryParseExact(text, "D", out var id) ? id : null;
    }

    private sealed record Cursor(int Stage, string[] Keys);

    private static string Encode(Cursor cursor) => Base64Url.EncodeToString(JsonSerializer.SerializeToUtf8Bytes(cursor));

    private static Cursor? ReadCursor(string? cursor)
    {
        if (string.IsNullOrEmpty(cursor))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<Cursor>(Base64Url.DecodeFromChars(cursor)) is { Keys: not null } read
                ? read
                : throw Bad();
        }
        catch (Exception exception) when (exception is FormatException or JsonException or ArgumentException)
        {
            throw Bad();
        }

        static RequestRefusedException Bad() => RequestRefusedException.Field("cursor", "cursor.invalid");
    }

    /// <summary>A column or expression the results are ordered by.</summary>
    private sealed record Key(string Sql, bool Descending, NpgsqlDbType Type);

    private sealed record Row(SearchItem Item, string[] Keys);

    /// <summary>Where a statement looks.</summary>
    private enum Source
    {
        /// <summary>The whole table, as the database sees fit.</summary>
        Any,

        /// <summary>The newest records only.</summary>
        Newest,

        /// <summary>The whole table, through the word and trigram indexes.</summary>
        Indexes,
    }

    /// <summary>One search against one table.</summary>
    private sealed class Run(
        NpgsqlConnection connection,
        SqlValues values,
        string table,
        string vocabulary,
        string owner,
        string scope,
        string pinScope,
        IReadOnlyDictionary<Guid, IndexedTag> tags,
        SearchRequest request,
        DateTimeZone zone,
        Instant now)
    {
        private static readonly SearchMatch[] Levels =
        [
            SearchMatch.Title, SearchMatch.Tag, SearchMatch.Text, SearchMatch.WordForm, SearchMatch.Inside,
            SearchMatch.EarlierVersion, SearchMatch.Typo,
        ];

        /// <summary>
        /// How many of the newest records are read first. Where matches are common they fill a page,
        /// and where they are not, the word and trigram indexes find them quickly. Reading records
        /// in date order without this limit reads every one of them when nothing matches.
        /// </summary>
        private const int Newest = 3000;

        /// <summary>The most matches worth fetching up front, to search among them alone.</summary>
        private const int FewMatches = 2000;

        /// <summary>The most words a fragment is spelled out into. One in more is a common one.</summary>
        private const int MostWords = 200;

        private IReadOnlyList<Term> terms = [];

        /// <summary>For each word typed, the words it is inside of, unless there are too many to list.</summary>
        private readonly Dictionary<string, string[]?> containing = new(StringComparer.Ordinal);

        public async Task<SearchPage> PageAsync(
            Guid? id, string typed, IReadOnlyList<Term> wanted, List<Guid> pinned, Cursor? cursor, int size,
            CancellationToken cancellationToken)
        {
            await LookForAsync(wanted, cancellationToken);
            var excluded = pinned.Count == 0 ? "true" : $"d.record_id <> ALL({values.Ids(pinned)})";
            var where = $"{scope} AND {excluded}";
            var ordered = request.Group != SearchGroup.None || request.Sort != SearchSort.Relevance;

            List<Row> rows;
            string? next = null;
            if (id is { } only)
            {
                rows = cursor is null
                    ? await ReadAsync($"{where} AND d.record_id = {values.Id(only)}", ByChange(), null, 1,
                        SearchMatch.Id, null, cancellationToken)
                    : [];
            }
            else if (typed.Length > 0 && terms.Count == 0)
            {
                // Punctuation alone names nothing.
                rows = [];
            }
            else if (terms.Count > 0 && !ordered)
            {
                (rows, next) = await TiersAsync(where, cursor, size, cancellationToken);
            }
            else
            {
                (rows, next) = await OrderedAsync(where, cursor, size, cancellationToken);
            }

            IReadOnlyList<SearchItem>? shown = null;
            if (cursor is null && pinned.Count > 0)
            {
                var found = await ReadAsync(
                    $"{pinScope} AND d.record_id = ANY({values.Ids(pinned)})", ByChange(), null, PinLimit,
                    SearchMatch.Listed, null, cancellationToken);
                shown = [.. pinned.Select(p => found.FirstOrDefault(r => r.Item.Id == p)?.Item).OfType<SearchItem>()];
            }

            return new SearchPage([.. rows.Select(r => r.Item)], new SearchIndexStatus(false, false, null, 0), next, shown);
        }

        private async Task LookForAsync(IReadOnlyList<Term> wanted, CancellationToken cancellationToken)
        {
            terms = wanted;
            foreach (var word in terms.Where(t => !t.Exact).Select(t => t.Words[0]).Distinct(StringComparer.Ordinal))
            {
                if (word.Length >= SearchIndexer.ShortestInside)
                {
                    containing[word] = await ContainingAsync(word, cancellationToken);
                }
            }
        }

        /// <summary>
        /// The owner's records the words are found in, in any state. Not guesses at a misspelling.
        /// </summary>
        public async Task<List<Guid>> MatchingAsync(
            IReadOnlyList<Term> wanted, int limit, CancellationToken cancellationToken)
        {
            await LookForAsync(wanted, cancellationToken);
            var level = Array.IndexOf(Levels, SearchMatch.EarlierVersion);
            var sql = $"SELECT d.record_id FROM {table} d WHERE d.owner_id = {owner} AND {Matching(level)} "
                + $"LIMIT {Number(limit)}";
            var found = new List<Guid>();
            await using var command = values.Command(connection, sql);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                found.Add(reader.GetGuid(0));
            }

            return found;
        }

        /// <summary>As much of the title as the index that puts titles in order holds.</summary>
        private const string TitleKey = "left(d.title_words, 200)";

        private static List<Key> ByChange() =>
        [
            new("d.updated_at", true, NpgsqlDbType.TimestampTz),
            new("d.record_id", true, NpgsqlDbType.Uuid),
        ];

        /// <summary>
        /// One statement for each tier, stopping as soon as the page is full, so that common words
        /// cost no more than rare ones.
        /// </summary>
        private async Task<(List<Row>, string?)> TiersAsync(
            string where, Cursor? cursor, int size, CancellationToken cancellationToken)
        {
            var tiers = Tiers();
            var rows = new List<(Row Row, int Stage)>();
            var keys = ByChange();

            // The loosest level holds every other one. When even it is sparse among the newest
            // records, its matches are fetched once and the tiers search only those.
            var loosest = $"{where} AND {Matching(Levels.Length - 1)}";
            Guid[]? all = null;
            if (!await FillsAsync(loosest, size + 1, cancellationToken))
            {
                all = await FewAsync(loosest, cancellationToken);
                if (all is { Length: 0 })
                {
                    return ([], null);
                }

                if (all is not null)
                {
                    where = $"d.record_id = ANY({values.Ids(all)}) AND {where}";
                }
            }

            for (var stage = cursor?.Stage ?? 0; stage < tiers.Count && rows.Count <= size; stage++)
            {
                var (condition, match) = tiers[stage];
                if (condition is null)
                {
                    continue;
                }

                var tier = $"{where} AND {condition}";
                var after = cursor is not null && cursor.Stage == stage ? cursor.Keys : null;
                var wanted = size + 1 - rows.Count;

                // A title that is or begins with the words has an index of its own.
                var found = all is null && match is not (SearchMatch.ExactTitle or SearchMatch.TitleStart)
                    ? await ReadAsync(tier, keys, after, wanted, match, null, cancellationToken, from: Source.Newest)
                    : [];
                if (found.Count < wanted)
                {
                    found = await ReadAsync(
                        tier, keys, after, wanted, match, null, cancellationToken, from: Source.Indexes);
                }

                rows.AddRange(found.Select(r => (r, stage)));
            }

            var next = rows.Count > size ? Encode(new Cursor(rows[size - 1].Stage, rows[size - 1].Row.Keys)) : null;
            return ([.. rows.Take(size).Select(r => r.Row)], next);
        }

        private async Task<string[]?> ContainingAsync(string word, CancellationToken cancellationToken)
        {
            var sql = $"SELECT word FROM {vocabulary} WHERE owner_id = {owner} "
                + $"AND word LIKE {values.Text($"%{word}%")} LIMIT {Number(MostWords + 1)}";
            var found = new List<string>();
            await using var command = values.Command(connection, sql);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                found.Add(reader.GetString(0));
            }

            return found.Count > MostWords ? null : [.. found];
        }

        /// <summary>The newest records, as something to select from.</summary>
        private string NewestRecords(string? after) =>
            $"(SELECT * FROM {table} d WHERE d.owner_id = {owner}{(after is null ? null : $" AND {after}")} "
            + $"ORDER BY d.updated_at DESC, d.record_id DESC LIMIT {Number(Newest)})";

        /// <summary>Whether the newest records alone hold this many matches.</summary>
        private async Task<bool> FillsAsync(string condition, int wanted, CancellationToken cancellationToken)
        {
            var sql = $"SELECT count(*) FROM (SELECT 1 FROM {NewestRecords(null)} d WHERE {condition} "
                + $"LIMIT {Number(wanted)}) matches";
            await using var command = values.Command(connection, sql);
            return (long)(await command.ExecuteScalarAsync(cancellationToken))! >= wanted;
        }

        private static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);

        /// <summary>The records that match, or nothing when there are more than a few.</summary>
        private async Task<Guid[]?> FewAsync(string condition, CancellationToken cancellationToken)
        {
            // Without plain index scans, and so without the date-ordered one, the database uses the
            // word and trigram indexes where they narrow things down, and otherwise reads only until
            // it has too many.
            var sql =
                $"""
                SET LOCAL enable_indexscan = off;
                SELECT d.record_id FROM {table} d WHERE {condition}
                LIMIT {Number(FewMatches + 1)};
                SET LOCAL enable_indexscan = on;
                """;

            var found = new List<Guid>();
            await using var command = values.Command(connection, sql);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                found.Add(reader.GetGuid(0));
            }

            return found.Count > FewMatches ? null : [.. found];
        }

        private List<(string? Condition, SearchMatch Match)> Tiers()
        {
            var (exact, start) = TitleConditions();
            var tiers = new List<(string?, SearchMatch)>
            {
                (exact, SearchMatch.ExactTitle),
                ($"{start} AND NOT {exact}", SearchMatch.TitleStart),
            };
            string? before = null;
            for (var level = 0; level < Levels.Length; level++)
            {
                var condition = Matching(level);
                tiers.Add(condition == before
                    ? (null, Levels[level])
                    : (before is null
                        ? $"{condition} AND NOT {start}"
                        : $"{condition} AND NOT {before} AND NOT {start}", Levels[level]));
                before = condition;
            }

            return tiers;
        }

        private (string Exact, string Start) TitleConditions()
        {
            var words = terms.SelectMany(t => t.Words).ToList();
            var padded = SearchText.Padded(words);
            return (
                $"d.title_words = {values.Text(padded)}",
                $"d.title_words LIKE {values.Text(padded.TrimEnd() + "%")}");
        }

        /// <summary>That every term is found, looking as far as this level.</summary>
        private string Matching(int level) =>
            $"({string.Join(" AND ", terms.Select(t => Matching(t, level)))})";

        private string Matching(Term term, int level)
        {
            var found = new List<string>();
            var tagged = tags.Values.Where(t => Tagged(t, term)).Select(t => t.Id).Order().ToList();
            if (level >= 1 && tagged.Count > 0)
            {
                found.Add($"d.tag_ids && {values.Ids(tagged)}");
            }

            if (term.Exact)
            {
                var phrase = values.Text($"% {term.Joined} %");
                found.Add(level >= 2 ? $"d.words LIKE {phrase}" : $"d.title_words LIKE {phrase}");
                return $"({string.Join(" OR ", found)})";
            }

            // Words hold only letters, digits and marks, so none needs escaping here.
            var word = term.Words[0];
            var prefix = values.Text($"'{word}':*");
            found.Add(level >= 2
                ? $"d.text_vector @@ to_tsquery('simple', {prefix})"
                : $"d.title_vector @@ to_tsquery('simple', {prefix})");
            if (level >= 3)
            {
                found.Add($"d.stem_vector @@ plainto_tsquery('english', {values.Text(word)})");
            }

            if (level >= 4 && containing.TryGetValue(word, out var within))
            {
                if (within is null)
                {
                    found.Add($"d.words LIKE {values.Text($"%{word}%")}");
                }
                else if (within.Length > 0)
                {
                    var any = values.Text(string.Join(" | ", within.Select(w => $"'{w}'")));
                    found.Add($"d.text_vector @@ to_tsquery('simple', {any})");
                }
            }

            if (level >= 5)
            {
                found.Add($"d.history_words LIKE {values.Text(word.Length >= 3 ? $"%{word}%" : $"% {word}%")}");
            }

            if (level >= 6 && word.Length >= 4)
            {
                found.Add($"d.title_words %> {values.Text(word)}");
            }

            return $"({string.Join(" OR ", found)})";
        }

        private static bool Tagged(IndexedTag tag, Term term)
        {
            var words = SearchText.Words(tag.Path);
            return term.Exact
                ? SearchText.Padded(words).Contains($" {term.Joined} ", StringComparison.Ordinal)
                : words.Any(w => w.StartsWith(term.Words[0], StringComparison.Ordinal));
        }

        /// <summary>One statement in a chosen order or under headings.</summary>
        private async Task<(List<Row>, string?)> OrderedAsync(
            string where, Cursor? cursor, int size, CancellationToken cancellationToken)
        {
            var keys = new List<Key>();
            string? heading = null;
            if (request.Group != SearchGroup.None)
            {
                heading = Heading();
                // Months in date order are already in month order, and dates have an index.
                var followsDates = request.Group == SearchGroup.Month && request.Sort != SearchSort.Title
                    && (request.Sort != SearchSort.Relevance || terms.Count == 0);
                if (!followsDates)
                {
                    keys.Add(new Key(heading, request.Group == SearchGroup.Month, NpgsqlDbType.Text));
                }
            }

            string? tier = null;
            if (terms.Count > 0)
            {
                // The loosest level holds every other one.
                where = $"{where} AND {Matching(Levels.Length - 1)}";
                if (await FewAsync(where, cancellationToken) is { } few)
                {
                    where = $"d.record_id = ANY({values.Ids(few)}) AND {where}";
                }
                if (request.Sort == SearchSort.Relevance)
                {
                    var (exact, start) = TitleConditions();
                    var cases = Enumerable.Range(0, Levels.Length - 1)
                        .Select(level => $"WHEN {Matching(level)} THEN {level + 2}");
                    tier = $"(CASE WHEN {exact} THEN 0 WHEN {start} THEN 1 {string.Join(' ', cases)} "
                        + $"ELSE {Levels.Length + 1} END)";
                    keys.Add(new Key(tier, false, NpgsqlDbType.Integer));
                }
            }

            switch (request.Sort)
            {
                case SearchSort.Priority:
                    keys.Add(new Key("d.rank", false, NpgsqlDbType.Integer));
                    keys.Add(new Key("d.estimate", false, NpgsqlDbType.Integer));
                    keys.Add(new Key("d.planned", false, NpgsqlDbType.Date));
                    keys.Add(new Key("d.record_id", false, NpgsqlDbType.Uuid));
                    break;
                case SearchSort.Due:
                    keys.Add(new Key("d.due", false, NpgsqlDbType.Date));
                    keys.Add(new Key("d.record_id", false, NpgsqlDbType.Uuid));
                    break;
                case SearchSort.Planned:
                    keys.Add(new Key("d.planned", false, NpgsqlDbType.Date));
                    keys.Add(new Key("d.record_id", false, NpgsqlDbType.Uuid));
                    break;
                case SearchSort.Estimate:
                    keys.Add(new Key("d.estimate", false, NpgsqlDbType.Integer));
                    keys.Add(new Key("d.record_id", false, NpgsqlDbType.Uuid));
                    break;
                case SearchSort.Created:
                    keys.Add(new Key("d.created_at", true, NpgsqlDbType.TimestampTz));
                    keys.Add(new Key("d.record_id", true, NpgsqlDbType.Uuid));
                    break;
                case SearchSort.Title:
                    keys.Add(new Key(TitleKey, false, NpgsqlDbType.Text));
                    keys.Add(new Key("d.record_id", false, NpgsqlDbType.Uuid));
                    break;
                default:
                    keys.AddRange(ByChange());
                    break;
            }

            var rows = await ReadAsync(
                where, keys, cursor?.Keys, size + 1, SearchMatch.Listed, heading, cancellationToken, tier);
            var next = rows.Count > size ? Encode(new Cursor(0, rows[size - 1].Keys)) : null;
            return ([.. rows.Take(size)], next);
        }

        private string Heading() => request.Group switch
        {
            SearchGroup.Kind => "d.kind",
            SearchGroup.State =>
                "(CASE WHEN d.trashed THEN '4' WHEN d.archived THEN '3' "
                + $"WHEN d.inbox_open IS TRUE AND d.inbox_at > {values.Add(now, NpgsqlDbType.TimestampTz)} THEN '2' "
                + "WHEN d.inbox_open IS TRUE THEN '1' ELSE '0' END)",
            // A record shows once, under the first of its tags, with the untagged last. The leading
            // digit says which, as no character reliably sorts after every other.
            SearchGroup.Tag =>
                "COALESCE('0' || (SELECT min(t.path) FROM search.tag t WHERE t.id = ANY(d.tag_ids)), '1')",
            // What is being done comes first, then what can be, then what cannot yet.
            SearchGroup.Status =>
                "(CASE d.status WHEN 'doing' THEN '1' WHEN 'open' THEN '2' WHEN 'waiting' THEN '3' "
                + "WHEN 'done' THEN '4' WHEN 'cancelled' THEN '5' WHEN 'active' THEN '6' WHEN 'onHold' THEN '7' "
                + "WHEN 'completed' THEN '8' ELSE '9' END)",
            SearchGroup.Priority => "d.rank::text",
            // By title, then by project, so that two of one title stay apart; what has none comes last.
            SearchGroup.Project =>
                $"COALESCE((SELECT '0' || lower(left(g.title, 200)) || chr(1) || g.record_id || chr(1) || g.title "
                + $"FROM {table} g WHERE g.record_id = d.container_id AND {Shown("g")}), '1')",
            _ => $"to_char({(request.Sort == SearchSort.Created ? "d.created_at" : "d.updated_at")} "
                + $"AT TIME ZONE {values.Text(zone.Id)}, 'YYYY-MM')",
        };

        private string? HeadingName(string? raw) => request.Group switch
        {
            SearchGroup.State => raw switch
            {
                "4" => "trashed",
                "3" => "archived",
                "2" => "deferred",
                "1" => "inbox",
                _ => "active",
            },
            SearchGroup.Tag => raw == "1" ? string.Empty : raw?[1..],
            SearchGroup.Status => raw switch
            {
                "1" => "doing",
                "2" => "open",
                "3" => "waiting",
                "4" => "done",
                "5" => "cancelled",
                "6" => "active",
                "7" => "onHold",
                "8" => "completed",
                _ => string.Empty,
            },
            SearchGroup.Priority => raw switch
            {
                "5" => "none",
                "9" => string.Empty,
                _ => "p" + raw,
            },
            SearchGroup.Project => raw == "1" ? string.Empty : raw?[(raw.LastIndexOf('\u0001') + 1)..],
            _ => raw,
        };

        /// <summary>A restricted project's title is not shown unless restricted records are asked for.</summary>
        private string Shown(string alias) =>
            request.IncludeRestricted ? "true" : $"{alias}.sensitivity <> 'restricted'";

        /// <summary>The condition for coming after the row these keys were taken from.</summary>
        private string After(IReadOnlyList<Key> keys, string[] last)
        {
            if (last.Length != keys.Count)
            {
                throw RequestRefusedException.Field("cursor", "cursor.invalid");
            }

            var names = keys.Select((key, i) => values.Add(Parse(last[i], key.Type), key.Type)).ToList();
            if (keys.All(k => k.Descending == keys[0].Descending))
            {
                return $"({string.Join(", ", keys.Select(k => k.Sql))}) {(keys[0].Descending ? '<' : '>')} "
                    + $"({string.Join(", ", names)})";
            }

            var either = keys.Select((key, i) =>
            {
                var same = keys.Take(i).Select((earlier, n) => $"{earlier.Sql} = {names[n]}");
                return $"({string.Join(" AND ", same.Append($"{key.Sql} {(key.Descending ? '<' : '>')} {names[i]}"))})";
            });
            return $"({string.Join(" OR ", either)})";
        }

        private static object Parse(string value, NpgsqlDbType type)
        {
            try
            {
                return type switch
                {
                    NpgsqlDbType.TimestampTz =>
                        Instant.FromUnixTimeTicks(long.Parse(value, CultureInfo.InvariantCulture)),
                    NpgsqlDbType.Uuid => Guid.ParseExact(value, "D"),
                    NpgsqlDbType.Integer => int.Parse(value, CultureInfo.InvariantCulture),
                    NpgsqlDbType.Date => LocalDatePattern.Iso.Parse(value).GetValueOrThrow(),
                    _ => value,
                };
            }
            catch (Exception exception) when (exception is FormatException or OverflowException or ArgumentException
                or UnparsableValueException)
            {
                throw RequestRefusedException.Field("cursor", "cursor.invalid");
            }
        }

        private async Task<List<Row>> ReadAsync(
            string where, IReadOnlyList<Key> keys, string[]? after, int limit, SearchMatch match, string? heading,
            CancellationToken cancellationToken, string? tier = null, Source from = Source.Any)
        {
            var beyond = after is null ? null : After(keys, after);
            if (beyond is not null)
            {
                where = $"{where} AND {beyond}";
            }

            var source = from == Source.Newest ? NewestRecords(beyond) : table;

            // Only the piece of the text around the first word is read, however long the text is.
            var needle = values.Text(terms.Count > 0 ? terms[0].Words[0] : string.Empty);
            var start = $"greatest(1, strpos(lower(d.body), {needle}) - 100)";
            var order = string.Join(", ", keys.Select(k => k.Sql + (k.Descending ? " DESC" : string.Empty)));
            var sql =
                $"""
                SELECT d.record_id, d.kind, d.title, d.sensitivity, d.created_at, d.updated_at, d.archived, d.trashed,
                    d.inbox_open, d.inbox_at, d.source, d.tag_ids,
                    substring(d.body from {start} for {SnippetRead}), {start} > 1,
                    {heading ?? "NULL"}, {tier ?? "0"}, {TitleKey},
                    d.revision, d.status, d.rank, d.estimate, d.due, d.planned, d.container_id,
                    (SELECT c.title FROM {table} c WHERE c.record_id = d.container_id AND {Shown("c")}),
                    d.steps_done, d.steps_total, d.note
                FROM {source} d
                WHERE {where}
                ORDER BY {order}
                LIMIT {Number(limit)}
                """;
            if (from == Source.Indexes)
            {
                sql = $"SET LOCAL enable_indexscan = off;\n{sql};\nSET LOCAL enable_indexscan = on;";
            }

            var rows = new List<Row>();
            await using var command = values.Command(connection, sql);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var id = reader.GetGuid(0);
                var created = reader.GetFieldValue<Instant>(4);
                var updated = reader.GetFieldValue<Instant>(5);
                var group = heading is null ? null : reader.GetString(14);
                var level = reader.GetInt32(15);
                var matched = tier is null ? match : level switch
                {
                    0 => SearchMatch.ExactTitle,
                    1 => SearchMatch.TitleStart,
                    _ => Levels[Math.Min(level - 2, Levels.Length - 1)],
                };
                var state = reader.GetBoolean(7) ? SearchState.Trashed
                    : reader.GetBoolean(6) ? SearchState.Archived
                    : !reader.IsDBNull(8) && reader.GetBoolean(8)
                        ? reader.GetFieldValue<Instant>(9) > now ? SearchState.Deferred : SearchState.Inbox
                        : SearchState.Active;
                var item = new SearchItem(
                    id,
                    reader.GetString(1),
                    Excerpts.Whole(reader.GetString(2), terms),
                    matched,
                    state,
                    Enum.Parse<Sensitivity>(reader.GetString(3), ignoreCase: true),
                    created.ToDateTimeOffset(),
                    updated.ToDateTimeOffset(),
                    [.. reader.GetFieldValue<Guid[]>(11).Select(t => tags.GetValueOrDefault(t)?.Path)
                        .OfType<string>().Order(StringComparer.OrdinalIgnoreCase)],
                    // A protected record is listed by its title, with nothing of its text.
                    reader.GetString(3) == "restricted"
                        ? null
                        : Excerpts.Piece(reader.GetString(12), terms, reader.GetBoolean(13)),
                    reader.IsDBNull(10) ? null : reader.GetString(10),
                    HeadingName(group),
                    reader.GetInt64(17),
                    Plan(reader));

                var last = keys.Select(key => key.Sql switch
                {
                    "d.updated_at" => Ticks(updated),
                    "d.created_at" => Ticks(created),
                    "d.record_id" => id.ToString(),
                    "d.rank" => reader.GetInt32(19).ToString(CultureInfo.InvariantCulture),
                    "d.estimate" => reader.GetInt32(20).ToString(CultureInfo.InvariantCulture),
                    "d.due" => LocalDatePattern.Iso.Format(reader.GetFieldValue<LocalDate>(21)),
                    "d.planned" => LocalDatePattern.Iso.Format(reader.GetFieldValue<LocalDate>(22)),
                    TitleKey => reader.GetString(16),
                    _ when key.Sql == tier => level.ToString(CultureInfo.InvariantCulture),
                    _ => group!,
                }).ToArray();
                rows.Add(new Row(item, last));
            }

            return rows;
        }

        private static SearchPlan? Plan(NpgsqlDataReader reader)
        {
            var status = reader.IsDBNull(18) ? null : reader.GetString(18);
            var rank = reader.GetInt32(19);
            var estimate = reader.GetInt32(20);
            var due = reader.GetFieldValue<LocalDate>(21);
            var planned = reader.GetFieldValue<LocalDate>(22);
            var project = reader.IsDBNull(23) ? (Guid?)null : reader.GetGuid(23);
            return status is null && project is null && due == SearchIndexer.NoDate
                ? null
                : new SearchPlan(
                    status,
                    rank is >= 1 and <= 4 ? rank : null,
                    estimate == int.MaxValue ? null : estimate,
                    due == SearchIndexer.NoDate ? null : due.ToDateOnly(),
                    planned == SearchIndexer.NoDate ? null : planned.ToDateOnly(),
                    project,
                    reader.IsDBNull(24) ? null : reader.GetString(24),
                    reader.GetInt32(25),
                    reader.GetInt32(26),
                    reader.IsDBNull(27) ? null : reader.GetString(27));
        }

        private static string Ticks(Instant instant) =>
            instant.ToUnixTimeTicks().ToString(CultureInfo.InvariantCulture);
    }
}
