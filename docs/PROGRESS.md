# Progress

## Current milestone

**M04 Android pairing and device trust:** done on 2026-12-26. CI passes.

Next: M05 Capture and Inbox, which needs the owner's approval of its plan.

## Phase A wrap-up (2026-12-26)

M01 to M04 are done. The .NET SDK pin moved from 10.0.202 to 10.0.400, still `latestPatch`; build, tests, format, lint, typecheck and end-to-end tests passed on it.

The owner then claimed the development host, saved recovery codes, paired an emulator, unpaired it and turned the home network off. The host's security log records each step.

Checks carried out of Phase A, with where each is now scheduled:

| Not verified | Milestone |
|---|---|
| Physical phone camera, screenshot blocking in a release build, firewall rule from a second device | M18 |
| Reaching the host by `.local` name | M18 |
| Firefox and Safari, including the change stream, over a real HTTPS origin | M14 |
| Change stream through a remote-access relay | M14 |
| Android tablet layout | M19 |
| NVDA, Orca and TalkBack | M84 (M18 has an earlier accessibility pass) |

## M04 delivered

- Home-network listener: HTTPS on a chosen private address with the host's own key, turned on and off from the web app, local-only actions kept local.
- Pairing by QR or typed code, device keys, rotating refresh tokens, 90-day idle expiry, `GET /capabilities`.
- Receipts and events carry the paired device; commands recheck their session or device inside the transaction.
- Web: Devices page, password prompt for sensitive changes, options to also unpair phones.
- Android: pairing, pinned connection with reconnect and changed-host states, SQLCipher store, app lock, screenshot blocking, change stream, connection, devices and sessions, and preferences screens.
- New dependencies: `expo-sqlite` (with SQLCipher and OpenSSL), `expo-secure-store`, `expo-local-authentication`, `qrcode-generator`, CameraX, ZXing core, OkHttp (already in React Native), JUnit (tests only). M18's third-party notices must include them.
- Fixed two faults that predate M04: simultaneous claims could fail with a server error, and database tests could run out of PostgreSQL connections.
- Decisions 0012 to 0014.

Owner decisions are in decisions 0012 to 0014: pin the key from the QR, confirm on the phone, a web switch with the owner's own firewall rule, the web app served on the network too, phones manage devices behind the password, and **Done when** on an emulator with the physical phone checked in M18.

## Not verified (M04)

- A physical phone and its camera, the firewall rule from a second device, and reaching the host by name (`.local`) rather than address.
- Screenshot blocking in a release build. It was checked by forcing it on in a debug build.
- TalkBack, a tablet layout, and Firefox or Safari against the certificate.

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
- M05: show pending state on the device list, and keep unsent captures when a pairing ends.
- M15 or earlier: configuring Kestrel in code replaces its `Kestrel` settings section (decision 0012).
- M18: a release APK cannot be built on Windows, where native paths exceed the limit. CI builds on Linux.
- M12: leave `identity_secrets` data out of backups (decision 0006).
- M15: container override for the loopback rule and persisted Data Protection keys (decision 0008).
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
