# 0001 Repository and toolchain

**Context.** The PRD asks for a monorepo with committed lockfiles and toolchain versions.

**Decision.** One .NET solution with a project per module, central package versions and locked restore on CI. JavaScript uses npm workspaces for `clients/*`, `packages/*` and `tests/e2e`. Versions are pinned in `global.json`, `.nvmrc` (Node 24), `package-lock.json`, the PostgreSQL image digest and GitHub Action commit hashes. React and React DOM are overridden to the version Expo ships, because two copies break hooks. TypeScript stays at 6.0 for Angular, so `openapi-typescript` (which declares TypeScript 5) is overridden to accept it.

**Alternatives.** pnpm was rejected: it does not run on the owner's machine and Expo needs extra configuration with it. Folders instead of per-module projects would not let the compiler enforce module boundaries.

**Consequences.** Adding a module means adding a project and a reference from the host.
