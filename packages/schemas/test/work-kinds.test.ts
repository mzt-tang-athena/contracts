import { describe, expect, it } from "vitest";
import {
  deedFrontmatter,
  questFrontmatter,
  seriesFrontmatter,
  taskFrontmatter,
  validateNote,
  workFrontmatter,
  workKinds,
  type WorkFrontmatter,
} from "../src/index.js";

function note(...lines: string[]): string {
  return ["---", ...lines, "---", ""].join("\n");
}

const created = "2026-12-04";

const valid = {
  tasks: { created },
  deeds: { created, status: "[[backlog]]" },
  quests: { created, due: "2026-12-10T19:00" },
  series: { created, makes: "[[tasks]]" },
} as const;

type Kind = keyof typeof valid;

const schemas = {
  tasks: taskFrontmatter,
  deeds: deedFrontmatter,
  quests: questFrontmatter,
  series: seriesFrontmatter,
} as const;

const kinds = Object.keys(valid) as Kind[];

function issuePaths(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}): string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("workKinds", () => {
  it("names the four kinds of work note", () => {
    expect([...workKinds]).toEqual(["tasks", "deeds", "quests", "series"]);
  });
});

describe("workFrontmatter", () => {
  it.each(kinds)("passes a %s note with its own fields, in both kind shapes", (kind) => {
    for (const shape of [kind, `[[${kind}]]`]) {
      const result = workFrontmatter.safeParse({ kind: shape, ...valid[kind] });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.kind).toBe(`[[${kind}]]`);
      }
    }
  });

  it.each(kinds)("fails a %s note with no created date", (kind) => {
    const { created: _created, ...rest } = valid[kind] as Record<string, unknown>;
    for (const input of [rest, { ...rest, created: null }]) {
      const result = workFrontmatter.safeParse({ kind: `[[${kind}]]`, ...input });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toContain("created");
    }
  });

  it.each(kinds)("agrees with the %s schema alone", (kind) => {
    const input = { kind: `[[${kind}]]`, ...valid[kind] };
    expect(schemas[kind].safeParse(input).success).toBe(true);
    for (const other of kinds.filter((name) => name !== kind)) {
      expect(schemas[other].safeParse(input).success).toBe(false);
    }
  });

  it("narrows by kind", () => {
    const data: WorkFrontmatter = workFrontmatter.parse({
      kind: "deeds",
      ...valid.deeds,
    });
    if (data.kind === "[[deeds]]") {
      expect(data.status).toBe("[[backlog]]");
    } else {
      expect.unreachable();
    }
  });

  it("fails a kind that is not work, or no kind", () => {
    for (const kind of ["lists", "[[lists]]", "notes", "[[task]]", "", undefined, null]) {
      const result = workFrontmatter.safeParse({ kind, created });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["kind"]);
    }
  });

  it("keeps unknown properties", () => {
    for (const kind of kinds) {
      const result = workFrontmatter.parse({
        kind,
        ...valid[kind],
        "obsidian-plugin-noise": { deep: true },
      });
      expect(result["obsidian-plugin-noise"]).toEqual({ deep: true });
    }
  });

  it("reads a legacy lists as the first list on every dated kind", () => {
    for (const kind of ["tasks", "deeds", "quests"] as const) {
      const result = workFrontmatter.parse({
        kind,
        ...valid[kind],
        lists: ["[[Focus]]", "[[Home]]"],
      });
      expect(result).toHaveProperty("list", "[[Focus]]");
      expect(result).not.toHaveProperty("lists");
    }
  });
});

describe("deed notes", () => {
  it("need a status", () => {
    for (const status of [undefined, null, "", "[[paused]]"]) {
      const result = deedFrontmatter.safeParse({
        kind: "[[deeds]]",
        created,
        status,
      });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["status"]);
    }
  });

  it("say so when the status is missing", () => {
    const result = workFrontmatter.safeParse({ kind: "[[deeds]]", created });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "a deed needs a status",
    ]);
  });

  it("read each of the five statuses, bare or linked", () => {
    for (const name of ["backlog", "active", "done", "dropped", "someday"]) {
      for (const status of [name, `[[${name}]]`]) {
        const result = workFrontmatter.safeParse({
          kind: "[[deeds]]",
          created,
          status,
        });
        expect(result.success).toBe(true);
        if (result.success && result.data.kind === "[[deeds]]") {
          expect(result.data.status).toBe(`[[${name}]]`);
        }
      }
    }
  });

  it("keep their free fields and stay deeds", () => {
    const parsed = validateNote(
      "build a trading agent workflow and app.md",
      note(
        'kind: "[[deeds]]"',
        'parent deed: "[[tower-defence-game]]"',
        "categories:",
        '  - "[[Waypoints/digital|digital]]"',
        "types:",
        '  - "[[apps]]"',
        'status: "[[backlog]]"',
        "created: 2026-09-12",
        'after: "[[create a recurring checklist template]]"',
      ),
      workFrontmatter,
    );
    expect(parsed.errors).toBeNull();
    expect(parsed.data?.kind).toBe("[[deeds]]");
    expect(parsed.data?.["parent deed"]).toBe("[[tower-defence-game]]");
    expect(parsed.data?.categories).toEqual(["[[Waypoints/digital|digital]]"]);
    expect(parsed.data?.after).toEqual(["[[create a recurring checklist template]]"]);
    expect(parsed.data?.["blocked by"]).toBeUndefined();
  });

  it("fail with no status and no created, as the 11 tidied deeds would", () => {
    const parsed = validateNote(
      "brainstorm.md",
      note('kind: "[[deeds]]"', 'parent deed: "[[tower-defence-game]]"'),
      workFrontmatter,
    );
    expect(parsed.data).toBeNull();
    expect(parsed.errors?.issues.map((issue) => issue.path.join(".")).sort()).toEqual([
      "created",
      "status",
    ]);
  });
});

