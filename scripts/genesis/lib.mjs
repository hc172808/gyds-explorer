// Pure helpers for the GYDSchain genesis ceremony.
// No file or network I/O here, so every rule can be unit tested.

export const MAX_EPOCH = "18446744073709551615";
export const DEPOSIT_CONTRACT_ADDRESS = "0x00000000219ab540356cBB839Cbe05303d7705Fa";
const MIN_STAKE_GWEI = 32_000_000_000n;
const MAX_COMPOUNDING_GWEI = 2_048_000_000_000n;
const MAX_FUTURE_SECONDS = 30 * 24 * 3600;

// Fork-version prefixes. The last 3 bytes are the chain ID, so GYDSchain
// signatures can never be replayed on another network that uses the defaults.
const FORKS = [
  ["GENESIS", "10"],
  ["ALTAIR", "20"],
  ["BELLATRIX", "30"],
  ["CAPELLA", "40"],
  ["DENEB", "50"],
  ["ELECTRA", "60"],
  ["FULU", "70"],
  ["GLOAS", "80"],
  ["HEZE", "90"],
];

// Forks active from genesis. Later forks stay disabled until a planned upgrade.
const GENESIS_FORKS = ["ALTAIR", "BELLATRIX", "CAPELLA", "DENEB", "ELECTRA", "FULU"];
const DISABLED_FORKS = ["GLOAS", "HEZE"];

// Execution-layer fork timestamps that must exist / must not exist.
const REQUIRED_EL_FORKS = ["shanghaiTime", "cancunTime", "pragueTime", "osakaTime"];
const FORBIDDEN_EL_FORKS = ["amsterdamTime", "bogotaTime"];

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const PUBKEY_RE = /^0x[0-9a-fA-F]{96}$/;
const CREDS_RE = /^0x0[12]0{22}[0-9a-fA-F]{40}$/;
const UINT_RE = /^[1-9][0-9]*$/;

// Addresses whose private keys are public (generator default, Hardhat test accounts).
const PUBLIC_KEY_ADDRESSES = new Set(
  [
    "0x454b0EA7d8aD3C56D0CF2e44Ed97b2Feab4D7AF2",
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  ].map((a) => a.toLowerCase()),
);

export class GenesisInputError extends Error {}

function throwIfAny(errors) {
  if (errors.length > 0) throw new GenesisInputError(errors.join("\n"));
}

function isUsableAddress(address) {
  return (
    typeof address === "string" &&
    ADDRESS_RE.test(address) &&
    !/^0x0{40}$/.test(address) &&
    !PUBLIC_KEY_ADDRESSES.has(address.toLowerCase())
  );
}

export function forkVersions(chainId) {
  const suffix = chainId.toString(16).padStart(6, "0");
  if (suffix.length !== 6) {
    throw new GenesisInputError(`chainId ${chainId} does not fit in 3 bytes`);
  }
  return Object.fromEntries(FORKS.map(([name, prefix]) => [name, `0x${prefix}${suffix}`]));
}

export function validateNetwork(network) {
  const errors = [];
  if (![198281, 198282].includes(network.chainId)) {
    errors.push(`chainId must be 198281 (testnet) or 198282 (mainnet), got ${network.chainId}`);
  }
  if (network.slotDurationMs !== 12000) errors.push("slotDurationMs must be 12000 (owner decision 2027-01-01)");
  if (!Number.isInteger(network.gasLimit) || network.gasLimit < 30_000_000 || network.gasLimit > 100_000_000) {
    errors.push("gasLimit must be an integer between 30,000,000 and 100,000,000");
  }
  if (!Number.isInteger(network.genesisDelaySeconds) || network.genesisDelaySeconds < 600) {
    errors.push("genesisDelaySeconds must be at least 600 so operators can start their nodes");
  }
  if (!Number.isInteger(network.minValidators) || network.minValidators < 4) errors.push("minValidators must be at least 4");
  if (!Number.isInteger(network.minOperators) || network.minOperators < 2) errors.push("minOperators must be at least 2");
  if (network.validatorBalanceGwei !== MIN_STAKE_GWEI.toString()) errors.push("validatorBalanceGwei must be 32000000000 (32 GYDS)");
  // The gated deposit contract's permission storage is bound to this address.
  if (String(network.depositContractAddress).toLowerCase() !== DEPOSIT_CONTRACT_ADDRESS.toLowerCase()) {
    errors.push(`depositContractAddress must be ${DEPOSIT_CONTRACT_ADDRESS}`);
  }
  throwIfAny(errors);
  return network;
}

