import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const skipCall = /\b(?:skipIf|runIf|skip|todo|xit|xdescribe|xtest)\s*\(|\.only\b|\.skip\b|\bctx\.skip\b|\bcontext\.skip\b/;
const allowed = ["process.getuid?.() === 0"];

it("no test skips on a vault path or the host", () => {
  const found: string[] = [];
  for (const entry of readdirSync(here, { recursive: true, encoding: "utf8" })) {
    if (!/\.(test|bench)?\.?ts$/.test(entry) || entry === "no-silent-skips.test.ts") continue;
    const lines = readFileSync(join(here, entry), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (skipCall.test(line) && !allowed.some((text) => line.includes(text))) {
        found.push(`${relative(here, join(here, entry))}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  expect(found).toEqual([]);
});
