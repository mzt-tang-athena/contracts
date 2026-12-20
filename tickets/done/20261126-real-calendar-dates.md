---
title: Dates reject days that are not on the calendar
created: 2026-11-26
priority: low
assignee: work-laptop
pr: 38
depends: []
---

## Spec

`dateOrDatetime`, `isoDate` and `isoDatetime` check the shape of a date,
not the calendar. `created: 2026-02-30` parses. `journalFileName` does
check the calendar and rejects `2026-02-30.md`, so a note and its own
journal file disagree.

Make every date value check its calendar day, the way `journalFileName`
does. Keep the accepted forms and the error messages. Move the check
into one helper and use it everywhere.

Found while building `vault-check`, ticket `20261126-vault-check-cli`.
Consumers get a strict check, so this is a minor version.

## Acceptance

- [x] `2026-02-30`, `2026-13-01` and `2025-02-29` fail every date schema.
- [x] `2024-02-29`, `2026-11-26` and `2026-11-26T15:00` pass.
- [x] `journalFileName` behaves as before.

## Outcome
Ships `@mzt-tang-athena/schemas` 0.12.0, untagged until the orchestrator
tags it. PR 38.

- `isCalendarDay` in `vocabulary.ts` is the one calendar check.
  `isoDate`, `dateOrDatetime`, `isoDatetime`, the required work dates
  and `journalFileName` all use it.
- A day off the calendar gets the schema's existing shape message. A
  malformed value still gets one issue, because the shape check aborts.
- `journalFileName` keeps its messages and its issue counts. One change:
  the old check went through `Date.UTC`, which reads years 0000 to 0099
  as 1900 to 1999, so it refused every such name. The new check counts
  days per month by the leap year rule, so `0004-02-29.md` now passes.
  No real vault has such a name.
- Times are still checked by shape only, so `T25:00` passes. The ticket
  asked for the calendar day.
- A task or list row stored earlier with an off-calendar date now fails
  `readTaskRow` and `readListRow`. The README says to check stored
  dates before a consumer upgrades.
