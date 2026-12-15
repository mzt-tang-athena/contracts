---
title: Quests and series get rows
created: 2026-12-15
priority: high
assignee: opencode
pr:
depends: [20261215-task-import-and-export]
---

## Spec
Pair ticket: monkey-tasks `20261214-tasks-read-from-the-db`. The
app's screens read quests and series. Both fail the row mapping now.

- A quest and a series are rows in the task table, as a deed is.
- `rowKinds` gains `quests` and `series`.
- A new `makes` column holds the kind a series spawns.
- Only a series has `makes`, and a series always has it.
- A quest needs a date `due`. A series has no `due`.
- A series note keeps its other properties in `extra`.
- Import maps both kinds. Export writes them back.
- Migration 2 adds the `makes` column to a database that has rows.
- Bump the package to 0.11.0. Do not tag.

## Acceptance
- [ ] A quest note and a series note map to rows and back, no loss
- [ ] A task's `series` link resolves to the series row id
- [ ] A change that breaks a kind rule is refused
- [ ] A database made before the column opens and gains it
- [ ] Import twice gives the same rows

## Outcome
(filled in before moving to done/)
