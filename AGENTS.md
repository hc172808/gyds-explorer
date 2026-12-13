# Project conventions
- The Go blockchain uses centralized integer denomination constants for genesis, rewards, and API metadata; do not rescale existing stored balances when changing display metadata.
- Keep explorer RPC upstreams in the existing PostgreSQL node catalog, managed through authenticated runtime node settings; browser requests use the API proxy so saved changes apply without rebuilding.
- Run the root production build directly through Vite and emit workspace-root dist; recursive workspace scripts can break Bun builds.
- Resolve the Tailwind configuration explicitly in Vite and resolve content globs relative to that configuration; builds launched from the workspace root must retain explorer theme tokens and utilities.
- The development API proxy defaults to the hosted service; API_SERVER_URL or API_PROXY_TARGET selects a local self-hosted API without proxying back into Vite itself.
- Disable automatic batching for explorer ethers RPC reads to support deployed single-request RPC services; the API proxy accepts bounded batches for wallet extensions and never forwards to itself.
- Switch to an existing wallet network before attempting to add it; only an unknown-chain error permits network creation, so generic node failures cannot trigger duplicate imports.
- Store wallet-facing public RPC URLs per network in the existing system settings table, separate from private node upstreams; all wallet import paths read these settings to avoid stale or localhost imports.