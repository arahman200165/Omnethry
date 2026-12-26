# 0011 Live change notices

**Context.** The owner asked for open web tabs to follow changes without reloading. This was added to M03.

**Decision.**
- `GET /api/v1/changes` is a server-sent event stream. A notice carries a topic and at most an ID and revision, never content; the client reads again through the normal queries.
- Notices are sent after commit through the job table, so a console command reaches the running host too. They are not replayed: a client that reconnects reads everything again.
- Listening is not activity and cannot hold off the idle lock. A locked session hears only about sessions, and an ended one is closed.
- One browser tab holds the connection (Web Locks) and passes notices on (BroadcastChannel), because HTTP/1.1 allows only six connections to a host.
- A form with unsaved edits keeps them and shows the conflict.

**Alternatives.** WebSockets add a two-way protocol nothing needs. Polling already runs every 30 seconds as a fallback and is too slow for this.

**Consequences.** Android follows the stream once it can sign in (M04). The hub is in memory, which suits the single host process.
