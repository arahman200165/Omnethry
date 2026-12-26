# Progress

## Current milestone

**M01 Repository and walking skeleton:** delivered; it counts as done once CI is green on `master`.
**Next:** M02 Owner claim, authentication and first run. Plan it and get the owner's approval before starting.

## M01 delivered

- Host: loopback API on port 5180, `/health/live` and `/health/ready`, problem-details errors, content-free logs.
- Database: PostgreSQL 18, the `Operations` module with the first migration (installation ID), separate migration and runtime roles.
- Contracts: OpenAPI snapshot and TypeScript client. Design: tokens, ICU strings, icons.
- Web: navigation rail or bottom bar, inspector pane or drawer, themes, live host status, served by the host.
- Android: development build with Today, Inbox, Library and More, themes, live host status.
- CI, license, decision records and commands in `AGENTS.md`.

## Not verified

- Android tablet layout, TalkBack, a physical device and a release APK.
- NVDA and Orca screen readers.

## Open items for later milestones

- M04: replace the debug-only host address in `clients/android/src/host-url.ts` with the paired host.
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
