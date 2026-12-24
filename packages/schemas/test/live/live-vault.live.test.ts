import { liveVaultPath } from "../live-vault.js";
import { roundTripSuite } from "../suites/round-trip.js";
import { rowMappingSuite } from "../suites/row-mapping.js";
import { vaultCheckSuite } from "../suites/vault-check.js";
import { vaultSweepSuite } from "../suites/vault-sweep.js";

const vault = liveVaultPath();

roundTripSuite("the live vault round trips with no loss", vault);
rowMappingSuite("the live vault maps to rows with no loss", vault);
vaultSweepSuite("live vault sweep", vault);
vaultCheckSuite("live vault check", vault);
