# 0010 Events, outbox and jobs

**Context.** A change, its history and the work it causes must commit together, and interrupted work must not be lost or repeated.

**Decision.**
- Events name the changed fields and never their values (owner's choice). They are append-only to the runtime role, and are kept until purge. Settings changes record none.
- The outbox and the job queue are one table, `operations.job`. A unique effect key names each intended effect. An event's subscribers each get their own job.
- We wrote the worker instead of using Wolverine, Hangfire or Quartz, to match the PRD's lease and unknown-outcome rules. It claims with `FOR UPDATE SKIP LOCKED` under a one-minute renewable lease, and only the current lease holder can acknowledge.
- A job declares its effect. **Transactional** commits its database changes with its completion. **Repeatable** may simply run again. **External** is marked started first; if interrupted or failed it becomes *unknown* and is not run again, unless it states that nothing happened.
- A failing job backs off from five seconds up to an hour and stops after eight attempts. Succeeded and failed jobs are kept 30 days; unknown ones until reconciled.

**Consequences.** One worker runs jobs one at a time, so a slow job delays those behind it. Revisit with the first external job. Nothing can be cancelled yet, and `GET /jobs/{id}` says so.
