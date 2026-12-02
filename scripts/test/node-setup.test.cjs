const test = require("node:test");
const assert = require("node:assert/strict");
const {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const helpers = path.resolve(__dirname, "../node-setup-helpers.sh");
const setupScript = path.resolve(__dirname, "../../node-setup.sh");
const deployScript = path.resolve(__dirname, "../../deploy.sh");
const nodeVerify = path.resolve(__dirname, "../../node-verify.sh");
const enodeScript = path.resolve(__dirname, "../gyds-enode");
const adminKeyExport = require("../export-gyds-admin-key.cjs");
const pinnedGethVersion = "1.13.15-c5ba367e";

function runShell(command, args = []) {
  return spawnSync("bash", ["-c", command, "bash", helpers, ...args], {
    encoding: "utf8",
  });
}

test("unsigned supply parsing strips leading zeroes without arithmetic overflow", () => {
  const normalized = runShell('source "$1"; gyds_normalize_uint "$2"', [
    "000000000000000000000000000000000000000010",
  ]);
  assert.equal(normalized.status, 0);
  assert.equal(normalized.stdout.trim(), "10");

  const atMainnetCap = runShell('source "$1"; gyds_uint_le "$2" 3000000000', [
    "3000000000",
  ]);
  assert.equal(atMainnetCap.status, 0);

  const aboveMainnetCap = runShell('source "$1"; gyds_uint_le "$2" 3000000000', [
    "3000000001",
  ]);
  assert.notEqual(aboveMainnetCap.status, 0);

  const validLeadingZeroes = runShell('source "$1"; gyds_uint_le "$2" 3000000000', [
    "000000000000001000000000",
  ]);
  assert.equal(validLeadingZeroes.status, 0);
});

test("Mainnet node setup targets exactly 3 billion GYDS", () => {
  const source = readFileSync(setupScript, "utf8");
  assert.match(source, /NATIVE_SUPPLY="\$\{NATIVE_SUPPLY:-3000000000\}"/);
  assert.match(source, /\[ "\$NATIVE_SUPPLY_VALUE" = "3000000000" \]/);
  assert.match(source, /Mainnet NATIVE_SUPPLY must be exactly 3,000,000,000 GYDS/);

  const mainnetEnvFiles = source.match(/else\s+ENV_FILES=\(([\s\S]*?)\n\s*\)\nfi/);
  assert.ok(mainnetEnvFiles);
  const files = mainnetEnvFiles[1];
  assert.ok(files.indexOf('"${SCRIPT_DIR}/node.env"') < files.indexOf('"${SCRIPT_DIR}/.env"'));
  assert.ok(files.indexOf('"/etc/gyds/node.env"') < files.indexOf('"${SCRIPT_DIR}/.env"'));
});

test("node signing password files are readable by the Geth service group", () => {
  const source = readFileSync(setupScript, "utf8");
  assert.match(source, /chown root:gyds "\$\{CONFIG_DIR\}"/);
  assert.match(source, /chmod 710 "\$\{CONFIG_DIR\}"/);
  assert.match(source, /chown root:gyds "\$\{CONFIG_DIR\}\/account-password\.txt"/);
  assert.match(source, /chmod 640 "\$\{CONFIG_DIR\}\/account-password\.txt"/);
  assert.match(source, /chown root:gyds "\$\{CONFIG_DIR\}\/validator-password\.txt"/);
  assert.match(source, /chmod 640 "\$\{CONFIG_DIR\}\/validator-password\.txt"/);
  assert.match(source, /chmod 710 "\$\{CONFIG_DIR\}" 2>\/dev\/null \|\| true/);
  assert.match(source, /"\$\{CONFIG_DIR\}\/account-password\.txt"\|"\$\{CONFIG_DIR\}\/validator-password\.txt"\)[\s\S]*?chmod 640 "\$SECRET"/);
  assert.match(source, /chown root:root "\$SECRET"[\s\S]*?chmod 600 "\$SECRET"/);
});

