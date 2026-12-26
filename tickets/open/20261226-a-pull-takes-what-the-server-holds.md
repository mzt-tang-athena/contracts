---
title: A pull takes what the server holds
created: 2026-12-26
priority: normal
assignee:
pr:
depends: []
---

## Spec

A device judges each pulled change against its own row. The server has
already taken that change. When the local row differs, the device can
refuse the server's value for good, and the two never agree again.

A randomised check of two devices found two causes. Neither needs a
drop or a retry. Schemas 0.13.0 has both, and 0.13.1 keeps them.

**1. The server takes `status: null` before it knows the kind.** The
rule "a deed needs a status" cannot fire on a row with no kind. The
`kind` lands next, and the server then holds a deed with no status.

**2. Two devices give one row two kinds.** The server keeps the newer
`kind` and stores the older one as stale. The older device refuses the
newer `kind`, because its row already has one. New rows get random ids,
so this needs two devices to create the same id.

The repro for cause 1, on Node 26:

```js
import * as core from "@mzt-tang-athena/schemas";
import { openSqlite } from "@mzt-tang-athena/schemas/sqlite";

const server = openSqlite(":memory:");
core.migrateCentral(server);
const device = (node) => {
  const db = openSqlite(":memory:");
  return { db, clock: new core.Clock(db, node) };
};
const desk = device("desk-aaaaaaaa");
const phone = device("phone-bbbbbbbb");
const row = "a1".repeat(10);
const sync = ({ db, clock }) => {
  const sent = core.pendingChanges(db);
  const { accepted, seq, rejected = [] } = core.recordPush(server, sent);
  core.applyPushResponse(db, clock, { accepted, seq, now: Date.now(), rejected }, sent);
  const since = Number(db.get("SELECT v FROM meta WHERE k='cursor'")?.v ?? 0);
  const feed = core.centralChangesSince(server, since, clock.node);
  core.applyPull(db, clock, { ...feed, now: Date.now() });
};
core.writeCells(desk.db, desk.clock, "tasks", row, { kind: "deeds", status: "active" });
await new Promise((done) => setTimeout(done, 5));
core.writeCells(phone.db, phone.clock, "tasks", row, { status: null });
for (const next of [phone, desk, phone, desk]) sync(next);
for (const db of [server, phone.db, desk.db]) {
  console.log(db.get("SELECT kind,status FROM tasks WHERE id=?", row));
}
```

The server and the phone print `status: null`. The desk prints
`status: 'active'`, with "a deed needs a status" parked.

For cause 2, the desk writes `{ kind: "deeds" }` and the phone writes
`{ kind: "tasks" }`. The server and the phone print `tasks`, and the
desk prints `deeds`.

Decide first whether a device may refuse a change the server holds. For
cause 1, also decide what the server does when a `kind` lands on a row
whose `status` breaks its rule.

## Acceptance

- [ ] Each repro ends with all three databases equal, and is a test
  that fails before the fix.
- [ ] The server never holds a deed with no status.
- [ ] `settle-convergence.test.ts` also writes `status: null` and two
  kinds, and stays green.
- [ ] An ADR records who judges a change the server already holds.

## Outcome
