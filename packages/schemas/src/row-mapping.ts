import { parseFrontmatter } from "./frontmatter.js";
import type { ParsedNote } from "./frontmatter.js";
import { validateNote } from "./note.js";
import { generatedProperty } from "./note-text.js";
import { listFrontmatter, wikilinkTarget, workFrontmatter } from "./vocabulary.js";
import type { Wikilink } from "./vocabulary.js";
import { listRow, rowKinds, taskRow } from "./rows.js";
import type { Extra, ListRow, RowId, TaskRow } from "./rows.js";

/**
 * The note to row mapping, per ADR 20261214-task-row-shape, and its
 * inverse. The caller assigns ids and answers link lookups, so these
 * stay pure. `VOCABULARY.md` lists each column's property.
 */

/** Row ids by note name. A link whose name has no id stays a name. */
export type NoteIds = {
  task(name: string): RowId | undefined;
  list(name: string): RowId | undefined;
};

/** Note names by row id. A tombstoned row still has a name. */
export type NoteNames = {
  task(id: RowId): string | undefined;
  list(id: RowId): string | undefined;
};

export type NoteValues = ParsedNote["values"];

export type RowFromNote<Row> =
  | { ok: true; row: Row }
  | { ok: false; errors: string[] };

/** The prefix of an `extra` key that holds a link with no row. */
export const unresolvedPrefix = "_unresolved ";

type Nullish<T> = T | null | undefined;

/** The fields of a parsed task or deed note that the row reads. */
type WorkFields = {
  kind: string;
  title: Nullish<string>;
  created: string;
  due: Nullish<string>;
  completed: Nullish<string>;
  recurrence: Nullish<string>;
  "recurrence previous": Nullish<string>;
  reminders: Nullish<string[]>;
  list: Nullish<string>;
  order: Nullish<number>;
  "alert weight": "harsh" | "quiet";
  status: Nullish<string>;
  series: Nullish<string>;
  "blocked by": Nullish<string[]>;
  after: Nullish<string[]>;
};

/**
 * A series note holds a title, a rule, what it makes and, once the
 * operator ticks it, `completed`. The rest is extra.
 */
const carriedBySeries = new Set([
  generatedProperty,
  "kind",
  "created",
  "title",
  "recurrence",
  "makes",
  "completed",
]);

const carriedByColumns = new Set([
  generatedProperty,
  "kind",
  "created",
  "title",
  "due",
  "completed",
  "recurrence",
  "recurrence previous",
  "reminders",
  "list",
  "lists",
  "order",
  "alert weight",
  "status",
  "series",
  "blocked by",
  "after",
]);

