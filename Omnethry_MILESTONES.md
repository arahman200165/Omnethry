# Omnethry milestones

The build order for [Omnethry_PRD.md](Omnethry_PRD.md). The PRD defines behaviour. This file defines order. Where they disagree about behaviour, the PRD wins.

## Planning assumptions

| Topic | Decision |
|---|---|
| Capacity | One developer with heavy AI assistance |
| Coverage | The whole PRD. Later milestones state only what the PRD makes apparent and are detailed when reached |
| Clients | Web and Android ship together in each feature milestone |
| Priority | Core, then knowledge and learning, local AI, planning and habits, health and body, everything else |
| Real data | **Dummy data only until M84 passes.** This includes the owner's own installation |
| Hosting | Home PC. Private network and public HTTPS remote access arrive before the alpha |
| Release | Early public alpha (M18) with Windows installer, Linux package and Docker Compose |

The order after health and body (automation, money, administration, people and work, experiences, extensibility) follows technical dependencies. It can be reshuffled at any phase boundary.

## How to use this file

- Do one milestone at a time, in order. Each ends with working, demonstrable software.
- At the start of a milestone, read the linked PRD sections, settle its **Decide** items and write a short task plan.
- Items deferred from a milestone are written into a later one. Nothing is dropped silently.
- Sizes for later milestones are rough. Re-estimate at each phase boundary.

## Definition of done (every milestone)

- Web and Android deliver the feature, or the milestone states why a client has no surface.
- Loading, empty, error, stale, locked and recovery states exist for new views.
- All effects go through the shared authorization and command handlers.
- Unit, integration and end-to-end tests pass, including time and permission cases where relevant.
- Keyboard use, visible focus, contrast and 48 dp touch targets are checked on new screens.
- A security pass covers new endpoints, inputs and data classes. Logs contain no record content.
- New records are searchable, exportable, restorable and purgeable.
- Schema changes have migrations tested from the previous milestone.
- Synthetic fixtures exist for new record types. No real personal data appears anywhere.

## Phases

| Phase | Milestones | Outcome |
|---|---|---|
| A. Foundation | M01–M04 | Claimed host and a paired phone |
| B. Core loop | M05–M11 | Capture, notes, search, files, tasks, Today, deletion |
| C. Public alpha | M12–M18 | Backup, export, remote access, installers, release |
| D. Knowledge and learning | M19–M24 | Sources, documents, learning, research |
| E. Local AI | M25–M27 | Semantic search and cited answers |
| F. Planning and habits | M28–M33 | Calendar, reviews, goals, habits, decisions |
| G. Health and body | M34–M40 | Observations, sleep, fitness, food, wellness |
| H. Automation and trust | M41–M44 | Grants, workflows, connectors |
| I. Money and possessions | M45–M51 | Ledger, inventory, home, shopping, vehicles |
| J. Administration and continuity | M52–M57 | Cases, immigration, legal, insurance, preparedness |
| K. People and work | M58–M66 | CRM, family, career, business, infrastructure |
| L. Experiences and history | M67–M74 | Travel, places, faith, leisure, memories, genealogy |
| M. Intelligence and extensibility | M75–M80 | Reports, custom types, simulation, agents, extensions |
| N. Hardening and 1.0 | M81–M84 | Audit, performance, recovery, go-live |

---

## Phase A — Foundation

PRD: Architecture, Information model, API and online continuity, Security and privacy, Screens and interaction.

### M01 — Repository and walking skeleton
- Monorepo layout from the PRD: `src/Host`, `src/Kernel`, `src/Modules`, `src/Infrastructure`, `clients/web`, `clients/android`, `packages/contracts`, `packages/design`, `tests`, `ops`, `docs`.
- ASP.NET Core host, private development PostgreSQL, one migration, health endpoint.
- Angular shell with navigation rail and responsive breakpoints. Expo development build with Today, Inbox, Library and More tabs.
- OpenAPI snapshot and generated TypeScript bindings. Design tokens with dark, light and system themes. Localizable strings.
- CI for build, test and lint. Pinned toolchains and lockfiles. `CLAUDE.md`, license file and decision-record folder.
- **Done when:** a clean checkout builds host, web and Android, and CI is green.

