import { z } from "zod";

/**
 * The vault vocabulary, as frontmatter values.
 *
 * Notes store wikilink-valued properties in their quoted form, for
 * example `status: "[[active]]"`. Dates are `YYYY-MM-DD`; datetimes are
 * `YYYY-MM-DDTHH:MM`, seconds optional. A `kind` reads as a bare value
 * or as its link form, and parses to a link. Work notes name their
 * role in `kind`: tasks, deeds, quests and series each have a schema,
 * and `workFrontmatter` picks one by `kind`. Everything unknown is
 * preserved, never rejected, so notes keep whatever frontmatter
 * Obsidian plugins add.
 */

function toWikilink(raw: unknown): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  const value = raw.trim();
  return /^\[\[[^\]]+\]\]$/.test(value) ? value : `[[${value}]]`;
}

/** A wikilink-valued frontmatter value, for example "[[digital]]". */
export const wikilink = z.preprocess(
  toWikilink,
  z.string().regex(/^\[\[[^\]]+\]\]$/, "expected a wikilink like \"[[name]]\""),
);
export type Wikilink = z.infer<typeof wikilink>;

/** The target inside a wikilink: "[[digital]]" -> "digital". */
export function wikilinkTarget(link: Wikilink): string {
  return link.slice(2, -2);
}

function isCalendarDay(value: string): boolean {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return Number.isInteger(year) && Number.isInteger(day) && day >= 1 && day <= monthDays[month - 1];
}

function calendarDate(pattern: RegExp, message: string, missing?: string) {
  return z
    .string({ error: missing })
    .regex(pattern, { error: message, abort: true })
    .refine(isCalendarDay, message);
}

/** Date only: YYYY-MM-DD. */
export const isoDate = calendarDate(/^\d{4}-\d{2}-\d{2}$/, "expected a date like 2026-10-21");
export type IsoDate = z.infer<typeof isoDate>;

/** Date or datetime: YYYY-MM-DD or YYYY-MM-DDTHH:MM(:SS). */
const datePattern = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const dateMessage =
  "expected a date like 2026-10-21 or a datetime like 2026-10-21T15:00";
export const dateOrDatetime = calendarDate(datePattern, dateMessage);
export type DateOrDatetime = z.infer<typeof dateOrDatetime>;

/** Datetime: YYYY-MM-DDTHH:MM(:SS). */
export const isoDatetime = calendarDate(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/,
  "expected a datetime like 2026-10-21T15:00",
);
export type IsoDatetime = z.infer<typeof isoDatetime>;

/**
 * An iCalendar recurrence rule (RFC 5545 RRULE), for example
 * "FREQ=MONTHLY". Stored as one string; parsed with rrule.js by
 * clients, never here.
 */
export const recurrenceRule = z
  .string()
  .min(1)
  .regex(/^[A-Z]+=/, "expected an RRULE like FREQ=MONTHLY");
export type RecurrenceRule = z.infer<typeof recurrenceRule>;

/**
 * How a task's alerts ring. `quiet` is a normal reminder: one ordinary
 * notification that follows Do Not Disturb. `harsh` opts the task in to
 * an alarm that sounds on the alarm stream and breaks Do Not Disturb.
 */
export const alertWeights = ["harsh", "quiet"] as const;
export type AlertWeight = (typeof alertWeights)[number];

/**
 * Status of a deed. A deed is the one work kind with a status.
 * Canonical storage is the quoted wikilink form. Bare values
 * ("backlog") exist in older notes and are wrapped; the app's write
 * path canonicalizes them.
 */
export const deedStatuses = ["backlog", "active", "done", "dropped", "someday"] as const;

function wrapStatus(raw: unknown): unknown {
  return typeof raw === "string" && (deedStatuses as readonly string[]).includes(raw)
    ? `[[${raw}]]`
    : raw;
}

const statusLinks = [
  "[[backlog]]",
  "[[active]]",
  "[[done]]",
  "[[dropped]]",
  "[[someday]]",
] as const;

const statusLink = z.enum(statusLinks, {
  error: (issue) =>
    issue.input == null ? "a deed needs a status" : undefined,
});

export const taskStatus = z.preprocess(wrapStatus, statusLink.nullish());
export type TaskStatus = NonNullable<z.infer<typeof taskStatus>>;

const deedStatus = z.preprocess(wrapStatus, statusLink);

const optionalList = <T extends z.ZodTypeAny>(value: T) =>
  // Single values exist in the vault; normalize them into one-item lists.
  z.preprocess(
    (raw) => (raw == null || Array.isArray(raw) ? raw : [raw]),
    z.array(value).nullish(),
  ); // empty properties arrive as null

/**
 * The work kinds, per ADR 20261130-work-notes-name-their-kind. A work
 * note names its role in `kind`, and its schema follows.
 */
export const workKinds = ["tasks", "deeds", "quests", "series"] as const;
export type WorkKind = (typeof workKinds)[number];

const requiredDate = (missing: string) =>
  calendarDate(datePattern, dateMessage, missing);

