import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkNote } from "../src/vault-check.js";
import type { Problem } from "../src/vault-check.js";
import { runCli } from "../src/vault-check-cli.js";

const task = `---\nkind: "[[tasks]]"\ncreated: 2026-11-26\ntitle: Ship it\n---\n`;
const deed = `---\nkind: "[[deeds]]"\nstatus: "[[done]]"\ncreated: 2026-11-26\ncompleted: 2026-11-26\n---\n`;
const list = `---\nkind: "[[lists]]"\ncreated: 2026-11-26\n---\n`;
const agent = `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories:\n  - "[[life engineering systems]]"\ntypes:\n  - "[[handover]]"\n---\n`;
const notesNote = `---\nkind: "[[notes]]"\ncategories: "[[digital]]"\n---\n`;
const reference = `---\nkind: "[[references]]"\ntypes: "[[recipes]]"\n---\n`;
const waypoint = `---\nkind: "[[waypoints]]"\ncover: "[[image.jpg]]"\n---\n`;

const roots: string[] = [];

function makeVault(
  files: Record<string, string>,
  marker: string | null = ".obsidian",
): string {
  const root = mkdtempSync(join(tmpdir(), "vault-check-"));
  roots.push(root);
  if (marker !== null) {
    const file = join(root, marker, "marker");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "");
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function makeFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "vault-check-cwd-"));
  roots.push(folder);
  return folder;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true });
  }
});

function check(
  path: string,
  text: string,
  options: { names?: string[]; existingKind?: string | null; agent?: boolean } = {},
): Problem[] {
  const names = new Set((options.names ?? []).map((name) => name.toLowerCase()));
  return checkNote(
    {
      path,
      text,
      existingKind: options.existingKind ?? null,
      agent: options.agent ?? false,
    },
    () => names,
  );
}

