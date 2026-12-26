---
title: A dropped push keeps the server's value
created: 2026-12-26
priority: high
assignee: work-laptop
pr:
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

- [ ] After a drop of a pushed change, the cell takes the server's
  value, whichever node wrote it.
- [ ] A test runs the path above and fails before the fix.
- [ ] The ADR amendment records the chosen fix.

## Outcome
