# 0026. Tasks and projects

## Context

M09 leaves the shape of tasks and projects open. The owner settled it on 2026-12-27.

## Decision

`planning` owns task details, checklist items, projects (a record kind of its own), which project each record belongs to, and a log of status changes. A record belongs to at most one project, whatever its kind. Membership is not a relation, so that it can be ordered, counted and enforced.

A task's title, lifecycle, tags, links and files are the record's. Its description, and a project's, use the note text store, which now serves every kind that declares text. The `note.*` commands therefore act on the text of notes, tasks and projects.

A task row is kept when the task becomes a capture again. This changes decision 0015, which deleted it. A capture's due date lives in the same row, so converting it keeps the date.

Status changes are their own commands (`task.complete`, `task.cancel`, `task.reopen`, `task.set_status`), and each is also written to `planning.status_change` for later reviews.

## Alternatives

Relations (`part-of`) for membership: many-to-many and unordered. A plain description field: less work, but no history or drafts. Deriving the status history from events: events hold no values, so "the last change to Done" could not be answered.

## Consequences

Purge (M11) and export (M13) must cover `planning`. History shows text edits to a task under the note command names.
