#!/usr/bin/env node
// Validates the ceremony inputs for one network and writes the generator inputs.
// Usage: node scripts/genesis/build-values.mjs <testnet|mainnet> <workDir>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GenesisInputError, renderValidatorsTxt, renderValuesEnv, validateInputs } from "./lib.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new GenesisInputError(`Cannot read ${path}: ${error.message}`);
  }
}

function main([net, workDir]) {
  if (!["testnet", "mainnet"].includes(net) || !workDir) {
    console.error("Usage: build-values.mjs <testnet|mainnet> <workDir>");
    process.exit(64);
  }
  const dir = join(REPO_ROOT, "networks", net);
  const plan = validateInputs(
    readJson(join(dir, "network.json")),
    readJson(join(dir, "ceremony-inputs.json")),
    readJson(join(dir, "validators.json")),
    { now: Math.floor(Date.now() / 1000) },
  );
  writeFileSync(join(workDir, "values.env"), renderValuesEnv(plan));
  writeFileSync(join(workDir, "validators.txt"), renderValidatorsTxt(plan));
  writeFileSync(join(workDir, "plan.json"), JSON.stringify(plan, null, 2));
  for (const warning of plan.warnings) console.warn(`WARNING: ${warning}`);
  console.log(`${plan.network.name}: ${plan.validators.length} validators, ${plan.allocations.length} allocations, genesis at ${new Date(plan.genesisTime * 1000).toISOString()}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof GenesisInputError) {
    console.error(`Ceremony inputs rejected:\n${error.message}`);
    process.exit(65);
  }
  throw error;
}
