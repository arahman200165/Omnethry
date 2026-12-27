# M07: search over 100,000 records

Budget: the host answers the first 50 matches with p95 under 250 ms.

**Result, 2026-12-27: p95 131 ms** (median 28 ms, worst 162 ms) over 300 keyword searches, 100 distinct ones run three times. Raw timings are in [m07-search.json](m07-search.json).

## What was measured

- Corpus: 100,000 synthetic records from seed 20261227, with 250,000 links, 11,417 kept note versions and 500 tags.
- Limits: the host and PostgreSQL 18.7 on 2 CPUs, with 512 MiB for the host and 1,536 MiB for PostgreSQL.
- Computer: AMD Ryzen 9 5900X, 32 GiB, Windows 11 with Docker Desktop 29.6.2.
- Written in 7 s and indexed in 89 s. The database is 944 MB, of which the search index is 720 MB.

| Search | p95 |
|---|---|
| Rare word, filters only, identifier, nothing found | under 40 ms |
| Common word, prefix, phrase, typo, word with a filter | 70 to 105 ms |
| Word, inside a word | 129 to 141 ms |
| Two words | 145 ms |

Layouts of a view over every record, which the budget does not cover: sorted by last change 32 ms, sorted by title 17 ms, grouped by month 5 ms, **grouped by tag 1.5 s**. A record shows under the first of its tags, which is worked out for every record.

## Run it again

```sh
node ops/perf/run.mjs                 # builds the corpus, then measures
node ops/perf/run.mjs --keep          # leaves the containers and database up
node ops/perf/run.mjs --reuse --keep  # measures a changed query over the database kept
```

CI runs the same 100 searches over 3,000 records, to catch a query that stops working or becomes far slower. It does not prove the budget.

## Limits of this measurement

- The computer's processor is much faster than a small home server's, and Docker's limit caps the number of processors, not their speed.
- The words are synthetic. Their few syllables make many words alike, which is hard on inside-word and typo matching.
- It times the host, not the screen over home Wi-Fi.
