import type { ZodType } from "zod";
import { dateOrDatetime } from "./vocabulary.js";
import { sha1Hex } from "./hash.js";
import {
  change,
  formatStamp,
  listColumnNames,
  listColumns,
  listRow,
  nodeId,
  parseStamp,
  rowId,
  taskColumnNames,
  taskColumns,
  taskRow,
} from "./rows.js";
import type {
  Change,
  ChangeTable,
  ListRow,
  NodeId,
  RowId,
  Stamp,
  TaskRow,
} from "./rows.js";
import { pullResponse, pushResponse } from "./wire.js";
import type { PullResponse, PushResponse } from "./wire.js";
import type { DateOrDatetime } from "./vocabulary.js";

export type DbValue = string | number | null;

/** The narrow database port that the app driver and tests implement. */
export interface Db {
  run(sql: string, ...params: DbValue[]): void;
  get<T>(sql: string, ...params: DbValue[]): T | undefined;
  all<T>(sql: string, ...params: DbValue[]): T[];
  transaction<T>(fn: () => T): T;
}

export const maxAheadMs = 24 * 60 * 60 * 1000;

export class StampAheadError extends Error {
  readonly stamp: Stamp;
  readonly nowMs: number;

  constructor(value: Stamp, nowMs: number) {
    super(`stamp ${value} is more than a day ahead of ${nowMs}`);
    this.name = "StampAheadError";
    this.stamp = value;
    this.nowMs = nowMs;
  }
}

/** Refuse a stamp more than a day ahead of the wall clock. */
export function checkStampAhead(value: Stamp, nowMs: number): void {
  const parts = parseStamp(value);
  if (parts.ms > nowMs + maxAheadMs) {
    throw new StampAheadError(value, nowMs);
  }
}

