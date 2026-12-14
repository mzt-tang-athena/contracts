---
title: Task and list row schemas and the change record
created: 2026-12-14
priority: high
assignee: omp
pr: 33
depends: []
---

## Spec
monkey-tasks ADR `20261214-tasks-live-in-sqlite` moves tasks, lists and
deeds into SQLite, synced to athena. The app and athena need one row
shape. The monkey-tasks ticket is `20261214-contracts-task-rows`.

In `packages/schemas`:

- `taskRow` and `listRow`. A deed is a task row with a status.
- The `change` record: stamp, table, row, column, value, node.
- The stamp format and its compare rule.
- The note to row mapping the spike used, and its inverse.
- `VOCABULARY.md` maps each column to its vault property.
- An ADR for the row shape and the stamp rule.

## Acceptance
- [x] Row and change schemas ship with tests
- [x] 107 live notes map to rows with no loss, in a test
- [x] `VOCABULARY.md` maps each column to its property
- [x] ADR written

## Outcome
The shapes ship in `@mzt-tang-athena/schemas` 0.8.0. Tag it after
the merge.

- The live vault maps with 0 failures: 46 tasks, 61 deeds, 1 list.
- Column names differ from the spike's: `sort_order`, `list_id`,
  `previous_id`, `blocked_by_ids`, `after_ids`, `series_id`.
- Link columns hold row ids. The spike held names for three of them.
- `deleted` is a JSON boolean. The store may keep 0 and 1.
- A change carries its value as JSON, not as a JSON string.
- Next, the sync core owns the clock, the wire batch and row ids.
  A repeat's next row needs an id from the task id and the due day.
