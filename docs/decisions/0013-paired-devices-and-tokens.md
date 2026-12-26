# 0013 Paired devices and their credentials

**Context.** A paired phone needs a credential that survives restarts, is useless if copied, and stops working the moment the owner says so.

**Decision.**
- The computer shows an 8-character code that works once for five minutes. The phone registers a P-256 key made in the Android Keystore and signs the code with it.
- Access tokens are opaque, last 10 minutes and are checked against the database on every request. Refresh tokens rotate on each use and need a signature from the device key. The previous one still works until the new one is used, so a lost reply does not unpair a phone. Only hashes are stored.
- Devices belong to the Identity module. Rename and revoke are commands. A phone acting on another device or on a session needs the password within the last 15 minutes.
- A device idle for 90 days expires. Recovery and a host reset code unpair everything. Password change and sign-out-everywhere keep phones unless the owner ticks the box.
- A command rechecks its session or device inside its own transaction, behind a shared advisory lock that revocation takes exclusively, so nothing commits after a revocation.

**Consequences.** M05's capture queue must survive a revoked or expired pairing without silently losing what was captured.
