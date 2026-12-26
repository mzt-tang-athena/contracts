import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  applyPull,
  applyPushResponse,
  centralChangesSince,
  Clock,
  dropRejected,
  formatStamp,
  maxAheadMs,
  migrate,
  migrateCentral,
  parseStamp,
  pendingChanges,
  pushRequest,
  pushResponse,
  recordPush,
  rejectedChanges,
  retryRejected,
  rowId,
  UnsentRejectionError,
  writeCells,
  type Change,
  type Db,
  type PushResponse,
} from "../src/index.js";
import { openSqlite } from "../src/sqlite.js";

const base = 1_800_000_000_000;
const twoDays = 2 * maxAheadMs;
const taskId = rowId.parse("0123456789abcdef0123");
const otherId = rowId.parse("fedcba9876543210fedc");

function fromDesk(
  ms: number,
  row: string,
  column: string,
  value: unknown,
): Change {
  return {
    stamp: formatStamp({ ms, counter: 0, node: "desk" }),
    table: "tasks",
    row,
    column,
    value,
    node: "desk",
  } as Change;
}

function phone(skew = { ms: 0 }) {
  const now = { v: base };
  const db = openSqlite(":memory:");
  const clock = new Clock(db, "phone", { now: () => now.v + skew.ms });
  return { db, clock, now, skew };
}

function central() {
  const db = openSqlite(":memory:");
  migrateCentral(db);
  return db;
}

function feed(db: Db): string[] {
  return db
    .all<{ stamp: string; col: string }>("SELECT stamp, col FROM changes ORDER BY seq")
    .map((entry) => `${entry.col}@${entry.stamp}`);
}

function cell(db: Db, row: string, column: string): unknown {
  return db.get<Record<string, unknown>>(`SELECT ${column} AS v FROM tasks WHERE id=?`, row)?.v;
}

function cursor(db: Db): string | undefined {
  return db.get<{ v: string }>("SELECT v FROM meta WHERE k='cursor'")?.v;
}

const goodBefore = fromDesk(base - 3_000, taskId, "kind", "tasks");
const goodAfter = fromDesk(base - 1_000, otherId, "title", "Buy milk");