### M02 — Owner claim, authentication and first run
- One-use setup proof from the local launcher, owner claim, permanently closed enrollment.
- ASP.NET Core Identity password login, recovery codes, sessions, lock, sign out everywhere, rate limits.
- Language, time zone, week start, currency and theme. Resumable setup.
- Loopback binding, Host and Origin checks, secure cookies, antiforgery, restrictive CSP.
- **Done when:** a fresh host can be claimed exactly once, and recovery works.

### M03 — Records spine and command pipeline
- Entity table with UUIDv7, revisions, lifecycle and sensitivity.
- Extend the command pipeline from M02 to entities, and add `GET /commands/{id}` for the receipt of a command.
- Events, transactional outbox, leased durable worker, job status.
- Module manifest and composition tests (cycles, duplicate kinds and commands, missing migrations).
- Fake clock and fault-injection hooks.
- Change notices pushed to open web tabs, so that they follow preference changes, lock and sign-out (added 2026-12-26).
- **Done when:** replay, stale revision, altered replay and crash-before-acknowledge tests pass.

### M04 — Android pairing and device trust
- Private-interface LAN listener over HTTPS with server identity confirmation.
- One-use 5-minute invitation by QR or manual entry, device keys, rotating refresh grants.
- Device list with labels, last contact and per-device revocation. `GET /capabilities`.
- Android encrypted local store (SQLCipher, Keystore), app lock and hidden snapshots.
- From M03: give receipts and events the paired device instead of the single browser device, recheck session and device revocation inside the command transaction, and follow the change stream on Android.
- **Decide:** how a phone trusts a private server certificate.
- **Done when:** a phone, on an emulator, pairs over the home network, and a revoked phone is refused. A physical phone is checked in M18.

## Phase B — Core loop

PRD: Core behavior, Screens and interaction, API and online continuity, Core operating system.

### M05 — Capture and Inbox
- Line, multiline, URL and shared-text capture with source preserved.
- Inbox entry separate from record type: file, convert to task or note stub, defer, archive, trash.
- Android share intent, offline create-only queue, receipt check, retry and rescue, visible save states.
- Bulk archive or defer up to 100 items with preview and undo. Bulk tag is in M06, with tags (moved 2026-12-26).
- From M03: `GET /records/{id}`, record lists with cursor pagination, and live update of those views.
- From M04: show each device's pending state on the device list, and keep unsent captures when a pairing ends. Unpairing a phone from elsewhere deletes them (changed 2026-12-26, decision 0016).
- **Done when:** airplane-mode captures arrive exactly once after reconnect.

### M06 — Notes, links, tags and revisions
- Markdown editor with safe preview, draft recovery, revision comparison and restore-forward.
- Links by ID, backlinks, typed relations, placeholders for deleted targets.
- Tags, and Work and Personal lenses with a visible scope indicator.
- From M05: add tag and untag to the bulk action, with its preview and undo.
- Collision view showing saved revision and pending edit side by side.
- **Done when:** renaming keeps links working and two-tab edits lose nothing.

### M07 — Search, command palette and history
- Permission-aware full-text search over titles, bodies, tags and filenames with defined ranking tiers. Filenames moved to M08 and the project filter to M09 (2026-12-27).
- Filters, direct-ID lookup, saved views, index age and online rebuild.
- Ctrl+K palette, shortcuts, rebinding, deep links without private titles.
- Readable timeline with provenance.
- Reference-corpus generator for performance testing.
- **Done when:** search meets budget on 100,000 generated records.

### M08 — Files and attachments
- Resumable part uploads, digest verification, quarantine, immutable content-addressed storage.
- JPEG, PNG and PDF up to 25 MiB, type checks, quotas, previews.
- Android camera and share capture that copies bytes before permission expires.
- Low-space behaviour and orphan sweep.
- From M07: add attachment file names to search, and attachments to the corpus generator.
- Added 2026-12-27: files on captures, notes and tasks, up to 10 each; removal with restore; system camera beside the in-app one; web drag, drop and paste; phone file picker; multi-file share; a "Has file" filter.
- Added 2026-12-27: the read-only mode for a critically full disk. Its streaming export moved to M13.
- **Done when:** injected disk and permission failures never produce a falsely ready file.

