import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Clock,
  exportNotes,
  importNotes,
  parseFrontmatter,
  pendingChanges,
  planImport,
  readListRow,
  readTaskRow,
  type Db,
  type NoteFile,
  workKinds,
  type RowId,
} from "../../src/index.js";
import { openSqlite } from "../../src/sqlite.js";
import { readNoteFiles } from "../../src/vault.js";
import { expectedListValues, expectedValues, same } from "../note-fixtures.js";

function rowsByName(db: Db): string[] {
  const names = new Map<string, string>();
  const ids = db.all<{ id: RowId }>("SELECT id FROM tasks").map((row) => row.id);
  const lists = db.all<{ id: RowId }>("SELECT id FROM lists").map((row) => row.id);
  for (const id of ids) names.set(id, readTaskRow(db, id)!.name);
  for (const id of lists) names.set(id, readListRow(db, id)!.name);
  const swap = (value: unknown): unknown =>
    typeof value === "string" ? (names.get(value) ?? value) : Array.isArray(value) ? value.map(swap) : value;
  const out: string[] = [];
  for (const id of ids) {
    const { id: _id, ...row } = readTaskRow(db, id)!;
    const swapped = { ...row, previous_id: swap(row.previous_id), series_id: swap(row.series_id), list_id: swap(row.list_id), blocked_by_ids: swap(row.blocked_by_ids), after_ids: swap(row.after_ids) };
    out.push(`tasks/${JSON.stringify(swapped)}`);
  }
  for (const id of lists) {
    const { id: _id, ...row } = readListRow(db, id)!;
    out.push(`lists/${JSON.stringify(row)}`);
  }
  return out.sort();
}

export function roundTripSuite(title: string, vault: string): void {
  describe(title, () => {
    const dir = mkdtempSync(join(tmpdir(), "round-trip-"));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    declareTests(vault, dir);
  });
}

function declareTests(vault: string, dir: string): void {
  let files: NoteFile[];
  let plan: ReturnType<typeof planImport>;
  let db: ReturnType<typeof openSqlite>;
  let clock: Clock;
  let report: ReturnType<typeof importNotes>;
  let exported: ReturnType<typeof exportNotes>;
  let originals: Map<string, NoteFile>;

  beforeAll(() => {
    files = readNoteFiles(vault);
    plan = planImport(files);
    db = openSqlite(join(dir, "vault.db"));
    clock = new Clock(db, "athena");
    report = importNotes(db, clock, files);
    exported = exportNotes(db);
    originals = new Map(
      files
        .filter((file) =>
          [...workKinds, "lists"].includes(
            String(parseFrontmatter("x.md", file.text).values.kind).replace(/^\[\[|\]\]$/g, ""),
          ),
        )
        .map((file) => [file.path.split("/").pop()!.replace(/\.md$/, ""), file]),
    );
  });

  it("imports every work and list note, with no failure", () => {
    expect(plan.failed).toEqual([]);
    expect(plan.tasks.length + plan.lists.length).toBe(originals.size);
    expect(report.load.created).toBe(originals.size);
    expect(plan.tasks.length).toBeGreaterThan(0);
  });

  it("gives every row its own id", () => {
    expect(new Set([...plan.tasks, ...plan.lists].map((row) => row.id)).size).toBe(originals.size);
  });

  it("imports a second time to the same rows and no new change", () => {
    const rows = rowsByName(db);
    const pending = pendingChanges(db).length;
    const second = importNotes(db, clock, files);
    expect(second.load).toEqual({ created: 0, kept: originals.size, cells: 0 });
    expect(rowsByName(db)).toEqual(rows);
    expect(pendingChanges(db)).toHaveLength(pending);
  });

  it("exports a note for each row with the same file name", () => {
    expect(exported.skipped).toEqual([]);
    expect(exported.missingLinks).toEqual([]);
    expect(exported.notes.map((item) => item.path.split("/").pop()!.replace(/\.md$/, "")).sort()).toEqual([...originals.keys()].sort());
  });

  it("loses no property and no body byte", () => {
    const losses: string[] = [];
    for (const item of exported.notes) {
      const name = item.path.split("/").pop()!.replace(/\.md$/, "");
      const was = parseFrontmatter(`${name}.md`, originals.get(name)!.text);
      const back = parseFrontmatter(`${name}.md`, item.text);
      const { generated, ...values } = back.values;
      if (typeof generated !== "string" || !generated.startsWith("read only")) losses.push(`${item.path}: no marker`);
      const wanted = item.path.startsWith("Tasks/Lists/") ? expectedListValues(was.values) : expectedValues(was.values);
      if (!same(values, wanted)) losses.push(`${item.path}: ${JSON.stringify(values)} vs ${JSON.stringify(wanted)}`);
      if (back.body !== was.body) losses.push(`${item.path}: body differs`);
    }
    expect(losses).toEqual([]);
  });

  it("imports its own copy back to the same rows", () => {
    const copyDb = openSqlite(join(dir, "copy.db"));
    const copy = importNotes(copyDb, new Clock(copyDb, "athena"), exported.notes);
    expect(copy.failed).toEqual([]);
    expect(rowsByName(copyDb)).toEqual(rowsByName(db));
    expect(exportNotes(copyDb).notes).toEqual(exported.notes);
    copyDb.close();
  });

  it("writes nothing to the vault", () => {
    expect(exported.notes.every((item) => /^(Tasks|Deeds)\//.test(item.path))).toBe(true);
    db.close();
  });
}
