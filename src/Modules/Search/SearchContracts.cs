using Omnethry.Kernel;

namespace Omnethry.Modules.Search;

/// <summary>
/// A typed filter tree. A node is either a condition, with a field and the values any of which
/// will do, or a combination of other nodes. Exactly one of the four is given.
/// </summary>
public sealed record FilterNode(
    string? Field = null,
    IReadOnlyList<string>? Values = null,
    IReadOnlyList<FilterNode>? All = null,
    IReadOnlyList<FilterNode>? Any = null,
    FilterNode? Not = null);

public enum SearchSort
{
    /// <summary>The ranking tiers, or the newest change first when nothing is typed.</summary>
    Relevance,
    Updated,
    Created,
    Title,

    /// <summary>Priority, then the smallest estimate, then the planned day, with blanks last.</summary>
    Priority,
    Due,
    Planned,
    Estimate,
}

public enum SearchGroup
{
    None,
    Kind,
    Tag,
    State,

    /// <summary>The month of the last change, or of creation when sorting by that.</summary>
    Month,
    Status,
    Priority,
    Project,
}

/// <param name="Literal">Takes every character as text to find, with no quotes or other syntax.</param>
/// <param name="IncludeRestricted">Asked for each time. It is never part of a saved view.</param>
/// <param name="Pinned">Records shown first, whether or not they match.</param>
public sealed record SearchRequest(
    string? Query = null,
    bool Literal = false,
    FilterNode? Filter = null,
    SearchSort Sort = SearchSort.Relevance,
    SearchGroup Group = SearchGroup.None,
    bool IncludeRestricted = false,
    IReadOnlyList<Guid>? Pinned = null,
    string? Cursor = null,
    int? Limit = null);

/// <summary>How an item matched, best first.</summary>
public enum SearchMatch
{
    /// <summary>Nothing was typed, or the item is pinned.</summary>
    Listed,
    Id,
    ExactTitle,
    TitleStart,
    Title,
    Tag,
    Text,

    /// <summary>Another form of an English word.</summary>
    WordForm,

    /// <summary>Within a longer word.</summary>
    Inside,

    /// <summary>Only in a version that history keeps.</summary>
    EarlierVersion,

    /// <summary>A title close to what was typed.</summary>
    Typo,
}

/// <param name="Start">In UTF-16 code units, as JavaScript counts.</param>
public sealed record SearchHighlight(int Start, int Length);

/// <summary>Text with the places that matched marked. It is plain text, never markup.</summary>
public sealed record SearchExcerpt(string Text, IReadOnlyList<SearchHighlight> Highlights);

public enum SearchState
{
    Active,
    Inbox,
    Deferred,
    Archived,
    Trashed,
}

/// <summary>What planning says about a record that was found.</summary>
/// <param name="Status">Of a task or a project.</param>
/// <param name="Note">Why a task waits, or what a project is for.</param>
public sealed record SearchPlan(
    string? Status = null,
    int? Priority = null,
    int? EstimateMinutes = null,
    DateOnly? Due = null,
    DateOnly? Planned = null,
    Guid? ProjectId = null,
    string? ProjectTitle = null,
    int ChecklistDone = 0,
    int ChecklistTotal = 0,
    string? Note = null);

/// <param name="Group">
/// The heading it falls under, when grouping: a kind, state, tag path, month, status, priority or
/// project title.
/// </param>
public sealed record SearchItem(
    Guid Id,
    string Kind,
    SearchExcerpt Title,
    SearchMatch Match,
    SearchState State,
    Sensitivity Sensitivity,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<string> Tags,
    SearchExcerpt? Snippet = null,
    string? Source = null,
    string? Group = null,
    long Revision = 0,
    SearchPlan? Plan = null);

/// <param name="Building">Results may miss older records until this ends.</param>
/// <param name="BuiltAt">When the index was last built from the records.</param>
public sealed record SearchIndexStatus(bool Building, bool Failed, DateTimeOffset? BuiltAt, long Records);

/// <param name="Pinned">Only on the first page.</param>
public sealed record SearchPage(
    IReadOnlyList<SearchItem> Items,
    SearchIndexStatus Index,
    string? NextCursor = null,
    IReadOnlyList<SearchItem>? Pinned = null);
