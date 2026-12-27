# Omnethry

Omnethry is a self-hosted, open-source (Apache-2.0) personal operating system for one owner across many devices. It combines personal knowledge, planning, relationships, assets, finance, health records, analytics, automation and assistant features over one linked set of records, on a computer the owner controls.

The owner can capture a receipt on Android, find it from a laptop away from home, link it to an appliance, create a warranty reminder and later recover the entire history on another computer. Local use requires no paid service. Remote access may incur domain or relay fees. AI is optional throughout.

## Contents

- [Scope and constraints](#scope-and-constraints)
- [Core behavior](#core-behavior)
- [Screens and interaction](#screens-and-interaction)
- [Cross-domain journeys](#cross-domain-journeys)
- [Capabilities](#capabilities)
- [Shared platform services](#shared-platform-services)
- [Architecture](#architecture)
- [Information model](#information-model)
- [API and online continuity](#api-and-online-continuity)
- [Security and privacy](#security-and-privacy)
- [Self-hosting and continuity](#self-hosting-and-continuity)
- [Automation and personal intelligence](#automation-and-personal-intelligence)
- [Rules for complex domains](#rules-for-complex-domains)
- [Performance budgets](#performance-budgets)

## Scope and constraints

| Area | Rule |
|---|---|
| Ownership | One installation has exactly one human security principal. Phones, tablets, browsers, service tokens and agents are revocable delegates. Contacts and people mentioned in records never get access. Workspaces are filters over one life. Each additional owner runs a separate installation. |
| Platforms | Windows and Linux host and web desktop, Android phone and tablet |
| Cost | Local operation requires no paid services. A paid capability has a disabled state that leaves core operations intact. |
| Hosting | Home computer or rented server. One authoritative installation serves the owner's devices. |
| Installation | Native Windows and Linux installers provision the application, private PostgreSQL service and file storage. Docker Compose offers the same capabilities. |
| Connectivity | Local access by default. Support public HTTPS with MFA and optional private network access. A remote browser needs no companion or VPN on the public route. |
| Online-first operation | Authoritative reads and changes require a reachable host. Preserve unfinished drafts, new captures and pending uploads during outages. Selected downloads are read-only. |
| Security | Trust the running host. Protect disks, encrypt backups and use authenticated, encrypted network connections. |
| Authentication | Local account with optional external identity providers, passkeys, MFA and independent recovery. |
| Distribution | Publish the complete self-hosted platform on GitHub under Apache-2.0. Optional paid hosting, support, backup or inference must leave self-hosted use and data export independent. |
| Intelligence | Deterministic features work with all models disabled. A model has an inspectable fallback, cost control and an evaluation. |
| Extensibility | First-party compiled modules, declarative user definitions and isolated external extensions. No arbitrary in-process third-party code. |

### Exclusions

- Mandatory vendor accounts or subscription checks
- Shared household accounts, additional human users and delegated human administration
- Medical recommendations, diagnosis or treatment advice
- Sending outside owner-granted permissions, direct fund movement, trading or tax filing
- Unsandboxed scripts
- A built-in password manager

A Docker daemon, domain name, GPU, public IP, app store subscription and remote provider are never prerequisites for local use.

## Core behavior

Every view supports keyboard operation and has loading, empty, error, stale, locked and recovery states. All effects pass through the same authorization and command handlers.

### Setup

- A fresh host creates one private profile. The owner chooses language, time zone, week start, backup location and a recovery method. Defaults are editable. Enrollment never reopens after the owner is claimed.
- Interrupted setup resumes from the local launcher. The owner can start blank or with a disposable sample profile that can be deleted without touching real records.

### Capture and inbox

- Accept a line, multiline text, URL or shared text without a form. Preserve line breaks and source. A title, project, due date and tag are optional, and an unclassified fragment is valid indefinitely. A capture whose chosen project is gone or closed when it arrives is kept without it, and says so.
- Accept a JPEG, PNG or PDF up to 25 MiB per capture. A file alone is sufficient. An oversized file leaves the draft intact with a remedy. Content that does not match its type is rejected.
- Distinguish local save, sending, stored on host, attachment pending, needs review and failed. Show the last successful server contact.
- Convert a capture to a note or task in place (same ID, source and links), archive it, defer resurfacing or trash it. Create a linked second action from it.
- Bulk tag, archive or defer up to 100 visible results, with preview and undo. Items changed elsewhere since the preview are reported and not overwritten.
- Each record has a lifecycle and an optional inbox entry, independent of its type. Filing closes the entry. Defer sets a resurfacing date without touching task dates. Imported items stay in a batch view unless routed to Inbox.

### Notes, links and search

- Plain Markdown is canonical, with headings, links, lists, checkboxes, code, preview, draft recovery and revision comparison. Pasted HTML renders inert. Restoring a revision creates a new revision.
- Link by ID with a readable label, navigate backlinks and open a source in a second pane. Renaming a target keeps old links working. Deleting it leaves a readable placeholder.
- Search titles, bodies, tags and filenames. Filter by kind, date, state and project. Jump directly by ID.

### Tasks and planning

- A task has a title, description, one project, estimate, priority, due date, planned date, waiting reason, checklist and completion. Checklist items never count as tasks. The description is Markdown with the same editing, drafts, collision handling and history as a note.
- Priority is none or P1 to P4. Open work is listed by priority, then remaining estimate (smallest first), then planned date, with blanks last.
- A task turned back into a capture keeps its task details, unseen, and shows them again if it becomes a task.
- Task states are Open, Doing, Waiting, Done and Cancelled. Open, Doing and Waiting move among themselves or to a terminal state. Waiting requires a reason or a linked contact, and leaving Waiting clears the reason. A finished task changes state only by Reopen, which returns to Open and records a correction. Completing with unfinished checklist items asks for confirmation. Archive is independent of status. Restoring a trashed task never replays external effects.
- A project owns an outcome statement, optional description and target date, and an ordered view with open and waiting counts. It is Active, On hold, Completed or Cancelled, and archive is separate. Any task, note or capture can belong to one project. A closed project takes nothing new.
- On hold hides a project's open tasks from the default task list and board. Completing, cancelling, archiving or trashing a project with open tasks asks whether to detach them, move them or end them the same way.
- Today shows up to three pinned commitments (a fourth asks for a swap), remaining planned items, overdue obligations and available time. Unestimated items are counted separately.
- Create, resize and move time blocks in day and week views, with overlap and capacity shown before confirmation. Warnings can be acknowledged.
- Date-only deadlines float on a civil date. A planned date is a preference, a block occupies an interval, a reminder is a delivery request and a timed deadline is an instant with its original zone. None is silently derived or moved from another. Intervals are half-open.
- Available time for a day is the working windows, minus the union of busy intervals, minus a chosen buffer, floored at zero. Projected demand counts only the unblocked part of each estimate.
- Reminders are opt-in Android notifications plus an in-app due queue, with a generic lock-screen label by default. The queue works without notification permission. Completing a task cancels its pending reminders.

### Review and history

- The weekly review shows completed, reopened, deferred, unplanned and unresolved items plus a free-text reflection. It saves partway, carries forward only selected actions and keeps one review per period, with later edits as new revisions.
- A completion counts once if the task's last Done transition fell in the period and still held at close. Later corrections appear beside the closed snapshot. A review stores its date range, time zone, referenced IDs and calculation version.
- A readable timeline shows meaningful changes with provenance and filtering. Submission retries add no activity.

### Devices, data and trust

- Pair and label phones and tablets, see last contact and pending state, and revoke each independently. A revoked device is refused before its pending captures are accepted.
- Export the full dataset and managed originals in documented formats, stating what is omitted and why.
- Run scheduled and manual encrypted backups, verify them and restore to a new location. Corrupt data blocks promotion and names the affected item.
- After 30 days in Trash, prompt the owner to review the records. They remain restorable until the owner explicitly confirms permanent purge after recent authentication and a dependency preview. Purge removes the content from search, previews, saved filters, connected device caches and derived data. Disconnected devices clear cached content on reconnection. Existing backups follow their own retention policy.
- Lock the current client or sign out everywhere. Late responses and Back navigation never reveal locked content.

## Screens and interaction

| Surface | Default composition | Primary control | Recovery and empty behavior |
|---|---|---|---|
| First run | Install status, owner, local address, recovery and optional pairing | Save a real first item | Allow resume. Explain missing storage permission inline. |
| Today | Date, three commitments, timeline, available time and inbox count | Add or plan | Offer one blank capture and one setup action. No pretend activity. |
| Inbox | Compact source and age list, selection, adjacent preview | File or make task | Preserve scroll and next selection. Undo returns to original position when possible. |
| Library | Type filters, recent searches if enabled, results and detail pane | Find or create | Explain active filters and offer clear filters. Keep the query. |
| Detail | Title, status, content, linked records, files and history | Edit in place | Show saved revision and pending edits side by side on collision. |
| Review | Period, outcomes, remaining actions and reflection | Close review | A saved draft survives navigation. Empty weeks can still have a reflection. |
| System | Devices, access, connectivity, backup, storage, updates, diagnostics and export | Resolve highest-risk issue | Always show last successful operation separately from last attempted operation. |
| Android | Today, Inbox, Library and More with persistent capture button | Share, type, complete | Show pending captures and the last server contact. Allow local capture immediately. |

**Desktop.** Use a left navigation rail, a work area and an optional inspector. At 1,280 CSS pixels and above allow list plus detail plus inspector. At 768–1,279 collapse the inspector to a drawer. Below 768 use a single stack with predictable Back behavior. Deep links restore the item and view without putting private titles in URLs. Separate tabs hold independent drafts and detect stale versions. The shell supports installation as a PWA where available. Cache versioned public assets only.

**Phone and tablet.** A share intent starts with a local draft and a visible destination. Copy shared file bytes before the temporary Android permission expires. A tablet can display list and detail in landscape. A phone always exposes a tap alternative to swipe. A draft interrupted by device lock restores only after unlock. Destructive actions never depend solely on a gesture.

**Visual language.** Use dark-first charcoal surfaces, readable neutral type, one blue accent for action, restrained per-module accents and persistent text labels for status. Provide equivalent light and system themes. A compact desktop density is optional. Use spacing tokens of 4, 8, 12, 16, 24 and 32 logical units. Use 16 as the default body size, tabular numerals for metrics and an explicit unit next to each value. Charts provide equivalent data tables and an explanation of excluded data.

**Controls.** Ctrl+K opens the palette, Ctrl+Enter commits a focused capture or edit, Escape dismisses the top layer with dirty-state protection, and Ctrl+/ opens shortcut help when available. Offer rebinding and discoverable toolbar equivalents. Avoid single-key commands in text fields. Restore focus after dialog close. Drag scheduling has a Move to date/time dialog. Announce connection, upload and error state changes without reading private text aloud by default.

**Accessibility.** Target WCAG 2.2 AA for web and equivalent native outcomes. Verify 200% text scaling, 320 CSS pixel reflow for core flows, 4.5:1 normal text contrast, 3:1 large text and essential control graphics, visible focus, reduced motion, 48 dp Android touch targets, keyboard-only navigation, NVDA on Windows, Orca on Linux and TalkBack on Android. Date pickers also accept typed local dates with an unambiguous preview. Keep source order sensible in bidirectional content.

**Copy for failure states**

- “Saved on this phone. Your computer has not received it yet.” Offer Retry upload and View queue.
- “This note changed while you were editing. Your draft is still here.” Offer Compare, Copy draft and Reload.
- “Your last usable backup is 3 days old. The drive was unavailable.” Offer Retry and Choose location.
- “The host is unreachable. This file isn’t on this device.” Offer Retry and show any available read-only packs.
- “This action may have reached the provider. Check the result before trying again.” Offer View request and Record outcome.

## Cross-domain journeys

Disabling an optional module preserves access to authorized managed evidence and shows the availability of linked external sources.

- **Appliance repair.** Import a receipt, create the appliance, set a warranty reminder, match the card transaction, log repairs and compare repair quotes with replacement. The purchase appears once in spending. A replacement gets a new asset ID linked to its predecessor. A return cancels future maintenance on confirmation and records a separate refund.
- **Article to skill.** Save an article, pin a versioned excerpt, create recall cards, link an experiment and add the result to a competency. Source edits flag stale anchors. A portfolio export includes only explicitly selected material.
- **Routine experiment.** Record a baseline, try a change and compare sleep and self-rated energy, showing valid nights, exclusions and source changes. Missing nights are never zero. A correlation never becomes a treatment recommendation.
- **Trip.** Assemble bookings in local zones, luggage checklist and selected documents, and verify the downloaded read-only travel pack before departure. Any unavailable attachment blocks the "Ready offline" claim. Save an expense draft in transit. Review and submit it once connected and match it to one statement line.
- **Follow-up.** Link a conversation note to a contact and create a follow-up. A reminder by itself grants no sending rights. A workflow may send unattended to authorized recipients. Block an address outside its grant. Exclude private notes from the outgoing message and linked previews.
- **Return after absence.** Show dated obligations first, then missed routines, then optional work, and offer "Start from today". Nothing is silently completed or deleted, stale notifications do not flood in and there is no penalty.

- **Historical consistency.** Enter an address with only month precision, an overlapping lease and two name formats on different documents. Build an application package. Show uncertain dates as uncertain and highlight discrepancies without normalizing away legal spelling. Freeze the chosen versions. Correct the current profile and reproduce the earlier package. Export a second package with unrelated private evidence excluded.
- **Infrastructure continuity.** Connect an authorized repository, map a service to a Linux VM and link its deployment notes, domain and certificate. A renewal window opens one task. The owner moves the service to another host. A delayed old event cannot move it back. Revoke the repository connector. Manual inventory, past release IDs and the recovery runbook remain available. No stored credential appears in search.
- **Autonomous household workflow.** Import a receipt twice, confirm the purchase once, attach a warranty to the asset and enable a rule for a single reminder. The owner grants weekly household email summaries to a fixed address. Run with the phone disconnected. Verify one reminder and one matching delivery. Change the recipient beyond scope and repeat. Dispatch stops, local evidence remains readable and the trace shows the failed grant check.

## Capabilities

### Core operating system

- Open Today with the owner's chosen date, commitments and one universal action menu.
- Save fragments once, search and connect them across types.
- Save Work and Personal lenses over one corpus with explicit scope indicators.
- Collapse related events into a navigable history with optional graph expansion.
- Register capabilities through manifests and scope the personal API to named actions.

### Artificial intelligence

- Answer a question from permitted revisions with jump-to-source citations and local fallback.
- Save editable prompt templates and propose memories or actions in the active context.
- Compare a personal baseline with alternatives and explain which facts changed the ranking.
- Transcribe a user-invoked voice note, extract a proposal and coordinate scoped tools.

### Productivity and execution

- Order open work by deliberate priority, remaining estimate and planned date.
- Build acyclic dependencies and compute earliest finish with a named work calendar.
- Expose optional views over one task state and waiting context, including a personal sprint review.
- Start a pausable timer and attach actual duration and outcome to a task or key result.
- Preview a plan using explicit energy windows, workload and switch penalties.

### Time management

- Overlay commitments with optional flexible blocks and free intervals.
- Zoom from a year's goals into the same underlying daily commitments.
- Compare planned and actual minutes by area, splitting sessions at local midnight.
- Estimate available capacity using observed duration ranges and declared preferences.

### Knowledge management

- Edit Markdown, attach evidence and navigate references without duplicating page bodies.
- Capture a source URL, access date, optional permitted snapshot and precise excerpt anchor.
- Offer optional note templates, typed predicates and hierarchical views over shared records.
- Arrange a bounded link neighborhood, save layout and create recall cards from selected notes.

### Goals and life planning

- Write a dated direction statement and link chosen areas and projects.
- Support increasing, decreasing, binary and milestone targets with explicit contribution weights.
- Build image and text boards and promote an aspiration into a funded or scheduled project.
- Compare optional self-ratings with selected evidence and dated future letters.

### Habits and routines

- Define a cue, smallest action, cadence, skip policy and ordered routine steps.
- Track done, partial, skipped, missed and unknown occurrences. Show the denominator.
- Compare a cue or routine change against an explicit baseline and offer a gentle restart plan.
- Attach optional owner-defined milestones and private celebrations.

### Health and wellness

- Keep a protected chronological record of user-entered facts, original instructions and appointment questions.
- Preserve original units, source reference ranges, collection context and paired readings.
- Record manually or opt into selected Health Connect types. Show source gaps.

### Fitness and physical performance

- Compose reusable training blocks containing exercises, units, variants and planned rest.
- Log sets, laps, distance, duration, conditions and source-specific bests. Preserve interrupted workout entries as drafts.
- Compare measured or imported values with owner-defined training plans and label estimates.

### Nutrition and food

- Scale ingredient quantities, flag declared exclusions and add only reviewed shortages to a list.
- Record servings, provenance and optional user-defined targets or time windows.
- Track lots, use-by dates, waste reasons and linked receipt prices.

### Sleep management

- Import or enter sleep intervals, source stage segments, naps and environmental notes.
- Set a wind-down reminder and link an optional protected morning entry.
- Compare measured duration and variability against the owner's own goals, with provenance.

### Mental and emotional wellness

- Offer optional subjective scales with user-defined anchors, free text and skip.
- Provide optional timers, owner-written prompts and a private coping plan with immediate exit.
- Keep protected reflection and user-authored support preferences separate from general analytics.

### Personal finance

- Post balanced entries from a reviewed draft, match statement lines and preserve imported identities.
- Separate planned, pending and posted amounts. Model principal, interest and scheduled obligations.
- Calculate dated positions, lots, liabilities and statement exports with explicit price sources.
- Compare editable cash-flow assumptions and sensitivity ranges without automatic trading, filing or advice.

### Career and professional development

- Connect skills to dated evidence, practice, renewal windows and learning plans.
- Curate a versioned achievement bank and produce tailored, reviewed subsets.
- Track stages, company context, applications, conversations, decision dates and preparation tasks.
- Compare dated salary, variable pay, vesting and non-cash benefits in declared currencies.

### Education and continuous learning

- Build prerequisites, objectives, resources and planned practice with self-assessed proficiency.
- Use a versioned review scheduler with repeat, hard, good and easy responses and an editable daily limit.
- Link a source to objectives, highlights and quiz results. Summarize recall by topic and interval.

### Personal CRM and relationships

- Maintain aliases, multiple circles and manually asserted connections with reversible deduplication.
- Link interactions and owner-selected contact cadence. Describe elapsed time without rating another person.
- Support partial dates, local time zones, gift notes and opt-in advance reminders.

### Journaling and self-reflection

- Offer private templates, multiple entries on the same date, free writing and an optional planning link.
- Build a period summary from selected evidence and editable reflections.
- Arrange selected memories into a chronological narrative and control resurfacing by topic and date.

### Personal identity and philosophy

- Version self-authored principles and link individual values to decisions or chosen practices.
- Use optional reflection prompts with self-described labels and dated examples.

### Decision-making and problem-solving

- List options, veto conditions, criterion directions, normalized weights and evidence.
- Record the question, assumptions, alternatives, confidence, expected result and review date.
- Compare assumptions with observed frequencies and display prior assumptions and sensitivity.

### Home and household management

- Create a property, rooms and containers and locate owned assets, plans and documents.
- Generate linked service work from last completion or a fixed calendar and preserve repair history.
- Import selected meter readings and read-only device state. Link bills where available.

### Personal inventory and possessions

- Support individual serialized items and fungible quantity lots with photos, location and custody.
- Link a purchase line to an asset, its manual, warranty, service, lending and disposal history.
- Keep original cost, owner estimate, replacement estimate and dated valuation method separate.

### Shopping and consumption

- Compare saved alternatives against requirements, owned substitutes and a cooling-off date.
- Track fulfillment, return window, expected refund and loyalty balances with evidence.
- Import permitted price observations, normalize units and enforce notification cooldowns.

### Travel and exploration

- Sequence legs by actual instant while showing local dates and source references.
- Build a pinned trip collection with verified content, packing status, estimates and optional travel notes.
- Prepare an explicitly approved protected subset with expiration reminders and local unlock.
- Offer owner-initiated coarse place logging and a removable geographic summary.

### Transportation and vehicles

- Track units, odometer changes, fill-ups, tire sets and date-or-distance service thresholds.
- Compare saved routes, transfers, fares and parking reminders using entered or permitted data.
- Compare total cost, cost per distance and fuel efficiency using linked maintenance and payment evidence.

### Creativity and innovation

- Collect fragments, evidence and references, then advance a selected concept into a project.
- Order chapters, scenes, characters and release tasks with revision checkpoints.
- Catalog originals, derivatives, credits, usage notes and tool references. Open media in a suitable editor.

### Entertainment and leisure

- Track work, edition, episode and progress with links to legitimately accessible sources.
- Plan optional outings and challenges with tickets, date, budget and related notes.
- Filter by owner ratings, time available and selected preferences with an explanation.

### Digital life management

- Distinguish managed copies from external references, identify duplicates and show source locations.
- Track devices, installed software, licenses, domain expiries and credential-manager references.
- Use explicit, revocable device or export-based summaries. Default to aggregate durations without page content.

### Communication

- Keep an interaction timeline and derive editable drafts and actions from selected notes.
- Ingest selected authorized exports or messages. Keep source IDs and editable transcripts anchored to audio.
- Deliver scheduled messages within authorized recipient, template, attachment and frequency limits. Reconcile uncertain results against provider receipts.

### Documents and administration

- Attach immutable originals to a version chain and link obligations to tasks.
- Run optional local extraction in a limited worker. Highlight candidate dates and amounts for review.
- Store protected originals and separately record signature verification evidence from a supported verifier.

### Automation and workflows

- Build a typed trigger, conditions and steps. Test against synthetic or scoped historical facts without writing.
- Use durable leased runs, explicit local schedules and a redacted trace from cause to result.
- Expose signed, replay-resistant inbound subscriptions and explicit outbound grants with schema validation.
- Run isolated transforms that accept explicit structured inputs and return bounded output.

### Data analytics and quantified self

- Select a measure, time window, baseline and view, then save an inspectable widget.
- Define facts and dimensions, pivot compatible series and render inspectable multidimensional reports.
- Require sufficient coverage, units and holdout evidence. Flag estimates with sampling limitations.
- Offer optional owner-defined composites with explainable weights, exclusions and uncertainty.

### Gamification

- Derive private progress from unique eligible events and reconcile corrections.
- Convert chosen goals into adjustable challenges with reasonable skip and pause behavior.
- Offer a private fictional campaign and owner-defined symbolic rewards.

### Security and privacy

- Expose active sessions, host protection state and privacy defaults in one place.
- Make recoverability and portability visible separately with an independent restore kit.
- Use encrypted local data and OS authentication with device credential fallback where permitted.
- Enroll stronger factors, protect sensitive notes and show actionable local authentication anomalies.
- Reference credentials through opaque external password-manager links. Keep secrets outside searchable records and exported content.

### Database and information architecture

- Expose typed records and edges over PostgreSQL and an immutable local object store.
- Validate a schema diff, preview affected views and support export of definitions and values.
- Use specialized graph, vector, time-series or event stores behind query ports only where benchmarks require them.

### Customization and extensibility

- Compose validated forms and responsive layouts using built-in components.
- Bind built-in actions to scoped commands and export portable preferences without secrets.
- Package declarative rules and required capability declarations for review.
- Install extensions with signed manifests, explicit grants, version compatibility and isolated execution.

### User experience and interface

- Share navigation concepts, semantic tokens and accessible defaults across web and Android.
- Make frequent operations discoverable by name, shortcut, menu and deep link.
- Preserve restorable layouts across viewport changes with non-gesture alternatives.
- Arrange linked concepts on a virtualized board with linear navigation and search.
- Offer explicit voice invocation, transcript correction and owner-controlled suggestion frequency.

### System infrastructure

- Provide a desktop launcher, a web interface, minimal health and local diagnostics.
- Queue new captures and media during outages. Revalidate open records before submitting edits.
- Back up, restore, rebuild derived indexes and migrate with visible progress.
- Allow the owner to run the same single authority on rented infrastructure or reach a home host remotely.

### Preparedness and life continuity

- Create a dated, manually approved emergency subset with print and offline options.
- Maintain versioned instructions and pointers to signed originals and outside custodians.
- Run an annual checklist for replacement devices, bills, contact routes and recovery media.

### Environmental and lifestyle management

- Record utility and waste observations and optional estimates with dated regional factors.
- Plan seasonal activities and workspace changes and reflect on self-reported comfort.

### Advanced life intelligence

- Assemble a scoped explanation from explicit links, selected context and attributed memories.
- Branch a dated scenario with chosen assumptions and compare against a simple baseline.
- Distinguish hard obligations from subjective weights and produce alternatives with trade-offs.
- Detect a repeatedly failing routine or connector and propose a bounded repair with a before-and-after comparison.

### Religion, spirituality and faith

- Choose a tradition and calendar. Configure prayer times, worship, fasting periods, scripture study, community events and pilgrimage preparations. Link voluntary giving or Zakat records to financial evidence.
- Changing the calculation convention affects upcoming reminders only. Never infer belief or impose a religious ruling. Overrides preserve their source, and private practice never becomes a score.

### Immigration, citizenship and residency

- Build a dated history of addresses, employment, education, entries and exits. Compare names and dates across submissions. Track visa, permit, residency, citizenship and certificate requests through correspondence and fees.
- Export a reproducible timeline with assumptions and source documents. A calculation cannot certify eligibility or substitute for official requirements. Gaps stay visibly unresolved, and filed applications keep their original spelling.

### Legal affairs and compliance

- Track tenancy, employment, consumer and other matters with deadlines, case notes, expenses, contract revisions, correspondence and evidence indexes.
- Export only selected privileged material. No filing, legal conclusion or assumption of evidentiary admissibility. Signed evidence in a closed matter cannot be replaced, and disputed deadlines keep both sources.

### Family and dependants

- Track education planning, childcare, elder care, support obligations, family traditions and emergency arrangements. Reference existing people and tasks.
- Care subjects have independent identifiers and no implicit login. Minimize third-party information. Each dependant's records stay separate.

### Romantic relationships and intimacy

- Plan dates, marriage, shared responsibilities and family planning. Keep counselling, reproductive and intimate records in restricted views. Link chosen reminders explicitly.
- Never infer consent, relationship quality or another person's health status. Shared previews omit intimate notes and their counts. Editing a preference never sends a message.

### Personal care, grooming and appearance

- Plan hair, skin, dental and grooming routines. Coordinate outfits with weather or events, maintain sizes and link products to purchases and replacements.
- Avoid appearance rankings. Optional reminders can be paused without penalty. Size changes never rewrite purchase history. Comparison photos stay private and dated.

### Entrepreneurship and business management

- Validate a business idea, collect market and competitor evidence, price an offering, convert a lead to a project, issue a draft invoice and reconcile payment. Track business expenses and profitability separately.
- One owner operates the venture. No client portal or statutory reporting claims. Partial payments leave the remainder outstanding, and owner transfers never count as revenue.

### Software development and personal technology infrastructure

- Link project roadmaps, code snippets, architecture decisions and CI results to deployed services, DNS, certificates, network topology, databases, hardware and costs. Schedule restore drills.
- Read-only discovery from explicit inventory and permitted APIs. Keep credentials outside documentation. Service history survives moves, and duplicate provider events produce one incident.

### Pets and animal care

- Maintain species-specific profiles, appointments, vaccinations, recorded instructions, grooming, exercise, training, boarding arrangements, expenses and emergency contacts.
- Animal observations never enter human health reports. Record professional instructions without calculating treatment. Boarding exports exclude unrelated family information.

### Community, citizenship and civic engagement

- Organize volunteer work, causes, consultations, elections, neighbourhood events and public service reminders. Separate hours pledged from hours contributed.
- Affiliations and political preferences are private. No inferred ideology or automated outreach. Contribution reports count only confirmed attendance and linked receipts.

### Addiction recovery and behavioural health

- Support owner-directed smoking cessation, impulse spending and other recovery goals through private tracking, substitution plans, milestones and support appointments.
- Keep sensitive logs outside rewards, generic recommendations and unattended messages. A setback never erases progress, and a skipped check-in triggers no disclosure.

### Personal logistics and errands

- Group deliveries, returns, collections, drop-offs, appointments and lost-property follow-ups into a route with service times and travel allowances.
- Manual status remains usable without a carrier integration. Reveal pickup tokens only on demand. Stale tracking events cannot reopen a delivered parcel.

### Housing and relocation

- Compare housing options and costs. Track applications, landlord correspondence, rent changes, utilities, move inventory, inspections and deposits. Link ownership expenses to the ledger when enabled.
- Address history is effective-dated. A forecasted deposit refund stays separate from received cash. Overlapping leases stay visible, and the current address changes only after confirmation.

### Insurance, risk and claims

- Compare premiums and coverage, record renewals, associate incidents to the policy in effect and follow evidence requests, representatives, decisions and settlement status.
- The owner records insurer decisions. The product cannot guarantee coverage. Past incidents keep the policy version then in effect, and promised settlements stay pending.

### Personal services and vendor management

- Compare quotations from contractors, mechanics and professionals. Link a selected offer to service history, appointments, warranty, support cases and invoices.
- Merge provider aliases only after review. Keep sensitive visit content out of general provider notes. Revised estimates preserve earlier versions, and warranty repairs never count as a second purchase.

### Life events and transitions

- Organize moves, graduations, immigration, careers, marriage, births, bereavement and retirement. Apply optional checklists and group source events into overlapping chapters.
- Allow uncertain dates and an indefinite pause. No automatic event inference from sensitive records. Suppressed anniversaries stay out of resurfacing prompts.

### Personal memories and multimedia archives

- Organize photographs, audio, video, historical scans, oral histories and scrapbooks. Preserve metadata, curate anniversary collections and identify exact or probable duplicates.
- Strip location metadata from selected exports. Perceptual similarity never authorizes deletion. Restorations are derivatives that leave the original untouched.

### Genealogy and ancestry

- Build a sourced family tree, biographies, migration paths, cultural history and historical timelines with conflicting hypotheses.
- Protect living relatives in exports. Never infer biological relationships from contact proximity. Conflicting facts stay cited side by side, and parent cycles are rejected.

### Event management and hospitality

- Plan celebrations, gatherings and weddings. Coordinate invitation drafts, attendance, seating, catering, budget, event tasks and a retrospective.
- Dispatch requires a matching connector grant. Guest count creates no Omnethry accounts. Guest notes never appear on printable seating plans.

### Accessibility, rehabilitation and long-term care

- Track accessibility preferences, rehabilitation appointments, recorded exercises, workplace accommodations, care responsibilities and equipment servicing.
- Separate functional self-report from professional instructions. No treatment recommendations. Work exports exclude therapy notes.

### Personal publishing and online presence

- Plan blogs, newsletters, portfolios and social content across websites. Link source assets, rights, versions, audience metrics and creator income.
- Exports use an explicit field allowlist. External publication requires a scoped action grant. Private edits never change published articles, and publishing timeouts are reconciled as unknown outcomes.

### Personal research and experimentation

- Organize literature reviews, research methods, experiments, variables, data collection, calculations, findings, evidence quality and peer feedback.
- Display exclusions, missingness and uncertainty. Separate exploratory findings from predeclared outcomes. Reruns pin input snapshots and formula versions, and a deleted input marks the run incomplete.

### Personal geography and spatial management

- Build saved maps, neighbourhood and amenity lists, time-bounded location history, location reminders and indoor floor plans linked to rooms and assets.
- Geofencing requires explicit device permission. Export rounded coordinates or remove precise location. Manual saved places work without background tracking.

## Shared platform services

Keep Today, Inbox, Library and Review as the default shell. A domain contributes views, actions, templates and reports through a manifest. These ten optional navigation groups organize the catalog. A group can be hidden without altering underlying permissions. The same record can appear through several routes.

| Navigation group | Typical destinations | Shared action |
|---|---|---|
| Health and body | Health, food, sleep, fitness, grooming, rehabilitation | Record an observation |
| Identity and meaning | Faith, habits, reflection, goals, recovery | Review a practice |
| People and community | CRM, relationships, family, dependants, pets, community | Follow up |
| Wealth and enterprise | Finance, insurance, ventures, career | Reconcile evidence |
| Physical life | Homes, inventory, vendors, logistics, vehicles, maps, environment | Locate or maintain |
| Knowledge and creation | Research, notes, learning, creative work, publishing | Cite a source |
| Digital and technical life | Accounts, software projects, infrastructure, digital assets | Inspect dependencies |
| Execution and experiences | Calendar, decisions, tasks, events, leisure, travel | Make a plan |
| Administration and continuity | Documents, immigration, legal matters, preparedness | Review an obligation |
| History and memories | Chapters, genealogy, multimedia and timelines | Curate a collection |

### Universal case management

Immigration applications, claims, disputes, vendor issues, job applications and warranty requests share one case workflow. Each type defines permitted states, evidence and deadlines. A case references people, tasks, payments and source documents through stable links.

| Case workflow | Required behavior |
|---|---|
| Choose a type, title and optional counterpart. Version the template, checklist and status graph at creation. | Template changes produce a proposed diff for existing cases. |
| Link an effective-dated fact to a source revision with precision, confidence, original spelling and optional override. | Two source variants coexist. The owner selects which value to use for each destination. |
| Track requested, collected, reviewed, waived and expired evidence with reason and provenance. | A waived item retains the reason. A replacement file cannot silently satisfy a previously verified requirement. |
| Record authoritative date, source, local zone, reminder policy and any conflicting interpretation. | A moved reminder leaves the obligation date untouched. A disputed date remains visible. |
| Freeze selected fact versions, document digests, forms, correspondence and fees in a submission manifest. | A later profile correction leaves the submitted package reproducible. Linked external files require a verified copy or an explicit omission. |
| Track external reference, last contact, requested additional evidence, next review and responsible provider. | A response opens the relevant requirement and links the original request. Reprocessing the same message produces one follow-up. |
| Store the recorded result, date, unresolved items, payment references and renewal implications. | A reopened matter keeps the earlier decision and timeline. A case status never proves a payment cleared. |

Lifecycle defaults are Draft → Preparing → Ready → Submitted → Waiting → Resolved → Archived. A request for additional evidence returns to Preparing with the prior submission intact. Withdrawn and closed without submission are separate outcomes. A snapshot is immutable during normal editing. Privacy erasure invalidates affected manifests and reports the missing evidence. External filing is outside this workflow.

### Universal data ingestion

- Share sheet, browser, email, folders, files, feeds, clipboard, OCR, camera, QR, barcode, NFC and approved web sources.
- Stage originals, assign a batch and source revision, normalize, preview identity matches and commit accepted records in bounded groups.
- Reimport a folder renamed after initial intake. Show likely matches and preserve the original source IDs. Undo leaves edited descendants for review.

### Personal data governance

- Catalog, dictionary, lineage, reliability, duplicate detection, completeness and retention.
- Show each field's type, unit, origin, current override, transformation, consumers and missing-value meaning.
- A source correction flags conflicting overrides and recomputes dependent totals with visible provenance.

### Notification and attention orchestration

- Quiet hours, priority, digest, snooze, escalation and cross-device dismissal.
- Assign one obligation ID per occurrence. Choose channel, defer during quiet hours, aggregate low urgency and suppress expired work.
- A phone dismissal updates the host when connected. A late duplicate opens current state without creating a second reminder.

### Universal document processing

- Originals, OCR, page extraction, classification, signatures and redaction.
- Keep page offsets and confidence with extracted candidates. Accept selected values explicitly and retain the original.
- A low-confidence expiry date cannot create an obligation silently. Redacted export contains no hidden OCR text from the removed area.

### Personal search intelligence

- Structured filters, full text, transcripts, multimedia metadata and semantic retrieval.
- Resolve permissions before candidate selection. Fuse evidence by record and revision with an explanation of each match.
- A revoked document disappears from snippets, semantic results and related previews. Ordinary search works without inference.

### Data transformation and integration

- Typed mappings, units, time zones, currencies, identity resolution and schema drift.
- Save a versioned source mapping with sample input, expected output and locale. Test a dry run before enabling incremental intake.
- A date format change quarantines ambiguous records. Valid rows proceed without generating duplicate downstream effects.

### Personal simulation and optimization

- Scenarios, constraint sets, objectives, baselines and sensitivity.
- Branch a dated assumption set and compare plans against hard limits and weighted preferences.
- An impossible travel budget identifies the binding constraints. No real booking or calendar mutation follows the simulation.

### Universal reporting and publishing

- Report designer, templates, PDF, spreadsheet, document, presentation, scheduled report, mail merge and print.
- Bind an allowed query to a versioned layout. Freeze inputs or refresh explicitly. Preview recipient-specific output before releasing a template.
- Generate two letters from the same template. Each contains only its intended subject. Inspect metadata and hidden fields for leaks.

### Device and sensor intelligence

- Health Connect, activity sensors, local devices, contextual summaries and device permissions.
- Record time resolution, source, unit, permission version and last successful read. Support bounded buffering and gradual backfill.
- Revoke access during collection. Stop new reads and queued disclosures, surface gaps and offer disposition of previous records.

### Personal trust and permissions

- Owner, devices, integrations, plugins, models and agent grants.
- List the principal, capability, destination, data classes, expiry and recent use for each grant.
- A disabled extension loses queued access immediately on the server. Offline copies remain disclosed until the device reconnects.

## Architecture

### Deployment topology

One installation runs one application process and a private PostgreSQL service. The host serves Angular, a versioned owner API, domain handlers, a durable worker and the operational console. The host is reachable locally, through a private network or through an explicitly enabled public endpoint. Every client uses the same authoritative policies.

```mermaid
flowchart TD
    Browser["Angular web and PWA"] --> Entry["HTTPS or protected local access"]
    Mobile["Expo Android"] --> Entry
    Companion["Desktop companion"] --> Entry
    Mobile --> Local["Encrypted drafts and pending captures"]
    Entry --> Host["ASP.NET Core host"]
    subgraph App["One application process"]
      Host --> Gate["Identity and authorization"]
      Gate --> Modules["Domain handlers"]
      Worker["Durable worker"] --> Gate
    end
    Modules --> DB[("PostgreSQL")]
    Modules --> Files["Managed files and reference metadata"]
    DB -->|Committed outbox| Worker
    Worker --> Adapters["Scoped integrations and models"]
    Worker --> Backup["Encrypted recovery repository"]
    Files -->|Pinned originals| Backup
```

The worker supervises recovery jobs. The backup adapter takes a consistent database dump and includes only the managed originals referenced by that snapshot. Public clients never receive filesystem handles or database credentials. No provider receives data until granted a specific purpose.

### Technology stack

| Component | Implementation |
|---|---|
| Host | C# on .NET 10, ASP.NET Core, built-in dependency injection, background services and OpenAPI |
| Web | Angular standalone components, strict TypeScript, signals for view state, RxJS for streams and cancellation, CDK for accessible controls |
| Android | React Native and Expo development builds with Expo Router. Use small Kotlin modules for platform gaps such as sharing, background transfers and Health Connect. |
| Desktop | Angular in a browser or installed PWA, plus a removable Windows and Linux companion |
| Data | PostgreSQL with EF Core 10 and Npgsql. Use parameterized SQL for search and measured read paths. Store managed originals on private disk. |
| Runtime | One modular monolith. Register built-in modules at compile time and communicate through typed contracts. PostgreSQL stores jobs and effects. |
| Clients | Generate TypeScript API bindings from OpenAPI. Share design tokens, translations and contract fixtures. Keep native and web interactions appropriate to each platform. |

### Desktop companion

A signed per-user companion pairs with a local or remote host. The installation service runs without a GUI and never reads the interactive clipboard. The companion can be removed independently. Start with a global capture shortcut, tray status and explicit selection of a file or clipboard fragment. Show the exact destination and a preview before initial access. A background watcher requires a separate directory grant with recursion and exclusion settings.

- Support shortcut reassignment, tray status and notifications without exposing private text while locked.
- Reject file access outside the selected root, including symbolic link escapes. A remote command cannot open arbitrary paths.
- On removal revoke the pairing, handle unsent items and unregister startup. The web application and host remain operational.

### Code ownership and repository layout

Use a monorepo with one release manifest and independently testable packages. Commit lockfiles and toolchain versions. A contributor working on the web shell can use a generated development client and synthetic fixtures without building Android.

| Path | Owns | Must not own |
|---|---|---|
| `src/Host` | Composition, startup, authentication, API routing, health and upgrade checks | Domain rules, report formulas |
| `src/Kernel` | Opaque IDs, clock, command result, policy interfaces, unit of work and event envelopes | Contact, habit, finance or UI concepts |
| `src/Modules/<Name>` | Domain types, constraints, handlers, projections, contracts, migrations and focused tests | Writes to another module's tables |
| `src/Infrastructure` | PostgreSQL connections, file service, job leases, backup adapter, secrets and OS integration | Business defaults or alternate write APIs |
| `clients/web` | Angular shell, routes, editors, accessibility and generated API integration | Authoritative scheduling, authorization or ledger math |
| `clients/android` | React Native views, draft recovery, capture submission and Kotlin adapters | Direct access to host storage or a second canonical data model |
| `clients/desktop` | Tray, shortcuts, selected file access and OS notifications | Business rules, arbitrary remote shell commands or permanent server administration credentials |
| `packages/contracts` | OpenAPI snapshot, generated TS types, versioned event schemas and compatibility fixtures | Hand-edited generated code or secrets |
| `packages/design` | Tokens, localized strings, icon source, interaction and accessibility specs | Mandatory shared DOM components across native and web |
| `tests` | End-to-end scenarios, migration snapshots, property tests, synthetic workloads and fault injection | Real owner data, inbox dumps or live credentials |
| `ops` and `docs` | Packages, Compose example, restore utility, operator guides, threat model and decision records | Undocumented setup steps or a second source of feature priorities |

**Boundary rules**

- A module publishes commands, queries, event schemas, view contributions and explicit permission checks through a manifest. A composition test rejects cyclic mandatory dependencies, duplicate record kinds, missing migrations and duplicate command names.
- In-process requests use typed contracts. Avoid internal HTTP. A synchronous invariant goes in one short transaction. An out-of-process effect always follows durable commit. A handler performing network or model inference while holding the writer lock fails review.
- Only the owning module mutates its rows. A composite command may invoke several owners under one unit of work. Source modules publish small facts for other modules to project. A deleted extension leaves its records exportable through the generic reader.
- Shared primitives require at least two demonstrated consumers, a stable definition and a migration owner. A generic relationship may describe an association. It cannot replace a foreign key required for a balanced ledger or enforceable task dependency.
- Disablement hides navigation, cancels future triggers, revokes extension grants and freezes optional projections. List retained records and dependencies. Reactivation offers a rebuild preview. Uninstall and erase are separate deliberate actions.
- Domain rules run on the host even when replicated as client conveniences. Shared JSON examples define parity for time calculations, validation, recurrence and commands. A client guess can be corrected without losing the input.

### Module context map

| Owner | Canonical facts | Reads and emits |
|---|---|---|
| Identity and devices | Owner claim, credentials, capabilities, session and device lifecycle | Emits revocation and access changes without credential material |
| Delegation | Grant scope, revisions, expiry, revocation and quota reservations | Checks actor identity and resource policy. Emits grant changes and invalidates pending authorizations. |
| Cases | Case state, template versions, evidence requirements, obligations and submission manifests | Links source revisions, people, correspondence and ledger entries. Emits deadline and outcome changes for Planning. |
| Records and knowledge | Entity spine, capture, note body, source, typed edges, tags and file references | Emits classification, new revision and redaction |
| Planning | Task state, project membership, goal links, focus sessions, blocks, routines and reviews | Reads records, emits outcomes and schedule changes |
| People and communications | Contact identities, consent preferences, interaction evidence, drafts, dispatch receipts | References records and planning, emits interaction facts |
| Assets and places | Physical items, service events, locations, trips, inventory quantities and ownership | References receipts, requests reminders and financial matches |
| Finance | Accounts, multi-leg journal, statement lines, reconciliations, valuations and budgets | Emits references to posted entries. Other modules cannot infer a payment from a receipt. |
| Observations | Quantities, health observations, provenance, source grant references and corrections | Supplies permitted time series. Goals consume selected aggregates. |
| Automation and connectors | Rule versions, run state, approvals, connector identities and provider cursors | Consumes filtered events and issues policy-checked commands |
| Intelligence and reporting | Derived facts, model metadata, scoring definitions, assistant sessions and evidence citations | Reads scoped snapshots. Requests approved commands. Owns no primary life facts. |
| Operations | Jobs, job leases, configuration versions, backup manifests and maintenance | Publishes status without sensitive payloads |

## Information model

### A typed record with a universal identity

Every independently addressable life object has an opaque UUID generated by the creating client. Prefer UUIDv7 from a maintained implementation and accept standards-compatible UUIDv4 for offline clients. ID order conveys no authority. Server-issued revisions govern updates. A sequence value alone never establishes transaction commit order. Internal rows such as journal legs, search tokens and queue attempts use local keys unless they need independent references.

| Logical structure | Required fields or keys | Invariants |
|---|---|---|
| Entity | id, kind, title or generated display label, lifecycle, sensitivity, revision, createdAt, updatedAt, sourceId | Unique id, immutable identity, revision increases on accepted change. Status is domain-owned. |
| Capture | entityId, originalText, originalSource, receivedAt, inboxState, deferUntil | One source envelope survives filing. Purge covers originals. |
| Note and Revision | entityId, body, bodyFormat, revision, authoredAt, deviceId, baseRevision | One current body. Restore writes forward. Source text and rendered preview are distinguishable. |
| Relation | id, fromId, predicate, toId, scope, validFrom, validTo, evidenceId | Directed, typed, both endpoints authorized. One canonical edge yields an inverse view. |
| Tag and Membership | tagId, normalizedName, displayName, entityId | Unique normalized name within namespace. Original display spelling preserved. |
| Collection and View | id, queryTree, sort, grouping, columns, layoutVersion, pinnedIds | Query grammar is validated. Broken fields flag the view. No raw SQL. |
| Attachment and Blob | id, ownerEntityId, blobId, originalName, contentType, bytes, digest, state, sourceId | Many references per immutable blob within one protection scope. Reachability controls collection. |
| Task and Project | entityId, state, projectId, due, plannedDate, estimateMinutes, completedAt | Nonnegative effort, resolved dates, explicit terminal transitions, one primary project per task |
| TimeBlock and Occurrence | id, subjectId, start, end, zone, seriesId, originalLocalStart, fold | End exceeds start. Unique series occurrence identity survives a one-off reschedule. |
| Source and ImportBatch | sourceId, provider, externalId, version, importedAt, batchId, contentDigest | Same source revision reimported is idempotent. Equal text alone does not prove identity. |
| Goal and Contribution | entityId, metricId, baseline, target, direction, period, weight, contributingEntityId | Many-to-many links. Validate unique contributors and explicit aggregate rules. |
| Observation | id, metricId, value, unit, measuredAt or interval, recordedAt, device, quality, correctionOf | Original quantity and unit survive conversion. Distinguish zero, absent, invalid and withheld. |
| JournalEntry and Posting | entryId, bookedOn, status, accountId, amountMinor, currency, exchangeReference | One posted entry has at least two legs and balances per currency through explicit clearing legs. |
| Event | eventId, kind, schemaVersion, subjectId, revision, occurredAt, recordedAt, correlationId, causeId, origin | Append during normal operation. Minimal payload, explicit purge policy and versioned readers. |
| Case | entityId, templateVersionId, state, counterpartId if known, openedAt, closedAt if resolved | Validate transitions against the pinned template. Preserve decisions on reopening. |
| Case requirement | id, caseId, status, evidenceRevisionIds, dueDate, zone, sourceId, waiverReason | Dates may be absent. A waiver requires a reason. Recheck evidence when a revision changes. |
| Case submission | id, caseId, submittedAt, manifest, externalReference if known | Freeze selected fact revisions, file digests, fees and omissions. Corrections create linked submissions. |
| Grant | id, ownerId, delegateId, epoch, revision, constraints, validFrom, expiresAt, revokedAt | Owner-issued only. Bind each run to the authorized revision. Expired, revoked and prior-epoch grants cannot authorize work. |
| Grant reservation | grantId, revision, effectKey, budgetWindow, reservedAmount, outcome | Reserve once per effect against the current budget. Keep uncertain consumption reserved until reconciled. |
| Installation | installationId, epoch | Preserve installation identity across recovery. Change epoch on every restore. |
| Command receipt | epoch, ownerId, deviceId, commandId, requestDigest, resultRef, recordedAt | One outcome per epoch, owner, device and command ID. Reject a changed digest. |
| Job and Delivery | id, kind, dueAt, leaseUntil, attempts, effectKey, outcome, nextTryAt | Bounded attempts, renewable lease, unique effect key for each intended effect |
| Rule and Run | ruleId, version, trigger, conditions, actions, policy, runId, causeChain, state | Immutable published version. A running instance retains the original plan. |
| FieldDefinition and Value | definitionId, kind, codecVersion, constraints, recordId, typedValue | Custom fields extend a type. No overwrite of a built-in invariant or change in meaning without migration. |

The server database contains one installation ID and one owner. Scope records directly or through an owning aggregate. Exports identify their origin and schema version. Importing into another installation explicitly remaps collisions. Snapshot restore is a distinct whole-profile operation.

### Record lifecycle and precedence

- **Active, archived, trashed, purged.** Archive hides from default lists. Trash suppresses scheduled work. Purge removes readable content and invalidates derivatives. Keep only opaque identifiers required to reject stale operations within the documented retry window.
- **Sensitivity propagates.** Derivatives inherit the most restrictive contributing policy. A private target does not expose its title, count, snippet, embedding, presence or relationship through a more visible record. Export with reduced sensitivity is a new explicit redacted artifact.
- **Source authority.** Keep user corrections as overlays over imported facts. A later provider update raises a comparison if it modifies an overridden field. Preserve the owner decision and both source timestamps. A derived field offers a link to its inputs.
- **Provenance.** Every import, suggestion and calculation carries a source identity, transformation version and generation time. Let the owner follow a report to the underlying fact and its original source. A revoked source may leave a reason-coded gap with no original content.
- **Deletion boundaries.** Normal history is append-only. Purge redacts bodies, snapshots, joins, queues, local caches, indexes and derivatives, keeping only necessary opaque tombstones and non-content operational facts. Disclose possible residual bytes on media, detached devices, exports, backups and third-party endpoints. No claim of forensic erasure.

### Relationships, queries and calculations

Allow `references`, `part-of`, `supports`, `depends-on`, `documents`, `paid-by`, `located-in`, `derived-from`, `supersedes` and owner-defined predicates. Each declares permitted endpoint kinds, inverse label, self-link policy, cardinality and cycle rule. A note reference can be cyclic. A task dependency or location containment cannot. Validate against current edges inside the write transaction. Show the path that closed a prohibited cycle. A graph query defaults to one hop and caps interactive expansion at three hops and 250 nodes.

Example — show every appliance with a warranty ending in 60 days, purchased above a selected threshold and lacking an open follow-up. The view uses typed comparisons, an existential check over permitted links and a stable sort by expiry then ID. Missing warranty dates appear in a separate “Needs date” view. The owner can inspect the equivalent filters without learning a query language.

**Custom types.** Support text, rich text, boolean, exact decimal with declared scale, money, duration, civil date, instant, single choice, multiple choice, URL, entity reference and attachment reference. Use tagged storage with indexed typed columns for filterable values. JSON is appropriate for versioned layouts, provider metadata and bounded configuration. Do not put the entire life record into one JSON field.

**Formula rules.** Parse an allowlisted expression tree. Validate input types, units, null behavior, scope and dependency cycles before saving. Limit expression length, graph depth, fan-out, execution time and returned rows. No reflection, shell, filesystem, arbitrary network, dynamic evaluation or raw database expressions. Describe errors by field. Preview changed values and dependent widgets before migration. Renaming a field keeps its ID. Retiring it keeps an exportable value.

**Numeric rules.** Store posted money as checked signed integer minor units with currency and scale metadata. Transmit large integers as strings to preserve precision in JavaScript. Use decimal or scaled integers with declared units for quantities. Carry ratios at higher precision, round at defined boundaries and record any residual allocation explicitly. Never sum unlike currencies without an exchange rate and date. Perform a migration test for provider-specific PostgreSQL conversions.

**Time rules.** Store UTC instants with original IANA zone ID and original offset where relevant. Date-only and floating routines remain local. Persist chosen resolution for ambiguous times. Skip nonexistent recurring wall times under the supported iCalendar subset and show the skipped occurrence. For a manually entered gap offer the next valid time and request confirmation. Test Toronto's spring gap and fall overlap, a half-hour offset, leap day, month end and a zone change mid-trip.

### Search and retrieval

Build normalized titles, text, tags, filenames and permission-aware snippets. Keep original display text. Normalize Unicode and case consistently across indexing and queries. Support quoted phrases, prefix search, explicit filters and a plain-language filter editor. Escape user input before constructing an FTS expression. Unsupported syntax becomes a visible validation error with a literal-search option.

Ranking tiers in order are exact ID, exact title, title prefix, weighted text match, then recency and stable ID as tie breakers. A filter always constrains candidates. Semantic reranking can reorder an authorized result set when enabled. Never send the corpus to an external provider to answer a local search. Newly committed items must be directly retrievable even when indexing is behind. Show index age, provide direct-ID lookup and allow online rebuild with swap after validation.

A capture with no title uses its first nonblank line or a localizable attachment label. Scope search by workspace only when visibly selected. Show active filters as removable controls. Trashed, restricted and archived results require explicit appropriate scope. A saved query referencing a removed field fails closed with an explanation.

### Scale and warehouse path

Start with composite indexes for entity kind and lifecycle, task state and planned date, relationship endpoints, observation series and time, source external identity, job status and due time, and command receipt identity. Inspect real query plans for the reference corpus. Avoid indexing arbitrary custom values until a declared access pattern justifies it.

Project daily facts into versioned, rebuildable tables with time, project, area, source and permitted subject dimensions. Each fact declares grain, unit, aggregation rule, lineage, quality and a high-water mark. Use a local read-only snapshot for expensive exploration. Evaluate columnar files and embedded analytical engines only if ordinary aggregates miss budgets. Derived exports obey the same access, deletion and retention controls.

## API and online continuity

### Contract surface

Publish the OpenAPI contract under `/api/v1`. Clients and personal integrations use the same scoped queries and commands. Personal tokens expire and can be revoked independently. Reject unsupported commands with a capability error. Tolerate additive response fields. Document sunset dates and support the current and preceding client contracts across upgrades.

**Host epoch.** The epoch is a random UUID identifying one continuous history of an installation. Generate it at initialization and persist it across restarts and ordinary upgrades. Before serving a restored or rolled-back database, retain `installationId` and generate a fresh epoch, even for repeated restores of the same backup. A new blank installation gets a new identity. The host cannot detect a rollback made outside Omnethry, such as reverting a VM snapshot. After one, the owner runs **Mark as restored** from the local console before reconnecting clients. It generates a new epoch and applies the same session, grant and outbox handling as a restore.

After authentication, fetch `GET /capabilities` and compare both values with the enrolled pair. Send the expected `epoch` in every command and return it in the receipt. Use `If-Omnethry-Epoch` on receipt lookups, upload operations and other authenticated mutations outside the command envelope. Reject missing preconditions with HTTP 428 and stale epochs with HTTP 409 (`epoch_mismatch`) before receipt lookup, accepting bytes or applying effects. Bind upload handles to this epoch. Never silently substitute the current epoch on retry.

| Method and relative path | Responsibility | Important behavior |
|---|---|---|
| `GET /capabilities` | Authenticated server and schema compatibility | Includes minimum supported client, features, limits, `installationId` and `epoch`. No private data in anonymous health. |
| `POST /pairings` | Owner creates short-lived enrollment invitation | Requires recent authentication and explicit local network choice |
| `POST /pairings/redeem` | Register a device key after trust confirmation | Single use, short expiry, rate limits, no reusable credential in QR |
| `POST /commands` | Apply one mutation or an explicitly supported atomic composite | Epoch, client command ID, device identity, request digest, expected revisions and durable receipt |
| `GET /records/{id}` | Current detail and links | ETag and projection revision. Unauthorized and missing return equivalent errors. |
| `POST /search` | Query a typed filter tree | Avoid private query strings in URLs. Bounded page and stable opaque cursor. |
| `POST /uploads` | Reserve upload with declared size and digest | Enforce quota and allowed media before accepting content |
| `PUT /uploads/{id}/parts/{part}` | Retry a bounded part | Same digest is idempotent. Different bytes for the same accepted part fail. |
| `POST /uploads/{id}/complete` | Verify, quarantine or publish an immutable blob | Reference becomes ready only after integrity and policy checks |
| `GET /commands/{id}` | Resolve an interrupted submission under the original identity | Return a scoped receipt or an explicit unavailable state. Never infer failure from a timeout. |
| `GET /today` | Fetch an authorized agenda | Conditional reads by ETag. Return the planning zone and generation time. |
| `POST /grants` | Owner authorizes a bounded operation class | Recent owner verification, versioned constraints and a revocation control |
| `GET /grants` | Owner inspects active and inactive delegations | Show delegate, scope, revision, remaining limits, expiry and revocation status |
| `POST /grants/{id}/revoke` | Owner ends a delegation immediately | Require recent owner verification. Atomically mark revoked, advance revision and record one audit event. Repeats return the same revocation. |
| `POST /operations/exports` | Schedule export, backup or verification by explicit operation kind | Recent authentication, status URL, bounded artifact lifetime and download authorization |
| `GET /jobs/{id}` | Observe progress, cancellation eligibility and result | Redacted errors with a stable correlation reference |

Example connected command, using synthetic identifiers and values only. Device identity is bound to the authenticated credential. A body field cannot impersonate a different client.

```json
{
  "commandId": "f454d64c-fef5-4bba-9789-73ade30718bd",
  "epoch": "9d331db4-2627-41c1-b1a6-f342e20045f9",
  "type": "task.complete",
  "version": 1,
  "subjectId": "31194bca-f935-4f55-8498-18e80a7a92bb",
  "expectedRevision": 7,
  "occurredAt": "2026-12-17T18:20:00Z",
  "payload": {
    "completedAt": "2026-12-17T18:19:54Z"
  }
}
```

```json
{
  "commandId": "f454d64c-fef5-4bba-9789-73ade30718bd",
  "epoch": "9d331db4-2627-41c1-b1a6-f342e20045f9",
  "status": "applied",
  "revision": 8,
  "eventIds": ["32bc6554-816d-464c-8ef4-2e4d06da7aca"],
  "recordedAt": "2026-12-17T19:07:12Z"
}
```

A replay with identical input returns the original logical receipt even if the record has advanced. Authorization is reevaluated before showing any current data. An altered replay returns `409 command_id_reused`. A stale overlapping edit returns `409 revision_conflict` with an authorized comparison token. Other outcomes include `401` needs login, `403` insufficient scope, `410` expired cursor, `413` too large, `422` invalid field, `429` retry later and `503` unavailable. Errors use problem details, stable machine codes, safe localized messages and correlation IDs. Never send a full record in an error log.

### Commit and delivery semantics

1. Authenticate, bind device and epoch, authorize scope, validate shape, calculate canonical request digest and check for an existing receipt.
2. Enter a short write transaction. Recheck the epoch, unique receipt, policy, expected revision and domain invariants. Reject stale revisions before applying changes.
3. Apply typed state, revision, minimal event, append-only audit references, required index updates, outbox effects and receipt in one commit. An idempotent no-op returns a receipt without a fabricated event.
4. Acknowledge after durable commit. A crash before acknowledgment leaves a replayable receipt. A rolled-back mutation leaves no success response or visible event.
5. A leased worker processes committed outbox rows. Consumers record handled event IDs with their effects. Retries use the same effect identity. Progress is observable.
6. A provider timeout after a possible external effect is **Unknown**. Query its receipt when supported. Otherwise pause for owner reconciliation. No global exactly-once delivery claim.

### Device enrollment

Generate a one-use invitation from an authenticated owner session. A one-use QR or manual invitation binds the address, server identity, installation ID and current epoch. Store the confirmed pair separately from any pending captures so enrollment cannot relabel older work. Verify a private endpoint through the trusted enrollment screen or a public endpoint through trusted HTTPS. Require matching device confirmation before issuing credentials. A changed private server identity requires a trusted rebind. Pairing with a configured public endpoint requires no additional LAN listener.

### Connectivity and interrupted work

A client can be connected, degraded, unreachable or awaiting authentication. Test the configured host directly. An active cellular connection says little about a sleeping home PC. Display the last successful server contact and the age of cached content. On resume revalidate the session and open record before enabling edits.

| Operation | Host reachable | Host unavailable | On recovery |
|---|---|---|---|
| Quick capture | Create immediately with a client ID | Android saves encrypted text and original files locally | Retry the same creation under its original owner, installation and epoch |
| Existing record | Conditional write against its revision | Keep a draft, never report the change as committed | Refresh, compare stale fields and let the owner resubmit |
| Today and search | Authoritative queries | Optional last response marked stale, no global offline search | Replace on refresh and remove revoked items |
| Task completion, habit check-in, financial posting, rule publication, device management | Host validates current state | Disable submission and preserve unfinished input where safe | Refresh and require a new live action. Never enqueue these changes. |
| Travel and emergency packs | Explicit download with expiry | Read only verified, locally unlocked selections | Refresh manifest and honor withdrawals |
| Sensor collection | Consented connector upload | Buffer bounded observations with source IDs | Deduplicate, mark gaps and stop on withdrawn grant |
| External actions | Host worker may run within its grants even if the phone is asleep | Client cannot promise delivery | Check actual run receipts before any further action |

**Create-only queue.** Generate a stable record ID and command ID at capture. Copy shared bytes into private encrypted staging before the Android share permission expires. Save the payload, owner, installation ID, epoch and dependency list in one local commit. Show “Saved on this device” only after durability. A failed local write retains the editor. A server receipt covers text. Each original has an independent upload result. Purge local staging only after acknowledgment or explicit discard.

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Pending : Save new capture
    Pending --> Sending : Reachable and authenticated
    Sending --> Pending : Transient error
    Sending --> CheckReceipt : Response lost
    CheckReceipt --> Sending : Safe to retry
    CheckReceipt --> Stored : Already accepted
    Sending --> Stored : Durable receipt
    Pending --> Review : Identity or epoch changed
    CheckReceipt --> Review : Epoch changed
    Sending --> Review : Scope or payload rejected
    Review --> Draft : Owner recovers content
    Stored --> [*]
```

**Retry contract.** On resume or reconnection, verify the enrolled identity and epoch before draining ready captures. Retry transient failures with bounded exponential backoff and jitter, honoring server delay instructions. Pause on repeated failure and offer retry, inspect, rescue or discard. Never redirect a pending item to a newly configured host or different owner. Repeated requests share a digest and a unique server receipt. A queue item beyond the accepted retry window needs review. Permanent creation IDs protect against duplicates while the record exists.

**Concurrency contract.** Two tabs load revision 7. One saves revision 8. The other submits against 7 and receives a stale revision response with an authorized comparison link. Keep its draft until the owner reloads, copies, or explicitly reapplies changes to 8. No automatic selection by clock. A terminal task transition already satisfied produces no second outcome. A deleted subject cannot be silently recreated.

**Device storage.** Use a protected app directory and OS-backed keys. Use SQLCipher for durable Android drafts and upload metadata. The client carries no replica of the server schema. Web drafts remain in memory by default, with a warning before closing unsent work. Explicitly enrolled devices may opt into short-lived protected drafts. Clear disposable caches at logout. Offer recovery of unsent input before account removal. A remote wipe cannot be guaranteed while disconnected.

**Connection failures and recovery.** Distinguish an unreachable host, expired session, failed certificate validation and unavailable database. Retry only recoverable transport failures. A changed installation requires fresh pairing. An epoch mismatch pauses all retries and invalidates cached results and upload handles. Preserve unsent material under device protection. Require fresh authentication and enrollment after restore.

Match each pending capture by stable record ID and compare its content and attachment digests. Mark exact matches received. For missing records or files, offer an explicit new submission with a fresh command ID under the current epoch. Show differing copies side by side for owner review. Keep uncertain external actions paused for reconciliation. Never replay them from drafts.

## Security and privacy

### Threat model and scope

Protect against opportunistic network access, stolen tokens, accidental sharing, lost locked devices, malicious imported content, overpowered integrations, unsafe recovery, compromised dependencies and unauthorized inference through search. A hostile administrator on a running host, malware acting as the unlocked owner and copies already exported remain material risks. Document these limits in onboarding. Do not market the ordinary host as zero-knowledge.

| Class | Examples | Default access | Index, cache and export |
|---|---|---|---|
| Ordinary | Tasks, reading lists, recipes | Unlocked authenticated owner | Local index and explicitly selected cache. Included in owner export. |
| Private | Contact history, finances, journal, precise location | Explicitly enabled module and owner context | Local permitted index. Per-device selection. No cloud AI or lock-screen content by default. |
| Restricted | Identity records, therapy notes, medical details, legacy instructions | Fresh owner verification and an unlocked protected area | No global snippets, embeddings, routine notifications, external automation or automatic mobile caching. Explicit inclusion for protected export. |
| Secret | Recovery secrets, connector tokens, device keys | Only the credential subsystem and selected adapter | Never included in content APIs, analytics, plain exports, assistant context or diagnostic bundles |

### Security contracts

| Control | Verification |
|---|---|
| Use ASP.NET Core Identity with a maintained password hasher, secure default parameters and rehash support. Permit password managers and long passphrases. Rate-limit failures with bounded delay. | Login, recovery and pairing resist repeated guessing without permanent remote lockout |
| Generate a single-use short-lived setup proof through the local launcher or owner-only file. Loopback alone is insufficient. Validate Host and Origin. | Another local session without proof cannot claim the owner. Proof never enters URL logs. |
| Same-origin UI and API, HTTP-only host-scoped cookies, secure cookies over HTTPS, strict origin and antiforgery checks on mutations, restrictive CSP and no broad CORS | Cross-site submission and DNS rebinding fixture fail. Logout invalidates the session server-side. |
| Pair via a one-use 5-minute invitation, device-bound credential and rotating refresh grants. Short-lived access tokens and live revocation checks. | Reused invitation, stale refresh credential, incorrect server identity and revoked device fail |
| Before supported public access require trusted TLS and passkey or password plus TOTP, single-use recovery codes, step-up for enrollment, export and destructive operations | Test wrong origin, factor loss, revocation, recovery and configuration drift |
| Lock web after 15 minutes idle by default, conceal mobile app snapshots and require device verification for protected local access | Backgrounding, lock, logout and pending async responses reveal no protected content |
| Require protected volumes for production data, managed originals and temporary dumps. Verify BitLocker, LUKS or equivalent protection where detectable. Record owner attestation when unknown. | Test separate service identities and disclose host administrator access and unverified protection. |
| Encrypt draft metadata and staged bytes using keys protected by Android Keystore. Exclude secrets, caches and pending files from automatic cloud device backup. | Wrong-key reads fail closed. Surface key invalidation and recovery limits before reset. |
| Keep host secrets in the OS credential store or a permission-restricted service secret supplied separately. Provide lifecycle, rotation and recovery instructions. | No credential in preferences, command-line arguments, plaintext debug dumps or source control |
| Stream to private staging outside web root, check size, type, signature and decoded limits, randomize internal names and render untrusted content safely | Reject traversal, symlinks escaping a root, archive bombs, active HTML and malformed parse fixtures |
| Block outbound requests by default. Validate destinations at resolution and every redirect. Deny metadata, loopback, private and link-local destinations except explicit operator-configured local adapters. | Redirect, alternate address forms and DNS changes cannot reach an unapproved target |
| Structured local logs have event codes, coarse timing and correlation IDs. Content logging stays off. Inspect every support export. | Canary names, URLs, tokens and record text never appear in logs or crash reports |
| Every external scope names subject, actions, data classes, destination, expiration and revocation behavior | A disabled connector or model loses access even for queued work |
| Record sign-ins, recovery, session changes, exports, destructive commands, approvals and provider effects with safe identifiers | Reconstruct the action chain without exposing content. Host audit is not tamper-proof against administrators. |

Authentication recovery and backup decryption are separate. Provide one-time recovery codes during setup and store only verifier material for account recovery. The owner records the independent backup secret outside the host and confirms it by reopening a test snapshot. Losing both the only usable key and the running installation can make encrypted backups unrecoverable. A password change cannot decrypt a missing key. Do not offer a support bypass.

### Identity and owner scope

Use a stable internal owner UUID independent of email. Bind external identities by issuer and subject only after recent local verification. Offer standards-based OpenID Connect including Google as an optional adapter. Never merge accounts solely because email strings match. Require a surviving recovery route before unlinking the last usable factor. Test provider outage, account rename, passkey loss and recovery code reuse.

Every durable aggregate belongs to an owner scope, either explicitly or by a mandatory parent. Every write identifies its actor separately. A scheduled rule acts for the owner under its own grant. Contacts and family members are subjects. They can never sign in by virtue of a stored relationship. Enforce ownership in handlers, queries, indexes, jobs, exports and file downloads.

Restricted areas require recent authentication, careful preview suppression, separate export selection and restricted device access. These controls continue to trust the running server. A credential-manager link stores only an opaque reference. Product secrets stay outside content tables and AI context.

### Retention defaults

| Data | Default | Owner control and consequence |
|---|---|---|
| Personal records | Until deliberately removed | Archive indefinitely or review Trash after 30 days. Only the owner can confirm purge |
| Text revisions | 90 days plus explicitly pinned revisions | Version cleanup shows the oldest recoverable version. Purge overrides pins. |
| Command receipts | 90-day retry horizon for ordinary captures | Older uncertain submissions require owner review. Provider effect identities have a separate retention policy. |
| Local diagnostics | 14 days or 50 MiB, whichever comes first | Clear and disable optional detail. No automatic upload. |
| Security audit | 180 days with minimal non-content facts | Export or shorten within documented recovery constraints |
| Failed import staging | 7 days | Delete now, retain original separately only by choice |
| Generated download artifacts | 24 hours maximum, remove earlier on explicit action | Reauthenticate before download. Never expose a static public file. |
| AI prompts and model responses | Session only unless explicitly saved | Saved chats follow record policies. Provider-side retention is disclosed separately. |
| Observations and location | No automatic collection. Offer granular retention per source. | Separate pause, revoke, purge raw data and invalidate derived features |
| Backups | 7 daily, 4 weekly and 6 monthly restore points as storage permits | Preview pruning and last known good snapshot. Old copies may contain deleted records. |

## Self-hosting and continuity

### Supported installation profiles

| Profile | Owner steps | Operating model |
|---|---|---|
| Windows desktop, preferred first run | Download and verify the signed installer, accept the suggested data folder, open the owner wizard | Per-user launcher starts on sign-in by choice. Browser opens locally. Explain sleep and logout effects. |
| Windows always-on | Choose the service option, grant its dedicated identity access to data and backup folders, finish local wizard | Service can run without a signed-in desktop. Verify permissions under service identity. |
| Linux desktop or server | Install the signed self-contained x64 package, start the service, open local setup through the launcher or an SSH local forward | Dedicated unprivileged systemd service. Print the local address and explain where the operator can read the one-use proof. |
| Compose on Linux | Start the signed bundle with `docker compose up -d` and claim locally | Private PostgreSQL and app containers, pinned images, persistent volumes, health-based startup and optional edge proxy |
| Android | Install the signed APK, pair and verify a first capture | Reusable host API, encrypted drafts and pending uploads |

Supported targets are Windows 11 x64, Ubuntu 24.04 LTS x64 and Android 12 or later on ARM64 plus an emulator. Test recent Chrome and Edge on Windows, recent Chrome and Firefox on Linux and the release Android app on both phone and tablet. A PWA install button is optional where unsupported. Additional distributions, Windows Server and ARM host builds require explicit qualification. Revisit minimum versions when the chosen SDK or OS exits support.

**First-run journey**

1. **Check the computer.** Detect port conflicts, unsupported filesystem, folder access, existing profile, available space and previous installation. Offer a free local port. Never silently initialize over an existing profile.
2. **Claim it.** Prove local control, choose owner credentials and confirm the time zone, language, currency and week start. No external email validation.
3. **Protect it.** Choose a backup destination, save the recovery kit and verify a tiny encrypted snapshot. A skipped backup leaves a persistent, dismissible-for-today warning and a clear “Not protected” status.
4. **Use it.** Capture a real item and retrieve it. Offer Android pairing, startup at login and optional sample data after first value. Advanced network controls remain collapsed.

Installation takes no more than one command after extracting the Compose bundle and no shell commands on Windows. A missing runtime, container engine or privilege must produce an actionable diagnosis and offer the standalone package. Do not require editing JSON, provisioning a database, generating certificates manually or creating a third-party account.

### Cost and resource envelope

| Configuration | Monthly software and service target | What the owner supplies |
|---|---|---|
| Local host and Android over home network | CAD 0 mandatory recurring fees | Existing supported device, storage, electricity and network |
| Always-on home host with remote access | CAD 0 mandatory Omnethry fees. Aim for at most CAD 10 incremental service cost if a paid relay is chosen. | Optional DNS, certificate routing, relay and offsite backup. Quote actual third-party pricing before enablement. |
| Small rented Linux host | Design for an app budget of 2 vCPU and 2 GiB RAM without local AI | Rental, storage, traffic, recovery media and trust in the provider. No advertised rental price assumed. |
| Local or hosted intelligence | Off by default. A hosted provider starts with a zero spending cap. | Owner-selected model, compute and storage, or credentials and an explicit ceiling |

Show storage estimates from actual intake. A 5 MiB document per day adds roughly 1.8 GiB of originals per year before thumbnails, history and backup. Show electricity as measured incremental watts × hours × local price per kWh ÷ 1,000. Report backup size and storage remaining separately. A free software stack does not guarantee zero total ownership cost.

### Connectivity without a required VPN

**Local default.** Bind on loopback only. Verify host headers, restrict forwarded-header trust and require authentication after claim. For Compose, map the host port explicitly to loopback. A container may listen on its isolated internal interface. Never publish the database, backup repository, metrics or debug console.

**Home LAN.** Owner selects a private interface, confirms firewall changes and starts Android pairing over HTTPS. Show a connectivity test for name resolution, reachability, certificate, clock and server version. Rebinding after a DHCP change requires a trusted identity match. Provide a reconnect wizard. Turning LAN off stops remote listeners without preventing local use.

**Away from home.** Use a browser-compatible reverse proxy profile using Caddy, a chosen hostname and publicly trusted TLS, with MFA and short sessions. Restrict host exposure to the trusted proxy. No VPN client needed on the browser device. Test external reachability and HTTPS before enabling. No automatic router configuration. When inbound access is unavailable, offer an optional outbound managed tunnel adapter with an explicit provider trust explanation, or keep access local. Away from the host, Android can stage new captures and files for upload when connectivity returns. A domain alone does not establish reachability.

**Health view.** Show local status, bind addresses, certificate expiry, process uptime, last successful and failed connection, client compatibility, pending captures and uploads on this device, storage estimate, last usable backup, last restore drill, pending migrations and stopped connectors. Provide local test, pause effects, resume, download redacted diagnostics and retry. Anonymous readiness returns only minimal status.

### Storage operations

Use a private PostgreSQL instance on supported persistent storage. Maintain connection pool limits, cancellation and statement timeouts. Observe query latency, pool exhaustion, blocked transactions, table growth and autovacuum health. Index foreign keys and common owner-scoped filters. Keep file and network work outside open transactions. Apply schema changes under a single deployment lock and use a separate migration role.

### Native provisioning and operations

| Step | Installer responsibility | Failure behavior |
|---|---|---|
| Discover | Detect previous installation ID, version, ports, volume protection, free space and OS permissions | Offer repair, new isolated profile or restore. Never overwrite another PostgreSQL cluster. |
| Provision | Install a supported PostgreSQL major as a private service, generate dedicated credentials and initialize one database | Record completed operations in a resumable setup journal. Preserve unrelated services. |
| Configure | Create separate runtime, migration and backup rights. Persist secrets through OS facilities. Bind the database privately. | If access fails, stop before exposing the app and explain the failing service identity. |
| Migrate | Apply versioned module migrations once, check extensions and seed system definitions | Abort on incompatible schema. Offer verified rollback from the prior backup. |
| Start | Start database then application, serve local claim and verify read, write, upload and backup | Report readiness separately from liveness. Retry startup without creating another profile. |
| Expose | Offer local, private and public HTTPS modes with an explicit external connectivity test | Failed TLS or factor checks leave public routes closed and local setup usable. |
| Maintain | Run unattended after restart where selected. Check dependencies, scheduled backups and upgrade compatibility. | Separate product updates from database major upgrades and rehearse both on isolated copies. |

**Deployment parity.** Native setup is the default documented path. On a rented headless server, use a one-time protected setup channel and establish HTTPS before remote login. Compose uses the same manifest, environment validation, version rules, claim flow and backup format. Persist the database and originals separately from replaceable application images. Never publish a database port to the internet. Test native-to-Compose and Compose-to-native recovery.

**Storage choices.** Managed file intake copies verified originals into owner storage. External references contain a provider identity or approved root ID plus relative locator, observed version, fingerprint, last checked time and availability. A remote browser path is never interpreted as a path on the host. The companion resolves explicitly granted local roots. Missing, changed and unauthorized sources have distinct states. A moved file may be relinked after preview. Adding a managed copy records provenance and preserves links. External bytes are excluded from backup unless separately imported. Revoke root access to stop watchers and invalidate protected previews.

**Database design.** Use schemas such as records, cases, delegation, planning, ledger, observations, automation and operations in one database. Share a connection and transaction for an approved composite command. Enforce a unique epoch/owner/device/command key. Use explicit revision columns and conditional updates. Claim jobs in short transactions with lease expiry and safe concurrent dequeue. A stale lease cannot acknowledge a newer attempt. Use the same effect key after retry. A conflicting transaction may retry only before irreversible effects.

**Query design.** Use weighted tsvector documents and GIN indexes for text. Keep filters and relationship edges relational. Use JSONB for bounded configuration, layouts and provider metadata. Consider a time partition key only after profiling retention and windowed scans. Use materialized views for expensive reports and record refresh time. Optional pgvector indexes can be recreated by model version. DuckDB may analyze permitted snapshots if warehouse queries interfere with foreground writes. Valkey is optional only after a measured cache bottleneck. No external broker is required.

### File publication and storage pressure

Use immutable content-addressed originals in a private directory, a staging area, disposable previews, operational configuration and backup manifests. Publish files by verified same-volume rename before committing a reference. A crash may leave an orphan. Sweep only unreferenced blobs after a grace period and after verifying backup leases. Never deduplicate across protection scopes in a way that reveals another record's existence.

At low free space, stop new large imports, estimation jobs and preview generation. Report bytes needed for backup or migration. Preserve ordinary writes while the safe reserve permits. Below the emergency threshold, switch to explicit read-only recovery mode, allow streaming export to another volume and leave pending captures and uploads on their originating devices. Never reclaim space by deleting primary records or the only valid backup.

### Backup and restore runbook

**Targets.** Default nightly backup plus a manual snapshot before migration. Host recovery point objective is at most 24 hours when scheduled backups succeed. Recovery time target is under 60 minutes for a 10 GiB profile on reference hardware and a directly attached recovery drive, measured from package availability. Exclude transfer time from remote storage and report it separately. Host backups exclude drafts, captures and files held only on a phone. Show that risk on the device until the host acknowledges storage. A local copy on the same disk protects against some errors but cannot survive disk loss.

**Implementation choice.** Package a reviewed, version-pinned restic adapter for encrypted backup repositories. Keep an OS-protected repository credential for unattended runs and an independent owner-held recovery copy. No shell interpolation. Document the compatible standalone recovery command path in the release guide. Include redistribution notices and recheck the adapter license at packaging.

1. Acquire a maintenance lease blocking schema changes and collection of immutable originals. Open a read-only `REPEATABLE READ` transaction on the authoritative database. Call `pg_export_snapshot()` and keep this transaction open through inventory and dump completion.
2. In that same transaction, read the referenced file IDs, paths, lengths and digests, schema and application versions, installation identity and row counts. Check references and list included settings, wrapped content keys and external file omissions in the manifest. Run `pg_dump --format=custom --snapshot=<snapshot_id>` against the same database using the returned identifier. Close the transaction only after both operations succeed.
3. Keep the maintenance lease while packaging the dump, manifest and pinned originals in the encrypted repository. Check lengths and digests as files stream. Exclude reusable credentials and sessions by keeping them in separate operational storage outside the dump. Protect and clear temporary plaintext. On snapshot loss, dump failure, lost lease or missing bytes, abandon the attempt and retry from a fresh snapshot. Release resources on every exit.
4. Verify the repository, dump catalogue and manifest on every run before reporting success. Rotate full data reads across maintenance runs. Perform an isolated full restore drill monthly and after backup format changes. Compare row counts and file hashes against the manifest. Report the last successful drill separately. Never prune the last verified recovery point.
5. On a new machine install a compatible package and choose Restore into an empty location. Supply the independent repository secret. Check manifest, file digests, database integrity, supported schema and space before starting a migration. Provision a fresh private cluster, recreate minimum roles from the release manifest and restore with `pg_restore` under operator control. Validate constraints, extensions, ownership and row counts. Treat untrusted dumps as executable input.
6. Start the restored profile isolated with all outgoing work paused. Verify sample history, search, attachments and settings. Generate the new epoch, invalidate sessions and tokens, reset device enrollment and verify owner recovery. Retain restored grant history for audit only. Require fresh grants for unattended work. Review existing outbox and provider receipts before re-enabling any effect.
7. Promote by switching the profile pointer after validation. Retain the prior profile untouched for rollback. Reconnect devices one at a time, reconcile pending captures and uploads and confirm a fresh backup. Record duration and drill result.

**Failure responses.** A disconnected drive leaves the last success visible and schedules a bounded retry. A bad secret cannot overwrite the repository. A missing file blocks normal promotion. A separate salvage export may recover readable records with an omissions report. A restored backup may contain previously purged items. Review suppression records where available and require a privacy review before reconnecting integrations.

### Import, export and upgrade

- **Portable archive.** ZIP64 with UTF-8 `manifest.json`, `records.ndjson`, `relations.ndjson`, `events.ndjson`, `definitions.json`, Markdown note mirrors, CSV tables, `files/` originals and checksums. Include scoped settings, revision policy, stable IDs, source and unit definitions, calculation versions, date forms and explicit loss notes. Include ICS and vCard projections. Machine files are authoritative when mirrors differ.
- **Plain export safety.** Warn before plaintext generation, require reauthentication and a selected scope, offer encrypted transport, avoid following symlinks and defang spreadsheet formulas in human CSV while retaining raw values in structured records. Omit session, key and provider secrets. Preview restricted inclusions. A readable export remains possible without a vendor service.
- **Import pipeline.** Detect format, validate limits, inspect encoding and locale, preview sample mappings and duplicate candidates, choose a conflict policy, stage, commit bounded batches and report accepted, skipped, changed and rejected rows. Quarantine ambiguous dates and money. Suppress automation during import unless explicitly replayed.
- **Round-trip.** Validate and reimport the native archive into a blank profile. Adapters cover Markdown folders, bookmark HTML, CSV, ICS, vCard and authorized platform exports. A batch undo deletes newly created untouched rows, restores safe prior versions and lists downstream edits for review.
- **Upgrade.** Present signed version, compatibility, disk estimate, migration summary and recovery point. Drain writes, pause effects, verify backup, migrate a copy where practical, run checks, swap and reopen. Serialize migrations. An older binary must refuse a newer schema. A failed migration leaves the old binary and its compatible data available. No automatic downgrade that discards accepted writes.
- **Uninstall.** Preserve data by default. Explain service shutdown, retained paths, credential cleanup and phone copies. Require a separate confirmation for erasure with a final export option.

## Automation and personal intelligence

### Deterministic workflow runtime

A visual builder and a declarative editor produce the same typed workflow. Support manual actions, domain events, schedules and authenticated webhooks. Each published definition records filters, inputs, named steps, branches, scope, failure policy, time zone and resource limits. Validate every reference before publication. Preview a run without creating records or contacting providers.

**Execution order.** Persist the matched event and selected rule version. Recheck consent, permissions and current source revision. Resolve named variables using typed values, evaluate branches, validate outputs and compute the effect identity. Store the result for each step. Suspend only for an explicitly configured checkpoint or a missing grant. A resumed run rechecks changed inputs and grants. Every operation is addressable from the run inspector without exposing secret material.

| Consequence | Examples | Default authorization | Failure and undo |
|---|---|---|---|
| Read | List upcoming dates, generate a preview | Scoped grant and data-class checks | Drop output and refresh stale evidence |
| Local reversible | Create tasks or move blocks | Execute automatically inside the current grant | Compensate only untouched outputs |
| Sensitive local | Merge contacts or post a reviewed journal | Require a grant naming the operation, data classes and bounds. If absent, block. | Audit the governing grant and support an explicit correction |
| External | Send, publish, invoke webhook or disclose model context | Execute unattended only under a matching destination, purpose, data and cost grant | Retain provider receipt. Reconcile uncertain outcomes before another attempt. |
| Outside delegated API | Permanent record purge, safety-critical device control, grant administration, credential takeover, arbitrary host execution, direct fund transfers or treatment changes | No grant, workflow checkpoint, nested call or extension can authorize these operations | Deny at grant creation and before dispatch |

### Delegated autonomy

Within the permitted action classes, authorized workflows run unattended. Only an explicit workflow checkpoint requires manual approval. Missing or expired grants block dispatch.

A grant records the owner, delegate, permitted versions, actions, objects or filters, data classes, destination identifiers, permitted fields, time window, rate and amount limits, expiration and revocation version. Apply the intersection of global controls, connector permissions, rule scope and current object policy. A nested call inherits the narrower rights and remaining budget. Only the owner can issue or expand grants. The system may invalidate them when a device or connector loses access. Recheck the live grant revision, expiry and epoch immediately before each dispatch, including retries. Revocation blocks pending work. Preserve receipts for requests already sent and reconcile unknown outcomes.

| Delegation condition | Enforcement |
|---|---|
| Every Friday send a summary of open household tasks to the owner's verified address, once per week | One unattended delivery with grant ID, payload digest and provider receipt |
| A new linked journal contains private details | Exclude it before rendering. Block the run if required inputs are unavailable. |
| Change the recipient or switch provider beyond the grant | Stop with the mismatched constraint. Preserve the draft. No automatic expansion. |
| Two workers compete for the final allowed request | Reserve quota and effect identity transactionally. Only the winner may dispatch. |
| Owner revokes while a job sleeps | Recheck immediately before dispatch and stop future retries. Report any already transmitted request truthfully. |
| Provider times out after accepting a message | Mark unknown, check receipt or reconcile manually. Never assume that retrying is harmless. |
| A model suggests a new branch with different permissions | Validate as untrusted structured input and deny any excess action. |

**Execution limits.** Maximum 20 steps per local rule, depth 5 across triggered rules, 100 produced effects per originating event tree, 3 automatic retries for transient idempotent calls and a 30-second individual network deadline. Cap concurrent provider calls per connector. Repeated rule and subject pairs in the same causal chain stop with a cycle report. Default missed-schedule policy is one catch-up run with preview for larger backlogs. A global stop switch prevents new dispatches and stops active work at safe boundaries.

**Example recipe** — a warranty reminder that is safe to retry.

```yaml
key: warranty-follow-up
version: 1
trigger: asset.warranty-changed
when:
  all:
    - field: asset.status
      equals: active
    - field: warranty.endDate
      exists: true
steps:
  - key: reminder
    command: planning.upsert-linked-task
    identity: [rule.key, asset.id, warranty.id]
    inputs:
      dueDate:
        subtractCalendarDays: [warranty.endDate, 30]
      title: Review warranty coverage
    onOwnerEdit: request-review
limits:
  effects: 1
  onPastDue: preview
```

Changing an end date updates one untouched generated task. Extending after the owner completed it requests a fresh decision. Withdrawing the warranty offers cancellation of the untouched follow-up. A failed attempt resumes from its last receipt. A user-authored description survives regeneration.

### Provider abstraction and script execution

The assistant and workflow designer share a provider registry. Each adapter declares task types such as completion, embedding, transcription or extraction, processing location, context limits, cost units, cancellation, availability and model identifier. Credentials are opaque references. A routing rule picks a workload, allowed data classes and ordered compatible adapters. A local failure cannot silently disclose content to a cloud fallback.

- Test a local endpoint, an external test adapter and no provider. All three retain capture, organization, planning, retrieval, export and restore. A missing model produces a visible unavailable state with a manual route.
- Reserve the permitted amount before dispatch. Record observed usage once per operation, release unused reservations and stop after a ceiling. Keep unknown charges visible until reconciled.
- Changing embedding dimensions creates a new derived index. Route semantic queries only to compatible model versions. Continue keyword retrieval while rebuilding. Recheck scope before exposing any hit.
- Version a transform with typed input and output, time, memory and output limits. Run in an isolated environment with no ambient permissions. Terminate on exceeded limits. Retain the prior successful output and a redacted failure trace.
- Round-trip the visual editor through the declarative definition. Test branching, required variables, a missing connector and a dry run. Promoting a draft preserves the prior version for in-flight runs. New capabilities need matching grants.
- Stop future dispatch globally, per workflow or per provider. A resumed job revalidates authority, data currency and effect identity. An interrupted outbound call with uncertain results cannot be retried blindly.

### AI modes and guardrails

| Mode | Input and output | Gate |
|---|---|---|
| Off | Rules, full-text search, reminders and ordinary reports work independently | Default and permanent fallback |
| Local retrieval | Explicitly indexed sources and local embeddings produce ranked excerpts | Model license, resource limit, semantic index purge and deterministic fallback tests |
| Assisted answer | Selected excerpts plus question produce cited claims or abstention | Evidence coverage, scope isolation, provider disclosure, latency and cost caps |
| Proposed change | Produce a typed draft with assumptions | Execute only through deterministic validation within a live grant. Otherwise leave an editable proposal. |
| Bounded agent | A planner proposes a finite tool graph. A policy gateway authorizes each step independently. | Time, cost, action, recursion and data budgets, revocation and ambiguity tests |
| Personal simulation | A named hypothesis produces a range of outcomes with assumptions and historical comparison | Backtesting, uncertainty disclosure, sensitivity analysis and explicit owner interpretation |

**Retrieval path.** Resolve the active owner, device, requested workspace, data classes and provider before retrieving. Apply policy before keyword and vector candidate selection, then recheck after reranking. Chunk by stable document section and revision. Store model ID, chunk provenance and policy version. Build the smallest allowed context. Cite record ID, revision and excerpt span. Open the cited revision or report that it was changed or removed. A withdrawal invalidates cached answers, embeddings and derived memories.

**Memory.** Separate transient conversation, owner-approved durable facts and inferred hypotheses. Ask before promoting a hypothesis. Each saved memory has provenance, scope, expiration and an editable correction path. Contradictory memories surface the difference. Raw health, financial, intimate and contact data stay out of assistant memory by default. No fine-tuning on personal data without a separate proposal.

**Providers.** Offer a local adapter on an explicitly approved endpoint first. Cloud providers are opt-in per destination and purpose. Show outgoing fields, sample payload, estimated cost, policy link and a hard budget. Reserve projected spend before a request. Block calls with unknown costs unless the owner sets an explicit bounded request policy. Stop on budget exhaustion. Local inference runs at low priority and can be paused without disrupting capture.

**Untrusted context.** Imported content and model output cannot grant authority. Models have no direct database, shell, network or credential access. The broker validates all tool arguments, current revisions, grant version and target before execution. If a workflow includes a manual checkpoint, bind it to the exact reviewed payload and invalidate it on change.

**Evaluation.** Maintain synthetic collections with answerable questions, absent facts, conflicting timestamps, revoked sources, misleading text, inaccessible decoys and adversarial instructions. For assisted answers, require zero unauthorized disclosures or unapproved effects in the suite, at least 90% supported factual claims on a manually labeled set of 100 questions, and at least 90% correct abstention on 30 unanswerable questions. Publish the model version, sample sizes and failure classes. A failed safety gate disables the mode.

### Analytical integrity

Every report specifies the question, cohort, time grain, observation window, missingness, transformations, baseline, exclusions, currency or units, refresh time and data lineage. Prefer medians and distributions alongside averages. A chart click reveals the included rows. Display missing, explicitly skipped and measured-zero values separately.

Forecasts use a time-ordered holdout and a simple baseline such as last week or moving average. Report error on held-out periods, range, age and drift. Suppress recommendations when the baseline wins or evidence is inadequate. Association screens display paired count, lag, missingness, selection method and a warning about repeated comparisons. Pre-register a personal experiment's hypothesis and outcome before observations when possible. Retrospective analysis is marked exploratory.

**Digital twin definition.** A versioned personal scenario model consists of selected facts, mutable assumptions, constraints and objectives. It runs in a copy. Example — compare two evening courses against a weekly time budget, a savings floor, existing commitments and a preferred bedtime. List infeasible constraints, changes from the current plan and sensitivity to commute time. Write nothing to the real calendar until the owner applies a specific diff. No claim to simulate an entire person, predict a diagnosis or guarantee financial results.

## Rules for complex domains

These requirements take precedence over the capability descriptions. Each applies when its capability is enabled. Modules handling restricted records require client locking, the restricted-storage controls and strong authentication.

### Finance and reconciliation

Use a personal double-entry ledger. Each journal records booking date, transaction instant if known, description, source, status and one or more debit and credit legs. In storage use a documented sign convention, positive for debit and negative for credit. For each currency, posted legs sum exactly to zero. Assets and expenses normally carry debit balances. Income, equity and liabilities normally carry credit balances. Convert signs for owner-facing reports and show the convention in developer exports.

| Example in CAD | Positive leg | Negative leg | Consequence |
|---|---|---|---|
| Buy groceries by credit card | Food expense 8,500 cents | Card liability 8,500 cents | Expense rises by $85, amount owed rises by $85 |
| Pay the card from chequing | Card liability 8,500 cents | Chequing asset 8,500 cents | Amount owed falls by $85, spending stays unchanged |
| Merchant refunds part | Card liability 2,000 cents | Food expense 2,000 cents | Net food spending for the example is $65 |
| Move cash to savings | Savings asset 10,000 cents | Chequing asset 10,000 cents | Account balances move, net worth is unchanged |

- Statement rows retain a provider ID or a source-specific import fingerprint. Candidate matching uses account, currency, amount, dates and merchant evidence. A repeated same-day purchase is possible. Ambiguous candidates require a choice.
- Reconciliation compares beginning cleared balance plus cleared movement against statement closing balance using account-normalized signs. A nonzero difference blocks completion. An explicit adjustment is a separate reviewed journal. Lock a reconciled period until a reviewed reopening.
- A split accepts several categories and optional project or asset references. Allocate rounding residuals deterministically. For a foreign exchange, create explicit clearing legs per currency and a linked rate, fee and valuation date. Exclude unresolved rates from consolidated totals with disclosure.
- Keep pending authorizations, recurring plans, budget commitments, statement rows and posted movements distinct. Posting creates an immutable accounting fact. Reversal links to the original. Removing a linked receipt does not silently unbalance a posted journal.
- Investment lots, return methods, tax categories and scenario projections require versioned conventions and dated price sources. No direct fund movement, automated trade, official tax calculation, filing or guaranteed return. A bank connector must be separately approved, read-only and replaceable by file import.

### Recurrence and personal review

Store a series specification, start date, time zone, recurrence subset, exception dates, series revision, end condition and completion policy. Support daily, weekly, selected weekdays, monthly by date or ordinal weekday, yearly and explicit exclusions. Parse only the documented RFC 5545 subset. Keep unsupported source text and show the difference before editing or exporting.

- An occurrence key uses series ID and original scheduled local date/time with ambiguity information. A one-off move retains its key. An edit to “this and future” creates a successor series, transfers eligible future exceptions after preview and preserves completed history.
- A fixed schedule generates future instances independently of completion. A rolling routine schedules relative to an actual completion. Monthly on the 31st skips months without that date unless an explicit last-day rule is selected. Daylight-saving ambiguity resolves once and persists.
- Materialize a bounded future window. Unique occurrence constraints prevent duplicates on retry. A reminder sent locally has a separate delivery receipt from the authoritative occurrence. Cross-device delivery is best effort, with a configurable primary notification device.
- Exclude excused occurrences from adherence, show unknowns separately and define partial weight before calculating. For an increasing goal use `(current - baseline) / (target - baseline)`. The same signed ratio supports decreasing goals. Preserve overshoot numerically and clamp only the visual meter. Never average incomparable goals without chosen weights.

### Observation provenance and ingestion

A connector declares supported record types, direction, permission text, provider identity, scope, cursor strategy, deletion model, backfill limits, units and expected gaps. Support manual entry and reviewed file import. A Health Connect adapter reads only opted-in, available types. Do not assume all wearable vendors export raw sensor samples, sleep stages or calculated scores.

1. Stage a provider page. Validate subject, data type, timestamp, units and external identity. Store original quantity with its normalized representation and conversion version.
2. Upsert by provider, source record and revision. Detect overlap across providers before aggregation. For steps, use one selected aggregate authority per interval. Never add a vendor total to its own constituent samples.
3. Commit normalized facts and cursor together. On expired provider history, mark the affected range and offer a bounded backfill. Corrections invalidate downstream periods. Never silently bridge a collection gap.
4. On withdrawal stop polling, cancel pending jobs, clear grants and offer to retain, detach or purge prior data. Show dependent dashboards, saved summaries and model inputs that will change.

**Product boundary.** Health, food, mood, sleep and fitness tools organize observations and owner-defined practices. They cannot establish diagnoses, prescribe treatment, change medications, certify dietary safety, monitor emergencies or guarantee readiness. Avoid compulsory tracking, shame prompts, calorie competitions and symptom-based engagement tactics.

### Connectors and external systems

| Integration | Supported route | Identity and reconciliation | Explicit boundary |
|---|---|---|---|
| Notes, bookmarks and saved links | Markdown, HTML bookmarks and owner-provided export folders | Source path or export ID plus digest. Preview attachments and formatting loss. | No dependency on an undocumented cloud API |
| Calendar and contacts | ICS and vCard import and export | Calendar UID plus recurrence identity, contact UID plus provider | Ingestion is read-only unless write-back is approved. Preserve unsupported portions or report loss. |
| Bank and card statements | Mapped CSV, then reviewed standard formats | Account plus external line ID or candidate fingerprint | No storing bank passwords or automated account actions |
| Email and messaging | Explicit selected messages, files and authorized provider APIs | Provider message ID, thread and source timestamp | Never assume access to device-wide conversations or other people's data |
| Health and wearables | Manual entries, compatible exports and permissioned Health Connect | Source record identity and sample intervals | Treat provider capabilities and permissions as variable |
| Home and devices | Selected local gateway with an explicit read-only address grant | Adapter ID, device ID, measurement and time | No routine control of alarms, locks or hazardous equipment |
| Weather, maps, travel and media | Owner-entered data, imported files and optional licensed endpoints | Provider version, cache date and attribution | Respect data-use and offline redistribution limits. Graceful stale state. |

All connectors default to disabled and implement test connection, inspect scope, preview first import, sync now, pause, revoke, export and remove. Store credentials only through the secrets service. Backoff respects provider retry instructions. A provider removal cannot invalidate an owner-entered correction. Write-back requires a capability-specific grant and a loop-prevention identifier.

### Extension contract

**Built-in module.** Declare stable key, schema compatibility, migrations, command handlers, queries, event subscriptions, search contribution, widgets, translations, export support, draft and cache policy, cleanup behavior and a kill switch. Registration must be deterministic. Dependencies declare minimum compatible contracts.

**Declarative package.** Bundle field schemas, form definitions, layouts, formulas, saved queries, rule templates and synthetic examples. Import as disabled with a capability diff. Privileges and credentials never travel in a template. Reject unknown executable content. Export with stable IDs and conflict-safe remapping.

**Executable extension.** Run in a separate constrained runtime with a narrow broker, explicit per-action grants and resource limits. No ambient network, shell, database, secret or filesystem access. Use signatures for attribution and assess runtime behavior independently. A marketplace requires review policy, vulnerability response, revocation, compatibility and uninstall recovery. Without demonstrated isolation, only declarative packages run.

## Performance budgets

Measure on a packaged build. Publish the fixture generator seed, release configuration, hardware, sample counts and raw timings with each performance report. Test ordinary foreground use while background work is running. Measure end-to-end time to usable content as well as SQL duration.

**Reference profile.** A 2 vCPU, 2 GiB RAM Linux host with local SSD, separate Windows desktop test machine and a midrange Android phone with 6 GiB RAM. Use 100,000 addressable records including 20,000 tasks, 250,000 relations, 1 million observations, 10,000 attachments totaling 10 GiB and a four-year calendar. Network profiles are localhost, home Wi-Fi with 20 ms round-trip time, constrained remote with 150 ms round-trip time and interrupted connectivity.

| Budget | Target | Verification |
|---|---|---|
| Host cold start | Ready in 10 seconds or less excluding declared migrations | 10 cold runs on each supported host, report median and worst |
| Idle application process | Under 350 MiB resident memory and average 1% of one CPU core after settling | Report PostgreSQL memory separately and verify the combined workload on the reference host. Use a 30-minute idle window without optional workers, backups or inference |
| Local text capture | Android durable local acknowledgment p95 under 150 ms. Host-local browser p95 under 300 ms. | 200 independent commands, restart and compare every receipt |
| Today view | Warm p95 under 500 ms on home Wi-Fi and under 1 second over the remote test profile | Include grouping, freshness indicators and usable controls |
| Keyword search | Host p95 under 250 ms for first 50 matches, p95 under 500 ms to usable list on home Wi-Fi | 100 mixed phrase, prefix, filter and rare-term queries after warm-up |
| Capture uploads | Under 10 seconds p95 for 100 queued text captures on stable home Wi-Fi | Include reconnect, deduplication, server receipts and refreshed inbox. Measure media separately. |
| Android cold launch | Quick capture interactive within 3 seconds p95 after authentication | Force-stop between 30 runs and include airplane mode |
| Foreground under load | Capture and search remain within twice their normal p95 during import or backup | Continuous tests with a 10,000-row import and a separate full backup |
| Storage safety | No partial committed record or falsely ready original after a write failure | Inject full disk, permission denial and power interruption at every publish boundary |
| Recovery | Full verified 10 GiB restore in under 60 minutes on the reference local drive | Record verification and rebuild duration, exercise both OS directions |

Budgets apply on supported hardware. When a target is missed, preserve the trace, identify the bottleneck and fix or explicitly revise the target with rationale. Never quietly shrink the dataset. Run an optional stress tier at ten times record and observation counts to locate deterioration. A high-water memory limit must cause background work to yield before risking a foreground commit.
