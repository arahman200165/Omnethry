# 0024 Uploads outside the command pipeline

## Context

Decision 0007 sends every change through `POST /api/v1/commands`, with a short list of exceptions. The PRD gives uploads their own endpoints, and a 4 MiB body cannot be a command.

## Decision

`POST /uploads`, `PUT /uploads/{id}/parts/{n}` and `POST /uploads/{id}/complete` are exceptions. Each needs `If-Omnethry-Epoch`, the usual session or device credential, and antiforgery for a browser; reserve and complete recheck the credential inside their transaction.

They are safe to repeat without receipts. Reserving returns the upload that exists and the parts it has. A part sent again with the same bytes is accepted and with other bytes refused. Completing a finished upload answers not found, and reserving again says the file is ready.

What a record has is still only changed by commands (`attachment.add`, `remove`, `restore`, `discard`), with receipts and history. Uploads change only whether a declared file has its bytes.

## Consequences

Completion records no history entry; the addition that declared the file does.
