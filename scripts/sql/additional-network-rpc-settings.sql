-- Run in pgAdmin on the explorer API database before deploying the API change.
-- The application stores editable network RPC records in system_settings;
-- this idempotently seeds the JSON setting without overwriting existing values.

CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by VARCHAR(42)
);

INSERT INTO system_settings (key, value, updated_at)
VALUES ('additional_network_rpc_settings', '[]', NOW())
ON CONFLICT (key) DO NOTHING;