describe("a pull with one bad change", () => {
  const bad: Record<string, Change> = {
    rule: fromDesk(base - 2_000, taskId, "status", "active"),
    schema: fromDesk(base - 2_000, taskId, "colour", "red"),
    ahead: fromDesk(base + twoDays, taskId, "title", "from a clock two days ahead"),
  };
  const messages: Record<string, string> = {
    rule: "only a deed has a status",
    schema: "tasks has no column colour",
    ahead: "more than a day ahead",
  };

  for (const reason of ["rule", "schema", "ahead"] as const) {
    it(`lands every other change and keeps the ${reason} one with its reason`, () => {
      const { db, clock } = phone();
      const result = applyPull(db, clock, {
        changes: [goodBefore, bad[reason], goodAfter],
        seq: 3,
        now: base,
      });

      expect(result.applied).toBe(2);
      expect(cell(db, taskId, "kind")).toBe("tasks");
      expect(cell(db, otherId, "title")).toBe("Buy milk");
      expect(cursor(db)).toBe("3");
      const kept = rejectedChanges(db);
      expect(kept).toEqual([
        expect.objectContaining({ source: "pull", reason, change: bad[reason] }),
      ]);
      expect(kept[0]?.message).toContain(messages[reason]);
      expect(result.rejected).toEqual([
        expect.objectContaining({ reason, change: bad[reason] }),
      ]);
    });
  }

  it("moves the cursor past the bad change so a later pull works", () => {
    const { db, clock } = phone();
    applyPull(db, clock, { changes: [goodBefore, bad.rule], seq: 2, now: base });
    const later = fromDesk(base + 1_000, taskId, "title", "Pay rent");
    const result = applyPull(db, clock, { changes: [later], seq: 3, now: base + 1_000 });

    expect(result).toEqual({ applied: 1, rejected: [] });
    expect(cell(db, taskId, "title")).toBe("Pay rent");
    expect(cursor(db)).toBe("3");
    expect(rejectedChanges(db)).toHaveLength(1);
  });

  it("keeps one entry when the same bad change arrives twice", () => {
    const { db, clock } = phone();
    applyPull(db, clock, { changes: [bad.schema], seq: 1, now: base });
    applyPull(db, clock, { changes: [bad.schema], seq: 1, now: base });
    expect(rejectedChanges(db)).toHaveLength(1);
  });

  it("leaves a dropped change out of a later pull, and lands it once its row allows it", () => {
    const { db, clock } = phone();
    const status = fromDesk(base - 2_000, taskId, "status", "active");
    applyPull(db, clock, { changes: [status], seq: 1, now: base });
    dropRejected(db, rejectedChanges(db)[0]!.id);

    expect(applyPull(db, clock, { changes: [status], seq: 1, now: base }).rejected).toEqual([]);
    expect(rejectedChanges(db)).toEqual([]);

    const kind = fromDesk(base - 3_000, taskId, "kind", "deeds");
    applyPull(db, clock, { changes: [kind, status], seq: 2, now: base });
    expect(cell(db, taskId, "status")).toBe("active");
  });

  it("applies a kept change on retry once the row allows it", () => {
    const { db, clock } = phone();
    const status = fromDesk(base - 2_000, taskId, "status", "active");
    applyPull(db, clock, { changes: [status], seq: 1, now: base });
    applyPull(db, clock, {
      changes: [fromDesk(base - 3_000, taskId, "kind", "deeds")],
      seq: 2,
      now: base,
    });
    const [kept] = rejectedChanges(db);

    expect(retryRejected(db, clock, kept!.id)).toBe(true);
    expect(cell(db, taskId, "status")).toBe("active");
    expect(rejectedChanges(db)).toEqual([]);
  });

  it("lands a change whose rule a later change in the same batch satisfies", () => {
    const { db, clock } = phone();
    const status = fromDesk(base - 2_000, taskId, "status", "active");
    const kind = fromDesk(base - 1_000, taskId, "kind", "deeds");
    const result = applyPull(db, clock, { changes: [status, kind], seq: 2, now: base });

    expect(result).toEqual({ applied: 2, rejected: [] });
    expect(cell(db, taskId, "status")).toBe("active");
    expect(rejectedChanges(db)).toEqual([]);
  });

  it("orders a later local edit after a kept change", () => {
    const { db, clock } = phone();
    const status = fromDesk(base + 60_000, taskId, "status", "active");
    applyPull(db, clock, { changes: [status], seq: 1, now: base });
    expect(clock.tick() > status.stamp).toBe(true);
  });
});

describe("a push with one bad change", () => {
  it("lands every other change and names the ahead one", () => {
    const athena = central();
    const ahead = fromDesk(base + twoDays, taskId, "title", "from a clock two days ahead");
    const result = recordPush(athena, [goodBefore, ahead, goodAfter], { now: () => base });

    expect(result.accepted).toBe(2);
    expect(feed(athena)).toEqual([
      `kind@${goodBefore.stamp}`,
      `title@${goodAfter.stamp}`,
    ]);
    expect(result.rejected).toEqual([
      { change: ahead, reason: "ahead", message: expect.stringContaining("more than a day ahead") },
    ]);
  });

  it("lands every other change and names the one a cell rule refuses", () => {
    const athena = central();
    const status = fromDesk(base - 2_000, taskId, "status", "active");
    const result = recordPush(athena, [goodBefore, status, goodAfter], { now: () => base });

    expect(result.accepted).toBe(2);
    expect(cell(athena, taskId, "status")).toBeNull();
    expect(result.rejected).toEqual([
      { change: status, reason: "rule", message: "only a deed has a status" },
    ]);
  });

  it("lands every other change and names the one the schema refuses", () => {
    const athena = central();
    const colour = fromDesk(base - 2_000, taskId, "colour", "red");
    const request = pushRequest.parse({ node: "desk", changes: [goodBefore, colour, goodAfter] });
    const result = recordPush(athena, request.changes, { now: () => base });

    expect(result.accepted).toBe(2);
    expect(result.rejected).toEqual([
      { change: colour, reason: "schema", message: expect.stringContaining("tasks has no column colour") },
    ]);
  });

  it("lands a pushed change whose rule a later change in the same push satisfies", () => {
    const athena = central();
    const status = fromDesk(base - 2_000, taskId, "status", "active");
    const kind = fromDesk(base - 1_000, taskId, "kind", "deeds");
    const result = recordPush(athena, [status, kind], { now: () => base });

    expect(result).toEqual({ accepted: 2, seq: 2 });
    expect(cell(athena, taskId, "status")).toBe("active");
  });

  it("answers a clean push in the shape an older client reads", () => {
    const athena = central();
    const result = recordPush(athena, [goodBefore], { now: () => base });
    expect(Object.keys(result).sort()).toEqual(["accepted", "seq"]);
  });
});

