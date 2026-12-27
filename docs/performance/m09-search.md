# M09: search with tasks and projects

Budget: the host answers the first 50 matches with p95 under 250 ms. The reference profile now includes planning details on its tasks and 200 projects.

**Result, 2026-12-27: p95 142 ms** (median 28 ms, worst 227 ms) over 378 searches, 126 distinct ones run three times. Raw timings are in [m09-search.json](m09-search.json).

## What changed since [M08](m08-search.md)

- Corpus: the same 100,000 records, with status, priority, dates, estimates and projects on the tasks, and 200 projects.
- Sixteen more searches: the task list as the clients ask for it (p95 74 ms), one project's records (p95 79 ms) and a word with a priority (p95 29 ms).
- Written in 153 s and indexed in 95 s. The database is 976 MB, of which the search index is 741 MB.
- Two words (182 to 225 ms) and inside a word (129 to 153 ms) are slower; both stay under the budget.

The first measurement found that every filtered search and task list read all 100,000 index rows to find the projects. A small index on projects fixed it: the task list went from 194 to 74 ms and filtering by kind alone from 43 to 7 ms.

## Not explained

- One run of five stopped on `search.timed_out` (the 5 s limit) while warming up a layout outside the budget: sorting by title or change, or grouping by tag or month. It did not happen again. Grouping by tag is the only one of them near the limit, at 1.6 s here and 1.5 to 2.1 s in M07 and M08.
- Just after a database restart, with nothing cached, one rare-word search took 5.6 s the first time. Warm, rare words take 33 ms.

The limits, computer and caveats are those of M07. `node ops/perf/run.mjs` needs about 11 GB free and deletes the files afterwards, unless `--keep` is given.
