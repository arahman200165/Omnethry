# 0008 Web security before remote access

**Context.** Until pairing (M04) and remote access (M14) there is no TLS, so the host must not be reachable from elsewhere. Other programs and web pages on the same computer are still a risk.

**Decision.**
- Plain HTTP on loopback only. The host stops if it is told to listen elsewhere, and refuses requests from non-loopback addresses and unknown host names (DNS rebinding).
- Every change needs a matching `Origin` and an antiforgery token, because another local port counts as the same site. The session cookie is HttpOnly and SameSite=Strict, and takes the `__Host-` prefix over HTTPS.
- A strict content security policy. Angular's inline styles are allowed by a nonce the host puts into `index.html` on each response. `Referrer-Policy` is `same-origin`, since `no-referrer` makes browsers send `Origin: null`.
- The web client removes private content from the page when locked, and remembers the lock across reloads even if the host did not hear of it.

**Consequences.** M04 and M14 add HTTPS listeners and replace the loopback rule. M15 needs an override for containers, where requests do not arrive from loopback, and must persist the Data Protection keys that sign antiforgery tokens.
