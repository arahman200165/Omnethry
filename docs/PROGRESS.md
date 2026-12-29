# Progress

## Current milestone

**M11 Trash, purge and protected areas:** done on 2026-12-28. CI passes. Next is M12, which needs a plan the owner approves.

Owner decisions: Restricted records appear in normal lists only while unlocked, relocking after 5 idle minutes and on app lock, backgrounding, tab close or sign-out; the phone unlocks by fingerprint or password, and either also approves purge and lowering sensitivity, while the web uses the password; a Restricted project covers its members, and files, versions and derived records inherit; links to a Restricted record read "Protected item" while locked, original labels return when it is lowered, and after purge they read "Deleted item"; Private shows a badge and stays out of the phone's saved Today; search keeps its "Include restricted" filter, without snippets; capture gets a Restricted toggle, also offline; purge is allowed any time from Trash; drafts of purged records are discarded with a notice; after 30 days a Today card, a Trash count and an opt-in generic notification.

Also approved: purge always verifies at the moment and signing in alone does not reveal Restricted; pairing and device management stay password-only; Today, reminders and alarms never include Restricted and the phone never caches it; the preview never blocks, up to 100 items; a purged project's members and linked actions survive; purge removes tags only that record used and clears saved-view search text that matched only purged records; unpinned versions older than 90 days are removed daily; Activity keeps one content-free "permanently deleted" line.

Architecture: one purge command in one transaction, each module supplying preview and removal, with files and search word tables cleaned by a job; a tombstone blocks ID reuse, and the record's events and receipts are deleted; each record stores its effective sensitivity behind one visibility rule, locked and missing looking the same; a hardware key behind the fingerprint (phone PIN does not count); devices fetch what was purged or restricted since they last asked.

Tasks:

1. [x] Effective sensitivity, unlock state and filtering on every read path (`ProtectedTests`).
2. [x] Web: set sensitivity, unlock, capture toggle, label masking (`protected.spec.ts`).
3. [x] Android: the same, with fingerprint and password (`protected.test.tsx`, `FingerprintTests`; checked on the emulator, including a fingerprint and a restricted capture while offline).
4. [x] Host: purge, preview, tombstone, file, index and label cleanup (`PurgeTests`).
5. [x] Both clients: Trash selection and purge, the device wipe list, the 30-day prompt (`purge.spec.ts`, `purge.test.tsx`).
6. [x] Version cleanup.
7. [x] Verify, record decisions, update progress, push, get CI green.

Done when: a canary test fills every field, purges, then searches all tables and stored files; a second calls every read endpoint while locked; browser and emulator checks, including a phone offline during purge and a fingerprint unlock; upgrade from the M10 schema; search budget on 100,000 records.

## Visual design (between M11 and M12)

Every screen on web and Android was restyled after the owner's mockups, with the new logo and fonts. Behaviour, data and the API did not change, apart from where controls sit. Decision 0031. Not a milestone.

- New dependencies: `@fontsource-variable/figtree` and `gabarito` (OFL-1.1), `@expo-google-fonts/figtree` and `gabarito` (MIT and OFL-1.1), `expo-font` (MIT). The phone needs a new native build.
- Checked: lint, typecheck, unit tests, browser tests; screenshots on web (dark, light, 390 and 320 px); on an emulator, dark and light, 200% text on Today, Tasks, Add or plan and More, and Today with the host stopped.
- Not checked: TalkBack, right-to-left on the phone, a physical phone.
- Changed tests: browser tests now expect Today's heading to be the date, the "Planned" and "Your day" regions, and project links inside the main area; one web unit test uses the new navigation selector.
- Not built, because the features do not exist: the mockups' routines, areas, weekly review and calendar.

## M11 delivered

- Ordinary, Private and Restricted records on both clients, carried to project members, files, versions and derived records. Restricted records are closed until the owner asks: a password in the browser, a fingerprint or the password on a paired phone. Decision 0029.
- Delete permanently from the Trash, for one item or up to 100, saying first what goes with each and what deletion cannot reach. Links then read "Deleted item" and the ID is never used again. Devices wipe their copies on reconnect and in the background. Decision 0030.
- A prompt after 30 days in the Trash: a Today card, a line in the Trash, and an opt-in notification on the phone that names nothing.
- Unpinned note versions are removed 90 days after they were replaced, and the history says how far back it goes.
- New dependency: `androidx.biometric:biometric` (Apache-2.0). M18's third-party notices must include it.

**Done when** was checked by `PurgeTests` (a canary word searched for in every table and stored file), `ProtectedTests` (every read endpoint while closed), the upgrade from the M10 schema, search p95 134 ms on 100,000 records ([results](performance/m11-search.md)), browser tests, and on an emulator: the protected area with fingerprint and password, a restricted capture while offline, a note deleted on the computer while the phone held an unsaved draft offline, deletion approved by fingerprint, and the 30-day card.

