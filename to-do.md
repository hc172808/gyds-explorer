# GYDSchain token details — implementation steps

Requested 2026-12-15. This checklist complements the existing `todo.md` and `roadmap.md`; it does not replace earlier deployment tasks.

## 1. Inspect and preserve the existing explorer
- [x] Review token balances, coin settings, network/RPC helpers, wallets, transaction routes, and PostgreSQL indexer.
- [x] Identify the route conflict: `/tokens/:address` currently looks up a wallet rather than a token contract.
- [x] Confirm available data: published coin settings and ERC-20 RPC reads. The maintained indexer indexes blocks/transactions but does not provide token transfer/holder analytics; no token market-data provider is integrated.
- [x] Preserve wallet lookups under `/token-balances/:address`; use `/tokens/:contractAddress` for token details and `/tokens` for the asset list.

## 2. Dynamic overview and contract reads
- [x] Link listed assets to details; represent native GYDS separately with no invented contract address. GYD/TGYD catalog pages remain informational until a verified contract address is configured.
- [x] Read deployed ERC-20 name, symbol, decimals, total supply, and optional owner/pause state from the selected network; validate chain ID and deployed bytecode. Unit tests cover these reads; live Mainnet verification remains blocked below.
- [x] Reuse published descriptions/logos, copy addresses, and show contract/network details.
- [x] Show loading, retryable errors, invalid-address states, and mobile-friendly layouts.
- [!] Creator, creation transaction, verified source, maximum/circulating supply, and mint/burn permissions still need trustworthy indexed or registry data. Contract ownership alone does not prove permissions; total supply is not circulating supply. Native genesis allocation is now read by `/api/network-supply` from the node's configured genesis file (`GYDS_MAINNET_GENESIS_PATH` / `GYDS_TESTNET_GENESIS_PATH`; defaults `/etc/gyds/genesis.json` and `/etc/gyds-testnet/genesis.json`). The endpoint checks chain ID and sums allocation balances; the production API must be able to read the node file. This is genesis allocation, not live or circulating supply.

## 3. Connected wallet holdings and actions
- [x] Read the connected wallet's actual balance with the token's on-chain decimals (`balanceOf` for ERC-20 and `eth_getBalance` for native coin).
- [x] Add receive/copy address and compatible `wallet_watchAsset` import actions.
- [x] Add wallet-confirmed ERC-20 transfers with amount/address/network validation and confirmed-transaction links; unit tests cover send validation. Live wallet signing still needs a configured deployed token and wallet.
[!] Portfolio USD value and allocation require actual prices for all portfolio assets; do not infer USD value from an intended GYD peg.

## 4. Actual token transaction history
- [x] Read bounded recent Transfer logs from RPC, classify transfers/mints/burns, add search/type filters and pagination, and link hashes/addresses/blocks to existing details pages; Mainnet also supports indexed pagination.
- [x] Explain the scanned block range and show unavailable/error states instead of invented activity.
- [!] Transfer events are now indexed from block 0 onward and exposed through a paginated read API, but reorg rollback/replay is not implemented. Contract interactions beyond Transfer, arbitrary event search, timestamp/status enrichment from receipts/blocks, and finality remain unverified; do not treat a mined log as finality proof.

## 5. Market analytics
- [!] Integrate a provider or actual trading venue that lists these tokens; awaiting the owner's provider/venue details.
- [x] For native Mainnet GYDS, show the requested `$0.0001 USD` launch reference as a clearly labeled display-only fallback; a configured live market quote takes precedence automatically.
- [!] Once connected, show price, 24-hour change, market cap, volume and historical price/volume/market-cap charts with 24H, 7D, 1M, 3M, 1Y, ALL filters. Show honest unavailable states until real data exists.

## 6. Holder analytics and tokenomics
- [!] Implement full Transfer indexing with reorg handling, checkpointing, mint/burn accounting, pagination and exact integer balances, then expose holder count, top 10, supply percentages and distribution.
- [!] Allocation, vesting, circulating/maximum supply, reserves/redemption, staking, audits and oracles require verified contracts or reliable published records. Do not invent or claim these integrations.

## 7. Verification and rollout
- [x] Add and run focused tests for chain identity, contract validation, decimals, transfer classification and send rules (16 token-detail tests pass).
- [!] Check token navigation, actual RPC error states, and simulated ERC-20 success states in desktop/mobile browsers. Supply navigation and the missing-node fallback were checked at 369×509 and 1280×800; the native Mainnet GYDS details route now also renders the `$0.0001 USD` display-only fallback. No readable production genesis file is available in this preview, and wallet-confirmed ERC-20 success remains unverified until a deployed address and wallet RPC are available.
- [x] Root type-check passes; `npm run test:gyd` passes all 23 local protocol tests, including OracleRouter and CollateralVault.
- [!] The explorer test suite has 67 passing tests; two API/database-dependent suites could not load because `DATABASE_URL` is not configured in this workspace.
- [!] Verify real deployed token contracts on Mainnet chain ID 198282 once a working RPC and deployed token address are available. Mocked checks are not live-chain verification.
- [!] Deploy updated explorer/API code to the separate production server and verify wallet-signed sends there; production host access and wallet approval are not available here.
