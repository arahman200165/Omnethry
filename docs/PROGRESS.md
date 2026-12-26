# Progress

## Current milestone

**M03 Records spine and command pipeline:** in progress. The plan was approved on 2026-12-26.
M02 is done (CI green on `0bcf6ed`).

Owner decisions for M03:

- Restore returns a trashed record to the archive if it was archived.
- Each record kind sets its default sensitivity; the owner can change it per record.
- History events name changed fields, never values. Settings changes stay out of history.
- The job worker is our own, on PostgreSQL.
- A lifecycle action already satisfied succeeds quietly, even from a stale revision.
- Added to M03: live push, so open web tabs follow preference changes, lock and sign-out.

## M02 delivered

- Claim with a setup code from a host command, closed for good after one owner. Password sign-in, ten recovery codes, a host reset code.
- Sessions with manual and 15-minute idle lock, session list, sign out everywhere, rate limits, security activity.
- Resumable setup: account, recovery codes, preferences. Preferences and security screens.
- Loopback only, Host and Origin checks, antiforgery, content security policy.
- `POST /api/v1/commands` with epoch, expected revision, digest and receipts (brought forward from M03).
- Decisions 0006 to 0008.

## Not verified

- M02: screen readers, Firefox and Safari, and a real HTTPS origin.

## M01 delivered

- Host: loopback API on port 5180, `/health/live` and `/health/ready`, problem-details errors, content-free logs.
- Database: PostgreSQL 18, the `Operations` module with the first migration (installation ID), separate migration and runtime roles.
- Contracts: OpenAPI snapshot and TypeScript client. Design: tokens, ICU strings, icons.
- Web: navigation rail or bottom bar, inspector pane or drawer, themes, live host status, served by the host.
- Android: development build with Today, Inbox, Library and More, themes, live host status.
- CI, license, decision records and commands in `AGENTS.md`.

## Not verified (M01)

- Android tablet layout, TalkBack, a physical device and a release APK.
- NVDA and Orca screen readers.

## Open items for later milestones

- M03: `GET /api/v1/commands/{id}` is not built yet.
- M04: replace the debug-only host address in `clients/android/src/host-url.ts` with the paired host.
- M12: leave `identity_secrets` data out of backups (decision 0006).
- M15: container override for the loopback rule and persisted Data Protection keys (decision 0008).
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