Found on the emulator and fixed: the phone's JavaScript engine has no plural rules, so the delete question and the Today card crashed while their tests passed under Node; the tests now refuse a plural message. The 30-day card also did not appear until a record changed.

Found by a browser test and fixed: a note or project page open while its record was deleted elsewhere went on showing it. Also fixed: the purge code had pulled the Markdown parser into the web client's first bundle, taking it from 516 kB at M10 to 647 kB; it is 528 kB now, still over the 500 kB warning.

Changes to earlier tests: `DatabaseTests` no longer expects an update of a version's text to be refused, because the host now rewrites link labels there; a search test now passes through the password prompt; two fields `ProtectedTests` sent were silently ignored by the host, so it was not testing them; and two of its list addresses did not exist.

## Not verified (M11)

- A physical phone, a release build, a tablet and TalkBack (M18).
- On the emulator: the background task's wipe on its own schedule, and right-to-left on the deletion screens.
- Deleting with tens of thousands of records, and the time version cleanup takes on a large history.
- Restoring a backup over deleted records (M12).

## M10

**M10 Today and reminders:** done on 2026-12-27. CI passes.

Owner decisions: working hours per weekday and a buffer now (from M28); commitments end with their day and unfinished ones are offered again, on any date; anything late is overdue, including passed planned dates, listed apart from passed due dates; one Due field with optional time and zone; reminders on any record, at a time or before due, with simple snooze (from M29); the phone arms local alarms, exact if permitted; an action menu on every item and a global **Add or plan** button; Today cached on the phone as the PRD's optional stale copy.

Also approved: only tasks are pinned; past days are read-only; on-hold projects' tasks are hidden; demand excludes overdue work; a time-ordered list of the day's timed items, not a block timeline; notifications read only "Reminder" with no buttons; Restricted records stay out of Today, the queue and alarms; no browser notifications.

Tasks:

1. [x] Time rules, timed due, settable test clock, migration, shared examples.
2. [x] Host: working hours, commitments, reminders, Today and reminder queries (decision 0028).
3. [x] Shared action list, then web: Today, due queue, action menu, add button, time inputs; browser test `today.spec.ts`.
4. [x] Android: the same screens, offline copy, typed time fields (emulator check with task 5).
5. [x] Android: opt-in notifications, alarms, background sync, reboot and permission handling.
6. [x] Move items in the milestones file (M28, M29), add purge to M11 and export to M13.

Done when: DST, half-hour offset, leap day, month end and zone-change tests pass; the queue works on web and emulator with notification permission denied; alarms checked on the emulator (exact, fallback, reboot, completed elsewhere); Today p95 under 500 ms on 100,000 records.

## M10 delivered

- Today for any date on both clients: three commitments, the day's items, past due and planned earlier, a list of timed items, available time against estimates, and the Inbox count. Unfinished commitments are offered again the next day.
- Due dates with an optional time and zone. A skipped clock time asks for the next valid one; a repeated one means the first unless the second is chosen.
- Reminders on any record, at a time or before due, with a due queue, snooze and dismiss. The queue is a query over the clock, so nothing has to fire or be cancelled.
- Android: opt-in notifications reading only "Reminder", set as local alarms; a last Today kept on the phone and marked out of date.
- An action menu on every item and a global **Add or plan** button.
- No new third-party dependencies. Decision 0028.

**Done when** was checked by `TodayTests` and the shared time examples (DST gap and overlap, half-hour offset, leap day, month end, zone change), and the queue on the web and on an emulator with notification permission refused.

Also checked: Today p95 69 ms on 100,000 records ([results](performance/m10-today.md)), upgrade from the M09 schema, web flows in browser tests including right-to-left and a narrow window, and on an emulator: exact alarms, late ones without the permission with the app closed, restore after a restart, completion on the computer picked up by the background task, unpairing, opening Today from a notification, working hours, commitments, snooze, a timed deadline, the offline copy and right-to-left.

Found on the emulator and fixed: "Set working hours" opened Preferences with no way back. Found in the tests and fixed: a new database connection for every query used up Windows' outgoing ports, so the fixture now pools them.

## Not verified (M10)

- A physical phone, a release build, a tablet and TalkBack (M18), including how a maker's battery saving treats alarms.
- Alarms after the app is updated in place, after exact alarms are withdrawn (they wait for the next sync), and the background task on its own schedule; it was forced.
- Screen readers, Firefox and Safari.
- With `SCREENSHOTS` set, one file test in the browser run fails when the whole set runs; it passes without it and alone.

## Open (M10)

- A closed phone hears of changes only from the background task, at most every 15 minutes: it can still ring for something just finished on the computer, or miss a reminder set only minutes ahead.
- The web's first bundle is 516 kB, over its 500 kB warning (error at 1 MB).

## M09 delivered

