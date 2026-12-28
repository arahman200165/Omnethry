using Npgsql;
using NpgsqlTypes;

namespace Omnethry.Corpus;

/// <summary>
/// What was written, and enough about it to ask questions that have answers. The same seed and
/// size give the same data.
/// </summary>
public sealed record Corpus(
    int Seed,
    int Records,
    int Relations,
    int Revisions,
    IReadOnlyList<string> CommonWords,
    IReadOnlyList<string> Words,
    IReadOnlyList<string> RareWords,
    IReadOnlyList<string> Phrases,
    IReadOnlyList<Guid> Ids,
    IReadOnlyList<Guid> Tags,
    int Files,
    long FileBytes,
    IReadOnlyList<string> FileNames,
    IReadOnlyList<Guid> Projects);

/// <param name="Count">How many attachments to put on records.</param>
/// <param name="TotalBytes">What they add up to, roughly.</param>
/// <param name="Folder">
/// Where to write their bytes, as the installation's own folder of files. Left out, only the rows are
/// written, which is all that search reads.
/// </param>
public sealed record CorpusFiles(int Count, long TotalBytes, string? Folder = null);

/// <summary>
/// Writes synthetic records straight into the tables, far faster than a command each could, with the
/// shape of a heavily used installation: captures, notes, tasks and projects, tags, links and note history.
/// The search index is left empty, to be built the way the owner would build it.
/// </summary>
public static class CorpusGenerator
{
    private static readonly DateTime Start = new(2022, 12, 27, 0, 0, 0, DateTimeKind.Utc);
    private const int Minutes = 4 * 365 * 24 * 60;
    private const int ProjectEvery = 500;

    private static readonly string[] Common =
    [
        "report", "meeting", "invoice", "garden", "kitchen", "review", "plan", "budget", "travel", "health",
        "project", "idea", "list", "call", "order", "repair", "renew", "letter", "school", "bicycle",
        "warranty", "receipt", "recipe", "running", "reading", "painting", "insurance", "account", "window",
        "table", "coffee", "paper", "music", "doctor", "train", "market", "water", "light", "family", "friend",
    ];

    private static readonly string[] Syllables =
    [
        "ba", "co", "du", "fe", "gi", "ha", "jo", "ka", "lu", "me", "ni", "po", "ra", "se", "ti", "vo", "wa",
        "ze", "cha", "shu", "tra", "plo", "ens", "ard", "ill", "orm", "ant", "ust",
    ];

