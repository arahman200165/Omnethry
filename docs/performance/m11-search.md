# M11: search with protected records

Budget: the host answers the first 50 matches with p95 under 250 ms. About 1 record in 100 of the reference profile is Restricted and left out, and about 5 in 100 are Private.

**Result, 2026-12-28: p95 134 ms** (median 28 ms, worst 233 ms) over 378 searches, 126 distinct ones run three times. Raw timings are in [m11-search.json](m11-search.json).

- Corpus: the same 100,000 records as [M09](m09-search.md). Written in 154 s and indexed in 95 s.
- Two words remain the slowest category (p95 230 ms), and grouping by tag the slowest layout (1.59 s, which no budget covers).
- Today, measured over the same data: p95 94 ms against 500.

The limits, computer and caveats are those of M07. Purge and version cleanup were not timed at this size.
