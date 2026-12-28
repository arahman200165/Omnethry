using Markdig;
using Markdig.Syntax;
using Markdig.Syntax.Inlines;
using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>One labelled link to a record, as it is written.</summary>
/// <param name="Start">Where it begins in the text.</param>
/// <param name="Length">How many characters it takes up.</param>
/// <param name="Label">The label as written, markup included.</param>
internal sealed record LinkSpan(int Start, int Length, Guid Target, string Label);

/// <summary>
/// A link written as <c>[label](omn:ID)</c> usually repeats the other record's title. The label is
/// replaced while that record is protected, and for good once it is purged, so that the title is
/// not left behind in someone else's text.
/// </summary>
internal static class LinkLabels
{
    public const string Protected = "Protected item";
    public const string Deleted = "Deleted item";

    private static readonly MarkdownPipeline Pipeline =
        new MarkdownPipelineBuilder().UsePreciseSourceLocation().Build();

    /// <summary>The links in the order they appear. Nothing inside code is one.</summary>
    public static IReadOnlyList<LinkSpan> In(string markdown)
    {
        if (!markdown.Contains(NoteLinks.Scheme, StringComparison.Ordinal))
        {
            return [];
        }

        var found = new List<LinkSpan>();
        foreach (var link in Markdown.Parse(markdown, Pipeline).Descendants().OfType<LinkInline>())
        {
            if (link.IsImage || link.Url?.StartsWith(NoteLinks.Scheme, StringComparison.Ordinal) != true
                || !Guid.TryParseExact(link.Url.AsSpan(NoteLinks.Scheme.Length), "D", out var id)
                || link.Span.IsEmpty || link.Span.End >= markdown.Length)
            {
                continue;
            }

            var written = markdown.Substring(link.Span.Start, link.Span.Length);
            if (!written.StartsWith('['))
            {
                continue;
            }

            var close = written.LastIndexOf("](", StringComparison.Ordinal);
            var label = close > 0 ? written[1..close] : written[1..Math.Max(1, written.IndexOf(']'))];
            found.Add(new LinkSpan(link.Span.Start, link.Span.Length, id, label));
        }

        return [.. found.OrderBy(l => l.Start)];
    }

    /// <summary>Gives each link the label asked for. A null leaves it as it is written.</summary>
    public static string Rewrite(string markdown, IReadOnlyList<LinkSpan> links, Func<LinkSpan, string?> label)
    {
        // From the end, so that the places of the earlier ones do not move.
        var wanted = links.Select(link => (link, Label: label(link))).Reverse().ToList();
        foreach (var (link, to) in wanted)
        {
            if (to is not null && to != link.Label)
            {
                markdown = string.Concat(
                    markdown.AsSpan(0, link.Start),
                    $"[{to}]({NoteLinks.Scheme}{link.Target:D})",
                    markdown.AsSpan(link.Start + link.Length));
            }
        }

        return markdown;
    }

    /// <summary>A title as a label that reads as the title.</summary>
    public static string Escape(string title) => title
        .Replace(@"\", @"\\", StringComparison.Ordinal)
        .Replace("[", @"\[", StringComparison.Ordinal)
        .Replace("]", @"\]", StringComparison.Ordinal);
}

/// <summary>Keeps the labels in the owner's text saying only what may be said.</summary>
internal sealed class LinkMasking(RecordsDbContext database)
{
    /// <summary>
    /// The text as it may be stored. Labels of protected records are set aside and masked, and ones
    /// set aside earlier come back once their record is no longer protected.
    /// </summary>
    public async Task<string> ApplyAsync(
        Guid ownerId, Guid holderId, Guid sourceId, LinkText part, string text, CancellationToken cancellationToken)
    {
        var links = LinkLabels.In(text);
        var rows = await database.LinkLabels.Where(l => l.SourceId == sourceId && l.Part == part)
            .ToListAsync(cancellationToken);
        rows.AddRange(database.LinkLabels.Local.Where(l => l.SourceId == sourceId && l.Part == part).Except(rows)
            .ToList());
        if (links.Count == 0)
        {
            database.LinkLabels.RemoveRange(rows);
            return text;
        }

        var targets = links.Select(l => l.Target).Distinct().ToList();
        var records = await database.Records.AsNoTracking()
            .Where(r => r.OwnerId == ownerId && targets.Contains(r.Id))
            .Select(r => new { r.Id, r.Title, r.Sensitivity })
            .ToDictionaryAsync(r => r.Id, cancellationToken);

        // What this transaction has changed and not saved yet counts.
        foreach (var held in database.Records.Local.Where(r => targets.Contains(r.Id)))
        {
            records[held.Id] = new { held.Id, held.Title, held.Sensitivity };
        }

        var labels = new Dictionary<LinkSpan, string>(ReferenceEqualityComparer.Instance);
        foreach (var target in targets)
        {
            var same = links.Where(l => l.Target == target).ToList();
            var row = rows.SingleOrDefault(r => r.TargetId == target);
            string Aside(int index) => row is not null && index < row.Labels.Count ? row.Labels[index] : string.Empty;

            if (records.TryGetValue(target, out var found) && found.Sensitivity == Sensitivity.Restricted)
            {
                var originals = same.Select((link, i) => link.Label == LinkLabels.Protected ? Aside(i) : link.Label)
                    .ToList();
                foreach (var link in same)
                {
                    labels[link] = LinkLabels.Protected;
                }

                if (row is null)
                {
                    database.LinkLabels.Add(new StoredLinkLabel
                    {
                        OwnerId = ownerId,
                        HolderId = holderId,
                        SourceId = sourceId,
                        Part = part,
                        TargetId = target,
                        Labels = originals,
                    });
                }
                else
                {
                    row.Labels = originals;
                }
            }
            else if (row is not null)
            {
                foreach (var (link, i) in same.Select((link, i) => (link, i)))
                {
                    if (link.Label == LinkLabels.Protected)
                    {
                        labels[link] = Aside(i) is { Length: > 0 } original ? original
                            : found is null ? LinkLabels.Deleted : LinkLabels.Escape(found.Title);
                    }
                }

                database.LinkLabels.Remove(row);
            }
        }

        foreach (var row in rows.Where(r => !targets.Contains(r.TargetId)))
        {
            database.LinkLabels.Remove(row);
        }

        return LinkLabels.Rewrite(text, links, link => labels.GetValueOrDefault(link));
    }
}
