using System.Data;
using NodaTime;
using Npgsql;
using NpgsqlTypes;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>The only writer of the index tables.</summary>
internal sealed class SearchIndexer(
    NpgsqlConnection connection,
    IUnitOfWork unitOfWork,
    ISearchSource source,
    IEnumerable<ISearchContributor> contributors) : ISearchIndex
{
    /// <summary>Stands for no date, so that sorting puts it last.</summary>
    public static readonly LocalDate NoDate = new(9999, 12, 31);

    /// <summary>A shorter fragment is matched only where it begins a word.</summary>
    public const int ShortestInside = 3;

    private readonly HashSet<Guid> changed = [];

    public void Changed(Guid recordId)
    {
        changed.Add(recordId);
        unitOfWork.BeforeCommit(FlushAsync);
    }

    public async Task ForgetAsync(Guid recordId, CancellationToken cancellationToken)
    {
        await HoldAsync(exclusive: false, cancellationToken);
        foreach (var table in new[] { Table("a"), Table("b") })
        {
            await using var command = await CommandAsync($"DELETE FROM {table} WHERE record_id = $1", cancellationToken);
            command.Parameters.Add(new NpgsqlParameter<Guid> { TypedValue = recordId });
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        Changed(recordId);
    }

    private async Task FlushAsync(CancellationToken cancellationToken)
    {
        if (changed.Count == 0)
        {
            return;
        }

        var ids = changed.ToArray();
        changed.Clear();

        // Shared, so that changes do not wait for each other, only for a step of a rebuild.
        await HoldAsync(exclusive: false, cancellationToken);
        var (active, state) = await StateAsync(cancellationToken);
        await IndexAsync(ids, active, cancellationToken);
        if (state == IndexState.Building)
        {
            await IndexAsync(ids, Other(active), cancellationToken);
        }
    }

    public static string Other(string table) => table == "a" ? "b" : "a";

    /// <summary>The table's name. Only ever one of two constants.</summary>
    public static string Table(string table) => table == "a" ? "search.document_a" : "search.document_b";

    /// <summary>The table of words that goes with an index table.</summary>
    public static string Words(string table) => table == "a" ? "search.word_a" : "search.word_b";

    public Task HoldAsync(bool exclusive, CancellationToken cancellationToken) =>
        ExecuteAsync(
            exclusive
                ? "SELECT pg_advisory_xact_lock(hashtextextended('search-index', 0))"
                : "SELECT pg_advisory_xact_lock_shared(hashtextextended('search-index', 0))",
            cancellationToken);

    public async Task<(string Active, string State)> StateAsync(CancellationToken cancellationToken)
    {
        await using var command = await CommandAsync(
            "SELECT active, state FROM search.index_state WHERE id = 1", cancellationToken);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        return (reader.GetString(0), reader.GetString(1));
    }

    public async Task<long> CountAsync(string table, CancellationToken cancellationToken)
    {
        await using var command = await CommandAsync($"SELECT count(*) FROM {Table(table)}", cancellationToken);
        return (long)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>Makes the rows of these records in one table say what the records say now.</summary>
    public async Task IndexAsync(
        IReadOnlyCollection<Guid> ids, string table, CancellationToken cancellationToken)
    {
        var name = Table(table);
        var before = await PastAsync(ids, name, cancellationToken);
        var records = await source.ReadAsync(
            ids, before.ToDictionary(b => b.Key, b => b.Value.Version), cancellationToken);

        var facets = new Dictionary<Guid, SearchFacets>();
        var kinds = records.Select(r => new RecordKindOf(r.Id, r.Kind)).ToList();
        foreach (var contributor in contributors)
        {
            foreach (var (id, added) in await contributor.ReadAsync(kinds, cancellationToken))
            {
                facets[id] = added;
            }
        }

        await using var batch = new NpgsqlBatch(connection);
        foreach (var record in records)
        {
            batch.BatchCommands.Add(Upsert(
                name, record, facets.GetValueOrDefault(record.Id), before.GetValueOrDefault(record.Id)));
        }

        var gone = ids.Except(records.Select(r => r.Id)).ToArray();
        if (gone.Length > 0)
        {
            var delete = new NpgsqlBatchCommand($"DELETE FROM {name} WHERE record_id = ANY($1)");
            delete.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = gone });
            batch.BatchCommands.Add(delete);
        }

        if (records.Count > 0)
        {
            // Taken from the index itself, so that they are exactly what it can be asked for. In
            // order, so that two changes adding the same words cannot wait for each other.
            var learn = new NpgsqlBatchCommand(
                $"""
                INSERT INTO {Words(table)} (owner_id, word)
                SELECT DISTINCT d.owner_id, w FROM {name} d, unnest(tsvector_to_array(d.text_vector)) w
                WHERE d.record_id = ANY($1) AND length(w) >= {ShortestInside}
                ORDER BY 1, 2
                ON CONFLICT DO NOTHING
                """);
            learn.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. records.Select(r => r.Id)] });
            batch.BatchCommands.Add(learn);
        }

        if (batch.BatchCommands.Count > 0)
        {
            await batch.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private async Task<Dictionary<Guid, (string Words, long Version)>> PastAsync(
        IReadOnlyCollection<Guid> ids, string table, CancellationToken cancellationToken)
    {
        await using var command = await CommandAsync(
            $"SELECT record_id, past_words, history_version FROM {table} WHERE record_id = ANY($1)",
            cancellationToken);
        command.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. ids] });
        var past = new Dictionary<Guid, (string, long)>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            past[reader.GetGuid(0)] = (reader.GetString(1), reader.GetInt64(2));
        }

        return past;
    }

    private static NpgsqlBatchCommand Upsert(
        string table, SearchableRecord record, SearchFacets? facets, (string Words, long Version) before)
    {
        var title = SearchText.Words(record.Title);
        var parts = record.Details.Concat(facets?.Details ?? []).Prepend(record.Text).Where(p => p.Length > 0)
            .ToList();

        // Each part ends with a mark that no word holds, so that a phrase cannot run across two.
        var words = string.Join(
            " . ", parts.Select(p => string.Join(' ', SearchText.Words(p))).Prepend(string.Join(' ', title)));
        var current = words.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet(StringComparer.Ordinal);

        var past = new HashSet<string>(StringComparer.Ordinal);
        long version = 0;
        if (record.KeepsVersions)
        {
            past.UnionWith((before.Words ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries));
            version = before.Version;
            foreach (var kept in record.Versions)
            {
                past.UnionWith(SearchText.Words(kept.Title));
                past.UnionWith(SearchText.Words(kept.Text));
                version = Math.Max(version, kept.Version);
            }
        }

        var history = SearchText.Padded(past.Where(w => !current.Contains(w)));
        var command = new NpgsqlBatchCommand(
            $"""
            INSERT INTO {table}
                (record_id, owner_id, kind, sensitivity, created_at, updated_at, archived, trashed, inbox_open,
                 inbox_at, source, title, title_words, body, words, past_words, history_words, history_version,
                 tag_ids, title_vector, text_vector, stem_vector, file_kinds, revision, status, rank, estimate,
                 due, planned, container_id, steps_done, steps_total, note)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
                to_tsvector('simple', $13), to_tsvector('simple', $15), to_tsvector('english', $15), $20, $21,
                $22, $23, $24, $25, $26, $27, $28, $29, $30)
            ON CONFLICT (record_id) DO UPDATE SET
                owner_id = excluded.owner_id, kind = excluded.kind, sensitivity = excluded.sensitivity,
                created_at = excluded.created_at, updated_at = excluded.updated_at, archived = excluded.archived,
                trashed = excluded.trashed, inbox_open = excluded.inbox_open, inbox_at = excluded.inbox_at,
                source = excluded.source, title = excluded.title, title_words = excluded.title_words,
                body = excluded.body, words = excluded.words, past_words = excluded.past_words,
                history_words = excluded.history_words, history_version = excluded.history_version,
                tag_ids = excluded.tag_ids, title_vector = excluded.title_vector,
                text_vector = excluded.text_vector, stem_vector = excluded.stem_vector,
                file_kinds = excluded.file_kinds, revision = excluded.revision, status = excluded.status,
                rank = excluded.rank, estimate = excluded.estimate, due = excluded.due,
                planned = excluded.planned, container_id = excluded.container_id,
                steps_done = excluded.steps_done, steps_total = excluded.steps_total, note = excluded.note
            """);
        var values = command.Parameters;
        values.Add(new NpgsqlParameter<Guid> { TypedValue = record.Id });
        values.Add(new NpgsqlParameter<Guid> { TypedValue = record.OwnerId });
        values.Add(new NpgsqlParameter<string> { TypedValue = record.Kind });
        values.Add(new NpgsqlParameter<string> { TypedValue = record.Sensitivity.ToString().ToLowerInvariant() });
        values.Add(new NpgsqlParameter<Instant> { TypedValue = record.CreatedAt });
        values.Add(new NpgsqlParameter<Instant> { TypedValue = record.UpdatedAt });
        values.Add(new NpgsqlParameter<bool> { TypedValue = record.Archived });
        values.Add(new NpgsqlParameter<bool> { TypedValue = record.Trashed });
        values.Add(Nullable(record.InboxOpen, NpgsqlDbType.Boolean));
        values.Add(Nullable(record.InboxAt, NpgsqlDbType.TimestampTz));
        values.Add(Nullable(record.Source, NpgsqlDbType.Text));
        values.Add(new NpgsqlParameter<string> { TypedValue = record.Title });
        values.Add(new NpgsqlParameter<string> { TypedValue = SearchText.Padded(title) });
        values.Add(new NpgsqlParameter<string> { TypedValue = string.Join('\n', parts) });
        values.Add(new NpgsqlParameter<string> { TypedValue = $" {words} " });
        values.Add(new NpgsqlParameter<string> { TypedValue = string.Join(' ', past) });
        values.Add(new NpgsqlParameter<string> { TypedValue = history });
        values.Add(new NpgsqlParameter<long> { TypedValue = version });
        values.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. record.TagIds] });
        values.Add(new NpgsqlParameter<string[]> { TypedValue = [.. record.FileKinds] });
        values.Add(new NpgsqlParameter<long> { TypedValue = record.Revision });
        values.Add(Nullable(facets?.Status, NpgsqlDbType.Text));
        var rank = record.Kind == "task" ? facets?.Priority ?? 5 : 9;
        values.Add(new NpgsqlParameter<int> { TypedValue = rank });
        values.Add(new NpgsqlParameter<int> { TypedValue = facets?.EstimateMinutes ?? int.MaxValue });
        values.Add(new NpgsqlParameter<LocalDate> { TypedValue = facets?.Due ?? NoDate });
        values.Add(new NpgsqlParameter<LocalDate> { TypedValue = facets?.Planned ?? NoDate });
        values.Add(Nullable(facets?.ContainerId, NpgsqlDbType.Uuid));
        values.Add(new NpgsqlParameter<int> { TypedValue = facets?.StepsDone ?? 0 });
        values.Add(new NpgsqlParameter<int> { TypedValue = facets?.StepsTotal ?? 0 });
        values.Add(Nullable(facets?.Note, NpgsqlDbType.Text));
        return command;
    }

    private static NpgsqlParameter Nullable(object? value, NpgsqlDbType type) =>
        new() { NpgsqlDbType = type, Value = value ?? DBNull.Value };

    public async Task PutTagsAsync(IReadOnlyList<SearchTag> tags, CancellationToken cancellationToken)
    {
        if (tags.Count == 0)
        {
            return;
        }

        await using var command = await CommandAsync(
            """
            INSERT INTO search.tag (id, owner_id, path)
            SELECT * FROM unnest($1, $2, $3)
            ON CONFLICT (id) DO UPDATE SET path = excluded.path
            """,
            cancellationToken);
        command.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. tags.Select(t => t.Id)] });
        command.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. tags.Select(t => t.OwnerId)] });
        command.Parameters.Add(new NpgsqlParameter<string[]> { TypedValue = [.. tags.Select(t => t.Path)] });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task MergeTagAsync(Guid from, Guid into, CancellationToken cancellationToken)
    {
        await HoldAsync(exclusive: false, cancellationToken);
        foreach (var table in new[] { Table("a"), Table("b") })
        {
            await using var command = await CommandAsync(
                $"""
                UPDATE {table} SET tag_ids = CASE WHEN $2 = ANY(tag_ids) THEN array_remove(tag_ids, $1)
                    ELSE array_replace(tag_ids, $1, $2) END
                WHERE tag_ids && ARRAY[$1]
                """,
                cancellationToken);
            command.Parameters.Add(new NpgsqlParameter<Guid> { TypedValue = from });
            command.Parameters.Add(new NpgsqlParameter<Guid> { TypedValue = into });
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        await RemoveRowsAsync([from], cancellationToken);
    }

    public async Task RemoveTagsAsync(IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
    {
        await HoldAsync(exclusive: false, cancellationToken);
        foreach (var table in new[] { Table("a"), Table("b") })
        {
            await using var command = await CommandAsync(
                $"""
                UPDATE {table} SET tag_ids = ARRAY(SELECT t FROM unnest(tag_ids) t WHERE NOT t = ANY($1))
                WHERE tag_ids && $1
                """,
                cancellationToken);
            command.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = [.. ids] });
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        await RemoveRowsAsync([.. ids], cancellationToken);
    }

    private async Task RemoveRowsAsync(Guid[] ids, CancellationToken cancellationToken)
    {
        await using var command = await CommandAsync("DELETE FROM search.tag WHERE id = ANY($1)", cancellationToken);
        command.Parameters.Add(new NpgsqlParameter<Guid[]> { TypedValue = ids });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task ExecuteAsync(string sql, CancellationToken cancellationToken)
    {
        await using var command = await CommandAsync(sql, cancellationToken);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>A command on the request's connection, and so in its transaction.</summary>
    private async Task<NpgsqlCommand> CommandAsync(string sql, CancellationToken cancellationToken)
    {
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        return new NpgsqlCommand(sql, connection);
    }
}