test("enode helper retries IPC startup and prints service diagnostics on timeout", () => {
  const source = readFileSync(enodeScript, "utf8");
  assert.match(source, /for _ in \$\(seq 1 30\)/);
  assert.match(source, /LAST_ATTACH_ERROR="\$\{ENODE_OUTPUT\}"/);
  assert.match(source, /systemctl --no-pager --full status gyds-node/);
  assert.match(source, /journalctl -u gyds-node -n 50 --no-pager/);
  assert.doesNotMatch(source, /Failed to read enode from the Geth IPC socket:[\s\S]*?exit 1/);
});

test("network selection maps to the documented chain IDs and node ports", () => {
  const result = runShell(
    'source "$1"; printf "%s %s %s %s %s\\n" "$(gyds_network_chain_id testnet)" "$(gyds_network_default_port testnet rpc)" "$(gyds_network_default_port testnet ws)" "$(gyds_network_default_port testnet p2p)" "$(gyds_network_default_port testnet metrics)"',
  );
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "198281 9545 9546 30304 6061");

  const invalid = runShell('source "$1"; gyds_network_chain_id staging');
  assert.notEqual(invalid.status, 0);
});

test("VPN addresses and peer subnets are validated as IPv4", () => {
  const valid = runShell(
    'source "$1"; gyds_is_valid_ipv4 "$2" && gyds_is_valid_ipv4_cidr "$3"',
    ["10.20.0.10", "10.20.0.0/24"],
  );
  assert.equal(valid.status, 0);

  for (const [address, subnet] of [
    ["10.300.0.10", "10.20.0.0/24"],
    ["10.20.0.10", "10.20.0.0/33"],
    ["10.20.0.10", "10.20.0.0"],
  ]) {
    const invalid = runShell(
      'source "$1"; gyds_is_valid_ipv4 "$2" && gyds_is_valid_ipv4_cidr "$3"',
      [address, subnet],
    );
    assert.notEqual(invalid.status, 0, `${address} ${subnet} should be rejected`);
  }
});

test("node setup supports VPN P2P advertisement and private RPC binding", () => {
  const source = readFileSync(setupScript, "utf8");
  assert.match(source, /P2P_FIREWALL_SCOPE must be public, vpn, or manual/);
  assert.match(source, /P2P_ADVERTISE_IP/);
  assert.match(source, /--nat extip:\$\{P2P_ADVERTISE_IP\}/);
  assert.match(source, /ufw allow in on "\$P2P_VPN_INTERFACE" from "\$P2P_VPN_CIDR"/);
  assert.match(source, /RPC_VPN_BIND_IP/);
  assert.match(source, /MAIN and validator RPC remains loopback-only/);
  assert.match(source, /MAIN_NODE_IP="\$\{MAIN_NODE_IP:-\}"/);
  assert.match(source, /FULL_NODE_IPS="\$\{FULL_NODE_IPS:-\}"/);
});

test("admin-wallet exporter selects only the configured admin keystore", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-admin-export-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const keystoreDir = path.join(tempDir, "keystore");
  mkdirSync(keystoreDir);
  const adminAddress = `0x${"ab".repeat(20)}`;
  const mainAddress = `0x${"cd".repeat(20)}`;
  writeFileSync(path.join(keystoreDir, "UTC--admin"), JSON.stringify({
    version: 3,
    address: adminAddress.slice(2),
  }));
  writeFileSync(path.join(keystoreDir, "UTC--main"), JSON.stringify({
    version: 3,
    address: mainAddress.slice(2),
  }));

  assert.equal(
    adminKeyExport.findAdminKeystore(keystoreDir, adminAddress, mainAddress),
    path.join(keystoreDir, "UTC--admin"),
  );
  assert.throws(
    () => adminKeyExport.findAdminKeystore(keystoreDir, mainAddress, mainAddress),
    /Refusing to export the block-signing account/,
  );
  assert.deepEqual(
    adminKeyExport.parseNodeEnv(`ADMIN_WALLET=${adminAddress}\nMAIN_ACCOUNT=${mainAddress}\n`),
    { ADMIN_WALLET: adminAddress, MAIN_ACCOUNT: mainAddress },
  );
});

