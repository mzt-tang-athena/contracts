# One bad change never blocks sync

- **Status:** accepted
- **Date:** 2026-12-24
- **Amends:** 20261214-task-sync-core

## Context

The sync core applied a whole push or pull batch in one transaction.
One change it could not take threw, and the batch rolled back. The
cursor did not move. The client then sent or fetched the same
batch again, and failed the same way.

Three things threw:

- `applyCell` refused a change that broke a cell rule.
- The change schema refused an unknown column or a bad value.
- The guard refused a stamp more than a day ahead.

A clock that ran ahead also never healed. Each unpushed change kept
its first stamp, and `Clock.tick` kept the largest time it had issued.
Fixing the phone clock did not help.

## Decision

The core judges each change on its own. A change it cannot take goes
to a rejected list with a reason, and the rest land.

- **Reasons.** `ahead` is a stamp past the guard. `rule` is a broken
  cell rule. `schema` is a change the change schema refuses.
- **Batch order.** A change that breaks a rule may pass once a later
  change in its batch lands. A compacted feed can send a deed's
  `status` before its `kind`. The core tries each `rule` refusal again
  until a pass lands nothing new.
- **Push.** `recordPush` stores and applies each good change. It names
  the rest in `rejected`, with the change, the reason and a message.
  A rejected change never enters the feed.
- **Pull.** `applyPull` applies each good change and keeps the rest in
  the local `rejected` table. The cursor moves to the batch's `seq`.
  The clock still moves past a kept change's stamp, so a later local
  edit orders after it.
- **Restamp an `ahead` change.** The edit is right and only its stamp
  is wrong. Each push and pull reply teaches the client the offset.
  When the clock's last stamp is past the guard, the core rewinds it.
  It goes back to the later of the corrected wall clock and the newest
  stamp it knows within the guard. Each unpushed change past the guard
  then gets a fresh stamp, in its old order. Its cell takes the new
  stamp.
- **Park any other change.** A `rule` or `schema` refusal comes from
  the data, so a new stamp fails the same way. The core moves the
  change from the log to the `rejected` table. The user can retry it
  with `retryRejected`, which sends it again with its first stamp. Or
  the user can give it up with `dropRejected`. That clears the local
  cell and its stamp when the cell still holds the change. It also
  clears the cursor, so the next pull takes the server's value.
- **Wire.** `pushRequest` and `pullResponse` carry each change as a
  plain value, and the core parses each one. `pushResponse` gains
  `rejected`, empty by default. `recordPush` leaves out an empty
  `rejected`.

### Options we rejected

- **Restamp every rejected change.** A refused rule or column fails
  again with any stamp, and the client would send it forever.
- **Park an `ahead` change for the user.** The core can fix the stamp
  itself, and the user has nothing to decide.
- **Keep a refused change in the log.** A push sends the oldest 500
  changes first. 500 refused changes would hold back every newer one.
- **A new wire version.** Today's apps parse a push reply strictly, so
  any new field breaks them. Leaving out an empty `rejected` keeps a
  clean reply in the old shape. A version field would be a new field
  too.
- **Drop a refused change.** The user would lose an edit and never
  know.

## Consequences

- One bad change costs only itself. The rest of its batch lands, and
  the cursor moves on.
- A phone whose clock ran ahead heals at its next sync, even before
  the user fixes the clock.
- The wire stays compatible. An app on 0.12.0 or older reads a clean
  push reply as before. Its push with a bad change still fails, as it
  did before, but the server keeps that push's good changes.
- A parked change stays in its local cell until the user settles it.
  The server never took it, so the devices differ on that cell until
  then. A dropped change costs one full pull.
- athena moves to 0.13.0 before the app does. An app on 0.13.0 that
  talks to an older server still loses a push with a `rule` or
  `schema` change. Its pull still restamps an `ahead` change.
- A retried change keeps its first stamp, so a newer edit on the
  server still wins over it.
- A kept pull waits for a retry. An app that learns a new column can
  retry its kept pulls.
- `applyPull` returns `{ applied, rejected }` instead of a count, and
  `recordPush` takes changes it has not parsed. Callers move with
  schemas 0.13.0.
- A stamp less than a day ahead still passes the guard. It wins over
  later edits until real time catches up, as before.

## Amendment, 2026-12-25: a dropped change stays dropped

A dropped pull change came back. A push-source drop clears the cursor.
The full pull that follows delivers every change again, the dropped
one too. `applyPull` refused it again and parked it again.

- **Tombstone.** Dropping a pull change keeps its identity in a local
  `dropped` table: its stamp, table, row and column. For a change with
  no such identity, the table keeps its JSON text. `applyPull` never parks a
  change it finds there, and leaves it out of `rejected` in its result.
