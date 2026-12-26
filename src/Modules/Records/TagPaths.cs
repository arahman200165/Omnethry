using System.Text;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>Tag names: levels separated by <c>/</c>, compared without regard to case.</summary>
internal static class TagPaths
{
    public const int Levels = 5;
    public const int LevelLength = 50;
    public const int Length = (Levels * (LevelLength + 1)) - 1;

    /// <summary>The path as it will be shown, with stray spaces removed.</summary>
    public static string Clean(string path, string field = "tag")
    {
        var levels = path.Normalize(NormalizationForm.FormKC).Split('/')
            .Select(level => string.Join(' ', level.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)))
            .ToArray();
        if (levels.Any(level => level.Length == 0 || level.Any(char.IsControl)))
        {
            throw RequestRefusedException.Field(field, "tag.invalid");
        }

        if (levels.Length > Levels || levels.Any(level => level.Length > LevelLength))
        {
            throw RequestRefusedException.Field(field, "tag.too_long");
        }

        return string.Join('/', levels);
    }

    public static string Key(string path) => path.ToUpperInvariant().ToLowerInvariant();

    public static int Depth(string path) => path.Count(c => c == '/') + 1;

    /// <summary>The path and everything above it, the highest first.</summary>
    public static IEnumerable<string> WithAncestors(string path)
    {
        var levels = path.Split('/');
        return Enumerable.Range(1, levels.Length).Select(n => string.Join('/', levels.Take(n)));
    }

    /// <summary>Whether a tag is the given one or sits under it.</summary>
    public static bool Within(string key, string ancestor) =>
        key == ancestor || (key.Length > ancestor.Length && key[ancestor.Length] == '/'
            && key.StartsWith(ancestor, StringComparison.Ordinal));
}
