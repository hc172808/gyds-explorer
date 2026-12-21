# GYD protocol architecture

## Current stage

The maintained application is the React explorer (`artifacts/solana-explorer`), Express API (`artifacts/api-server`), PostgreSQL schemas (`lib/db`) and block/transaction indexer (`indexer`). `token-contract.sol` is a general owner-mintable ERC-20, not collateral-backed issuance. Existing deployments and wallet/node settings are unchanged.

The new isolated protocol sources are under `contracts/gyd`. GYD remains **6 decimals**, explicitly confirmed by the owner; GYDS remains native gas with 18 decimals. Mainnet remains 198282. The uploaded brief's 18-decimal GYD request is superseded.

`GYDToken` has no initial supply, an immutable contract controller, allowance-based controller burning, emergency pause and governance-only recovery. Its administrator cannot mint, replace the controller or confiscate balances. Token code alone does NOT enforce backing; an independently tested controller must do so. It is not ready for deployment or public minting.

`ReserveMath` implements conservative integer USD-18 valuation, haircut application, six-decimal issuance capacity, 100% backing checks and fee-adjusted redemption outputs. It does not fetch prices or verify custody. Callers must provide validated on-chain inputs; no public estimate or display may substitute for enforcement.

## Intended flow (not yet implemented)

```text
Wallet -> MintRedeemController -> CollateralVault (verified actual receipt)
                             -> CollateralRegistry (approved authentic assets)
                             -> OracleRouter (fresh valid prices)
                             -> RiskManager + ReserveAccounting
                             -> GYDToken mint/burn
Events -> existing PostgreSQL indexer -> existing API -> explorer/GYD pages
Multisignature -> Timelock -> configuration and role administration
Emergency pauser -> halt; Timelock -> recovery
```

`CollateralRegistry` now records same-chain token/feed addresses, approved name/symbol, decimals, haircut, allocation share, per-asset deposit/mint caps, and operation flags. Registration starts disabled; configuration roles are assigned to a configured nonzero-delay timelock, while a separate emergency pauser can suspend immediately and only the timelock can resume. The registry validates code presence and the local chain ID, but it does not authenticate asset/feed integrity, enforce aggregate allocation usage, prove custody, or provide a live price. Configure only genuine assets and a real OpenZeppelin TimelockController after independent verification. External-chain collateral remains unsupported absent secured bridge/custody proofs.

`CollateralVault` now pulls user-approved deposits through the controller and checks exact token balance deltas, tracks accounted amounts per token, and permits only the immutable controller to release registry-approved collateral. It uses SafeERC20, reentrancy protection, emergency pause/resume controls and operation-id replay protection. Fee-on-transfer and rebasing behavior is rejected; donations are not automatically attributed, and surplus reconciliation is controller-only while paused. This is custody accounting only: the vault does not determine reserve value or authorize GYD minting without a controller enforcing all protocol checks.

Oracle router, controller, risk manager, reserve accounting, protocol indexing and GYD pages remain pending. Do not connect the existing unrestricted token-deployment mint flow to the new protocol.

## Security boundaries

Only actual approved custody balances count. External-chain collateral requires a separately secured bridge/custody verification system. Unsolicited transfers require explicit reconciliation rather than crediting depositors. Oracle unavailability must stop affected issuance/redemption. Controller deployment and wiring must use a deterministic reviewed procedure because its address is immutable in the token. Multisignature/timelock addresses and live collateral/feed addresses are not supplied.

No Mainnet transactions, reserve deposits or real GYD issuance are authorized by development work.