const migrations: { version: number; statements: string[] }[] = [
  {
    version: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS tasks(
        id TEXT PRIMARY KEY, kind TEXT, name TEXT, title TEXT, created TEXT,
        due TEXT, completed TEXT, recurrence TEXT, previous_id TEXT,
        reminders TEXT, list_id TEXT, sort_order INTEGER, alert_weight TEXT,
        status TEXT, series_id TEXT, blocked_by_ids TEXT, after_ids TEXT,
        body TEXT, extra TEXT, deleted INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS lists(
        id TEXT PRIMARY KEY, name TEXT, created TEXT, body TEXT, extra TEXT,
        deleted INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS clock(
        tbl TEXT, row TEXT, col TEXT, stamp TEXT,
        PRIMARY KEY(tbl,row,col)) WITHOUT ROWID`,
      `CREATE TABLE IF NOT EXISTS log(
        stamp TEXT, tbl TEXT, row TEXT, col TEXT, val TEXT, node TEXT,
        pushed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(stamp,tbl,row,col)) WITHOUT ROWID`,
      `CREATE INDEX IF NOT EXISTS log_unpushed ON log(pushed) WHERE pushed=0`,
    ],
  },
  {
    version: 2,
    statements: [`ALTER TABLE tasks ADD COLUMN makes TEXT`],
  },
];

/** Create the local task, list, clock and log tables. Safe to run again. */
export function migrate(db: Db): void {
  db.run(
    "CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID",
  );
  const row = db.get<{ v: string }>("SELECT v FROM meta WHERE k='schema_version'");
  const current = row === undefined ? 0 : Number(row.v);
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    db.transaction(() => {
      for (const statement of migration.statements) db.run(statement);
      db.run(
        "INSERT INTO meta(k,v) VALUES('schema_version',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
        String(migration.version),
      );
    });
  }
}

/** Create the central change feed table. Safe to run again. */
export function migrateCentral(db: Db): void {
  db.run(
    `CREATE TABLE IF NOT EXISTS changes(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, stamp TEXT, tbl TEXT, row TEXT,
      col TEXT, val TEXT, node TEXT, UNIQUE(stamp,tbl,row,col))`,
  );
}

export class Clock {
  readonly node: NodeId;
  private readonly db: Db;
  private readonly now: () => number;
  private ms: number;
  private counter: number;
  private offsetMs: number;

  constructor(db: Db, node: string, options: { now?: () => number } = {}) {
    this.db = db;
    this.node = nodeId.parse(node);
    this.now = options.now ?? Date.now;
    const saved = db.get<{ v: string }>("SELECT v FROM meta WHERE k='clock'");
    const parts: [number, number] = saved === undefined ? [0, 0] : JSON.parse(saved.v);
    this.ms = parts[0];
    this.counter = parts[1];
    const offset = db.get<{ v: string }>("SELECT v FROM meta WHERE k='offset'");
    this.offsetMs = offset === undefined ? 0 : Number(offset.v);
  }

  get offset(): number {
    return this.offsetMs;
  }

  /** Learn the gap between this device and athena's clock. */
  observeServerTime(serverNowMs: number, localNowMs = this.now()): void {
    if (!Number.isSafeInteger(serverNowMs) || serverNowMs < 0) {
      throw new RangeError(`server time out of range: ${serverNowMs}`);
    }
    this.offsetMs = serverNowMs - localNowMs;
    this.saveMeta("offset", String(this.offsetMs));
  }

  /** A stamp for a new change, using the corrected wall clock. */
  tick(): Stamp {
    const wall = this.now() + this.offsetMs;
    if (wall > this.ms) {
      this.ms = wall;
      this.counter = 0;
    } else {
      this.counter++;
    }
    this.saveClock();
    return formatStamp({ ms: this.ms, counter: this.counter, node: this.node });
  }

  /** Move past a remote stamp, refusing one far ahead of the corrected clock. */
  seen(remote: Stamp): void {
    checkStampAhead(remote, this.now() + this.offsetMs);
    const parts = parseStamp(remote);
    if (
      parts.ms > this.ms ||
      (parts.ms === this.ms && parts.counter > this.counter)
    ) {
      this.ms = parts.ms;
      this.counter = parts.counter;
      this.saveClock();
    }
  }

  private saveClock(): void {
    this.saveMeta("clock", JSON.stringify([this.ms, this.counter]));
  }

  private saveMeta(key: string, value: string): void {
    this.db.run(
      "INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
      key,
      value,
    );
  }
}

const columnNames: Record<ChangeTable, readonly string[]> = {
  tasks: taskColumnNames,
  lists: listColumnNames,
};

function columnSchema(table: ChangeTable, column: string): ZodType {
  const schemas = table === "tasks" ? taskColumns : listColumns;
  if (!Object.hasOwn(schemas, column)) {
    throw new Error(`bad column ${table}.${column}`);
  }
  return schemas[column as keyof typeof schemas] as ZodType;
}

/** The current row values that the cross-column rules read. */
export type CellRuleRow = {
  kind: TaskRow["kind"] | null;
  status: TaskRow["status"] | null;
  makes?: TaskRow["makes"] | null;
  due?: TaskRow["due"] | null;
};

/**
 * Cross-column rules a single-column change cannot express: a row's
 * kind is fixed, only a deed has a status, a deed keeps one, only a
 * series has `makes`, a series keeps it, a quest keeps a `due`, and a
 * series has none.
 * Returns the refusal message, or null when the change is allowed.
 */
export function cellRuleError(
  table: ChangeTable,
  column: string,
  value: unknown,
  current: CellRuleRow = { kind: null, status: null, makes: null, due: null },
): string | null {
  if (table !== "tasks") return null;
  if (column === "kind" && current.kind !== null && value !== current.kind) {
    return `kind is fixed: row is ${current.kind}`;
  }
  const nextKind = column === "kind" ? value : current.kind;
  const nextStatus = column === "status" ? value : current.status;
  if (nextStatus != null && nextKind !== "deeds") {
    return "only a deed has a status";
  }
  if (column === "status" && value === null && nextKind === "deeds") {
    return "a deed needs a status";
  }
  const nextMakes = column === "makes" ? value : (current.makes ?? null);
  if (nextMakes != null && nextKind !== "series") {
    return "only a series has makes";
  }
  if (column === "makes" && value === null && nextKind === "series") {
    return "a series needs makes";
  }
  if (column === "due" && value === null && nextKind === "quests") {
    return "a quest needs due";
  }
  const nextDue = column === "due" ? value : (current.due ?? null);
  if (nextDue != null && nextKind === "series") {
    return "a series has no due";
  }
  return null;
}

function encodeValue(value: unknown): DbValue {
  if (value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "object") return JSON.stringify(value);
  throw new Error(`cell value is not JSON: ${String(value)}`);
}

const ruleColumns = new Set(["kind", "status", "makes", "due"]);

/** Apply one change if its stamp is later than the cell's stamp. */
export function applyCell(db: Db, record: Change): boolean {
  columnSchema(record.table, record.column);
  const have = db.get<{ stamp: string }>(
    "SELECT stamp FROM clock WHERE tbl=? AND row=? AND col=?",
    record.table,
    record.row,
    record.column,
  );
  if (have !== undefined && have.stamp >= record.stamp) return false;
  if (record.table === "tasks" && ruleColumns.has(record.column)) {
    const row = db.get<{
      kind: string | null;
      status: string | null;
      makes: string | null;
      due: string | null;
    }>("SELECT kind, status, makes, due FROM tasks WHERE id=?", record.row) ?? {
      kind: null,
      status: null,
      makes: null,
      due: null,
    };
    const refused = cellRuleError(record.table, record.column, record.value, {
      kind: row.kind as CellRuleRow["kind"],
      status: row.status as CellRuleRow["status"],
      makes: row.makes as CellRuleRow["makes"],
      due: row.due,
    } as CellRuleRow);
    if (refused !== null) throw new Error(refused);
  }
  db.run(`INSERT OR IGNORE INTO ${record.table}(id) VALUES(?)`, record.row);
  db.run(
    `UPDATE ${record.table} SET ${record.column}=? WHERE id=?`,
    encodeValue(record.value),
    record.row,
  );
  db.run(
    "INSERT INTO clock(tbl,row,col,stamp) VALUES(?,?,?,?) ON CONFLICT(tbl,row,col) DO UPDATE SET stamp=excluded.stamp",
    record.table,
    record.row,
    record.column,
    record.stamp,
  );
  return true;
}

export type TaskRowPatch = Partial<Omit<TaskRow, "id">>;
export type ListRowPatch = Partial<Omit<ListRow, "id">>;

function writeCellsIn(
  db: Db,
  clock: Clock,
  table: ChangeTable,
  row: RowId,
  patch: TaskRowPatch | ListRowPatch,
): void {
  const allowed = new Set(columnNames[table]);
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) throw new Error(`bad column ${table}.${key}`);
  }
  for (const column of columnNames[table]) {
    if (!Object.hasOwn(patch, column)) continue;
    const raw = (patch as Record<string, unknown>)[column];
    if (raw === undefined) continue;
    const value = columnSchema(table, column).parse(raw);
    const record: Change = {
      stamp: clock.tick(),
      table,
      row,
      column,
      value,
      node: clock.node,
    } as Change;
    applyCell(db, record);
    db.run(
      "INSERT OR IGNORE INTO log(stamp,tbl,row,col,val,node,pushed) VALUES(?,?,?,?,?,?,0)",
      record.stamp,
      table,
      row,
      column,
      JSON.stringify(value),
      clock.node,
    );
  }
}

/** Write cells in one transaction, giving each cell its own stamp. */
export function writeCells(
  db: Db,
  clock: Clock,
  table: "tasks",
  row: RowId,
  patch: TaskRowPatch,
): void;
export function writeCells(
  db: Db,
  clock: Clock,
  table: "lists",
  row: RowId,
  patch: ListRowPatch,
): void;
export function writeCells(
  db: Db,
  clock: Clock,
  table: ChangeTable,
  row: RowId,
  patch: TaskRowPatch | ListRowPatch,
): void {
  db.transaction(() => writeCellsIn(db, clock, table, row, patch));
}

/** The id of the next occurrence of a repeat: task id and next due. */
export function nextRepeatId(taskId: RowId, nextDue: DateOrDatetime): RowId {
  const id = rowId.parse(taskId);
  const due = dateOrDatetime.parse(nextDue);
  return rowId.parse(sha1Hex(["next", id, due].join("|")).slice(0, 20));
}

export type SuccessorCells = {
  due: DateOrDatetime;
  cells: Omit<TaskRowPatch, "due" | "deleted">;
};

export type TickOptions = {
  parent: TaskRowPatch & { completed: DateOrDatetime };
  successor?: SuccessorCells | null;
  hook?: (step: "after-next" | "after-complete") => void;
};

export type TickResult = { changed: boolean; nextId: RowId | null };

function rowExists(db: Db, id: RowId): { deleted: boolean } | null {
  const row = db.get<{ deleted: number | null }>(
    "SELECT deleted FROM tasks WHERE id=?",
    id,
  );
  return row === undefined ? null : { deleted: row.deleted === 1 };
}

function cellStamp(db: Db, row: RowId, column: string): Stamp | null {
  const have = db.get<{ stamp: string }>(
    "SELECT stamp FROM clock WHERE tbl='tasks' AND row=? AND col=?",
    row,
    column,
  );
  return have === undefined ? null : (have.stamp as Stamp);
}

function stampedAfter(db: Db, row: RowId, stamp: Stamp): boolean {
  const later = db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM clock WHERE tbl='tasks' AND row=? AND stamp>?",
    row,
    stamp,
  );
  return later !== undefined && later.n > 0;
}

/**
 * Settle a task in one transaction: write the caller's parent cells and,
 * for a repeat, the caller's successor cells. The core owns the
 * successor id, the keep-an-existing-row rule and the row-rule check.
 * It never computes what the next occurrence holds.
 */
export function tickTask(
  db: Db,
  clock: Clock,
  id: RowId,
  options: TickOptions,
): TickResult {
  const { parent, successor = null, hook } = options;
  return db.transaction(() => {
    const task = readTaskRow(db, id);
    if (task === null || task.completed !== null) {
      return { changed: false, nextId: null };
    }
    let nextId: RowId | null = null;
    if (successor !== null) {
      nextId = nextRepeatId(id, successor.due);
      const existing = rowExists(db, nextId);
      if (existing === null || existing.deleted) {
        writeCellsIn(db, clock, "tasks", nextId, {
          ...successor.cells,
          due: successor.due,
          deleted: false,
        });
      }
      hook?.("after-next");
    }
    writeCellsIn(db, clock, "tasks", id, parent);
    readTaskRow(db, id);
    if (nextId !== null) readTaskRow(db, nextId);
    hook?.("after-complete");
    return { changed: true, nextId };
  });
}

export type UntickOptions = {
  parent: TaskRowPatch & { completed: null };
  nextDue?: DateOrDatetime | null;
};

export type UntickResult = {
  changed: boolean;
  removedId: RowId | null;
  keptId: RowId | null;
};

/**
 * Reopen a task with the caller's parent cells. A successor with no
 * cell stamped after the tick's `completed` cell is tombstoned in the
 * same transaction. Any later stamp, even one that wrote the same
 * value, keeps it.
 */
export function untickTask(
  db: Db,
  clock: Clock,
  id: RowId,
  options: UntickOptions,
): UntickResult {
  const { parent, nextDue = null } = options;
  return db.transaction(() => {
    const task = readTaskRow(db, id);
    if (task === null || task.completed === null) {
      return { changed: false, removedId: null, keptId: null };
    }
    const tickStamp = cellStamp(db, id, "completed");
    writeCellsIn(db, clock, "tasks", id, parent);
    readTaskRow(db, id);
    let removedId: RowId | null = null;
    let keptId: RowId | null = null;
    if (nextDue !== null) {
      const nextId = nextRepeatId(id, nextDue);
      const successor = rowExists(db, nextId);
      if (successor !== null && !successor.deleted) {
        if (tickStamp !== null && !stampedAfter(db, nextId, tickStamp)) {
          writeCellsIn(db, clock, "tasks", nextId, { deleted: true });
          removedId = nextId;
        } else {
          keptId = nextId;
        }
      }
    }
    return { changed: true, removedId, keptId };
  });
}

function parseJson<T>(text: unknown, fallback: T): T {
  return typeof text === "string" ? (JSON.parse(text) as T) : fallback;
}

/** Read one task or deed row from the table. */
export function readTaskRow(db: Db, id: RowId): TaskRow | null {
  const row = db.get<Record<string, unknown>>(
    "SELECT * FROM tasks WHERE id=?",
    id,
  );
  if (row === undefined) return null;
  return taskRow.parse({
    id,
    kind: row.kind,
    name: row.name,
    title: row.title ?? null,
    created: row.created,
    due: row.due ?? null,
    completed: row.completed ?? null,
    recurrence: row.recurrence ?? null,
    previous_id: row.previous_id ?? null,
    reminders: parseJson(row.reminders, []),
    list_id: row.list_id ?? null,
    sort_order: typeof row.sort_order === "number" ? row.sort_order : null,
    alert_weight: row.alert_weight ?? null,
    status: row.status ?? null,
    series_id: row.series_id ?? null,
    makes: row.makes ?? null,
    blocked_by_ids: parseJson(row.blocked_by_ids, []),
    after_ids: parseJson(row.after_ids, []),
    body: typeof row.body === "string" ? row.body : "",
    extra: parseJson(row.extra, {}),
    deleted: row.deleted === 1 || row.deleted === true,
  });
}

/** Read one list row from the table. */
export function readListRow(db: Db, id: RowId): ListRow | null {
  const row = db.get<Record<string, unknown>>(
    "SELECT * FROM lists WHERE id=?",
    id,
  );
  if (row === undefined) return null;
  return listRow.parse({
    id,
    name: row.name,
    created: row.created,
    body: typeof row.body === "string" ? row.body : "",
    extra: parseJson(row.extra, {}),
    deleted: row.deleted === 1 || row.deleted === true,
  });
}

type LogRow = {
  stamp: string;
  tbl: ChangeTable;
  row: RowId;
  col: string;
  val: string;
  node: NodeId;
};

/** The local changes a client has not pushed yet, in stamp order. */
export function pendingChanges(db: Db): Change[] {
  return db
    .all<LogRow>(
      "SELECT stamp,tbl,row,col,val,node FROM log WHERE pushed=0 ORDER BY stamp",
    )
    .map((entry) =>
      change.parse({
        stamp: entry.stamp,
        table: entry.tbl,
        row: entry.row,
        column: entry.col,
        value: JSON.parse(entry.val),
        node: entry.node,
      }),
    );
}

function markPushedIn(db: Db, changes: readonly Change[]): void {
  for (const record of changes) {
    db.run(
      "UPDATE log SET pushed=1 WHERE stamp=? AND tbl=? AND row=? AND col=?",
      record.stamp,
      record.table,
      record.row,
      record.column,
    );
  }
}

export function markPushed(db: Db, changes: readonly Change[]): void {
  db.transaction(() => markPushedIn(db, changes));
}

function maxSeq(db: Db): number {
  const row = db.get<{ s: number }>(
    "SELECT COALESCE(MAX(seq),0) AS s FROM changes",
  );
  return row === undefined ? 0 : Number(row.s);
}

/** The athena side of a push: record the feed and merge the changes. */
export function recordPush(
  db: Db,
  changes: readonly Change[],
  options: { now?: () => number } = {},
): { accepted: number; seq: number } {
  const now = options.now ?? Date.now;
  for (const record of changes) checkStampAhead(record.stamp, now());
  let accepted = 0;
  db.transaction(() => {
    for (const record of changes) {
      const stored = db.get<{ seq: number }>(
        "SELECT seq FROM changes WHERE stamp=? AND tbl=? AND row=? AND col=?",
        record.stamp,
        record.table,
        record.row,
        record.column,
      );
      if (stored === undefined) {
        db.run(
          "INSERT INTO changes(stamp,tbl,row,col,val,node) VALUES(?,?,?,?,?,?)",
          record.stamp,
          record.table,
          record.row,
          record.column,
          JSON.stringify(record.value),
          record.node,
        );
        accepted++;
      }
      applyCell(db, record);
    }
  });
  return { accepted, seq: maxSeq(db) };
}

/** The athena side of a pull: the feed after `since`, excluding `node`. */
export function centralChangesSince(
  db: Db,
  since: number,
  excludeNode: NodeId,
): { changes: Change[]; seq: number } {
  const changes = db
    .all<LogRow>(
      "SELECT stamp,tbl,row,col,val,node FROM changes WHERE seq>? AND node<>? ORDER BY seq",
      since,
      excludeNode,
    )
    .map((entry) =>
      change.parse({
        stamp: entry.stamp,
        table: entry.tbl,
        row: entry.row,
        column: entry.col,
        value: JSON.parse(entry.val),
        node: entry.node,
      }),
    );
  return { changes, seq: maxSeq(db) };
}

/** Keep the latest change per cell in the central feed. */
export function compactChanges(db: Db): void {
  db.run(
    `DELETE FROM changes WHERE seq NOT IN (
      SELECT seq FROM changes c WHERE stamp=(
        SELECT MAX(stamp) FROM changes d
        WHERE d.tbl=c.tbl AND d.row=c.row AND d.col=c.col))`,
  );
}

/** Apply a push reply: learn the server clock and mark the batch pushed. */
export function applyPushResponse(
  db: Db,
  clock: Clock,
  response: PushResponse,
  sent: readonly Change[],
): void {
  const parsed = pushResponse.parse(response);
  db.transaction(() => {
    clock.observeServerTime(parsed.now);
    markPushedIn(db, sent);
  });
}

/** Apply a pull reply in one transaction, learning the offset and cursor. */
export function applyPull(
  db: Db,
  clock: Clock,
  response: PullResponse,
): number {
  const parsed = pullResponse.parse(response);
  let applied = 0;
  db.transaction(() => {
    clock.observeServerTime(parsed.now);
    for (const record of parsed.changes) {
      clock.seen(record.stamp);
      if (applyCell(db, record)) applied++;
    }
    db.run(
      "INSERT INTO meta(k,v) VALUES('cursor',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
      String(parsed.seq),
    );
  });
  return applied;
}
