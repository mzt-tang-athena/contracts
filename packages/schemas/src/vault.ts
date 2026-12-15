import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { exportFolders } from "./export.js";
import type { ExportedNote } from "./export.js";
import type { NoteFile } from "./import.js";
import { copyState } from "./note-text.js";

/**
 * The file system side of import and export, for Node. The main entry
 * stays free of Node modules, so this sits behind `./vault`.
 */

/** Folders the reader leaves out: templates hold placeholders, not tasks. */
export const defaultSkippedFolders: readonly string[] = ["Templates", "90-Templates", "Archive"];

/**
 * Read every `.md` note under `root`. It skips hidden folders, symlinks
 * and `skip`, which holds vault-relative folders. It never writes.
 */
export function readNoteFiles(
  root: string,
  options: { skip?: readonly string[] } = {},
): NoteFile[] {
  const skip = options.skip ?? defaultSkippedFolders;
  const files: NoteFile[] = [];
  const walk = (relative: string) => {
    const entries = readdirSync(join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skip.includes(path)) walk(path);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        files.push({ path, text: readFileSync(join(root, path), "utf8") });
      }
    }
  };
  walk("");
  return files;
}

export type WriteOptions = {
  /**
   * Replace a note that has no marker. The first run on a vault that
   * still holds the original notes needs it. A later run leaves such a
   * note alone and lists it, since someone wrote it by hand.
   */
  adopt?: boolean;
};

export type WriteResult = {
  written: string[];
  unchanged: number;
  /** Copies whose row is gone, deleted from the folder. */
  removed: string[];
  /** Copies someone edited by hand. The write replaced or removed them. */
  edited: string[];
  /** Notes with no marker at a path the export wanted. Left as they were. */
  unmarked: string[];
};

type Existing = { kind: "none" } | { kind: "file"; text: string } | { kind: "other" };

function look(path: string): Existing {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return { kind: "none" };
  }
  return stat.isFile() ? { kind: "file", text: readFileSync(path, "utf8") } : { kind: "other" };
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.copy-${process.pid}.tmp`);
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/**
 * Write the exported notes under `root`, and delete the copies of rows
 * that are gone. A file with no marker is never deleted, and replaced
 * only with `adopt`. It touches a file only when its text changes, so
 * Obsidian and LiveSync see no churn.
 */
export function writeExport(
  root: string,
  notes: readonly ExportedNote[],
  options: WriteOptions = {},
): WriteResult {
  const base = resolve(root);
  mkdirSync(base, { recursive: true });
  const realBase = realpathSync(base);
  const target = (path: string) => {
    const full = resolve(base, path);
    if (!full.startsWith(base + sep)) throw new Error(`path leaves the vault: ${path}`);
    let ancestor = dirname(full);
    while (!existsSync(ancestor)) ancestor = dirname(ancestor);
    const real = realpathSync(ancestor);
    if (real !== realBase && !real.startsWith(realBase + sep)) {
      throw new Error(`path leaves the vault through a link: ${path}`);
    }
    return full;
  };
  const result: WriteResult = { written: [], unchanged: 0, removed: [], edited: [], unmarked: [] };
  const wanted = new Set(notes.map((note) => note.path));
  for (const note of notes) {
    const full = target(note.path);
    const existing = look(full);
    if (existing.kind === "other") {
      result.unmarked.push(note.path);
      continue;
    }
    const state = existing.kind === "file" ? copyState(existing.text) : null;
    if (existing.kind === "file" && existing.text === note.text) {
      result.unchanged++;
      continue;
    }
    if (state === "none" && options.adopt !== true) {
      result.unmarked.push(note.path);
      continue;
    }
    if (state === "edited") result.edited.push(note.path);
    writeAtomic(full, note.text);
    result.written.push(note.path);
  }
  for (const folder of Object.values(exportFolders)) {
    let entries;
    try {
      if (!lstatSync(target(folder)).isDirectory()) continue;
      entries = readdirSync(target(folder), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = `${folder}/${entry.name}`;
      if (!entry.isFile() || !entry.name.endsWith(".md") || wanted.has(path)) continue;
      const state = copyState(readFileSync(target(path), "utf8"));
      if (state === "none") continue;
      if (state === "edited") result.edited.push(path);
      rmSync(target(path));
      result.removed.push(path);
    }
  }
  return result;
}