test("admin-wallet exporter reads only a private password file", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-admin-password-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const passwordFile = path.join(tempDir, "admin-password.txt");
  writeFileSync(passwordFile, "test-only-password\n");
  chmodSync(passwordFile, 0o600);
  assert.equal(adminKeyExport.readAdminPassword(passwordFile), "test-only-password");

  chmodSync(passwordFile, 0o644);
  assert.throws(
    () => adminKeyExport.readAdminPassword(passwordFile),
    /must be mode 0600 or stricter/,
  );
});

test("admin-wallet decryption checks the address and never accepts the MAIN signer", async () => {
  const adminAddress = `0x${"ab".repeat(20)}`;
  const mainAddress = `0x${"cd".repeat(20)}`;
  const privateKey = `0x${"11".repeat(32)}`;
  const encrypted = JSON.stringify({ version: 3, address: adminAddress.slice(2) });
  let seenPassword;
  const walletApi = {
    fromEncryptedJson: async (_json, password) => {
      seenPassword = password;
      return { address: adminAddress, privateKey };
    },
  };

  assert.equal(
    await adminKeyExport.decryptAdminKeystore(
      encrypted,
      "test-only-password",
      adminAddress,
      mainAddress,
      walletApi,
    ),
    privateKey,
  );
  assert.equal(seenPassword, "test-only-password");
  await assert.rejects(
    adminKeyExport.decryptAdminKeystore(
      encrypted,
      "test-only-password",
      mainAddress,
      mainAddress,
      walletApi,
    ),
    /Refusing to export the block-signing account/,
  );
});

test("admin-wallet exporter writes a new mode-0600 file outside the project", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-admin-key-file-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const output = path.join(tempDir, "admin-key.txt");
  const privateKey = `0x${"11".repeat(32)}`;

  assert.equal(
    adminKeyExport.writePrivateKeyFile(output, privateKey),
    output,
  );
  assert.equal(readFileSync(output, "utf8").trim(), privateKey);
  assert.equal(statSync(output).mode & 0o777, 0o600);
  writeFileSync(output, "preserve existing file\n");
  assert.throws(
    () => adminKeyExport.writePrivateKeyFile(output, privateKey),
    /refusing to overwrite/i,
  );
  assert.equal(readFileSync(output, "utf8"), "preserve existing file\n");
  assert.throws(
    () => adminKeyExport.writePrivateKeyFile(
      path.join(path.resolve(__dirname, "../.."), ".admin-key-test"),
      privateKey,
    ),
    /inside the project directory/,
  );
});

test("pinned Geth validation requires the expected release, commit, and exact --mine flag", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-geth-validation-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const compatible = path.join(tempDir, "compatible-geth");
  const wrongCommit = path.join(tempDir, "wrong-commit-geth");
  const noMine = path.join(tempDir, "no-mine-geth");
  const makeFakeGeth = (target, version, commit, help) => {
    writeFileSync(target, `#!/usr/bin/env bash
case "$1" in
  version)
    printf 'Version: ${version}\\nGit Commit: ${commit}\\n'
    ;;
  --help)
    printf '%s\\n' '${help}'
    ;;
esac
`);
    chmodSync(target, 0o755);
  };
  makeFakeGeth(compatible, "1.13.15-stable", "c5ba367e01234567", "  --mine  Enable sealing");
  makeFakeGeth(wrongCommit, "1.13.15-stable", "deadbeef01234567", "  --mine  Enable sealing");
  makeFakeGeth(noMine, "1.13.15-stable", "c5ba367e01234567", "  --miner.gaslimit  Set gas limit");

  const validate = (binary) => runShell(
    'source "$1"; gyds_geth_is_pinned "$2" "$3"',
    [binary, pinnedGethVersion],
  );
  assert.equal(validate(compatible).status, 0);
  assert.notEqual(validate(wrongCommit).status, 0);
  assert.notEqual(validate(noMine).status, 0);
});

