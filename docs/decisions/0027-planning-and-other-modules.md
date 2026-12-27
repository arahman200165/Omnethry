# 0027. How planning works with records and search

## Context

Modules may not reference each other or write each other's tables, but a task is a record that planning gives meaning to.

## Decision

`Kernel` carries narrow contracts without domain names: reading record headers, adding text to a record, deriving one record from another, a guard that can refuse archiving or trashing, what to do with a capture's chosen container and due date, and facets a module adds to the search index.

Clients read planning details from `planning`'s own endpoints and the rest from `GET /records/{id}`. Task lists and the board are searches: the index holds status, priority, dates, estimate and project, updated in the same transaction as the change, so one query engine serves lists, saved views and filters.

## Alternatives

Planning-owned list queries: they would need each record's title and lifecycle, which planning does not have, or a second copy of them kept by events.

## Consequences

Search results now carry a record's revision and facets. Adding the columns means the index is rebuilt once after upgrading. A small index holds the few projects, because every filtered search and task list looks them up.
