# GYDSchain — Proof of Stake Migration Checklist

Companion to `todo.md`. Updated after every stage. Production nodes and data are not touched without explicit owner approval.

Decisions so far (2027-01-01):
- Consensus: current Geth + Lighthouse, fresh genesis, permissioned deposit contract.
- Commits go directly to `main`.
- Chain IDs unchanged: mainnet 198282, testnet 198281.
- New chain starts clean (no snapshot of old 198282 balances or GYD holders).
- Standard PoS reward issuance (GYDS is no longer a fixed 3,000,000,000 supply).
- 12 s slots, 32 slots per epoch (~13 min to finality).
- 4 validator machines from at least 2 independent operators at launch.
- 32 GYDS standard stake per validator.

## Stage 1 — Audit existing node infrastructure ✅
- [x] Inventory installer, deploy, update, verify and repair scripts
- [x] Classify files (production / dev-only / archived)
- [x] List destructive operations and their guards
- [x] Write `BLOCKCHAIN_ARCHITECTURE_AUDIT.md`

## Stage 2 — Audit consensus and client versions ✅
- [x] Confirm current consensus is Clique PoA on Geth 1.13.15 (not PoS)
- [x] Note Clique sealing and LES removal in newer Geth
- [x] Map old roles to PoS roles

## Stage 3 — Target architecture and consensus design ✅
- [x] `ARCHITECTURE.md` (layers, roles, ports, directories)
- [x] `CONSENSUS.md` (admission, stake, finality, slashing, recovery)

## Stage 4 — Owner decisions ✅
- [x] Start clean (no balance snapshot)
- [x] Standard issuance
- [x] 12 s slots
- [x] 4 validators, ≥ 2 operators
- [x] 32 GYDS stake per validator

## Stage 5 — Fresh genesis (testnet first) — tooling done, waiting for owner inputs
- [x] Pin genesis generator (ethpandaops/ethereum-genesis-generator 6.2.15, by image digest)
- [ ] Pin Geth + Lighthouse versions with checksums (moved to Stage 8, installer)
- [x] Ceremony tooling: `scripts/genesis/run-ceremony.sh`, input checker, output checker
- [x] `MANIFEST.sha256` + `scripts/verify-genesis.sh`
- [x] 16 unit tests (`node --test scripts/genesis/test/*.test.mjs`)
- [x] `GENESIS.md`; `CONSENSUS.md` updated with final decisions
- [ ] Owner provides testnet inputs: genesis time, deposit admin wallet, allocations, 4+ validator public keys
- [ ] Run testnet ceremony, commit `networks/testnet/`, share hashes out of band
- [ ] Repeat for mainnet only after testnet sign-off

## Stage 6 — Permissioned deposit contract
- [ ] Allowlist + multisig admin, standard `DepositEvent`
- [ ] Unit tests (allowlisted deposit ok, unknown key rejected, admin-only changes)
- [ ] `VALIDATORS.md`

## Stage 7 — Validator key tooling
- [ ] Offline key generation guide (`ethstaker-deposit-cli`)
- [ ] Import, backup and slashing-protection export/import

## Stage 8 — Node installer for PoS
- [ ] New `/var/lib/gyds-pos` layout, never touching `/var/lib/gyds`
- [ ] Geth + beacon + validator systemd units, JWT secret
- [ ] Roles: bootnode, validator, full, lite (checkpoint sync), rpc, boost, archive
- [ ] Remove `--unlock` / `--allow-insecure-unlock`
- [ ] `NODE_INSTALLATION.md`

## Stage 9 — P2P and bootnodes
- [ ] Own enodes + ENRs, refuse Ethereum bootnodes
- [ ] Firewall rules for 30303, 9000, 9001
- [ ] `NETWORK.md`

## Stage 10 — RPC and wallets
- [ ] Nginx TLS, rate limits, method allowlist for rpc./boost.
- [ ] MetaMask add-network test, WS subscriptions
- [ ] `RPC.md`

## Stage 11 — Smart contracts on the new chain
- [ ] Deploy GYD stablecoin + ERC-20/721/1155 test contracts on testnet

## Stage 12 — Explorer and indexer
- [ ] Reorg detection and rollback
- [ ] Finalized/safe tracking and explorer badge
- [ ] Validator/epoch pages from the beacon API
- [ ] Block mock nodes when `NODE_ENV=production`
- [ ] Consistency checker

## Stage 13 — Security hardening
- [ ] Safer `deploy.sh` reset (backup first, no deletion of backups)
- [ ] Off-site backups + restore drill
- [ ] `SECURITY.md`

## Stage 14 — Testnet validation (20 tests)
- [ ] Run full test plan on real testnet nodes
- [ ] `TESTING.md`

## Stage 15 — Migration plan and deployment
- [ ] `MIGRATION.md`, `DEPLOYMENT.md`
- [ ] Owner approval before any mainnet step
