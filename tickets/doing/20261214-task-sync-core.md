---
title: Schemas get the sync core over a database port
created: 2026-12-14
priority: high
assignee: omp
pr:
depends: [20261214-task-row-schemas]
---

## Spec
Port the spike's merge rules to TypeScript in `packages/schemas`, so the
app and the athena server run one copy.

- A narrow `Db` port: `run`, `get`, `all`, `transaction`. The
  `node:sqlite` driver lives behind `./sqlite`, not the main entry.
- DDL and migrations for the task, list, clock and log tables, plus
  the central change feed.
- `applyCell`: a change wins when its stamp is later. Enforce the
  cross-column rules the change schema cannot, as a pure function.
- `writeCells`: one transaction, one stamp per cell.
- The clock never goes back and moves past any stamp it sees.
- A guard refuses a stamp more than a day ahead of the wall clock.
- A clock offset learns the gap to athena's clock from each sync
  response and persists. Stamps use the corrected time.
- Wire batch schemas for push and pull.
- The next repeat row id derives from the task id and the next due.
- Tests run on `node:sqlite`, with the seven merge scenarios, the kill
  test, replay idempotence, the guard and the offset.

## Acceptance
- [ ] The seven merge scenarios pass as unit tests
- [ ] A killed write leaves both rows or neither, in a test
- [ ] A replayed push and pull change nothing, in a test
- [ ] A stamp a day ahead fails the guard
- [ ] A sync response sets the offset, and the client keeps it
- [ ] A client 10 minutes slow still loses no later edit, in a test

## Outcome
(filled in before moving to done/)
