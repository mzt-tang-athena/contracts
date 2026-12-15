import { describe, expect, it } from "vitest";
import { copyState, generatedLead, markGenerated, parseFrontmatter, renderNote } from "../src/index.js";

const nasty = [
  "plain words",
  "2026-12-14T10:00",
  "10:30",
  "12",
  "true",
  "No",
  "null",
  "~",
  "[[Link]]",
  "- dash first",
  "# hash first",
  "has: colon",
  "ends with colon:",
  "trailing space ",
  " leading space",
  "tab\there",
  'he said "hi"',
  "it's fine",
  "back\\slash",
  "line\nbreak",
  "crlf\r\nbreak",
  "unicode café 日本語 🙂",
  "a, b & c",
  "100%",
  "@mention",
  "FREQ=WEEKLY;INTERVAL=2",
  "'single'",
  '"double"',
  "!tag",
  "key: value # note",
  "x".repeat(300),
];

describe("renderNote", () => {
  it.each(nasty)("reads back %j as written", (value) => {
    const text = renderNote({ kind: "[[tasks]]", title: value, tags: [value, "plain"] }, "body\n");
    const read = parseFrontmatter("x.md", text);
    expect(read.values.title).toBe(value);
    expect(read.values.tags).toEqual([value, "plain"]);
    expect(read.body).toBe("body\n");
  });

  it("writes the plain form for words, dates and numbers", () => {
    const text = renderNote(
      { kind: "[[tasks]]", created: "2026-12-14", order: "3", title: "Water plants" },
      "",
    );
    expect(text).toBe(
      '---\nkind: "[[tasks]]"\ncreated: 2026-12-14\norder: 3\ntitle: Water plants\n---\n',
    );
  });

  it("writes a null and an empty list as a key with no value", () => {
    const text = renderNote({ note: null, tags: [] }, "");
    expect(text).toBe("---\nnote:\ntags:\n---\n");
    expect(parseFrontmatter("x.md", text).values).toEqual({ note: null, tags: null });
  });

  it("keeps a body that looks like frontmatter", () => {
    const body = "---\nnot: frontmatter\n---\ntext";
    expect(parseFrontmatter("x.md", renderNote({ a: "b" }, body)).body).toBe(body);
  });
});

describe("the generated marker", () => {
  const values = { kind: '[[tasks]]', created: "2026-12-14", title: "Buy milk" };

  it("sits second, says read only, and leaves the rest as it was", () => {
    const text = markGenerated(values, "body\n");
    const read = parseFrontmatter("x.md", text);
    expect(Object.keys(read.values).slice(0, 2)).toEqual(["kind", "generated"]);
    expect(read.values.generated).toMatch(new RegExp(`^${generatedLead}, [0-9a-f]{12}$`));
    expect(generatedLead.startsWith("read only")).toBe(true);
    expect(read.body).toBe("body\n");
  });

  it("is the same text each time", () => {
    expect(markGenerated(values, "b\n")).toBe(markGenerated(values, "b\n"));
  });

  it("knows an untouched copy, an edited copy and a note with no marker", () => {
    const text = markGenerated(values, "body\n");
    expect(copyState(text)).toBe("intact");
    expect(copyState(text.replace("Buy milk", "Buy beer"))).toBe("edited");
    expect(copyState(text.replace("body", "body, edited"))).toBe("edited");
    expect(copyState(renderNote(values, "body\n"))).toBe("none");
    expect(copyState("no frontmatter")).toBe("none");
    expect(copyState(renderNote({ ...values, generated: "mine" }, ""))).toBe("none");
  });

  it("ignores a generated line in the body", () => {
    const text = markGenerated(values, "generated: not a marker\n");
    expect(copyState(text)).toBe("intact");
  });
});
