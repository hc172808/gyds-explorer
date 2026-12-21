# Reserve accounting

## Units and conservative calculations

GYD uses 6 decimals. Oracle-normalized USD values use 18 decimals. Basis points use 10,000 = 100%. Collateral decimals must be explicitly verified (0–18 supported in the initial arithmetic library).

- Nominal USD = floor(actual eligible raw balance × verified USD-18 price / 10^asset decimals).
- Risk-adjusted USD = floor(nominal USD × (10,000 − haircut basis points) / 10,000).
- Available backing = risk-adjusted reserves − pending USD liabilities for already-burned redemptions.
- Issuance capacity = max(0, floor(floor(available backing × 10,000 / target basis points) / 10^12) − outstanding raw GYD).
- Minimum backing: outstanding raw GYD ≤ floor(available backing / 10^12).
- Redemption output = floor(floor(raw GYD × (10,000 − fee basis points) / 10,000) × 10^12 × 10^asset decimals / verified USD-18 price).

The preferred target is 11,000 basis points (110%). Governance must not lower it below 10,000. The library accepts policy inputs; a future governance contract must enforce timelocked changes. All rounding reduces issuance or payout, never increases it.

Pending GYD not yet burned stays in outstanding supply and is NOT added again as a burned liability. Burned pending claims must remain liabilities until collateral is released atomically or the claim is otherwise settled exactly once.

## Integration requirements

Aggregate each registered asset once using `CollateralVault.accountedBalance`, not raw wallet balances; reject pending, unverified, duplicated, restricted or unavailable balances. The vault accepts only exact-transfer, non-rebasing ERC-20s, blocks operations when actual and accounted balances differ, and requires paused controller reconciliation for unsolicited surplus. Obtain prices through `OracleRouter.getPriceUsd18` only after a successful initial `acceptPrice` checkpoint; it validates positive USD-18 normalized answers, round integrity, feed decimals, freshness and deviation from the accepted reference. A broken circuit or unavailable/stale feed must block protocol use. Enforce asset allocation/deposit/mint limits, available redemption liquidity and post-release backing in the controller. A quote does not authorize minting or guarantee immediate redemption.

The event indexer must store chain ID, contract, block hash/number, transaction hash and log index; enforce unique event identity; wait configured confirmations; roll back orphaned blocks; reconcile supply, custody and liabilities against chain state periodically. Cached database balances are never transaction authority.

No actual collateral registrations, reserve values, feeds or accounting contracts have been configured. Arithmetic tests use explicitly synthetic local values, not live reserves or prices.
