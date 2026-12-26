# 0007 Command pipeline and unit of work

**Context.** M02 already changes records, and every change must carry a command ID, host epoch, expected revision and receipt. M03 builds the full records spine.

**Decision.**
- `POST /api/v1/commands`, the epoch and receipts were moved from M03 into M02. Entities, events, the outbox and `GET /commands/{id}` stay in M03.
- A module registers `ICommandHandler`s. Operations dispatches them, takes an advisory lock on the command ID, and stores a SHA-256 digest of the request, never its content. Receipts last 90 days.
- All module DbContexts share one connection per request, and `IUnitOfWork` puts them in one transaction, so a change and its receipt commit together.
- Claim, sign-in, unlock, password change, recovery and new recovery codes are dedicated endpoints: their secrets must not be digested, stored or replayed. `/auth/activity` is session bookkeeping outside the envelope. All that need a session also require the `If-Omnethry-Epoch` header.

**Consequences.** Timestamps in a receipt are cut to microseconds so that a repeat returns exactly the first answer.

**Added in M03.**
- A receipt is keyed by epoch, owner, device and command ID. Every browser session is one fixed device until pairing, so signing in again cannot apply a command twice.
- The epoch is checked again inside the transaction and held until commit. Session lock and revocation are only checked before it; M04 adds that recheck.
- A command must state `occurredAt`. One older than the 90-day receipt horizon with no receipt is refused as `command.expired`, because applying it could repeat it. A retry therefore repeats the first attempt's `occurredAt`.
- A stale change gets `revision_conflict` with a `comparisonToken` that identifies the current revision.
