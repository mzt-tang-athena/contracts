import { describe, expect, it } from "vitest";
import {
  change,
  listRowFromNote,
  parseFrontmatter,
  taskColumnNames,
  taskNoteValues,
  taskRowFromNote,
  unresolvedPrefix,
} from "../src/index.js";
import { expectedValues, same } from "./note-fixtures.js";
import { idOf, mapNotes, type File } from "./map-notes.js";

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

describe("quests and series", () => {
  const map = (text: string, ids = { task: () => undefined, list: () => undefined }) =>
    taskRowFromNote("x.md", text, idOf("x"), ids as never);
  const series = note(
    'kind: "[[series]]"',
    "created: 2026-12-01",
    "title: Figure drawing",
    'makes: "[[quests]]"',
    "recurrence: FREQ=WEEKLY",
    'list: "[[Focus]]"',
    "tags:\n  - art",
  );
  const quest = note(
    'kind: "[[quests]]"',
    "created: 2026-12-01",
    "due: 2026-12-10T19:00",
    "reminders:\n  - 2026-12-10T18:00",
    'series: "[[Figure drawing]]"',
    'list: "[[Focus]]"',
  );

  it("maps a series to a row that holds only its title, rule and makes", () => {
    const result = map(series);
    expect(result.ok && result.row).toMatchObject({
      kind: "series",
      title: "Figure drawing",
      makes: "quests",
      recurrence: "FREQ=WEEKLY",
      due: null,
      status: null,
      list_id: null,
      extra: { list: "[[Focus]]", tags: ["art"] },
    });
  });

  it("maps a quest and links it to its series row", () => {
    const seriesId = idOf("Dock/Figure drawing.md");
    const result = map(quest, {
      task: (name: string) => (name === "Figure drawing" ? seriesId : undefined),
      list: () => undefined,
    } as never);
    expect(result.ok && result.row).toMatchObject({
      kind: "quests",
      due: "2026-12-10T19:00",
      makes: null,
      series_id: seriesId,
      reminders: ["2026-12-10T18:00"],
    });
  });

  it("gives a series and a quest back as the same values", () => {
    for (const text of [series, quest]) {
      const result = map(text);
      if (!result.ok) throw new Error(result.errors.join("; "));
      const back = taskNoteValues(result.row, { task: () => undefined, list: () => undefined });
      const values = parseFrontmatter("x.md", text).values;
      expect(same(back.values, expectedValues(values))).toBe(true);
    }
  });

  it("refuses a quest with no due and a series with no makes", () => {
    expect(map(note('kind: "[[quests]]"', "created: 2026-12-01")).ok).toBe(false);
    expect(map(note('kind: "[[series]]"', "created: 2026-12-01")).ok).toBe(false);
  });
});

describe("notes that fail", () => {
  const map = (text: string) => taskRowFromNote("x.md", text, idOf("x"), { task: () => undefined, list: () => undefined });

  it("reports a note the vocabulary refuses", () => {
    expect(map(note('kind: "[[deeds]]"', "created: 2026-12-01")).ok).toBe(false);
    expect(map(note('kind: "[[tasks]]"')).ok).toBe(false);
    expect(map("no frontmatter").ok).toBe(false);
  });

  it("reports a list note with no created date", () => {
    expect(listRowFromNote("x.md", note('kind: "[[lists]]"'), idOf("x")).ok).toBe(false);
  });
});
