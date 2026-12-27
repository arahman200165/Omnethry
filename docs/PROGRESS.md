# Progress

## Current milestone

**M08 Files and attachments:** in progress (plan approved 2026-12-27).

Owner decisions:

- Captures, notes and tasks hold up to 10 files of 25 MiB each. A removed file can be restored; its bytes stay until M11.
- Also in scope: web drag, drop and paste, a phone file picker, sharing several files at once, a "Has file" filter.
- In-app camera and system camera, with the default chosen in phone settings. A "Remove location" switch, default in settings.
- Thumbnails are made by the host. The web opens a PDF in its own tab; the phone has a paged viewer.
- The phone keeps temporary copies, deleted on lock. "Open with" and "Save a copy" warn first.
- A file that fails the checks is quarantined, to download or delete. A password-protected PDF is accepted without a preview.
- A total cap and a free-space reserve. The read-only mode is built now; its export moves to M13.
- Files are stored as plain files. A phone upload continues in the background behind a notification.

Approved calls: `records` owns file references and `Infrastructure` the disk store; 4 MiB parts, unfinished uploads kept 7 days; text is saved before its files; cap 50 GiB, reserve 5 GiB, read-only below 1 GiB; unreferenced bytes swept after 24 hours; location removed by default, from JPEG and PNG, without re-encoding.

Tasks:

- [x] 1. Spike: binary transfer and background upload on Android; a PDF tab under our security headers
- [x] 2. File store with fault points and a free-space probe
- [x] 3. Schema, commands, upload API, limits; migration tested from M07
- [x] 4. Type and size checks, quarantine, previews
- [x] 5. Low-space and read-only behaviour, orphan sweep, history entries
- [x] 6. Search by file name, "Has file" filter, 10,000-file corpus, benchmark
- [x] 7. Web: attach, drop, paste, progress, viewing, quarantine, usage and cap
- [ ] 8. Android: encrypted staging, queue, upload notification, cameras, picker, share, viewer, wipe paths
- [ ] 9. Browser and emulator checks, accessibility, records, CI

Done so far: host (decisions 0023 and 0024, `FileTests`), search and benchmark ([results](performance/m08-search.md)), and the web client (`tests/e2e/specs/attachments.spec.ts`). The setup page and capture dialog now load on demand, which keeps the initial web bundle under its 500 kB budget.

Spike results: Edge shows a PDF in its own tab under the API's security headers, so none change. On Android the native side uploads with a token the app gives it, so no JavaScript has to run in the background.

Seen once each, and passing on the next run: `PairingTests.Each_device_has_its_own_receipts` under a full parallel test run, and the browser test "keeps an unsent capture across a lock" (it stayed on the lock screen after Unlock).

## M07 delivered

- Search over titles, bodies, tags, capture and link details and older note versions, ranked by tier, with highlights, ID lookup, filters, index age and an online rebuild. New `search` module, decision 0021.
- Saved views on web and Android with filters, sorting, grouping, columns and pinned records.
- Web: command palette (Ctrl+K), shortcuts that can be rebound, shortcut help, links to records and views without titles.
- History on each record and an Activity screen on both clients. Decision 0022.
- Android: a Search tab in Library with opt-in recent searches, and **Copy link to this record**.
- No new third-party dependencies. The database now needs the `pg_trgm` extension, which ships with PostgreSQL.

**Done when** was checked on 100,000 generated records: p95 131 ms against 250, on 2 CPUs and 2 GiB (docs/performance/m07-search.md). The web flows are covered by browser tests; search, views, history, Activity, ID links, the unreachable state and right-to-left search were checked on an emulator.

## Not verified (M07)

- The budget of a usable list within 500 ms over home Wi-Fi: only the host was timed. Check it with the physical phone in M18.
- Speed on a slower processor than the Ryzen 9 5900X used. Grouping every record by tag takes 1.5 s at 100,000 records; no budget covers it.
- On the phone: TalkBack, a tablet, a physical phone and a release build. Right-to-left was checked on the search screen only.
- Screen readers, Firefox and Safari.

