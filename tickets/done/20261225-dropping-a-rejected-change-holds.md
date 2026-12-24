---
title: Dropping a rejected change holds
created: 2026-12-25
priority: high
assignee: work-laptop
pr: 48
depends: []
---

## Spec

The laptop review of PR #47 found three gaps in the sync core's
rejected list, in `packages/schemas/src/sync.ts` and
`packages/schemas/src/wire.ts`. Schemas 0.13.0 is not tagged yet, so
close them before the operator tags `v0.13.0`.

- **No test proves a drop clears the cursor.** `dropRejected` clears
  the cursor after a push-source drop, so the next pull gives the cell
  the server's value. Removing that line still passes every test,
  because the one drop test runs on a device that never pulled.
- **A dropped pull change comes back.** Dropping a pull-source change
  deletes its row and remembers nothing. A later push-source drop
  clears the cursor, and the full pull that follows delivers the same
  bad change again. `applyPull` parks it again, and the user sees a
  change they already dropped.
- **A push reply may not name a rejection's change.** In `rejection`,
  `change` is `z.unknown()`. A reply with no `change` key fails only
  through zod's own "expected nonoptional" check. A `change` of `null`,
  or an object with no stamp, table, row or column, parses. The client
  cannot match that rejection to a change it sent, so it marks the
  refused change pushed and the edit never reaches the server.

Keep the drop's meaning for the cell: a push-source drop still gives
the cell back the server's value. If the local schema changes, extend
migration v3 in place, since v3 is not published either.

## Acceptance

- [x] A test fails when `dropRejected` keeps the cursor after a push-source drop.
- [x] A pull change the user dropped is not parked again after a full pull.
- [x] A push-source drop still gives the cell the server's value.
- [x] A push reply whose rejection names no change fails to parse at the wire boundary, with an error that names the field.
- [x] Each fix has a test that fails without it.

## Outcome

PR #48. Dropping a pull change now keeps a tombstone keyed by the
change's stamp, table, row and column in a new `dropped` table.
`migrate` makes it on every run, outside the version gate, so a dev db
on an earlier v3 repairs itself. `applyPull` never parks a tombstoned change
again, and still applies it once the row allows it. A push reply
rejection must name its change by stamp, table, row and column, or the
reply fails to parse at `rejected.N.change`. A reply that rejects a
change the client did not send throws `UnsentRejectionError` and
leaves the batch pending. A new test drops a
push-source change on a device that has pulled, so it fails without the
cursor clear. ADR `20261224-one-bad-change-never-blocks-sync` has a
dated amendment.
