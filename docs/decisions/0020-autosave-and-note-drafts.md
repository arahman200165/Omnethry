# 0020 Autosave and note drafts

**Context.** The PRD wants drafts to survive outages without ever queueing changes to existing records.

**Decision.** One state machine in `@omnethry/contracts` serves both clients. It saves two seconds after typing stops, repeats a request with no clear answer under the same command ID, and after any failure sends nothing until the owner presses Save. A collision stops saving and shows both texts. Web drafts stay in memory unless the owner turns on **Keep drafts on this computer**; then they are stored in IndexedDB, encrypted with a key the host gives only to an unlocked web session, one entry per tab, for up to seven days. Signing out discards them after a warning. Android keeps drafts in their own encrypted table. They survive lock and a host restore, and count as unsent data when a pairing ends: revoking the phone from the computer deletes them, other endings keep them. Offline, the phone shows only notes with drafts, and creating a note needs the host.

**Alternatives.** Sending drafts by themselves on reconnect is a queued change. A key kept in the browser would leave drafts readable to anyone with the profile.

**Consequences.** The key is in `identity_secrets`, so backups omit it and drafts made before a restore cannot be read. The phone reports only its unsent captures to the host, so the revoke warning names note changes but does not count them.