    public static async Task<Corpus> WriteAsync(
        string connectionString, Guid ownerId, int records, int seed, CancellationToken cancellationToken,
        CorpusFiles? files = null)
    {
        var random = new Random(seed);
        var vocabulary = Vocabulary(random, 20_000);
        var rare = Enumerable.Range(0, 20).Select(i => $"qorvex{Letters(i)}").ToList();
        var phrases = new List<string>();
        var device = Guid.Parse("0193f000-0000-7000-8000-000000000001");

        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var tags = await TagsAsync(connection, ownerId, random, vocabulary, cancellationToken);
        var made = Enumerable.Range(0, records).Select(i =>
        {
            var at = Start.AddMinutes((long)i * Minutes / records).AddSeconds(random.Next(60));
            // A fifth are tasks, two fifths notes and two fifths captures, but for a project now and then.
            var kind = i % ProjectEvery == 4 ? "project" : (i % 5) switch { 0 => "task", 1 or 2 => "note", _ => "capture" };
            return new Made(Id(random, at), kind, at, i);
        }).ToList();

        // Each rare word goes into a handful of records and nowhere else.
        var planted = made.Where(m => m.Index % Math.Max(1, records / (rare.Count * 5)) == 3)
            .Select((m, n) => (m.Index, Word: rare[n % rare.Count]))
            .ToDictionary(p => p.Index, p => p.Word);

        var texts = new Dictionary<int, (string Title, string Text, string? Body)>();
        foreach (var record in made)
        {
            var title = Sentence(random, vocabulary, random.Next(2, 7));
            var captured = Sentence(random, vocabulary, random.Next(5, 40));
            string? body = null;
            if (record.Kind == "note")
            {
                // Mostly a few paragraphs, with a long one now and then.
                var length = random.Next(200) == 0 ? random.Next(3000, 6000) : random.Next(30, 300);
                body = Sentence(random, vocabulary, length);
            }

            if (planted.TryGetValue(record.Index, out var word))
            {
                captured = $"{captured} {word}";
                body = body is null ? null : $"{body} {word}";
            }

            if (phrases.Count < 40 && record.Index % Math.Max(1, records / 50) == 7)
            {
                var words = (body ?? captured).Split(' ');
                var from = random.Next(Math.Max(1, words.Length - 3));
                phrases.Add(string.Join(' ', words.Skip(from).Take(3)));
            }

            texts[record.Index] = (title, captured, body);
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.entity (id, owner_id, kind, title, sensitivity, own_sensitivity, revision, created_at, "
            + "updated_at, archived_at, trashed_at) FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in made)
            {
                var sensitivity = random.Next(100) switch { 0 => "restricted", < 6 => "private", _ => "ordinary" };
                var updated = record.At.AddMinutes(random.Next(60 * 24 * 30));
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(record.Kind, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(texts[record.Index].Title, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(sensitivity, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(sensitivity, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(1L, NpgsqlDbType.Bigint, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
                await copy.WriteAsync(updated, NpgsqlDbType.TimestampTz, cancellationToken);
                await WriteAsync(copy, random.Next(10) == 0 ? updated : null, cancellationToken);
                await WriteAsync(copy, random.Next(50) == 0 ? updated : null, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.capture (entity_id, text, source, captured_at, received_at) FROM STDIN (FORMAT BINARY)",
            cancellationToken))
        {
            // Every capture, and every task and a few notes, which began as one.
            foreach (var record in made.Where(m => m.Kind is "capture" or "task" || (m.Kind == "note" && m.Index % 10 == 1)))
            {
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(texts[record.Index].Text, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(random.Next(2) == 0 ? "web" : "android", NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.inbox_entry (entity_id, owner_id, filed_at, closed_by_conversion, surfaced_at) "
            + "FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in made.Where(m => m.Kind == "capture"))
            {
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await WriteAsync(copy, random.Next(10) < 3 ? null : record.At, cancellationToken);
                await copy.WriteAsync(false, NpgsqlDbType.Boolean, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        var revised = made.Where(m => m.Kind == "note" && m.Index % 7 == 1).ToList();
        var versions = revised.ToDictionary(m => m.Index, _ => random.Next(1, 4));
        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.note (entity_id, owner_id, body, version, edited_at, device_id, session_started_at, "
            + "kept_version) FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in made.Where(m => m.Kind == "note"))
            {
                var kept = versions.GetValueOrDefault(record.Index);
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(texts[record.Index].Body!, NpgsqlDbType.Text, cancellationToken);
                await copy.WriteAsync((long)kept + 1, NpgsqlDbType.Bigint, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
                await copy.WriteAsync(device, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
                await copy.WriteAsync((long)kept, NpgsqlDbType.Bigint, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        var revisions = 0;
        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.note_revision (id, entity_id, owner_id, version, title, body, authored_at, device_id, "
            + "pinned) FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in revised)
            {
                for (var version = 1; version <= versions[record.Index]; version++, revisions++)
                {
                    // An earlier version says mostly the same, with some words since removed.
                    var body = $"{texts[record.Index].Body} {Sentence(random, vocabulary, random.Next(3, 30))}";
                    await copy.StartRowAsync(cancellationToken);
                    await copy.WriteAsync(Id(random, record.At), NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync((long)version, NpgsqlDbType.Bigint, cancellationToken);
                    await copy.WriteAsync(texts[record.Index].Title, NpgsqlDbType.Varchar, cancellationToken);
                    await copy.WriteAsync(body, NpgsqlDbType.Text, cancellationToken);
                    await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
                    await copy.WriteAsync(device, NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync(false, NpgsqlDbType.Boolean, cancellationToken);
                }
            }

            await copy.CompleteAsync(cancellationToken);
        }

        // Their own generator too, so that planning changes nothing else in a corpus.
        var projects = await PlanningAsync(
            connection, ownerId, made, new Random(seed + 2), vocabulary, cancellationToken);
        await TodayAsync(connection, ownerId, cancellationToken);

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.tag_membership (entity_id, tag_id, owner_id) FROM STDIN (FORMAT BINARY)",
            cancellationToken))
        {
            foreach (var record in made)
            {
                var chosen = Enumerable.Range(0, random.Next(4)).Select(_ => tags[Skewed(random, tags.Count)])
                    .Distinct();
                foreach (var tag in chosen)
                {
                    await copy.StartRowAsync(cancellationToken);
                    await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync(tag, NpgsqlDbType.Uuid, cancellationToken);
                    await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                }
            }

            await copy.CompleteAsync(cancellationToken);
        }

        // Two and a half links for every record.
        var relations = records * 5 / 2;
        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.relation (owner_id, from_id, predicate, to_id, origin, created_at) "
            + "FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            var seen = new HashSet<(int, int)>();
            while (seen.Count < relations && seen.Count < (long)records * (records - 1))
            {
                var (from, to) = (random.Next(records), random.Next(records));
                if (from == to || !seen.Add((from, to)))
                {
                    continue;
                }

                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(made[from].Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync("references", NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(made[to].Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync("manual", NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(made[from].At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
            relations = seen.Count;
        }

        // Their own generator, so that adding files changes nothing else in a corpus.
        var (attached, names) = await FilesAsync(
            connection, ownerId, [.. made.Select(m => (m.Id, m.At))], files ?? new CorpusFiles(0, 0),
            new Random(seed + 1), vocabulary, cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return new Corpus(
            seed,
            records,
            relations,
            revisions,
            Common,
            [.. Enumerable.Range(0, 200).Select(_ => vocabulary[random.Next(200, 3000)])],
            rare,
            phrases,
            [.. Enumerable.Range(0, 20).Select(_ => made[random.Next(records)].Id)],
            [.. tags.Take(20)],
            attached,
            files?.TotalBytes ?? 0,
            names,
            [.. projects.Take(20)]);
    }

    /// <summary>
    /// Tasks mostly finished, with priorities, estimates and dates on many of them, and projects that
    /// hold a good part of the tasks and some of the notes.
    /// </summary>
    private static async Task<List<Guid>> PlanningAsync(
        NpgsqlConnection connection, Guid ownerId, List<Made> made, Random random, List<string> vocabulary,
        CancellationToken cancellationToken)
    {
        var projects = made.Where(m => m.Kind == "project").ToList();
        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY planning.project (entity_id, owner_id, state, outcome, target_date, created_at) "
            + "FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in projects)
            {
                var state = random.Next(10) switch { 0 => "onHold", 1 or 2 => "completed", _ => "active" };
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(state, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(Sentence(random, vocabulary, 8), NpgsqlDbType.Varchar, cancellationToken);
                await WriteDayAsync(copy, random.Next(2) == 0 ? record.At.AddDays(90) : null, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY planning.task (entity_id, owner_id, state, waiting_reason, priority, estimate_minutes, due, "
            + "planned, completed_at, created_at) FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var record in made.Where(m => m.Kind == "task"))
            {
                var state = random.Next(100) switch
                {
                    < 60 => "done",
                    < 62 => "cancelled",
                    < 67 => "waiting",
                    < 70 => "doing",
                    _ => "open",
                };
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(state, NpgsqlDbType.Varchar, cancellationToken);
                if (state == "waiting")
                {
                    await copy.WriteAsync(Sentence(random, vocabulary, 4), NpgsqlDbType.Varchar, cancellationToken);
                }
                else
                {
                    await copy.WriteNullAsync(cancellationToken);
                }

                await WriteNumberAsync(copy, random.Next(2) == 0 ? random.Next(1, 5) : null, cancellationToken);
                await WriteNumberAsync(copy, random.Next(3) == 0 ? random.Next(1, 17) * 15 : null, cancellationToken);
                await WriteDayAsync(
                    copy, random.Next(3) == 0 ? record.At.AddDays(random.Next(60)) : null, cancellationToken);
                await WriteDayAsync(
                    copy, random.Next(4) == 0 ? record.At.AddDays(random.Next(30)) : null, cancellationToken);
                await WriteAsync(copy, state == "done" ? record.At.AddDays(1) : null, cancellationToken);
                await copy.WriteAsync(record.At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        if (projects.Count > 0)
        {
            var held = new int[projects.Count];
            await using var copy = await connection.BeginBinaryImportAsync(
                "COPY planning.project_item (record_id, owner_id, project_id, position) FROM STDIN (FORMAT BINARY)",
                cancellationToken);
            foreach (var record in made.Where(m => m.Kind == "task" || (m.Kind == "note" && m.Index % 8 == 1)))
            {
                if (record.Kind == "task" && random.Next(5) < 3)
                {
                    continue;
                }

                var at = Skewed(random, projects.Count);
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(record.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(projects[at].Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(held[at]++, NpgsqlDbType.Integer, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        return [.. projects.Select(p => p.Id)];
    }

    /// <summary>
    /// What Today reads beside the tasks: times on some deadlines, a long history of reminders and of
    /// pinned days, and working hours. Worked out in the database, so that it takes nothing from the
    /// random sequence the rest of the corpus comes from.
    /// </summary>
    private static async Task TodayAsync(
        NpgsqlConnection connection, Guid ownerId, CancellationToken cancellationToken)
    {
        const string Sql = """
            UPDATE planning.task SET
                due_time = make_time(9 + abs(hashtext(entity_id::text) % 8), 0, 0),
                due_zone = 'UTC',
                due_at = (due + make_time(9 + abs(hashtext(entity_id::text) % 8), 0, 0)) AT TIME ZONE 'UTC'
            WHERE due IS NOT NULL AND hashtext(entity_id::text) % 4 = 0;

            -- One task in eight has a reminder at a set time and one in eight before it is due. Nearly
            -- all of the past ones have been dealt with.
            INSERT INTO planning.reminder
                (id, owner_id, record_id, at_date, at_time, at, created_at, dismissed_for)
            SELECT gen_random_uuid(), owner_id, entity_id, day, '09:00', (day + time '09:00') AT TIME ZONE 'UTC',
                created_at, CASE WHEN day < current_date - 7
                    THEN (day + time '09:00') AT TIME ZONE 'UTC' END
            FROM (SELECT *, (created_at + abs(hashtext(entity_id::text) % 90) * interval '1 day')::date AS day
                  FROM planning.task WHERE abs(hashtext(entity_id::text) % 8) = 1) AS t;

            INSERT INTO planning.reminder
                (id, owner_id, record_id, days_before, minutes_before, created_at, cleared_before)
            SELECT gen_random_uuid(), owner_id, entity_id, 1, 0, created_at, now() - interval '7 days'
            FROM planning.task WHERE abs(hashtext(entity_id::text) % 8) = 2;

            INSERT INTO planning.commitment (owner_id, date, record_id, slot, pinned_at)
            SELECT owner_id, current_date - ((n - 1) / 3)::int, entity_id, ((n - 1) % 3)::int, now()
            FROM (SELECT owner_id, entity_id, row_number() OVER (ORDER BY created_at DESC, entity_id) AS n
                  FROM planning.task) AS t
            WHERE n <= 3 * 365;
            """;
        await using var command = new NpgsqlCommand(Sql, connection) { CommandTimeout = 0 };
        await command.ExecuteNonQueryAsync(cancellationToken);

        await using var week = new NpgsqlCommand(
            "INSERT INTO planning.work_week (owner_id, revision, buffer_minutes, starts, ends) "
            + "VALUES ($1, 1, 30, array_fill(540, ARRAY[7]), array_fill(1020, ARRAY[7]))", connection);
        week.Parameters.AddWithValue(ownerId);
        await week.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task WriteNumberAsync(
        NpgsqlBinaryImporter copy, int? value, CancellationToken cancellationToken)
    {
        if (value is { } number)
        {
            await copy.WriteAsync(number, NpgsqlDbType.Integer, cancellationToken);
        }
        else
        {
            await copy.WriteNullAsync(cancellationToken);
        }
    }

    private static async Task WriteDayAsync(
        NpgsqlBinaryImporter copy, DateTime? value, CancellationToken cancellationToken)
    {
        if (value is { } day)
        {
            await copy.WriteAsync(DateOnly.FromDateTime(day), NpgsqlDbType.Date, cancellationToken);
        }
        else
        {
            await copy.WriteNullAsync(cancellationToken);
        }
    }

    /// <summary>
    /// Attachments with names made of words, spread over the records. Their bytes are noise: nothing
    /// that is measured opens them.
    /// </summary>
    private static async Task<(int, List<string>)> FilesAsync(
        NpgsqlConnection connection, Guid ownerId, List<(Guid Id, DateTime At)> records, CorpusFiles files,
        Random random, List<string> vocabulary, CancellationToken cancellationToken)
    {
        var names = new List<string>();
        if (files.Count == 0 || records.Count == 0)
        {
            return (0, names);
        }

        var average = Math.Max(1, files.TotalBytes / files.Count);
        var held = new Dictionary<Guid, int>();
        var rows = new List<(Guid Id, Guid Record, string Name, string Type, int Bytes, string Digest, DateTime At, int At2)>();
        for (var i = 0; i < files.Count; i++)
        {
            var record = records[random.Next(records.Count)];
            var there = held.GetValueOrDefault(record.Id);
            if (there == 10)
            {
                continue;
            }

            held[record.Id] = there + 1;
            var (type, extension) = (i % 5) switch
            {
                0 => ("application/pdf", "pdf"),
                1 => ("image/png", "png"),
                _ => ("image/jpeg", "jpg"),
            };
            var word = vocabulary[random.Next(200, vocabulary.Count)];
            var name = $"{word}-{vocabulary[random.Next(200, vocabulary.Count)]}.{extension}";
            var bytes = (int)Math.Min(26214400, (long)(average * (0.2 + (1.6 * random.NextDouble()))) + 1);
            var digest = new byte[32];
            random.NextBytes(digest);
            if (files.Folder is { } folder)
            {
                var content = new byte[bytes];
                random.NextBytes(content);
                digest = System.Security.Cryptography.SHA256.HashData(content);
                var hex = Convert.ToHexStringLower(digest);
                var directory = Path.Combine(folder, "blobs", hex[..2]);
                Directory.CreateDirectory(directory);
                await File.WriteAllBytesAsync(Path.Combine(directory, hex), content, cancellationToken);
            }

            if (i % Math.Max(1, files.Count / 20) == 0)
            {
                names.Add(word);
            }

            rows.Add((Id(random, record.At), record.Id, name, type, bytes, Convert.ToHexStringLower(digest),
                record.At, there));
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.blob (digest, bytes, content_type, has_preview, created_at) FROM STDIN (FORMAT BINARY)",
            cancellationToken))
        {
            foreach (var row in rows)
            {
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(row.Digest, NpgsqlDbType.Char, cancellationToken);
                await copy.WriteAsync((long)row.Bytes, NpgsqlDbType.Bigint, cancellationToken);
                await copy.WriteAsync(row.Type, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(false, NpgsqlDbType.Boolean, cancellationToken);
                await copy.WriteAsync(row.At, NpgsqlDbType.TimestampTz, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        await using (var copy = await connection.BeginBinaryImportAsync(
            "COPY records.attachment (id, entity_id, owner_id, name, content_type, bytes, digest, state, "
            + "with_capture, added_at, position) FROM STDIN (FORMAT BINARY)", cancellationToken))
        {
            foreach (var row in rows)
            {
                await copy.StartRowAsync(cancellationToken);
                await copy.WriteAsync(row.Id, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(row.Record, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
                await copy.WriteAsync(row.Name, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(row.Type, NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync((long)row.Bytes, NpgsqlDbType.Bigint, cancellationToken);
                await copy.WriteAsync(row.Digest, NpgsqlDbType.Char, cancellationToken);
                await copy.WriteAsync("ready", NpgsqlDbType.Varchar, cancellationToken);
                await copy.WriteAsync(false, NpgsqlDbType.Boolean, cancellationToken);
                await copy.WriteAsync(row.At, NpgsqlDbType.TimestampTz, cancellationToken);
                await copy.WriteAsync(row.At2, NpgsqlDbType.Integer, cancellationToken);
            }

            await copy.CompleteAsync(cancellationToken);
        }

        return (rows.Count, names);
    }

    private sealed record Made(Guid Id, string Kind, DateTime At, int Index);

    private static async Task WriteAsync(
        NpgsqlBinaryImporter copy, DateTime? value, CancellationToken cancellationToken)
    {
        if (value is { } time)
        {
            await copy.WriteAsync(time, NpgsqlDbType.TimestampTz, cancellationToken);
        }
        else
        {
            await copy.WriteNullAsync(cancellationToken);
        }
    }

    private static async Task<List<Guid>> TagsAsync(
        NpgsqlConnection connection, Guid ownerId, Random random, List<string> vocabulary,
        CancellationToken cancellationToken)
    {
        var tags = new List<(Guid Id, string Path)>();
        var paths = new HashSet<string>(StringComparer.Ordinal);
        foreach (var root in Common.Take(20))
        {
            paths.Add(root);
        }

        while (paths.Count < 500)
        {
            paths.Add($"{Common[random.Next(20)]}/{vocabulary[random.Next(vocabulary.Count)]}");
        }

        await using var copy = await connection.BeginBinaryImportAsync(
            "COPY records.tag (id, owner_id, path, key, created_at) FROM STDIN (FORMAT BINARY)", cancellationToken);
        foreach (var path in paths)
        {
            var id = Id(random, Start);
            tags.Add((id, path));
            await copy.StartRowAsync(cancellationToken);
            await copy.WriteAsync(id, NpgsqlDbType.Uuid, cancellationToken);
            await copy.WriteAsync(ownerId, NpgsqlDbType.Uuid, cancellationToken);
            await copy.WriteAsync(path, NpgsqlDbType.Varchar, cancellationToken);
            await copy.WriteAsync(path, NpgsqlDbType.Varchar, cancellationToken);
            await copy.WriteAsync(Start, NpgsqlDbType.TimestampTz, cancellationToken);
        }

        await copy.CompleteAsync(cancellationToken);
        return [.. tags.Select(t => t.Id)];
    }

    private static List<string> Vocabulary(Random random, int size)
    {
        var words = new List<string>(Common);
        var seen = new HashSet<string>(Common, StringComparer.Ordinal);
        while (words.Count < size)
        {
            var word = string.Concat(
                Enumerable.Range(0, random.Next(2, 5)).Select(_ => Syllables[random.Next(Syllables.Length)]));
            if (seen.Add(word))
            {
                words.Add(word);
            }
        }

        return words;
    }

    /// <summary>Low numbers far more often than high ones, as words and tags are used.</summary>
    private static int Skewed(Random random, int count) => (int)(count * Math.Pow(random.NextDouble(), 3));

    private static string Sentence(Random random, List<string> vocabulary, int words) =>
        string.Join(' ', Enumerable.Range(0, words).Select(_ => vocabulary[Skewed(random, vocabulary.Count)]));

    private static string Letters(int number) => $"{(char)('a' + (number / 26))}{(char)('a' + (number % 26))}";

    /// <summary>A version 7 UUID from the seed, so that a corpus can be made again exactly.</summary>
    private static Guid Id(Random random, DateTime at)
    {
        var bytes = new byte[16];
        random.NextBytes(bytes);
        var milliseconds = new DateTimeOffset(at).ToUnixTimeMilliseconds();
        for (var i = 0; i < 6; i++)
        {
            bytes[i] = (byte)(milliseconds >> (8 * (5 - i)));
        }

        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x70);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes, bigEndian: true);
    }
}
