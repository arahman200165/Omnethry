# 0006 Owner authentication and sessions

**Context.** M02 needs a one-use claim, password sign-in, recovery and sessions for a single owner. The PRD asks for recovery codes, locking, rate limits and no support bypass, and leaves the details open.

**Decision.**
- Username and password, 8 characters minimum, a short list of common passwords refused. ASP.NET Core Identity's user manager and password hasher (PBKDF2, 210,000 iterations) over our own store.
- A host command (`setup-code`, `reset-code`) prints a single-use code that lasts 15 minutes and is burned after 5 wrong tries. Whoever can run commands on the host already controls it.
- Ten recovery codes, stored as hashes; Identity's default store would keep them readable. Each resets the password once and ends every session.
- Sessions are server-side rows checked on every request: 30 days sliding, 90 days absolute, locked after 15 idle minutes. The cookie holds an opaque token, so ending a session takes effect on the next request. Only the owner's own actions count as activity, never background polling.
- After 4 free failures the wait doubles up to 5 minutes. There is no permanent lockout, which would let anyone lock the owner out.
- Secrets (`identity_secrets` schema) are kept apart from the owner and preferences (`identity` schema) so that backups can leave them out.

**Consequences.** M12 must not dump `identity_secrets` data; after a restore the owner runs `reset-code`. TOTP, passkeys and step-up arrive in M14. The common-password list is not a breach corpus.
