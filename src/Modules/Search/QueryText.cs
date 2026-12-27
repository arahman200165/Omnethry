using System.Text.RegularExpressions;
using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>One thing that was typed: a word, or the words of a quoted phrase.</summary>
internal sealed record Term(IReadOnlyList<string> Words, bool Exact)
{
    public string Joined => string.Join(' ', Words);
}

internal static partial class QueryText
{
    public const int Length = 500;
    private const int Terms = 20;

    public static List<Term> Parse(string query, bool literal)
    {
        if (query.Length > Length || query.Contains('\0', StringComparison.Ordinal))
        {
            throw RequestRefusedException.Field("query", "query.too_long");
        }

        var terms = new List<Term>();
        if (literal)
        {
            terms.AddRange(SearchText.Words(query).Select(w => new Term([w], false)));
        }
        else
        {
            var parts = query.Split('"');
            if (parts.Length % 2 == 0)
            {
                throw RequestRefusedException.Field("query", "query.unclosed_quote");
            }

            for (var i = 0; i < parts.Length; i++)
            {
                if (i % 2 == 1)
                {
                    var words = SearchText.Words(parts[i]);
                    if (words.Count > 0)
                    {
                        terms.Add(new Term(words, true));
                    }

                    continue;
                }

                foreach (var token in parts[i].Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
                {
                    // Refused rather than searched for as words, which would quietly mean something else.
                    if (FieldSyntax().IsMatch(token))
                    {
                        throw RequestRefusedException.Field("query", "query.field_syntax");
                    }

                    if (token.TrimEnd('*').Contains('*', StringComparison.Ordinal))
                    {
                        throw RequestRefusedException.Field("query", "query.wildcard");
                    }

                    terms.AddRange(SearchText.Words(token).Select(w => new Term([w], false)));
                }
            }
        }

        return terms.Count > Terms
            ? throw RequestRefusedException.Field("query", "query.too_long")
            : terms;
    }

    [GeneratedRegex("^(tag|kind|state|title|is|project):", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex FieldSyntax();
}
