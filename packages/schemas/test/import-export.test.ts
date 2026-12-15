import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyPull,
  change,
  Clock,
  exportNotes,
  importNotes,
  loadPlan,
  nextRepeatId,
  noteRowId,
  parseFrontmatter,
  pendingChanges,
  planImport,
  readListRow,
  readTaskRow,
  writeCells,
  type Db,
  type NoteFile,
  type RowId,
  type TaskRow,
} from "../src/index.js";
import { openSqlite } from "../src/sqlite.js";
import type { SqliteDb } from "../src/sqlite.js";
import { expectedListValues, expectedValues, same } from "./note-fixtures.js";

const base = 1_800_000_000_000;
const dirs: string[] = [];
const open: SqliteDb[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function freshDb(node = "athena"): { db: SqliteDb; clock: Clock } {
  const dir = mkdtempSync(join(tmpdir(), "import-export-"));
  dirs.push(dir);
  const db = openSqlite(join(dir, "tasks.db"));
  open.push(db);
  return { db, clock: new Clock(db, node, { now: () => base }) };
}

const note = (...lines: string[]) => `---\n${lines.join("\n")}\n---\n`;

const files: NoteFile[] = [
  { path: "Dock/Focus.md", text: `${note('kind: "[[lists]]"', "created: 2026-10-23", "icon: star")}A list body\n` },
  { path: "Dock/Buy milk.md", text: note('kind: "[[tasks]]"', "created: 2026-12-14") },
  {
    path: "Dock/Water plants 2026-12-06.md",
    text: note(
      'kind: "[[tasks]]"',
      "created: 2026-11-29",
      "due: 2026-12-06T09:00",
      "recurrence: FREQ=WEEKLY",
      "completed: 2026-12-06T09:05",
    ),
  },
  {
    path: "Dock/Water plants 2026-12-13.md",
    text: note(
      'kind: "[[tasks]]"',
      "created: 2026-12-06",
      "due: 2026-12-13T09:00",
      "recurrence: FREQ=WEEKLY",
      "completed: 2026-12-13T09:02",
      'recurrence previous: "[[Water plants 2026-12-06]]"',
    ),
  },
  {
    path: "Dock/Water plants.md",
    text: `${note(
      'kind: "[[tasks]]"',
      "created: 2026-12-13",
      "title: Water the plants: all of them",
      "due: 2026-12-20T09:00",
      "reminders:",
      "  - 2026-12-20T08:00",
      "  - 2026-12-20T08:30",
      "recurrence: FREQ=WEEKLY",
      'recurrence previous: "[[Water plants 2026-12-13]]"',
      'list: "[[Focus]]"',
      "order: 3",
      "alert weight: harsh",
      'blocked by:\n  - "[[Pay rent]]"\n  - "[[Gone note]]"',
      'after:\n  - "[[Buy milk]]"',
      'series: "[[Weekly chores]]"',
      "tags:\n  - home\n  - plants",
      "note:",
    )}Body line one\n\nBody 日本語 line two, no final newline`,
  },
  { path: "Dock/Pay rent.md", text: note("kind: tasks", "created: 2026-12-02", "list: Focus") },
  {
    path: "Dock/Learn Rust.md",
    text: `${note(
      "kind: deeds",
      "created: 2026-11-01",
      "status: backlog",
      'categories:\n  - "[[Waypoints/Craft]]"',
      'parent deed: "[[Dock/Big idea]]"',
    )}- [ ] read the book\n`,
  },
  {
    path: "Dock/Ship the app.md",
    text: note('kind: "[[deeds]]"', "created: 2026-11-01", 'status: "[[done]]"', "completed: 2026-12-01", 'blocked by:\n  - "[[Learn Rust]]"'),
  },
  { path: "Dock/Old chain.md", text: note('kind: "[[tasks]]"', "created: 2026-10-01", 'recurrence previous: "[[Gone chain]]"') },
  { path: "Notes/A thought.md", text: note('kind: "[[notes]]"') },
  { path: "Dock/Big quest.md", text: note('kind: "[[quests]]"', "created: 2026-12-01", "due: 2026-12-10T19:00") },
  { path: "Dock/Broken.md", text: note('kind: "[[tasks]]"') },
  { path: "Dock/Template.md", text: note('kind: "[[tasks]]"', "created: <% tp.file.creation_date() %>") },
  { path: "Inbox/Buy milk.md", text: note('kind: "[[tasks]]"', "created: 2026-12-15") },
];

function importedFresh(): SqliteDb {
  const { db, clock } = freshDb("other");
  importNotes(db, clock, files);
  return db;
}

function rowsByName(db: Db): Map<string, Record<string, unknown>> {
  const names = new Map<string, string>();
  const ids = db.all<{ id: RowId }>("SELECT id FROM tasks").map((row) => row.id);
  const lists = db.all<{ id: RowId }>("SELECT id FROM lists").map((row) => row.id);
  for (const id of ids) names.set(id, readTaskRow(db, id)!.name);
  for (const id of lists) names.set(id, readListRow(db, id)!.name);
  const swap = (value: unknown): unknown =>
    typeof value === "string" ? (names.get(value) ?? value) : Array.isArray(value) ? value.map(swap) : value;
  const out = new Map<string, Record<string, unknown>>();
  for (const id of ids) {
    const { id: _id, ...row } = readTaskRow(db, id)!;
    for (const key of ["previous_id", "series_id", "list_id", "blocked_by_ids", "after_ids"] as const) {
      (row as Record<string, unknown>)[key] = swap(row[key]);
    }
    out.set(`tasks/${row.name}`, row);
  }
  for (const id of lists) {
    const { id: _id, ...row } = readListRow(db, id)!;
    out.set(`lists/${row.name}`, row);
  }
  return out;
}

describe("planImport", () => {
  const plan = planImport(files);
  const task = (name: string): TaskRow => plan.tasks.find((row) => row.name === name)!;

  it("reads work notes by kind, in any folder", () => {
    expect(plan.tasks.map((row) => row.name).sort()).toEqual([
      "Big quest",
      "Buy milk",
      "Learn Rust",
      "Old chain",
      "Pay rent",
      "Ship the app",
      "Water plants",
      "Water plants 2026-12-06",
      "Water plants 2026-12-13",
    ]);
    expect(plan.lists.map((row) => row.name)).toEqual(["Focus"]);
    expect(plan.ignored).toBe(1);
  });

  it("lists each note that fails with its reasons", () => {
    expect(plan.failed).toEqual([
      { path: "Dock/Broken.md", kind: "tasks", errors: expect.arrayContaining([expect.stringContaining("created")]) },
      { path: "Dock/Template.md", kind: "tasks", errors: expect.arrayContaining([expect.stringContaining("created")]) },
      { path: "Inbox/Buy milk.md", kind: "tasks", errors: ["name: Buy milk is already the name of Dock/Buy milk.md"] },
    ]);
  });

  it("maps a quest to a row of its own kind", () => {
    expect(task("Big quest")).toMatchObject({ kind: "quests", due: "2026-12-10T19:00", makes: null });
  });

  it("gives a note the hash of its path", () => {
    expect(task("Buy milk").id).toBe(noteRowId("Dock/Buy milk.md"));
    expect(plan.lists[0].id).toBe(noteRowId("Dock/Focus.md"));
    expect(noteRowId("Dock/Buy milk.md")).toMatch(/^[0-9a-f]{20}$/);
    expect(() => noteRowId("/home/me/vault/Dock/Buy milk.md")).toThrow();
  });

  it("gives a repeat's next occurrence the sync core's id", () => {
    const first = task("Water plants 2026-12-06");
    const second = task("Water plants 2026-12-13");
    const third = task("Water plants");
    expect(first.id).toBe(noteRowId("Dock/Water plants 2026-12-06.md"));
    expect(second.id).toBe(nextRepeatId(first.id, "2026-12-13T09:00"));
    expect(third.id).toBe(nextRepeatId(second.id, "2026-12-20T09:00"));
    expect(second.previous_id).toBe(first.id);
    expect(third.previous_id).toBe(second.id);
  });

  it("keeps the path id when the predecessor is gone", () => {
    expect(task("Old chain").id).toBe(noteRowId("Dock/Old chain.md"));
  });

  it("points every link at a final id and keeps a missing link by name", () => {
    const row = task("Water plants");
    expect(row.list_id).toBe(plan.lists[0].id);
    expect(row.blocked_by_ids).toEqual([task("Pay rent").id]);
    expect(row.after_ids).toEqual([task("Buy milk").id]);
    expect(row.extra).toMatchObject({
      "_unresolved blocked by": ["Gone note"],
      "_unresolved series": "Weekly chores",
      tags: ["home", "plants"],
      note: null,
    });
    expect(task("Old chain").extra).toMatchObject({ "_unresolved recurrence previous": "Gone chain" });
  });

  it("does not link to a note that failed", () => {
    const linked = planImport([
      ...files,
      { path: "Dock/Linker.md", text: note('kind: "[[tasks]]"', "created: 2026-12-01", 'after:\n  - "[[Broken]]"') },
    ]);
    const row = linked.tasks.find((item) => item.name === "Linker")!;
    expect(row.after_ids).toEqual([]);
    expect(row.extra["_unresolved after"]).toEqual(["Broken"]);
  });

  it("lets a valid note keep a name that a failed note shared", () => {
    const result = planImport([
      { path: "Dock/A/Foo.md", text: note('kind: "[[tasks]]"') },
      { path: "Dock/B/Foo.md", text: note('kind: "[[tasks]]"', "created: 2026-12-01") },
    ]);
    expect(result.tasks.map((row) => row.name)).toEqual(["Foo"]);
    expect(result.failed.map((item) => item.path)).toEqual(["Dock/A/Foo.md"]);
  });

  it("gives the same rows for any file order", () => {
    expect(planImport([...files].reverse())).toEqual(plan);
  });

  it("keeps the path id for a sibling that would take a taken id, and for a cycle", () => {
    const sibling = (name: string) => ({
      path: `Dock/${name}.md`,
      text: note('kind: "[[tasks]]"', "created: 2026-12-01", "due: 2026-12-20", 'recurrence previous: "[[Parent]]"'),
    });
    const result = planImport([
      { path: "Dock/Parent.md", text: note('kind: "[[tasks]]"', "created: 2026-12-01", "due: 2026-12-13") },
      sibling("Twin a"),
      sibling("Twin b"),
      { path: "Dock/Cycle a.md", text: note('kind: "[[tasks]]"', "created: 2026-12-01", "due: 2026-12-02", 'recurrence previous: "[[Cycle b]]"') },
      { path: "Dock/Cycle b.md", text: note('kind: "[[tasks]]"', "created: 2026-12-01", "due: 2026-12-03", 'recurrence previous: "[[Cycle a]]"') },
    ]);
    const get = (name: string) => result.tasks.find((row) => row.name === name)!;
    const parent = get("Parent").id;
    expect(get("Twin a").id).toBe(nextRepeatId(parent, "2026-12-20"));
    expect(get("Twin b").id).toBe(noteRowId("Dock/Twin b.md"));
    expect(new Set(result.tasks.map((row) => row.id)).size).toBe(result.tasks.length);
    expect(get("Cycle a").id).toBe(noteRowId("Dock/Cycle a.md"));
    expect(get("Cycle b").id).toBe(noteRowId("Dock/Cycle b.md"));
  });
});

describe("quests and series", () => {
  const set: NoteFile[] = [
    {
      path: "Dock/Figure drawing.md",
      text: note('kind: "[[series]]"', "created: 2026-12-01", 'makes: "[[quests]]"', "recurrence: FREQ=WEEKLY", "tags:\n  - art"),
    },
    {
      path: "Dock/Figure drawing 2026-12-10.md",
      text: note('kind: "[[quests]]"', "created: 2026-12-01", "due: 2026-12-10T19:00", 'series: "[[Figure drawing]]"'),
    },
    {
      path: "Dock/Read.md",
      text: note('kind: "[[series]]"', "created: 2026-12-02", 'makes: "[[tasks]]"'),
    },
    {
      path: "Dock/Read 2026-12-11.md",
      text: note('kind: "[[tasks]]"', "created: 2026-12-02", "due: 2026-12-11", 'series: "[[Read]]"'),
    },
  ];

  it("imports both kinds and resolves a dated note's series", () => {
    const plan = planImport(set);
    expect(plan.failed).toEqual([]);
    const byName = (name: string) => plan.tasks.find((row) => row.name === name)!;
    expect(byName("Figure drawing")).toMatchObject({ kind: "series", makes: "quests" });
    expect(byName("Figure drawing 2026-12-10")).toMatchObject({
      kind: "quests",
      series_id: byName("Figure drawing").id,
    });
    expect(byName("Read 2026-12-11").series_id).toBe(byName("Read").id);
  });

  it("loads them, reads them back and imports twice with no new cell", () => {
    const { db, clock } = freshDb();
    const report = importNotes(db, clock, set);
    expect(report.load.created).toBe(4);
    for (const row of planImport(set).tasks) expect(readTaskRow(db, row.id)).toEqual(row);
    expect(importNotes(db, clock, [...set].reverse()).load).toEqual({ created: 0, kept: 4, cells: 0 });
  });

  it("exports them with the same names and the same values", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, set);
    const result = exportNotes(db);
    expect(result.skipped).toEqual([]);
    expect(result.missingLinks).toEqual([]);
    expect(result.notes.map((item) => item.path)).toEqual([
      "Tasks/Figure drawing 2026-12-10.md",
      "Tasks/Figure drawing.md",
      "Tasks/Read 2026-12-11.md",
      "Tasks/Read.md",
    ]);
    const seriesText = result.notes.find((item) => item.path === "Tasks/Figure drawing.md")!.text;
    const values = parseFrontmatter("x.md", seriesText).values;
    expect(values).toMatchObject({ kind: "[[series]]", makes: "[[quests]]", recurrence: "FREQ=WEEKLY", tags: ["art"] });
    const questText = result.notes.find((item) => item.path === "Tasks/Figure drawing 2026-12-10.md")!.text;
    expect(parseFrontmatter("x.md", questText).values.series).toBe("[[Figure drawing]]");
    const back = planImport(result.notes);
    expect(back.failed).toEqual([]);
    const shape = (rows: TaskRow[]) =>
      rows
        .map((row) => [row.name, row.kind, row.makes, row.recurrence, row.due, row.extra])
        .sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1));
    expect(shape(back.tasks)).toEqual(shape(planImport(set).tasks));
    const named = (rows: TaskRow[], name: string) => rows.find((row) => row.name === name)!;
    expect(named(back.tasks, "Read 2026-12-11").series_id).toBe(named(back.tasks, "Read").id);
  });
});

