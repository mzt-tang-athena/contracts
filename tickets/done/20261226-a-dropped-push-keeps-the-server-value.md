---
title: A dropped push keeps the server's value
created: 2026-12-26
priority: high
assignee: work-laptop
pr: 50
depends: []
---

## Spec

Found in the laptop review of monkey-tasks #382, which moves the
app to schemas 0.13.0.

`dropRejected` on a change the server refused can blank the cell
for good. It clears the local cell and its stamp, then clears the
cursor so the next pull takes the server's value. But
`centralChangesSince` leaves out every change of the caller's node.
When the server's value came from this same node, the full pull
never sends it. The phone then holds `null` while the server holds
the earlier value, and later syncs never repair it.

The path, on one node:

1. The phone sets `due` to `2027-01-01` and pushes. The server
   takes it.
2. The phone sets `due` to `2027-02-02`. The server refuses it, and
   the phone parks it.
3. The user drops it. The phone's `due` becomes `null` and the
   cursor clears.
4. The next pull leaves out the phone's own `2027-01-01`. The phone
   keeps `null`.

The repro runs the published 0.13.0 core on Node 26:

```js
import * as core from "@mzt-tang-athena/schemas";
import { openSqlite } from "@mzt-tang-athena/schemas/sqlite";

const central = openSqlite(":memory:");
core.migrateCentral(central);
const phone = openSqlite(":memory:");
const clock = new core.Clock(phone, "phone-aaaaaaaa");
const ROW = "a1".repeat(10);
const sync = (refuse = () => false) => {
  const sent = core.pendingChanges(phone);
  const result = core.recordPush(central, sent.filter((c) => !refuse(c)));
  const rejected = sent.filter(refuse)
    .map((change) => ({ change, reason: "rule", message: "refused" }));
  core.applyPushResponse(phone, clock,
    { accepted: result.accepted, seq: result.seq, now: Date.now(), rejected }, sent);
  const cursor = Number(phone.get("SELECT v FROM meta WHERE k='cursor'")?.v ?? 0);
  core.applyPull(phone, clock,
    { ...core.centralChangesSince(central, cursor, clock.node), now: Date.now() });
};
core.writeCells(phone, clock, "tasks", ROW,
  { kind: "tasks", name: "Pay rent", created: "2027-01-01", due: "2027-01-01" });
sync();
core.writeCells(phone, clock, "tasks", ROW, { due: "2027-02-02" });
sync((change) => change.column === "due");
core.dropRejected(phone, core.rejectedChanges(phone)[0].id);
sync();
sync();
console.log(central.get("SELECT due FROM tasks WHERE id=?", ROW),
  phone.get("SELECT due FROM tasks WHERE id=?", ROW));
```

It prints the server's `due` as `2027-01-01` and the phone's as
`null`. When another
device wrote the earlier value, it comes back as it should.

A fix must give the dropped cell back the server's value even when
this node wrote it. Some options are a pull that includes the
caller's own node after a drop, or a pull from zero under a
throwaway node id. Record the choice as an amendment to ADR
`20261224-one-bad-change-never-blocks-sync`.

athena's tasks server moves to 0.13.0 only after this lands. Before
then no server names a refused change, so no phone parks a pushed
one.

## Acceptance

- [x] After a drop of a pushed change, the cell takes the server's
  value, whichever node wrote it.
- [x] A test runs the path above and fails before the fix.
- [x] The ADR amendment records the chosen fix.

## Outcome

The device now keeps the server's value for each cell in a new
`acked` table. A push ack and every pulled change the device takes
fill it, stale pulls too. `dropRejected` restores the cell from it and
no longer clears the cursor, so a drop costs no pull. It also tries
the row's refused pull changes again. A dropped pull change lands as
soon as its row allows it. A retry and a drop both keep an unsent edit
in its cell. Migration v4
seeds the table from pushed log rows and clears the cursor once.
Schemas moves to 0.13.1. The ADR amendment records why the two pull
options lost: each still costs a full pull per drop, and one needs a
wire change.

The ticket's test fails at main and passes with the fix. The ticket's
own repro prints `2027-01-01` for both the server and the phone.
`settle-convergence.test.ts` runs 300 seeded pairs of devices that
drop and retry changes over lost replies. Two causes of divergence
need no drop or retry, and have their own ticket:
`20261226-a-pull-takes-what-the-server-holds`.
athena's tasks server moves to 0.13.1 only after an app release with
this fix reaches the phone.