/**
 * The fields tasks, deeds and quests share. `parent deed`, `categories`
 * and `types` are not work fields, so the loose objects keep them
 * untouched. `after` is validated, kept in the output, and never read as
 * `blocked by`, because most of its links mean order.
 */
const datedFields = {
  /** Marks a read only copy that athena writes from the database. */
  generated: z.string().nullish(),
  title: z.string().min(1).nullish(),
  /** Manual position inside its tab; missing sorts after ordered. */
  order: z.coerce.number().int().nullish(),
  /** New notes carry the minute; older ones hold the date alone. */
  completed: dateOrDatetime.nullish(),
  reminders: optionalList(isoDatetime),
  recurrence: recurrenceRule.nullish(),
  "recurrence previous": wikilink.nullish(),
  /**
   * How this note's alerts ring. An absent or empty value reads
   * `quiet`, a normal reminder, with no warning. An unreadable value
   * also reads `quiet`, and `taskWarnings` names it. A typo never
   * silences an alert, because a normal reminder still rings once.
   */
  "alert weight": z.enum(alertWeights).default("quiet").catch("quiet"),
  /** The one list this note belongs to; absent means Main. */
  list: wikilink.nullish(),
  /** Legacy. Validated so broken notes still fail, then dropped. */
  lists: optionalList(wikilink),
  /** Each linked note must finish before this one can start. */
  "blocked by": optionalList(wikilink),
  /** Legacy order links, read as a list and kept in the output. */
  after: optionalList(wikilink),
};

/** Only a deed has a status, so another kind reads it as an error. */
const noStatus = z.null({ error: "only a deed has a status" }).nullish();

/** A dated task or quest may link to the series that made it. */
const seriesLink = wikilink.nullish();

/**
 * Read an old `lists` as `list` on the note that has none, and drop it.
 * The cast is the loose object's: its index signature types every key
 * `unknown`, which hides the two keys this reads.
 */
function foldLegacyList<T extends object>(values: T): T {
  const { lists, ...rest } = values as T & { lists?: string[] | null };
  const inherited = lists?.[0];
  const kept = rest as T & { list?: string | null };
  return (kept.list === undefined && inherited !== undefined
    ? { ...kept, list: inherited }
    : kept) as T;
}

/**
 * One schema of a work kind. `strict` reads the kind as the link form
 * only, which `workFrontmatter` needs to pick a schema by it. `note`
 * also reads the bare form.
 */
function workKindSchemas<K extends WorkKind, S extends z.ZodRawShape>(
  kind: K,
  shape: S,
) {
  const link = `[[${kind}]]` as const;
  return {
    strict: z.object({ kind: z.literal(link), ...shape }).loose(),
    note: z.object({ kind: wikilink.pipe(z.literal(link)), ...shape }).loose(),
  };
}

const taskSchemas = workKindSchemas("tasks", {
  ...datedFields,
  created: requiredDate("a task note needs a created date"),
  due: dateOrDatetime.nullish(),
  status: noStatus,
  series: seriesLink,
});

const deedSchemas = workKindSchemas("deeds", {
  ...datedFields,
  created: requiredDate("a deed note needs a created date"),
  due: dateOrDatetime.nullish(),
  status: deedStatus,
});

const questSchemas = workKindSchemas("quests", {
  ...datedFields,
  created: requiredDate("a quest note needs a created date"),
  due: requiredDate("a quest needs a due date"),
  status: noStatus,
  series: seriesLink,
});

const seriesSchemas = workKindSchemas("series", {
  title: z.string().min(1).nullish(),
  created: requiredDate("a series note needs a created date"),
  /** The kind of note this series spawns. */
  makes: z.preprocess(
    toWikilink,
    z.enum(["[[tasks]]", "[[quests]]"], {
      error: (issue) =>
        issue.input == null
          ? "a series needs makes, [[tasks]] or [[quests]]"
          : "makes must be [[tasks]] or [[quests]]",
    }),
  ),
  /** The series' rule. Without one, the operator plans each dated note. */
  recurrence: recurrenceRule.nullish(),
  /** A series has no date of its own; its dated notes carry it. */
  due: z.null({ error: "a series has no due date" }).nullish(),
  status: noStatus,
});

/** Frontmatter of a task note: owed work, never a status. */
export const taskFrontmatter = taskSchemas.note.transform(foldLegacyList);
export type TaskFrontmatter = z.infer<typeof taskFrontmatter>;

/** Frontmatter of a deed note: a project, always with a status. */
export const deedFrontmatter = deedSchemas.note.transform(foldLegacyList);
export type DeedFrontmatter = z.infer<typeof deedFrontmatter>;

/** Frontmatter of a quest note: an event the operator could join. */
export const questFrontmatter = questSchemas.note.transform(foldLegacyList);
export type QuestFrontmatter = z.infer<typeof questFrontmatter>;

/** Frontmatter of a series note: what its dated notes share. */
export const seriesFrontmatter = seriesSchemas.note;
export type SeriesFrontmatter = z.infer<typeof seriesFrontmatter>;

function withBareKind(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const kind = (raw as { kind?: unknown }).kind;
  return typeof kind === "string" ? { ...raw, kind: toWikilink(kind) } : raw;
}

