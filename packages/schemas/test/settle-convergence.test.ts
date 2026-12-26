import { describe, expect, it } from "vitest";
import {
  applyPull,
  applyPushResponse,
  cellRuleError,
  centralChangesSince,
  Clock,
  dropRejected,
  migrateCentral,
  pendingChanges,
  recordPush,
  rejectedChanges,
  retryRejected,
  rowId,
  writeCells,
  type CellRuleRow,
  type Change,
} from "../src/index.js";
import { openSqlite } from "../src/sqlite.js";

const base = 1_800_000_000_000;
const row = rowId.parse("0123456789abcdef0123");
const seeds = 300;
const steps = 40;

function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Outcome = Record<"server" | "phone" | "desk", unknown> & { hiddenEdits: number };

function outcomeOf(seed: number): Outcome {
  const random = randomFrom(seed);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const time = { now: base };
  const server = openSqlite(":memory:");
  migrateCentral(server);
  const devices = ["phone", "desk"].map((node) => {
    const db = openSqlite(":memory:");
    return { db, clock: new Clock(db, node, { now: () => time.now }) };
  });
  type Device = (typeof devices)[number];

  const values = {
    kind: ["deeds"],
    status: ["active", "done", "someday"],
    title: ["x", "y", null],
    due: ["2027-01-01", "2027-02-02", null],
  } as const;
  const columns = Object.keys(values) as (keyof typeof values)[];

  const isStored = (record: Change) =>
    server.get(
      "SELECT 1 FROM changes WHERE stamp=? AND row=? AND col=?",
      record.stamp,
      record.row,
      record.column,
    ) !== undefined;

  const push = ({ db, clock }: Device, refusals: number, replyArrives: boolean) => {
    const sent = pendingChanges(db);
    const refused = sent.filter((record) => !isStored(record) && random() < refusals);
    const result = recordPush(
      server,
      sent.filter((record) => !refused.includes(record)),
      { now: () => time.now },
    );
    if (!replyArrives) return;
    const rejected = [
      ...(result.rejected ?? []),
      ...refused.map((change) => ({ change, reason: "rule" as const, message: "refused" })),
    ];
    applyPushResponse(db, clock, { ...result, now: time.now, rejected }, sent);
  };

  const pull = ({ db, clock }: Device) => {
    const since = Number(db.get<{ v: string }>("SELECT v FROM meta WHERE k='cursor'")?.v ?? 0);
    applyPull(db, clock, {
      ...centralChangesSince(server, since, clock.node),
      now: time.now,
    });
  };

  const settle = ({ db, clock }: Device) => {
    const parked = rejectedChanges(db);
    if (parked.length === 0) return;
    const { id } = pick(parked);
    if (random() < 0.4) retryRejected(db, clock, id);
    else dropRejected(db, id);
  };

  const edit = ({ db, clock }: Device) => {
    const column = pick(columns);
    const value = pick<string | null>(values[column]);
    const current = db.get<CellRuleRow>("SELECT kind,status,makes,due FROM tasks WHERE id=?", row);
    if (cellRuleError("tasks", column, value, current) !== null) return;
    writeCells(db, clock, "tasks", row, { [column]: value });
  };

  const hiddenEditsOn = ({ db }: Device) =>
    pendingChanges(db).filter((record) => {
      const shown = db.get<{ stamp: string }>(
        "SELECT stamp FROM clock WHERE row=? AND col=?",
        record.row,
        record.column,
      );
      return shown === undefined || shown.stamp < record.stamp;
    }).length;

  let hiddenEdits = 0;
  const actions = [
    edit,
    edit,
    (device: Device) => push(device, 0.4, random() > 0.15),
    pull,
    settle,
  ];
  for (let step = 0; step < steps; step++) {
    time.now += 1 + Math.floor(random() * 50);
    const device = pick(devices);
    pick(actions)(device);
    hiddenEdits += hiddenEditsOn(device);
  }
  for (let round = 0; round < 6; round++) {
    time.now += 10;
    for (const device of devices) push(device, 0, true);
    for (const device of devices) pull(device);
    for (const { db } of devices) {
      for (const entry of rejectedChanges(db)) dropRejected(db, entry.id);
    }
  }

  const cells = [server, ...devices.map((device) => device.db)].map((db) => {
    const found = db.get("SELECT kind,status,title,due FROM tasks WHERE id=?", row);
    db.close();
    return { kind: null, status: null, title: null, due: null, ...(found ?? {}) };
  });
  return { server: cells[0], phone: cells[1], desk: cells[2], hiddenEdits };
}

describe("devices that drop and retry refused changes", () => {
  const outcomes = Array.from({ length: seeds }, (_, seed) => ({ seed, ...outcomeOf(seed) }));

  it(`end on the server's cells after each of ${seeds} seeded runs with lost replies`, () => {
    const diverged = outcomes.filter(({ server, phone, desk }) =>
      [phone, desk].some((cells) => JSON.stringify(cells) !== JSON.stringify(server)),
    );

    expect(diverged).toEqual([]);
  });

  it("never hide an unsent edit behind an older value", () => {
    expect(outcomes.filter((outcome) => outcome.hiddenEdits > 0)).toEqual([]);
  });
});
