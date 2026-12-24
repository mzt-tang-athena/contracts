import { liveVaultPath, missingLiveVault } from "../live-vault.js";

export default function setup(): void {
  const problem = missingLiveVault(liveVaultPath());
  if (problem !== null) throw new Error(problem);
}
