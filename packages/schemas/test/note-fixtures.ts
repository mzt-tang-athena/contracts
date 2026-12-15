import type { NoteValues } from "../src/index.js";

export const bare = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/^\[\[|\]\]$/g, "") : "";
const link = (value: string) => (/^\[\[.*\]\]$/.test(value) ? value : `[[${value}]]`);
const linkValue = (value: string | string[] | null) =>
  value == null ? [] : (Array.isArray(value) ? value : [value]).map(link);

const emptied = (value: unknown) => value == null || (Array.isArray(value) && value.length === 0);

/** What a note's values read as once the documented normalizations apply. */
export function expectedValues(raw: NoteValues): NoteValues {
  const out: NoteValues = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "lists") continue;
    if (key === "kind") out.kind = link(bare(value));
    else if (key === "status") {
      if (!emptied(value)) out.status = link(bare(value));
    } else if (["list", "recurrence previous", "series"].includes(key)) {
      if (!emptied(value)) out[key] = link(String(value));
    } else if (["blocked by", "after"].includes(key)) {
      if (!emptied(value)) out[key] = linkValue(value);
    } else if (key === "reminders") {
      if (!emptied(value)) out[key] = Array.isArray(value) ? value : [String(value)];
    } else if (key === "alert weight") {
      if (!emptied(value)) out[key] = value === "harsh" ? "harsh" : "quiet";
    } else if (["created", "title", "due", "completed", "recurrence", "order"].includes(key)) {
      if (!emptied(value)) out[key] = value;
    } else out[key] = value;
  }
  const legacy = raw.lists;
  if (out.list === undefined && !emptied(legacy)) {
    out.list = link(String(Array.isArray(legacy) ? legacy[0] : legacy));
  }
  return out;
}

export function expectedListValues(raw: NoteValues): NoteValues {
  return { ...raw, kind: "[[lists]]" };
}

export function same(a: NoteValues, b: NoteValues): boolean {
  const norm = (values: NoteValues) =>
    JSON.stringify(Object.entries(values).sort(([x], [y]) => (x < y ? -1 : 1)));
  return norm(a) === norm(b);
}