test("pinned Geth download retries safely and validates the extracted binary", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-geth-download-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const sourceDir = path.join(tempDir, "source");
  const packageDir = `geth-linux-amd64-${pinnedGethVersion}`;
  const packagePath = path.join(sourceDir, packageDir);
  const fixtureArchive = path.join(tempDir, "fixture.tar.gz");
  const outputDir = path.join(tempDir, "output");
  const binDir = path.join(tempDir, "bin");
  mkdirSync(packagePath, { recursive: true });
  mkdirSync(binDir);

  const fakeGeth = path.join(packagePath, "geth");
  writeFileSync(fakeGeth, `#!/usr/bin/env bash
case "$1" in
  version)
    printf 'Version: 1.13.15-stable\\nGit Commit: c5ba367e01234567\\n'
    ;;
  --help)
    printf '  --mine  Enable sealing\\n'
    ;;
esac
`);
  chmodSync(fakeGeth, 0o755);
  require("node:child_process").execFileSync("tar", [
    "-czf",
    fixtureArchive,
    "-C",
    sourceDir,
    packageDir,
  ]);

  const dpkg = path.join(binDir, "dpkg");
  writeFileSync(dpkg, "#!/usr/bin/env bash\nprintf 'amd64\\n'\n");
  chmodSync(dpkg, 0o755);
  const curlArgsFile = path.join(tempDir, "curl-args.txt");
  const curl = path.join(binDir, "curl");
  writeFileSync(curl, `#!/usr/bin/env bash
printf '%s\\n' "$@" > "$CURL_ARGS_FILE"
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--output" ]; then output="$2"; shift 2; else shift; fi
done
[ -n "$output" ] || exit 2
cp "$FIXTURE_ARCHIVE" "$output"
`);
  chmodSync(curl, 0o755);

  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH}`,
    CURL_ARGS_FILE: curlArgsFile,
    FIXTURE_ARCHIVE: fixtureArchive,
  };
  const result = spawnSync("bash", [
    "-c",
    'source "$1"; gyds_download_pinned_geth "$2" "$3"',
    "bash",
    helpers,
    pinnedGethVersion,
    outputDir,
  ], { encoding: "utf8", env });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(
    result.stdout.trim(),
    path.join(outputDir, packageDir, "geth"),
  );
  const curlArgs = readFileSync(curlArgsFile, "utf8");
  assert.match(curlArgs, /--retry\n5/);
  assert.match(curlArgs, /--retry-all-errors/);
  assert.match(curlArgs, /gethstore\.blob\.core\.windows\.net/);
});

test("node setup pins Geth for every role and deploy routes node setup through its helper", () => {
  const setupSource = readFileSync(setupScript, "utf8");
  assert.match(setupSource, /gyds_install_pinned_geth "\$\{GETH_VERSION\}"/);
  assert.doesNotMatch(setupSource, /install_geth_from_ppa/);
  assert.match(setupSource, /gyds_geth_is_pinned/);

  const deploySource = readFileSync(deployScript, "utf8");
  assert.match(deploySource, /scripts\/node-setup-helpers\.sh/);
  assert.match(deploySource, /NODE_TYPE="\$NODE_TYPE_OVERRIDE" bash "\$\{NODE_SETUP_SCRIPT\}"/);
  assert.match(deploySource, /bash "\$\{NODE_SETUP_SCRIPT\}"/);
});

test("enode output is unquoted and validated before sharing", () => {
  const key = "a".repeat(128);
  const quoted = `"enode://${key}@203.0.113.10:30303?discport=0"\r`;
  const normalized = runShell('source "$1"; gyds_normalize_enode_output "$2"', [quoted]);
  assert.equal(normalized.status, 0);
  assert.equal(normalized.stdout.trim(), `enode://${key}@203.0.113.10:30303?discport=0`);

  const valid = runShell('source "$1"; gyds_is_valid_enode_url "$2"', [
    normalized.stdout.trim(),
  ]);
  assert.equal(valid.status, 0);

  const invalid = runShell('source "$1"; gyds_is_valid_enode_url "$2"', [
    `enode://abcd@203.0.113.10:30303`,
  ]);
  assert.notEqual(invalid.status, 0);
});

