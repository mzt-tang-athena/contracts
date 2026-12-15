---
title: Schemas get the sync core over a database port
created: 2026-12-14
priority: high
assignee: omp
pr: 34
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
- [x] The seven merge scenarios pass as unit tests
- [x] A killed write leaves both rows or neither, in a test
- [x] A replayed push and pull change nothing, in a test
- [x] A stamp a day ahead fails the guard
- [x] A sync response sets the offset, and the client keeps it
- [x] A client 10 minutes slow still loses no later edit, in a test

## Outcome
Contracts PR 34 ships the sync core in `@mzt-tang-athena/schemas`
0.9.0.

- `Db` port, DDL and migrations for task, list, clock and log tables,
  plus the central change feed.
- `applyCell`, `writeCells`, `tickTask`, `untickTask`, `nextRepeatId`
  and the pure `cellRuleError` cross-column rules. A tick takes the
  caller's parent and successor cells. It does not compute them.
- `Clock` with the one-day guard over the corrected clock and the
  offset learned from sync `now`, kept in `meta`.
- Push and pull wire schemas. Local and central helpers:
  `pendingChanges`, `markPushed`, `applyPushResponse`, `applyPull`,
  `recordPush`, `centralChangesSince` and `compactChanges`.
- `openSqlite` behind the `./sqlite` export.
- `TaskRow` is a discriminated union on `kind`. README install
  example updated. Live-vault test fails on a quest or series.
- Tests on `node:sqlite`: seven merge scenarios, kill test, replay,
  guard, offset, slow clock, tick and untick with caller cells, the
  untick stamp guard, and a link before its target.
- ADR `20261214-task-sync-core` records the guard, offset, tick and
  untick rules, and the offline untick limit.

Next tickets: `task-import-and-export` reuses `taskRowFromNote` and
`writeCells`. `athena-tasks-server` reuses `openSqlite`, `migrateCentral`,
`recordPush`, `centralChangesSince`, `compactChanges` and the wire schemas.
