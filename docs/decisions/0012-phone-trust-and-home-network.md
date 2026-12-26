# 0012 Phone trust and the home-network listener

**Context.** Phones must reach the host over the home network. No public authority can issue a certificate for a private address, and M04 asked how a phone should trust the host.

**Decision.**
- The host makes its own ECDSA P-256 key and self-signed certificate. The private key is kept outside the database, protected by Data Protection, in `Data:Directory` or the user's local application data. The certificate can be reissued; the key stays.
- Phones pin the key: the base64url SHA-256 of its SubjectPublicKeyInfo, carried in the pairing QR. Address and host name do not matter, only the key. Where there is no camera, the phone reads the fingerprint of what answers, sends nothing, and the owner compares it with the computer's screen.
- The listener is off until the owner turns it on in the web app on the host computer, choosing a private IPv4 address and port (5443 by default). It is added to Kestrel while running. Omnethry never changes the firewall; it shows the command.
- It serves the web app as well as the phone API. Which listener a request arrived on, not its address, decides whether it is local. Claiming, recovery, password and recovery-code changes, creating invitations and the network switch are local only. Network password attempts are throttled separately, so they cannot lock the owner out at the computer.

**Alternatives.** A private certificate authority installed on each phone would let any app on the phone trust whatever that key signs, and needs manual steps. Confirming each pairing on the computer as well was declined by the owner.

**Consequences.** Anyone who sees the QR code within its five minutes can pair. A browser on another computer shows a certificate warning, and someone who clicks past it without comparing the fingerprint can give their password to an impostor on the network. A lost key means pairing every phone again. Configuring Kestrel in code replaces its default `Kestrel` settings section, which M15 must allow for.