describe("a series that is ticked", () => {
  const series: NoteFile = {
    path: "Dock/Read.md",
    text: note('kind: "[[series]]"', "created: 2026-12-02", 'makes: "[[tasks]]"', "completed: 2026-12-05", "reminders:\n  - 2026-12-06T09:00", 'list: "[[Focus]]"'),
  };
  const focus = files.find((file) => file.path === "Dock/Focus.md")!;

  it("owns completed in its column and keeps the other properties in extra", () => {
    const row = planImport([series, focus]).tasks[0];
    expect(row).toMatchObject({ completed: "2026-12-05", reminders: [], list_id: null });
    expect(row.extra).toEqual({ reminders: ["2026-12-06T09:00"], list: "[[Focus]]" });
    expect(row.extra.completed).toBeUndefined();
  });

  it("exports the column, so an unticked series no longer reads as done", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, [series, focus]);
    const id = noteRowId("Dock/Read.md");
    const read = () =>
      parseFrontmatter("x.md", exportNotes(db).notes.find((item) => item.path === "Tasks/Read.md")!.text).values;
    expect(read().completed).toBe("2026-12-05");
    writeCells(db, clock, "tasks", id, { completed: null });
    expect(read().completed).toBeUndefined();
    writeCells(db, clock, "tasks", id, { completed: "2026-12-09" });
    expect(read().completed).toBe("2026-12-09");
    expect(read().list).toBe("[[Focus]]");
  });

  it("refuses a completed that is not a date", () => {
    const bad = { ...series, text: note('kind: "[[series]]"', "created: 2026-12-02", 'makes: "[[tasks]]"', "completed: soon") };
    expect(planImport([bad]).failed).toHaveLength(1);
  });
});

