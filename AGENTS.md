# AGENTS.md

Instructions for AI agents working on Omnethry, a self-hosted, single-owner personal operating system (Apache-2.0).

## Sources of truth

| File | Governs |
|---|---|
| `Omnethry_PRD.md` | Behaviour, architecture, security, budgets |
| `Omnethry_MILESTONES.md` | Build order and the definition of done |
| `docs/PROGRESS.md` | Current milestone and where work stopped |
| `docs/decisions/` | Choices made where the PRD left them open |
| `AGENTS.md` | How to work |

The PRD is long. Read the sections relevant to the task, not the whole file. If documents conflict, say so. The PRD wins on behaviour.

## Starting a session

1. Read `docs/PROGRESS.md` to find the current milestone and next task.
2. Read that milestone and its linked PRD sections.
3. Check `git status` and recent commits.

If `docs/PROGRESS.md` does not exist yet, the project is at M01.

## Working on a milestone

Work on one milestone at a time, in order.

1. **Plan.** Settle the milestone's **Decide** items with the owner and present a task plan. Wait for approval.
2. **Build.** Work through the approved tasks without further check-ins. Make sensible choices and record the significant ones.
3. **Verify.** Meet the milestone's "Done when" and the definition of done.
4. **Close.** Update `docs/PROGRESS.md`, commit, push, and get CI green.
5. **Report.** Say what was delivered, what was verified, what was deferred and where it went.

Do not start the next milestone until CI is green and the owner has approved its plan.

## Always ask first

Plan approval does not cover these:

- **Deviating from the plan of record:** changing or skipping a PRD requirement, architecture choice or milestone scope.
- **Destructive actions:** deleting data or databases, discarding uncommitted work, rewriting history, force pushing.
- **Machine changes:** installing tools or services, changing firewall, certificates or system settings. Restoring project packages from lockfiles is fine.
- **Spending or publishing:** anything paid, public releases, repository settings or visibility, external accounts and services.

## Git

- Commit directly to `master`. No feature branches or pull requests unless asked.
- Commit small, working changes as you go, with a message that says what changed and why.
- **Push only at the end of a milestone.**
- After pushing, watch the GitHub Actions run (`gh run watch`). If it fails, read the logs, fix, commit, push and watch again. The milestone stays open until the pipeline passes.
- Never disable, skip or weaken a check to make CI pass.
- Never commit secrets, real personal data, database dumps or keys.

## Testing and verification

- Tests can be written in any order. No work is done without passing tests.
- Cover domain rules thoroughly: time and recurrence, money, authorization, sync and retries, purge.
- For UI work, run it and look. Exercise the flow in a browser for web and in an emulator for Android, including empty and error states.
- Report failures with their output. State what was not verified and why.

## Architecture rules

Stack: .NET 10 and ASP.NET Core, Angular, React Native with Expo and small Kotlin modules, PostgreSQL with EF Core and Npgsql. One modular monolith. The repository layout is in the PRD under "Code ownership and repository layout".

- Only the owning module writes its tables. Other modules use its commands, queries and events.
- Every mutation goes through the authorized command handlers, with command ID, epoch, expected revision and receipt.
- Never call the network or run model inference inside a database write transaction. External effects follow durable commit through the outbox.
- `Kernel` knows nothing about domains. `Host` holds no domain rules.
- The host is authoritative. Clients do not own scheduling, authorization or ledger calculations.
- Offline, clients may only create captures. Never queue changes to existing records.
- Core features work with AI disabled and without any paid service.
- Never edit generated API code by hand. Regenerate it from the OpenAPI contract.
- Never put record content in logs, URLs or error reports.
- Use synthetic data only, in tests, fixtures, screenshots and manual checks.

## Dependencies

Add libraries as needed without asking. Choose maintained packages whose licences allow Apache-2.0 distribution, pin them in lockfiles, and list additions in the milestone report. Paid packages or services need approval.

## Communication

The owner knows some of this stack. Keep reports short and lead with the outcome. Briefly explain choices and patterns that are not obvious.

## Records

- `docs/PROGRESS.md`: current milestone, finished tasks, next step, open problems. Update it as tasks complete so a new session can resume.
- `docs/decisions/NNNN-short-title.md`: context, decision, alternatives and consequences. A few short paragraphs, for real choices only.

## Commands

No code exists yet. During M01, add the exact build, run, test and lint commands for host, web and Android here, and keep them current.
