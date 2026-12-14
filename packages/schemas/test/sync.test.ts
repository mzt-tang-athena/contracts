import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyCell,
  applyPull,
  applyPushResponse,
  cellRuleError,
  checkStampAhead,
  Clock,
  compactChanges,
  formatStamp,
  maxAheadMs,
  migrate,
  migrateCentral,
  nextRepeatId,
  parseStamp,
  pendingChanges,
  pullRequest,
  pullResponse,
  pushRequest,
  pushResponse,
  readListRow,
  readTaskRow,
  recordPush,
  rowId,
  StampAheadError,
  tickTask,
  untickTask,
  writeCells,
  type Change,
  type TaskRowPatch,
} from "../src/index.js";
import { openSqlite } from "../src/sqlite.js";
import type { SqliteDb } from "../src/sqlite.js";

const base = 1_800_000_000_000;
const dirs: string[] = [];

function tempFile(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "sync-core-"));
  dirs.push(dir);
  return join(dir, name);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function testDb(): { db: SqliteDb; clock: Clock; now: { v: number } } {
  const now = { v: base };
  const db = openSqlite(":memory:");
  return { db, clock: new Clock(db, "phone", { now: () => now.v }), now };
}

const taskId = rowId.parse("0123456789abcdef0123");
const otherId = rowId.parse("fedcba9876543210fedc");

describe("cell rules", () => {
  const task = { kind: "tasks" as const, status: null };
  const deed = { kind: "deeds" as const, status: "active" as const };

  it("refuses a status on a task and allows a null one", () => {
    expect(cellRuleError("tasks", "status", "active", task)).toBe(
      "only a deed has a status",
    );
    expect(cellRuleError("tasks", "status", null, task)).toBeNull();
  });

  it("allows a status on a deed and refuses clearing it", () => {
    expect(cellRuleError("tasks", "status", "done", deed)).toBeNull();
    expect(cellRuleError("tasks", "status", null, deed)).toBe(
      "a deed needs a status",
    );
  });

  it("refuses a status while the kind does not name a deed", () => {
    expect(
      cellRuleError("tasks", "status", "active", { kind: null, status: null }),
    ).toBe("only a deed has a status");
  });

  it("keeps a row's kind fixed", () => {
    expect(cellRuleError("tasks", "kind", "deeds", task)).toContain(
      "kind is fixed",
    );
    expect(cellRuleError("tasks", "kind", "tasks", task)).toBeNull();
    expect(
      cellRuleError("tasks", "kind", "deeds", { kind: null, status: null }),
    ).toBeNull();
  });

  it("refuses a kind that leaves an existing status stranded", () => {
    expect(
      cellRuleError("tasks", "kind", "tasks", { kind: null, status: "active" }),
    ).toBe("only a deed has a status");
  });

  it("leaves list cells alone", () => {
    expect(cellRuleError("lists", "deleted", true)).toBeNull();
  });
});

describe("migrations", () => {
  it("creates the tables and is safe to run again", () => {
    const db = openSqlite(":memory:");
    migrate(db);
    migrateCentral(db);
    migrate(db);
    migrateCentral(db);
    const names = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'")
      .map((row) => row.name);
    expect(names).toEqual(
      expect.arrayContaining(["tasks", "lists", "clock", "log", "meta", "changes"]),
    );
    db.close();
  });
});

