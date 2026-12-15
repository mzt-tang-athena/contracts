import { sha1Hex } from "./hash.js";
import { parseFrontmatter } from "./frontmatter.js";
import type { ParsedNote } from "./frontmatter.js";

/**
 * Note text from values and a body, the inverse of `parseFrontmatter`,
 * and the marker that makes a note a read only copy. Nothing here
 * touches a file, so it runs in the app as well as on athena.
 */

/** The property that marks a generated copy. See `VOCABULARY.md`. */
export const generatedProperty = "generated";

/** The words every marker starts with. */
export const generatedLead = "read only copy of the tasks database";

const reserved = new Set(["y", "n", "yes", "no", "true", "false", "on", "off", "null"]);

/** Letters and digits first, then only characters a plain scalar keeps. */
const plain = /^[\p{L}\p{N}][\p{L}\p{N} _./:+()',&=;?!%@-]*$/u;

function scalarText(value: string): string {
  const bare =
    plain.test(value) &&
    !value.endsWith(" ") &&
    !value.includes(": ") &&
    !value.endsWith(":") &&
    !reserved.has(value.toLowerCase());
  return bare ? value : JSON.stringify(value);
}

/**
 * A note's text: a frontmatter block, then the body as given. A value
 * the parser reads back unchanged is bare, and any other is quoted.
 * `null` and an empty list write the key with no value.
 */
export function renderNote(values: ParsedNote["values"], body: string): string {
  const lines: string[] = ["---"];
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value) && value.length > 0) {
      lines.push(`${key}:`);
      for (const item of value) lines.push(`  - ${scalarText(item)}`);
    } else if (typeof value === "string") {
      lines.push(`${key}: ${scalarText(value)}`);
    } else {
      lines.push(`${key}:`);
    }
  }
  lines.push("---");
  return `${lines.join("\n")}\n${body}`;
}

/** The first 12 hex digits of SHA-1 over the note text with no marker. */
function contentHash(text: string): string {
  return sha1Hex(text).slice(0, 12);
}

/**
 * Add the marker as the second property, after `kind`. It carries a
 * hash of the rest, so a later reader can tell a hand edit from a copy
 * that nobody touched.
 */
export function markGenerated(values: ParsedNote["values"], body: string): string {
  const marker = `${generatedLead}, ${contentHash(renderNote(values, body))}`;
  const entries = Object.entries(values);
  return renderNote(
    Object.fromEntries([
      ...entries.slice(0, 1),
      [generatedProperty, marker],
      ...entries.slice(1),
    ]),
    body,
  );
}

export type CopyState = "intact" | "edited" | "none";

/**
 * Whether `text` is a generated copy. `none` has no marker. `edited`
 * has one whose hash no longer matches the rest of the note.
 */
export function copyState(text: string): CopyState {
  const marker = parseFrontmatter("copy.md", text).values[generatedProperty];
  if (typeof marker !== "string" || !marker.startsWith(generatedLead)) {
    return "none";
  }
  const rest = text.replace(/^generated:.*\r?\n/m, "");
  return marker === `${generatedLead}, ${contentHash(rest)}` ? "intact" : "edited";
}