### M09 — Tasks and projects
- Open, Doing, Waiting, Done and Cancelled, with waiting reason, checklist, estimate, priority, due and planned dates.
- Projects with outcome, ordered tasks, counts and archive choices.
- Convert a capture in place and create a linked second action. Keyword ordering by priority, estimate and planned date.
- From M07: add the project filter to search and saved views.
- Added 2026-12-27: project status and any-record membership; priority P1 to P4; a web task board; descriptions with note editing and history; every task field in search and saved views; bulk project, status, priority and planned date; an optional project and due date in the capture composer. Tasks and projects sit inside Library (decisions 0026 and 0027).
- **Done when:** every state transition and correction is covered by tests on both clients.

### M10 — Today and reminders
- Today with three pinned commitments, remaining items, overdue obligations, inbox count and available time.
- Civil dates, timed deadlines with zones, daylight-saving handling.
- Reminders: in-app due queue, opt-in Android notifications with generic lock-screen text, cancellation on completion.
- Universal action menu.
- Added 2026-12-27: working hours and a buffer (from M28); snooze, and dismissal on every device (from M29); reminders on any record; Today for any date; local alarms that need no computer at the time; a last Today kept on the phone.
- **Done when:** timezone and DST tests pass, and the queue works without notification permission.

### M11 — Trash, purge and protected areas
- Active, archived, trashed and purged lifecycle, 30-day review prompt, dependency preview, recent authentication.
- Purge across search, previews, caches, queues and derived data, including offline devices on reconnect.
- Sensitivity classes and propagation, restricted areas with fresh verification.
- From M03: purge covers events, jobs and receipts and leaves a tombstone that stops an identifier being reused. Opening or lowering a Restricted record needs recent authentication.
- From M06: remove unpinned note versions older than 90 days and show the oldest recoverable one. Purge covers note text, history, links, tag memberships and drafts.
- From M07: purge covers both search indexes, their word tables (rebuild them, as they keep words of removed text until then), history and saved views (queries and pinned records). Recent searches on a device are cleared. Searching Restricted records needs recent authentication.
- From M09: purge covers task and project rows, checklist items, project membership, the status log, waiting reasons, description text and the planning fields in the search index. Converting a task back keeps its details, so purging that capture removes them too.
- From M10: purge covers pins and reminders, and the phone drops the alarms and the Today copy that mention a purged record.
- **Done when:** canary content cannot be found anywhere after purge or from a locked client.

## Phase C — Public alpha

PRD: Self-hosting and continuity, Security and privacy.

### M12 — Encrypted backup and restore
- Pinned restic adapter, consistent snapshot dump, manifest, scheduled and manual runs, verification, retention.
- Restore into an empty location, new epoch, session and device reset, outgoing work paused.
- Leave the data of the `identity_secrets` schema out of dumps. After a restore the owner runs `reset-code`, then sets a new password and recovery codes.
- Independent recovery secret and restore kit, confirmed by reopening a test snapshot.
- **Done when:** a profile restores on a second machine with matching counts and hashes.

### M13 — Export, import and portability
- Portable ZIP64 archive with NDJSON, Markdown, CSV, originals and checksums. Plain-export warnings.
- Import pipeline with preview, batches, duplicate candidates, quarantine and batch undo.
- Adapters for Markdown folders, bookmark HTML, CSV, ICS and vCard. Calendar and contact rows are staged until M28 and M58.
- From M07: export saved views and keyboard shortcut bindings.
- From M08: export attached files, their names and removed state, and add the streaming export to another volume that the read-only low-disk mode offers.
- From M09: export tasks with their checklists and status log, the details kept by converted captures, projects with their order, and description text with its versions.
- From M10: export reminders, pinned commitments by date, working hours and the buffer.
- **Done when:** an export reimports into a blank profile without loss beyond the stated notes.

### M14 — Remote access
- Private network profile (Tailscale or WireGuard style) documented and tested.
- Public HTTPS with Caddy, TOTP, passkeys, step-up authentication, short sessions, trusted-proxy rules.
- Connectivity tests and reconnect wizard. No automatic router changes.
- Optional OpenID Connect sign-in including Google, bound by issuer and subject.
- From Phase A: check Firefox and Safari, including the change stream, over the real HTTPS origin and through the relay.
- **Decide:** whether an outbound tunnel adapter is needed now or later.
- **Done when:** wrong origin, lost factor, revocation and misconfiguration tests pass from outside the LAN.

