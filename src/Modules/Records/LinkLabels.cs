using System.Text;
using Markdig;
using Markdig.Syntax;
using Markdig.Syntax.Inlines;
using Microsoft.EntityFrameworkCore;
using Omnethry.Kernel;

namespace Omnethry.Modules.Records;

/// <summary>One place where a link to a record is written, or defines where a named link goes.</summary>
/// <param name="Start">Where it begins in the text.</param>
/// <param name="Length">How many characters it takes up.</param>
/// <param name="Written">All of it as written, which can name the record twice over.</param>
/// <param name="Name">For a definition, the name that links refer to it by; otherwise null.</param>
internal sealed record LinkSpan(int Start, int Length, Guid Target, string Written, string? Name = null)
{
    /// <summary>The same link saying only this, with no title in quotes.</summary>
    public string Saying(string label) => Name is null
        ? $"[{label}]({NoteLinks.Scheme}{Target:D})"
        : $"[{Name}]: {NoteLinks.Scheme}{Target:D}";
}

/// <summary>
/// A link written as <c>[label](omn:ID "title")</c> usually repeats the other record's title. It is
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

        var document = Markdown.Parse(markdown, Pipeline);
        var found = new List<LinkSpan>();
        foreach (var link in document.Descendants().OfType<LinkInline>())
        {
            // An autolink says nothing but the address, so there is nothing in it to replace.
            if (!link.IsImage && Target(link.Url) is { } id && Written(markdown, link.Span) is { } written
                && written.StartsWith('['))
            {
                found.Add(new LinkSpan(link.Span.Start, link.Span.Length, id, written));
            }
        }

        foreach (var definition in document.Descendants().OfType<LinkReferenceDefinition>())
        {
            if (Target(definition.Url) is { } id && Written(markdown, definition.Span) is { } written
                && definition.Label is { } name)
            {
                found.Add(new LinkSpan(definition.Span.Start, definition.Span.Length, id, written, name));
            }
        }

        return [.. found.OrderBy(l => l.Start)];
    }

    /// <summary>Writes each link as asked. A null leaves it as it is.</summary>
    public static string Rewrite(string markdown, IReadOnlyList<LinkSpan> links, Func<LinkSpan, string?> written)
    {
        // From the end, so that the places of the earlier ones do not move.
        var wanted = links.Select(link => (link, To: written(link))).Reverse().ToList();
        foreach (var (link, to) in wanted)
        {
            if (to is not null && to != link.Written)
            {
                markdown = string.Concat(
                    markdown.AsSpan(0, link.Start), to, markdown.AsSpan(link.Start + link.Length));
            }
        }

        return markdown;
    }

    /// <summary>A link as the clients write one, which follows the record's title.</summary>
    public static string Following(LinkSpan link, string title)
    {
        if (link.Name is not null)
        {
            return link.Saying(string.Empty);
        }

        var label = Escaping(title, @"\`*_[]<>&~");
        return $"[{label}]({NoteLinks.Scheme}{link.Target:D} \"{Escaping(title, "\\\"&")}\")";
    }

    /// <summary>
    /// The title a record without one takes from its text: the first thing in it that says anything.
    /// </summary>
    public static string TitleOf(string markdown)
    {
        foreach (var block in Markdown.Parse(markdown, Pipeline).Descendants().OfType<LeafBlock>())
        {
            if (block.Inline is null)
            {
                continue;
            }

            var said = string.Concat(block.Inline.Descendants().Select(inline => inline switch
            {
                LiteralInline literal => literal.Content.ToString(),
                CodeInline code => code.Content,
                LineBreakInline => " ",
                _ => string.Empty,
            })).Trim();
            if (said.Length > 0)
            {
                return said.Length <= StoredRecord.TitleLength ? said : said[..StoredRecord.TitleLength].TrimEnd();
            }
        }

        return string.Empty;
    }

    private static Guid? Target(string? url) =>
        url?.StartsWith(NoteLinks.Scheme, StringComparison.Ordinal) == true
        && Guid.TryParseExact(url.AsSpan(NoteLinks.Scheme.Length), "D", out var id)
            ? id
            : null;

    private static string? Written(string markdown, SourceSpan span) =>
        span.IsEmpty || span.End >= markdown.Length ? null : markdown.Substring(span.Start, span.Length);

    private static string Escaping(string text, string characters)
    {
        var escaped = new StringBuilder(text.Length);
        foreach (var character in text)
        {
            if (characters.Contains(character, StringComparison.Ordinal))
            {
                escaped.Append('\\');
            }

            escaped.Append(character);
        }

        return escaped.ToString();
    }
}

/// <summary>Keeps the labels in the owner's text saying only what may be said.</summary>
internal sealed class LinkMasking(RecordsDbContext database)
{
    /// <summary>
    /// A title taken from the start of the text says what its links said. When masking changes that,
    /// the title is taken again.
    /// </summary>
    public static string Retitled(string title, string before, string after) =>
        before != after && LinkLabels.TitleOf(before) is { Length: > 0 } was
            && title.Length > 0 && was.StartsWith(title, StringComparison.Ordinal)
            && LinkLabels.TitleOf(after) is { Length: > 0 } now
            ? now
            : title;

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

        var missing = targets.Where(t => !records.ContainsKey(t)).ToList();
        var purged = missing.Count == 0
            ? []
            : await database.Tombstones.Where(t => t.OwnerId == ownerId && missing.Contains(t.Id)).Select(t => t.Id)
                .ToListAsync(cancellationToken);

        var rewritten = new Dictionary<LinkSpan, string>(ReferenceEqualityComparer.Instance);
        foreach (var target in targets)
        {
            var same = links.Where(l => l.Target == target).ToList();
            var row = rows.SingleOrDefault(r => r.TargetId == target);
            string Aside(int index) => row is not null && index < row.Labels.Count ? row.Labels[index] : string.Empty;

            if (purged.Contains(target))
            {
                foreach (var link in same)
                {
                    // A definition goes altogether, since the name it goes by can be the record's too.
                    rewritten[link] = link.Name is null ? link.Saying(LinkLabels.Deleted) : string.Empty;
                }

                if (row is not null)
                {
                    database.LinkLabels.Remove(row);
                }
            }
            else if (records.TryGetValue(target, out var found) && found.Sensitivity == Sensitivity.Restricted)
            {
                // What is already masked keeps what was set aside for it.
                var originals = same
                    .Select((link, i) => link.Written == link.Saying(LinkLabels.Protected) ? Aside(i) : link.Written)
                    .ToList();
                foreach (var link in same)
                {
                    rewritten[link] = link.Saying(LinkLabels.Protected);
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
                    if (link.Written == link.Saying(LinkLabels.Protected))
                    {
                        rewritten[link] = Aside(i) is { Length: > 0 } original ? original
                            : found is null ? link.Saying(LinkLabels.Deleted)
                            : LinkLabels.Following(link, found.Title);
                    }
                }

                database.LinkLabels.Remove(row);
            }
        }

        foreach (var row in rows.Where(r => !targets.Contains(r.TargetId)))
        {
            database.LinkLabels.Remove(row);
        }

        return LinkLabels.Rewrite(text, links, link => rewritten.GetValueOrDefault(link));
    }
}
