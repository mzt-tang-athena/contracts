import type { ZodError, ZodType } from "zod";
import { changeKey } from "./change-key.js";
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
  stamp,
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
import type { PullResponse, PushResponse, RejectReason, Rejection } from "./wire.js";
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

export class UnsentRejectionError extends Error {
  readonly change: unknown;

  constructor(value: unknown) {
    super(`push reply rejects a change the client did not send: ${JSON.stringify(value)}`);
    this.name = "UnsentRejectionError";
    this.change = value;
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
  {
    version: 3,
    statements: [
      `CREATE TABLE IF NOT EXISTS rejected(
        id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL,
        change TEXT NOT NULL, reason TEXT NOT NULL, message TEXT NOT NULL,
        UNIQUE(source,change))`,
    ],
  },
  {
    version: 4,
    statements: [
      `CREATE TABLE IF NOT EXISTS acked(
        tbl TEXT, row TEXT, col TEXT, stamp TEXT, val TEXT, node TEXT,
        PRIMARY KEY(tbl,row,col)) WITHOUT ROWID`,
      `INSERT OR IGNORE INTO acked(tbl,row,col,stamp,val,node)
        SELECT tbl,row,col,MAX(stamp),val,node FROM log WHERE pushed=1
        GROUP BY tbl,row,col`,
      `DELETE FROM meta WHERE k='cursor'`,
      `ALTER TABLE dropped ADD COLUMN change TEXT`,
      `ALTER TABLE dropped ADD COLUMN reason TEXT`,
    ],
  },
];

/** Create the local task, list, clock and log tables. Safe to run again. */
export function migrate(db: Db): void {
  db.run(
    "CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID",
  );
  db.run("CREATE TABLE IF NOT EXISTS dropped(change_key TEXT PRIMARY KEY) WITHOUT ROWID");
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
  private latestSeen: Stamp | null;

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
    const seen = db.get<{ v: string }>("SELECT v FROM meta WHERE k='seen'");
    this.latestSeen = seen === undefined ? null : (seen.v as Stamp);
  }

  get offset(): number {
    return this.offsetMs;
  }

  get lastSeen(): Stamp | null {
    return this.latestSeen;
  }

  correctedWall(): number {
    return this.now() + this.offsetMs;
  }

  isPastGuard(): boolean {
    return this.ms > this.correctedWall() + maxAheadMs;
  }