### M15 — Docker Compose, upgrades and System screen
- Signed Compose bundle, pinned images, persistent volumes, health-based startup, loopback mapping.
- Let the host accept mapped requests inside a container despite its loopback-only rule, and persist its Data Protection keys.
- Upgrade flow with recovery point, migration lock, refusal of newer schema by older binary.
- System screen: devices, access, connectivity, backup, storage, updates, diagnostics, export.
- From M03: the System screen lists failed and unknown-outcome jobs, to retry or reconcile.
- Structured local logs and redacted diagnostics bundle.
- **Done when:** `docker compose up -d` leads to a claimable host, and a failed upgrade is recoverable.

### M16 — Windows installer
- Signed installer provisioning private PostgreSQL and storage, launcher and always-on service options.
- Resumable setup journal, previous-install detection, volume-protection check, safe uninstall.
- **Decide:** installer technology and code-signing certificate (a recurring cost).
- **Done when:** install, upgrade and uninstall work on a clean Windows 11 VM with no shell commands.

### M17 — Linux package and recovery parity
- Signed self-contained x64 package, unprivileged systemd service, SSH-forward first-run.
- Recovery tested Windows to Linux and native to Compose, both directions.
- **Done when:** a clean Ubuntu 24.04 install passes the first-run journey and cross-restores.

### M18 — Public alpha release
- Signed APK, install and operator guides, threat model, restore guide, third-party notices.
- Disposable sample profile. PWA shell that caches only public assets.
- Prominent "alpha, test data only" warning in the app and README.
- Accessibility pass and first published performance report.
- From M04: on a physical phone, pair by scanning with its real camera, reach the host through the Windows firewall rule, and check that a release build blocks screenshots. Also reach the host by its `.local` name.
- **Done when:** someone following only the docs can install, pair and capture.

## Phase D — Knowledge and learning

PRD: Knowledge management, Education, Documents, Universal data ingestion, Universal document processing, Personal research.

### M19 — Knowledge workspace
- Note templates, typed and owner-defined predicates, hierarchical views, collections with validated queries.
- Second-pane source view, three-pane desktop layout, tablet list and detail.
- From Phase A: check the existing screens in a tablet layout.
- Bounded link neighbourhood and virtualized board with saved layout and linear navigation.

### M20 — Sources and ingestion
- Source URL, access date, optional permitted snapshot, excerpt anchors that flag when stale.
- Ingestion from browser, folders, files, feeds, clipboard, camera OCR, QR and barcode, through staged batches.
- Reimport matching by source identity and digest. NFC is an optional adapter.
- **Decide:** browser extension or bookmarklet for web capture.

### M21 — Desktop companion
- Signed per-user tray app for Windows and Linux: pairing, global capture shortcut, file and clipboard capture with preview.
- Separate directory grants for watched folders, external file references with missing and changed states.
- Removable without affecting host or web.

### M22 — Document processing and administration
- Version chains over immutable originals, obligations linked to tasks.
- Local extraction and OCR in a limited worker, page offsets and confidence, explicit acceptance of values.
- Redaction with no hidden text left behind, signature verification evidence.
- **Decide:** OCR engine and signature verifier.

### M23 — Learning and recall
- Objectives, prerequisites, resources, planned practice, self-assessed proficiency.
- Versioned review scheduler (repeat, hard, good, easy) with daily limit. Cards from selected notes.
- Competencies with dated evidence and selective portfolio export.
- **Done when:** the "Article to skill" journey passes end to end.

### M24 — Research and experiments
- Literature reviews, methods, variables, data collection, findings, evidence quality, peer feedback.
- Predeclared versus exploratory outcomes, missingness, pinned input snapshots on rerun.
- Safe formula engine (first version): allowlisted expression trees with units and limits.

## Phase E — Local AI

PRD: Automation and personal intelligence, Personal search intelligence. All features stay optional.

