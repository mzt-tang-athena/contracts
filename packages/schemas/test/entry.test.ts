import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist");

function modulesBehind(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const text = readFileSync(file, "utf8");
    const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    seen.set(file, specifiers);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) queue.push(join(dirname(file), specifier));
    }
  }
  return seen;
}

describe("the main entry", () => {
  it("pulls in no Node module, so the app can use it", () => {
    const graph = modulesBehind(join(dist, "index.js"));
    const node = [...graph].flatMap(([file, specifiers]) =>
      specifiers.filter((s) => s.startsWith("node:")).map((s) => `${file}: ${s}`),
    );
    expect(node).toEqual([]);
    expect([...graph.keys()].some((file) => file.endsWith("import.js"))).toBe(true);
    expect([...graph.keys()].some((file) => file.endsWith("export.js"))).toBe(true);
  });

  it("keeps file system code behind the vault subpath", () => {
    const graph = modulesBehind(join(dist, "vault.js"));
    const specifiers = [...graph.values()].flat();
    expect(specifiers).toContain("node:fs");
  });
});
