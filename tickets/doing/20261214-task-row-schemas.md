---
title: Task and list row schemas and the change record
created: 2026-12-14
priority: high
assignee: omp
pr:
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
- [ ] Row and change schemas ship with tests
- [ ] 107 live notes map to rows with no loss, in a test
- [ ] `VOCABULARY.md` maps each column to its property
- [ ] ADR written

## Outcome
(filled in before moving to done/)
