import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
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
  type RowId,
  type SuccessorCells,
  type TaskRowPatch,
  type TickOptions,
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

  it("refuses makes on any kind but a series", () => {
    expect(cellRuleError("tasks", "makes", "tasks", task)).toBe("only a series has makes");
    expect(cellRuleError("tasks", "makes", "quests", { kind: null, status: null })).toBe(
      "only a series has makes",
    );
  });

  it("allows makes on a series and refuses clearing it", () => {
    const series = { kind: "series", status: null, makes: "tasks" } as const;
    expect(cellRuleError("tasks", "makes", "quests", series)).toBeNull();
    expect(cellRuleError("tasks", "makes", null, series)).toBe("a series needs makes");
  });

  it("refuses a kind that leaves an existing makes stranded", () => {
    expect(
      cellRuleError("tasks", "kind", "tasks", { kind: null, status: null, makes: "tasks" }),
    ).toBe("only a series has makes");
  });

  it("keeps a quest's due and refuses a due on a series", () => {
    const quest = { kind: "quests", status: null, due: "2026-12-10" } as const;
    expect(cellRuleError("tasks", "due", "2026-12-11", quest)).toBeNull();
    expect(cellRuleError("tasks", "due", null, quest)).toBe("a quest needs due");
    const series = { kind: "series", status: null, makes: "tasks", due: null } as const;
    expect(cellRuleError("tasks", "due", "2026-12-11", series)).toBe("a series has no due");
    expect(cellRuleError("tasks", "due", null, series)).toBeNull();
  });

  it("leaves list cells alone", () => {
    expect(cellRuleError("lists", "deleted", true)).toBeNull();
  });
});

