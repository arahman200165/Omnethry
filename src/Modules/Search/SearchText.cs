using System.Globalization;
using System.Text;

namespace Omnethry.Modules.Search;

/// <summary>
/// The one way text is compared, used both to index and to query: case and accents do not count,
/// and words are runs of letters and digits.
/// </summary>
internal static class SearchText
{
    /// <summary>Longer runs are cut, on both sides alike.</summary>
    private const int WordLength = 100;

    /// <summary>The folded text, and for each of its characters where in the original it came from.</summary>
    public static (string Folded, List<int> Origins) Fold(string text)
    {
        var folded = new StringBuilder(text.Length);
        var origins = new List<int>(text.Length);
        var accents = false;
        var at = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            var start = folded.Length;
            if (rune.IsAscii)
            {
                accents = true;
                folded.Append((char)(rune.Value is >= 'A' and <= 'Z' ? rune.Value + 32 : rune.Value));
            }
            else
            {
                Append(folded, rune, ref accents);
            }

            while (start++ < folded.Length)
            {
                origins.Add(at);
            }

            // A replaced lone surrogate is one character of the original, as it is here.
            at += Math.Min(rune.Utf16SequenceLength, text.Length - at);
        }

        return (folded.ToString(), origins);
    }

    private static void Append(StringBuilder folded, Rune rune, ref bool accents)
    {
        var kept = new StringBuilder(4);
        foreach (var part in rune.ToString().Normalize(NormalizationForm.FormKD).EnumerateRunes())
        {
            if (Rune.GetUnicodeCategory(part) == UnicodeCategory.NonSpacingMark)
            {
                // Accents on Latin, Greek and Cyrillic letters and Arabic vowel marks are dropped.
                // In other scripts such marks change the word, so they stay.
                if (accents || part.Value is >= 0x064B and <= 0x065F or 0x0670)
                {
                    continue;
                }
            }
            else
            {
                accents = part.Value < 0x0530 || part.Value is >= 0x1E00 and <= 0x1FFF;
            }

            var lower = Rune.ToLowerInvariant(part);
            var plain = lower.Value switch
            {
                'ß' => "ss",
                'æ' => "ae",
                'œ' => "oe",
                'ø' => "o",
                'đ' => "d",
                'ł' => "l",
                'ς' => "σ",
                _ => null,
            };
            if (plain is null)
            {
                kept.Append(lower.ToString());
            }
            else
            {
                kept.Append(plain);
            }
        }

        if (kept.Length > 0)
        {
            folded.Append(kept.ToString().Normalize(NormalizationForm.FormC));
        }
    }

    public static bool InWord(Rune rune) =>
        Rune.IsLetterOrDigit(rune) || Rune.GetUnicodeCategory(rune) is UnicodeCategory.NonSpacingMark
            or UnicodeCategory.SpacingCombiningMark;

    public static List<string> Words(string text)
    {
        var words = new List<string>();
        var word = new StringBuilder();
        var length = 0;
        foreach (var rune in Fold(text).Folded.EnumerateRunes())
        {
            if (InWord(rune))
            {
                if (length++ < WordLength)
                {
                    word.Append(rune.ToString());
                }
            }
            else if (length > 0)
            {
                words.Add(word.ToString());
                word.Clear();
                length = 0;
            }
        }

        if (length > 0)
        {
            words.Add(word.ToString());
        }

        return words;
    }

    /// <summary>Words with a space around each, so that a whole word or phrase can be asked for.</summary>
    public static string Padded(IEnumerable<string> words) => $" {string.Join(' ', words)} ";
}
