import { createHash } from "node:crypto";
import {
  listNoteValues,
  listRowFromNote,
  parseFrontmatter,
  taskNoteValues,
  taskRowFromNote,
  workKinds,
  type ListRow,
  type RowId,
  type TaskRow,
} from "../src/index.js";
import { bare, expectedListValues, expectedValues, same } from "./note-fixtures.js";

export type File = { path: string; text: string };

export const idOf = (path: string): RowId => createHash("sha1").update(path).digest("hex").slice(0, 20);

export function mapNotes(files: File[]) {
  const parsed = files.map((file) => {
    const name = file.path.split("/").pop()!.replace(/\.md$/, "");
    const values = parseFrontmatter(`${name}.md`, file.text).values;
    return { ...file, name, kind: bare(values.kind), values };
  });
  const taskIds = new Map<string, RowId>();
  const listIds = new Map<string, RowId>();
  for (const note of parsed) {
    if (note.kind === "lists") listIds.set(note.name, idOf(note.path));
    else if (workKinds.includes(note.kind as never)) taskIds.set(note.name, idOf(note.path));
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