**M06 Notes, links, tags and revisions:** done on 2026-12-26. CI passes.

## M06 delivered

- Markdown notes on web and Android: toolbar, safe preview, autosave, **Save version**, history with compare and restore, and a collision view that keeps both texts.
- Links by ID that follow renames, the `[[` picker that can create a note, backlinks, nine relation types, placeholders for trashed or hidden targets.
- Nested tags, a tag and lens screen, Work and Personal lenses, bulk add and remove tag with preview and undo.
- Drafts that survive outages: opt-in and encrypted on the web, encrypted on the phone.
- Fixed: a title being typed, and the phone's detail screen, were reset by a change made elsewhere.
- New dependencies: `markdown-it` (MIT), `diff` (BSD-3-Clause), `Markdig` (BSD-2-Clause). M18's third-party notices must include them.
- Decisions 0018 to 0020.

**Done when** was checked by browser tests (rename keeps links; two tabs, outage and trash lose nothing) and on an emulator (pairing, autosave, `[[` link, an offline draft across a restart, collision, merge and history).

## Not verified (M06)

- On the phone: lock and unlock with unsaved text, unpair and revoke with drafts waiting, tags and lenses screens, bulk tagging, right-to-left, TalkBack, a tablet and a physical phone. Draft endings and the screens' logic are covered by Jest.
- Typing speed near the 100,000-character limit, on either client.
- Firefox and Safari.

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

## M05 delivered

- Captures (line, several lines, link, shared text) with their source kept; Inbox with file, defer, convert to note or task, archive and trash, each with undo; bulk archive and defer of up to 100 items with a preview.
- `GET /records/{id}`, Inbox and Library lists with cursors, live updates, and one change notice for a burst. New `planning` module for tasks.
- Web: Capture on every page (Alt+Shift+N), Inbox, Library, detail pane or drawer, and each phone's waiting count with a warning before unpairing.
- Android: offline create-only queue with visible states, receipt check, backoff, retry, copy and discard; share from other apps; Inbox, triage and Library; background sending.
- Pairing endings: revoking from the computer deletes unsent captures and says so, also if the app was closed; every other ending keeps them; unpairing on the phone asks.
- Fixed a fault from M04: live-update streams left open by a rebuilt activity could fill OkHttp's per-host limit, after which every request from the phone waited forever.
- New dependencies, all MIT: `expo-background-task`, `expo-task-manager`, `expo-clipboard`, `unimodules-app-loader` (transitive). M18's third-party notices must include them.
- Decisions 0015 to 0017.

**Done when** was checked on an emulator: captures made in airplane mode arrived exactly once after reconnecting, with the app open, and with it closed by forcing Android's background job.

Measured on a debug build: phone save 9 ms p95 (budget 150), web save 104 ms p95 (budget 300), 100 queued captures sent in 6.1 s (budget 10).

## Not verified (M05)

- A share that starts the app from nothing. The development launcher drops it, and a build without the launcher exceeds Windows' path limit. A share into a new activity of the running app works.
- Background sending on Android's own 15-minute schedule, and in a release build.
- Updating a paired M04 phone in place. The emulator was unpaired when M05 was installed.
- On a device: a lost reply, an expired or old-history capture, biometric unlock and clipboard paste elsewhere. The first two are covered by tests.
- Android right-to-left layout, TalkBack, a tablet layout, a physical phone, Firefox and Safari.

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
- Android: if the activity is rebuilt while the app is locked, the first unlock can leave the lock screen up; Unlock works the second time (since M04).
- Android: text fields show the system's underline inside their border (since M04).
- M15 or earlier: configuring Kestrel in code replaces its `Kestrel` settings section (decision 0012).
- M18: a release APK cannot be built on Windows, where native paths exceed the limit. CI builds on Linux.
- M12: leave `identity_secrets` data out of backups (decision 0006).
- M15: container override for the loopback rule and persisted Data Protection keys (decision 0008).
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
