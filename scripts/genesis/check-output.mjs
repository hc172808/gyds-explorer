#!/usr/bin/env node
// Checks the generator output against the validated plan and records the
// execution genesis block hash. Usage: node scripts/genesis/check-output.mjs <workDir>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkOutput, parseSimpleYaml } from "./lib.mjs";

const workDir = process.argv[2];
if (!workDir) {
  console.error("Usage: check-output.mjs <workDir>");
  process.exit(64);
}

const meta = join(workDir, "output", "metadata");
const plan = JSON.parse(readFileSync(join(workDir, "plan.json"), "utf8"));
const state = JSON.parse(readFileSync(join(workDir, "output", "parsed", "parsedConsensusGenesis.json"), "utf8"));
const errors = checkOutput(plan, {
  genesis: JSON.parse(readFileSync(join(meta, "genesis.json"), "utf8")),
  config: parseSimpleYaml(readFileSync(join(meta, "config.yaml"), "utf8")),
  state,
});

if (errors.length > 0) {
  console.error(`Generated genesis does not match the ceremony plan:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}

const blockHash = state.latest_execution_payload_header.block_hash.toLowerCase();
writeFileSync(join(meta, "genesis_block_hash.txt"), blockHash);
console.log(`Genesis checks passed. Execution genesis block hash: ${blockHash}`);