### M25 — Provider registry and semantic search
- Adapter contract with task types, limits, cost units and cancellation. Off by default.
- Local embeddings with pgvector, permission filtering before and after ranking, purge and rebuild.
- **Decide:** local model runtime, embedding model and license, minimum hardware.
- **Done when:** every core flow still works with no provider.

### M26 — Cited answers, memory and evaluation
- Answers from permitted revisions with jump-to-source citations or abstention.
- Editable prompt templates, owner-approved memory with scope and expiry.
- Optional cloud provider with outgoing-field preview and hard spending cap.
- Evaluation suite meeting the PRD thresholds (100 answerable, 30 unanswerable).
- **Done when:** zero unauthorized disclosures in the suite.

### M27 — Voice and proposals
- User-invoked voice transcription with correction, transcripts anchored to audio.
- Typed draft proposals the owner can edit and apply. No unattended effects yet.

## Phase F — Planning and habits

PRD: Planning and history, Time management, Goals, Habits, Journaling, Identity and philosophy, Decision-making, Rules for recurrence.

### M28 — Calendar, time blocks and capacity
- Day and week views, create, move and resize, overlap and capacity warnings, non-gesture move dialog.
- Busy intervals. Planned versus actual by area. ICS import and export. Working windows and the buffer moved to M10 (2026-12-27).

### M29 — Recurrence
- Series, exceptions, "this and future", fixed and rolling schedules, documented RFC 5545 subset.
- Unique occurrence keys and bounded materialization. Notification quiet hours and a primary notification device. Snooze and cross-device dismissal moved to M10 (2026-12-27).
- **Done when:** DST gap and overlap, half-hour offset, leap day and month-end tests pass.

### M30 — Reviews and journaling
- Weekly review with snapshot, carry-forward and revisions. Journal templates, period summaries, memory resurfacing controls.
- **Done when:** the "Return after absence" journey passes.

### M31 — Goals, life planning and identity
- Increasing, decreasing, binary and milestone targets with weights. Direction statements, vision boards, future letters.
- Year-to-day zoom. Versioned principles, values linked to decisions and practices, reflection prompts.

### M32 — Habits and routines
- Cue, smallest action, cadence, skip policy, ordered steps, done to unknown states with denominators.
- Baseline comparison, gentle restart, optional private milestones.

### M33 — Execution tools and decisions
- Acyclic dependencies and earliest finish, personal sprint view, pausable timer with actual duration.
- Plan preview using energy windows and switch penalties. Capacity estimates from observed durations.
- Decision records: options, vetoes, weights, evidence, confidence, review date and sensitivity.

## Phase G — Health and body

PRD: Health through Sleep, Mental wellness, Personal care, Accessibility and rehabilitation, Addiction recovery, Observation provenance.

### M34 — Observations and Health Connect
- Quantities with units, conversions, source, quality and corrections. Manual entry and file import.
- Health Connect adapter for opted-in types, cursors, gaps, overlap handling, withdrawal choices.
- From M07: add observations to the corpus generator.

### M35 — Health records
- Restricted chronological facts, original instructions, appointment questions, reference ranges, paired readings.

### M36 — Sleep and fitness
- Sleep intervals, stages, naps, notes, wind-down reminder, variability against own goals.
- Training blocks, sets and laps, bests, interrupted workout drafts, plan versus actual.

### M37 — Nutrition and food
- Recipes with scaling and declared exclusions, servings, targets, lots, use-by dates, waste, shortage lists.
- Receipt prices link to the ledger once M46 exists.

### M38 — Analytics foundations
- Measure, window, baseline and view saved as inspectable widgets with data tables and exclusions.
- Missing, skipped and zero kept distinct. Coverage requirements and paired association views.
- **Done when:** the "Routine experiment" journey passes.

### M39 — Mental wellness and recovery
- Optional scales, private coping plan with immediate exit, protected reflection.
- Recovery goals with tracking, substitution plans, milestones, kept out of rewards and messaging.

### M40 — Personal care, accessibility and long-term care
- Grooming routines, outfits, sizes, product links, private dated photos.
- Rehabilitation appointments and exercises, accommodations, equipment servicing, restricted work exports.

## Phase H — Automation and trust

PRD: Delegated autonomy, Deterministic workflow runtime, Connectors, Personal trust and permissions, Notification orchestration. Needed before anything is sent externally.

