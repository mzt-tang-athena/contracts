import { listNoteValues, taskNoteValues } from "./row-mapping.js";
import type { NoteNames } from "./row-mapping.js";
import { markGenerated } from "./note-text.js";
import type { ListRow, RowId, TaskRow } from "./rows.js";
import { readListRow, readTaskRow } from "./sync.js";
import type { Db } from "./sync.js";

/**
 * Export: rows in, note text out. The copy keeps each row's file name,
 * so every wikilink still resolves, and carries the `generated` marker.
 * `./vault` writes the notes to a folder on Node.
 */

/**
 * Where each kind of copy goes. A deed keeps its folder. A quest and a
 * series sit with tasks, and a list sits under them.
 */
export const exportFolders = {
  tasks: "Tasks",
  deeds: "Deeds",
  quests: "Tasks",
  series: "Tasks",
  lists: "Tasks/Lists",
} as const;

export type ExportedNote = { path: string; text: string };

/** A row the export left out, and why. */
export type ExportSkip = { id: string; name: string | null; reason: string };

/** A link whose target row is not in the table. The copy leaves it out. */
export type MissingLink = { path: string; property: string; target: RowId };

export type ExportResult = {
  notes: ExportedNote[];
  skipped: ExportSkip[];
  missingLinks: MissingLink[];
};

function fileSafe(name: string): boolean {
  return (
    name.length > 0 &&
    name === name.trim() &&
    !name.startsWith(".") &&
    !/[\p{Cc}/\\]/u.test(name)
  );
}

function readable<T>(
  ids: string[],
  read: (id: RowId) => T | null,
  skipped: ExportSkip[],
): T[] {
  const rows: T[] = [];
  for (const id of ids) {
    try {
      const row = read(id as RowId);
      if (row !== null) rows.push(row);
    } catch (error) {
      skipped.push({ id, name: null, reason: `unreadable: ${String(error)}` });
    }
  }
  return rows;
}

/**
 * Render every live row as a note. A deleted row has no file. A row
 * whose name is not a safe file name, or that another row already
 * holds, is skipped and listed, so one bad row never blocks the copy.
 */
export function exportNotes(db: Db): ExportResult {
  const skipped: ExportSkip[] = [];
  const tasks = readable(
    db.all<{ id: string }>("SELECT id FROM tasks ORDER BY id").map((row) => row.id),
    (id) => readTaskRow(db, id),
    skipped,
  );
  const lists = readable(
    db.all<{ id: string }>("SELECT id FROM lists ORDER BY id").map((row) => row.id),
    (id) => readListRow(db, id),
    skipped,
  );
  const taskNames = new Map(tasks.map((row) => [row.id, row.name]));
  const listNames = new Map(lists.map((row) => [row.id, row.name]));
  const names: NoteNames = {
    task: (id) => taskNames.get(id),
    list: (id) => listNames.get(id),
  };

  const notes: ExportedNote[] = [];
  const missingLinks: MissingLink[] = [];
  const holders = new Map<string, string>();
  const place = (row: TaskRow | ListRow, folder: string): string | null => {
    if (row.deleted) return null;
    const reason = !fileSafe(row.name)
      ? "name is not a safe file name"
      : holders.has(row.name.toLowerCase())
        ? `name is already the name of ${holders.get(row.name.toLowerCase())}`
        : null;
    if (reason !== null) {
      skipped.push({ id: row.id, name: row.name, reason });
      return null;
    }
    const path = `${folder}/${row.name}.md`;
    holders.set(row.name.toLowerCase(), path);
    return path;
  };
  const links = (path: string, row: TaskRow) => {
    const check = (property: string, targets: (RowId | null)[], known: Map<RowId, string>) => {
      for (const target of targets) {
        if (target !== null && !known.has(target)) missingLinks.push({ path, property, target });
      }
    };
    check("recurrence previous", [row.previous_id], taskNames);
    check("series", [row.series_id], taskNames);
    check("blocked by", row.blocked_by_ids, taskNames);
    check("after", row.after_ids, taskNames);
    check("list", [row.list_id], listNames);
  };

  for (const row of lists) {
    const path = place(row, exportFolders.lists);
    if (path === null) continue;
    const { values, body } = listNoteValues(row);
    notes.push({ path, text: markGenerated(values, body) });
  }
  for (const row of tasks) {
    const path = place(row, exportFolders[row.kind]);
    if (path === null) continue;
    links(path, row);
    const { values, body } = taskNoteValues(row, names);
    notes.push({ path, text: markGenerated(values, body) });
  }
  notes.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { notes, skipped, missingLinks };
}
