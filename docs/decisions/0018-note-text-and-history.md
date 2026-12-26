# 0018 Note text, its version and its history

**Context.** Autosave sends many small changes. Tagging, archiving or linking a note must not collide with typing, history must stay readable, and two editors must never overwrite each other.

**Decision.** A note's text lives in `records.note`, owned by `records`, with its own version counter. `note.save` states the version it was written against; the record's revision does not matter to it. Command receipts return the new content version. History keeps the previous text when a different editor saves, when an editing session passes ten minutes, or on restore. **Save version** keeps and names the current text. The runtime role cannot rewrite a kept version, only name or pin it. Turning a note back into a capture hides its text and keeps it. Text is limited to 100,000 characters.

**Alternatives.** Using the record revision made any tag change a text collision. Keeping every autosave filled history with half-typed sentences. A collaborative merge (CRDT) was far more than one owner needs.

**Consequences.** Nothing is removed yet; M11 adds the 90-day cleanup of unpinned versions the PRD asks for. A host restore changes the epoch, so a draft from before it opens as a collision.
