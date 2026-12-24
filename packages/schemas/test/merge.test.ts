import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyPull,
  applyPushResponse,
  centralChangesSince,
  Clock,
  compactChanges,
  migrateCentral,
  nextRepeatId,
  pendingChanges,
  readTaskRow,
  recordPush,
  rowId,
  tickTask,
  untickTask,
  writeCells,
  type RowId,
  type SuccessorCells,
  type TaskRow,
  type TaskRowPatch,
} from "../src/index.js";
import { openSqlite } from "../src/sqlite.js";
import type { SqliteDb } from "../src/sqlite.js";

const T = 1_800_000_000_000;
const SEC = 1000;
const MIN = 60_000;

type Client = { db: SqliteDb; clock: Clock };
type World = {
  dir: string;
  real: { v: number };
  central: SqliteDb;
  phone: Client;
  desk: Client;
};

const worlds: World[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const world of worlds.splice(0)) {
    world.phone.db.close();
    world.desk.db.close();
    world.central.close();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeClient(
  file: string,
  node: string,
  skew: number,
  real: { v: number },
): Client {
  const db = openSqlite(file);
  return { db, clock: new Clock(db, node, { now: () => real.v + skew }) };
}

function makeWorld(
  tag: string,
  skews: { phone?: number; desk?: number } = {},
): World {
  const dir = mkdtempSync(join(tmpdir(), `merge-${tag}-`));
  tempDirs.push(dir);
  const real = { v: T };
  const central = openSqlite(join(dir, "central.db"));
  migrateCentral(central);
  const world: World = {
    dir,
    real,
    central,
    phone: makeClient(join(dir, "phone.db"), "phone", skews.phone ?? 0, real),
    desk: makeClient(join(dir, "desk.db"), "desk", skews.desk ?? 0, real),
  };
  worlds.push(world);
  return world;
}

function push(world: World, client: Client): number {
  const changes = pendingChanges(client.db);
  const received = recordPush(world.central, changes, {
    now: () => world.real.v,
  });
  applyPushResponse(
    client.db,
    client.clock,
    { ...received, now: world.real.v },
    changes,
  );
  return changes.length;
}

function pull(
  world: World,
  client: Client,
): { received: number; applied: number } {
  const cursor = client.db.get<{ v: string }>(
    "SELECT v FROM meta WHERE k='cursor'",
  );
  const since = cursor === undefined ? 0 : Number(cursor.v);
  const feed = centralChangesSince(world.central, since, client.clock.node);
  const { applied } = applyPull(client.db, client.clock, {
    ...feed,
    now: world.real.v,
  });
  return { received: feed.changes.length, applied };
}

function syncAll(world: World): void {
  for (let round = 0; round < 2; round++) {
    for (const client of [world.phone, world.desk]) {
      push(world, client);
      pull(world, client);
    }
  }
}

const columns = ["title", "due", "completed", "deleted"] as const;

function fields(
  db: SqliteDb,
  id: RowId,
  keys: readonly (keyof TaskRow)[] = columns,
): Record<string, unknown> | null {
  const row = readTaskRow(db, id);
  if (row === null) return null;
  return Object.fromEntries(keys.map((key) => [key, row[key]]));
}

function seed(
  world: World,
  id: RowId = rowId.parse("00000000000000000001"),
  patch: TaskRowPatch = {},
): RowId {
  writeCells(world.phone.db, world.phone.clock, "tasks", id, {
    kind: "tasks",
    name: "Pay rent",
    title: "Pay rent",
    created: "2026-12-01T09:00:00",
    due: "2026-12-20",
    deleted: false,
    ...patch,
  });
  syncAll(world);
  return id;
}

function successorFor(parent: RowId, due: string): SuccessorCells {
  return {
    due,
    cells: {
      kind: "tasks",
      name: `Take supplements ${due.slice(0, 10)}`,
      title: "Take supplements",
      created: "2026-12-09T18:31:00",
      recurrence: "FREQ=DAILY",
      previous_id: parent,
    },
  };
}

function allTasks(db: SqliteDb): TaskRow[] {
  return db
    .all<{ id: RowId }>("SELECT id FROM tasks ORDER BY name, id")
    .map((row) => readTaskRow(db, row.id))
    .filter((row): row is TaskRow => row !== null);
}

describe("the seven merge scenarios", () => {
  it("1. different columns edited offline: both edits kept", () => {
    const world = makeWorld("a");
    const id = seed(world);
    world.real.v = T + 10 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", id, {
      due: "2026-12-24",
    });
    world.real.v = T + 12 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", id, {
      title: "Pay the rent",
    });
    syncAll(world);
    const phone = fields(world.phone.db, id);
    const desk = fields(world.desk.db, id);
    const central = fields(world.central, id);
    expect(JSON.stringify(phone)).toBe(JSON.stringify(desk));
    expect(JSON.stringify(phone)).toBe(JSON.stringify(central));
    expect(phone).toMatchObject({ due: "2026-12-24", title: "Pay the rent" });
  });

  it("2. same column edited offline: the later stamp wins everywhere", () => {
    const world = makeWorld("b");
    const id = seed(world);
    world.real.v = T + 10 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", id, {
      title: "Rent (phone)",
    });
    world.real.v = T + 20 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", id, {
      title: "Rent (desk)",
    });
    syncAll(world);
    const phone = fields(world.phone.db, id);
    const desk = fields(world.desk.db, id);
    const central = fields(world.central, id);
    expect(JSON.stringify(phone)).toBe(JSON.stringify(desk));
    expect(JSON.stringify(phone)).toBe(JSON.stringify(central));
    expect(phone?.title).toBe("Rent (desk)");
  });

  it("3. delete against an edit: tombstone holds, edit keeps, restore works", () => {
    const world = makeWorld("c");
    const id = seed(world);
    world.real.v = T + 10 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", id, {
      deleted: true,
    });
    world.real.v = T + 20 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", id, {
      due: "2026-12-30",
    });
    syncAll(world);
    const phone = fields(world.phone.db, id);
    const desk = fields(world.desk.db, id);
    const central = fields(world.central, id);
    expect(JSON.stringify(phone)).toBe(JSON.stringify(desk));
    expect(JSON.stringify(phone)).toBe(JSON.stringify(central));
    expect(phone).toMatchObject({ deleted: true, due: "2026-12-30" });
    expect(
      world.central.all("SELECT id FROM tasks WHERE deleted=0"),
    ).toEqual([]);
    world.real.v = T + 30 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", id, {
      deleted: false,
    });
    syncAll(world);
    expect(readTaskRow(world.phone.db, id)?.deleted).toBe(false);
    expect(readTaskRow(world.phone.db, id)?.due).toBe("2026-12-30");
  });

  it("4. desktop clock 10 minutes behind still wins its later edit", () => {
    const world = makeWorld("d", { desk: -10 * MIN });
    const id = seed(world);
    expect(world.desk.clock.offset).toBe(10 * MIN);
    world.real.v = T + 10 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", id, {
      title: "Edited first, phone clock right",
    });
    world.real.v = T + 20 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", id, {
      title: "Edited last, desktop clock 10 minutes behind",
    });
    syncAll(world);
    const end = fields(world.phone.db, id);
    expect(end?.title).toBe("Edited last, desktop clock 10 minutes behind");
    expect(fields(world.desk.db, id)).toEqual(end);
    expect(fields(world.central, id)).toEqual(end);
  });

  it("5. both devices tick one repeating task: one row per due day", () => {
    const world = makeWorld("e");
    const id = rowId.parse("00000000000000000010");
    seed(world, id, {
      name: "Take supplements",
      title: "Take supplements",
      due: "2026-12-09T18:30",
      recurrence: "FREQ=DAILY",
    });
    world.real.v = T + 10 * SEC;
    const first = tickTask(world.phone.db, world.phone.clock, id, {
      parent: { completed: "2026-12-09T18:31:00" },
      successor: successorFor(id, "2026-12-10T18:30"),
    });
    world.real.v = T + 20 * SEC;
    const second = tickTask(world.desk.db, world.desk.clock, id, {
      parent: { completed: "2026-12-09T18:32:00" },
      successor: successorFor(id, "2026-12-10T18:30"),
    });
    expect(first.nextId).toBe(nextRepeatId(id, "2026-12-10T18:30"));
    expect(second.nextId).toBe(first.nextId);
    syncAll(world);
    const phoneRows = allTasks(world.phone.db);
    expect(phoneRows).toHaveLength(2);
    expect(allTasks(world.desk.db)).toEqual(phoneRows);
    expect(allTasks(world.central)).toEqual(phoneRows);
    expect(phoneRows.find((row) => row.id === id)?.completed).toBe(
      "2026-12-09T18:32:00",
    );
    expect(phoneRows.find((row) => row.id === first.nextId)?.due).toBe(
      "2026-12-10T18:30",
    );

    const id2 = rowId.parse("00000000000000000011");
    seed(world, id2, {
      name: "Water plants",
      title: "Water plants",
      due: "2026-12-09T18:30",
      recurrence: "FREQ=DAILY",
    });
    world.real.v = T + 30 * SEC;
    tickTask(world.phone.db, world.phone.clock, id2, {
      parent: { completed: "2026-12-09T18:31:00" },
      successor: successorFor(id2, "2026-12-10T18:30"),
    });
    world.real.v = T + 40 * SEC;
    tickTask(world.desk.db, world.desk.clock, id2, {
      parent: { completed: "2026-12-09T18:32:00" },
      successor: successorFor(id2, "2026-12-11T18:30"),
    });
    syncAll(world);
    const days = allTasks(world.phone.db)
      .filter((row) => row.previous_id === id2)
      .map((row) => row.due)
      .sort();
    expect(days).toEqual(["2026-12-10T18:30", "2026-12-11T18:30"]);
  });

  it("6. 100 edits compact the feed and a late client converges", () => {
    const world = makeWorld("f");
    const id = seed(world);
    world.real.v = T + 60 * SEC;
    for (let i = 0; i < 100; i++) {
      writeCells(world.phone.db, world.phone.clock, "tasks", id, {
        title: `edit ${i}`,
      });
    }
    syncAll(world);
    const count = () =>
      world.central.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM changes",
      )?.n;
    expect(count()).toBe(106);
    const before = readTaskRow(world.central, id);
    compactChanges(world.central);
    expect(count()).toBe(6);
    expect(readTaskRow(world.central, id)).toEqual(before);
    expect(readTaskRow(world.desk.db, id)?.title).toBe("edit 99");

    const late = makeClient(join(world.dir, "late.db"), "late", 0, world.real);
    const feed = centralChangesSince(world.central, 0, "late");
    expect(feed.changes).toHaveLength(6);
    applyPull(late.db, late.clock, { ...feed, now: world.real.v });
    expect(readTaskRow(late.db, id)).toEqual(before);
    late.db.close();
  });

  it("7. a replayed push and pull change nothing", () => {
    const world = makeWorld("g");
    const id = seed(world);
    expect(push(world, world.phone)).toBe(0);
    expect(pull(world, world.phone)).toEqual({ received: 0, applied: 0 });

    const feed = centralChangesSince(world.central, 0, "desk");
    const centralBefore = fields(world.central, id);
    const feedCount = world.central.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM changes",
    )?.n;
    recordPush(world.central, feed.changes, { now: () => world.real.v });
    expect(
      world.central.get<{ n: number }>("SELECT COUNT(*) AS n FROM changes")?.n,
    ).toBe(feedCount);
    expect(fields(world.central, id)).toEqual(centralBefore);

    const reader = makeClient(
      join(world.dir, "reader.db"),
      "reader",
      0,
      world.real,
    );
    const first = applyPull(reader.db, reader.clock, {
      ...feed,
      now: world.real.v,
    });
    expect(first.applied).toBeGreaterThan(0);
    const readerAfter = fields(reader.db, id);
    const replay = applyPull(reader.db, reader.clock, {
      ...feed,
      now: world.real.v,
    });
    expect(replay).toEqual({ applied: 0, rejected: [] });
    expect(fields(reader.db, id)).toEqual(readerAfter);
    expect(pendingChanges(reader.db)).toEqual([]);
    reader.db.close();
  });
});