describe("clock", () => {
  it("never goes back and keeps moving within one millisecond", () => {
    const db = openSqlite(":memory:");
    const now = { v: base };
    const clock = new Clock(db, "phone", { now: () => now.v });
    const first = clock.tick();
    const second = clock.tick();
    expect(parseStamp(first)).toEqual({ ms: base, counter: 0, node: "phone" });
    expect(parseStamp(second)).toEqual({ ms: base, counter: 1, node: "phone" });
    now.v = base - 5_000;
    const third = clock.tick();
    expect(parseStamp(third)).toEqual({ ms: base, counter: 2, node: "phone" });
  });

  it("moves past any stamp it sees", () => {
    const db = openSqlite(":memory:");
    const now = { v: base };
    const clock = new Clock(db, "phone", { now: () => now.v });
    const remote = formatStamp({ ms: base + 4_000, counter: 7, node: "athena" });
    clock.seen(remote);
    const next = clock.tick();
    expect(next > remote).toBe(true);
  });

  it("refuses a stamp more than a day ahead of the wall clock", () => {
    const db = openSqlite(":memory:");
    const now = { v: base };
    const clock = new Clock(db, "phone", { now: () => now.v });
    const ahead = formatStamp({
      ms: base + maxAheadMs + 1,
      counter: 0,
      node: "athena",
    });
    expect(() => clock.seen(ahead)).toThrow(StampAheadError);
    expect(() => checkStampAhead(ahead, base)).toThrow(StampAheadError);
    const exactly = formatStamp({
      ms: base + maxAheadMs,
      counter: 0,
      node: "athena",
    });
    expect(() => clock.seen(exactly)).not.toThrow();
  });

  it("refuses a push with a stamp more than a day ahead", () => {
    const db = openSqlite(":memory:");
    migrateCentral(db);
    const ahead: Change = {
      stamp: formatStamp({ ms: base + maxAheadMs + 1, counter: 0, node: "phone" }),
      table: "tasks",
      row: taskId,
      column: "kind",
      value: "tasks",
      node: "phone",
    };
    expect(() => recordPush(db, [ahead], { now: () => base })).toThrow(
      StampAheadError,
    );
    expect(db.all("SELECT * FROM changes")).toEqual([]);
    db.close();
  });

  it("learns the offset from a sync response and keeps it", () => {
    const file = tempFile("offset.db");
    const now = { v: base };
    const db = openSqlite(file);
    const clock = new Clock(db, "desk", { now: () => now.v });
    expect(clock.offset).toBe(0);
    applyPull(db, clock, { changes: [], seq: 0, now: base + 600_000 });
    expect(clock.offset).toBe(600_000);
    db.close();

    const reopened = openSqlite(file);
    const kept = new Clock(reopened, "desk", { now: () => now.v });
    expect(kept.offset).toBe(600_000);
    expect(parseStamp(kept.tick()).ms).toBe(base + 600_000);
    applyPushResponse(reopened, kept, { accepted: 0, seq: 0, now: base + 900_000 }, []);
    expect(kept.offset).toBe(900_000);
    reopened.close();
  });

  it("pulls a stamp that is two days ahead of a slow device clock", () => {
    const db = openSqlite(":memory:");
    const twoDays = 2 * 24 * 60 * 60 * 1000;
    const clock = new Clock(db, "phone", { now: () => base - twoDays });
    const record: Change = {
      stamp: formatStamp({ ms: base, counter: 0, node: "athena" }),
      table: "tasks",
      row: taskId,
      column: "kind",
      value: "tasks",
      node: "athena",
    };
    const applied = applyPull(db, clock, {
      changes: [record],
      seq: 1,
      now: base,
    });
    expect(applied).toBe(1);
    expect(clock.offset).toBe(twoDays);
    expect(
      db.get<{ kind: string }>("SELECT kind FROM tasks WHERE id=?", taskId)
        ?.kind,
    ).toBe("tasks");
    db.close();
  });
});