describe("migrations", () => {
  it("adds the makes column to a database made before it", () => {
    const dir = mkdtempSync(join(tmpdir(), "migrate-"));
    dirs.push(dir);
    const file = join(dir, "old.db");
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE tasks(id TEXT PRIMARY KEY, kind TEXT, name TEXT, title TEXT,
      created TEXT, due TEXT, completed TEXT, recurrence TEXT, previous_id TEXT,
      reminders TEXT, list_id TEXT, sort_order INTEGER, alert_weight TEXT, status TEXT,
      series_id TEXT, blocked_by_ids TEXT, after_ids TEXT, body TEXT, extra TEXT,
      deleted INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE lists(id TEXT PRIMARY KEY, name TEXT, created TEXT, body TEXT, extra TEXT,
      deleted INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE clock(tbl TEXT, row TEXT, col TEXT, stamp TEXT, PRIMARY KEY(tbl,row,col)) WITHOUT ROWID;
      CREATE TABLE log(stamp TEXT, tbl TEXT, row TEXT, col TEXT, val TEXT, node TEXT,
      pushed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(stamp,tbl,row,col)) WITHOUT ROWID;
      CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
      INSERT INTO meta VALUES('schema_version','1');
      INSERT INTO tasks(id,kind,name,created,reminders,blocked_by_ids,after_ids,body,extra)
      VALUES('${taskId}','tasks','Old row','2026-12-01','[]','[]','[]','','{}');`);
    old.close();
    const db = openSqlite(file);
    expect(db.get<{ v: string }>("SELECT v FROM meta WHERE k='schema_version'")?.v).toBe("3");
    expect(readTaskRow(db, taskId)).toMatchObject({ name: "Old row", makes: null });
    writeCells(db, new Clock(db, "phone", { now: () => base }), "tasks", otherId, {
      kind: "series",
      name: "Reading",
      created: "2026-12-01",
      makes: "tasks",
    });
    expect(readTaskRow(db, otherId)).toMatchObject({ kind: "series", makes: "tasks" });
    db.close();
    const again = openSqlite(file);
    expect(again.get<{ v: string }>("SELECT v FROM meta WHERE k='schema_version'")?.v).toBe("3");
    expect(readTaskRow(again, otherId)).toMatchObject({ kind: "series", makes: "tasks" });
    again.close();
  });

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
      expect.arrayContaining(["tasks", "lists", "clock", "log", "meta", "changes", "rejected"]),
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

  it("rejects a pushed stamp more than a day ahead and keeps it out of the feed", () => {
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
    expect(recordPush(db, [ahead], { now: () => base }).rejected).toEqual([
      { change: ahead, reason: "ahead", message: new StampAheadError(ahead.stamp, base).message },
    ]);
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
    const result = applyPull(db, clock, {
      changes: [record],
      seq: 1,
      now: base,
    });
    expect(result).toEqual({ applied: 1, rejected: [] });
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
      makes: null,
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

describe("quest and series cell rules reach the database", () => {
  function seeded() {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "quests",
      name: "Figure drawing",
      created: "2026-12-01",
      due: "2026-12-10T19:00",
    });
    writeCells(db, clock, "tasks", otherId, {
      kind: "series",
      name: "Reading",
      created: "2026-12-01",
      makes: "tasks",
    });
    return { db, clock };
  }

  it("refuses a null due on a quest through writeCells", () => {
    const { db, clock } = seeded();
    expect(() => writeCells(db, clock, "tasks", taskId, { due: null })).toThrow("a quest needs due");
    expect(readTaskRow(db, taskId)?.due).toBe("2026-12-10T19:00");
  });

  it("refuses a due on a series through writeCells", () => {
    const { db, clock } = seeded();
    expect(() => writeCells(db, clock, "tasks", otherId, { due: "2026-12-11" })).toThrow(
      "a series has no due",
    );
    expect(readTaskRow(db, otherId)?.due).toBeNull();
  });

  it("refuses a pulled change that would break a quest", () => {
    const { db } = seeded();
    const record = {
      stamp: "9999999999999-0000-athena",
      table: "tasks",
      row: taskId,
      column: "due",
      value: null,
      node: "athena",
    } as const;
    expect(() => applyCell(db, record as never)).toThrow("a quest needs due");
    expect(readTaskRow(db, taskId)).not.toBeNull();
  });

  it("rolls back a tick whose parent cells break a rule", () => {
    const { db, clock } = seeded();
    expect(() =>
      tickTask(db, clock, taskId, {
        parent: { completed: "2026-12-10T19:30:00", due: null },
      }),
    ).toThrow("a quest needs due");
    expect(readTaskRow(db, taskId)).toMatchObject({ completed: null, due: "2026-12-10T19:00" });
  });

  it("ticks and unticks a series through its completed column", () => {
    const { db, clock } = seeded();
    expect(tickTask(db, clock, otherId, { parent: { completed: "2026-12-12" } }).changed).toBe(true);
    expect(readTaskRow(db, otherId)?.completed).toBe("2026-12-12");
    expect(untickTask(db, clock, otherId, { parent: { completed: null } }).changed).toBe(true);
    expect(readTaskRow(db, otherId)?.completed).toBeNull();
  });
});

describe("tick and untick", () => {
  const nextDue = "2026-12-10T18:30";
  const at = "2026-12-09T18:31:00";

  function successorFor(patch: TaskRowPatch = {}): SuccessorCells {
    return {
      due: nextDue,
      cells: {
        kind: "tasks",
        name: "Take supplements 2026-12-10",
        title: "Take supplements",
        created: at,
        recurrence: "FREQ=DAILY",
        previous_id: taskId,
        reminders: [nextDue],
        ...patch,
      },
    };
  }

  function seedRepeat(patch: TaskRowPatch = {}): { db: SqliteDb; clock: Clock } {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "tasks",
      name: "Take supplements",
      title: "Take supplements",
      created: "2026-12-01T09:00:00",
      due: "2026-12-09T18:30",
      recurrence: "FREQ=DAILY",
      reminders: ["2026-12-09T18:30", "2026-12-09T08:00"],
      deleted: false,
      ...patch,
    });
    return { db, clock };
  }

  function tick(
    db: SqliteDb,
    clock: Clock,
    successor: SuccessorCells | null = successorFor(),
    parent: TickOptions["parent"] = { completed: at },
  ) {
    const result = tickTask(db, clock, taskId, { parent, successor });
    if (successor !== null && result.nextId === null) {
      throw new Error("expected a next row");
    }
    return result;
  }

  it("writes the caller's successor cells, not the parent's", () => {
    const { db, clock } = seedRepeat();
    const result = tick(db, clock);
    expect(result.changed).toBe(true);
    expect(result.nextId).toBe(nextRepeatId(taskId, nextDue));
    const next = readTaskRow(db, nextRepeatId(taskId, nextDue));
    expect(next?.reminders).toEqual([nextDue]);
    expect(next?.due).toBe(nextDue);
    expect(next?.previous_id).toBe(taskId);
    expect(next?.deleted).toBe(false);
    expect(next?.completed).toBeNull();
    expect(readTaskRow(db, taskId)?.reminders).toEqual([
      "2026-12-09T18:30",
      "2026-12-09T08:00",
    ]);
    db.close();
  });

  it("writes the caller's parent cells in the same transaction", () => {
    const { db, clock } = seedRepeat({ kind: "deeds", status: "active" });
    tick(db, clock, successorFor({ kind: "tasks" }), {
      completed: at,
      status: "done",
    });
    const parent = readTaskRow(db, taskId);
    expect(parent?.completed).toBe(at);
    expect(parent?.status).toBe("done");
    const next = readTaskRow(db, nextRepeatId(taskId, nextDue));
    expect(next?.kind).toBe("tasks");
    expect(next?.status).toBeNull();
    db.close();
  });

  it("refuses a successor the row rules reject and writes nothing", () => {
    const { db, clock } = seedRepeat();
    const before = pendingChanges(db).length;
    expect(() =>
      tick(db, clock, successorFor({ kind: "tasks", status: "active" })),
    ).toThrow("only a deed has a status");
    expect(() =>
      tick(db, clock, successorFor({ kind: "deeds" })),
    ).toThrow();
    expect(() =>
      tick(db, clock, successorFor(), { completed: at, status: "done" }),
    ).toThrow("only a deed has a status");
    expect(pendingChanges(db)).toHaveLength(before);
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    expect(readTaskRow(db, nextRepeatId(taskId, nextDue))).toBeNull();
    db.close();
  });

  it("ticks a plain task with no successor", () => {
    const { db, clock } = seedRepeat();
    const result = tick(db, clock, null);
    expect(result).toEqual({ changed: true, nextId: null });
    expect(db.all("SELECT id FROM tasks")).toHaveLength(1);
    db.close();
  });

  it("requires the parent to name the completed time", () => {
    // @ts-expect-error a tick without `completed` does not compile
    const options: TickOptions = { parent: { status: "done" } };
    expect(options.parent).not.toHaveProperty("completed");
  });

  it("does nothing for a task that is already complete", () => {
    const { db, clock } = seedRepeat({ completed: at });
    const before = pendingChanges(db).length;
    expect(
      tickTask(db, clock, taskId, {
        parent: { completed: "2026-12-09T18:32:00" },
        successor: successorFor(),
      }),
    ).toEqual({ changed: false, nextId: null });
    expect(pendingChanges(db)).toHaveLength(before);
    db.close();
  });

  it("untick clears completed and tombstones an untouched successor", () => {
    const { db, clock } = seedRepeat();
    const ticked = tick(db, clock);
    const unticked = untickTask(db, clock, taskId, {
      parent: { completed: null },
      nextDue,
    });
    expect(unticked).toEqual({
      changed: true,
      removedId: ticked.nextId,
      keptId: null,
    });
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    expect(readTaskRow(db, ticked.nextId as RowId)?.deleted).toBe(true);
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

  it("untick keeps a successor stamped after the tick, even by an equal value", () => {
    const { db, clock } = seedRepeat();
    const ticked = tick(db, clock);
    writeCells(db, clock, "tasks", ticked.nextId as RowId, {
      title: "Take supplements",
    });
    const unticked = untickTask(db, clock, taskId, {
      parent: { completed: null },
      nextDue,
    });
    expect(unticked).toEqual({
      changed: true,
      removedId: null,
      keptId: ticked.nextId,
    });
    expect(readTaskRow(db, ticked.nextId as RowId)?.deleted).toBe(false);
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    db.close();
  });

  it("untick keeps an edited successor and a later tick leaves it alone", () => {
    const { db, clock } = seedRepeat();
    const ticked = tick(db, clock);
    writeCells(db, clock, "tasks", ticked.nextId as RowId, {
      title: "Take supplements and vitamin D",
    });
    untickTask(db, clock, taskId, { parent: { completed: null }, nextDue });
    const reticked = tick(db, clock, successorFor(), {
      completed: "2026-12-09T18:32:00",
    });
    expect(reticked.nextId).toBe(ticked.nextId);
    expect(readTaskRow(db, ticked.nextId as RowId)?.title).toBe(
      "Take supplements and vitamin D",
    );
    db.close();
  });

  it("a tick after an untick brings back the tombstoned successor", () => {
    const { db, clock } = seedRepeat();
    const ticked = tick(db, clock);
    untickTask(db, clock, taskId, { parent: { completed: null }, nextDue });
    tick(db, clock, successorFor(), { completed: "2026-12-09T18:32:00" });
    expect(readTaskRow(db, ticked.nextId as RowId)?.deleted).toBe(false);
    db.close();
  });

  it("untick writes the caller's parent cells, such as a deed's status", () => {
    const { db, clock } = testDb();
    writeCells(db, clock, "tasks", taskId, {
      kind: "deeds",
      name: "Meditate",
      created: "2026-12-01",
      completed: "2026-12-09T18:31:00",
      status: "done",
      deleted: false,
    });
    const unticked = untickTask(db, clock, taskId, {
      parent: { completed: null, status: "active" },
    });
    expect(unticked).toEqual({
      changed: true,
      removedId: null,
      keptId: null,
    });
    expect(readTaskRow(db, taskId)?.completed).toBeNull();
    expect(readTaskRow(db, taskId)?.status).toBe("active");
    db.close();
  });

  it("untick writes nothing when the task is already open", () => {
    const { db, clock } = seedRepeat();
    const before = pendingChanges(db).length;
    expect(
      untickTask(db, clock, taskId, { parent: { completed: null } }),
    ).toEqual({ changed: false, removedId: null, keptId: null });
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

  it("parses a push request with a JSON value, and the push refuses a JSON string", () => {
    expect(
      pushRequest.parse({ node: "phone", changes: [validChange] }),
    ).toEqual({ node: "phone", changes: [validChange] });
    const stringValue = { ...validChange, value: "[object]" };
    const request = pushRequest.parse({ node: "phone", changes: [stringValue] });
    const central = openSqlite(":memory:");
    migrateCentral(central);
    expect(recordPush(central, request.changes, { now: () => base }).rejected).toEqual([
      { change: stringValue, reason: "schema", message: expect.stringContaining("value") },
    ]);
    central.close();
    expect(
      pushRequest.safeParse({ node: "phone", changes: [validChange], extra: 1 })
        .success,
    ).toBe(false);
  });

  it("parses push and pull replies with the server clock", () => {
    expect(
      pushResponse.parse({ accepted: 1, seq: 4, now: base }),
    ).toEqual({ accepted: 1, seq: 4, now: base, rejected: [] });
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