- Tasks: Open, Doing, Waiting (with its reason), Done and Cancelled, checklist, estimate, priority, due and planned dates. A finished task changes only by being reopened, which is recorded. A capture becomes a task in place and can have a linked second action.
- Projects: outcome, description, status, own order, counts, and any task, note or capture as a member. Ending or putting one away with open tasks asks what becomes of them.
- Web: task list and drag board, project pages, bulk changes, project and due date in the capture composer. Android: the same without the board, and the composer's fields work offline.
- Search and saved views filter, sort, group and show every task field. The index is rebuilt once after upgrading.
- Converting a task back to a capture now keeps its details (changes decision 0015). Decisions 0026 and 0027.
- No new third-party dependencies. The web board uses drag and drop from `@angular/cdk`, already present.

**Done when** was checked by tests of every state transition and correction: on the host (`PlanningTests`), in the shared client rules, and on both clients from each state (web in the browser, Android in Jest).

Also checked: search p95 142 ms on 100,000 records ([results](performance/m09-search.md)), upgrade from the M08 schema, web flows in browser tests including right-to-left and a narrow window, and on an emulator: creating a task, its fields and checklist, completing with unchecked items and undo, a project with a task and the question when completing it, an offline capture with a project and date whose project was closed meanwhile, a bulk change and undo, search by priority, a description, and right-to-left on the task list and a task.

## Not verified (M09)

- A physical phone, a release build, a tablet and TalkBack (M18).
- On the emulator: putting a project on hold or archiving it, and right-to-left on project screens. Jest covers the archive question.
- One of five timing runs stopped on `search.timed_out` in a layout outside the budget and did not repeat; a first rare-word search just after a database restart took 5.6 s ([details](performance/m09-search.md)).
- A browser test of removing and restoring a file (`attachments.spec.ts`) failed once and passed about ten other times.

**M08 Files and attachments:** done on 2026-12-27. CI passes.

## M08 delivered

- JPEG, PNG and PDF up to 25 MiB on captures, notes and tasks, up to 10 each. Resumable part uploads, digest and type checks, quarantine, content-addressed storage, previews, removal with restore.
- Limits and safety: total cap, free-space reserve, read-only mode on a critically full disk, a daily sweep of what nothing refers to.
- Search by file name and a "Has file" filter.
- Web: attach, drag and drop, paste, progress, viewing, quarantine, usage and cap.
- Android: in-app or system camera, file picker, sharing one or several files (also while locked), encrypted staging, upload behind a notification, image and PDF viewers, "Open with" and "Save a copy" with warnings, location removal.
- New dependencies: `PDFtoImage` (MIT, with PDFium, Apache-2.0), `SkiaSharp` and `SkiaSharp.NativeAssets.Linux.NoDependencies` (MIT). No new JavaScript or Android packages. M18's third-party notices must include them.
- Decisions 0023 to 0025.

**Done when** was checked by `FileTests`: disk-full, permission and crash faults injected at each of the six publish steps never leave a file marked ready, and the upload then succeeds. A crash is an injected exception with the check counter left raised; no process is killed.

Also checked: search at p95 132 ms with 10,000 files totalling 10 GiB ([results](performance/m08-search.md)), upgrade from the M07 schema, web flows in browser tests, and on an emulator: both cameras, picker, share while locked, offline capture and later upload, upload in the background and after a force-stop, viewers, "Open with", "Save a copy", quarantine, location removal, deletion of viewing copies on lock, and right-to-left on the Inbox, capture, record and viewer screens.

Found on the emulator and fixed: a force-stopped phone left a request holding a temporary file, and the host then reported a stored file as failed; a screen under the lock cover fetched its viewing copy again.

## Not verified (M08)

- A physical phone, a release build, a tablet and TalkBack (M18). Control labels were read through the accessibility tree only.
- A share that starts the app from nothing: the development launcher drops it, as in M05.
- The `dataSync` service's daily time limit, and uploads of large files over real home Wi-Fi.
- Screen readers, Firefox and Safari. The web's PDF tab was checked in Edge only.
- The host's file store on a real full disk or a Linux permission failure; both are injected.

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
- A full local `dotnet test` on Windows can fail a few tests with "Only one usage of each socket address" while connecting to the test database: closed connections use up the ports. They differ each time and pass alone. More frequent since M09 grew the suite.
- M16: run the database tests on Windows too. CI skips them there because Windows runners cannot start Linux containers.
- Android builds on Windows need `OMNETHRY_CXX_DIR`; a new native library with long paths could need Windows long-path support.
- `npm audit`: findings in Jest and Expo build tooling, and in the CSS parser of `react-native-svg`, which the app does not import. Recheck when Expo updates.
- The PRD names Today, Inbox, Library and Review as the default shell (catalog section) and Today, Inbox, Library and More elsewhere. M01 follows the latter.
