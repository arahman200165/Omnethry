# 0003 API contract and errors

**Context.** The PRD puts the owner API under `/api/v1` with problem details and correlation IDs. It names no health paths.

**Decision.** `/health/live` and `/health/ready` are anonymous, unversioned probes that return a status word only. Errors are problem details with a stable `code` and a `correlationId`. Unhandled errors log the exception type and origin, never its message. Building the host writes `packages/contracts/openapi.json`; `openapi-typescript` turns it into types used with `openapi-fetch`. CI fails if either committed file is stale.

**Consequences.** Both clients share one typed client. The host listens on `127.0.0.1:5180` by default.
