// Run with: node --test scripts/genesis/test/*.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEPOSIT_CONTRACT_ADDRESS,
  GenesisInputError,
  MAX_EPOCH,
  checkOutput,
  forkVersions,
  parseSimpleYaml,
  renderValidatorsTxt,
  renderValuesEnv,
  validateInputs,
} from "../lib.mjs";

const NOW = 1_800_000_000;
const addr = (n) => `0x${n.toString(16).padStart(40, "a")}`;
const pubkey = (n) => `0x${n.toString(16).padStart(96, "b")}`;
const creds = (n, prefix = "01") => `0x${prefix}${"0".repeat(22)}${addr(n).slice(2)}`;

function network(overrides = {}) {
  return {
    name: "GYDSchain Testnet",
    chainId: 198281,
    slotDurationMs: 12000,
    gasLimit: 60_000_000,
    genesisDelaySeconds: 600,
    minValidators: 4,
    minOperators: 2,
    validatorBalanceGwei: "32000000000",
    depositContractAddress: DEPOSIT_CONTRACT_ADDRESS,
    ...overrides,
  };
}

function inputs(overrides = {}) {
  return {
    genesisTimestamp: NOW + 3600,
    depositAdmins: [addr(1)],
    allocations: [
      { label: "treasury", address: addr(2), balanceGyds: "1000000" },
      { label: "faucet", address: addr(3), balanceGyds: "5000" },
    ],
    ...overrides,
  };
}

const validators = (operators = ["alpha", "alpha", "beta", "beta"]) =>
  operators.map((operator, i) => ({ operator, pubkey: pubkey(i + 1), withdrawalCredentials: creds(10 + i) }));

const plan = () => validateInputs(network(), inputs(), validators(), { now: NOW });

function expectRejected(fn, pattern) {
  assert.throws(fn, (error) => error instanceof GenesisInputError && pattern.test(error.message));
}

test("accepts a valid 4-validator, 2-operator testnet plan and warns that each operator can stop finality", () => {
  const p = plan();
  assert.equal(p.validators.length, 4);
  assert.equal(p.genesisTime, NOW + 3600 + 600);
  assert.equal(p.warnings.length, 2);
});

test("rejects chain IDs other than GYDSchain mainnet/testnet", () => {
  expectRejected(() => validateInputs(network({ chainId: 1 }), inputs(), validators(), { now: NOW }), /chainId/);
});

test("rejects fewer than 4 validators or a single operator", () => {
  expectRejected(() => validateInputs(network(), inputs(), validators(["a", "b", "a"]), { now: NOW }), /at least 4/);
  expectRejected(() => validateInputs(network(), inputs(), validators(["a", "a", "a", "a"]), { now: NOW }), /independent operators/);
});

test("rejects an operator with more than half the stake and warns at one third", () => {
  expectRejected(() => validateInputs(network(), inputs(), validators(["a", "a", "a", "b"]), { now: NOW }), /more than half/);
  const p = validateInputs(network(), inputs(), validators(["a", "a", "b", "c", "d", "e"]), { now: NOW });
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /"a"/);
});

test("rejects duplicate or malformed validator keys and BLS-only withdrawals", () => {
  const dup = validators();
  dup[1].pubkey = dup[0].pubkey;
  expectRejected(() => validateInputs(network(), inputs(), dup, { now: NOW }), /listed twice/);
  const bad = validators();
  bad[0].pubkey = "0x1234";
  expectRejected(() => validateInputs(network(), inputs(), bad, { now: NOW }), /48-byte/);
  const bls = validators();
  bls[0].withdrawalCredentials = `0x00${"1".repeat(62)}`;
  expectRejected(() => validateInputs(network(), inputs(), bls, { now: NOW }), /0x01 or 0x02/);
});

test("enforces the 32 GYDS stake", () => {
  const low = validators();
  low[0].balanceGwei = "16000000000";
  expectRejected(() => validateInputs(network(), inputs(), low, { now: NOW }), /below 32 GYDS/);
  expectRejected(() => validateInputs(network({ validatorBalanceGwei: "1000000000" }), inputs(), validators(), { now: NOW }), /32 GYDS/);
});

