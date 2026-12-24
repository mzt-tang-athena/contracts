import { rmSync } from "node:fs";
import { afterAll, bench, describe } from "vitest";
import { runCli } from "../src/vault-check-cli.js";
import { makeBigVault } from "./fixture-vault.js";

const vault = makeBigVault(2000);
afterAll(() => rmSync(vault, { recursive: true, force: true }));

const proposed = `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\ntypes: "[[mstack]]"\n---\n`;

describe("vault-check on a 2000-note vault", () => {
  bench("checks one agent note, vault walk included", () => {
    runCli(["--stdin", "--path", "Agents/proposed.md", "--vault", vault], proposed);
  });

  bench("sweeps the vault root", () => {
    runCli([vault, "--warn"], "");
  });
});