function issueLines(
  issues: { path: PropertyKey[]; message: string }[],
): string[] {
  return issues.map(
    (issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`,
  );
}

function bareName(value: string | string[] | null | undefined): string {
  return typeof value === "string" ? value.trim().replace(/^\[\[|\]\]$/g, "") : "";
}

/** The bare kind of a note's values: `tasks`, `deeds`, `lists` and so on. */
export function noteKind(values: NoteValues): string {
  return bareName(values.kind);
}

function unknownKeys(values: NoteValues, carried: Set<string>): Extra {
  const extra: Extra = {};
  for (const [key, value] of Object.entries(values)) {
    if (!carried.has(key)) extra[key] = value;
  }
  return extra;
}

function oneLink(
  property: string,
  link: string | null | undefined,
  find: (name: string) => RowId | undefined,
  extra: Extra,
): RowId | null {
  if (link == null) return null;
  const name = wikilinkTarget(link as Wikilink);
  const id = find(name);
  if (id !== undefined) return id;
  extra[unresolvedPrefix + property] = name;
  return null;
}

function manyLinks(
  property: string,
  links: string[] | null | undefined,
  find: (name: string) => RowId | undefined,
  extra: Extra,
): RowId[] {
  const found: RowId[] = [];
  const missing: string[] = [];
  for (const link of links ?? []) {
    const name = wikilinkTarget(link as Wikilink);
    const id = find(name);
    if (id === undefined) missing.push(name);
    else found.push(id);
  }
  if (missing.length > 0) extra[unresolvedPrefix + property] = missing;
  return found;
}

/** The fields of a parsed series note that the row reads. */
type SeriesFields = {
  title: Nullish<string>;
  created: string;
  recurrence: Nullish<string>;
  makes: string;
};

function checkedRow(row: unknown): RowFromNote<TaskRow> {
  const parsed = taskRow.safeParse(row);
  return parsed.success
    ? { ok: true, row: parsed.data }
    : { ok: false, errors: issueLines(parsed.error.issues) };
}

/**
 * Map one task, deed, quest or series note to its row. A series keeps
 * only its title, rule and `makes` in columns. Its other properties stay
 * in `extra`, so a note that holds more still comes back whole.
 */
export function taskRowFromNote(
  fileName: string,
  text: string,
  id: RowId,
  ids: NoteIds,
): RowFromNote<TaskRow> {
  const result = validateNote(fileName, text, workFrontmatter);
  if (result.data == null || result.errors != null) {
    return { ok: false, errors: issueLines(result.errors?.issues ?? []) };
  }
  const kind = bareName((result.data as { kind: string }).kind);
  if (!(rowKinds as readonly string[]).includes(kind)) {
    return { ok: false, errors: [`kind: ${kind} has no row`] };
  }
  const raw = result.note.values;
  if (kind === "series") {
    const series = result.data as unknown as SeriesFields;
    return checkedRow({
      id,
      kind,
      name: result.note.title,
      title: series.title ?? null,
      created: series.created,
      due: null,
      completed: raw.completed ?? null,
      recurrence: series.recurrence ?? null,
      previous_id: null,
      reminders: [],
      list_id: null,
      sort_order: null,
      alert_weight: null,
      status: null,
      series_id: null,
      makes: bareName(series.makes),
      blocked_by_ids: [],
      after_ids: [],
      body: result.note.body,
      extra: unknownKeys(raw, carriedBySeries),
      deleted: false,
    });
  }
  const data = result.data as unknown as WorkFields;
  const extra = unknownKeys(raw, carriedByColumns);
  return checkedRow({
    id,
    kind,
    name: result.note.title,
    title: data.title ?? null,
    created: data.created,
    due: data.due ?? null,
    completed: data.completed ?? null,
    recurrence: data.recurrence ?? null,
    previous_id: oneLink(
      "recurrence previous",
      data["recurrence previous"],
      ids.task,
      extra,
    ),
    reminders: data.reminders ?? [],
    list_id: oneLink("list", data.list, ids.list, extra),
    sort_order: data.order ?? null,
    alert_weight: raw["alert weight"] == null ? null : data["alert weight"],
    status: kind === "deeds" ? bareName(data.status) : null,
    series_id: oneLink("series", data.series, ids.task, extra),
    makes: null,
    blocked_by_ids: manyLinks("blocked by", data["blocked by"], ids.task, extra),
    after_ids: manyLinks("after", data.after, ids.task, extra),
    body: result.note.body,
    extra,
    deleted: false,
  });
}

/** Map one list note to its row. */
export function listRowFromNote(
  fileName: string,
  text: string,
  id: RowId,
): RowFromNote<ListRow> {
  const note = parseFrontmatter(fileName, text);
  const checked = listFrontmatter.safeParse(note.values);
  if (!checked.success) {
    return { ok: false, errors: issueLines(checked.error.issues) };
  }
  const row = listRow.safeParse({
    id,
    name: note.title,
    created: checked.data.created,
    body: note.body,
    extra: unknownKeys(note.values, new Set([generatedProperty, "kind", "created"])),
    deleted: false,
  });
  return row.success
    ? { ok: true, row: row.data }
    : { ok: false, errors: issueLines(row.error.issues) };
}

type Rebuilt = { values: NoteValues; body: string };

function linkOut(name: string): string {
  return `[[${name}]]`;
}

function oneLinkOut(
  property: string,
  id: RowId | null,
  nameOf: (id: RowId) => string | undefined,
  extra: Extra,
): string | undefined {
  const resolved = id == null ? undefined : nameOf(id);
  if (resolved !== undefined) return linkOut(resolved);
  const kept = extra[unresolvedPrefix + property];
  return typeof kept === "string" ? linkOut(kept) : undefined;
}

function manyLinksOut(
  property: string,
  idList: RowId[],
  nameOf: (id: RowId) => string | undefined,
  extra: Extra,
): string[] {
  const names: string[] = [];
  for (const id of idList) {
    const name = nameOf(id);
    if (name !== undefined) names.push(name);
  }
  const kept = extra[unresolvedPrefix + property];
  if (Array.isArray(kept)) names.push(...kept);
  return names.map(linkOut);
}

/** The extra properties to write. A column the kind owns never takes one. */
function extraOut(extra: Extra, owned: ReadonlySet<string> = new Set()): NoteValues {
  return Object.fromEntries(
    Object.entries(extra).filter(
      ([key]) => !key.startsWith(unresolvedPrefix) && !owned.has(key),
    ),
  );
}

/**
 * The frontmatter values and body of a task row, in the vault's
 * canonical form: links quoted, `kind` and `status` as links, and an
 * empty property left out. The markdown copy renders these.
 */
export function taskNoteValues(row: TaskRow, names: NoteNames): Rebuilt {
  const values: NoteValues = { kind: `[[${row.kind}]]`, created: row.created };
  const put = (key: string, value: string | string[] | null | undefined) => {
    if (value == null) return;
    if (Array.isArray(value) && value.length === 0) return;
    values[key] = value;
  };
  put("title", row.title);
  put("due", row.due);
  put("status", row.status == null ? null : `[[${row.status}]]`);
  put("recurrence", row.recurrence);
  put("completed", row.completed);
  put("reminders", row.reminders);
  put(
    "recurrence previous",
    oneLinkOut("recurrence previous", row.previous_id, names.task, row.extra),
  );
  put("series", oneLinkOut("series", row.series_id, names.task, row.extra));
  put("makes", row.makes == null ? null : `[[${row.makes}]]`);
  put("list", oneLinkOut("list", row.list_id, names.list, row.extra));
  put("order", row.sort_order == null ? null : String(row.sort_order));
  put("alert weight", row.alert_weight);
  put("blocked by", manyLinksOut("blocked by", row.blocked_by_ids, names.task, row.extra));
  put("after", manyLinksOut("after", row.after_ids, names.task, row.extra));
  Object.assign(
    values,
    extraOut(row.extra, row.kind === "series" ? carriedBySeries : carriedByColumns),
  );
  return { values, body: row.body };
}

/** The frontmatter values and body of a list row. */
export function listNoteValues(row: ListRow): Rebuilt {
  return {
    values: { kind: "[[lists]]", created: row.created, ...extraOut(row.extra) },
    body: row.body,
  };
}
