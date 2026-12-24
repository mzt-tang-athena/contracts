import { describe, expect, it } from "vitest";
import { runCli } from "../../src/vault-check-cli.js";

export function vaultCheckSuite(title: string, vault: string): void {
  describe(title, () => {
    it("accepts one proposed agent note, vault walk included", () => {
      const proposed = `---\nkind: "[[agents]]"\ncreated: 2026-11-26\ncategories: "[[work]]"\ntypes: "[[mstack]]"\n---\n`;
      const result = runCli(
        ["--stdin", "--path", "Agents/proposed.md", "--vault", vault],
        proposed,
      );
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("");
    });

    it("sweeps the vault root", () => {
      const result = runCli([vault, "--warn"], "");
      expect(result.code).toBe(0);
      for (const line of result.stdout.trim().split("\n")) {
        if (line === "") continue;
        expect(line).toMatch(/^[^:]+: [^:]+: /);
      }
    });

    it("finds no malformed operator note, agent mode included", () => {
      const result = runCli([vault, "--agent", "--block"], "");
      expect(result.code).toBe(0);
    });
  });
}
