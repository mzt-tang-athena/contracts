import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  change,
  listNoteValues,
  listRowFromNote,
  parseFrontmatter,
  taskColumnNames,
  taskNoteValues,
  taskRowFromNote,
  unresolvedPrefix,
  workKinds,
  type ListRow,
  type NoteValues,
  type RowId,
  type TaskRow,
} from "../src/index.js";

type File = { path: string; text: string };

const idOf = (path: string): RowId => createHash("sha1").update(path).digest("hex").slice(0, 20);
const bare = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/^\[\[|\]\]$/g, "") : "";
const link = (value: string) => (/^\[\[.*\]\]$/.test(value) ? value : `[[${value}]]`);
const linkValue = (value: string | string[] | null) =>
  value == null ? [] : (Array.isArray(value) ? value : [value]).map(link);

const emptied = (value: unknown) => value == null || (Array.isArray(value) && value.length === 0);

/** What a note's values read as once the documented normalizations apply. */
function expectedValues(raw: NoteValues): NoteValues {
  const out: NoteValues = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "lists") continue;
    if (key === "kind") out.kind = link(bare(value));
    else if (key === "status") {
      if (!emptied(value)) out.status = link(bare(value));
    } else if (["list", "recurrence previous", "series"].includes(key)) {
      if (!emptied(value)) out[key] = link(String(value));
    } else if (["blocked by", "after"].includes(key)) {
      if (!emptied(value)) out[key] = linkValue(value);
    } else if (key === "reminders") {
      if (!emptied(value)) out[key] = Array.isArray(value) ? value : [String(value)];
    } else if (key === "alert weight") {
      if (!emptied(value)) out[key] = value === "harsh" ? "harsh" : "quiet";
    } else if (["created", "title", "due", "completed", "recurrence", "order"].includes(key)) {
      if (!emptied(value)) out[key] = value;
    } else out[key] = value;
  }
  const legacy = raw.lists;
  if (out.list === undefined && !emptied(legacy)) {
    out.list = link(String(Array.isArray(legacy) ? legacy[0] : legacy));
  }
  return out;
}

function mapNotes(files: File[]) {
  const parsed = files.map((file) => {
    const name = file.path.split("/").pop()!.replace(/\.md$/, "");
    const values = parseFrontmatter(`${name}.md`, file.text).values;
    return { ...file, name, kind: bare(values.kind), values };
  });
  const taskIds = new Map<string, RowId>();
  const listIds = new Map<string, RowId>();
  for (const note of parsed) {
    if (note.kind === "lists") listIds.set(note.name, idOf(note.path));
    else if (note.kind === "tasks" || note.kind === "deeds") taskIds.set(note.name, idOf(note.path));
  }
  const ids = { task: (name: string) => taskIds.get(name), list: (name: string) => listIds.get(name) };
  const taskNames = new Map([...taskIds].map(([name, id]) => [id, name]));
  const listNames = new Map([...listIds].map(([name, id]) => [id, name]));
  const names = { task: (id: RowId) => taskNames.get(id), list: (id: RowId) => listNames.get(id) };

  const tasks: TaskRow[] = [];
  const lists: ListRow[] = [];
  const failures: string[] = [];
  const losses: string[] = [];
  for (const note of parsed) {
    const file = `${note.name}.md`;
    if (note.kind === "lists") {
      const result = listRowFromNote(file, note.text, idOf(note.path));
      if (!result.ok) failures.push(`${note.path}: ${result.errors.join("; ")}`);
      else {
        lists.push(result.row);
        const back = listNoteValues(result.row);
        if (!same(back.values, expectedListValues(note.values))) {
          losses.push(`${note.path}: list values differ`);
        }
        if (back.body !== parseFrontmatter(file, note.text).body) losses.push(`${note.path}: body differs`);
      }
    } else {
      const result = taskRowFromNote(file, note.text, idOf(note.path), ids);
      if (!result.ok) failures.push(`${note.path}: ${result.errors.join("; ")}`);
      else {
        tasks.push(result.row);
        const back = taskNoteValues(result.row, names);
        if (!same(back.values, expectedValues(note.values))) {
          losses.push(`${note.path}: ${JSON.stringify(back.values)} vs ${JSON.stringify(expectedValues(note.values))}`);
        }
        if (back.body !== parseFrontmatter(file, note.text).body) losses.push(`${note.path}: body differs`);
      }
    }
  }
  return { tasks, lists, failures, losses };
}

function expectedListValues(raw: NoteValues): NoteValues {
  return { ...raw, kind: "[[lists]]" };
}

