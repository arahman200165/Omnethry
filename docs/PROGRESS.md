# Progress

## Current milestone

**M04 Android pairing and device trust:** in progress. Plan approved by the owner on 2026-12-26.

Owner decisions: the app pins the host's key from the pairing QR; pairing is confirmed on the phone; the home-network listener is switched on in the web app and serves the web app too; a phone manages devices and sessions after the password; phones expire after 90 days idle; only recovery and reset always unpair; app lock uses the phone's unlock after 1 minute; saved addresses, editable; the phone edits preferences and keeps its own theme; **Done when** is met on an emulator, and the real-phone check moves to M18.

- [x] Host: listener, host key, pairing, device tokens, revocation recheck, commands, tests
- [x] Web: Devices page, password prompt, unpair options
- [ ] Android: native module, pairing, encrypted store, app lock, screens
- [ ] Verify on an emulator over the network, decision records, milestone edits, CI

## M03 delivered

- `records` module: the shared record table and archive, unarchive, trash, restore and sensitivity commands. Module manifests checked at startup.
- Receipts keyed by epoch, owner, device and command; epoch recheck inside the transaction; comparison token; `GET /commands/{id}`; 90-day refusal of old commands.
- Events, a combined outbox and job table, a leased worker and `GET /jobs/{id}`.
- Live change stream; open web tabs follow preferences, lock and sign-out, and keep unsaved edits.
- Fault points and a test-only record module. Decisions 0009 to 0011.
- No new screens and no new dependencies. Android has no change beyond one shared string.

Owner decisions are in decisions 0009 to 0011. No record kind exists until M05, so records are not yet searchable, exportable or purgeable (M07, M13, M11).

## Not verified

- M03: the change stream in Firefox and Safari, over a real HTTPS origin, and through a remote-access relay, which may buffer it.

## M02 delivered

- Claim with a setup code from a host command, closed for good after one owner. Password sign-in, ten recovery codes, a host reset code.
- Sessions with manual and 15-minute idle lock, session list, sign out everywhere, rate limits, security activity.
- Resumable setup: account, recovery codes, preferences. Preferences and security screens.
- Loopback only, Host and Origin checks, antiforgery, content security policy.
- `POST /api/v1/commands` with epoch, expected revision, digest and receipts (brought forward from M03).
- Decisions 0006 to 0008.

## Not verified (M02)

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

- M14: check that remote access does not buffer `GET /api/v1/changes`.
- M04: replace the debug-only host address in `clients/android/src/host-url.ts` with the paired host.
- M12: leave `identity_secrets` data out of backups (decision 0006).
- M15: container override for the loopback rule and persisted Data Protection keys (decision 0008).
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
