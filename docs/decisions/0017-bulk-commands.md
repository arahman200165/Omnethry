# 0017 One command for many records

**Context.** Bulk archive and defer cover up to 100 records, must report items changed elsewhere, and must be safe to retry and undo.

**Decision.** `record.bulk` is one command in one transaction. Each item carries the revision it was previewed at. An item that changed since is skipped and reported; the rest are applied. The receipt keeps each item's ID, outcome, revision and previous defer date, never content, so a repeat answers the same way. Undo is a second bulk command built from those results.

**Alternatives.** Sending 100 single commands needed no new pipeline, but a lost connection left half a batch and undo had to be pieced together by the client.
