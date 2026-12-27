# 0021 Search index and matching

**Context.** Search must cover titles, bodies, tags, original captures, link and source details and older note versions, match word forms, typos in titles and text inside words, never show what has since changed, and answer within 250 ms over 100,000 records.

**Decision.** A `Search` module owns the index. Other modules hand it text through a `Kernel` contract, and it is written in the same transaction as the change. There are two index tables: a rebuild fills the unused one in batches while both take new changes, then they swap, so search never stops. Text is folded in C# (case and accents) so that the index, the query and the highlights agree. PostgreSQL full-text search gives words, prefixes, phrases and English forms; `pg_trgm` gives title typos (threshold 0.45) and fragments. Results come in tiers: identifier, exact title, title start, words in title, tags and text, word forms, inside words, older versions, typos. A query first reads the newest 3,000 records and uses the indexes only if those do not fill a page. A fragment is first looked up in a table of the different words used, which is far cheaper than scanning all text.

**Alternatives.** A separate search service would add a process to run and a copy that lags behind. Indexing after the save leaves a window where removed text is still found. `unaccent` in the database would fold differently from the highlighter.

**Consequences.** Every save also writes the index. Older versions match single words only, not phrases. A word stays in the word table until the next rebuild, which costs space and nothing else. Grouping every record by tag takes about 1.5 s at 100,000 records. See `docs/performance/`.