describe("importNotes", () => {
  it("loads the plan's rows", () => {
    const { db, clock } = freshDb();
    const report = importNotes(db, clock, files);
    expect(report).toMatchObject({ tasks: 9, lists: 1, load: { created: 10, kept: 0 } });
    expect(report.failed).toHaveLength(3);
    const plan = planImport(files);
    for (const row of plan.tasks) expect(readTaskRow(db, row.id)).toEqual(row);
    for (const row of plan.lists) expect(readListRow(db, row.id)).toEqual(row);
  });

  it("merges a second import and never doubles", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, files);
    const rows = rowsByName(db);
    const pending = pendingChanges(db).length;
    const second = importNotes(db, clock, [...files].reverse());
    expect(second.load).toEqual({ created: 0, kept: 10, cells: 0 });
    expect(rowsByName(db)).toEqual(rows);
    expect(pendingChanges(db)).toHaveLength(pending);
    expect(db.all("SELECT id FROM tasks")).toHaveLength(9);
  });

  it("merges an import into a database athena loaded on another run", () => {
    const first = freshDb("athena");
    importNotes(first.db, first.clock, files);
    const other = freshDb("athena");
    importNotes(other.db, other.clock, files.slice(0, 6));
    importNotes(other.db, other.clock, files);
    expect(rowsByName(other.db)).toEqual(rowsByName(first.db));
  });

  it("keeps an edit the database holds", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, files);
    const id = noteRowId("Dock/Buy milk.md");
    writeCells(db, clock, "tasks", id, { title: "Buy oat milk" });
    const again = importNotes(db, clock, files);
    expect(again.load).toEqual({ created: 0, kept: 10, cells: 0 });
    expect(readTaskRow(db, id)!.title).toBe("Buy oat milk");
  });

  it("adds a note that is new and keeps the rest", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, files);
    const more = [...files, { path: "Dock/New one.md", text: note('kind: "[[tasks]]"', "created: 2026-12-16") }];
    expect(importNotes(db, clock, more).load).toMatchObject({ created: 1, kept: 10 });
  });

  it("finishes the rows a killed import left", () => {
    const { db, clock } = freshDb();
    const plan = planImport(files);
    loadPlan(db, clock, { lists: plan.lists, tasks: plan.tasks.slice(0, 3) });
    const rest = importNotes(db, clock, files);
    expect(rest.load).toMatchObject({ created: 6, kept: 4 });
    expect(rowsByName(db)).toEqual(rowsByName(importedFresh()));
  });

  it("writes JSON values, skips default cells and puts one stamp on each", () => {
    const { db, clock } = freshDb();
    importNotes(db, clock, files);
    const changes = pendingChanges(db);
    for (const record of changes) expect(change.safeParse(record).success).toBe(true);
    const plants = planImport(files).tasks.find((row) => row.name === "Water plants")!.id;
    const of = (column: string) => changes.find((record) => record.row === plants && record.column === column)!;
    expect(of("reminders").value).toEqual(["2026-12-20T08:00", "2026-12-20T08:30"]);
    expect(of("extra").value).toMatchObject({ tags: ["home", "plants"], note: null });
    expect(of("sort_order").value).toBe(3);
    expect(changes.find((record) => record.row === noteRowId("Dock/Buy milk.md") && record.column === "reminders")).toBeUndefined();
    expect(new Set(changes.map((record) => record.stamp)).size).toBe(changes.length);
  });

  it("applies in any order, a link before its target", () => {
    const source = freshDb("athena");
    importNotes(source.db, source.clock, files);
    const changes = pendingChanges(source.db);
    const target = freshDb("phone");
    const rows = [...new Set(changes.map((record) => record.row))].reverse();
    const reordered = rows.flatMap((row) => changes.filter((record) => record.row === row));
    applyPull(target.db, target.clock, { changes: reordered, seq: changes.length, now: base });
    expect(rowsByName(target.db)).toEqual(rowsByName(source.db));
  });

  it("loadPlan alone takes a plan", () => {
    const { db, clock } = freshDb();
    const result = loadPlan(db, clock, planImport(files));
    expect(result).toMatchObject({ created: 10, kept: 0 });
  });
});

