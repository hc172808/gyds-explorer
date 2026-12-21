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