function validateAllocations(allocations, network, errors) {
  if (!Array.isArray(allocations) || allocations.length === 0) {
    errors.push("allocations must list at least one account (clean start, no snapshot)");
    return [];
  }
  const seen = new Set();
  return allocations.map((entry, i) => {
    const where = `allocations[${i}]`;
    if (typeof entry.label !== "string" || entry.label.trim() === "") errors.push(`${where}.label is required`);
    if (!isUsableAddress(entry.address)) {
      errors.push(`${where}.address is missing, zero, or a publicly known test key`);
    } else {
      const key = entry.address.toLowerCase();
      if (seen.has(key)) errors.push(`${where}.address is listed twice`);
      if (key === network.depositContractAddress.toLowerCase()) errors.push(`${where}.address is the deposit contract`);
      seen.add(key);
    }
    if (typeof entry.balanceGyds !== "string" || !UINT_RE.test(entry.balanceGyds)) {
      errors.push(`${where}.balanceGyds must be a whole number of GYDS as a string, e.g. "1000"`);
    }
    return { label: entry.label, address: entry.address, balanceGyds: entry.balanceGyds };
  });
}

function validateValidators(validators, network, errors, warnings) {
  if (!Array.isArray(validators) || validators.length < network.minValidators) {
    errors.push(`at least ${network.minValidators} genesis validators are required`);
    return [];
  }
  const seen = new Set();
  const normalized = validators.map((v, i) => {
    const where = `validators[${i}]`;
    if (typeof v.operator !== "string" || v.operator.trim() === "") errors.push(`${where}.operator is required`);
    if (typeof v.pubkey !== "string" || !PUBKEY_RE.test(v.pubkey)) {
      errors.push(`${where}.pubkey must be a 48-byte BLS public key (0x + 96 hex)`);
    } else if (seen.has(v.pubkey.toLowerCase())) {
      errors.push(`${where}.pubkey is listed twice`);
    } else {
      seen.add(v.pubkey.toLowerCase());
    }
    const creds = v.withdrawalCredentials;
    if (typeof creds !== "string" || !CREDS_RE.test(creds)) {
      errors.push(`${where}.withdrawalCredentials must be 0x01 or 0x02 execution-address credentials`);
    } else if (!isUsableAddress(`0x${creds.slice(-40)}`)) {
      errors.push(`${where}.withdrawalCredentials point to a zero or publicly known address`);
    }
    const rawBalance = String(v.balanceGwei ?? network.validatorBalanceGwei);
    if (!UINT_RE.test(rawBalance)) errors.push(`${where}.balanceGwei must be a whole number`);
    const balance = UINT_RE.test(rawBalance) ? BigInt(rawBalance) : 0n;
    const compounding = typeof creds === "string" && creds.startsWith("0x02");
    if (balance < MIN_STAKE_GWEI) errors.push(`${where} balance is below 32 GYDS`);
    if (!compounding && balance !== MIN_STAKE_GWEI) errors.push(`${where} 0x01 validators must hold exactly 32 GYDS`);
    if (compounding && balance > MAX_COMPOUNDING_GWEI) errors.push(`${where} balance is above 2048 GYDS`);
    return {
      operator: v.operator,
      pubkey: typeof v.pubkey === "string" ? v.pubkey.toLowerCase() : v.pubkey,
      withdrawalCredentials: typeof creds === "string" ? creds.toLowerCase() : creds,
      balanceGwei: balance.toString(),
    };
  });

  const stakeByOperator = new Map();
  let total = 0n;
  for (const v of normalized) {
    const stake = BigInt(v.balanceGwei);
    total += stake;
    stakeByOperator.set(v.operator, (stakeByOperator.get(v.operator) ?? 0n) + stake);
  }
  if (stakeByOperator.size < network.minOperators) {
    errors.push(`at least ${network.minOperators} independent operators are required, got ${stakeByOperator.size}`);
  }
  for (const [operator, stake] of stakeByOperator) {
    // > 1/2: that operator alone can halt finality and nearly finalize alone.
    if (stake * 2n > total) errors.push(`operator "${operator}" holds more than half of the genesis stake`);
    else if (stake * 3n >= total) warnings.push(`operator "${operator}" holds at least 1/3 of the stake: if it goes offline, finality stops`);
  }
  return normalized;
}

