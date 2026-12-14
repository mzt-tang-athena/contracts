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

- **Guard.** A stamp more than a day ahead of the wall clock fails.
  `Clock.seen` and a push both check it.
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

## Consequences

- A client with a 10 minute slow clock wins its later edit after one
  sync.
- A stamp a day ahead fails at the receiver and at the push.
- The offset and the cursor live in `meta`, so a restart keeps them.
- A link column may point at a row that arrives later. The apply step
  allows it.
- A bad cross-column change fails the whole push or pull transaction.
  The sender must fix its data.