describe("checkNote", () => {
  it("passes a valid task, deed, list, agent and operator note", () => {
    expect(check("Tasks/Ship it.md", task)).toEqual([]);
    expect(check("Deeds/Ship it.md", deed)).toEqual([]);
    expect(check("Tasks/Lists/Errands.md", list)).toEqual([]);
    expect(
      check("Agents/handover.md", agent, { names: ["handover"] }),
    ).toEqual([]);
    expect(check("Notes/thinking.md", notesNote)).toEqual([]);
    expect(check("References/miso-soup.md", reference)).toEqual([]);
    expect(check("Waypoints/physical.md", waypoint)).toEqual([]);
  });

  it("checks each work kind against its own schema, in any folder", () => {
    const deedNote = `---\nkind: "[[deeds]]"\nstatus: "[[active]]"\ncreated: 2026-12-04\n---\n`;
    const quest = `---\nkind: "[[quests]]"\ncreated: 2026-12-04\ndue: 2026-12-10T19:00\n---\n`;
    const series = `---\nkind: "[[series]]"\ncreated: 2026-12-04\nmakes: "[[quests]]"\nrecurrence: FREQ=WEEKLY\n---\n`;
    for (const folder of ["Dock", "Tasks", "Deeds"]) {
      expect(check(`${folder}/a.md`, task)).toEqual([]);
      expect(check(`${folder}/a.md`, deedNote)).toEqual([]);
      expect(check(`${folder}/a.md`, quest)).toEqual([]);
      expect(check(`${folder}/a.md`, series)).toEqual([]);
    }
    expect(check("Dock/Focus.md", list)).toEqual([]);
  });

  it("reports a deed with no status and a task with one", () => {
    expect(
      check("Dock/a.md", `---\nkind: "[[deeds]]"\ncreated: 2026-12-04\n---\n`),
    ).toEqual([
      {
        path: "Dock/a.md",
        field: "status",
        severity: "error",
        message: "a deed needs a status",
      },
    ]);
    expect(
      check("Dock/b.md", `---\nkind: "[[tasks]]"\ncreated: 2026-12-04\nstatus: "[[active]]"\n---\n`),
    ).toEqual([
      {
        path: "Dock/b.md",
        field: "status",
        severity: "error",
        message: "only a deed has a status",
      },
    ]);
  });

  it("reports a quest with no due date and a series with one", () => {
    expect(
      check("Dock/q.md", `---\nkind: "[[quests]]"\ncreated: 2026-12-04\n---\n`),
    ).toContainEqual(
      expect.objectContaining({ field: "due", severity: "error" }),
    );
    expect(
      check(
        "Dock/s.md",
        `---\nkind: "[[series]]"\ncreated: 2026-12-04\nmakes: "[[tasks]]"\ndue: 2026-12-10\n---\n`,
      ),
    ).toContainEqual(
      expect.objectContaining({ field: "due", severity: "error" }),
    );
    expect(
      check("Dock/s.md", `---\nkind: "[[series]]"\ncreated: 2026-12-04\n---\n`),
    ).toContainEqual(
      expect.objectContaining({ field: "makes", severity: "error" }),
    );
  });

  it("warns about a quest alert weight it reads through a fallback", () => {
    expect(
      check(
        "Dock/q.md",
        `---\nkind: "[[quests]]"\ncreated: 2026-12-04\ndue: 2026-12-10\nalert weight: loud\n---\n`,
      ),
    ).toContainEqual(
      expect.objectContaining({ field: "alert weight", severity: "warning" }),
    );
  });

  it("passes each operator kind with a kind alone", () => {
    for (const [path, kind] of [
      ["Notes/mine.md", "notes"],
      ["References/mine.md", "references"],
      ["Waypoints/mine.md", "waypoints"],
    ]) {
      expect(check(path, `---\nkind: ${kind}\n---\n`)).toEqual([]);
    }
  });

  it("reports a broken note of each kind", () => {
    const missingCreated = check("Tasks/mine.md", `---\nkind: "[[tasks]]"\n---\n`);
    expect(missingCreated).toContainEqual(
      expect.objectContaining({ field: "created", severity: "error" }),
    );

    const badList = check("Tasks/Lists/mine.md", `---\nkind: "[[lists]]"\n---\n`);
    expect(badList).toContainEqual(
      expect.objectContaining({ field: "created", severity: "error" }),
    );

    const badAgent = check(
      "Agents/mine.md",
      `---\nkind: "[[agents]]"\ncreated: 2026-11-26\n---\n`,
    );
    expect(badAgent).toContainEqual(
      expect.objectContaining({ field: "categories", severity: "error" }),
    );

    const badDate = check(
      "Agents/mine.md",
      `---\nkind: "[[agents]]"\ncreated: soon\ncategories: "[[work]]"\n---\n`,
    );
    expect(badDate).toContainEqual(
      expect.objectContaining({ field: "created", severity: "error" }),
    );
  });

  it("warns on a malformed operator note, and errors only for an agent", () => {
    const broken = `---\nkind: "[[references]]"\ntypes: "[[]]"\n---\n`;
    expect(check("References/mine.md", broken)).toContainEqual(
      expect.objectContaining({ field: "types.0", severity: "warning" }),
    );
    expect(
      check("References/mine.md", broken, { agent: true }),
    ).toContainEqual(
      expect.objectContaining({ field: "types.0", severity: "error" }),
    );
  });

  it("passes an unknown kind and a note with no kind", () => {
    expect(check("20-Projects/thing.md", `---\nkind: "[[project]]"\n---\n`)).toEqual([]);
    expect(check("Whatever.md", `# no frontmatter at all\n`)).toEqual([]);
  });

  it("warns about a task value the schema reads through a fallback", () => {
    const problems = check(
      "Tasks/mine.md",
      `---\nkind: "[[tasks]]"\ncreated: 2026-11-26\nalert weight: loud\n---\n`,
    );
    expect(problems).toContainEqual(
      expect.objectContaining({ field: "alert weight", severity: "warning" }),
    );
  });

  it("reports only the file name of a journal note, never its content", () => {
    const problems = check(
      "Journal/Daily/2026-02-30.md",
      `---\nkind: "[[tasks]]"\n---\nnot a task at all\n`,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ field: "file name", severity: "warning" });

    expect(
      check("Journal/Daily/2026-11-26.md", `---\nkind: "[[tasks]]"\n---\n`),
    ).toEqual([]);
  });

  it("resolves types by bare name and by path from the vault root", () => {
    const withMissing = check("Agents/mine.md", agent, { names: ["other"] });
    expect(withMissing).toContainEqual(
      expect.objectContaining({ field: "types", severity: "error" }),
    );

    expect(check("Agents/mine.md", agent, { names: ["Handover"] })).toEqual([]);
    expect(
      check(
        "Agents/mine.md",
        agent.replace("[[handover]]", "[[Types/handover#top|a handover]]"),
        { names: ["types/handover"] },
      ),
    ).toEqual([]);
  });

  it("applies the agent rule only with agent mode", () => {
    const notes = `---\nkind: "[[notes]]"\n---\n`;
    expect(check("Notes/new.md", notes)).toEqual([]);
    expect(check("Notes/new.md", notes, { agent: true, existingKind: null })).toContainEqual(
      expect.objectContaining({ field: "kind", severity: "error" }),
    );
    expect(check("Notes/old.md", notes, { agent: true, existingKind: "notes" })).toContainEqual(
      expect.objectContaining({ field: "kind", severity: "warning" }),
    );
    expect(
      check("Notes/old.md", notes, { agent: true, existingKind: "agents" }),
    ).toEqual([]);
  });
});