test("rejects publicly known keys, zero address and duplicate allocations", () => {
  const known = inputs({ allocations: [{ label: "x", address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", balanceGyds: "1" }] });
  expectRejected(() => validateInputs(network(), known, validators(), { now: NOW }), /publicly known/);
  const dup = inputs({
    allocations: [
      { label: "a", address: addr(2), balanceGyds: "1" },
      { label: "b", address: addr(2).toUpperCase().replace("0X", "0x"), balanceGyds: "1" },
    ],
  });
  expectRejected(() => validateInputs(network(), dup, validators(), { now: NOW }), /listed twice/);
  expectRejected(() => validateInputs(network(), inputs({ depositAdmins: [] }), validators(), { now: NOW }), /depositAdmins/);
});

test("rejects fractional or non-string balances", () => {
  const frac = inputs({ allocations: [{ label: "a", address: addr(2), balanceGyds: "1.5" }] });
  expectRejected(() => validateInputs(network(), frac, validators(), { now: NOW }), /whole number/);
});

test("rejects genesis times in the past or far future", () => {
  expectRejected(() => validateInputs(network(), inputs({ genesisTimestamp: NOW - 1 }), validators(), { now: NOW }), /future/);
  expectRejected(() => validateInputs(network(), inputs({ genesisTimestamp: NOW + 90 * 86400 }), validators(), { now: NOW }), /30 days/);
});

test("fork versions embed the chain ID so testnet and mainnet never collide", () => {
  assert.equal(forkVersions(198281).GENESIS, "0x10030689");
  assert.equal(forkVersions(198282).GENESIS, "0x1003068a");
  assert.notEqual(forkVersions(198281).ELECTRA, forkVersions(198282).ELECTRA);
});

test("values.env disables public mnemonic premine and later forks, and gates deposits", () => {
  const env = renderValuesEnv(plan());
  assert.match(env, /export EL_PREMINE_COUNT='0'/);
  assert.match(env, /export NUMBER_OF_VALIDATORS='0'/);
  assert.match(env, /export DEPOSIT_CONTRACT_GATED='true'/);
  assert.match(env, new RegExp(`export GLOAS_FORK_EPOCH='${MAX_EPOCH}'`));
  assert.match(env, /export ELECTRA_FORK_EPOCH='0'/);
  assert.match(env, /export BEACON_STATIC_ENR=''/);
  assert.match(env, /"balance":"1000000ETH"/);
  assert.doesNotMatch(env, /EL_AND_CL_MNEMONIC/);
});

test("validators.txt has one pubkey:credentials:balance line per validator", () => {
  const lines = renderValidatorsTxt(plan()).trim().split("\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^0x[0-9a-f]{96}:0x01[0-9a-f]{62}:32000000000$/);
});

test("parseSimpleYaml reads keys and strips quotes and comments", () => {
  assert.deepEqual(parseSimpleYaml("A: 1 # c\nB: 'x'\n  nested: 2\n"), { A: "1", B: "x" });
});

function goodOutput(p) {
  const versions = forkVersions(p.network.chainId);
  const config = {
    PRESET_BASE: "mainnet",
    DEPOSIT_CHAIN_ID: "198281",
    DEPOSIT_NETWORK_ID: "198281",
    DEPOSIT_CONTRACT_ADDRESS: DEPOSIT_CONTRACT_ADDRESS,
    SLOT_DURATION_MS: "12000",
    MIN_GENESIS_TIME: String(p.genesisTimestamp),
    GENESIS_DELAY: "600",
    GENESIS_FORK_VERSION: versions.GENESIS,
    GLOAS_FORK_EPOCH: MAX_EPOCH,
    HEZE_FORK_EPOCH: MAX_EPOCH,
  };
  for (const f of ["ALTAIR", "BELLATRIX", "CAPELLA", "DENEB", "ELECTRA", "FULU"]) {
    config[`${f}_FORK_VERSION`] = versions[f];
    config[`${f}_FORK_EPOCH`] = "0";
  }
  return {
    genesis: {
      config: { chainId: 198281, terminalTotalDifficulty: 0, shanghaiTime: 0, cancunTime: 0, pragueTime: 0, osakaTime: 0 },
      gasLimit: "0x3938700",
      alloc: {
        "0x0000000000000000000000000000000000000001": { balance: "1" },
        [DEPOSIT_CONTRACT_ADDRESS.slice(2)]: { balance: "0", code: "0x6080" },
        [addr(2)]: { balance: (1_000_000n * 10n ** 18n).toString() },
        [addr(3)]: { balance: (5000n * 10n ** 18n).toString() },
      },
    },
    config,
    state: {
      genesis_time: String(p.genesisTime),
      validators: p.validators.map((v) => ({ pubkey: v.pubkey, withdrawal_credentials: v.withdrawalCredentials })),
      balances: p.validators.map((v) => v.balanceGwei),
      latest_execution_payload_header: { block_hash: `0x${"c".repeat(64)}` },
    },
  };
}

test("checkOutput accepts output that matches the plan", () => {
  const p = plan();
  assert.deepEqual(checkOutput(p, goodOutput(p)), []);
});

test("checkOutput catches extra funded accounts, Clique, missing forks and wrong validators", () => {
  const p = plan();
  const out = goodOutput(p);
  out.genesis.alloc[addr(9)] = { balance: "1000" };
  out.genesis.config.clique = { period: 5 };
  delete out.genesis.config.pragueTime;
  out.genesis.config.amsterdamTime = 0;
  out.config.DEPOSIT_CHAIN_ID = "1";
  out.state.validators[0].pubkey = pubkey(99);
  const errors = checkOutput(p, out).join("\n");
  assert.match(errors, /unexpected funded account/);
  assert.match(errors, /Proof of Authority/);
  assert.match(errors, /pragueTime must be active/);
  assert.match(errors, /amsterdamTime must not be scheduled/);
  assert.match(errors, /DEPOSIT_CHAIN_ID/);
  assert.match(errors, /unknown validator/);
});

test("checkOutput catches a missing or changed allocation balance", () => {
  const p = plan();
  const out = goodOutput(p);
  delete out.genesis.alloc[addr(3)];
  out.genesis.alloc[addr(2)].balance = "1";
  const errors = checkOutput(p, out).join("\n");
  assert.match(errors, /missing from genesis.json/);
  assert.match(errors, /does not match ceremony inputs/);
});
