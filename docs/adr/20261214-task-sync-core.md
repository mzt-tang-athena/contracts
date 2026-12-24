# Task sync core over a database port

- **Status:** accepted
- **Date:** 2026-12-14
- **Amends:** 20261214-task-row-shape

## Context

The app and the athena server merge the same rows. Both need one
copy of the merge rule, the clock and the SQL tables. The spike
proved the rule on two clients and a server. It left two clock gaps:
a device that runs far ahead, and a device whose clock lags.

## Decision

`packages/schemas` owns the sync core. The app and athena pass it a
small Db port with `run`, `get`, `all` and `transaction`. The
`node:sqlite` driver sits behind `./sqlite`. The main entry stays
free of Node modules.

- **Guard.** A stamp more than a day ahead of the corrected wall
  clock fails. `Clock.seen` uses wall time plus the offset. A push
  checks against the server clock.
- **Offset.** Each push and pull reply carries the server's clock in
  `now`. The client stores `now` minus its wall clock as an offset.
  Stamps use wall time plus that offset.
- **Cross-column rules.** A cell obeys the row rules the schema
  cannot see. A row keeps its kind. Only a deed has a status, and
  a deed keeps one. A refused change rolls back its transaction.
- **Storage.** Column names match the contract. Arrays and objects
  store as JSON text. `deleted` stores as 0 or 1.
- **Next repeat id.** The id is the first 20 hex digits of SHA-1 of
  `next|<task id>|<next due>`. It needs no Node crypto module.
- **Next repeat.** The core never computes a repeat's fields. The
  caller passes the parent's cells and the successor's cells to
  `tickTask`. The caller owns the app's rules for reminders,
  recurrence, kind, status and a quest's moved due. The core owns one
  transaction, the id, the keep rule and the row-rule check.
- **Tick.** The id comes from the task id and the next due. An
  existing successor stays untouched, so a replay does not overwrite an
  edit. A tombstoned successor comes back with the caller's cells.
  A change the row rules refuse rolls the whole tick back.
- **Untick.** The caller passes the parent's cells, such as a deed's
  status. The core tombstones the successor in the same transaction
  when no successor cell has a stamp after the tick's `completed`
  cell. It compares stamps, never values. An edit that writes the
  same value still keeps the successor.
- **Push count.** `accepted` counts the changes stored in the feed.
  A replayed push stores none, so it returns zero.
- **Wire batch.** `pushRequest`, `pushResponse`, `pullRequest` and
  `pullResponse` are Zod schemas in the same package.

### Options we rejected

- **No guard.** One bad clock moves every later stamp and wins every
  conflict.
- **A short guard such as five minutes.** A wrong phone clock is a
  real case. A day covers skew and stops a far-future stamp.
- **A fixed skew cap like Evolu.** The operator saw a 10 minute lag.
  A measured gap at sync fixes any lag.
- **A random id for the next repeat.** Two devices that tick one due
  day would make two rows.
- **Compute the next repeat in the core.** It needs the app's
  recurrence, quest and month-end rules, and a second copy drifts.
  The first draft did this and got those rules wrong.
- **Compare the successor's values with the parent.** An edit back to
  the old value would look untouched. Stamps show every write.

## Consequences

- A client with a 10 minute slow clock wins its later edit after one
  sync.
- A stamp a day ahead fails at the receiver and at the push.
- The offset and the cursor live in `meta`, so a restart keeps them.
- A link column may point at a row that arrives later. The apply step
  allows it.
- A bad cross-column change fails the whole push or pull transaction.
  The sender must fix its data.
- The app's ticket `repeats-on-the-db` supplies the successor cells
  from the app's spawn rules. Until then the core and the app's rules
  are separate copies.

### Known limit

- One device unticks offline while another edits the successor later.
  The untick checks only the stamps on its own device, so it
  tombstones the row. The edit stays in the feed and the row stays
  hidden. The general rule holds: a tombstone hides the row whatever
  edits follow.

## Amendment, 2026-12-15: imported repeats

The import gives an imported next occurrence the id `nextRepeatId` would
give it, so untick and a second tick find it. ADR `20261215-import-row-ids`
holds the rule.

## Amendment, 2026-12-24: one bad change

A refused change no longer fails its whole push or pull. The core
rejects that change alone, with a reason, and the rest land. A refused
local write through `writeCells`, `tickTask` or `untickTask` still
rolls back its transaction. ADR `20261224-one-bad-change-never-blocks-sync`
holds the rule.
