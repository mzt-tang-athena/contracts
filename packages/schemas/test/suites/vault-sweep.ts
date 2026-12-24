import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { journalFileName, validateNote, workFrontmatter } from "../../src/index.js";

// The move to Dock/ is pending, so the sweep reads both the old folders
// and the new one.
const workFolders = ["Dock", "Tasks", "Deeds"];

export function vaultSweepSuite(title: string, vault: string): void {
  describe(title, () => {
    it("every real work note validates against its own kind's schema", () => {
      const failures: string[] = [];
      let notes = 0;
      for (const folder of workFolders) {
        const dir = join(vault, folder);
        if (!existsSync(dir)) continue;
        for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
          const text = readFileSync(join(dir, file), "utf8");
          notes += 1;
          const result = validateNote(file, text, workFrontmatter);
          if (result.errors) {
            failures.push(
              `${folder}/${file}: ${result.errors.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
            );
          }
        }
      }
      expect(notes).toBeGreaterThan(0);
      expect(failures).toEqual([]);
    });

    it("every daily journal note has a real date for a name", () => {
      const folder = join(vault, "Journal", "Daily");
      expect(existsSync(folder), `${folder} is missing`).toBe(true);
      const files = readdirSync(folder).filter(
        (f) => f.endsWith(".md") && f !== "AGENTS.md",
      );
      expect(files.length).toBeGreaterThan(0);
      expect(files.filter((f) => !journalFileName.safeParse(f).success)).toEqual([]);
    });
  });
}
