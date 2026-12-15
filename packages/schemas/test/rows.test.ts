import { describe, expect, it } from "vitest";
import {
  change,
  compareStamps,
  formatStamp,
  listColumnNames,
  listRow,
  parseStamp,
  rowId,
  stamp,
  taskColumnNames,
  taskRow,
} from "../src/index.js";

const id = "0123456789abcdef0123";
const other = "fedcba9876543210fedc";

const task = {
  id,
  kind: "tasks",
  name: "Buy milk",
  title: null,
  created: "2026-12-14T09:00:00",
  due: null,
  completed: null,
  recurrence: null,
  previous_id: null,
  reminders: [],
  list_id: null,
  sort_order: null,
  alert_weight: null,
  status: null,
  series_id: null,
  makes: null,
  blocked_by_ids: [],
  after_ids: [],
  body: "",
  extra: {},
  deleted: false,
};

const aChange = {
  stamp: "1765700000000-0000-phone",
  table: "tasks",
  row: id,
  column: "due",
  value: "2026-12-15",
  node: "phone",
};

describe("stamp", () => {
  it("formats 13 digits, 4 hex digits and the node", () => {
    expect(formatStamp({ ms: 1765700000000, counter: 10, node: "phone" })).toBe(
      "1765700000000-000a-phone",
    );
  });

  it("pads a small time so it still sorts as text", () => {
    expect(formatStamp({ ms: 5, counter: 0, node: "athena" })).toBe("0000000000005-0000-athena");
  });

  it("round trips through parse", () => {
    const parts = { ms: 1765700000123, counter: 0xbeef, node: "desk-top" };
    expect(parseStamp(formatStamp(parts))).toEqual(parts);
  });

  it.each([
    ["ms too long", { ms: 10_000_000_000_000, counter: 0, node: "phone" }],
    ["ms negative", { ms: -1, counter: 0, node: "phone" }],
    ["ms fractional", { ms: 1.5, counter: 0, node: "phone" }],
    ["counter past 4 hex digits", { ms: 1, counter: 0x10000, node: "phone" }],
    ["counter negative", { ms: 1, counter: -1, node: "phone" }],
    ["node with a capital", { ms: 1, counter: 0, node: "Phone" }],
    ["node empty", { ms: 1, counter: 0, node: "" }],
  ])("refuses %s", (_label, parts) => {
    expect(() => formatStamp(parts)).toThrow();
  });

  it.each([
    "1765700000000-000A-phone",
    "176570000000-0000-phone",
    "1765700000000-000-phone",
    "1765700000000-0000-",
    "1765700000000_0000_phone",
    "",
  ])("rejects %j", (value) => {
    expect(stamp.safeParse(value).success).toBe(false);
  });

  it("orders by time, then counter, then node, as plain text", () => {
    const ordered = [
      formatStamp({ ms: 9, counter: 0, node: "b" }),
      formatStamp({ ms: 10, counter: 0, node: "a" }),
      formatStamp({ ms: 10, counter: 1, node: "a" }),
      formatStamp({ ms: 10, counter: 0xa, node: "a" }),
      formatStamp({ ms: 10, counter: 0xa, node: "b" }),
      formatStamp({ ms: 1_000_000_000_000, counter: 0, node: "a" }),
    ];
    expect([...ordered].sort()).toEqual(ordered);
    expect(compareStamps(ordered[0], ordered[1])).toBe(-1);
    expect(compareStamps(ordered[1], ordered[0])).toBe(1);
    expect(compareStamps(ordered[2], ordered[2])).toBe(0);
  });
});

describe("rowId", () => {
  it("is 20 lowercase hex digits", () => {
    expect(rowId.safeParse(id).success).toBe(true);
    for (const bad of ["", "ABCDEF0123456789ABCD", "0123456789abcdef012", "0123456789abcdef01234", "x123456789abcdef0123"]) {
      expect(rowId.safeParse(bad).success).toBe(false);
    }
  });
});

