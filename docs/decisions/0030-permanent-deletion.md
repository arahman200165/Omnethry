# 0030. Deleting records for good

## Context

M11 needs purge across search, previews, caches, queues and derived data, including devices that were offline, and a tombstone that stops an ID being used again. Commands, events and receipts were meant to last.

## Decision

`record.purge` removes up to 100 trashed records in one transaction, after a fresh proof of the owner. Each module says what would go and removes what it keeps (`IRecordPurge`). The record's events and command receipts are deleted. A tombstone holds the ID, kind, time and whether it was Restricted, and nothing else; the host's database role may add tombstones and never change or remove them. Activity keeps one "Permanently deleted" line, hidden while protected records are closed if the record was one of them.

Files go from disk in a job right after, under the lock that publishing takes, and search rebuilds its word tables. A record that survives but took its protection from a purged one keeps that level as its own, so purge never makes anything more visible. A purged project's members stay, outside any project. Links read "Deleted item".

A device asks which of the records it holds were purged or restricted, on reconnect and in the background, and wipes drafts, queued captures and files, saved lists, viewed files, recent searches and alarms. A capture that had already arrived is refused as `record.purged` and discarded.

Note versions that are not pinned are removed daily, 90 days after they were replaced. When that was is taken from the writing of the next version kept, which is no earlier.

## Alternatives

Purging from a job: the record would stay readable after the owner was told it was gone. Encrypting each record with its own key and discarding the key: it would reach backups, which do not exist yet, at the cost of search over the database. Counting 90 days from when a version was written: the first change to an old note could not be undone the next day.

## Consequences

Purge cannot reach database disk residue, backups, exports, saved copies or the clipboard, and the question before deleting says so. M12 must honour tombstones when restoring a backup, so that a restore does not bring deleted records back unnoticed. A new module that keeps record content must register a purge and put its fields into the canary in `PurgeTests`. Purge also removes tags only that record used and clears saved-view search text that found nothing else.
