# 0009 Records spine and module manifests

**Context.** Every record needs one identity, revision, lifecycle and sensitivity, while each module stays the only writer of its own tables.

**Decision.**
- A `records` module owns `records.entity`. Another module creates and revises its records through `IRecordRegistry` in the Kernel, inside the same transaction as its own rows, so modules do not reference each other.
- The creating client chooses the ID: a version 7 or version 4 UUID. A record has one kind.
- Archive and trash are separate timestamps, so restoring returns a record to the archive (owner's choice). Purge arrives in M11.
- A record kind declares its default sensitivity (Ordinary, Private or Restricted), and the owner can change it per record. Secrets never become records.
- `record.archive`, `unarchive`, `trash`, `restore` and `set_sensitivity` work on any record. Asking for a state it already has succeeds without an event, even from an old revision. Content edits from an old revision are always refused, and a trashed record cannot be edited.
- Each module registers a manifest (schema, record kinds, commands, events, jobs, subscribers, dependencies). The host refuses to start, before migrating, if they contradict each other or what is registered.

**Alternatives.** Repeating the common columns in every module's tables would have left no one place to enforce identity, lifecycle and purge.

**Consequences.** Until M05 there are no record kinds; tests register their own to prove the pipeline.
