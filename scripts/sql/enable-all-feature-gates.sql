-- Enable every explorer feature gate. Administrators can disable individual
-- gates afterwards from Admin -> Feature Gates without this script rerunning.
INSERT INTO feature_gates (id, name, description, status, updated_at)
VALUES
  ('block-explorer', 'Block Explorer', 'Allow non-admin users to browse blocks, transactions, and addresses.', TRUE, NOW()),
  ('token-explorer', 'Token Explorer', 'Allow non-admin users to browse token pages and balances.', TRUE, NOW()),
  ('token-deployment', 'Token Deployment', 'Allow token deployment tools for non-admin users.', TRUE, NOW()),
  ('wallet', 'Wallet', 'Allow non-admin users to access wallet tools.', TRUE, NOW()),
  ('programs', 'Programs', 'Allow non-admin users to browse programs.', TRUE, NOW()),
  ('supply', 'Supply', 'Allow non-admin users to view network supply data.', TRUE, NOW()),
  ('tx-inspector', 'Transaction Inspector', 'Allow non-admin users to use the transaction inspector.', TRUE, NOW()),
  ('simd-296', 'SiMD-296', 'Allow non-admin users to view the SiMD-296 protocol page.', TRUE, NOW()),
  ('swap', 'Swap', 'Allow non-admin users to access swap tools.', TRUE, NOW()),
  ('dashboard', 'Dashboard', 'Allow non-admin users to access their dashboard.', TRUE, NOW()),
  ('about-coins', 'About Coins', 'Allow non-admin users to view coin information.', TRUE, NOW()),
  ('market-data', 'Market Data', 'Allow non-admin users to access market data.', TRUE, NOW()),
  ('faucet', 'Testnet Faucet', 'Allow authenticated non-admin users to request Testnet faucet funds.', TRUE, NOW())
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  status = TRUE,
  updated_at = NOW();
