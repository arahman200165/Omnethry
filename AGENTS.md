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
- Every mutation goes through the authorized command handlers, with command ID, epoch, expected revision and receipt. The exception is ceremonies that carry secrets (claim, sign-in, unlock, recovery, password and recovery codes, pairing and device tokens), session activity and file uploads: see `docs/decisions/0007-command-pipeline.md` and `0024-uploads-outside-the-command-pipeline.md`.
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

Needs the .NET SDK in `global.json`, Node 24 (`.nvmrc`) and Docker. Android also needs JDK 17 in `JAVA_HOME` (Android Studio's `jbr` works) and the Android SDK. Run from the repository root unless a command starts with `cd`.

```sh
npm ci                                                  # JavaScript dependencies
dotnet tool restore                                     # dotnet-ef
docker compose -f ops/compose.dev.yaml up -d --wait     # development database, loopback :54329

# Run
dotnet run --project src/Host                           # API on http://127.0.0.1:5180, applies migrations
npm start -w @omnethry/web                              # web on http://localhost:4200, proxies to the host

# Build
dotnet build                                            # also rewrites packages/contracts/openapi.json
npm run generate                                        # TypeScript bindings and tokens.css
npm run build                                           # production web client

# Test and lint
dotnet test --solution Omnethry.slnx                    # needs Docker
dotnet format                                           # CI runs it with --verify-no-changes
npm test
npm run lint                                            # ESLint, Stylelint, Prettier; `npm run format` fixes layout
npm run typecheck
npm run e2e                                             # after `npm run build`, database up, port 5180 free; uses Edge locally
                                                        # recreates the omnethry_e2e database on every run

# Owner access, run on the host computer
dotnet run --project src/Host -- setup-code             # claim a fresh host
dotnet run --project src/Host -- reset-code             # forgotten password and no recovery codes; signs everyone out

# New migration
dotnet ef migrations add <Name> --project src/Modules/<Module> --output-dir Migrations
```

While the host is running, add `--no-build` to the owner commands, because Windows locks the built files.

Add `?dir=rtl` to a web address to check the right-to-left layout.

### Android

Windows limits paths to about 260 characters and the native build exceeds it, so `OMNETHRY_CXX_DIR` moves the C++ intermediates to a very short folder. Delete that folder at any time.

Gradle downloads missing SDK components. To stop that, pass `-Pandroid.builder.sdkDownload=false`; a PC with build-tools 36 and not 37 also needs `-Pandroid.buildToolsVersion=36.0.0`.

Always name the emulator with `-s` (see `adb devices`). Do not run `gradlew installDebug` or `expo run:android`: they can install onto any connected phone.

```sh
export OMNETHRY_CXX_DIR=C:/omx                          # Windows only, set before both steps below
cd clients/android && npx expo prebuild --platform android
cd clients/android/android && ./gradlew assembleDebug :omnethry-native:testDebugUnitTest
adb -s emulator-5554 install -r clients/android/android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 reverse tcp:8081 tcp:8081          # Metro
npm start -w @omnethry/android                          # then open the app on the emulator
```

The app talks to the host only after pairing, over the home-network listener. Run the host with `Web__RootPath=../../clients/web/dist/web/browser` (after `npm run build`) or use the web dev server, open More, then Devices, turn on the home network, and pair the emulator with the code shown. The emulator reaches the computer's own network address. Without a camera, type the address and code. To test scanning, start the emulator with `-camera-back virtualscene`, load the code with `adb emu virtualscene-image wall <png>` (a new file name each time) and run `adb emu automation play <sdk>/emulator/resources/macros/Walk_to_image_room`.

A release build does not yet work on Windows: its longer native paths exceed the limit even with `OMNETHRY_CXX_DIR`.