describe("apply and write", () => {
  it("applies a change once and lets only a later stamp win", () => {
    const { db, clock, now } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Pay rent",
      created: "2026-12-01",
    });
    now.v = base + 1_000;
    const first: Change = {
      stamp: clock.tick(),
      table: "tasks",
      row: taskId,
      column: "title",
      value: "first",
      node: "phone",
    };
    expect(applyCell(db, first)).toBe(true);
    expect(applyCell(db, first)).toBe(false);
    const older: Change = { ...first, stamp: first.stamp, value: "second" };
    expect(applyCell(db, older)).toBe(false);
    now.v = base + 2_000;
    const later: Change = {
      ...first,
      stamp: clock.tick(),
      value: "later",
    };
    expect(applyCell(db, later)).toBe(true);
    expect(readTaskRow(db, taskId)?.title).toBe("later");
  });

  it("enforces the cross-column rules on apply", () => {
    const { db, clock, now } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Pay rent",
      created: "2026-12-01",
    });
    now.v = base + 1_000;
    const status: Change = {
      stamp: clock.tick(),
      table: "tasks",
      row: taskId,
      column: "status",
      value: "active",
      node: "phone",
    };
    expect(() => applyCell(db, status)).toThrow("only a deed has a status");
    expect(readTaskRow(db, taskId)?.status).toBeNull();
    now.v = base + 2_000;
    const kind: Change = {
      stamp: clock.tick(),
      table: "tasks",
      row: taskId,
      column: "kind",
      value: "deeds",
      node: "phone",
    };
    expect(() => applyCell(db, kind)).toThrow("kind is fixed");
  });

  it("writes all cells in one transaction or none", () => {
    const { db, clock } = testDb();
    const patch: TaskRowPatch = { kind: "tasks", status: "active" };
    expect(() => writeCells(db, clock, "tasks", taskId, patch)).toThrow();
    expect(readTaskRow(db, taskId)).toBeNull();
    expect(pendingChanges(db)).toEqual([]);
  });

  it("gives each cell its own stamp in one write", () => {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Pay rent",
      deleted: false,
    });
    const changes = pendingChanges(db);
    expect(changes.map((c) => c.column)).toEqual(["kind", "name", "deleted"]);
    expect(new Set(changes.map((c) => c.stamp)).size).toBe(3);
    expect(changes.map((c) => c.stamp)).toEqual(
      [...changes.map((c) => c.stamp)].sort(),
    );
  });

  it("round trips every column through SQLite", () => {
    const { db, clock } = testDb();
    const deed: TaskRowPatch = {
      kind: "deeds",
      name: "Ship the app",
      title: "Ship the app",
      created: "2026-11-01",
      due: "2026-12-20",
      completed: "2026-12-16T10:00:00",
      recurrence: "FREQ=MONTHLY",
      previous_id: otherId,
      reminders: ["2026-12-19T09:00", "2026-12-20T08:00"],
      list_id: otherId,
      sort_order: 4,
      alert_weight: "harsh",
      status: "active",
      series_id: otherId,
      blocked_by_ids: [otherId],
      after_ids: [otherId],
      body: "Body\n",
      extra: { tags: ["a", "b"], repo: "monkey-tasks", note: null },
      deleted: true,
    };
    writeCells(db, clock, "tasks", taskId, deed);
    expect(readTaskRow(db, taskId)).toEqual({ id: taskId, ...deed });

    writeCells(db, clock, "lists", otherId, {
      name: "Focus",
      created: "2026-10-23",
      body: "List body\n",
      extra: { icon: "star" },
      deleted: false,
    });
    expect(readListRow(db, otherId)).toEqual({
      id: otherId,
      name: "Focus",
      created: "2026-10-23",
      body: "List body\n",
      extra: { icon: "star" },
      deleted: false,
    });
  });

  it("applies a link that arrives before its target", () => {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Child",
      created: "2026-12-01",
      previous_id: otherId,
    });
    expect(readTaskRow(db, taskId)?.previous_id).toBe(otherId);
    expect(readTaskRow(db, otherId)).toBeNull();
    writeCells(db, clock, "tasks", otherId, {
      kind: "tasks",
      name: "Parent",
      created: "2026-12-01",
    });
    expect(readTaskRow(db, otherId)?.name).toBe("Parent");
  });
});

