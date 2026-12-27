using System.Globalization;
using NodaTime;
using NodaTime.Text;
using NpgsqlTypes;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>
/// Turns a filter tree into a condition. A field or value it does not know is refused, never
/// ignored, so that a filter cannot quietly widen.
/// </summary>
internal sealed class FilterCompiler(
    SqlValues values,
    IReadOnlyDictionary<Guid, IndexedTag> tags,
    IReadOnlyDictionary<string, Guid[]> lenses,
    DateTimeZone zone,
    Instant now)
{
    private const int Depth = 5;
    private const int Nodes = 50;
    private const int ValuesPerNode = 100;

    public static readonly string[] Kinds = ["capture", "note", "task"];
    public static readonly string[] Lenses = ["work", "personal"];

    private int nodes;

    /// <summary>Whether a condition names the lifecycle. Without one, only live records are shown.</summary>
    public bool NamesState { get; private set; }

    /// <summary>The lenses a tree asks about, which the caller looks up before compiling it.</summary>
    public static IEnumerable<string> LensesIn(FilterNode? node, int depth = 0)
    {
        if (node is null || depth > Depth)
        {
            return [];
        }

        var own = node.Field == "lens" ? node.Values?.Where(v => Lenses.Contains(v)) ?? [] : [];
        var below = (node.All ?? []).Concat(node.Any ?? []).Append(node.Not).SelectMany(n => LensesIn(n, depth + 1));
        return own.Concat(below).Distinct();
    }

    public string Compile(FilterNode node, int depth = 0)
    {
        var shapes = (node.Field is null ? 0 : 1) + (node.All is null ? 0 : 1) + (node.Any is null ? 0 : 1)
            + (node.Not is null ? 0 : 1);
        if (++nodes > Nodes || depth > Depth || shapes != 1)
        {
            throw Invalid("filter.invalid");
        }

        if (node.All is { } all)
        {
            return all.Count == 0 ? "true" : $"({string.Join(" AND ", all.Select(n => Compile(Present(n), depth + 1)))})";
        }

        if (node.Any is { } any)
        {
            return any.Count == 0 ? "false" : $"({string.Join(" OR ", any.Select(n => Compile(Present(n), depth + 1)))})";
        }

        return node.Not is { } not ? $"NOT {Compile(not, depth + 1)}" : Condition(node.Field!, node.Values);
    }

    private static FilterNode Present(FilterNode? node) => node ?? throw Invalid("filter.invalid");

    private string Condition(string field, IReadOnlyList<string>? wanted)
    {
        if (wanted is not { Count: > 0 and <= ValuesPerNode } || wanted.Any(v => v is null))
        {
            throw Invalid("filter.value_invalid");
        }

        switch (field)
        {
            case "kind":
                return $"d.kind = ANY({values.Texts(wanted.Select(v => One(v, Kinds)))})";
            case "state":
                NamesState = true;
                return Either(wanted.Select(v => v switch
                {
                    "active" => "(NOT d.archived AND NOT d.trashed)",
                    "archived" => "(d.archived AND NOT d.trashed)",
                    "trashed" => "d.trashed",
                    _ => throw Invalid("filter.value_invalid"),
                }));
            case "inbox":
                var at = values.Add(now, NpgsqlDbType.TimestampTz);
                return Either(wanted.Select(v => v switch
                {
                    "inbox" => $"(d.inbox_open IS TRUE AND d.inbox_at <= {at})",
                    "deferred" => $"(d.inbox_open IS TRUE AND d.inbox_at > {at})",
                    "filed" => "(d.inbox_open IS FALSE)",
                    _ => throw Invalid("filter.value_invalid"),
                }));
            case "tag":
                return $"d.tag_ids && {values.Ids(wanted.SelectMany(Under).Distinct())}";
            case "lens":
                return $"d.tag_ids && {values.Ids(wanted.SelectMany(v => lenses[One(v, Lenses)]).Distinct())}";
            case "source":
                var sources = wanted.Select(v => One(v, ["web", "android", "androidshare"]));
                return $"COALESCE(d.source, '') = ANY({values.Texts(sources)})";
            case "file":
                return Either(wanted.Select(v => One(v, ["any", "image", "pdf"]) == "any"
                    ? "cardinality(d.file_kinds) > 0"
                    : $"d.file_kinds @> {values.Texts([v])}"));
            case "created":
                return Between("d.created_at", wanted);
            case "updated":
                return Between("d.updated_at", wanted);
            default:
                throw Invalid("filter.field_unknown");
        }
    }

    private static string Either(IEnumerable<string> conditions) => $"({string.Join(" OR ", conditions)})";

    private static string One(string value, string[] known) =>
        known.Contains(value, StringComparer.Ordinal) ? value : throw Invalid("filter.value_invalid");

    /// <summary>A tag and the tags under it.</summary>
    private IEnumerable<Guid> Under(string value)
    {
        if (!Guid.TryParse(value, out var id) || !tags.TryGetValue(id, out var tag))
        {
            throw Invalid("filter.tag_missing");
        }

        var below = tag.Path + "/";
        return tags.Values.Where(t => t.Id == id || t.Path.StartsWith(below, StringComparison.OrdinalIgnoreCase))
            .Select(t => t.Id);
    }

    /// <summary>A first and last day in the owner's zone, either of which may be left empty.</summary>
    private string Between(string column, IReadOnlyList<string> wanted)
    {
        if (wanted.Count != 2)
        {
            throw Invalid("filter.value_invalid");
        }

        List<string> conditions = [];
        if (Day(wanted[0]) is { } from)
        {
            conditions.Add($"{column} >= {values.Add(zone.AtStartOfDay(from).ToInstant(), NpgsqlDbType.TimestampTz)}");
        }

        if (Day(wanted[1]) is { } to)
        {
            var end = zone.AtStartOfDay(to.PlusDays(1)).ToInstant();
            conditions.Add($"{column} < {values.Add(end, NpgsqlDbType.TimestampTz)}");
        }

        return conditions.Count == 0 ? "true" : $"({string.Join(" AND ", conditions)})";
    }

    private static LocalDate? Day(string value)
    {
        if (value.Length == 0)
        {
            return null;
        }

        var parsed = LocalDatePattern.Iso.Parse(value);
        return parsed.Success && parsed.Value.Year is >= 1900 and <= 9000
            ? parsed.Value
            : throw Invalid("filter.value_invalid");
    }

    private static RequestRefusedException Invalid(string code) =>
        RequestRefusedException.Field("filter", code);
}
