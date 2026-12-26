# 0016 Offline captures and ended pairings

**Context.** A phone holds captures the host has not received. Decision 0014 wipes everything when a pairing ends.

**Decision (owner's choices).**
- The phone queues only new captures. It sends them while open, and from a background task that Android runs about every 15 minutes or later.
- Unpairing a phone from elsewhere (the Devices page or another phone, including "sign out everywhere" and a password change that unpair phones) deletes its unsent captures. This departs from M05's "keep unsent captures when a pairing ends".
- Unpairing on the phone itself asks whether to keep or delete them.
- Any other ending (90 days unused, a damaged credential, a restored host, account recovery or a host reset code) keeps them, encrypted and behind the screen lock. They are sent only to the same installation, after the owner asks.
- The host keeps the public key of an unpaired device so that it can answer `device.revoked`, which is the only answer that deletes. Anything less certain keeps the captures.
- The phone reports how many captures are waiting. This is device activity, not a command (see 0007).

**Consequences.** A revoked phone that never reaches the host again keeps its captures, behind its lock. A force-stopped app sends nothing until it is opened.
