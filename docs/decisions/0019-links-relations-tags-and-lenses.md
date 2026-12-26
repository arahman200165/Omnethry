# 0019 Links, relations, tags and lenses

**Context.** Renaming must keep links working, and records of every kind need to be related and grouped.

**Decision.** A link in text is `[Title](omn:<id> "Title")`. The label follows the record's current title until the owner edits it. The host reads links out of the text on each save and stores them as `references` relations marked as from text. The other relations are added by hand; `part-of`, `depends-on`, `derived-from` and `supersedes` refuse cycles. Trashed, Restricted and missing targets show a placeholder. Tags nest with `/`, five levels, case ignored. Work and Personal lenses are sets of tags the owner chooses (by default `work` and `personal`), remembered per device. A lens filters the Library, the link picker and links shown, never the Inbox, and says so. Markdown is parsed into a tree and drawn element by element: raw HTML shows as text, images as links, and only web and email links open.

**Alternatives.** Title-based wiki links break on rename. Rendering to HTML and sanitising it keeps a risk that drawing elements does not have.

**Consequences.** Two parsers read links: Markdig on the host and markdown-it on the clients. Shared fixtures would be needed if they ever disagree.
