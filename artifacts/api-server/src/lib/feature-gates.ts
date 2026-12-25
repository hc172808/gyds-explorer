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

// Columns older deploy scripts may have left out (notably updated_by).
const FEATURE_GATE_COLUMNS: Record<string, string> = {
  description: "TEXT NOT NULL DEFAULT ''",
  status: "BOOLEAN NOT NULL DEFAULT FALSE",
  updated_at: "TIMESTAMP NOT NULL DEFAULT NOW()",
  updated_by: "VARCHAR(42)",
};

const OWNERSHIP_HINT =
  "The API's database user must own this table. On the server run: sudo bash scripts/fix-db-ownership.sh && pm2 restart gyds-api";

async function columnsOf(table: string): Promise<Set<string>> {
  const result = await db.execute(sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
  `);
  return new Set(result.rows.map((row) => String((row as { column_name: unknown }).column_name)));
}

async function runSchemaChange(statement: ReturnType<typeof sql>, what: string) {
  try {
    await db.execute(statement);
  } catch (err) {
    throw new Error(`Could not ${what}. ${OWNERSHIP_HINT}`, { cause: err });
  }
}

// Only change the schema when something is actually missing. Setup scripts that
// run as the postgres superuser leave tables the API user can read and write but
// not ALTER, so running ALTER unconditionally made every feature request fail.
async function repairFeatureGateSchema() {
  const gateColumns = await columnsOf("feature_gates");
  if (gateColumns.size === 0) {
    await runSchemaChange(sql`
      CREATE TABLE IF NOT EXISTS feature_gates (
        id VARCHAR(100) PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_by VARCHAR(42)
      )
    `, "create the feature_gates table");
  } else {
    for (const [column, definition] of Object.entries(FEATURE_GATE_COLUMNS)) {
      if (gateColumns.has(column)) continue;
      await runSchemaChange(
        sql.raw(`ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS ${column} ${definition}`),
        `add the ${column} column to feature_gates`,
      );
    }
  }

  const settingsColumns = await columnsOf("system_settings");
  if (settingsColumns.size === 0) {
    await runSchemaChange(sql`
      CREATE TABLE IF NOT EXISTS system_settings (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by VARCHAR(42)
      )
    `, "create the system_settings table");
  }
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
