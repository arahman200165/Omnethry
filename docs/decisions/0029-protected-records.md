# 0029. Restricted records, opened and closed

## Context

M11 needs sensitivity classes that carry over to what is made from a record, and restricted areas that ask for fresh verification. Restricted records already existed as a value that search could leave out, with nothing enforcing it elsewhere.

## Decision

A record keeps the level the owner chose and the level in force: the highest of its own, its project's and that of whatever it was derived from. One filter on the level in force covers every read and command, and a Restricted record that is closed is answered exactly like one that does not exist.

Opening is separate from signing in. A browser asks for the password; a paired phone takes a fingerprint or the password. It closes after five idle minutes and on lock, backgrounding, tab close or sign-out. Lowering the level asks again at that moment, however recently it was opened. The fingerprint releases a hardware key that signs the host's one-time challenge, so the phone's PIN does not count, and a new fingerprint enrolment discards the key.

A link to a closed record reads "Protected item". The host keeps the original labels apart and puts them back when the level is lowered, in current text and in old versions.

The phone never stores Restricted content: not in Today, not for alarms. A draft of a Restricted note is kept encrypted and shown only while open. Today and reminders leave Restricted records out even when open. Private is a badge, and stays out of the phone's saved Today.

## Alternatives

A separate protected area with its own lists: every list, picker and search would have needed a second form, and the owner asked for records to appear where they belong. Masking in the clients: anything sent to a closed client can be read from it.

## Consequences

Anything that reads records must go through the filter, and `ProtectedTests` calls every read endpoint while closed. A level that changes on a project rewrites its members. Titles taken from a link are masked with it, so a title can change while closed.
