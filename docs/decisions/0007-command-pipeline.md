# 0007 Command pipeline and unit of work

**Context.** M02 already changes records, and every change must carry a command ID, host epoch, expected revision and receipt. M03 builds the full records spine.

**Decision.**
- `POST /api/v1/commands`, the epoch and receipts were moved from M03 into M02. Entities, events, the outbox and `GET /commands/{id}` stay in M03.
- A module registers `ICommandHandler`s. Operations dispatches them, takes an advisory lock on the command ID, and stores a SHA-256 digest of the request, never its content. Receipts last 90 days.
- All module DbContexts share one connection per request, and `IUnitOfWork` puts them in one transaction, so a change and its receipt commit together.
- Claim, sign-in, unlock, password change, recovery and new recovery codes are dedicated endpoints: their secrets must not be digested, stored or replayed. `/auth/activity` is session bookkeeping outside the envelope. All that need a session also require the `If-Omnethry-Epoch` header.

**Consequences.** Timestamps in a receipt are cut to microseconds so that a repeat returns exactly the first answer.