function same(a: NoteValues, b: NoteValues): boolean {
  const norm = (values: NoteValues) =>
    JSON.stringify(Object.entries(values).sort(([x], [y]) => (x < y ? -1 : 1)));
  return norm(a) === norm(b);
}

const note = (...lines: string[]) => `---\n${lines.join("\n")}\n---\n`;

const synthetic: File[] = [
  { path: "Dock/Buy milk.md", text: note('kind: "[[tasks]]"', "created: 2026-12-14") },
  {
    path: "Dock/Water plants.md",
    text: `${note(
      'kind: "[[tasks]]"',
      "created: 2026-12-01T19:54:25",
      "title: Water the plants",
      "due: 2026-12-20T09:00",
      "reminders:",
      "  - 2026-12-20T08:00",
      "  - 2026-12-20T08:30",
      "recurrence: FREQ=WEEKLY",
      'recurrence previous: "[[Water plants 2026-12-13]]"',
      'list: "[[Focus]]"',
      "order: 3",
      "alert weight: harsh",
      "completed: 2026-12-21T10:00:00",
      'blocked by:\n  - "[[Pay rent]]"\n  - "[[Gone note]]"',
      'after:\n  - "[[Buy milk]]"',
      'series: "[[Weekly chores]]"',
      "tags:\n  - home\n  - plants",
      "repo: monkey-tasks",
      "note:",
    )}Body line one\n\nBody line two\n`,
  },
  {
    path: "Dock/Water plants 2026-12-13.md",
    text: note('kind: "[[tasks]]"', "created: 2026-12-06", 'recurrence previous: "[[Water plants 2026-12-06]]"'),
  },
  { path: "Dock/Pay rent.md", text: note("kind: tasks", "created: 2026-12-02", "list: Focus") },
  {
    path: "Dock/Learn Rust.md",
    text: `${note(
      "kind: deeds",
      "created: 2026-11-01",
      "status: backlog",
      "categories:\n  - \"[[Waypoints/Craft]]\"",
      'parent deed: "[[Dock/Big idea]]"',
      "title: Learn Rust",
    )}- [ ] read the book\n`,
  },
  {
    path: "Dock/Ship the app.md",
    text: note(
      'kind: "[[deeds]]"',
      "created: 2026-11-01",
      'status: "[[done]]"',
      "completed: 2026-12-01",
      'blocked by:\n  - "[[Learn Rust]]"',
    ),
  },
  {
    path: "Dock/Old list link.md",
    text: note('kind: "[[tasks]]"', "created: 2026-10-01", 'lists:\n  - "[[Focus]]"\n  - "[[Home]]"'),
  },
  {
    path: "Dock/Odd weight.md",
    text: note('kind: "[[tasks]]"', "created: 2026-10-02", "alert weight: loud", "title:", "due:"),
  },
  {
    path: "Dock/Empty weight.md",
    text: note('kind: "[[tasks]]"', "created: 2026-10-03", "alert weight:", "reminders:", "status:"),
  },
  { path: "Dock/Focus.md", text: `${note('kind: "[[lists]]"', "created: 2026-10-23", "icon: star")}A list body\n` },
];

