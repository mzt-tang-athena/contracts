import { z } from "zod";
import {
  alertWeights,
  dateOrDatetime,
  deedStatuses,
  isoDate,
  isoDatetime,
  recurrenceRule,
} from "./vocabulary.js";

/**
 * Rows and changes for tasks and lists in SQLite, per ADR
 * 20261214-task-row-shape. A row holds one column per vault property.
 * A change sets one column of one row, and a column is the unit of
 * merge. Column values are JSON, so a change travels as written.
 */

/** A row id: 20 lowercase hex digits. Opaque; nothing parses it. */
export const rowId = z
  .string()
  .regex(/^[0-9a-f]{20}$/, "expected a row id: 20 lowercase hex digits");
export type RowId = z.infer<typeof rowId>;

/** A device or service that writes changes, such as `phone` or `athena`. */
export const nodeId = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,31}$/,
    "expected a node id of lowercase letters, digits and hyphens, 32 at most",
  );
export type NodeId = z.infer<typeof nodeId>;

/**
 * A stamp orders changes: 13 digits of milliseconds, 4 hex digits of
 * counter, then the node id, joined by hyphens. Digits and hex are
 * fixed width and lowercase, so stamps sort as plain text.
 */
export const stamp = z
  .string()
  .regex(
    /^\d{13}-[0-9a-f]{4}-[a-z0-9][a-z0-9-]{0,31}$/,
    "expected a stamp like 1765700000000-0000-phone",
  );
export type Stamp = z.infer<typeof stamp>;

export type StampParts = { ms: number; counter: number; node: NodeId };

const maxMs = 9_999_999_999_999;
const maxCounter = 0xffff;

export function formatStamp({ ms, counter, node }: StampParts): Stamp {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > maxMs) {
    throw new RangeError(`stamp ms out of range: ${ms}`);
  }
  if (!Number.isInteger(counter) || counter < 0 || counter > maxCounter) {
    throw new RangeError(`stamp counter out of range: ${counter}`);
  }
  return stamp.parse(
    `${String(ms).padStart(13, "0")}-${counter.toString(16).padStart(4, "0")}-${node}`,
  );
}

export function parseStamp(value: string): StampParts {
  const parsed = stamp.parse(value);
  return {
    ms: Number(parsed.slice(0, 13)),
    counter: Number.parseInt(parsed.slice(14, 18), 16),
    node: parsed.slice(19),
  };
}

/** The later stamp is the larger text. Equal stamps are one change. */
export function compareStamps(a: Stamp, b: Stamp): -1 | 0 | 1 {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** The kinds that have a row. Every work kind lives in the task table. */
export const rowKinds = ["tasks", "deeds", "quests", "series"] as const;
export type RowKind = (typeof rowKinds)[number];

/**
 * A property no column carries, kept as the parser read it. A key that
 * starts with `_unresolved ` holds a link whose target is not a row.
 */
export const extraColumn = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string()), z.null()]),
);
export type Extra = z.infer<typeof extraColumn>;

/** Every column of a task row except its id, per column. */
export const taskColumns = {
  kind: z.enum(rowKinds),
  /** The note's file name without `.md`; the markdown copy reuses it. */
  name: z.string().min(1),
  title: z.string().min(1).nullable(),
  created: dateOrDatetime,
  due: dateOrDatetime.nullable(),
  completed: dateOrDatetime.nullable(),
  recurrence: recurrenceRule.nullable(),
  previous_id: rowId.nullable(),
  reminders: z.array(isoDatetime),
  list_id: rowId.nullable(),
  sort_order: z.number().int().nullable(),
  alert_weight: z.enum(alertWeights).nullable(),
  status: z.enum(deedStatuses).nullable(),
  series_id: rowId.nullable(),
  /** The kind a series spawns. Only a series has one. */
  makes: z.enum(["tasks", "quests"]).nullable(),
  blocked_by_ids: z.array(rowId),
  after_ids: z.array(rowId),
  body: z.string(),
  extra: extraColumn,
  deleted: z.boolean(),
} as const;

/** Every column of a list row except its id, per column. */
export const listColumns = {
  name: z.string().min(1),
  created: isoDate,
  body: z.string(),
  extra: extraColumn,
  deleted: z.boolean(),
} as const;

export type TaskColumn = keyof typeof taskColumns;
export type ListColumn = keyof typeof listColumns;

export const taskColumnNames = Object.keys(taskColumns) as TaskColumn[];
export const listColumnNames = Object.keys(listColumns) as ListColumn[];

/**
 * One task row. A deed, a quest and a series are task rows too, per ADRs
 * 20261124 and 20261215. The union makes a status on a task, a quest
 * with no date, and a series with no `makes`, illegal.
 */
export const taskRow = z.discriminatedUnion("kind", [
  z.strictObject({
    id: rowId,
    ...taskColumns,
    kind: z.literal("tasks"),
    status: z.null(),
    makes: z.null(),
  }),
  z.strictObject({
    id: rowId,
    ...taskColumns,
    kind: z.literal("deeds"),
    status: z.enum(deedStatuses),
    makes: z.null(),
  }),
  z.strictObject({
    id: rowId,
    ...taskColumns,
    kind: z.literal("quests"),
    due: dateOrDatetime,
    status: z.null(),
    makes: z.null(),
  }),
  z.strictObject({
    id: rowId,
    ...taskColumns,
    kind: z.literal("series"),
    due: z.null(),
    status: z.null(),
    makes: z.enum(["tasks", "quests"]),
  }),
]);
export type TaskRow = z.infer<typeof taskRow>;

/** One list row. */
export const listRow = z.strictObject({ id: rowId, ...listColumns });
export type ListRow = z.infer<typeof listRow>;

export const changeTables = ["tasks", "lists"] as const;
export type ChangeTable = (typeof changeTables)[number];

const columnsOf: Record<ChangeTable, Record<string, z.ZodType>> = {
  tasks: taskColumns,
  lists: listColumns,
};

/**
 * One change: `node` set `column` of `row` in `table` to `value` at
 * `stamp`. The value takes the column's form, so `null` clears a
 * nullable column. A deleted row stays as a row with `deleted` true.
 * A change is named by its stamp, table, row and column, so applying
 * one twice changes nothing.
 */
export const change = z
  .strictObject({
    stamp,
    table: z.enum(changeTables),
    row: rowId,
    column: z.string(),
    value: z.json(),
    node: nodeId,
  })
  .superRefine((record, ctx) => {
    const columns = columnsOf[record.table];
    const column = Object.hasOwn(columns, record.column)
      ? columns[record.column]
      : undefined;
    if (column === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["column"],
        message: `${record.table} has no column ${record.column}`,
      });
    } else {
      const value = column.safeParse(record.value);
      if (!value.success) {
        for (const issue of value.error.issues) {
          ctx.addIssue({
            code: "custom",
            path: ["value", ...issue.path],
            message: issue.message,
          });
        }
      }
    }
    if (record.stamp.slice(19) !== record.node) {
      ctx.addIssue({
        code: "custom",
        path: ["node"],
        message: "node must be the node id inside the stamp",
      });
    }
  });
export type Change = z.infer<typeof change>;
