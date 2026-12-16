# Project conventions
- The Go blockchain uses centralized integer denomination constants for genesis, rewards, and API metadata; do not rescale existing stored balances when changing display metadata.
- Keep explorer RPC upstreams in the existing PostgreSQL node catalog, managed through authenticated runtime node settings; browser requests use the API proxy so saved changes apply without rebuilding.
- Run the root production build directly through Vite and emit workspace-root dist; recursive workspace scripts can break Bun builds.
- Resolve the Tailwind configuration explicitly in Vite and resolve content globs relative to that configuration; builds launched from the workspace root must retain explorer theme tokens and utilities.
- The development API proxy defaults to the hosted service; API_SERVER_URL or API_PROXY_TARGET selects a local self-hosted API without proxying back into Vite itself.
- Disable automatic batching for explorer ethers RPC reads to support deployed single-request RPC services; the API proxy accepts bounded batches for wallet extensions and never forwards to itself.
- Switch to an existing wallet network before attempting to add it; only an unknown-chain error permits network creation, so generic node failures cannot trigger duplicate imports.
- Store wallet-facing public RPC URLs per network in the existing system settings table, separate from private node upstreams; all wallet import paths read these settings to avoid stale or localhost imports.
- Keep token details RPC reads in a shared tokenDetails module with chain validation, integer amounts and optional metadata; never infer market or holder analytics from incomplete recent logs.
- Reserve /tokens/:contractAddress for asset details and /token-balances/:address for wallet balance lookups so token and wallet addresses cannot be confused.

- Keep the collateral-backed GYD protocol isolated under contracts/gyd; use six-decimal GYD and USD-18 integer reserve math so existing token deployments and native GYDS remain unchanged.
- Use OpenZeppelin primitives and an immutable contract-only GYD minter; administrators must not gain token minting authority, and protocol rollout stays local until controller enforcement and independent review exist.