### M41 — Grants and permissions
- Owner-issued grants with scope, limits, expiry and revocation. Quota reservation and live rechecks.
- Grant inspector, personal API tokens, denial of everything outside the delegated API.

### M42 — Workflow runtime
- Typed triggers, conditions and steps, declarative editor, dry run, run inspector, execution limits, global stop.
- Warranty-reminder recipe as a fixture.

### M43 — Visual builder and webhooks
- Visual editor that round-trips the declarative form. Versioned publication.
- Signed replay-resistant inbound webhooks, outbound grants with schema validation, outbound request blocking rules.

### M44 — Connectors, delivery and attention
- Connector lifecycle (test, scope, preview, sync, pause, revoke, remove) with secrets storage.
- Email delivery within recipient, template and frequency limits. Unknown outcomes reconciled.
- Digests, priority and escalation. Versioned source mappings with schema-drift quarantine.
- **Decide:** first email provider.

## Phase I — Money and possessions

PRD: Personal finance, Finance and reconciliation, Home, Inventory, Shopping, Vehicles, Personal services.

### M45 — Ledger
- Double-entry journals, accounts, splits, multi-currency clearing legs, reversals, integer minor units.
- Planned, pending and posted kept separate. Balanced-entry property tests.

### M46 — Statements, budgets and obligations
- CSV import, candidate matching, reconciliation and period locking. Budgets, recurring plans, loans.

### M47 — Positions and projections
- Investment lots, dated price sources, liabilities, statement exports, cash-flow scenarios with sensitivity.

### M48 — Home and inventory
- Properties, rooms, containers, serialized and quantity items, custody, lending, disposal.
- Manuals, warranties, service history, meter readings. Read-only local device gateway.

### M49 — Shopping and vendors
- Alternatives, cooling-off dates, returns, refunds, loyalty balances, price observations.
- Vendor quotes, revisions, support cases and reviewed merging of providers.
- **Done when:** the "Appliance repair" and "Autonomous household workflow" journeys pass.

### M50 — Vehicles and transport
- Odometer, fuel, tyres, date-or-distance service, saved routes and fares, total cost and efficiency.

### M51 — Logistics and errands
- Deliveries, returns, collections and appointments grouped into routes. Manual status, protected pickup tokens.

## Phase J — Administration and continuity

PRD: Universal case management, Immigration, Legal, Insurance, Housing, Preparedness.

### M52 — Case engine
- Versioned types and status graphs, requirements, evidence, deadlines with conflicting interpretations.
- Frozen submission manifests. Effective-dated facts with precision, confidence and original spelling.

### M53 — Immigration and residency
- Dated histories, name and date comparison, application tracking, fees and correspondence.
- **Done when:** the "Historical consistency" journey passes.

### M54 — Legal matters
- Matters, deadlines, contract revisions, evidence indexes, selective export, immutable closed evidence.

### M55 — Insurance and claims
- Premium and coverage comparison, renewals, policy-in-effect at incident, claim tracking.

### M56 — Housing and relocation
- Option comparison, applications, rent changes, utilities, inspections, deposits, move inventory, address history.

### M57 — Preparedness and continuity
- Emergency subset with print and offline options, instructions and custodians, annual checklist.
- Verified, locally unlocked read-only packs on Android (reused by travel).

## Phase K — People and work

PRD: CRM, Communication, Family, Romantic relationships, Pets, Community, Events, Career, Entrepreneurship, Software infrastructure, Digital life.

### M58 — Contacts and relationships
- Aliases, circles, reversible deduplication, interactions, cadence, partial dates, gift notes. vCard.

### M59 — Communication
- Interaction timeline, drafts from notes, selected message and export ingestion, scheduled sends under grants.
- **Done when:** the "Follow-up" journey passes.

### M60 — Family, dependants and partners
- Separate care-subject records, education, childcare and elder care, support obligations, traditions.
- Restricted relationship, counselling and reproductive records with no leaked counts.

### M61 — Pets and community
- Species profiles, vaccinations, boarding exports. Volunteering, civic events, pledged versus contributed hours.

### M62 — Events and hospitality
- Invitations, attendance, seating, catering, budget, tasks and retrospective.

