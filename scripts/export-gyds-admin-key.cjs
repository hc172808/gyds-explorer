#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");

const PROJECT_ROOT = path.resolve(__dirname, "..");

function normalizeAddress(value, label) {
  const address = String(value || "").trim();
  if (!/^0x[0-9a-f]{40}$/i.test(address)) {
    throw new Error(`${label} in node.env is missing or is not a 20-byte EVM address.`);
  }
  return address.toLowerCase();
}

function parseNodeEnv(contents) {
  const values = {};
  for (const rawLine of String(contents).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    value = value.replace(/\s+#.*$/, "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function readNodeEnv(configPath) {
  let contents;
  try {
    contents = fs.readFileSync(configPath, "utf8");
  } catch {
    throw new Error(`Cannot read node configuration at ${configPath}. Run this on the node or pass --config.`);
  }
  return parseNodeEnv(contents);
}

function findAdminKeystore(keystoreDir, adminAddress, mainAccountAddress) {
  const expectedAdmin = normalizeAddress(adminAddress, "ADMIN_WALLET");
  const mainAccount = normalizeAddress(mainAccountAddress, "MAIN_ACCOUNT");
  if (expectedAdmin === mainAccount) {
    throw new Error("ADMIN_WALLET matches MAIN_ACCOUNT. Refusing to export the block-signing account.");
  }

  let entries;
  try {
    entries = fs.readdirSync(keystoreDir, { withFileTypes: true });
  } catch {
    throw new Error(`Cannot read Geth keystore directory: ${keystoreDir}`);
  }

  const matches = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const filePath = path.join(keystoreDir, entry.name);
    let keystore;
    try {
      keystore = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      continue;
    }
    const address = String(keystore.address || "").replace(/^0x/i, "").toLowerCase();
    if (keystore.version === 3 && address === expectedAdmin.slice(2)) {
      matches.push(filePath);
    }
  }

  if (matches.length !== 1) {
    throw new Error(
      matches.length === 0
        ? `No Geth keystore for ADMIN_WALLET ${adminAddress} was found in ${keystoreDir}.`
        : `More than one keystore matches ADMIN_WALLET ${adminAddress}; refusing an ambiguous export.`,
    );
  }
  return matches[0];
}

function loadWalletApi() {
  try {
    const { Wallet } = require("ethers");
    if (!Wallet || typeof Wallet.fromEncryptedJson !== "function") {
      throw new Error("Wallet.fromEncryptedJson is unavailable.");
    }
    return Wallet;
  } catch {
    throw new Error("The project ethers dependency is unavailable. Install the locked project dependencies before exporting.");
  }
}

function readAdminPassword(passwordFile) {
  let stat;
  let password;
  try {
    stat = fs.lstatSync(passwordFile);
  } catch {
    throw new Error(`Cannot safely read the protected admin password file: ${passwordFile}`);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("The admin password path must be a regular file, not a symlink.");
  }
  if ((stat.mode & 0o077) !== 0) {
    throw new Error(`The admin password file must be mode 0600 or stricter: ${passwordFile}`);
  }
  try {
    password = fs.readFileSync(passwordFile, "utf8").replace(/\r?\n$/, "");
  } catch {
    throw new Error(`Cannot safely read the protected admin password file: ${passwordFile}`);
  }
  if (!password) throw new Error("The admin password file is empty.");
  return password;
}

async function decryptAdminKeystore(
  encryptedKeystore,
  password,
  adminAddress,
  mainAccountAddress,
  walletApi = loadWalletApi(),
) {
  const expectedAdmin = normalizeAddress(adminAddress, "ADMIN_WALLET");
  const mainAccount = normalizeAddress(mainAccountAddress, "MAIN_ACCOUNT");
  if (expectedAdmin === mainAccount) {
    throw new Error("ADMIN_WALLET matches MAIN_ACCOUNT. Refusing to export the block-signing account.");
  }
  if (!password) throw new Error("The admin keystore password is required.");

  let keystore;
  try {
    keystore = typeof encryptedKeystore === "string"
      ? JSON.parse(encryptedKeystore)
      : encryptedKeystore;
  } catch {
    throw new Error("The selected file is not valid Geth keystore JSON.");
  }
  const keystoreAddress = String(keystore.address || "").replace(/^0x/i, "").toLowerCase();
  if (keystore.version !== 3 || keystoreAddress !== expectedAdmin.slice(2)) {
    throw new Error("The selected keystore does not match ADMIN_WALLET in node.env.");
  }

  let wallet;
  try {
    wallet = await walletApi.fromEncryptedJson(JSON.stringify(keystore), password, () => {});
  } catch {
    throw new Error("Could not decrypt this admin keystore. Check the admin password and keystore file.");
  }
  if (String(wallet.address || "").toLowerCase() !== expectedAdmin) {
    throw new Error("The decrypted account does not match ADMIN_WALLET. Refusing to write a key.");
  }
  if (!/^0x[0-9a-f]{64}$/i.test(wallet.privateKey || "")) {
    throw new Error("The wallet library returned an invalid private key.");
  }
  return wallet.privateKey;
}

function isWithinDirectory(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function writePrivateKeyFile(outputPath, privateKey, projectRoot = PROJECT_ROOT) {
  if (!path.isAbsolute(outputPath)) {
    throw new Error("Use an absolute --out path, preferably inside a temporary RAM-backed directory such as /dev/shm.");
  }
  const realParent = fs.realpathSync(path.dirname(outputPath));
  const target = path.join(realParent, path.basename(outputPath));
  const realProjectRoot = fs.realpathSync(projectRoot);
  if (isWithinDirectory(realProjectRoot, target)) {
    throw new Error("Refusing to write a plaintext private key inside the project directory.");
  }
  if (!/^0x[0-9a-f]{64}$/i.test(privateKey || "")) {
    throw new Error("Refusing to write an invalid private key.");
  }

  let fd;
  let created = false;
  try {
    fd = fs.openSync(target, "wx", 0o600);
    created = true;
    fs.writeFileSync(fd, `${privateKey}\n`, "utf8");
    fs.fchmodSync(fd, 0o600);
    fs.fsyncSync(fd);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    if (created) {
      try {
        fs.unlinkSync(target);
      } catch {}
    }
    if (error && error.code === "EEXIST") {
      throw new Error(`Output file already exists; refusing to overwrite it: ${target}`);
    }
    throw new Error(`Could not securely write the private key file: ${target}`);
  }
  fs.closeSync(fd);
  return target;
}

function parseArgs(args) {
  const options = {
    config: process.env.GYDS_NODE_CONFIG || "/etc/gyds/node.env",
    keystoreDir: "",
    output: "",
    help: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${arg}.`);
    }
    if (arg === "--config") options.config = value;
    else if (arg === "--keystore-dir") options.keystoreDir = value;
    else if (arg === "--out") options.output = value;
    else throw new Error(`Unknown option: ${arg}`);
    index += 1;
  }
  if (!options.help && !options.output) {
    throw new Error("Specify a new temporary output file with --out.");
  }
  return options;
}

function printHelp() {
  console.log(`Export the configured GYDS admin wallet from its encrypted Geth keystore.

Usage:
  sudo npm run gyds:export-admin-key -- --out /dev/shm/gyds-admin-key.txt

Options:
  --config PATH        node.env path (default: /etc/gyds/node.env)
  --keystore-dir PATH  keystore directory (default: DATA_DIR/keystore from node.env)
  --out PATH           new absolute output path outside the project (required)

The command confirms the configured ADMIN_WALLET address, reads its protected
password file without printing it, and never exports MAIN_ACCOUNT.`);
}

async function run(options) {
  if (options.help) {
    printHelp();
    return;
  }
  if (typeof process.geteuid === "function" && process.geteuid() !== 0) {
    throw new Error("Run this command with sudo so it can read the root-only admin password file.");
  }
  if (!process.stdin.isTTY) {
    throw new Error("Run this command from an interactive terminal to confirm the admin address.");
  }
  const walletApi = loadWalletApi();
  const config = readNodeEnv(options.config);
  const adminAddress = normalizeAddress(config.ADMIN_WALLET, "ADMIN_WALLET");
  const mainAccount = normalizeAddress(config.MAIN_ACCOUNT, "MAIN_ACCOUNT");
  const dataDir = config.DATA_DIR || "/var/lib/gyds";
  const configDir = config.CONFIG_DIR || path.dirname(options.config);
  const keystoreDir = options.keystoreDir || path.join(dataDir, "keystore");
  const passwordFile = path.join(configDir, "admin-password.txt");
  const keystorePath = findAdminKeystore(keystoreDir, adminAddress, mainAccount);

  console.log(`Admin wallet: ${adminAddress}`);
  console.log("This writes only ADMIN_WALLET. The separate MAIN_ACCOUNT is blocked.");
  const readlineInterface = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const confirmation = await readlineInterface.question(
    "Type the full admin wallet address to confirm: ",
  );
  readlineInterface.close();
  if (confirmation.trim().toLowerCase() !== adminAddress) {
    throw new Error("Address confirmation did not match; no key was exported.");
  }

  let password = readAdminPassword(passwordFile);
  let privateKey;
  try {
    privateKey = await decryptAdminKeystore(
      fs.readFileSync(keystorePath, "utf8"),
      password,
      adminAddress,
      mainAccount,
      walletApi,
    );
  } finally {
    password = "";
  }

  const outputPath = writePrivateKeyFile(options.output, privateKey);
  privateKey = "";
  console.log(`Wrote the private key to ${outputPath} with mode 0600.`);
  console.log("Import it into your wallet, then delete the plaintext file immediately.");
  console.log("The password was not printed. Do not upload, email, or paste the key into chat or a website.");
}

if (require.main === module) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (options) {
    run(options).catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = {
  decryptAdminKeystore,
  findAdminKeystore,
  isWithinDirectory,
  normalizeAddress,
  parseArgs,
  parseNodeEnv,
  readAdminPassword,
  writePrivateKeyFile,
};