export function validateInputs(network, inputs, validators, { now }) {
  validateNetwork(network);
  const errors = [];
  const warnings = [];

  const ts = inputs.genesisTimestamp;
  if (!Number.isInteger(ts) || ts <= now) errors.push("genesisTimestamp must be a future Unix time in seconds");
  else if (ts > now + MAX_FUTURE_SECONDS) errors.push("genesisTimestamp is more than 30 days away");

  const admins = inputs.depositAdmins;
  if (!Array.isArray(admins) || admins.length === 0) {
    errors.push("depositAdmins must list at least one cold-wallet address");
  } else {
    admins.forEach((a, i) => {
      if (!isUsableAddress(a)) errors.push(`depositAdmins[${i}] is missing, zero, or a publicly known test key`);
    });
    if (new Set(admins.map((a) => String(a).toLowerCase())).size !== admins.length) errors.push("depositAdmins has duplicates");
  }

  const allocations = validateAllocations(inputs.allocations, network, errors);
  const normalizedValidators = validateValidators(validators, network, errors, warnings);
  throwIfAny(errors);

  return {
    network,
    genesisTimestamp: ts,
    genesisTime: ts + network.genesisDelaySeconds,
    depositAdmins: admins,
    allocations,
    validators: normalizedValidators,
    warnings,
  };
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function renderValuesEnv(plan) {
  const { network } = plan;
  const versions = forkVersions(network.chainId);
  const premine = Object.fromEntries(plan.allocations.map((a) => [a.address, { balance: `${a.balanceGyds}ETH` }]));
  const vars = [
    ["PRESET_BASE", "mainnet"],
    ["CHAIN_ID", network.chainId],
    // Genesis validators come only from operator-supplied public keys.
    ["NUMBER_OF_VALIDATORS", 0],
    ["CL_ADDITIONAL_VALIDATORS", "/config/validators.txt"],
    // The generator's default premine uses a public mnemonic: always off.
    ["EL_PREMINE_COUNT", 0],
    ["EL_PREMINE_ADDRS", JSON.stringify(premine)],
    ["GENESIS_TIMESTAMP", plan.genesisTimestamp],
    ["GENESIS_DELAY", network.genesisDelaySeconds],
    ["GENESIS_GASLIMIT", network.gasLimit],
    ["SLOT_DURATION_MS", network.slotDurationMs],
    ["VALIDATOR_BALANCE", network.validatorBalanceGwei],
    ["DEPOSIT_CONTRACT_ADDRESS", network.depositContractAddress],
    ["DEPOSIT_CONTRACT_GATED", "true"],
    ["DEPOSIT_CONTRACT_ADMINS", JSON.stringify(plan.depositAdmins)],
    // The default is someone else's node. Bootnodes are added in Stage 9.
    ["BEACON_STATIC_ENR", ""],
    ["SHADOW_FORK_RPC", ""],
    ["SHADOW_FORK_FILE", ""],
    ["GENESIS_FORK_VERSION", versions.GENESIS],
    ...GENESIS_FORKS.flatMap((f) => [[`${f}_FORK_VERSION`, versions[f]], [`${f}_FORK_EPOCH`, 0]]),
    ...DISABLED_FORKS.flatMap((f) => [[`${f}_FORK_VERSION`, versions[f]], [`${f}_FORK_EPOCH`, MAX_EPOCH]]),
  ];
  const header = [
    `# ${network.name} genesis ceremony inputs. Generated by scripts/genesis/build-values.mjs.`,
    "# Public data only: no private keys or mnemonics.",
  ];
  return [...header, ...vars.map(([k, v]) => `export ${k}=${shellQuote(v)}`)].join("\n") + "\n";
}

export function renderValidatorsTxt(plan) {
  return plan.validators.map((v) => `${v.pubkey}:${v.withdrawalCredentials}:${v.balanceGwei}`).join("\n") + "\n";
}

export function parseSimpleYaml(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^([A-Z0-9_]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const value = m[2].replace(/\s+#.*$/, "").trim().replace(/^['"]|['"]$/g, "");
    out[m[1]] = value;
  }
  return out;
}

function checkExecutionGenesis(plan, genesis, errors) {
  const cfg = genesis.config ?? {};
  if (cfg.chainId !== plan.network.chainId) errors.push(`genesis.json chainId is ${cfg.chainId}`);
  if ("clique" in cfg || "ethash" in cfg) errors.push("genesis.json still contains a Proof of Authority / Proof of Work engine");
  if (cfg.terminalTotalDifficulty !== undefined && BigInt(cfg.terminalTotalDifficulty) !== 0n) {
    errors.push("terminalTotalDifficulty must be 0 (Proof of Stake from block 0)");
  }
  for (const fork of REQUIRED_EL_FORKS) {
    if (typeof cfg[fork] !== "number" || cfg[fork] > plan.genesisTime) errors.push(`${fork} must be active at genesis`);
  }
  for (const fork of FORBIDDEN_EL_FORKS) {
    if (fork in cfg) errors.push(`${fork} must not be scheduled at genesis`);
  }
  if (BigInt(genesis.gasLimit ?? 0) !== BigInt(plan.network.gasLimit)) errors.push("genesis.json gasLimit does not match");

  const alloc = Object.fromEntries(Object.entries(genesis.alloc ?? {}).map(([a, v]) => [`0x${a.replace(/^0x/i, "").toLowerCase()}`, v]));
  const expected = new Map(plan.allocations.map((a) => [a.address.toLowerCase(), BigInt(a.balanceGyds) * 10n ** 18n]));
  for (const [address, account] of Object.entries(alloc)) {
    const balance = BigInt(account.balance ?? 0);
    const hasCode = typeof account.code === "string" && account.code.length > 2;
    if (hasCode) {
      if (balance !== 0n) errors.push(`contract ${address} has an unexpected balance`);
      continue;
    }
    if (!expected.has(address)) {
      // The generator gives precompiles 0x00..0xff a 1 wei balance so they are never "empty".
      const isPrecompile = /^0x0{38}[0-9a-f]{2}$/.test(address);
      if (balance > (isPrecompile ? 1n : 0n)) errors.push(`unexpected funded account ${address} in genesis.json`);
      continue;
    }
    if (balance !== expected.get(address)) errors.push(`balance of ${address} does not match ceremony inputs`);
    expected.delete(address);
  }
  for (const address of expected.keys()) errors.push(`allocation ${address} is missing from genesis.json`);

  const deposit = alloc[plan.network.depositContractAddress.toLowerCase()];
  if (!deposit || typeof deposit.code !== "string" || deposit.code.length <= 2) errors.push("deposit contract code is missing");
}

function checkConsensusConfig(plan, config, errors) {
  const versions = forkVersions(plan.network.chainId);
  const expect = {
    PRESET_BASE: "mainnet",
    DEPOSIT_CHAIN_ID: String(plan.network.chainId),
    DEPOSIT_NETWORK_ID: String(plan.network.chainId),
    DEPOSIT_CONTRACT_ADDRESS: plan.network.depositContractAddress.toLowerCase(),
    SLOT_DURATION_MS: String(plan.network.slotDurationMs),
    MIN_GENESIS_TIME: String(plan.genesisTimestamp),
    GENESIS_DELAY: String(plan.network.genesisDelaySeconds),
    GENESIS_FORK_VERSION: versions.GENESIS,
  };
  for (const f of GENESIS_FORKS) {
    expect[`${f}_FORK_VERSION`] = versions[f];
    expect[`${f}_FORK_EPOCH`] = "0";
  }
  for (const f of DISABLED_FORKS) expect[`${f}_FORK_EPOCH`] = MAX_EPOCH;
  for (const [key, value] of Object.entries(expect)) {
    const actual = config[key];
    const same = key === "DEPOSIT_CONTRACT_ADDRESS" ? actual?.toLowerCase() === value : actual === value;
    if (!same) errors.push(`config.yaml ${key} is ${actual ?? "missing"}, expected ${value}`);
  }
}

function checkBeaconState(plan, state, errors) {
  if (String(state.genesis_time) !== String(plan.genesisTime)) errors.push(`beacon genesis_time is ${state.genesis_time}`);
  if (!Array.isArray(state.validators)) {
    errors.push("parsed beacon state has no validators list");
    return;
  }
  const expected = new Map(plan.validators.map((v) => [v.pubkey, v]));
  if (state.validators.length !== expected.size) errors.push(`beacon state has ${state.validators.length} validators, expected ${expected.size}`);
  state.validators.forEach((v, i) => {
    const want = expected.get(String(v.pubkey).toLowerCase());
    if (!want) {
      errors.push(`beacon state contains unknown validator ${v.pubkey}`);
      return;
    }
    if (String(v.withdrawal_credentials).toLowerCase() !== want.withdrawalCredentials) errors.push(`withdrawal credentials differ for ${v.pubkey}`);
    if (Array.isArray(state.balances) && String(state.balances[i]) !== want.balanceGwei) errors.push(`balance differs for ${v.pubkey}`);
  });
  const hash = state.latest_execution_payload_header?.block_hash;
  if (!/^0x[0-9a-f]{64}$/i.test(hash ?? "")) errors.push("beacon state has no execution genesis block hash");
}

// Returns a list of problems; an empty list means the generated genesis matches the plan.
export function checkOutput(plan, { genesis, config, state }) {
  const errors = [];
  checkExecutionGenesis(plan, genesis, errors);
  checkConsensusConfig(plan, config, errors);
  checkBeaconState(plan, state, errors);
  return errors;
}