describe("runCli", () => {
  it("names the four work kinds and Dock/ in its help", () => {
    const { code, stdout } = runCli(["--help"], "");
    expect(code).toBe(0);
    for (const word of ["tasks", "deeds", "quests", "series", "Dock/"]) {
      expect(stdout).toContain(word);
    }
  });

  it("checks one note and exits 0 in warn mode", () => {
    const root = makeVault({ "Tasks/broken.md": `---\nkind: "[[tasks]]"\n---\n` });
    const result = runCli([join(root, "Tasks/broken.md")], "", root);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "Tasks/broken.md: created: a task note needs a created date\n",
    );
  });

  it("exits 1 in block mode on an error, and 0 on a warning", () => {
    const root = makeVault({
      "Tasks/broken.md": `---\nkind: "[[tasks]]"\n---\n`,
      "Tasks/warned.md": `---\nkind: "[[tasks]]"\ncreated: 2026-11-26\nalert weight: loud\n---\n`,
      "Journal/Daily/2026-02-30.md": `not a task\n`,
    });
    expect(runCli([root, "--block"], "", root).code).toBe(1);
    expect(runCli([join(root, "Tasks/warned.md"), "--block"], "", root).code).toBe(0);
    expect(
      runCli([join(root, "Journal/Daily/2026-02-30.md"), "--block"], "", root).code,
    ).toBe(0);
  });

  it("sweeps a vault, skipping AGENTS.md and the ignored folders", () => {
    const root = makeVault({
      "Tasks/broken.md": `---\nkind: "[[tasks]]"\n---\n`,
      "Tasks/AGENTS.md": `---\nkind: "[[tasks]]"\n---\n`,
      ".git/notes.md": `---\nkind: "[[tasks]]"\n---\n`,
      ".obsidian/notes.md": `---\nkind: "[[tasks]]"\n---\n`,
      ".omp/notes.md": `---\nkind: "[[tasks]]"\n---\n`,
      "Archive/old.md": `---\nkind: "[[project]]"\n---\n`,
    });
    const result = runCli([root, "--block"], "", root);
    expect(result.code).toBe(1);
    expect(result.stdout.trim().split("\n")).toEqual([
      "Tasks/broken.md: created: a task note needs a created date",
    ]);
  });

  it("warns on a malformed notes note, and blocks it for an agent", () => {
    const root = makeVault({
      "Notes/mine.md": `---\nkind: "[[notes]]"\ncreated: soon\n---\n`,
    });
    expect(runCli([root, "--block"], "", root)).toEqual({
      code: 0,
      stdout:
        "Notes/mine.md: created: warning: expected a date like 2026-10-21 or a datetime like 2026-10-21T15:00\n",
      stderr: "",
    });

    const blocked = runCli([root, "--agent", "--block"], "", root);
    expect(blocked.code).toBe(1);
    expect(blocked.stdout.trim().split("\n")).toEqual([
      "Notes/mine.md: kind: warning: this note is kind notes, the operator's own thinking",
      "Notes/mine.md: created: expected a date like 2026-10-21 or a datetime like 2026-10-21T15:00",
    ]);
  });

  it("warns on a malformed reference, and blocks it for an agent", () => {
    const root = makeVault({
      "References/mine.md": `---\nkind: "[[references]]"\ntypes: "[[]]"\n---\n`,
    });
    expect(runCli([root, "--block"], "", root)).toEqual({
      code: 0,
      stdout:
        'References/mine.md: types.0: warning: expected a wikilink like "[[name]]"\n',
      stderr: "",
    });

    const blocked = runCli([root, "--agent", "--block"], "", root);
    expect(blocked.code).toBe(1);
    expect(blocked.stdout).toBe(
      'References/mine.md: types.0: expected a wikilink like "[[name]]"\n',
    );
  });

  it("warns on a malformed waypoint, and blocks it for an agent", () => {
    const root = makeVault({
      "Waypoints/mine.md": `---\nkind: "[[waypoints]]"\ncover: "[[]]"\n---\n`,
    });
    expect(runCli([root, "--block"], "", root)).toEqual({
      code: 0,
      stdout:
        'Waypoints/mine.md: cover: warning: expected a wikilink like "[[name]]"\n',
      stderr: "",
    });

    const blocked = runCli([root, "--agent", "--block"], "", root);
    expect(blocked.code).toBe(1);
    expect(blocked.stdout).toBe(
      'Waypoints/mine.md: cover: expected a wikilink like "[[name]]"\n',
    );
  });

  it("errors on a note directly in Agents/ that is not kind agents", () => {
    const root = makeVault({
      "Agents/thinking.md": `---\nkind: "[[notes]]"\n---\n`,
      "Agents/plain.md": `# no frontmatter\n`,
      "Agents/good.md": `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\n---\n`,
    });
    const result = runCli([root, "--block"], "", root);
    expect(result.code).toBe(1);
    expect(result.stdout.trim().split("\n")).toEqual([
      "Agents/plain.md: kind: a note directly in Agents/ needs kind [[agents]]",
      "Agents/thinking.md: kind: a note directly in Agents/ must be kind [[agents]], not [[notes]]",
    ]);
  });

  it("keeps the agent kind-notes rule alongside the folder rule", () => {
    const root = makeVault({});
    const result = runCli(
      ["--stdin", "--path", "Agents/new.md", "--vault", root, "--agent", "--block"],
      `---\nkind: "[[notes]]"\n---\n`,
      root,
    );
    expect(result.code).toBe(1);
    expect(result.stdout.trim().split("\n")).toEqual([
      "Agents/new.md: kind: a note directly in Agents/ must be kind [[agents]], not [[notes]]",
      "Agents/new.md: kind: an agent never creates a kind notes note, which holds the operator's own thinking",
    ]);
  });

  it("warns on a note in an Agents/ subfolder and still checks its kind", () => {
    const root = makeVault({
      "Agents/home-server/topology.md": `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\n---\n`,
      "Agents/home-server/broken.md": `---\nkind: "[[tasks]]"\n---\n`,
    });
    const warned = runCli(
      [join(root, "Agents/home-server/topology.md"), "--block"],
      "",
      root,
    );
    expect(warned.code).toBe(0);
    expect(warned.stdout).toBe(
      "Agents/home-server/topology.md: folder: warning: Agents/ is flat; a note belongs directly in Agents/\n",
    );

    const broken = runCli([root, "--block"], "", root);
    expect(broken.code).toBe(1);
    expect(broken.stdout.trim().split("\n")).toEqual([
      "Agents/home-server/broken.md: created: a task note needs a created date",
      "Agents/home-server/broken.md: folder: warning: Agents/ is flat; a note belongs directly in Agents/",
      "Agents/home-server/topology.md: folder: warning: Agents/ is flat; a note belongs directly in Agents/",
    ]);
  });

  it("leaves an Agents folder deeper in the vault alone", () => {
    const root = makeVault({
      "Archive/Agents/old/topology.md": `# no frontmatter\n`,
      "Archive/Agents/old/thinking.md": `---\nkind: "[[notes]]"\n---\n`,
    });
    expect(runCli([root, "--block"], "", root)).toEqual({
      code: 0,
      stdout: "",
      stderr: "",
    });
  });

  it("skips an AGENTS.md file given directly", () => {
    const root = makeVault({ "Journal/Daily/AGENTS.md": "# folder rules\n" });
    const result = runCli([join(root, "Journal/Daily/AGENTS.md")], "", root);
    expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("prints the same problems as JSON", () => {
    const root = makeVault({ "Tasks/broken.md": `---\nkind: "[[tasks]]"\n---\n` });
    const result = runCli([root, "--json"], "", root);
    expect(JSON.parse(result.stdout)).toEqual([
      {
        path: "Tasks/broken.md",
        field: "created",
        severity: "error",
        message: "a task note needs a created date",
      },
    ]);
  });

  it("checks proposed content from stdin against the vault", () => {
    const root = makeVault({
      "Agents/handover.md": `---\nkind: "[[agents]]"\ncreated: 2026-11-01\ncategories: "[[work]]"\n---\n`,
      "Notes/old.md": `---\nkind: "[[notes]]"\n---\n`,
    });
    const newNote = `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\ntypes: "[[handover]]"\n---\n`;

    const pass = runCli(
      ["--stdin", "--path", "Agents/new.md", "--vault", root],
      newNote,
      root,
    );
    expect(pass).toMatchObject({ code: 0, stdout: "" });

    const notes = runCli(
      ["--stdin", "--path", "Notes/new.md", "--vault", root, "--agent", "--block"],
      `---\nkind: "[[notes]]"\n---\n`,
      root,
    );
    expect(notes.code).toBe(1);
    expect(notes.stdout).toContain("an agent never creates a kind notes note");

    const edit = runCli(
      ["--stdin", "--path", "Notes/old.md", "--vault", root, "--agent", "--block"],
      `---\nkind: "[[notes]]"\n---\nmore thinking\n`,
      root,
    );
    expect(edit.code).toBe(0);
    expect(edit.stdout).toBe(
      "Notes/old.md: kind: warning: this note is kind notes, the operator's own thinking\n",
    );
  });

  it("finds the vault root above a note that sits next to .obsidian", () => {
    const root = makeVault({
      ".obsidian/app.json": `{}`,
      "Agents/handover.md": `---\nkind: "[[agents]]"\ncreated: 2026-11-01\ncategories: "[[work]]"\n---\n`,
      "Agents/new.md": agent,
    });
    const result = runCli([join(root, "Agents/new.md"), "--block"], "", root);
    expect(result.code).toBe(0);
  });

  it("uses the folder above a swept subfolder as the vault root", () => {
    const root = makeVault({
      "handover-sheet.md": `# a note that types can point at\n`,
      "Agents/new.md": agent.replace("[[handover]]", "[[handover-sheet]]"),
    });
    const result = runCli([join(root, "Agents"), "--block"], "", root);
    expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("sweeps the root when --vault is the only path given", () => {
    const root = makeVault({ "Tasks/broken.md": `---\nkind: "[[tasks]]"\n---\n` });
    const result = runCli(["--vault", root], "", makeFolder());
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "Tasks/broken.md: created: a task note needs a created date\n",
    );
  });

  it("finds the vault root at a .git folder, with no .obsidian", () => {
    const root = makeVault(
      {
        ".git/HEAD": "ref: refs/heads/main\n",
        "Agents/handover.md": `---\nkind: "[[agents]]"\ncreated: 2026-11-01\ncategories: "[[work]]"\n---\n`,
        "Agents/new.md": agent,
      },
      null,
    );
    const result = runCli([join(root, "Agents/new.md"), "--block"], "", makeFolder());
    expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("exits 2 when no .obsidian or .git folder is above the path", () => {
    const root = makeVault({ "Agents/new.md": agent }, null);
    const result = runCli([join(root, "Agents/new.md")], "", makeFolder());
    expect(result).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "vault-check: no .obsidian or .git folder at or above this path; pass --vault <root>\n",
    });
  });

  it.skipIf(process.getuid?.() === 0)(
    "skips an unreadable folder and reports it once as a warning",
    () => {
      const root = makeVault({
        "Tasks/warned.md": `---\nkind: "[[tasks]]"\ncreated: 2026-11-26\nalert weight: loud\n---\n`,
        "Agents/new.md": agent,
        "handover.md": `# a note that types can point at\n`,
        "Locked/hidden.md": `---\nkind: "[[tasks]]"\n---\n`,
      });
      const locked = join(root, "Locked");
      chmodSync(locked, 0o000);
      try {
        const result = runCli([root, "--block"], "", root);
        expect(result.code).toBe(0);
        const lines = result.stdout.trim().split("\n");
        expect(
          lines.filter(
            (line) => line === "Locked: -: warning: unreadable, skipped",
          ),
        ).toHaveLength(1);
        expect(lines).toHaveLength(2);
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  it("skips template folders at the vault root, but not one deeper", () => {
    const broken = `---\nkind: "[[tasks]]"\n---\n`;
    const root = makeVault({
      "Templates/task template.md": broken,
      "_Templates/task template.md": broken,
      "90-Templates/task template.md": broken,
    });
    expect(runCli([root, "--block"], "", root)).toEqual({
      code: 0,
      stdout: "",
      stderr: "",
    });

    const nested = makeVault({ "Notes/Templates/real.md": broken });
    expect(runCli([nested, "--block"], "", nested).code).toBe(1);
  });

  it("refuses a bad invocation", () => {
    const root = makeVault({});
    expect(runCli([], "", root).code).toBe(2);
    expect(runCli(["--stdin"], "", root).code).toBe(2);
    expect(runCli(["--nope"], "", root).code).toBe(2);
    expect(runCli([join(root, "missing.md")], "", root).code).toBe(2);
    expect(runCli(["--vault", join(root, "missing"), root], "", root).code).toBe(2);
  });
});

const liveVault = "/home/monkey/vault/main";

describe.skipIf(!existsSync(liveVault))("live vault", () => {
  it("checks one agent note in under 200 ms, vault walk included", () => {
    const proposed = `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\ntypes: "[[mstack]]"\n---\n`;
    const started = performance.now();
    const result = runCli(
      ["--stdin", "--path", "Agents/proposed.md", "--vault", liveVault],
      proposed,
    );
    const elapsed = performance.now() - started;
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("");
    expect(elapsed).toBeLessThan(200);
  });

  it("sweeps the live vault root", () => {
    const result = runCli([liveVault, "--warn"], "");
    expect(result.code).toBe(0);
    for (const line of result.stdout.trim().split("\n")) {
      if (line === "") continue;
      expect(line).toMatch(/^[^:]+: [^:]+: /);
    }
  });

  it("finds no malformed operator note in the live vault, agent mode included", () => {
    const result = runCli([liveVault, "--agent", "--block"], "");
    expect(result.code).toBe(0);
  });
});