  rewindPastGuard(floor: Stamp | null): boolean {
    if (!this.isPastGuard()) return false;
    const wall = this.correctedWall();
    const kept = floor === null ? null : parseStamp(floor);
    if (kept !== null && kept.ms >= wall) {
      this.ms = kept.ms;
      this.counter = kept.counter;
    } else {
      this.ms = wall;
      this.counter = 0;
    }
    this.saveClock();
    return true;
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
    const wall = this.correctedWall();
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
    checkStampAhead(remote, this.correctedWall());
    if (this.latestSeen === null || remote > this.latestSeen) {
      this.latestSeen = remote;
      this.saveMeta("seen", remote);
    }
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
  if (isStale(db, record)) return false;
  const refused = ruleRefusal(db, record);
  if (refused !== null) throw new Error(refused);
  writeCell(db, record);
  return true;
}

function writeCell(db: Db, record: Change): void {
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
}

function isStale(db: Db, record: Change): boolean {
  const have = db.get<{ stamp: string }>(
    "SELECT stamp FROM clock WHERE tbl=? AND row=? AND col=?",
    record.table,
    record.row,
    record.column,
  );
  return have !== undefined && have.stamp >= record.stamp;
}

function ruleRefusal(db: Db, record: Change): string | null {
  if (record.table !== "tasks" || !ruleColumns.has(record.column)) return null;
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
  return cellRuleError(record.table, record.column, record.value, {
    kind: row.kind as CellRuleRow["kind"],
    status: row.status as CellRuleRow["status"],
    makes: row.makes as CellRuleRow["makes"],
    due: row.due,
  } as CellRuleRow);
}

type Judgement =
  | { verdict: "apply" | "stale"; change: Change }
  | { verdict: "reject"; reason: RejectReason; message: string; stamp: Stamp | null };

function describeIssues(error: ZodError): string {
  return error.issues
    .map((issue) => [...issue.path.map(String), issue.message].join(": "))
    .join("; ");
}

function withinGuard(value: unknown, nowMs: number): Stamp | null {
  const parsed = stamp.safeParse(value);
  if (!parsed.success) return null;
  return parseStamp(parsed.data).ms > nowMs + maxAheadMs ? null : parsed.data;
}

function judge(db: Db, raw: unknown, nowMs: number): Judgement {
  const parsed = change.safeParse(raw);
  const rawStamp =
    typeof raw === "object" && raw !== null ? (raw as { stamp?: unknown }).stamp : undefined;
  const refuse = (reason: RejectReason, message: string): Judgement => ({
    verdict: "reject",
    reason,
    message,
    stamp: withinGuard(rawStamp, nowMs),
  });
  if (!parsed.success) return refuse("schema", describeIssues(parsed.error));
  const record = parsed.data;
  if (withinGuard(record.stamp, nowMs) === null) {
    return refuse("ahead", new StampAheadError(record.stamp, nowMs).message);
  }
  const judged = judgeCell(db, record);
  return judged.verdict === "reject" ? refuse(judged.reason, judged.message) : judged;
}

function judgeStored(db: Db, raw: unknown): Judgement {
  const parsed = change.safeParse(raw);
  if (parsed.success) return judgeCell(db, parsed.data);
  return {
    verdict: "reject",
    reason: "schema",
    message: describeIssues(parsed.error),
    stamp: null,
  };
}

function judgeCell(db: Db, record: Change): Judgement {
  if (isStale(db, record)) return { verdict: "stale", change: record };
  const refused = ruleRefusal(db, record);
  if (refused !== null) {
    return { verdict: "reject", reason: "rule", message: refused, stamp: record.stamp };
  }
  return { verdict: "apply", change: record };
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
  landPulls(db, droppedPulls(db));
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

function storedChange(entry: LogRow): Change {
  return {
    stamp: entry.stamp,
    table: entry.tbl,
    row: entry.row,
    column: entry.col,
    value: JSON.parse(entry.val),
    node: entry.node,
  } as Change;
}

function fromLogRow(entry: LogRow): Change {
  return change.parse(storedChange(entry));
}

/** The local changes a client has not pushed yet, in stamp order. */
export function pendingChanges(db: Db): Change[] {
  return db
    .all<LogRow>(
      "SELECT stamp,tbl,row,col,val,node FROM log WHERE pushed=0 ORDER BY stamp",
    )
    .map(fromLogRow);
}

function keepAcked(db: Db, record: Change): void {
  db.run(
    `INSERT INTO acked(tbl,row,col,stamp,val,node) VALUES(?,?,?,?,?,?)
      ON CONFLICT(tbl,row,col) DO UPDATE
      SET stamp=excluded.stamp, val=excluded.val, node=excluded.node
      WHERE excluded.stamp>acked.stamp`,
    record.table,
    record.row,
    record.column,
    record.stamp,
    JSON.stringify(record.value),
    record.node,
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
    keepAcked(db, record);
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

export type PushResult = { accepted: number; seq: number; rejected?: Rejection[] };

/** The athena side of a push: record the feed and merge the changes. */
export function recordPush(
  db: Db,
  changes: readonly unknown[],
  options: { now?: () => number } = {},
): PushResult {
  const now = options.now ?? Date.now;
  let accepted = 0;
  const rejected = db.transaction(() =>
    takeEach(changes, (raw) => {
      const judged = judge(db, raw, now());
      if (judged.verdict === "reject") return judged;
      const record = judged.change;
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
      if (judged.verdict === "apply") writeCell(db, record);
      return judged;
    }).rejected,
  );
  const seq = maxSeq(db);
  return rejected.length === 0 ? { accepted, seq } : { accepted, seq, rejected };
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
    .map(fromLogRow);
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
  const refused = new Map(parsed.rejected.map((entry) => [changeKey(entry.change), entry]));
  const sentKeys = new Set(sent.map((record) => changeKey(record)));
  const unsent = parsed.rejected.find((entry) => !sentKeys.has(changeKey(entry.change)));
  if (unsent !== undefined) throw new UnsentRejectionError(unsent.change);
  db.transaction(() => {
    clock.observeServerTime(parsed.now);
    for (const record of sent) {
      const rejection = refused.get(changeKey(record));
      if (rejection === undefined) {
        markPushedIn(db, [record]);
      } else if (rejection.reason !== "ahead") {
        unlog(db, record);
        keepRejected(db, "push", { ...rejection, change: record });
      }
    }
    restampPastGuard(db, clock);
  });
}

export type PullResult = { applied: number; rejected: Rejection[] };

/** Apply a pull reply in one transaction, learning the offset and cursor. */
export function applyPull(
  db: Db,
  clock: Clock,
  response: PullResponse,
): PullResult {
  const parsed = pullResponse.parse(response);
  return db.transaction(() => {
    clock.observeServerTime(parsed.now);
    restampPastGuard(db, clock);
    const taken = takeEach(parsed.changes, (raw) => takeRemote(db, clock, raw));
    const rejected: Rejection[] = [];
    for (const rejection of taken.rejected) {
      if (wasDropped(db, rejection.change)) {
        keepDropped(db, rejection);
      } else {
        keepRejected(db, "pull", rejection);
        rejected.push(rejection);
      }
    }
    landPulls(db, droppedPulls(db));
    db.run(
      "INSERT INTO meta(k,v) VALUES('cursor',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
      String(parsed.seq),
    );
    return { applied: taken.applied, rejected };
  });
}

type Refused = { at: number; raw: unknown; judged: Extract<Judgement, { verdict: "reject" }> };

function takeEach(
  raws: readonly unknown[],
  take: (raw: unknown) => Judgement,
): { applied: number; rejected: Rejection[] } {
  let applied = 0;
  const run = (at: number, raw: unknown): Refused[] => {
    const judged = take(raw);
    if (judged.verdict === "apply") applied++;
    return judged.verdict === "reject" ? [{ at, raw, judged }] : [];
  };
  const first = raws.flatMap((raw, at) => run(at, raw));
  const settled = first.filter((entry) => entry.judged.reason !== "rule");
  let waiting = first.filter((entry) => entry.judged.reason === "rule");
  while (waiting.length > 0) {
    const still = waiting.flatMap((entry) => run(entry.at, entry.raw));
    const stuck = still.length === waiting.length;
    waiting = still;
    if (stuck) break;
  }
  const rejected = [...settled, ...waiting]
    .sort((left, right) => left.at - right.at)
    .map(({ raw, judged }) => ({ change: raw, reason: judged.reason, message: judged.message }));
  return { applied, rejected };
}

function takeRemote(db: Db, clock: Clock, raw: unknown): Judgement {
  const judged = judge(db, raw, clock.correctedWall());
  if (judged.verdict === "reject") {
    if (judged.stamp !== null) clock.seen(judged.stamp);
    return judged;
  }
  clock.seen(judged.change.stamp);
  if (judged.verdict === "apply") writeCell(db, judged.change);
  keepAcked(db, judged.change);
  return judged;
}

function droppedKey(raw: unknown): string {
  return changeKey(raw) ?? JSON.stringify(raw);
}

function wasDropped(db: Db, raw: unknown): boolean {
  return db.get("SELECT 1 FROM dropped WHERE change_key=?", droppedKey(raw)) !== undefined;
}

function keepDropped(db: Db, rejection: Pick<Rejection, "change" | "reason">): void {
  db.run(
    "INSERT INTO dropped(change_key,change,reason) VALUES(?,?,?) ON CONFLICT(change_key) DO UPDATE SET change=excluded.change, reason=excluded.reason",
    droppedKey(rejection.change),
    JSON.stringify(rejection.change),
    rejection.reason,
  );
}

function unlog(db: Db, record: Change): void {
  db.run(
    "DELETE FROM log WHERE stamp=? AND tbl=? AND row=? AND col=?",
    record.stamp,
    record.table,
    record.row,
    record.column,
  );
}

function firstStampAfter(ms: number): string {
  return String(ms + 1).padStart(13, "0");
}

function restampPastGuard(db: Db, clock: Clock): void {
  if (!clock.isPastGuard()) return;
  const bound = firstStampAfter(clock.correctedWall() + maxAheadMs);
  const latest = (sql: string) => db.get<{ s: string | null }>(sql, bound)?.s ?? null;
  const known = [
    latest("SELECT MAX(stamp) AS s FROM clock WHERE stamp<?"),
    latest("SELECT MAX(stamp) AS s FROM log WHERE stamp<?"),
    clock.lastSeen !== null && clock.lastSeen < bound ? clock.lastSeen : null,
  ].filter((value): value is string => value !== null);
  const floor = known.length === 0 ? null : (known.sort().at(-1) as Stamp);
  clock.rewindPastGuard(floor);
  const ahead = db.all<LogRow>(
    "SELECT stamp,tbl,row,col,val,node FROM log WHERE pushed=0 AND stamp>=? ORDER BY stamp",
    bound,
  );
  for (const entry of ahead) {
    const fresh = clock.tick();
    db.run(
      "DELETE FROM log WHERE stamp=? AND tbl=? AND row=? AND col=?",
      entry.stamp,
      entry.tbl,
      entry.row,
      entry.col,
    );
    db.run(
      "INSERT INTO log(stamp,tbl,row,col,val,node,pushed) VALUES(?,?,?,?,?,?,0)",
      fresh,
      entry.tbl,
      entry.row,
      entry.col,
      entry.val,
      clock.node,
    );
    db.run(
      "UPDATE clock SET stamp=? WHERE tbl=? AND row=? AND col=? AND stamp=?",
      fresh,
      entry.tbl,
      entry.row,
      entry.col,
      entry.stamp,
    );
  }
}

export type RejectedSource = "pull" | "push";
export type RejectedChange = Rejection & { id: number; source: RejectedSource };

function keepRejected(db: Db, source: RejectedSource, rejection: Rejection): void {
  db.run(
    "INSERT INTO rejected(source,change,reason,message) VALUES(?,?,?,?) ON CONFLICT(source,change) DO UPDATE SET reason=excluded.reason, message=excluded.message",
    source,
    JSON.stringify(rejection.change),
    rejection.reason,
    rejection.message,
  );
}

export function rejectedChanges(db: Db): RejectedChange[] {
  return db
    .all<{ id: number; source: RejectedSource; change: string; reason: string; message: string }>(
      "SELECT id,source,change,reason,message FROM rejected ORDER BY id",
    )
    .map((entry) => ({ ...entry, change: JSON.parse(entry.change) as unknown }));
}

export function retryRejected(db: Db, clock: Clock, id: number): boolean {
  return db.transaction(() => {
    const entry = db.get<{ source: RejectedSource; change: string }>(
      "SELECT source, change FROM rejected WHERE id=?",
      id,
    );
    if (entry === undefined) return false;
    const raw: unknown = JSON.parse(entry.change);
    const judged = entry.source === "push" ? queueAgain(db, raw) : takeRemote(db, clock, raw);
    if (judged.verdict === "reject") {
      db.run(
        "UPDATE rejected SET reason=?, message=? WHERE id=?",
        judged.reason,
        judged.message,
        id,
      );
      return false;
    }
    db.run("DELETE FROM rejected WHERE id=?", id);
    landPulls(db, droppedPulls(db));
    return true;
  });
}

function queueAgain(db: Db, raw: unknown): Judgement {
  const judged = judgeStored(db, raw);
  if (judged.verdict === "reject") return judged;
  const record = judged.change;
  if (judged.verdict === "apply") writeCell(db, record);
  db.run(
    "INSERT OR IGNORE INTO log(stamp,tbl,row,col,val,node,pushed) VALUES(?,?,?,?,?,?,0)",
    record.stamp,
    record.table,
    record.row,
    record.column,
    JSON.stringify(record.value),
    record.node,
  );
  return judged;
}

export function dropRejected(db: Db, id: number): void {
  db.transaction(() => {
    const entry = db.get<{ source: RejectedSource; change: string; reason: RejectReason }>(
      "SELECT source, change, reason FROM rejected WHERE id=?",
      id,
    );
    if (entry === undefined) return;
    const raw: unknown = JSON.parse(entry.change);
    const record = change.safeParse(raw);
    if (entry.source === "pull") {
      keepDropped(db, { change: raw, reason: entry.reason });
      landPulls(db, droppedPulls(db));
    } else if (record.success) {
      const { table, row, column, stamp: dropped } = record.data;
      const held = db.get<{ stamp: string }>(
        "SELECT stamp FROM clock WHERE tbl=? AND row=? AND col=?",
        table,
        row,
        column,
      );
      if (held?.stamp === dropped) {
        restoreCell(db, table, row, column);
        landPulls(db, [...parkedPulls(db, row), ...droppedPulls(db)]);
      }
    }
    db.run("DELETE FROM rejected WHERE id=?", id);
  });
}

function restoreCell(db: Db, table: ChangeTable, row: RowId, column: string): void {
  const newest = db.get<LogRow>(
    `SELECT stamp,tbl,row,col,val,node FROM acked WHERE tbl=? AND row=? AND col=?
      UNION ALL
      SELECT stamp,tbl,row,col,val,node FROM log WHERE pushed=0 AND tbl=? AND row=? AND col=?
      ORDER BY stamp DESC LIMIT 1`,
    table,
    row,
    column,
    table,
    row,
    column,
  );
  if (newest !== undefined) {
    writeCell(db, storedChange(newest));
    return;
  }
  db.run("DELETE FROM clock WHERE tbl=? AND row=? AND col=?", table, row, column);
  db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, column === "deleted" ? 0 : null, row);
}

type KeptPull = { raw: unknown; settle: () => void };

function parkedPulls(db: Db, row: RowId): KeptPull[] {
  return db
    .all<{ id: number; change: string }>(
      "SELECT id, change FROM rejected WHERE source='pull' AND reason='rule'",
    )
    .map((entry) => ({
      raw: JSON.parse(entry.change),
      settle: () => db.run("DELETE FROM rejected WHERE id=?", entry.id),
    }))
    .filter((entry) => entry.raw.row === row);
}

function droppedPulls(db: Db): KeptPull[] {
  return db
    .all<{ change_key: string; change: string }>(
      "SELECT change_key, change FROM dropped WHERE reason='rule'",
    )
    .map((entry) => ({
      raw: JSON.parse(entry.change),
      settle: () => db.run("DELETE FROM dropped WHERE change_key=?", entry.change_key),
    }));
}

function landPulls(db: Db, kept: readonly KeptPull[]): void {
  const still = new Set(
    takeEach(
      kept.map((entry) => entry.raw),
      (raw) => {
        const judged = judgeStored(db, raw);
        if (judged.verdict === "apply") writeCell(db, judged.change);
        if (judged.verdict !== "reject") keepAcked(db, judged.change);
        return judged;
      },
    ).rejected.map((rejection) => rejection.change),
  );
  for (const entry of kept) if (!still.has(entry.raw)) entry.settle();
}
