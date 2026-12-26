# 0015 Captures, the Inbox and conversion

**Context.** M05 adds the first record kinds. Tasks (M09) and notes (M06) do not exist yet.

**Decision.**
- The `records` module owns captures, notes and the optional Inbox entry. A new `planning` module owns tasks. It attaches its row when a record becomes a task, through a Kernel contract, so the modules still do not reference each other.
- A capture keeps its text exactly as received, with where it came from. It is read-only (owner's choice). Links are stored, never fetched.
- Converting keeps the ID, source and history, changes the kind, takes the entry out of the Inbox and lets the title be edited. Converting back undoes it.
- Filing closes the entry. Archive and trash only hide it, so restoring returns it where it was. Defer takes a date in the owner's time zone and does not use a job: the entry is simply not shown before that day starts.
- Creating a capture that already exists with the same text, source and capture time succeeds and changes nothing. A phone paired again has a new device ID, so it cannot find its old receipt.
- Bulk tag moves to M06, which creates tags (owner's choice).

**Alternatives.** A module per kind would have needed cross-module queries for one Inbox list.
