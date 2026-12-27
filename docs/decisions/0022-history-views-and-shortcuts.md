# 0022 History, saved views and shortcuts

**Context.** The owner wants a readable timeline, saved views with a full builder, and changeable keys.

**Decision.** Events now keep the action asked for, the kind of record and the IDs it referred to, never old or new values. Titles are looked up when history is read, so a restricted or trashed record shows no title. Saves of one note from one device within 30 minutes read as one entry. Device names are kept after a device is removed. A saved view holds its query, filters, sort, grouping, columns and pinned IDs, and is opened by its own ID; it never holds the choice to include restricted records. A view that refers to something gone says so and shows nothing rather than more than was asked. Shortcut changes are stored on the host as differences from the defaults. Addresses, links and `omnethry://` links hold IDs only; queries go in request bodies.

**Alternatives.** Keeping old values would make history a second copy of the content that purge has to find. Keys kept per browser would have to be set again on each.

**Consequences.** Changes made before this milestone read generically and are left out when filtering by action or kind. All browsers show as one device. Purge (M13) and export (M11) must cover views, history and shortcuts.