describe("synthetic notes map to rows with no loss", () => {
  const mapped = mapNotes(synthetic);

  it("maps every note", () => {
    expect(mapped.failures).toEqual([]);
    expect(mapped.tasks).toHaveLength(9);
    expect(mapped.lists).toHaveLength(1);
  });

  it("loses nothing on the way back to values and body", () => {
    expect(mapped.losses).toEqual([]);
  });

  const byName = (name: string) => mapped.tasks.find((row) => row.name === name)!;

  it("turns resolved links into row ids", () => {
    const row = byName("Water plants");
    expect(row.list_id).toBe(mapped.lists[0].id);
    expect(row.previous_id).toBe(byName("Water plants 2026-12-13").id);
    expect(row.blocked_by_ids).toEqual([byName("Pay rent").id]);
    expect(row.after_ids).toEqual([byName("Buy milk").id]);
    expect(byName("Water plants 2026-12-13").previous_id).toBeNull();
    expect(byName("Pay rent").list_id).toBe(mapped.lists[0].id);
  });

  it("keeps a link with no row in extra, by property", () => {
    const row = byName("Water plants");
    expect(row.extra[`${unresolvedPrefix}recurrence previous`]).toBeUndefined();
    expect(row.extra[`${unresolvedPrefix}blocked by`]).toEqual(["Gone note"]);
    expect(row.extra[`${unresolvedPrefix}series`]).toBe("Weekly chores");
    expect(byName("Water plants 2026-12-13").extra[`${unresolvedPrefix}recurrence previous`]).toBe(
      "Water plants 2026-12-06",
    );
  });

  it("keeps unknown properties, empty ones too", () => {
    expect(byName("Water plants").extra).toMatchObject({
      tags: ["home", "plants"],
      repo: "monkey-tasks",
      note: null,
    });
    expect(byName("Learn Rust").extra).toMatchObject({
      categories: ['[[Waypoints/Craft]]'],
      "parent deed": "[[Dock/Big idea]]",
    });
  });

  it("reads a deed as a task row with a status", () => {
    expect(byName("Learn Rust")).toMatchObject({ kind: "deeds", status: "backlog" });
    expect(byName("Ship the app")).toMatchObject({
      kind: "deeds",
      status: "done",
      completed: "2026-12-01",
    });
    expect(byName("Ship the app").blocked_by_ids).toEqual([byName("Learn Rust").id]);
  });

  it("folds an old lists property into list_id", () => {
    expect(byName("Old list link").list_id).toBe(mapped.lists[0].id);
    expect(byName("Old list link").extra.lists).toBeUndefined();
    expect(byName("Old list link").extra[`${unresolvedPrefix}list`]).toBeUndefined();
  });

  it("reads alert weight as null when absent and quiet when unreadable", () => {
    expect(byName("Buy milk").alert_weight).toBeNull();
    expect(byName("Empty weight").alert_weight).toBeNull();
    expect(byName("Odd weight").alert_weight).toBe("quiet");
    expect(byName("Water plants").alert_weight).toBe("harsh");
  });

  it("keeps the order number and the body bytes", () => {
    expect(byName("Water plants").sort_order).toBe(3);
    expect(byName("Water plants").body).toBe("Body line one\n\nBody line two\n");
    expect(mapped.lists[0]).toMatchObject({ name: "Focus", created: "2026-10-23", extra: { icon: "star" }, body: "A list body\n" });
  });

  it("gives every column of every row a valid change", () => {
    for (const row of mapped.tasks) {
      for (const column of taskColumnNames) {
        const result = change.safeParse({
          stamp: "1765700000000-0000-athena",
          table: "tasks",
          row: row.id,
          column,
          value: row[column],
          node: "athena",
        });
        expect(result.success, `${row.name}.${column}`).toBe(true);
      }
    }
  });
});

describe("notes that have no row", () => {
  const map = (text: string) => taskRowFromNote("x.md", text, idOf("x"), { task: () => undefined, list: () => undefined });

  it("refuses a quest and a series for now", () => {
    expect(map(note('kind: "[[quests]]"', "created: 2026-12-01", "due: 2026-12-10T19:00"))).toEqual({
      ok: false,
      errors: ["kind: quests has no row"],
    });
    expect(map(note('kind: "[[series]]"', "created: 2026-12-01", 'makes: "[[tasks]]"')).ok).toBe(false);
  });

  it("reports a note the vocabulary refuses", () => {
    expect(map(note('kind: "[[deeds]]"', "created: 2026-12-01")).ok).toBe(false);
    expect(map(note('kind: "[[tasks]]"')).ok).toBe(false);
    expect(map("no frontmatter").ok).toBe(false);
  });

  it("reports a list note with no created date", () => {
    expect(listRowFromNote("x.md", note('kind: "[[lists]]"'), idOf("x")).ok).toBe(false);
  });
});

const vault = join(process.env.HOME ?? "", "vault", "main");

function liveFiles(): File[] {
  const files: File[] = [];
  for (const folder of ["Dock", "Tasks", "Deeds"]) {
    const dir = join(vault, folder);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!entry.endsWith(".md")) continue;
      const path = `${folder}/${entry}`;
      const text = readFileSync(join(dir, entry), "utf8");
      const kind = bare(parseFrontmatter(entry, text).values.kind);
      if ([...workKinds, "lists"].includes(kind)) files.push({ path, text });
    }
  }
  return files;
}

describe.skipIf(!existsSync(vault))("the live vault maps to rows with no loss", () => {
  const files = liveFiles();
  const mapped = mapNotes(files);

  it("finds work notes", () => {
    expect(mapped.tasks.length).toBeGreaterThan(0);
  });

  it("gives every task, deed and list note a row", () => {
    expect(mapped.failures).toEqual([]);
    expect(mapped.tasks.length + mapped.lists.length).toBe(files.length);
  });

  it("gives each note name one row", () => {
    const names = files.map((file) => file.path.split("/").pop());
    expect(new Set(names).size).toBe(names.length);
  });

  it("loses no property and no body byte", () => {
    expect(mapped.losses).toEqual([]);
  });
});
