import { parseFrontmatter } from "./frontmatter.js";
import { sha1Hex } from "./hash.js";
import { rowId, taskColumnNames, listColumnNames } from "./rows.js";
import type { ListRow, RowId, TaskRow } from "./rows.js";
import { listRowFromNote, noteKind, taskRowFromNote } from "./row-mapping.js";
import type { NoteIds } from "./row-mapping.js";
import { nextRepeatId, writeCells } from "./sync.js";
import type { Clock, Db, ListRowPatch, TaskRowPatch } from "./sync.js";
import { workKinds } from "./vocabulary.js";

/**
 * Import: note files in, rows out. Nothing here reads a folder or writes
 * a note, so it runs wherever the files come from. `./vault` reads them
 * on Node. ADR 20261215-import-row-ids holds the id rule.
 */

/** A note as the importer sees it: a vault-relative path and its text. */
export type NoteFile = { path: string; text: string };

export type NoteIssue = { path: string; kind: string; errors: string[] };

export type ImportPlan = {
  tasks: TaskRow[];
  lists: ListRow[];
  /** A task, deed or list note that did not map, with the reasons. */
  failed: NoteIssue[];
  /** A work note of a kind with no row yet, such as a quest. */
  skipped: NoteIssue[];
  /** Notes of any other kind. They are not work notes. */
  ignored: number;
};

/** A path's row id: 20 hex digits of the SHA-1 of the vault-relative path. */
export function noteRowId(path: string): RowId {
  if (path.startsWith("/") || path.includes("\\")) {
    throw new Error(`expected a vault-relative path with slashes: ${path}`);
  }
  return rowId.parse(sha1Hex(path).slice(0, 20));
}

const importKinds = new Set(["tasks", "deeds", "lists"]);
const noRowKinds = new Set<string>(workKinds.filter((kind) => !importKinds.has(kind)));

type Candidate = {
  path: string;
  text: string;
  fileName: string;
  name: string;
  kind: string;
  id: RowId;
};

const noLinks: NoteIds = { task: () => undefined, list: () => undefined };

function mapCandidate(candidate: Candidate, ids: NoteIds) {
  return candidate.kind === "lists"
    ? listRowFromNote(candidate.fileName, candidate.text, candidate.id)
    : taskRowFromNote(candidate.fileName, candidate.text, candidate.id, ids);
}

/**
 * A repeat's next occurrence takes `nextRepeatId` of its predecessor and
 * its own due, as the sync core would give it. Then `untickTask` and a
 * second tick find the imported row. A cycle, or a sibling that would
 * take the same id, keeps its path id.
 */
function settleRepeatIds(tasks: TaskRow[]): Map<RowId, RowId> {
  const byId = new Map(tasks.map((row) => [row.id, row]));
  const settled = new Map<RowId, RowId>();
  const used = new Set<RowId>();
  const inCycle = (row: TaskRow): boolean => {
    const seen = new Set<RowId>();
    let at = row.previous_id === null ? undefined : byId.get(row.previous_id);
    while (at !== undefined && !seen.has(at.id)) {
      if (at.id === row.id) return true;
      seen.add(at.id);
      at = at.previous_id === null ? undefined : byId.get(at.previous_id);
    }
    return false;
  };
  const resolve = (row: TaskRow): RowId => {
    const done = settled.get(row.id);
    if (done !== undefined) return done;
    let final = row.id;
    const parent = row.previous_id === null ? undefined : byId.get(row.previous_id);
    if (parent !== undefined && row.due !== null && !inCycle(row)) {
      const next = nextRepeatId(resolve(parent), row.due);
      if (!used.has(next)) final = next;
    }
    used.add(final);
    settled.set(row.id, final);
    return final;
  };
  for (const row of tasks) resolve(row);
  return settled;
}

function withFinalIds(tasks: TaskRow[]): TaskRow[] {
  const settled = settleRepeatIds(tasks);
  const final = (id: RowId): RowId => settled.get(id) ?? id;
  return tasks.map((row) => ({
    ...row,
    id: final(row.id),
    previous_id: row.previous_id === null ? null : final(row.previous_id),
    series_id: row.series_id === null ? null : final(row.series_id),
    blocked_by_ids: row.blocked_by_ids.map(final),
    after_ids: row.after_ids.map(final),
  }));
}

/**
 * Read every note by its `kind` and map the tasks, deeds and lists to
 * rows. The order of `files` does not matter. A second note with a name
 * that another valid note holds fails, since a link cannot tell them
 * apart. Pass the whole vault: a link resolves only to a note in `files`,
 * and a link with no target in the batch stays in `extra`.
 */
