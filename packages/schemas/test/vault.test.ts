import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyState, markGenerated, planImport, renderNote } from "../src/index.js";
import { readNoteFiles, writeExport } from "../src/vault.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "vault-"));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const task = (title: string) =>
  renderNote({ kind: "[[tasks]]", created: "2026-12-14", title }, "body\n");
const copy = (title: string) =>
  markGenerated({ kind: "[[tasks]]", created: "2026-12-14", title }, "body\n");

describe("readNoteFiles", () => {
  it("reads notes in any folder and leaves out templates, archive, hidden folders and symlinks", () => {
    const dir = folder({
      "Dock/A.md": task("a"),
      "Deep/er/B.md": task("b"),
      "root.md": task("c"),
      "Templates/T.md": task("t"),
      "90-Templates/T.md": task("t"),
      "Archive/Old.md": task("o"),
      ".obsidian/x.md": task("x"),
      "Dock/.hidden.md": task("h"),
      "Dock/image.png": "not a note",
    });
    symlinkSync("/etc", join(dir, "link"));
    symlinkSync(join(dir, "Dock/A.md"), join(dir, "Dock/Alias.md"));
    expect(readNoteFiles(dir).map((file) => file.path).sort()).toEqual([
      "Deep/er/B.md",
      "Dock/A.md",
      "root.md",
    ]);
  });

  it("takes its own skip list", () => {
    const dir = folder({ "Templates/T.md": task("t"), "Dock/A.md": task("a") });
    expect(readNoteFiles(dir, { skip: [] }).map((file) => file.path).sort()).toEqual([
      "Dock/A.md",
      "Templates/T.md",
    ]);
  });

  it("feeds the import with vault-relative paths", () => {
    const dir = folder({ "Dock/A.md": task("a") });
    const plan = planImport(readNoteFiles(dir));
    expect(plan.tasks.map((row) => row.name)).toEqual(["A"]);
  });
});

describe("writeExport", () => {
  const notes = [
    { path: "Tasks/A.md", text: copy("a") },
    { path: "Deeds/D.md", text: copy("d") },
    { path: "Tasks/Lists/L.md", text: copy("l") },
  ];

  it("writes new notes, and touches none on a second run", () => {
    const dir = folder();
    const first = writeExport(dir, notes);
    expect(first).toMatchObject({ written: ["Tasks/A.md", "Deeds/D.md", "Tasks/Lists/L.md"], unchanged: 0 });
    expect(readFileSync(join(dir, "Tasks/A.md"), "utf8")).toBe(notes[0].text);
    const second = writeExport(dir, notes);
    expect(second).toEqual({ written: [], unchanged: 3, removed: [], edited: [], unmarked: [] });
    expect(readdirSync(join(dir, "Tasks"))).toEqual(["A.md", "Lists"]);
  });

  it("replaces a changed copy without calling it an edit", () => {
    const dir = folder();
    writeExport(dir, notes);
    const result = writeExport(dir, [{ path: "Tasks/A.md", text: copy("a2") }, notes[1], notes[2]]);
    expect(result).toMatchObject({ written: ["Tasks/A.md"], edited: [], unchanged: 2 });
  });

  it("reports a hand edit and replaces it", () => {
    const dir = folder();
    writeExport(dir, notes);
    writeFileSync(join(dir, "Tasks/A.md"), copy("a").replace("title: a", "title: mine"));
    const result = writeExport(dir, notes);
    expect(result).toMatchObject({ written: ["Tasks/A.md"], edited: ["Tasks/A.md"] });
    expect(readFileSync(join(dir, "Tasks/A.md"), "utf8")).toBe(notes[0].text);
  });

  it("deletes the copy of a row that is gone, and says if it was edited", () => {
    const dir = folder();
    writeExport(dir, notes);
    writeFileSync(join(dir, "Deeds/D.md"), `${copy("d")}more\n`);
    const result = writeExport(dir, [notes[0]]);
    expect(result.removed.sort()).toEqual(["Deeds/D.md", "Tasks/Lists/L.md"]);
    expect(result.edited).toEqual(["Deeds/D.md"]);
    expect(existsSync(join(dir, "Deeds/D.md"))).toBe(false);
    expect(existsSync(join(dir, "Tasks/A.md"))).toBe(true);
  });

  it("never deletes a note with no marker, or a note outside the three folders", () => {
    const dir = folder({
      "Tasks/Mine.md": task("mine"),
      "Tasks/.gitkeep": "",
      "Dock/Else.md": copy("else"),
      "Journal/2026-12-14.md": copy("journal"),
    });
    const result = writeExport(dir, notes);
    expect(result.removed).toEqual([]);
    expect(existsSync(join(dir, "Tasks/Mine.md"))).toBe(true);
    expect(existsSync(join(dir, "Dock/Else.md"))).toBe(true);
    expect(existsSync(join(dir, "Tasks/.gitkeep"))).toBe(true);
  });

  it("leaves an original note alone unless asked to adopt it", () => {
    const dir = folder({ "Tasks/A.md": task("original") });
    const kept = writeExport(dir, notes);
    expect(kept.unmarked).toEqual(["Tasks/A.md"]);
    expect(copyState(readFileSync(join(dir, "Tasks/A.md"), "utf8"))).toBe("none");
    const adopted = writeExport(dir, notes, { adopt: true });
    expect(adopted.unmarked).toEqual([]);
    expect(adopted.written).toContain("Tasks/A.md");
    expect(copyState(readFileSync(join(dir, "Tasks/A.md"), "utf8"))).toBe("intact");
  });

  it("leaves a symlink at a wanted path alone", () => {
    const dir = folder({ "Tasks/Mine.md": task("mine") });
    symlinkSync(join(dir, "Tasks/Mine.md"), join(dir, "Tasks/A.md"));
    const result = writeExport(dir, notes, { adopt: true });
    expect(result.unmarked).toEqual(["Tasks/A.md"]);
    expect(readFileSync(join(dir, "Tasks/Mine.md"), "utf8")).toBe(task("mine"));
  });

  it("refuses to write or delete through a linked folder", () => {
    const outside = folder({ "Stale.md": copy("stale") });
    const dir = folder();
    symlinkSync(outside, join(dir, "Tasks"));
    expect(() => writeExport(dir, notes)).toThrow(/through a link/);
    writeExport(dir, []);
    expect(existsSync(join(outside, "Stale.md"))).toBe(true);
  });

  it("refuses a path that leaves the vault", () => {
    const dir = folder();
    expect(() => writeExport(dir, [{ path: "../escape.md", text: copy("x") }])).toThrow(/leaves the vault/);
    expect(() => writeExport(dir, [{ path: "Tasks/../../escape.md", text: copy("x") }])).toThrow(/leaves the vault/);
  });

  it("makes a root that does not exist yet", () => {
    const dir = folder();
    const result = writeExport(join(dir, "fresh"), notes);
    expect(result.written).toHaveLength(3);
  });

  it("leaves no temporary file", () => {
    const dir = folder();
    writeExport(dir, notes);
    for (const sub of ["Tasks", "Deeds", "Tasks/Lists"]) {
      expect(readdirSync(join(dir, sub)).filter((name) => name.startsWith("."))).toEqual([]);
    }
  });
});
