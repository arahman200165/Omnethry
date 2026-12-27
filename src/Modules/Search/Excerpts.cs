using System.Text;

namespace Omnethry.Modules.Search;

/// <summary>Cuts a readable piece out of a record's text and marks what matched.</summary>
internal static class Excerpts
{
    private const int Before = 60;
    private const int Length = 200;

    public static SearchExcerpt Whole(string text, IReadOnlyList<Term> terms) => new(text, Find(text, terms));

    /// <param name="cutAtStart">Whether text came before this.</param>
    public static SearchExcerpt? Piece(string text, IReadOnlyList<Term> terms, bool cutAtStart)
    {
        if (text.Length == 0)
        {
            return null;
        }

        var found = Find(text, terms);
        var start = found.Count > 0 ? Math.Max(0, found[0].Start - Before) : 0;
        var end = Math.Min(text.Length, start + Length);

        // Never half of a surrogate pair.
        if (start > 0 && char.IsLowSurrogate(text[start]))
        {
            start--;
        }

        if (end < text.Length && char.IsLowSurrogate(text[end]))
        {
            end--;
        }

        var lead = start > 0 || cutAtStart ? "…" : string.Empty;
        var tail = end < text.Length ? "…" : string.Empty;
        var piece = new StringBuilder(lead);
        foreach (var c in text.AsSpan(start, end - start))
        {
            piece.Append(char.IsControl(c) ? ' ' : c);
        }

        piece.Append(tail);
        return new SearchExcerpt(
            piece.ToString(),
            [
                .. found.Where(h => h.Start >= start && h.Start < end)
                    .Select(h => new SearchHighlight(h.Start - start + lead.Length, Math.Min(h.Length, end - h.Start))),
            ]);
    }

    private static List<SearchHighlight> Find(string text, IReadOnlyList<Term> terms)
    {
        if (terms.Count == 0)
        {
            return [];
        }

        var (folded, origins) = SearchText.Fold(text);
        var words = WordsOf(folded);
        var found = new List<SearchHighlight>();
        for (var i = 0; i < words.Count; i++)
        {
            var (start, value) = words[i];
            foreach (var term in terms)
            {
                if (term.Exact)
                {
                    if (i + term.Words.Count <= words.Count
                        && term.Words.Select((w, n) => words[i + n].Value == w).All(same => same))
                    {
                        var last = words[i + term.Words.Count - 1];
                        Add(start, last.Start + last.Value.Length);
                        break;
                    }

                    continue;
                }

                var word = term.Words[0];
                var at = value.StartsWith(word, StringComparison.Ordinal) ? 0
                    : word.Length >= 3 ? value.IndexOf(word, StringComparison.Ordinal) : -1;
                if (at >= 0)
                {
                    Add(start + at, start + at + word.Length);
                    break;
                }
            }
        }

        return found;

        void Add(int from, int to)
        {
            var begin = origins[from];
            var end = to < origins.Count ? origins[to] : text.Length;
            if (end > begin && (found.Count == 0 || begin >= found[^1].Start + found[^1].Length))
            {
                found.Add(new SearchHighlight(begin, end - begin));
            }
        }
    }

    private static List<(int Start, string Value)> WordsOf(string folded)
    {
        var words = new List<(int, string)>();
        var start = -1;
        var at = 0;
        foreach (var rune in folded.EnumerateRunes())
        {
            if (SearchText.InWord(rune))
            {
                start = start < 0 ? at : start;
            }
            else if (start >= 0)
            {
                words.Add((start, folded[start..at]));
                start = -1;
            }

            at += rune.Utf16SequenceLength;
        }

        if (start >= 0)
        {
            words.Add((start, folded[start..]));
        }

        return words;
    }
}