describe("untick across devices", () => {
  it("an untick tombstones the successor a later remote edit changed", () => {
    const world = makeWorld("untick");
    const id = rowId.parse("00000000000000000040");
    seed(world, id, {
      name: "Take supplements",
      title: "Take supplements",
      due: "2026-12-09T18:30",
      recurrence: "FREQ=DAILY",
    });
    world.real.v = T + 10 * SEC;
    const ticked = tickTask(world.phone.db, world.phone.clock, id, {
      parent: { completed: "2026-12-09T18:31:00" },
      successor: successorFor(id, "2026-12-10T18:30"),
    });
    syncAll(world);
    const nextId = ticked.nextId as RowId;
    world.real.v = T + 20 * SEC;
    untickTask(world.phone.db, world.phone.clock, id, {
      parent: { completed: null },
      nextDue: "2026-12-10T18:30",
    });
    world.real.v = T + 30 * SEC;
    writeCells(world.desk.db, world.desk.clock, "tasks", nextId, {
      title: "Take supplements and vitamin D",
    });
    syncAll(world);
    for (const db of [world.phone.db, world.desk.db, world.central]) {
      expect(fields(db, nextId)).toMatchObject({
        title: "Take supplements and vitamin D",
        deleted: true,
      });
    }
    expect(
      world.central.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM changes WHERE row=? AND col='title' AND val=?",
        nextId,
        JSON.stringify("Take supplements and vitamin D"),
      )?.n,
    ).toBe(1);
  });
});