describe("tick and untick", () => {
  const nextDue = "2026-12-10T18:30";

  function seedRepeat(patch: TaskRowPatch = {}): { db: SqliteDb; clock: Clock } {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Take supplements",
      title: "Take supplements",
      created: "2026-12-01T09:00:00",
      due: "2026-12-09T18:30",
      recurrence: "FREQ=DAILY",
      deleted: false,
      ...patch,
    });
    return { db, clock };
  }

  it("copies status to a repeating deed successor that reads back", () => {
    const { db, clock } = seedRepeat({ kind: "deeds", status: "active" });
    const result = tickTask(db, clock, taskId, {
      at: "2026-12-09T18:31:00",
      nextDue,
    });
    expect(result.changed).toBe(true);
    if (result.nextId === null) throw new Error("expected a next row");
    const next = readTaskRow(db, result.nextId);
    expect(next?.kind).toBe("deeds");
    expect(next?.status).toBe("active");
    expect(next?.completed).toBeNull();
    db.close();
  });

  it("copies series_id and leaves blocking and order off the successor", () => {
    const { db, clock } = seedRepeat({
      series_id: otherId,
      blocked_by_ids: [otherId],
      after_ids: [otherId],
      sort_order: 5,
      body: "Two pills\n",
    });
    const result = tickTask(db, clock, taskId, {
      at: "2026-12-09T18:31:00",
      nextDue,
    });
    if (result.nextId === null) throw new Error("expected a next row");
    const next = readTaskRow(db, result.nextId);
    expect(next?.series_id).toBe(otherId);
    expect(next?.blocked_by_ids).toEqual([]);
    expect(next?.after_ids).toEqual([]);
    expect(next?.sort_order).toBeNull();
    expect(next?.body).toBe("Two pills\n");
    expect(next?.previous_id).toBe(taskId);
    db.close();
  });

  it("untick clears completed and tombstones an untouched successor", () => {
    const { db, clock } = seedRepeat();
    const ticked = tickTask(db, clock, taskId, {
      at: "2026-12-09T18:31:00",
      nextDue,
    });
    if (ticked.nextId === null) throw new Error("expected a next row");
    const unticked = untickTask(db, clock, taskId, { nextDue });
    expect(unticked).toEqual({
      changed: true,
      removedId: ticked.nextId,
      keptId: null,
    });
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    expect(readTaskRow(db, ticked.nextId)?.deleted).toBe(true);
    expect(
      pendingChanges(db).some(
        (record) =>
          record.row === ticked.nextId &&
          record.column === "deleted" &&
          record.value === true,
      ),
    ).toBe(true);
    db.close();
  });

  it("untick keeps an edited successor and a later tick leaves it alone", () => {
    const { db, clock } = seedRepeat();
    const ticked = tickTask(db, clock, taskId, {
      at: "2026-12-09T18:31:00",
      nextDue,
    });
    if (ticked.nextId === null) throw new Error("expected a next row");
    writeCells(db, clock, "tasks", ticked.nextId, {
      title: "Take supplements and vitamin D",
    });
    const unticked = untickTask(db, clock, taskId, { nextDue });
    expect(unticked).toEqual({
      changed: true,
      removedId: null,
      keptId: ticked.nextId,
    });
    const successor = readTaskRow(db, ticked.nextId);
    expect(successor?.deleted).toBe(false);
    expect(successor?.title).toBe("Take supplements and vitamin D");
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    const reticked = tickTask(db, clock, taskId, {
      at: "2026-12-09T18:32:00",
      nextDue,
    });
    expect(reticked.nextId).toBe(ticked.nextId);
    expect(readTaskRow(db, ticked.nextId)?.title).toBe(
      "Take supplements and vitamin D",
    );
    db.close();
  });

  it("untick returns a deed to active", () => {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "deeds",
      name: "Meditate",
      created: "2026-12-01",
      completed: "2026-12-09T18:31:00",
      status: "done",
      deleted: false,
    });
    const unticked = untickTask(db, clock, taskId);
    expect(unticked.changed).toBe(true);
    expect(unticked.removedId).toBeNull();
    expect(unticked.keptId).toBeNull();
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    expect(readTaskRow(db, taskId)?.status).toBe("active");
    db.close();
  });

  it("untick writes nothing when the task is already open", () => {
    const { db, clock } = seedRepeat();
    const before = pendingChanges(db).length;
    expect(untickTask(db, clock, taskId)).toEqual({
      changed: false,
      removedId: null,
      keptId: null,
    });
    expect(pendingChanges(db)).toHaveLength(before);
    db.close();
  });
});

