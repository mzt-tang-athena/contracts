import { rmSync } from "node:fs";
import { afterAll } from "vitest";
import { makeFixtureVault } from "./fixture-vault.js";
import { roundTripSuite } from "./suites/round-trip.js";
import { rowMappingSuite } from "./suites/row-mapping.js";
import { vaultCheckSuite } from "./suites/vault-check.js";
import { vaultSweepSuite } from "./suites/vault-sweep.js";

const vault = makeFixtureVault();
afterAll(() => rmSync(vault, { recursive: true, force: true }));

roundTripSuite("the fixture vault round trips with no loss", vault);
rowMappingSuite("the fixture vault maps to rows with no loss", vault);
vaultSweepSuite("fixture vault sweep", vault);
vaultCheckSuite("fixture vault check", vault);
