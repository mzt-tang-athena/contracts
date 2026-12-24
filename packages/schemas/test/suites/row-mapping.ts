import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFrontmatter, workKinds } from "../../src/index.js";
import { mapNotes, type File } from "../map-notes.js";
import { bare } from "../note-fixtures.js";

function vaultFiles(vault: string): File[] {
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

export function rowMappingSuite(title: string, vault: string): void {
  describe(title, () => {
    const files = vaultFiles(vault);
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
}
