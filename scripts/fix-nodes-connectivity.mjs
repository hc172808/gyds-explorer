#!/usr/bin/env node
// Repairs GYDS Explorer node status and wallet reachability on a deployed server.
// Run through ./fix-nodes-connectivity.sh (handles restart and verification).

import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const KNOWN_GYDS_CHAIN_IDS = [198282, 198281];
const RPC_TIMEOUT_MS = 6000;
const FEATURE_GATES = [
  ["block-explorer", "Block Explorer", "Allow non-admin users to browse blocks, transactions, and addresses."],
  ["token-explorer", "Token Explorer", "Allow non-admin users to browse token pages and balances."],
  ["token-deployment", "Token Deployment", "Allow token deployment tools for non-admin users."],
  ["wallet", "Wallet", "Allow non-admin users to access wallet tools."],
  ["programs", "Programs", "Allow non-admin users to browse programs."],
  ["supply", "Supply", "Allow non-admin users to view network supply data."],
  ["tx-inspector", "Transaction Inspector", "Allow non-admin users to use the transaction inspector."],
  ["simd-296", "SiMD-296", "Allow non-admin users to view the SiMD-296 protocol page."],
  ["swap", "Swap", "Allow non-admin users to access swap tools."],
  ["dashboard", "Dashboard", "Allow non-admin users to access their dashboard."],
  ["about-coins", "About Coins", "Allow non-admin users to view coin information."],
  ["market-data", "Market Data", "Allow non-admin users to access market data."],
  ["faucet", "Testnet Faucet", "Allow authenticated non-admin users to request Testnet faucet funds."],
];

function parseArgs(argv) {
  const args = {
    appDir: process.env.APP_DIR || "/var/www/gyds-explorer",
    url: "",
    featuresOnly: false,
    nodesOnly: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--app-dir" && argv[index + 1]) args.appDir = argv[++index];
    else if (arg === "--url" && argv[index + 1]) args.url = argv[++index];
    else if (arg === "--features-only") args.featuresOnly = true;
    else if (arg === "--nodes-only") args.nodesOnly = true;
  }
  return args;
}

function loadDotEnv(filePath) {
  const values = {};
  let content = "";
  try {
    content = readFileSync(filePath, "utf8");
  } catch {
    return values;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function loadPg(appDir) {
  const candidates = [
    path.join(appDir, "package.json"),
    path.join(appDir, "artifacts", "api-server", "package.json"),
    import.meta.url,
  ];
  for (const candidate of candidates) {
    try {
      const req = createRequire(candidate.startsWith("file:") ? candidate : pathToFileURL(candidate));
      return req("pg");
    } catch {
      // Try the next dependency location.
    }
  }
  throw new Error(`Could not load the 'pg' package from ${appDir}. Run npm install in ${appDir}.`);
}

function configuredChainIds(env) {
  const configured = Number(env.GYDS_CHAIN_ID || env.CHAIN_ID || env.REPLIT_CHAIN_ID);
  return Number.isSafeInteger(configured) && configured > 0 ? [configured] : [...KNOWN_GYDS_CHAIN_IDS];
}

async function rpcRequest(rpcUrl, method) {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method, params: [], id: 1 }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (payload?.error) throw new Error(payload.error.message || `${method} failed`);
  return payload?.result;
}

async function probeNode(rpcUrl, supportedChains) {
  let parsed;
  try {
    parsed = new URL(rpcUrl);
  } catch {
    return { connected: false, chainId: null, blockNumber: null, peerCount: null, error: "Invalid RPC URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { connected: false, chainId: null, blockNumber: null, peerCount: null, error: "RPC URL must be HTTP(S)" };
  }
  try {
    const [chainResult, blockResult, peerResult] = await Promise.allSettled([
      rpcRequest(rpcUrl, "eth_chainId"),
      rpcRequest(rpcUrl, "eth_blockNumber"),
      rpcRequest(rpcUrl, "net_peerCount"),
    ]);
    const chainId = chainResult.status === "fulfilled" && typeof chainResult.value === "string"
      ? Number.parseInt(chainResult.value, 16)
      : null;
    const blockNumber = blockResult.status === "fulfilled" && typeof blockResult.value === "string"
      ? Number.parseInt(blockResult.value, 16)
      : null;
    const peerCount = peerResult.status === "fulfilled" && typeof peerResult.value === "string"
      ? Number.parseInt(peerResult.value, 16)
      : null;
    if (chainId === null) {
      const reason = chainResult.status === "rejected" && chainResult.reason instanceof Error
        ? chainResult.reason.message
        : "RPC did not return a chain ID";
      return { connected: false, chainId, blockNumber, peerCount, error: reason };
    }
    if (!supportedChains.includes(chainId)) {
      return {
        connected: false,
        chainId,
        blockNumber,
        peerCount,
        error: `Wrong chain ID ${chainId}; expected ${supportedChains.join(" or ")}`,
      };
    }
    if (blockNumber === null) {
      return { connected: false, chainId, blockNumber, peerCount, error: "RPC did not return a block number" };
    }
    return { connected: true, chainId, blockNumber, peerCount, error: null };
  } catch (error) {
    return {
      connected: false,
      chainId: null,
      blockNumber: null,
      peerCount: null,
      error: error instanceof Error ? error.message : "RPC connection failed",
    };
  }
}

function resolvePublicBase(rawValue) {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  let pathname = url.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/api/rpc")) pathname = pathname.slice(0, -"/api/rpc".length);
  else if (pathname.endsWith("/api")) pathname = pathname.slice(0, -"/api".length);
  return `${url.protocol}//${url.host}${pathname}`;
}

function isWalletSafePublicUrl(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol === "https:") return { safe: true, warning: null };
  if (url.protocol !== "http:") return { safe: false, warning: "Wallet RPC URL must be HTTP(S)." };
  const host = url.hostname.toLowerCase();
  const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || isIpv4) {
    return { safe: true, warning: null };
  }
  return {
    safe: false,
    warning: "Wallets on browser extensions require HTTPS for domain names. Enable HTTPS (Certbot) or use the server IP address.",
  };
}