export function planImport(files: readonly NoteFile[]): ImportPlan {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const failed: NoteIssue[] = [];
  const skipped: NoteIssue[] = [];
  const usable: Candidate[] = [];
  const holders = new Map<string, string>();
  let ignored = 0;

  for (const file of sorted) {
    const fileName = file.path.slice(file.path.lastIndexOf("/") + 1);
    const note = parseFrontmatter(fileName, file.text);
    const kind = noteKind(note.values);
    if (noRowKinds.has(kind)) {
      skipped.push({ path: file.path, kind, errors: [`kind: ${kind} has no row`] });
      continue;
    }
    if (!importKinds.has(kind)) {
      ignored++;
      continue;
    }
    const candidate: Candidate = { ...file, fileName, name: note.title, kind, id: noteRowId(file.path) };
    const result = mapCandidate(candidate, noLinks);
    if (!result.ok) {
      failed.push({ path: file.path, kind, errors: result.errors });
      continue;
    }
    const key = note.title.toLowerCase();
    const holder = holders.get(key);
    if (holder !== undefined) {
      failed.push({ path: file.path, kind, errors: [`name: ${note.title} is already the name of ${holder}`] });
      continue;
    }
    holders.set(key, file.path);
    usable.push(candidate);
  }

  const taskIds = new Map<string, RowId>();
  const listIds = new Map<string, RowId>();
  for (const candidate of usable) {
    (candidate.kind === "lists" ? listIds : taskIds).set(candidate.name, candidate.id);
  }
  const ids: NoteIds = { task: (name) => taskIds.get(name), list: (name) => listIds.get(name) };

  const tasks: TaskRow[] = [];
  const lists: ListRow[] = [];
  for (const candidate of usable) {
    const result = mapCandidate(candidate, ids);
    if (!result.ok) throw new Error(`${candidate.path} mapped once and failed again`);
    if (candidate.kind === "lists") lists.push(result.row as ListRow);
    else tasks.push(result.row as TaskRow);
  }
  failed.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { tasks: withFinalIds(tasks), lists, failed, skipped, ignored };
}

function isBlank(value: unknown): boolean {
  if (value === null || value === "" || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value as object).length === 0;
}

/**
 * The cells a new row needs. A cell that reads as its default stays
 * unwritten, so athena pushes less and a reader still sees the default.
 */
function cellsOf(columns: readonly string[], row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(columns.filter((column) => !isBlank(row[column])).map((column) => [column, row[column]]));
}

export type LoadResult = {
  created: number;
  /** Rows the database already had. They stay as they are. */
  kept: number;
  /** The cells written. Zero means the database already had every row. */
  cells: number;
};

function rowExists(db: Db, table: "tasks" | "lists", id: RowId): boolean {
  return db.get(`SELECT 1 AS found FROM ${table} WHERE id=?`, id) !== undefined;
}

/**
 * Write the rows the database lacks with `writeCells`, one transaction
 * per row. A row it has stays as it is, so a rerun never overwrites an
 * edit. A killed run leaves whole rows, and a rerun adds the rest. A
 * link may name a row that a later write creates.
 */
export function loadPlan(
  db: Db,
  clock: Clock,
  plan: Pick<ImportPlan, "tasks" | "lists">,
): LoadResult {
  const result: LoadResult = { created: 0, kept: 0, cells: 0 };
  for (const list of plan.lists) {
    if (rowExists(db, "lists", list.id)) {
      result.kept++;
      continue;
    }
    const cells = cellsOf(listColumnNames, list);
    writeCells(db, clock, "lists", list.id, cells as ListRowPatch);
    result.created++;
    result.cells += Object.keys(cells).length;
  }
  for (const task of plan.tasks) {
    if (rowExists(db, "tasks", task.id)) {
      result.kept++;
      continue;
    }
    const cells = cellsOf(taskColumnNames, task);
    writeCells(db, clock, "tasks", task.id, cells as TaskRowPatch);
    result.created++;
    result.cells += Object.keys(cells).length;
  }
  return result;
}

export type ImportReport = Omit<ImportPlan, "tasks" | "lists"> & {
  tasks: number;
  lists: number;
  load: LoadResult;
};

/** Plan the import of `files` and write its rows. Never writes a note. */
export function importNotes(
  db: Db,
  clock: Clock,
  files: readonly NoteFile[],
): ImportReport {
  const plan = planImport(files);
  const load = loadPlan(db, clock, plan);
  const { tasks, lists, ...rest } = plan;
  return { ...rest, tasks: tasks.length, lists: lists.length, load };
}