describe("taskRow", () => {
  it("takes a plain task", () => {
    expect(taskRow.parse(task)).toEqual(task);
  });

  it("takes a deed with a status", () => {
    expect(taskRow.safeParse({ ...task, kind: "deeds", status: "backlog" }).success).toBe(true);
  });

  it("refuses a deed with no status", () => {
    const result = taskRow.safeParse({ ...task, kind: "deeds" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["status"]);
  });

  it("refuses a status on a task", () => {
    expect(taskRow.safeParse({ ...task, status: "active" }).success).toBe(false);
  });

  it("takes a quest with a due date and a series with makes", () => {
    const quest = { ...task, kind: "quests", due: "2026-12-10T19:00" };
    expect(taskRow.safeParse(quest).success).toBe(true);
    expect(taskRow.safeParse({ ...quest, due: "2026-12-10" }).success).toBe(true);
    const series = { ...task, kind: "series", makes: "quests", recurrence: "FREQ=WEEKLY" };
    expect(taskRow.safeParse(series).success).toBe(true);
    expect(taskRow.safeParse({ ...series, makes: "tasks" }).success).toBe(true);
  });

  it("refuses a quest with no due date", () => {
    const result = taskRow.safeParse({ ...task, kind: "quests" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["due"]);
  });

  it("refuses a series with no makes, a bad makes or a due date", () => {
    const series = { ...task, kind: "series", makes: "tasks" };
    expect(taskRow.safeParse({ ...series, makes: null }).success).toBe(false);
    expect(taskRow.safeParse({ ...series, makes: "deeds" }).success).toBe(false);
    expect(taskRow.safeParse({ ...series, due: "2026-12-10" }).success).toBe(false);
  });

  it("refuses makes on any kind but a series", () => {
    expect(taskRow.safeParse({ ...task, makes: "tasks" }).success).toBe(false);
    expect(
      taskRow.safeParse({ ...task, kind: "quests", due: "2026-12-10", makes: "tasks" }).success,
    ).toBe(false);
  });

  it("refuses a status on a quest and a series", () => {
    expect(
      taskRow.safeParse({ ...task, kind: "quests", due: "2026-12-10", status: "active" }).success,
    ).toBe(false);
    expect(
      taskRow.safeParse({ ...task, kind: "series", makes: "tasks", status: "active" }).success,
    ).toBe(false);
  });

  it("refuses a key no column carries", () => {
    expect(taskRow.safeParse({ ...task, priority: 1 }).success).toBe(false);
  });

  it("refuses a missing column", () => {
    const { body: _body, ...rest } = task;
    expect(taskRow.safeParse(rest).success).toBe(false);
  });

  it("keeps links as row ids only", () => {
    expect(taskRow.safeParse({ ...task, list_id: "[[Focus]]" }).success).toBe(false);
    expect(taskRow.safeParse({ ...task, blocked_by_ids: [other] }).success).toBe(true);
  });

  it("takes extra values as the parser reads them", () => {
    const extra = { tags: ["a", "b"], repo: "x", note: null };
    expect(taskRow.parse({ ...task, extra }).extra).toEqual(extra);
    expect(taskRow.safeParse({ ...task, extra: { n: 1 } }).success).toBe(false);
  });
});

describe("listRow", () => {
  const list = { id, name: "Focus", created: "2026-10-23", body: "", extra: {}, deleted: false };

  it("takes a list", () => {
    expect(listRow.parse(list)).toEqual(list);
  });

  it("holds a date, not a datetime", () => {
    expect(listRow.safeParse({ ...list, created: "2026-10-23T09:00" }).success).toBe(false);
  });
});

describe("change", () => {
  it("takes a change that sets one column", () => {
    expect(change.parse(aChange)).toEqual(aChange);
  });

  it("takes a null that clears a nullable column", () => {
    expect(change.safeParse({ ...aChange, value: null }).success).toBe(true);
  });

  it("refuses null in a column that is never null", () => {
    expect(change.safeParse({ ...aChange, column: "created", value: null }).success).toBe(false);
    expect(change.safeParse({ ...aChange, column: "reminders", value: null }).success).toBe(false);
  });

  it("refuses a value in the wrong form", () => {
    const refused = [
      { column: "due", value: "tomorrow" },
      { column: "list_id", value: "Focus" },
      { column: "sort_order", value: 1.5 },
      { column: "deleted", value: 1 },
      { column: "reminders", value: ["2026-12-15"] },
      { column: "alert_weight", value: "loud" },
      { column: "status", value: "[[active]]" },
    ];
    for (const patch of refused) {
      expect(change.safeParse({ ...aChange, ...patch }).success, patch.column).toBe(false);
    }
  });

  it("tombstones and restores through deleted", () => {
    expect(change.safeParse({ ...aChange, column: "deleted", value: true }).success).toBe(true);
    expect(change.safeParse({ ...aChange, column: "deleted", value: false }).success).toBe(true);
  });

  it("refuses a column the table does not have", () => {
    expect(change.safeParse({ ...aChange, column: "priority", value: 1 }).success).toBe(false);
    expect(change.safeParse({ ...aChange, column: "id", value: other }).success).toBe(false);
    expect(change.safeParse({ ...aChange, column: "constructor", value: 1 }).success).toBe(false);
    expect(change.safeParse({ ...aChange, table: "lists", column: "due", value: null }).success).toBe(false);
  });

  it("takes a list column on a list", () => {
    expect(change.safeParse({ ...aChange, table: "lists", column: "name", value: "Focus" }).success).toBe(true);
  });

  it("refuses a node that is not the stamp's node", () => {
    expect(change.safeParse({ ...aChange, node: "desktop" }).success).toBe(false);
  });

  it("refuses an unknown table, a bad row and a stray key", () => {
    expect(change.safeParse({ ...aChange, table: "notes" }).success).toBe(false);
    expect(change.safeParse({ ...aChange, row: "Buy milk" }).success).toBe(false);
    expect(change.safeParse({ ...aChange, seq: 3 }).success).toBe(false);
  });

  it("has a change form for every column of a row", () => {
    const row = taskRow.parse({
      ...task,
      kind: "deeds",
      status: "active",
      title: "t",
      due: "2026-12-15",
      completed: "2026-12-16T10:00:00",
      recurrence: "FREQ=DAILY",
      previous_id: other,
      reminders: ["2026-12-15T09:00"],
      list_id: other,
      sort_order: 2,
      alert_weight: "harsh",
      series_id: other,
      makes: null,
      blocked_by_ids: [other],
      after_ids: [other],
      body: "text\n",
      extra: { tags: ["a"], repo: "r", empty: null },
      deleted: true,
    });
    for (const column of taskColumnNames) {
      const value = row[column];
      const result = change.safeParse({ ...aChange, column, value });
      expect(result.success, column).toBe(true);
    }
    const list = { name: "Focus", created: "2026-10-23", body: "", extra: {}, deleted: false };
    for (const column of listColumnNames) {
      const result = change.safeParse({ ...aChange, table: "lists", column, value: list[column] });
      expect(result.success, column).toBe(true);
    }
  });
});
