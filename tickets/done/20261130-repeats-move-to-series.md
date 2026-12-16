---
title: Repeating tasks and quests move onto series notes
created: 2026-11-30
priority: low
assignee:
pr: 37
depends: [20261130-work-kinds]
---

## Spec

Phase 2 of ADR `20261130-work-notes-name-their-kind`.

A repeating task or quest becomes a series note with `makes` and
`recurrence`. Each dated occurrence links to it with `series`. The
`recurrence previous` property retires.

- Decide how a series stores reminders: as an offset from `due`,
  or as times of day. Write it in the ADR's amendment.
- Decide when a dated note gets written: ahead of time, or on the
  first tick or edit. A skipped quest should leave no note.
- Keep reading `recurrence previous` until the vault holds none.
- Record the result as a dated amendment to the ADR.

This ticket owns the schema only. Monkey-tasks ticket
`20261130-app-repeats-on-series`, from monkey-tasks#212, moves the
11 repeating task notes.

## Decision

- A series is a parent row with a rule, as repeats-on-the-db does. Close as superseded by monkey-tasks/20261214-repeats-on-the-db. (2026-12-16)

## Acceptance

- [ ] A series note with a rule passes, and its dated notes link back.
- [ ] A note with `recurrence previous` still reads.
- [ ] The ADR carries the phase 2 amendment.

## Outcome

Superseded by monkey-tasks/20261214-repeats-on-the-db. No series notes will be written.