/**
 * Frontmatter of any work note, picked by `kind` in either shape. The
 * kind decides what the note is, never the folder.
 */
export const workFrontmatter = z.preprocess(
  withBareKind,
  z.discriminatedUnion(
    "kind",
    [
      taskSchemas.strict.transform(foldLegacyList),
      deedSchemas.strict.transform(foldLegacyList),
      questSchemas.strict.transform(foldLegacyList),
      seriesSchemas.strict,
    ],
    { error: "expected kind [[tasks]], [[deeds]], [[quests]] or [[series]]" },
  ),
);
export type WorkFrontmatter = z.output<typeof workFrontmatter>;

function rawStatus(raw: unknown): TaskStatus | null {
  const parsed = taskStatus.safeParse(raw);
  return parsed.success ? (parsed.data ?? null) : null;
}

/** One task warning, named by the property that raised it. */
export type TaskWarning = {
  field: string;
  message: string;
};

/**
 * One warning per task frontmatter value the schema reads through a
 * fallback, or that disagrees with another. A warning means the note is
 * valid and its row stays; it says which value was replaced or what
 * disagrees.
 */
export function taskWarningDetails(
  values: Record<string, unknown>,
): TaskWarning[] {
  const warnings: TaskWarning[] = [];
  const weight = values["alert weight"];
  if (weight != null && !alertWeights.some((value) => value === weight)) {
    warnings.push({
      field: "alert weight",
      message: `alert weight ${JSON.stringify(weight)} is not harsh or quiet, so it is a normal reminder`,
    });
  }
  const status = rawStatus(values.status);
  const completed = values.completed;
  if (status === "[[done]]" && completed == null) {
    warnings.push({
      field: "status",
      message: "status [[done]] has no completed date",
    });
  }
  if (status != null && status !== "[[done]]" && completed != null) {
    warnings.push({
      field: "completed",
      message: `completed date with status ${status} is not done`,
    });
  }
  return warnings;
}

/** The same warnings as plain messages, for clients that only print them. */
export function taskWarnings(values: Record<string, unknown>): string[] {
  return taskWarningDetails(values).map((warning) => warning.message);
}

/** Frontmatter of a list note, per ticket 0004. */
export const listFrontmatter = z
  .object({
    kind: wikilink.pipe(z.literal("[[lists]]")),
    created: isoDate,
    generated: z.string().nullish(),
  })
  .loose();
export type ListFrontmatter = z.infer<typeof listFrontmatter>;

/** A task is done exactly when its completed date is present. */
export function taskIsDone(task: { completed?: string | null }): boolean {
  return task.completed != null && task.completed !== "";
}

/**
 * Frontmatter of an agent note in `Agents/`, per ADR
 * 20261126-vault-writing-standards. `types` links must resolve to an
 * existing note; the vault checker enforces that, not this schema.
 */
export const agentFrontmatter = z
  .object({
    kind: wikilink.pipe(z.literal("[[agents]]")),
    created: dateOrDatetime,
    categories: z.preprocess(
      (raw) => (raw == null || Array.isArray(raw) ? raw : [raw]),
      z.array(wikilink).min(1, "an agent note needs at least one category"),
    ),
    types: optionalList(wikilink),
    tags: optionalList(z.string()),
  })
  .loose();
export type AgentFrontmatter = z.infer<typeof agentFrontmatter>;

/**
 * The fields the three kinds the operator writes share, per ADR
 * 20261126-vault-writing-standards and its 2026-11-26 amendment. Only
 * `kind` is required on those notes, so `created` is optional here.
 */
const operatorFields = {
  created: dateOrDatetime.nullish(),
  categories: optionalList(wikilink),
  types: optionalList(wikilink),
  related: optionalList(wikilink),
};

/** Frontmatter of the operator's own thinking, `kind: "[[notes]]"`. */
export const noteFrontmatter = z
  .object({
    kind: wikilink.pipe(z.literal("[[notes]]")),
    ...operatorFields,
  })
  .loose();
export type NoteFrontmatter = z.infer<typeof noteFrontmatter>;

/** Frontmatter of a reference note, `kind: "[[references]]"`. */
export const referenceFrontmatter = z
  .object({
    kind: wikilink.pipe(z.literal("[[references]]")),
    ...operatorFields,
  })
  .loose();
export type ReferenceFrontmatter = z.infer<typeof referenceFrontmatter>;

/** Frontmatter of a waypoint note, `kind: "[[waypoints]]"`. */
export const waypointFrontmatter = z
  .object({
    kind: wikilink.pipe(z.literal("[[waypoints]]")),
    ...operatorFields,
    cover: wikilink.nullish(),
  })
  .loose();
export type WaypointFrontmatter = z.infer<typeof waypointFrontmatter>;

/**
 * The file name of a daily journal note in `Journal/Daily/`: a real
 * local date, `YYYY-MM-DD.md`. The body grammar belongs to monkey-tasks
 * ADR 20261112-journal-format; no frontmatter is required.
 */
export const journalFileName = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}\.md$/, "expected a journal file name like 2026-11-26.md")
  .refine(isCalendarDay, "expected a real calendar date");
