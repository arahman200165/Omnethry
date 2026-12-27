# M08: search with attachments

Budget: the host answers the first 50 matches with p95 under 250 ms. The reference profile now includes 10,000 attachments totalling 10 GiB.

**Result, 2026-12-27: p95 132 ms** (median 29 ms, worst 214 ms) over 330 keyword searches, 110 distinct ones run three times. Raw timings are in [m08-search.json](m08-search.json).

## What changed since [M07](m07-search.md)

- Corpus: the same 100,000 records, plus 10,000 attachments spread over them, their bytes written to the files folder.
- Ten more searches: by a word of a file name (p95 132 ms) and a word with the "Has file" filter (p95 41 ms).
- Adding up the storage in use (`GET /api/v1/files`) took 32 ms.
- Written in 158 s, most of it the files, and indexed in 97 s. The database is 960 MB, of which the search index is 729 MB.

The limits, computer and caveats are those of M07. File contents are not searched, so their bytes affect only the disk.

`node ops/perf/run.mjs` needs about 11 GB free and deletes the files afterwards, unless `--keep` is given.
