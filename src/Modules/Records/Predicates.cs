namespace Omnethry.Modules.Records;

/// <summary>
/// The built-in relation types. Any record may be at either end; the kinds that would narrow some
/// of them (files, money, places) do not exist yet.
/// </summary>
public static class Predicates
{
    public const int Length = 20;

    /// <summary>What a link written in a note means.</summary>
    public const string References = "references";

    /// <summary>What a second action means to the record it was made from.</summary>
    public const string Derived = "derived-from";

    public static IReadOnlyList<string> All { get; } =
    [
        References, "part-of", "supports", "depends-on", "documents", "paid-by", "located-in", Derived,
        "supersedes",
    ];

    /// <summary>A record cannot, through any chain of these, come to relate to itself.</summary>
    public static bool Acyclic(string predicate) =>
        predicate is "part-of" or "depends-on" or "derived-from" or "supersedes";
}
