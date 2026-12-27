# M10: Today over 100,000 records

Budget: the host answers Today with p95 under 500 ms.

**Result, 2026-12-27: p95 69 ms** (median 56 ms, worst 82 ms) over 50 reads. Raw timings are in [m10-today.json](m10-today.json).

## What was measured

- The same corpus and limits as [M07](m07-search.md): 100,000 synthetic records from seed 20261227, host and PostgreSQL on 2 CPUs and 2 GiB, AMD Ryzen 9 5900X.
- Added for Today: 20,000 tasks of which 7,578 are unfinished and 3,618 are late, 1,635 with a time, 4,929 reminders, three pinned tasks on each of the last 365 days, and working hours.

| Request | p95 |
|---|---|
| Today | 69 ms |
| A day ahead, a day gone | 62 and 58 ms |
| The due queue, a phone's alarms | under 40 ms |

Keyword search over the same database stayed within its budget: p95 145 ms against 250.

## Run it again

```sh
node ops/perf/run.mjs
```

CI reads Today once over 3,000 records, to catch a query that stops working. It does not prove the budget.

## Limits of this measurement

As for M07. Every reminder is read on each request, so the time grows with how many have ever been set.