test("node verifier applies Testnet chain identity from NETWORK_ENV", async (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-verify-test-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const binDir = path.join(tempDir, "bin");
  mkdirSync(binDir);
  const sleep = path.join(binDir, "sleep");
  writeFileSync(sleep, "#!/usr/bin/env bash\nexit 0\n");
  chmodSync(sleep, 0o755);
  const curl = path.join(binDir, "curl");
  writeFileSync(curl, `#!/usr/bin/env bash
payload=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--data" ]; then payload="$2"; shift 2; else shift; fi
done
method="$(printf '%s' "$payload" | jq -r '.method')"
case "$method" in
  eth_chainId) result='"0x30689"' ;;
  net_version) result='"198281"' ;;
  eth_blockNumber) result='"0x10"' ;;
  net_peerCount) result='"0x1"' ;;
  eth_syncing) result='false' ;;
  eth_getBlockByNumber) result='{"hash":"0x${"a".repeat(64)}"}' ;;
  web3_clientVersion) result='"Geth/test"' ;;
  *) result='null' ;;
esac
printf '{"jsonrpc":"2.0","id":1,"result":%s}\\n' "$result"
`);
  chmodSync(curl, 0o755);

  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH}`,
    NETWORK_ENV: "testnet",
    CHECK_HOST: "no",
    MIN_PEERS: "0",
  };
  delete env.RPC_URL;
  const result = spawnSync("bash", [nodeVerify], {
    encoding: "utf8",
    env,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /chain_id=198281 \(0x30689\)/);
  assert.match(result.stdout, /network_id=198281/);
  assert.match(result.stdout, /rpc_host=127\.0\.0\.1:9545/);
  assert.match(result.stdout, /status=OK/);
});

test("peer genesis is initialized only when its chain ID matches", (context) => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "gyds-genesis-test-"));
  context.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const dataDir = path.join(tempDir, "data");
  const genesis = path.join(tempDir, "genesis.json");
  const callLog = path.join(tempDir, "geth-args.txt");
  const geth = path.join(tempDir, "geth");
  mkdirSync(dataDir);
  writeFileSync(geth, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$CALL_LOG"\n`);
  chmodSync(geth, 0o755);
  process.env.CALL_LOG = callLog;
  context.after(() => {
    delete process.env.CALL_LOG;
  });

  writeFileSync(genesis, JSON.stringify({ config: { chainId: 198282 } }));
  const valid = spawnSync("bash", [
    "-c",
    'source "$1"; gyds_validate_and_init_genesis "$2" 198282 "$3" "$4"',
    "bash",
    helpers,
    genesis,
    dataDir,
    geth,
  ], { encoding: "utf8" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(readFileSync(callLog, "utf8").trim().split("\n"), [
    "init",
    "--datadir",
    dataDir,
    genesis,
  ]);

  rmSync(callLog);
  writeFileSync(genesis, JSON.stringify({ config: { chainId: 198281 } }));
  const wrongNetwork = spawnSync("bash", [
    "-c",
    'source "$1"; gyds_validate_and_init_genesis "$2" 198282 "$3" "$4"',
    "bash",
    helpers,
    genesis,
    dataDir,
    geth,
  ], { encoding: "utf8" });
  assert.notEqual(wrongNetwork.status, 0);
  assert.match(wrongNetwork.stderr, /does not match 198282/);
  assert.equal(require("node:fs").existsSync(callLog), false);

  writeFileSync(genesis, JSON.stringify({ config: { chainId: 198282.5 } }));
  const invalidIdentity = spawnSync("bash", [
    "-c",
    'source "$1"; gyds_validate_and_init_genesis "$2" 198282 "$3" "$4"',
    "bash",
    helpers,
    genesis,
    dataDir,
    geth,
  ], { encoding: "utf8" });
  assert.notEqual(invalidIdentity.status, 0);
  assert.match(invalidIdentity.stderr, /valid positive integer/);
  assert.equal(require("node:fs").existsSync(callLog), false);
});
