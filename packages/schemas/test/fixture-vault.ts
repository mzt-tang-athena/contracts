import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const note = (...lines: string[]) => `---\n${lines.join("\n")}\n---\n`;

export const fixtureNotes: Record<string, string> = {
  "Tasks/Lists/Focus.md": `${note('kind: "[[lists]]"', "created: 2026-10-23", "icon: star")}A list body\n`,
  "Tasks/Lists/Errands.md": note('kind: "[[lists]]"', "created: 2026-10-24"),
  "Dock/Buy milk.md": note('kind: "[[tasks]]"', "created: 2026-12-14", 'list: "[[Focus]]"'),
  "Dock/Pay rent.md": note('kind: "[[tasks]]"', "created: 2026-12-02", "due: 2026-12-28"),
  "Dock/Water plants 2026-12-06.md": note(
    'kind: "[[tasks]]"',
    "created: 2026-11-29",
    "due: 2026-12-06T09:00",
    "recurrence: FREQ=WEEKLY",
    "completed: 2026-12-06T09:05",
  ),
  "Dock/Water plants 2026-12-13.md": note(
    'kind: "[[tasks]]"',
    "created: 2026-12-06",
    "due: 2026-12-13T09:00",
    "recurrence: FREQ=WEEKLY",
    "completed: 2026-12-13T09:02",
    'recurrence previous: "[[Water plants 2026-12-06]]"',
  ),
  "Dock/Water plants.md": `${note(
    'kind: "[[tasks]]"',
    "created: 2026-12-13",
    "title: Water the plants: all of them",
    "due: 2026-12-20T09:00",
    "reminders:",
    "  - 2026-12-20T08:00",
    "recurrence: FREQ=WEEKLY",
    'recurrence previous: "[[Water plants 2026-12-13]]"',
    'list: "[[Focus]]"',
    "order: 3",
    "alert weight: harsh",
    'blocked by:\n  - "[[Pay rent]]"',
    'after:\n  - "[[Buy milk]]"',
    "tags:\n  - home",
  )}Body line one\n\nBody line two\n`,
  "Tasks/Ship it.md": note('kind: "[[tasks]]"', "created: 2026-11-26", "title: Ship it", 'list: "[[Errands]]"'),
  "Dock/Figure drawing.md": note(
    'kind: "[[series]]"',
    "created: 2026-12-01",
    'makes: "[[quests]]"',
    "recurrence: FREQ=WEEKLY",
    "tags:\n  - art",
  ),
  "Dock/Figure drawing 2026-12-10.md": note(
    'kind: "[[quests]]"',
    "created: 2026-12-01",
    "due: 2026-12-10T19:00",
    'series: "[[Figure drawing]]"',
  ),
  "Dock/Big quest.md": note('kind: "[[quests]]"', "created: 2026-12-01", "due: 2026-12-10T19:00"),
  "Deeds/Learn Rust.md": `${note('kind: "[[deeds]]"', "created: 2026-11-01", 'status: "[[active]]"')}- [ ] read the book\n`,
  "Deeds/Ship the app.md": note(
    'kind: "[[deeds]]"',
    "created: 2026-11-01",
    'status: "[[done]]"',
    "completed: 2026-12-01",
    'blocked by:\n  - "[[Learn Rust]]"',
  ),
  "Journal/Daily/2026-12-01.md": "Slept well.\n",
  "Journal/Daily/2026-12-02.md": "Ran, then read.\n",
  "handover.md": "# a note that types can point at\n",
  "mstack.md": "# a note that types can point at\n",
  "work.md": "# a note that categories can point at\n",
  "Agents/handover note.md": note(
    'kind: "[[agents]]"',
    "created: 2026-11-26",
    'categories:\n  - "[[life engineering systems]]"',
    'types:\n  - "[[handover]]"',
  ),
  "Notes/thinking.md": note('kind: "[[notes]]"', 'categories: "[[digital]]"'),
};

export function makeFixtureVault(): string {
  const root = mkdtempSync(join(tmpdir(), "fixture-vault-"));
  const files = { ".obsidian/app.json": "{}\n", ...fixtureNotes };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

export function makeBigVault(count: number): string {
  const root = mkdtempSync(join(tmpdir(), "big-vault-"));
  mkdirSync(join(root, ".obsidian"), { recursive: true });
  writeFileSync(join(root, ".obsidian", "app.json"), "{}\n");
  for (let index = 0; index < count; index += 1) {
    const folder = ["Dock", "Notes", "References", "Deeds"][index % 4];
    const text =
      folder === "Dock"
        ? note('kind: "[[tasks]]"', "created: 2026-12-01", `title: Task ${index}`)
        : folder === "Deeds"
          ? note('kind: "[[deeds]]"', "created: 2026-12-01", 'status: "[[active]]"')
          : folder === "Notes"
            ? note('kind: "[[notes]]"', 'categories: "[[digital]]"')
            : note('kind: "[[references]]"', 'types: "[[recipes]]"');
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, `note ${index}.md`), text);
  }
  return root;
}
