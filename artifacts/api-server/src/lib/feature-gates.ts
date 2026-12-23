import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { featureGatesTable } from "@workspace/db/schema";

export const DEFAULT_FEATURE_GATES = [
  { id: "block-explorer", name: "Block Explorer", description: "Allow non-admin users to browse blocks, transactions, and addresses." },
  { id: "token-explorer", name: "Token Explorer", description: "Allow non-admin users to browse token pages and balances." },
  { id: "token-deployment", name: "Token Deployment", description: "Allow token deployment tools for non-admin users." },
  { id: "wallet", name: "Wallet", description: "Allow non-admin users to access wallet tools." },
  { id: "programs", name: "Programs", description: "Allow non-admin users to browse programs." },
  { id: "supply", name: "Supply", description: "Allow non-admin users to view network supply data." },
  { id: "tx-inspector", name: "Transaction Inspector", description: "Allow non-admin users to use the transaction inspector." },
  { id: "simd-296", name: "SiMD-296", description: "Allow non-admin users to view the SiMD-296 protocol page." },
  { id: "swap", name: "Swap", description: "Allow non-admin users to access swap tools." },
  { id: "dashboard", name: "Dashboard", description: "Allow non-admin users to access their dashboard." },
  { id: "about-coins", name: "About Coins", description: "Allow non-admin users to view coin information." },
  { id: "market-data", name: "Market Data", description: "Allow non-admin users to access market data." },
  { id: "faucet", name: "Testnet Faucet", description: "Allow authenticated non-admin users to request Testnet faucet funds." },
] as const;

export type FeatureGateId = typeof DEFAULT_FEATURE_GATES[number]["id"];
export const FEATURE_GATE_IDS = new Set<string>(DEFAULT_FEATURE_GATES.map(({ id }) => id));

// Older deploy scripts created feature_gates without every column the Drizzle schema
// selects and inserts (notably updated_by), which made every gate query fail.
async function repairFeatureGateSchema() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS feature_gates (
      id VARCHAR(100) PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(42)
    )
  `);
  await db.execute(sql`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`);
  await db.execute(sql`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS status BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.execute(sql`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW()`);
  await db.execute(sql`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS updated_by VARCHAR(42)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS system_settings (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(42)
    )
  `);
}

// One-time migration: turn every gate on for existing deployments. Later admin
// toggles are preserved because the marker row prevents this from running again.
async function enableAllGatesOnce() {
  const result = await db.execute(sql`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES ('feature_gates_enabled_all_v1', 'true', NOW())
    ON CONFLICT (key) DO NOTHING
    RETURNING key
  `);
  if ((result.rowCount ?? 0) > 0) {
    await db.execute(sql`UPDATE feature_gates SET status = TRUE, updated_at = NOW()`);
  }
}

let schemaReady: Promise<void> | null = null;

export async function ensureFeatureGates() {
  schemaReady ??= (async () => {
    await repairFeatureGateSchema();
    await db.insert(featureGatesTable)
      .values(DEFAULT_FEATURE_GATES.map((gate) => ({ ...gate, status: true })))
      .onConflictDoNothing();
    await enableAllGatesOnce();
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  await schemaReady;
}