function chainUrl(baseUrl, network) {
  return `${baseUrl}/api/rpc?network=${network}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const appDir = path.resolve(args.appDir);
  const env = { ...loadDotEnv(path.join(appDir, ".env")), ...process.env };
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(`DATABASE_URL is missing. Check ${path.join(appDir, ".env")}.`);
  }

  const { Pool } = loadPg(appDir);
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS feature_gates (
        id VARCHAR(100) PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_by VARCHAR(42)
      )
    `);
    await pool.query(`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`);
    await pool.query(`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS status BOOLEAN NOT NULL DEFAULT TRUE`);
    await pool.query(`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW()`);
    await pool.query(`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS updated_by VARCHAR(42)`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by VARCHAR(42)
      )
    `);
    await pool.query(`
      DO $$ BEGIN
        CREATE TYPE network_node_type AS ENUM ('main', 'full', 'lite', 'rpc', 'boost', 'validator', 'boot');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$
    `);
    await pool.query(`
      DO $$ BEGIN
        CREATE TYPE network_node_status AS ENUM ('connected', 'disconnected');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS network_nodes (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        type network_node_type NOT NULL DEFAULT 'full',
        rpc_url VARCHAR(2048) NOT NULL,
        enode TEXT,
        status network_node_status NOT NULL DEFAULT 'disconnected',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    if (!args.nodesOnly) {
      for (const [id, name, description] of FEATURE_GATES) {
        await pool.query(
          `INSERT INTO feature_gates (id, name, description, status, updated_at)
           VALUES ($1, $2, $3, TRUE, NOW())
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             status = TRUE,
             updated_at = NOW()`,
          [id, name, description],
        );
      }
      console.log(`[features] Enabled all ${FEATURE_GATES.length} feature gates. Admins can disable individual gates later.`);
    }

    if (!args.featuresOnly) {
      const supportedChains = configuredChainIds(env);
      const { rows: nodes } = await pool.query(
        `SELECT id, name, type, rpc_url, status, is_active FROM network_nodes ORDER BY id`,
      );
      const healthyChains = new Set();
      let connectedCount = 0;
      if (nodes.length === 0) {
        console.log("[nodes] No nodes are configured in Admin -> Nodes.");
      }
      for (const node of nodes) {
        const result = await probeNode(node.rpc_url, supportedChains);
        const nextStatus = node.is_active && result.connected ? "connected" : "disconnected";
        if (nextStatus === "connected") {
          connectedCount += 1;
          healthyChains.add(result.chainId);
        }
        if (node.status !== nextStatus) {
          await pool.query(
            `UPDATE network_nodes SET status = $1, updated_at = NOW() WHERE id = $2`,
            [nextStatus, node.id],
          );
        }
        const detail = result.connected
          ? `chain ${result.chainId}, block ${result.blockNumber}, peers ${result.peerCount ?? "?"}`
          : `${node.is_active ? "" : "disabled; "}${result.error || "unreachable"}`;
        console.log(`[nodes] #${node.id} ${node.name} (${node.type}) ${node.rpc_url} -> ${nextStatus.toUpperCase()} (${detail})`);
      }
      console.log(`[nodes] ${connectedCount}/${nodes.length} active node(s) responding on a supported GYDS chain.`);

      const existing = await pool.query(
        `SELECT key, value FROM system_settings WHERE key IN ('wallet_rpc_mainnet', 'wallet_rpc_testnet')`,
      );
      const currentSettings = new Map(existing.rows.map((row) => [row.key, row.value]));

      const urlCandidates = [
        args.url,
        env.PUBLIC_WALLET_RPC_URL,
        env.VITE_PUBLIC_WALLET_RPC_URL,
        env.GYDS_PUBLIC_URL,
        env.VITE_BASE_URL,
        env.VITE_EXPLORER_URL,
        env.EXPLORER_URL,
        env.DOMAIN ? `https://${env.DOMAIN}` : "",
      ];
      let baseUrl = null;
      for (const candidate of urlCandidates) {
        baseUrl = resolvePublicBase(candidate);
        if (baseUrl) break;
      }

      if (!baseUrl) {
        console.warn("[wallet] Could not detect this server's public URL. Re-run with: sudo ./fix-nodes-connectivity.sh --url https://your-domain");
      } else {
        const safety = isWalletSafePublicUrl(baseUrl);
        if (safety.warning) console.warn(`[wallet] ${safety.warning}`);
        for (const [network, expectedChain] of [["mainnet", 198282], ["testnet", 198281]]) {
          if (!healthyChains.has(expectedChain)) {
            console.log(`[wallet] Skipped ${network}: no healthy active node on chain ${expectedChain} yet.`);
            continue;
          }
          if (!safety.safe) {
            console.log(`[wallet] Skipped ${network}: ${safety.warning}`);
            continue;
          }
          const rpcUrls = [chainUrl(baseUrl, network)];
          await pool.query(
            `INSERT INTO system_settings (key, value, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [`wallet_rpc_${network}`, JSON.stringify(rpcUrls)],
          );
          const previous = currentSettings.get(`wallet_rpc_${network}`);
          console.log(`[wallet] ${network} wallet RPC set to ${rpcUrls[0]}` +
            (previous && previous !== JSON.stringify(rpcUrls) ? ` (was ${previous})` : ""));
        }
      }
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`[error] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