describe("exportNotes", () => {
  function exported() {
    const { db, clock } = freshDb();
    importNotes(db, clock, files);
    return { db, clock, result: exportNotes(db) };
  }
  const original = (name: string) => files.find((file) => file.path.endsWith(`/${name}.md`))!;

  it("writes the same file names under Tasks, Tasks/Lists and Deeds", () => {
    const { result } = exported();
    expect(result.notes.map((item) => item.path).sort()).toEqual([
      "Deeds/Learn Rust.md",
      "Deeds/Ship the app.md",
      "Tasks/Big quest.md",
      "Tasks/Buy milk.md",
      "Tasks/Lists/Focus.md",
      "Tasks/Old chain.md",
      "Tasks/Pay rent.md",
      "Tasks/Water plants 2026-12-06.md",
      "Tasks/Water plants 2026-12-13.md",
      "Tasks/Water plants.md",
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.missingLinks).toEqual([]);
  });

  it("gives back every field and every body byte", () => {
    const { result } = exported();
    for (const item of result.notes) {
      const name = item.path.split("/").pop()!.replace(/\.md$/, "");
      const source = original(name);
      const back = parseFrontmatter(`${name}.md`, item.text);
      const was = parseFrontmatter(`${name}.md`, source.text);
      const { generated, ...values } = back.values;
      expect(generated, item.path).toMatch(/^read only copy of the tasks database, [0-9a-f]{12}$/);
      const wanted = item.path.startsWith("Tasks/Lists/") ? expectedListValues(was.values) : expectedValues(was.values);
      expect(same(values, wanted), `${item.path}: ${JSON.stringify(values)} vs ${JSON.stringify(wanted)}`).toBe(true);
      expect(back.body, item.path).toBe(was.body);
    }
  });

  it("puts a link with no target back", () => {
    const { result } = exported();
    const text = result.notes.find((item) => item.path === "Tasks/Water plants.md")!.text;
    const values = parseFrontmatter("x.md", text).values;
    expect(values["blocked by"]).toEqual(["[[Pay rent]]", "[[Gone note]]"]);
    expect(values.series).toBe("[[Weekly chores]]");
    expect(values["recurrence previous"]).toBe("[[Water plants 2026-12-13]]");
  });

  it("imports its own copy back to the same rows", () => {
    const first = exported();
    const second = freshDb();
    const copy = first.result.notes.map((item) => ({ path: item.path, text: item.text }));
    const report = importNotes(second.db, second.clock, copy);
    expect(report.failed).toEqual([]);
    expect(rowsByName(second.db)).toEqual(rowsByName(first.db));
    expect(exportNotes(second.db).notes).toEqual(first.result.notes);
  });

  it("leaves a deleted row out and still names it in a link", () => {
    const { db, clock } = exported();
    writeCells(db, clock, "tasks", noteRowId("Dock/Pay rent.md"), { deleted: true });
    const result = exportNotes(db);
    expect(result.notes.some((item) => item.path === "Tasks/Pay rent.md")).toBe(false);
    const text = result.notes.find((item) => item.path === "Tasks/Water plants.md")!.text;
    expect(parseFrontmatter("x.md", text).values["blocked by"]).toEqual(["[[Pay rent]]", "[[Gone note]]"]);
  });

  it("skips a name that is not a file name or that another row holds", () => {
    const { db, clock } = exported();
    const make = (id: string, name: string) =>
      writeCells(db, clock, "tasks", id as RowId, { kind: "tasks", name, created: "2026-12-15" });
    make("a".repeat(20), "../escape");
    make("b".repeat(20), "sub/dir");
    make("c".repeat(20), ".hidden");
    make("d".repeat(20), "buy MILK");
    make("9".repeat(20), "two\nlines");
    make("8".repeat(20), " padded");
    const result = exportNotes(db);
    expect(result.skipped.map((item) => item.reason).sort()).toEqual([
      "name is already the name of Tasks/Buy milk.md",
      ...Array(5).fill("name is not a safe file name"),
    ]);
    expect(result.notes.every((item) => !item.path.includes(".."))).toBe(true);
  });

  it("lists a link whose row has not arrived", () => {
    const { db, clock } = exported();
    writeCells(db, clock, "tasks", noteRowId("Dock/Buy milk.md"), { after_ids: ["f".repeat(20)] });
    expect(exportNotes(db).missingLinks).toEqual([
      { path: "Tasks/Buy milk.md", property: "after", target: "f".repeat(20) },
    ]);
  });

  it("lists a row that cannot be read and still writes the rest", () => {
    const { db } = exported();
    db.run("INSERT INTO tasks(id) VALUES(?)", "e".repeat(20));
    const result = exportNotes(db);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toMatch(/^unreadable/);
    expect(result.notes).toHaveLength(10);
  });
});
