import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export function liveVaultPath(): string {
  return process.env.LIVE_VAULT ?? join(process.env.HOME ?? "", "vault", "main");
}

export function missingLiveVault(vault: string): string | null {
  if (existsSync(vault) && statSync(vault).isDirectory()) return null;
  return `test:live needs the live vault, and ${vault} is not a folder. Set LIVE_VAULT to the vault root, or put the vault at $HOME/vault/main.`;
}