- **The cell still follows the server.** The tombstone stops only the
  park. A dropped change that a later pull can apply lands, as any
  other server change does. The user gave up waiting on it. The server
  holds it, so taking it brings the device back in line.
- **`migrate` makes the table on every run.** Schemas 0.13.0 was not
  published, so no v4 exists. `migrate` runs `CREATE TABLE IF NOT
  EXISTS dropped` outside the version gate. A dev db that ran an
  earlier build of v3 gains the table on its next open.
- **A push reply names each refused change.** Each entry in
  `rejected` carries the change it refused, with a string stamp,
  table, row and column. A reply that breaks this fails to parse.
- **A push reply rejects only changes the client sent.** A rejection
  that matches none of the sent batch makes `applyPushResponse` throw
  `UnsentRejectionError` before it writes anything. The batch stays
  pending. A server that keeps naming a stranger change holds back the
  push, and the error says why. Marking the batch pushed would lose
  the refused edit with nothing for the user to act on.

Options we rejected:

- **Keep the parked row and flag it dropped.** The `rejected` table
  keys a change by its JSON text, which a newer server may write in
  another order. A tombstone keyed by identity does not depend on it.
- **Never apply a dropped change.** The device would differ from the
  server on that cell for good, with nothing left to show the user.

## Amendment, 2026-12-26: a dropped push takes the server's value back

A dropped push could blank its cell for good. `dropRejected` cleared
the cell and its stamp, then cleared the cursor so the next pull would
bring the server's value. A pull leaves out the caller's own node. When
the server's value came from this device, no pull ever sent it, and the
cell kept `null`.

The device never kept the server's value for a cell it edited. It
leaned on the feed to send it again. The fix keeps that value on the
device.

- **The `acked` table.** For each cell it holds the newest change the
  server has acknowledged and the device has taken. A push ack writes
  each accepted change. A pull writes each change the device takes,
  including one older than the cell's local edit. A stamp only moves
  forward, so a replayed reply changes nothing.
- **A drop restores from `acked`.** When the cell still holds the
  dropped change, it takes the `acked` change, value and stamp. With no
  `acked` change, the cell clears as before. The cursor does not move,
  so a drop costs no pull.
- **An unsent edit stays in its cell.** A drop takes the newest of the
  `acked` change and the edits still in the log. A retry writes its
  edit back to the cell before it sends it. Without both, two parked
  edits of one cell could end with the server on one and the device on
  the other. A retry that the row now refuses stays parked, with the
  new reason.
- **The row's kept pull changes try again.** A restored row may now
  pass a cell rule that refused a pulled change. The drop judges each
  `rule` change of that row again, from `rejected` and from `dropped`.
  One that passes lands and leaves its table. The full pull after a
  drop used to do this. The 2026-12-25 promise that the cell still
  follows the server rests on it. For this, `dropped` now keeps the
  change and its reason, not only its key.
- **A dropped pull change lands when its row allows it.** The user has
  nothing left to press for it. The core judges it again on the drop,
  and after each edit, pull and retry. A parked one still waits for the
  user, except when a dropped push gives its row back.
- **An unreadable old entry never blocks a drop.** A later schema may
  refuse a change an older one kept. A kept pull change like that stays
  where it is, and a parked one stays in the user's list. An `acked`
  value like that goes back to its cell unread, since the server still
  holds it.
- **Migration v4 fills the table.** It seeds `acked` from the pushed
  rows of the local log, the newest per cell. It clears the cursor once,
  so the next full pull fills the rest. It adds `change` and `reason`
  to `dropped`. A drop from 0.13.0 has neither, and that full pull
  fills them in. The registry already holds schemas 0.13.0, which is
  why this is a real migration and not a repair.
- **Upgrade order.** This fix ships in schemas 0.13.1. The app adopts
  it and ships a release to the phone. Only then does athena's tasks
  server move to 0.13.1. Until athena names a refused change, no phone
  parks a pushed one. The order in Consequences had athena move first.
  This one replaces it.

Options we rejected:

- **A pull that includes the caller's own node after a drop.** It needs
  a new pull field, so athena must upgrade with the app. Each drop
  still costs a full pull.
- **A pull from zero under a throwaway node id.** Each drop costs a
  full pull, and the app builds its pull URL from the clock's node.
- **Restore this device's value from the log and keep the cursor
  clear.** It covers both writers, but each drop still costs a full
  pull.

Consequences:

- A drop settles at once, offline too. The next pull only adds newer
  changes.
- `acked` holds a copy of each synced cell. The device stores about
  twice the cell data.
- A pulled change the device refuses never enters `acked`. A drop on
  such a cell gives back the older value the device took. The same
  drop then lands the refused change, when the row now passes its rule.
- The first sync after the upgrade is a full pull.
