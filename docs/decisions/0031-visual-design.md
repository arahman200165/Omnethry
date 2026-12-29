# 0031. Visual design

## Context

Before Phase C adds more screens, the look had to be settled: modern, dense and attractive, on both clients. The owner supplied mockups of the Today screen (desktop and phone, dark and light) and a logo.

## Decision

Both clients take their colour, spacing and type from `packages/design`. Surfaces stay dark-first neutral with blue for actions. Five hues (amber, violet, teal, coral, cyan) mark things apart: a project's hue is worked out from its ID, so the web and phone agree and nothing is stored. Commitments, projects and destinations are solid blocks of a hue with near-black text. A name or label is always there too, so colour never carries meaning alone.

Headings are Gabarito and text is Figtree, both under the SIL Open Font License, served by the host and built into the app, so nothing is fetched from elsewhere. Numerals are tabular. Buttons are pills, panels have large radii, and lists have thin separators.

The web has a slim rail with projects, a capture line in the header, and Today as a board whose details pane opens only when something is chosen. On the phone the capture button sits in the middle of the tab bar and still opens capture in one tap; "Add or plan" moved to the header. The day track's arithmetic is shared (`day.ts`).

This goes further than the PRD's "restrained per-module accents": the owner's mockups use strong blocks of colour, and they take precedence here.

The mockups also show routines, areas, a weekly review and a calendar. None of those exist yet, so they are not drawn. Their places hold what does exist: planned time over the next seven days, what is coming up, and the newest of the inbox.

## Alternatives

A colour chosen by the owner and stored on each project, which needs a schema change and can come later. One accent per module, as the PRD suggests, which tells projects apart no better than grey. System fonts, which would not look like the mockups.

## Consequences

Two projects can share a hue. The seven-day view reads Today seven times. The web's first bundle grew from 528 kB to 557 kB, over the 500 kB warning. M18's third-party notices must include both fonts.