describe("a status on another kind", () => {
  it.each(["tasks", "quests", "series"] as const)("fails on a %s note", (kind) => {
    for (const status of ["[[active]]", "active", "[[paused]]"]) {
      const result = workFrontmatter.safeParse({
        kind,
        ...valid[kind],
        status,
      });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["status"]);
      expect(result.error?.issues[0].message).toBe("only a deed has a status");
    }
  });

  it("passes when the property is present and empty", () => {
    for (const kind of ["tasks", "quests", "series"] as const) {
      const result = workFrontmatter.safeParse({
        kind,
        ...valid[kind],
        status: null,
      });
      expect(result.success).toBe(true);
    }
  });
});

describe("task notes", () => {
  it("carry an optional due date, recurrence and the previous repeat", () => {
    const result = workFrontmatter.parse({
      kind: "tasks",
      created,
      due: "2026-12-05",
      recurrence: "FREQ=MONTHLY",
      "recurrence previous": "[[Water plants 2026-11-05]]",
    });
    expect(result).toMatchObject({
      due: "2026-12-05",
      recurrence: "FREQ=MONTHLY",
      "recurrence previous": "[[Water plants 2026-11-05]]",
    });
  });

  it("link to a series, bare or linked", () => {
    for (const series of ["Reading", "[[Reading]]"]) {
      const result = workFrontmatter.parse({
        kind: "tasks",
        created,
        due: "2026-12-05",
        series,
      });
      expect(result).toHaveProperty("series", "[[Reading]]");
    }
  });
});

describe("quest notes", () => {
  it("need a due date", () => {
    for (const due of [undefined, null, ""]) {
      const result = workFrontmatter.safeParse({ kind: "[[quests]]", created, due });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["due"]);
    }
    expect(
      workFrontmatter.safeParse({ kind: "[[quests]]", created }).error?.issues[0]
        .message,
    ).toBe("a quest needs a due date");
  });

  it("take a date or a datetime", () => {
    for (const due of ["2026-12-10", "2026-12-10T19:00"]) {
      expect(
        workFrontmatter.safeParse({ kind: "[[quests]]", created, due }).success,
      ).toBe(true);
    }
    expect(
      workFrontmatter.safeParse({ kind: "[[quests]]", created, due: "Friday" })
        .success,
    ).toBe(false);
  });

  it("link to a series", () => {
    const result = workFrontmatter.parse({
      kind: "quests",
      ...valid.quests,
      series: "[[Figure drawing]]",
    });
    expect(result).toHaveProperty("series", "[[Figure drawing]]");
  });
});

describe("series notes", () => {
  it("need makes, and makes names tasks or quests", () => {
    for (const makes of [undefined, null]) {
      const result = workFrontmatter.safeParse({
        kind: "[[series]]",
        created,
        makes,
      });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["makes"]);
      expect(result.error?.issues[0].message).toBe(
        "a series needs makes, [[tasks]] or [[quests]]",
      );
    }
    for (const makes of ["", "[[deeds]]", "[[lists]]", "[[series]]"]) {
      const result = workFrontmatter.safeParse({
        kind: "[[series]]",
        created,
        makes,
      });
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toEqual(["makes"]);
      expect(result.error?.issues[0].message).toBe(
        "makes must be [[tasks]] or [[quests]]",
      );
    }
    for (const makes of ["tasks", "[[tasks]]", "quests", "[[quests]]"]) {
      const result = workFrontmatter.safeParse({
        kind: "[[series]]",
        created,
        makes,
      });
      expect(result.success).toBe(true);
      if (result.success && result.data.kind === "[[series]]") {
        expect(result.data.makes).toBe(makes.startsWith("[[") ? makes : `[[${makes}]]`);
      }
    }
  });

  it("have no due date", () => {
    const result = workFrontmatter.safeParse({
      kind: "[[series]]",
      ...valid.series,
      due: "2026-12-10",
    });
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(["due"]);
    expect(result.error?.issues[0].message).toBe("a series has no due date");
  });

  it("pass with an empty due property", () => {
    const result = workFrontmatter.safeParse({
      kind: "[[series]]",
      ...valid.series,
      due: null,
    });
    expect(result.success).toBe(true);
  });

  it("carry an optional recurrence rule", () => {
    const plain = workFrontmatter.parse({ kind: "series", ...valid.series });
    expect(plain).not.toHaveProperty("recurrence");
    const ruled = workFrontmatter.parse({
      kind: "series",
      ...valid.series,
      recurrence: "FREQ=WEEKLY;BYDAY=MO",
    });
    expect(ruled).toHaveProperty("recurrence", "FREQ=WEEKLY;BYDAY=MO");
    expect(
      workFrontmatter.safeParse({
        kind: "series",
        ...valid.series,
        recurrence: "weekly",
      }).success,
    ).toBe(false);
  });
});

describe("work notes read from text", () => {
  it("passes a series in Obsidian's form", () => {
    const parsed = validateNote(
      "Reading.md",
      note('kind: "[[series]]"', "created: 2026-12-04", 'makes: "[[tasks]]"'),
      workFrontmatter,
    );
    expect(parsed.errors).toBeNull();
  });

  it("fails a series with a due date", () => {
    const parsed = validateNote(
      "Reading.md",
      note('kind: "[[series]]"', "created: 2026-12-04", 'makes: "[[tasks]]"', "due: 2026-12-10"),
      workFrontmatter,
    );
    expect(parsed.errors).not.toBeNull();
  });
});
