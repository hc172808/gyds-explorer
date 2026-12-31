#!/usr/bin/env node
// ============================================================
// GYDS Block Indexer
// ============================================================
// Polls the GYDS RPC node, fetches new blocks + transactions,
// and stores them in PostgreSQL for fast explorer queries.
//
// Configuration (read from ../.env or environment):
//   RPC_URL       — primary RPC endpoint
//   RPC_URL_2     — secondary RPC endpoint (fallback)
//   DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD
//   POLL_INTERVAL — seconds between polls (default: 5)
//   BATCH_SIZE    — blocks to fetch per cycle (default: 10)
//
// Usage:
//   node indexer.js          (production, via PM2)
//   node --watch indexer.js  (development)
// ============================================================

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
const { Pool } = require("pg");
const {
  normalizeRpcUrl,
  assertExpectedChainId,
  advanceIndexedBlock,
  decodeTransferLog,
  withTransaction,
} = require("./helpers");

// ---- Config -----------------------------------------------
const EXPECTED_CHAIN_ID = BigInt(
  process.env.GYDS_MAINNET_CHAIN_ID || process.env.GYDS_CHAIN_ID || process.env.VITE_CHAIN_ID || "198282",
);
const ENV_RPC_ENDPOINTS = [
  process.env.GYDS_REMOTE_RPC_URL,
  process.env.RPC_URL,
  process.env.VITE_RPC_URL,
  process.env.GYDS_REMOTE_RPC_URL_2,
  process.env.RPC_URL_2,
  process.env.BOOSTNODE_RPC_URL,
  process.env.VITE_BOOSTNODE_RPC_URL,
  process.env.VITE_RPC_URL_2,
].map(normalizeRpcUrl).filter(Boolean);
const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL || "5", 10) * 1000;
const BATCH_SIZE    = parseInt(process.env.BATCH_SIZE    || "10", 10);
const TRANSFER_BATCH_SIZE = Math.max(1, parseInt(process.env.TRANSFER_BATCH_SIZE || "1000", 10));
const TRANSFER_CHUNKS_PER_POLL = Math.max(1, parseInt(process.env.TRANSFER_CHUNKS_PER_POLL || "5", 10));
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const pool = new Pool({
  ...(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432"),
    database: process.env.DB_NAME || "gyds_explorer",
    user: process.env.DB_USER || "gyds_admin",
    password: process.env.DB_PASSWORD,
  }),
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// ---- Logging -----------------------------------------------
const ts  = () => new Date().toISOString();
const log  = (...a) => console.log( `[${ts()}] [INFO] `, ...a);
const warn = (...a) => console.warn( `[${ts()}] [WARN] `, ...a);
const err  = (...a) => console.error(`[${ts()}] [ERROR]`, ...a);

// ---- State -------------------------------------------------
let rpcEndpoints = [...new Set(ENV_RPC_ENDPOINTS)];
let activeRpc = rpcEndpoints[0] || "";
let lastIndexedBlock = 0;
let isRunning = false;
let nextRpcCatalogWarningAt = 0;
let nextNoRpcWarningAt = 0;
const verifiedChainEndpoints = new Map();

function displayRpcHost(rpcUrl) {
  try {
    return new URL(rpcUrl).host;
  } catch {
    return "unconfigured RPC";
  }
}

async function refreshRpcEndpoints() {
  let databaseEndpoints = [];
  try {
    const { rows } = await pool.query(`
      SELECT name, rpc_url
      FROM network_nodes
      WHERE is_active = TRUE
        AND type IN ('main', 'full', 'lite', 'rpc', 'boost')
      ORDER BY CASE name
        WHEN 'Explorer Primary RPC' THEN 0
        WHEN 'Explorer Boost Node' THEN 1
        ELSE 2
      END, id ASC
    `);
    databaseEndpoints = rows.map((row) => normalizeRpcUrl(row.rpc_url)).filter(Boolean);
  } catch (error) {
    const now = Date.now();
    if (now >= nextRpcCatalogWarningAt) {
      warn(`Could not read dashboard RPC settings; using .env endpoints: ${error.message}`);
      nextRpcCatalogWarningAt = now + 60_000;
    }
  }

  rpcEndpoints = [...new Set([...databaseEndpoints, ...ENV_RPC_ENDPOINTS])];
  if (!rpcEndpoints.includes(activeRpc)) activeRpc = rpcEndpoints[0] || "";
  for (const endpoint of verifiedChainEndpoints.keys()) {
    if (!rpcEndpoints.includes(endpoint)) verifiedChainEndpoints.delete(endpoint);
  }
  return rpcEndpoints;
}

// ---- RPC helpers -------------------------------------------
async function rpcCall(method, params = []) {
  const body = JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 });
  const tryFetch = async (url, requestBody = body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestBody,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
    return json.result;
  };

  const candidates = [...new Set([activeRpc, ...rpcEndpoints].filter(Boolean))];
  if (candidates.length === 0) {
    throw new Error("No absolute Mainnet RPC URL is configured. Set one in the admin dashboard or .env.");
  }

  let lastError;
  for (const endpoint of candidates) {
    try {
      const verifiedUntil = verifiedChainEndpoints.get(endpoint) || 0;
      if (verifiedUntil <= Date.now()) {
        const chainHex = await tryFetch(
          endpoint,
          JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId", params: [], id: 1 }),
        );
        assertExpectedChainId(chainHex, EXPECTED_CHAIN_ID);
        verifiedChainEndpoints.set(endpoint, Date.now() + 60_000);
      }

      const result = method === "eth_chainId"
        ? `0x${EXPECTED_CHAIN_ID.toString(16)}`
        : await tryFetch(endpoint);
      if (activeRpc !== endpoint) {
        log(`Using Mainnet RPC ${displayRpcHost(endpoint)}`);
      }
      activeRpc = endpoint;
      return result;
    } catch (error) {
      lastError = error;
      warn(`RPC request failed on ${displayRpcHost(endpoint)}: ${error.message}`);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All configured Mainnet RPC endpoints failed.");
}

function hexToNumber(hex) {
  if (!hex) return null;
  return parseInt(hex, 16);
}

function hexToBigint(hex) {
  if (!hex) return null;
  return BigInt(hex).toString();
}

// ---- Database helpers --------------------------------------
async function getLastIndexedBlock() {
  try {
    const res = await pool.query("SELECT MAX(number) AS max FROM blocks");
    return res.rows[0].max ? parseInt(res.rows[0].max) : 0;
  } catch {
    return 0;
  }
}

async function upsertBlock(b, queryable = pool) {
  await queryable.query(
    `INSERT INTO blocks
       (number, hash, parent_hash, timestamp, miner, gas_used, gas_limit, transaction_count, size, extra_data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (number) DO UPDATE SET
       hash              = EXCLUDED.hash,
       parent_hash       = EXCLUDED.parent_hash,
       timestamp         = EXCLUDED.timestamp,
       miner             = EXCLUDED.miner,
       gas_used          = EXCLUDED.gas_used,
       gas_limit         = EXCLUDED.gas_limit,
       transaction_count = EXCLUDED.transaction_count,
       size              = EXCLUDED.size,
       extra_data        = EXCLUDED.extra_data`,
    [
      hexToNumber(b.number),
      b.hash,
      b.parentHash,
      hexToNumber(b.timestamp),
      b.miner ? b.miner.toLowerCase() : null,
      hexToNumber(b.gasUsed),
      hexToNumber(b.gasLimit),
      b.transactions ? b.transactions.length : 0,
      hexToNumber(b.size),
      b.extraData || null,
    ]
  );
}

async function upsertTransaction(tx, blockNumber, queryable = pool) {
  await queryable.query(
    `INSERT INTO transactions
       (hash, block_number, from_address, to_address, value, gas, gas_price, input, nonce, transaction_index, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (hash) DO UPDATE SET
       block_number      = EXCLUDED.block_number,
       from_address      = EXCLUDED.from_address,
       to_address        = EXCLUDED.to_address,
       value             = EXCLUDED.value,
       gas               = EXCLUDED.gas,
       gas_price         = EXCLUDED.gas_price,
       nonce             = EXCLUDED.nonce,
       transaction_index = EXCLUDED.transaction_index`,
    [
      tx.hash,
      blockNumber,
      tx.from ? tx.from.toLowerCase() : null,
      tx.to   ? tx.to.toLowerCase()   : null,
      hexToBigint(tx.value),
      hexToNumber(tx.gas),
      hexToBigint(tx.gasPrice),
      tx.input || "0x",
      hexToNumber(tx.nonce),
      hexToNumber(tx.transactionIndex),
      null,
    ]
  );
}

async function upsertAddress(address, queryable = pool) {
  if (!address) return;
  const addr = address.toLowerCase();
  await queryable.query(
    `INSERT INTO addresses (address, last_seen, updated_at)
     VALUES ($1, NOW(), NOW())
     ON CONFLICT (address) DO UPDATE SET
       last_seen         = NOW(),
       updated_at        = NOW(),
       transaction_count = addresses.transaction_count + 1`,
    [addr]
  );
}

async function recordNetworkStats(blockNumber, gasPrice) {
  await pool.query(
    `INSERT INTO network_stats (block_height, gas_price, recorded_at)
     VALUES ($1, $2, NOW())`,
    [blockNumber, gasPrice ? hexToBigint(gasPrice) : null]
  );
}

async function ensureTransferIndexSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS token_transfers (
      chain_id BIGINT NOT NULL,
      token_address VARCHAR(42) NOT NULL,
      transaction_hash VARCHAR(66) NOT NULL,
      log_index INTEGER NOT NULL,
      block_number BIGINT NOT NULL,
      transaction_index INTEGER NOT NULL,
      from_address VARCHAR(42) NOT NULL,
      to_address VARCHAR(42) NOT NULL,
      amount NUMERIC(78, 0) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (chain_id, transaction_hash, log_index)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_token_transfers_asset_block
    ON token_transfers (chain_id, token_address, block_number DESC, log_index DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_token_transfers_from
    ON token_transfers (chain_id, from_address, block_number DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_token_transfers_to
    ON token_transfers (chain_id, to_address, block_number DESC)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS token_transfer_index_state (
    chain_id BIGINT PRIMARY KEY,
    indexed_through BIGINT NOT NULL DEFAULT -1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`INSERT INTO token_transfer_index_state (chain_id, indexed_through)
    VALUES ($1, -1) ON CONFLICT (chain_id) DO NOTHING`, [EXPECTED_CHAIN_ID.toString()]);
}

async function getTransferIndexCursor() {
  const { rows } = await pool.query(
    "SELECT indexed_through FROM token_transfer_index_state WHERE chain_id = $1",
    [EXPECTED_CHAIN_ID.toString()],
  );
  return Number(rows[0]?.indexed_through ?? -1);
}

async function indexTransferRange(fromBlock, toBlock) {
  const logs = await rpcCall("eth_getLogs", [{
    fromBlock: `0x${fromBlock.toString(16)}`,
    toBlock: `0x${toBlock.toString(16)}`,
    topics: [TRANSFER_TOPIC],
  }]);
  if (!Array.isArray(logs)) throw new Error("RPC did not return an array of transfer logs.");
  const transfers = logs.map(decodeTransferLog).filter(Boolean);
  await withTransaction(pool, async (client) => {
    for (const transfer of transfers) {
      await client.query(
        `INSERT INTO token_transfers
          (chain_id, token_address, transaction_hash, log_index, block_number, transaction_index, from_address, to_address, amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (chain_id, transaction_hash, log_index) DO UPDATE SET
          token_address = EXCLUDED.token_address, block_number = EXCLUDED.block_number,
          transaction_index = EXCLUDED.transaction_index, from_address = EXCLUDED.from_address,
          to_address = EXCLUDED.to_address, amount = EXCLUDED.amount`,
        [EXPECTED_CHAIN_ID.toString(), transfer.tokenAddress, transfer.transactionHash, transfer.logIndex,
          transfer.blockNumber, transfer.transactionIndex, transfer.fromAddress, transfer.toAddress, transfer.amount],
      );
    }
    await client.query(
      `UPDATE token_transfer_index_state SET indexed_through = $1, updated_at = NOW() WHERE chain_id = $2`,
      [toBlock, EXPECTED_CHAIN_ID.toString()],
    );
  });
  return transfers.length;
}

async function indexTransferHistory(latestBlock) {
  let cursor = await getTransferIndexCursor();
  for (let chunk = 0; chunk < TRANSFER_CHUNKS_PER_POLL && cursor < latestBlock; chunk += 1) {
    const fromBlock = cursor + 1;
    let batchSize = Math.min(TRANSFER_BATCH_SIZE, latestBlock - cursor);
    let indexed = false;
    while (batchSize >= 1 && !indexed) {
      const toBlock = Math.min(fromBlock + batchSize - 1, latestBlock);
      try {
        const count = await indexTransferRange(fromBlock, toBlock);
        cursor = toBlock;
        log(`Indexed ${count} token transfer event(s) through block ${cursor}.`);
        indexed = true;
      } catch (error) {
        if (batchSize === 1) throw error;
        batchSize = Math.max(1, Math.floor(batchSize / 2));
        warn(`Transfer log range failed; retrying blocks ${fromBlock} with smaller range (${batchSize}): ${error.message}`);
      }
    }
  }
}

// ---- Block indexing ----------------------------------------
async function indexBlock(blockNumber) {
  const hexNum = "0x" + blockNumber.toString(16);

  const block = await rpcCall("eth_getBlockByNumber", [hexNum, true]);
  if (!block) {
    throw new Error(`Block ${blockNumber} was not returned by the RPC.`);
  }

  const txs = Array.isArray(block.transactions) ? block.transactions : [];
  const num = hexToNumber(block.number);
  await withTransaction(pool, async (client) => {
    // The block row must exist first: transactions.block_number references it.
    await upsertBlock(block, client);
    for (const tx of txs) {
      if (typeof tx === "string") continue; // hash-only mode
      await upsertTransaction(tx, num, client);
      await upsertAddress(tx.from, client);
      if (tx.to) await upsertAddress(tx.to, client);
    }
  });
}

// ---- Main poll loop ----------------------------------------
async function pollOnce() {
  if (isRunning) return;
  isRunning = true;

  try {
    await refreshRpcEndpoints();
    if (rpcEndpoints.length === 0) {
      const now = Date.now();
      if (now >= nextNoRpcWarningAt) {
        warn("No absolute Mainnet RPC URL is configured. Set one in Admin → Nodes or the API server's .env.");
        nextNoRpcWarningAt = now + 60_000;
      }
      return;
    }
    const chainHex = await rpcCall("eth_chainId");
    assertExpectedChainId(chainHex, EXPECTED_CHAIN_ID);
    const latestBlock = hexToNumber(await rpcCall("eth_blockNumber"));

    if (lastIndexedBlock === 0) {
      lastIndexedBlock = await getLastIndexedBlock();
      log(`Resuming from block ${lastIndexedBlock}. Chain head: ${latestBlock}.`);
    }

    if (latestBlock > lastIndexedBlock) {
      const from = lastIndexedBlock + 1;
      const to = Math.min(from + BATCH_SIZE - 1, latestBlock);
      log(`Indexing blocks ${from} → ${to} (chain head: ${latestBlock})`);
      for (let number = from; number <= to; number += 1) {
        try {
          await indexBlock(number);
          lastIndexedBlock = advanceIndexedBlock(lastIndexedBlock, number);
        } catch (error) {
          err(`Failed to index block ${number}: ${error.message}`);
          break;
        }
      }
    }

    await indexTransferHistory(latestBlock);

    if (lastIndexedBlock > 0 && lastIndexedBlock % 10 === 0) {
      try {
        await recordNetworkStats(lastIndexedBlock, await rpcCall("eth_gasPrice"));
      } catch { /* non-fatal */ }
    }
    const transferCursor = await getTransferIndexCursor();
    const blocksBehind = latestBlock - lastIndexedBlock;
    const transferBlocksBehind = latestBlock - transferCursor;
    log(`Block index: ${blocksBehind <= 0 ? "caught up" : `${blocksBehind} behind`}; token transfers indexed through ${transferCursor} (${Math.max(0, transferBlocksBehind)} behind).`);
  } catch (error) {
    err(`Poll error: ${error.message}`);
  } finally {
    isRunning = false;
  }
}

// ---- Startup -----------------------------------------------
async function main() {
  log("GYDS Block Indexer starting...");
  log(`  Poll interval: ${POLL_INTERVAL / 1000}s`);
  log(`  Batch size:    ${BATCH_SIZE} blocks`);

  // Test DB connection
  try {
    await pool.query("SELECT NOW()");
    await ensureTransferIndexSchema();
    log("PostgreSQL connected; token transfer index schema is ready.");
  } catch (e) {
    err("Failed to connect to PostgreSQL:", e.message);
    process.exit(1);
  }

  // Test RPC
  try {
    await refreshRpcEndpoints();
    if (rpcEndpoints.length === 0) {
      throw new Error("No absolute Mainnet RPC URL is configured.");
    }
    log(`Configured Mainnet RPC hosts: ${rpcEndpoints.map(displayRpcHost).join(", ")}`);
    const chainHex = await rpcCall("eth_chainId");
    assertExpectedChainId(chainHex, EXPECTED_CHAIN_ID);
    const block = await rpcCall("eth_blockNumber");
    log(`RPC connected. Chain head: ${hexToNumber(block)}`);
  } catch (e) {
    err("Failed to connect to RPC:", e.message);
    err("Indexing will remain idle until a reachable chain-198282 RPC is configured.");
  }

  // Run immediately then on interval
  await pollOnce();
  setInterval(pollOnce, POLL_INTERVAL);
}

process.on("SIGTERM", async () => {
  log("Received SIGTERM — shutting down gracefully...");
  await pool.end();
  process.exit(0);
});

process.on("SIGINT", async () => {
  log("Received SIGINT — shutting down gracefully...");
  await pool.end();
  process.exit(0);
});

main().catch((e) => {
  err("Fatal startup error:", e.message);
  process.exit(1);
});
