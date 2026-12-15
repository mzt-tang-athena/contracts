---
title: Quests and series get rows
created: 2026-12-15
priority: high
assignee: opencode
pr: 36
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
- [x] A quest note and a series note map to rows and back, no loss
- [x] A task's `series` link resolves to the series row id
- [x] A change that breaks a kind rule is refused
- [x] A database made before the column opens and gains it
- [x] Import twice gives the same rows

## Outcome
Ships `@mzt-tang-athena/schemas` 0.11.0, untagged until the orchestrator
tags it. Pair ticket: monkey-tasks `20261214-tasks-read-from-the-db`.

- `rowKinds` gains `quests` and `series`. A new `makes` column holds
  the kind a series spawns.
- The row union refuses a quest with no `due`, a series with no
  `makes`, a series with a `due`, and `makes` on any other kind.
- `cellRuleError` guards `makes` and `due` for a single cell write: a
  quest keeps its `due`, a series has none.
- A series row fills `title`, `created`, `recurrence`, `makes` and
  `completed`. The app ticks a series, so the column owns `completed`.
  `list`, `reminders` and `alert weight` stay in `extra`, because the
  editor hides them for a series. Export never lets `extra` override a
  column the kind owns.
- Import maps both kinds. A task's `series` link resolves to the
  series row. Export writes both under `Tasks/`.
- Migration 2 adds the column. A test opens a version 1 database.
- `ImportPlan` loses `skipped`. athena-infra `jobs.mjs` reads
  `report.skipped.length` and must drop it when it pins 0.11.0.
- The live vault round trip still passes with no loss.