describe("next repeat row id", () => {
  it("derives from the task id and the next due, as the spike did", () => {
    const due = "2026-12-10T18:30";
    const expected = createHash("sha1")
      .update(["next", taskId, due].join("|"))
      .digest("hex")
      .slice(0, 20);
    expect(nextRepeatId(taskId, due)).toBe(expected);
    expect(nextRepeatId(taskId, due)).toBe(nextRepeatId(taskId, due));
    expect(nextRepeatId(taskId, "2026-12-11T18:30")).not.toBe(
      nextRepeatId(taskId, due),
    );
    expect(rowId.safeParse(nextRepeatId(taskId, due)).success).toBe(true);
  });
});

describe("wire batch", () => {
  const validChange: Change = {
    stamp: "1765700000000-0000-phone",
    table: "tasks",
    row: taskId,
    column: "deleted",
    value: true,
    node: "phone",
  };

  it("parses a push request with a JSON value, not a JSON string", () => {
    expect(
      pushRequest.parse({ node: "phone", changes: [validChange] }),
    ).toEqual({ node: "phone", changes: [validChange] });
    expect(
      pushRequest.safeParse({
        node: "phone",
        changes: [{ ...validChange, value: "[object]" }],
      }).success,
    ).toBe(false);
    expect(
      pushRequest.safeParse({ node: "phone", changes: [validChange], extra: 1 })
        .success,
    ).toBe(false);
  });

  it("parses push and pull replies with the server clock", () => {
    expect(
      pushResponse.parse({ accepted: 1, seq: 4, now: base }),
    ).toEqual({ accepted: 1, seq: 4, now: base });
    expect(
      pullResponse.parse({ changes: [validChange], seq: 4, now: base }),
    ).toEqual({ changes: [validChange], seq: 4, now: base });
    expect(pushResponse.safeParse({ accepted: 1, seq: 4 }).success).toBe(false);
    expect(pullResponse.safeParse({ changes: [], seq: -1, now: base }).success).toBe(
      false,
    );
  });

  it("parses a pull request from query strings", () => {
    expect(pullRequest.parse({ since: "3", node: "phone" })).toEqual({
      since: 3,
      node: "phone",
    });
    expect(pullRequest.parse({ node: "phone" })).toEqual({
      since: 0,
      node: "phone",
    });
  });
});

describe("replay and compaction helpers", () => {
  it("records a replayed push without changing the feed", () => {
    const central = openSqlite(":memory:");
    migrateCentral(central);
    const clock = new Clock(central, "phone", { now: () => base });
    const change: Change = {
      stamp: clock.tick(),
      table: "tasks",
      row: taskId,
      column: "kind",
      value: "tasks",
      node: "phone",
    };
    expect(recordPush(central, [change], { now: () => base }).accepted).toBe(1);
    expect(recordPush(central, [change], { now: () => base }).accepted).toBe(0);
    expect(
      central.get<{ n: number }>("SELECT COUNT(*) AS n FROM changes")?.n,
    ).toBe(1);
    expect(
      central.get<{ kind: string }>("SELECT kind FROM tasks WHERE id=?", taskId)
        ?.kind,
    ).toBe("tasks");
    central.close();
  });

  it("compacts the feed to the latest change per cell", () => {
    const central = openSqlite(":memory:");
    migrateCentral(central);
    const clock = new Clock(central, "phone", { now: () => base });
    for (let i = 0; i < 100; i++) {
      const stamp = clock.tick();
      recordPush(
        central,
        [
          {
            stamp,
            table: "tasks",
            row: taskId,
            column: "title",
            value: `edit ${i}`,
            node: "phone",
          },
        ],
        { now: () => base },
      );
    }
    expect(
      central.get<{ n: number }>("SELECT COUNT(*) AS n FROM changes")?.n,
    ).toBe(100);
    compactChanges(central);
    expect(
      central.get<{ n: number }>("SELECT COUNT(*) AS n FROM changes")?.n,
    ).toBe(1);
    expect(
      central.get<{ title: string }>(
        "SELECT title FROM tasks WHERE id=?",
        taskId,
      )?.title,
    ).toBe("edit 99");
    central.close();
  });
});
