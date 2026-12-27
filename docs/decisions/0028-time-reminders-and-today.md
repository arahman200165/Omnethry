# 0028. Times of day, reminders and Today

## Context

M10 adds the first times of day. The PRD asks for UTC instants kept with their zone and the chosen reading of an ambiguous time, a due queue that works without notification permission, and Android notifications, while the phone only reaches the host on the home network.

## Decision

A task keeps one due date, optionally with a time, its IANA zone and the instant it was read as. The host resolves times: a skipped time is refused with the next one offered, a repeated time means the first unless the second is asked for. A reminder is either at a set time or a number of days and minutes before the due date. Days are calendar days on the clock; a date with no time counts from 09:00 in the owner's zone, so it follows a change of zone and a timed deadline does not.

Planning owns commitments, working hours and reminders. Nothing fires on the host: the queue is a query over the clock, so completion, trash and a moved deadline need no cancelling. Records tells planning, through a `Kernel` contract, when a record comes back from the archive or trash, so that what fired meanwhile stays dealt with. Dismiss and snooze name the time they answer instead of a revision.

A paired phone copies only reminder IDs and times and sets its own alarms with a small Kotlin module. The host remains the authority on when; the phone only rings. Alarms are exact where the owner allows it and otherwise inexact, and are set again after a restart. The phone syncs while the app is open and in the background task, at most every 15 minutes.

## Alternatives

Jobs that fire at the due time, cancelled or rescheduled by events: the job table cannot cancel, and each cause of change would need its own path. `expo-notifications`: it adds Firebase to the build for what two receivers do.

## Consequences

Reading the queue works out every reminder, which is cheap at one owner's scale. A phone that has not synced can ring for something finished elsewhere, and a closed one can miss a reminder set on the computer only minutes ahead. Purge (M11) and export (M13) must cover the three new tables.