### M63 — Career
- Skills and renewals, achievement bank, tailored subsets, application stages, offer comparison.

### M64 — Entrepreneurship
- Idea validation, pricing, leads, draft invoices, payment reconciliation, business profitability.

### M65 — Software projects and infrastructure
- Roadmaps, snippets, decisions, CI results, services, DNS, certificates, topology, costs, restore drills.
- Read-only discovery from permitted APIs.
- **Done when:** the "Infrastructure continuity" journey passes.

### M66 — Digital life
- Accounts, devices, software, licenses, domain expiries, password-manager references, duplicate files, usage summaries.

## Phase L — Experiences and history

PRD: Travel, Geography, Religion, Entertainment, Creativity, Memories, Genealogy, Life events, Environment, Gamification, Publishing.

### M67 — Travel
- Legs across zones, bookings, packing, estimates, offline pack with verification, expense drafts.
- **Done when:** the "Trip" journey passes.

### M68 — Places and geography
- Saved maps, amenity lists, floor plans, coarse place logging, location reminders with explicit permission.
- **Decide:** map data source and offline licence.

### M69 — Faith and spirituality
- Tradition and calendar, prayer and fasting schedules, study, pilgrimage, giving and Zakat links.
- **Decide:** first calendars and calculation conventions.

### M70 — Leisure and environment
- Works, editions, progress, outings and recommendations with explanations.
- Utility and waste observations, seasonal and workspace plans.

### M71 — Creativity and publishing
- Fragments to projects, chapters and scenes, media catalogue and credits.
- Blogs, newsletters, portfolios, rights, metrics, income, allowlisted export and granted publication.

### M72 — Memories and multimedia
- Photo, audio, video and scan archives, metadata, duplicate detection, location stripping, derivatives.
- **Decide:** larger file limits and media storage growth, beyond the 25 MiB capture limit.

### M73 — Genealogy and life events
- Sourced family tree with conflicting claims and cycle rejection, living-relative protection.
- Life chapters, checklists, uncertain dates, suppressed anniversaries.

### M74 — Gamification
- Private progress from unique events, adjustable challenges, fictional campaign, symbolic rewards.

## Phase M — Intelligence and extensibility

PRD: Customization, Database architecture, Data governance, Reporting, Analytics, Simulation, Advanced life intelligence, Extension contract.

### M75 — Custom types, forms and layouts
- Custom fields and types, form and layout builder, schema diff preview, declarative packages with capability review.

### M76 — Data governance and warehouse
- Catalogue, dictionary, lineage, quality, completeness and retention views. Versioned fact tables and pivots.
- Forecasts with time-ordered holdout and baseline. Optional composite scores.

### M77 — Reporting and publishing
- Report designer, PDF, spreadsheet, document, presentation, mail merge, print and scheduled reports.

### M78 — Simulation and life intelligence
- Scenarios, constraints, sensitivity, dated branches, scoped explanations, repair proposals for failing routines.

### M79 — Bounded agents
- Finite tool plans, per-step policy gateway, time, cost, action and recursion budgets, adversarial tests.

### M80 — Isolated extensions and transforms
- Sandboxed runtime with narrow broker, signed manifests, explicit grants, resource limits, uninstall recovery.
- **Decide:** sandbox technology. If isolation cannot be demonstrated, ship declarative packages only.

## Phase N — Hardening and 1.0

PRD: Security and privacy, Performance budgets, Self-hosting and continuity, Accessibility.

### M81 — Security audit
- Full threat-model walkthrough, dependency and supply-chain review, permission and search-leak tests, fuzzing of parsers.
- Independent review is strongly recommended before real data.

### M82 — Performance and scale
- Full reference corpus on reference hardware, every budget measured and published, 10x stress tier.

### M83 — Recovery and reliability
- Fault injection at every publish boundary, full disk, power loss, restore drills on both OSes, upgrade from every released version.

### M84 — Accessibility audit, 1.0 and go-live
- WCAG 2.2 AA audit with NVDA, Orca and TalkBack. Module disable, erase and uninstall verified.
- Documentation complete and 1.0 released.
- **Go-live gate for real data:** M81 to M83 pass with no open high-severity findings, a verified backup and restore drill is recorded, and the recovery kit is stored off the host.