describe("a client whose push had a bad change", () => {
  function push(athena: Db, db: Db, clock: Clock, now: number): number {
    const sent = pendingChanges(db);
    const result = recordPush(athena, sent, { now: () => now });
    applyPushResponse(db, clock, { ...result, now }, sent);
    return result.accepted;
  }

  function pull(athena: Db, db: Db, clock: Clock, now: number): void {
    const since = Number(cursor(db) ?? 0);
    applyPull(db, clock, { ...centralChangesSince(athena, since, clock.node), now });
  }

  function syncRefusing(
    athena: Db,
    device: ReturnType<typeof phone>,
    refuse: (change: Change) => boolean = () => false,
  ): void {
    const sent = pendingChanges(device.db);
    const result = recordPush(athena, sent.filter((record) => !refuse(record)), { now: () => base });
    const rejected = sent
      .filter(refuse)
      .map((record) => ({ change: record, reason: "rule" as const, message: "refused" }));
    applyPushResponse(
      device.db,
      device.clock,
      { accepted: result.accepted, seq: result.seq, now: base, rejected },
      sent,
    );
    pull(athena, device.db, device.clock, base);
  }

  function returnToVersion3(db: Db): void {
    db.run("DROP TABLE acked");
    db.run("ALTER TABLE dropped DROP COLUMN change");
    db.run("ALTER TABLE dropped DROP COLUMN reason");
    db.run("UPDATE meta SET v='3' WHERE k='schema_version'");
  }

  function parkedCells(db: Db): [string, unknown, unknown][] {
    return rejectedChanges(db).map((entry) => {
      const { row, column } = entry.change as Change;
      return [entry.source, row, column];
    });
  }

  it("gives a dropped change's cell the server's value on a device that has pulled before", () => {
    const athena = central();
    recordPush(athena, [fromDesk(base - 5_000, taskId, "kind", "deeds")], { now: () => base });
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    pull(athena, device.db, device.clock, base);
    push(athena, device.db, device.clock, base);
    const [parked] = rejectedChanges(device.db);

    dropRejected(device.db, parked!.id);
    pull(athena, device.db, device.clock, base);

    expect(cell(device.db, taskId, "kind")).toBe("deeds");
  });

  it("gives a dropped push's cell the value this device pushed before", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, {
      kind: "tasks",
      name: "Pay rent",
      created: "2027-01-01",
      due: "2027-01-01",
    });
    syncRefusing(athena, device);
    writeCells(device.db, device.clock, "tasks", taskId, { due: "2027-02-02" });
    syncRefusing(athena, device, (record) => record.column === "due");

    dropRejected(device.db, rejectedChanges(device.db)[0]!.id);
    syncRefusing(athena, device);
    syncRefusing(athena, device);

    expect(cell(athena, taskId, "due")).toBe("2027-01-01");
    expect(cell(device.db, taskId, "due")).toBe("2027-01-01");
  });

  it("takes another device's value back at once on a drop, with no new pull", () => {
    const athena = central();
    recordPush(athena, [fromDesk(base - 5_000, taskId, "kind", "deeds")], { now: () => base });
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    pull(athena, device.db, device.clock, base);
    push(athena, device.db, device.clock, base);
    const before = cursor(device.db);
    const [parked] = rejectedChanges(device.db);

    dropRejected(device.db, parked!.id);
    dropRejected(device.db, parked!.id);

    expect(cell(device.db, taskId, "kind")).toBe("deeds");
    expect(cursor(device.db)).toBe(before);
    expect(rejectedChanges(device.db)).toEqual([]);
  });

  it("gives a dropped push the server's value on a device that upgraded from 0.13.0", () => {
    const athena = central();
    recordPush(athena, [fromDesk(base - 5_000, taskId, "title", "from the desk")], {
      now: () => base,
    });
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { due: "2027-01-01" });
    syncRefusing(athena, device);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    pull(athena, device.db, device.clock, base);
    returnToVersion3(device.db);

    migrate(device.db);
    writeCells(device.db, device.clock, "tasks", taskId, { due: "2027-02-02" });
    syncRefusing(athena, device, () => true);
    for (const parked of rejectedChanges(device.db)) dropRejected(device.db, parked.id);
    syncRefusing(athena, device);

    expect(cell(device.db, taskId, "due")).toBe("2027-01-01");
    expect(cell(device.db, taskId, "title")).toBe("from the desk");
    expect(cell(athena, taskId, "title")).toBe("from the desk");
  });

  it("lands a pull change dropped on 0.13.0 once a dropped push gives its row back", () => {
    const athena = central();
    recordPush(
      athena,
      [
        fromDesk(base - 5_000, taskId, "kind", "deeds"),
        fromDesk(base - 4_000, taskId, "status", "active"),
      ],
      { now: () => base },
    );
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    pull(athena, device.db, device.clock, base);
    dropRejected(device.db, rejectedChanges(device.db)[0]!.id);
    returnToVersion3(device.db);

    migrate(device.db);
    push(athena, device.db, device.clock, base);
    pull(athena, device.db, device.clock, base);
    dropRejected(device.db, rejectedChanges(device.db)[0]!.id);

    expect(cell(device.db, taskId, "kind")).toBe("deeds");
    expect(cell(device.db, taskId, "status")).toBe("active");
  });

  function twoRefusedTitles(athena: Db, device: ReturnType<typeof phone>): number[] {
    writeCells(device.db, device.clock, "tasks", taskId, { title: "first" });
    syncRefusing(athena, device);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "second" });
    writeCells(device.db, device.clock, "tasks", taskId, { title: "third" });
    syncRefusing(athena, device, () => true);
    return rejectedChanges(device.db).map((entry) => entry.id);
  }

  function dropPushed(db: Db): void {
    for (const entry of rejectedChanges(db)) {
      if (entry.source === "push") dropRejected(db, entry.id);
    }
  }

  it("restores the newest server value when the feed sends an older one last", () => {
    const athena = central();
    const newer = fromDesk(base - 1_000, taskId, "title", "newer");
    const older = fromDesk(base - 2_000, taskId, "title", "older");
    recordPush(athena, [newer, older], { now: () => base });
    const device = phone();
    pull(athena, device.db, device.clock, base);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    syncRefusing(athena, device, () => true);

    dropPushed(device.db);

    expect(cell(device.db, taskId, "title")).toBe("newer");
  });

  it("restores the newest pushed value on a device that upgraded from 0.13.0", () => {
    const athena = central();
    const device = phone();
    for (const title of ["one", "two"]) {
      writeCells(device.db, device.clock, "tasks", taskId, { title });
      syncRefusing(athena, device);
    }
    returnToVersion3(device.db);
    migrate(device.db);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    syncRefusing(athena, device, () => true);

    dropPushed(device.db);

    expect(cell(device.db, taskId, "title")).toBe("two");
  });

  it("leaves a newer edit alone when the user drops an older refused one", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { title: "refused" });
    syncRefusing(athena, device, () => true);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "newer" });

    dropPushed(device.db);

    expect(cell(device.db, taskId, "title")).toBe("newer");
  });

  it("leaves a newer parked edit in its cell when the user drops an older one", () => {
    const athena = central();
    const device = phone();
    const [second] = twoRefusedTitles(athena, device);

    dropRejected(device.db, second!);

    expect(cell(device.db, taskId, "title")).toBe("third");
  });

  it("takes a later server change on a cell a drop restored", () => {
    const athena = central();
    recordPush(athena, [fromDesk(base - 2_000, taskId, "title", "desk")], { now: () => base });
    const device = phone();
    pull(athena, device.db, device.clock, base);
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    syncRefusing(athena, device, () => true);
    dropPushed(device.db);

    recordPush(athena, [fromDesk(base - 1_000, taskId, "title", "desk later")], {
      now: () => base,
    });
    pull(athena, device.db, device.clock, base);

    expect(cell(device.db, taskId, "title")).toBe("desk later");
  });

  it("keeps a pull change parked while its row still breaks the rule", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    syncRefusing(athena, device);
    applyPull(device.db, device.clock, {
      changes: [fromDesk(base + 1_000, taskId, "status", "active")],
      seq: 1,
      now: base,
    });
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    syncRefusing(athena, device, () => true);

    dropPushed(device.db);

    expect(cell(device.db, taskId, "status")).toBeNull();
    expect(parkedCells(device.db)).toEqual([["pull", taskId, "status"]]);
  });

  describe("a pull change the user drops while its row refuses it", () => {
    const refused = fromDesk(base - 4_000, taskId, "status", "active");

    function withParkedStatus() {
      const device = phone();
      applyPull(device.db, device.clock, { changes: [refused], seq: 1, now: base });
      return device;
    }

    it("lands on the drop when an edit already made the row accept it", () => {
      const { db, clock } = withParkedStatus();
      writeCells(db, clock, "tasks", taskId, { kind: "deeds" });

      dropRejected(db, rejectedChanges(db)[0]!.id);

      expect(cell(db, taskId, "status")).toBe("active");
      expect(rejectedChanges(db)).toEqual([]);
    });

    it("lands once a later edit makes the row accept it", () => {
      const { db, clock } = withParkedStatus();
      dropRejected(db, rejectedChanges(db)[0]!.id);
      expect(cell(db, taskId, "status")).toBeUndefined();

      writeCells(db, clock, "tasks", taskId, { kind: "deeds" });

      expect(cell(db, taskId, "status")).toBe("active");
    });

    it("lands once a later pull makes the row accept it", () => {
      const { db, clock } = withParkedStatus();
      dropRejected(db, rejectedChanges(db)[0]!.id);

      const kind = fromDesk(base - 1_000, taskId, "kind", "deeds");
      applyPull(db, clock, { changes: [kind], seq: 2, now: base });

      expect(cell(db, taskId, "status")).toBe("active");
    });

    it("lands once a retried edit makes the row accept it", () => {
      const athena = central();
      const device = withParkedStatus();
      writeCells(device.db, device.clock, "tasks", taskId, { kind: "deeds" });
      writeCells(device.db, device.clock, "tasks", taskId, { kind: "deeds" });
      syncRefusing(athena, device, () => true);
      const [status, older, newer] = rejectedChanges(device.db).map((entry) => entry.id);
      dropRejected(device.db, newer!);
      dropRejected(device.db, status!);
      expect(cell(device.db, taskId, "status")).toBeNull();

      retryRejected(device.db, device.clock, older!);

      expect(cell(device.db, taskId, "status")).toBe("active");
    });
  });

  it("restores a pull change that an earlier drop landed", () => {
    const athena = central();
    recordPush(
      athena,
      [
        fromDesk(base - 5_000, taskId, "kind", "deeds"),
        fromDesk(base - 4_000, taskId, "status", "active"),
      ],
      { now: () => base },
    );
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    pull(athena, device.db, device.clock, base);
    push(athena, device.db, device.clock, base);
    dropPushed(device.db);
    writeCells(device.db, device.clock, "tasks", taskId, { status: "done" });
    syncRefusing(athena, device, () => true);

    dropPushed(device.db);

    expect(cell(device.db, taskId, "status")).toBe("active");
  });

  it("restores a dropped pull change that landed underneath a newer edit", () => {
    const athena = central();
    const status = fromDesk(base - 4_000, taskId, "status", "active");
    recordPush(athena, [fromDesk(base - 5_000, taskId, "kind", "deeds"), status], {
      now: () => base,
    });
    const device = phone();
    applyPull(device.db, device.clock, { changes: [status], seq: 2, now: base });
    dropRejected(device.db, rejectedChanges(device.db)[0]!.id);
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "deeds", status: "done" });
    syncRefusing(athena, device, (record) => record.column === "status");

    dropPushed(device.db);

    expect(cell(athena, taskId, "status")).toBe("active");
    expect(cell(device.db, taskId, "status")).toBe("active");
  });

  it("keeps another row's pull change parked when a push drop gives a row back", () => {
    const athena = central();
    const device = phone();
    applyPull(device.db, device.clock, {
      changes: [fromDesk(base - 4_000, otherId, "status", "active")],
      seq: 1,
      now: base,
    });
    writeCells(device.db, device.clock, "tasks", otherId, { kind: "deeds" });
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    syncRefusing(athena, device, (record) => record.row === taskId);

    dropPushed(device.db);

    expect(cell(device.db, otherId, "status")).toBeNull();
    expect(parkedCells(device.db)).toEqual([["pull", otherId, "status"]]);
  });

  it("shows a retried edit in its cell after the user dropped a newer one", () => {
    const athena = central();
    const device = phone();
    const [second, third] = twoRefusedTitles(athena, device);

    dropRejected(device.db, third!);
    expect(cell(device.db, taskId, "title")).toBe("first");
    expect(retryRejected(device.db, device.clock, second!)).toBe(true);
    expect(cell(device.db, taskId, "title")).toBe("second");

    syncRefusing(athena, device);
    expect(cell(athena, taskId, "title")).toBe("second");
    expect(cell(device.db, taskId, "title")).toBe("second");
  });

  it("drops to an older edit that still waits to be sent", () => {
    const athena = central();
    const device = phone();
    const [second, third] = twoRefusedTitles(athena, device);

    retryRejected(device.db, device.clock, second!);
    dropRejected(device.db, third!);
    expect(cell(device.db, taskId, "title")).toBe("second");

    syncRefusing(athena, device);
    expect(cell(athena, taskId, "title")).toBe("second");
    expect(cell(device.db, taskId, "title")).toBe("second");
  });

  it("keeps a retried edit parked when its row now breaks the rule", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "deeds" });
    writeCells(device.db, device.clock, "tasks", taskId, { status: "active" });
    writeCells(device.db, device.clock, "tasks", taskId, { status: "done" });
    syncRefusing(athena, device, () => true);
    const [kind, active, done] = rejectedChanges(device.db).map((entry) => entry.id);
    dropRejected(device.db, done!);
    dropRejected(device.db, kind!);

    expect(retryRejected(device.db, device.clock, active!)).toBe(false);

    expect(rejectedChanges(device.db)).toMatchObject([
      { id: active, reason: "rule", message: "only a deed has a status" },
    ]);
    expect(pendingChanges(device.db)).toEqual([]);
    expect(cell(device.db, taskId, "status")).toBeNull();
  });

  for (const [label, row] of [
    ["another row", otherId],
    ["the same row", taskId],
  ] as const) {
    it(`settles a drop and keeps a pull change on ${label} that this version cannot read`, () => {
      const athena = central();
      const device = phone();
      writeCells(device.db, device.clock, "tasks", taskId, { title: "first" });
      syncRefusing(athena, device);
      writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
      syncRefusing(athena, device, () => true);
      device.db.run(
        "INSERT INTO rejected(source,change,reason,message) VALUES('pull',?,'rule','refused')",
        JSON.stringify(fromDesk(base - 4_000, row, "retired_column", "x")),
      );

      dropPushed(device.db);

      expect(cell(device.db, taskId, "title")).toBe("first");
      expect(parkedCells(device.db)).toEqual([["pull", row, "retired_column"]]);
    });
  }

  it("settles a drop when this version cannot read the server's older value", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { due: "2027-02-01" });
    syncRefusing(athena, device);
    device.db.run("UPDATE acked SET val=?", JSON.stringify("2027-02-30"));
    writeCells(device.db, device.clock, "tasks", taskId, { due: "2027-03-01" });
    syncRefusing(athena, device, () => true);

    dropPushed(device.db);

    expect(cell(device.db, taskId, "due")).toBe("2027-02-30");
    expect(rejectedChanges(device.db)).toEqual([]);
  });

  it("never parks a pull change again once the user drops it", () => {
    const athena = central();
    recordPush(
      athena,
      [
        fromDesk(base - 5_000, taskId, "kind", "deeds"),
        fromDesk(base - 5_000, otherId, "kind", "deeds"),
        fromDesk(base - 4_000, otherId, "status", "active"),
      ],
      { now: () => base },
    );
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks" });
    writeCells(device.db, device.clock, "tasks", otherId, { kind: "tasks" });
    pull(athena, device.db, device.clock, base);
    push(athena, device.db, device.clock, base);
    expect(parkedCells(device.db)).toEqual([
      ["pull", otherId, "status"],
      ["push", taskId, "kind"],
      ["push", otherId, "kind"],
    ]);
    const [fromPull, mine] = rejectedChanges(device.db);

    dropRejected(device.db, fromPull!.id);
    dropRejected(device.db, mine!.id);
    applyPull(device.db, device.clock, {
      ...centralChangesSince(athena, 0, device.clock.node),
      now: base,
    });

    expect(parkedCells(device.db)).toEqual([["push", otherId, "kind"]]);
    expect(cell(device.db, taskId, "kind")).toBe("deeds");
  });

  for (const [label, dropsThePull] of [
    ["the user dropped", true],
    ["still parked", false],
  ] as const) {
    it(`lands a pull change ${label} once a dropped push gives its row back`, () => {
      const athena = central();
      recordPush(
        athena,
        [
          fromDesk(base - 5_000, otherId, "kind", "deeds"),
          fromDesk(base - 4_000, otherId, "status", "active"),
        ],
        { now: () => base },
      );
      const device = phone();
      writeCells(device.db, device.clock, "tasks", otherId, { kind: "tasks" });
      pull(athena, device.db, device.clock, base);
      push(athena, device.db, device.clock, base);
      const [fromPull, mine] = rejectedChanges(device.db);

      if (dropsThePull) dropRejected(device.db, fromPull!.id);
      dropRejected(device.db, mine!.id);

      expect(cell(device.db, otherId, "kind")).toBe("deeds");
      expect(cell(device.db, otherId, "status")).toBe("active");
      expect(rejectedChanges(device.db)).toEqual([]);
    });
  }

  for (const [label, rejection] of [
    ["no change", { reason: "rule", message: "refused" }],
    ["a null change", { change: null, reason: "rule", message: "refused" }],
    ["a change that names no cell", { change: { value: "mine" }, reason: "rule", message: "refused" }],
  ] as const) {
    it(`refuses a push reply whose rejection has ${label}, and keeps the batch to send again`, () => {
      const device = phone();
      writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
      const sent = pendingChanges(device.db);
      const reply = { accepted: 0, seq: 0, now: base, rejected: [rejection] } as PushResponse;

      expect(pushResponse.safeParse(reply).error?.issues.map((issue) => issue.path)).toEqual([
        ["rejected", 0, "change"],
      ]);
      expect(() => applyPushResponse(device.db, device.clock, reply, sent)).toThrow(ZodError);
      expect(pendingChanges(device.db)).toEqual(sent);
      expect(rejectedChanges(device.db)).toEqual([]);
    });
  }

  it("refuses a push reply that rejects a change it was not sent, and keeps the batch to send again", () => {
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { title: "mine" });
    const sent = pendingChanges(device.db);
    const stranger = fromDesk(base - 1_000, otherId, "title", "not sent");
    const reply = {
      accepted: 0,
      seq: 0,
      now: base,
      rejected: [{ change: stranger, reason: "rule", message: "refused" }],
    };

    expect(() => applyPushResponse(device.db, device.clock, reply, sent)).toThrow(
      UnsentRejectionError,
    );
    expect(pendingChanges(device.db)).toEqual(sent);
    expect(rejectedChanges(device.db)).toEqual([]);
  });

  it("repairs a database that an earlier build of migration v3 left without the dropped table", () => {
    const { db, clock } = phone();
    db.run("DROP TABLE dropped");
    db.run("UPDATE meta SET v='3' WHERE k='schema_version'");
    migrate(db);
    const status = fromDesk(base - 2_000, taskId, "status", "active");

    applyPull(db, clock, { changes: [status], seq: 1, now: base });
    dropRejected(db, rejectedChanges(db)[0]!.id);
    applyPull(db, clock, { changes: [status], seq: 1, now: base });

    expect(rejectedChanges(db)).toEqual([]);
    expect(cursor(db)).toBe("1");
  });

  it("restamps an ahead change with the corrected clock, and the next push lands it", () => {
    const athena = central();
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { title: "good edit" });
    device.skew.ms = twoDays;
    device.now.v = base + 1_000;
    writeCells(device.db, device.clock, "tasks", otherId, { title: "edit two days ahead" });

    expect(push(athena, device.db, device.clock, base + 1_000)).toBe(1);
    const restamped = pendingChanges(device.db);
    expect(restamped).toHaveLength(1);
    expect(parseStamp(restamped[0]!.stamp).ms).toBeLessThanOrEqual(base + 1_000);
    expect(device.db.get("SELECT stamp FROM clock WHERE row=? AND col='title'", otherId)).toEqual({
      stamp: restamped[0]!.stamp,
    });

    expect(push(athena, device.db, device.clock, base + 1_000)).toBe(1);
    expect(pendingChanges(device.db)).toEqual([]);
    expect(cell(athena, otherId, "title")).toBe("edit two days ahead");
    expect(parseStamp(device.clock.tick()).ms).toBeLessThanOrEqual(base + 1_000);
  });

  it("keeps a restamped edit after a remote stamp it has already seen", () => {
    const athena = central();
    const device = phone();
    const remote = fromDesk(base + 60_000, otherId, "body", "from the desk");
    applyPull(device.db, device.clock, { changes: [remote], seq: 1, now: base });
    device.skew.ms = twoDays;
    writeCells(device.db, device.clock, "tasks", otherId, { body: "edit two days ahead" });

    push(athena, device.db, device.clock, base);
    const [restamped] = pendingChanges(device.db);
    expect(restamped!.stamp > remote.stamp).toBe(true);
    expect(cell(device.db, otherId, "body")).toBe("edit two days ahead");
  });

  it("parks a change a cell rule refuses, and the user can retry or drop it", () => {
    const athena = central();
    recordPush(athena, [fromDesk(base - 5_000, taskId, "kind", "deeds")], { now: () => base });
    const device = phone();
    writeCells(device.db, device.clock, "tasks", taskId, { kind: "tasks", title: "mine" });

    expect(push(athena, device.db, device.clock, base)).toBe(1);
    expect(pendingChanges(device.db)).toEqual([]);
    const [parked] = rejectedChanges(device.db);
    expect(parked).toMatchObject({
      source: "push",
      reason: "rule",
      message: "kind is fixed: row is deeds",
      change: { column: "kind", value: "tasks" },
    });

    expect(retryRejected(device.db, device.clock, parked!.id)).toBe(true);
    expect(pendingChanges(device.db).map((entry) => entry.column)).toEqual(["kind"]);
    push(athena, device.db, device.clock, base);
    const [again] = rejectedChanges(device.db);
    dropRejected(device.db, again!.id);
    expect(rejectedChanges(device.db)).toEqual([]);
    expect(pendingChanges(device.db)).toEqual([]);

    const since = Number(cursor(device.db) ?? 0);
    const feed = centralChangesSince(athena, since, device.clock.node);
    applyPull(device.db, device.clock, { ...feed, now: base });
    expect(cell(device.db, taskId, "kind")).toBe("deeds");
    expect(cell(device.db, taskId, "title")).toBe("mine");
  });

  it("restamps an ahead change on a pull alone, as an older server never names it", () => {
    const device = phone();
    device.skew.ms = twoDays;
    writeCells(device.db, device.clock, "tasks", otherId, { title: "edit two days ahead" });

    applyPull(device.db, device.clock, { changes: [], seq: 0, now: base });
    const [restamped] = pendingChanges(device.db);
    expect(parseStamp(restamped!.stamp).ms).toBeLessThanOrEqual(base);
  });

  it("keeps the order of several ahead edits to one cell", () => {
    const athena = central();
    const device = phone();
    device.skew.ms = twoDays;
    writeCells(device.db, device.clock, "tasks", otherId, { title: "first" });
    writeCells(device.db, device.clock, "tasks", otherId, { title: "second" });

    push(athena, device.db, device.clock, base);
    push(athena, device.db, device.clock, base);
    expect(cell(athena, otherId, "title")).toBe("second");
    expect(cell(device.db, otherId, "title")).toBe("second");
  });

  it("reads a push reply from an older server that names no rejected changes", () => {
    expect(pushResponse.parse({ accepted: 1, seq: 4, now: base })).toEqual({
      accepted: 1,
      seq: 4,
      now: base,
      rejected: [],
    });
  });
});