describe("links and kills", () => {
  it("a pull can bring a link before its target", () => {
    const world = makeWorld("link");
    const target = rowId.parse("00000000000000000021");
    const child = rowId.parse("00000000000000000022");
    world.real.v = T + 5 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", child, {
      kind: "tasks",
      name: "Child",
      created: "2026-12-01",
      previous_id: target,
    });
    world.real.v = T + 10 * SEC;
    writeCells(world.phone.db, world.phone.clock, "tasks", target, {
      kind: "tasks",
      name: "Target",
      created: "2026-12-01",
    });
    push(world, world.phone);
    pull(world, world.desk);
    expect(readTaskRow(world.desk.db, child)?.previous_id).toBe(target);
    expect(readTaskRow(world.desk.db, target)?.name).toBe("Target");
  });

  it("a killed write leaves both rows or neither", () => {
    const dir = mkdtempSync(join(tmpdir(), "kill-"));
    tempDirs.push(dir);
    const child = join(dirname(fileURLToPath(import.meta.url)), "kill-child.mjs");
    const id = rowId.parse("00000000000000000030");
    for (const point of ["after-next", "after-complete", "after-commit"] as const) {
      const file = join(dir, `${point}.db`);
      const seedDb = openSqlite(file);
      writeCells(
        seedDb,
        new Clock(seedDb, "seed", { now: () => T }),
        "tasks",
        id,
        {
          kind: "tasks",
          name: "Take supplements",
          title: "Take supplements",
          created: "2026-12-01T09:00:00",
          due: "2026-12-09T18:30",
          recurrence: "FREQ=DAILY",
          deleted: false,
        },
      );
      seedDb.close();
      const result = spawnSync(process.execPath, [child, file, id, point], {
        encoding: "utf8",
      });
      expect(result.signal).toBe("SIGKILL");
      const db = openSqlite(file);
      const task = readTaskRow(db, id);
      const nexts = db.all<{ id: string }>(
        "SELECT id FROM tasks WHERE previous_id=?",
        id,
      );
      expect(
        db.get<{ integrity_check: string }>("PRAGMA integrity_check")
          ?.integrity_check,
      ).toBe("ok");
      if (point === "after-commit") {
        expect(task?.completed).toBe("2026-12-09T18:31:00");
        expect(nexts).toHaveLength(1);
        expect(nexts[0]?.id).toBe(nextRepeatId(id, "2026-12-10T18:30"));
      } else {
        expect(task?.completed).toBeNull();
        expect(nexts).toEqual([]);
      }
      db.close();
    }
  });
});
