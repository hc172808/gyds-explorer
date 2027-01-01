# GYDSchain Blockchain Architecture Audit

Date: 2027-01-01
Scope: Stage 1 (existing node infrastructure) and Stage 2 (consensus and client versions) of the PoS migration.
Status: Read-only audit. No node, genesis, database or production configuration was changed.

Related documents: [ARCHITECTURE.md](ARCHITECTURE.md), [CONSENSUS.md](CONSENSUS.md), [todo-pos.md](todo-pos.md).

---

## 1. Summary

| Item | Current implementation | Target |
|---|---|---|
| Execution client | Go-Ethereum (Geth) `1.13.15-c5ba367e`, pinned in `node-setup.sh` | Current maintained Geth release (pinned + checksum verified) |
| Consensus | Clique Proof of Authority inside Geth (`clique.period=5`, `epoch=30000`) | Beacon-chain Proof of Stake run by Lighthouse (separate consensus client) |
| Block producers | One MAIN signer in genesis `extradata`; extra signers added by `clique.propose` votes | Validators with GYDS stake in the beacon chain, admitted through a permissioned deposit contract |
| Finality | None (Clique only has probabilistic/longest-chain finality) | Casper FFG finality every 2 epochs |
| Genesis | Generated per MAIN install from that machine's new signer key; no checked-in file; no hash pinning | One reviewed, checked-in execution + beacon genesis per network, with hash manifest and verifier |
| Fork rules | Up to London at block 0 | Shanghai, Cancun, Prague (Pectra) active at genesis |
| Mainnet / Testnet IDs | 198282 / 198281 (chain + network ID) | Unchanged |
| P2P | Geth devp2p on 30303 TCP/UDP (testnet 30304); MAIN enode as bootnode + `static-nodes.json` | Geth devp2p on 30303 + Lighthouse libp2p on 9000 TCP/UDP and 9001 UDP (QUIC); own bootnodes only |
| RPC | HTTP 8545 / WS 8546 (testnet 9545/9546) | Unchanged ports; admin/debug APIs never public; Engine API 8551 localhost only with JWT |
| Native coin | GYDS, 18 decimals, fixed genesis supply `NATIVE_SUPPLY=3000000000` | GYDS, 18 decimals; supply policy must be re-decided (PoS issues rewards) |
| Stablecoin | GYD ERC-20, 6 decimals (`chain-spec.json`) | Unchanged; redeployed on the new chain after audit |

Conclusion: the current network is a Clique Proof of Authority chain. It is not Proof of Stake, and it cannot become Proof of Stake by changing Clique settings. Clique is deprecated, and Geth 1.14+ no longer seals Clique blocks, which is why the repository is pinned to 1.13.15. A real PoS migration needs a new consensus client, a new genesis and a new chain.

---

## 2. Files inspected and classification

| File / folder | Role | Finding |
|---|---|---|
| `chain-spec.json` | Coin metadata only | Network name "GYDS Network"; GYDS 18 decimals native, GYD 6 decimals stablecoin. Not a genesis file. |
| `node-setup.sh` (1,800+ lines) | Production node installer | Installs pinned Geth, creates the `gyds` system user, generates the Clique genesis on MAIN, runs `geth init`, writes the systemd unit, UFW rules, backup/health timers and `gyds-*` management commands. |
| `scripts/node-setup-helpers.sh` | Installer helpers | `gyds_install_pinned_geth`, `gyds_validate_and_init_genesis` (checks chain ID only, not genesis hash). |
| `node-verify.sh` | Post-install check | Checks chain ID/network ID, peers, sync; already rejects mock client versions (`mock|replit-test|localnode|test-node`). |
| `node.env.example`, `node.testnet.env.example` | Node config templates | Roles, ports, supply, admin wallet, VPN/P2P scope. No secrets. |
| `deploy.sh` (68 KB) | Full server deploy (DB, API, explorer, Nginx, optional node) | Contains a destructive reset path (see section 7). |
| `update.sh` | Git pull + rebuild + PM2 restart | Does not touch node data or genesis. Uses `git pull --ff-only`. Safe for node state. |
| `check-services.sh`, `pre-launch-check.sh`, `repair-redeploy.sh` | Ops checks | Clique-specific checks (`clique.getSigners`) will need replacing. |
| `fix-gyds-node-tools.sh` | Reinstalls `gyds-*` commands | Geth/Clique specific. |
| `fix-nodes-connectivity.sh` + `scripts/fix-nodes-connectivity.mjs` | Explorer DB repair | Fixes DB table ownership, enables all feature gates, probes nodes in Admin → Nodes, repoints wallet RPC. Does not touch chain data. |
| `indexer/indexer.js`, `indexer/helpers.js` | PostgreSQL block + token-transfer indexer | Upserts (`ON CONFLICT`) prevent duplicates; atomic per block; checks chain ID. No reorg detection; indexes to `latest`, not `finalized`. |
| `contracts/GYDSDexTestnet.sol`, `contracts/gyd/*`, `token-contract.sol` | Solidity | GYD protocol (CollateralVault, OracleRouter etc.) has local Ganache tests; none audited; none deployed on a verified new chain. |
| `scripts/replit-test-node.mjs` | Synthetic RPC | Fake block height that advances with time; deterministic mock data. Used when `REPLIT_USE_MOCK_NODES=1` (default in the Replit API workflow). |
| `scripts/replit-node.sh` | Disposable dev Geth/Clique chain | Real Geth but a throwaway single-signer Clique chain with wildcard CORS. Development only. |
| `.migration-backup/blockchain-go/` | Archived Go prototype | Out of service (P-256 signatures, broken validator eligibility). Not part of this migration. |
| `SERVER_SETUP.md`, `GUIDE.md` | Operator docs | Describe Clique MAIN/validator workflow. Need rewriting for PoS. |
| `todo.md` | Project checklist | Already records that Clique is not PoS and that Geth must stay at 1.13.15 while Clique is used. |

---

## 3. Current consensus (Stage 2 detail)

### 3.1 Genesis template (node-setup.sh, step 4)

```
config: chainId 198282, homestead..london at block 0,
        clique { period: 5, epoch: 30000 }
difficulty: 1, gasLimit: 30000000
extradata: 32 zero bytes + MAIN signer address + 65 zero bytes
alloc: MAIN signer (NATIVE_SUPPLY - ADMIN_SUPPLY), admin wallet (ADMIN_SUPPLY)
```

Problems:
- The genesis is created fresh on every MAIN install from a new random signer key, so two MAIN installs produce two different chains with the same chain ID.
- Peers only check `config.chainId`; nothing pins the genesis hash.
- No Shanghai/Cancun/Prague rules (no `PUSH0`, no transient storage, no blobs). New Solidity compilers target these by default.
- Most of the supply goes to the block-signing key, which is kept unlocked on a network-facing server.

### 3.2 Block production

- MAIN: `--mine --miner.etherbase MAIN --unlock MAIN --password account-password.txt --allow-insecure-unlock`, archive mode, admin/debug/clique APIs on localhost.
- VALIDATOR: same unlock pattern; authorized by `clique.propose(addr, true)` votes from existing signers.
- There is no stake, no reward beyond fees, no slashing and no finality. Half the signers can collude to censor, and one signer at a time can fork.

### 3.3 Client version constraints

- Geth 1.13.15 is the last line that can seal Clique blocks. It gets no security fixes and cannot run Prague rules.
- `lite` role uses `--syncmode light` (LES). LES was removed from Geth in 1.14, so this role has no supported future on Geth.

---

## 4. Node roles today vs. PoS

| Current role | What it does today | Under PoS |
|---|---|---|
| MAIN / GENESIS | Creates genesis, sole initial signer, bootnode, archive | Becomes a one-time **genesis ceremony** (offline) plus an ordinary validator + bootnode. No node has special authority after genesis. |
| BOOTNODE | Implicit (MAIN enode) | Kept as a dedicated role: publishes a Geth enode and a Lighthouse ENR. Carries no keys. |
| VALIDATOR | Clique signer | Geth + Lighthouse beacon node + Lighthouse validator client holding BLS keys. Only approved validators. |
| FULL | Full sync from MAIN | Geth (snap sync) + Lighthouse beacon node. Open to everyone. |
| LITE | LES light client | **Replaced**: LES no longer exists. Becomes a pruned full node using Lighthouse checkpoint sync (fast to start, small disk). |
| RPC | Public RPC full node (archive) | Full node with public HTTP/WS behind Nginx + TLS + rate limits (`rpc.netlifegy.com`). |
| BOOST | Secondary public RPC | Same as RPC (`boost.netlifegy.com`). |
| ARCHIVE | Implicit (MAIN/RPC use `--gcmode archive`) | Explicit role: `--gcmode archive` for the explorer indexer and historical `eth_call`. |

---

## 5. Required new software

| Component | Purpose | Notes |
|---|---|---|
| Geth (current stable) | Execution layer: EVM, state, transactions, JSON-RPC | Replaces the 1.13.15 pin. Version + SHA256 pinned in Stage 4. |
| Lighthouse beacon node | Consensus layer: PoS fork choice, finality, attestations, libp2p | Connects to Geth over the Engine API (port 8551, JWT secret). |
| Lighthouse validator client | Holds validator BLS keys, signs blocks/attestations | Only on validator machines. Slashing-protection DB must be backed up. |
| Genesis generator (e.g. `ethereum-genesis-generator` / `eth-beacon-genesis`) | Builds matching execution `genesis.json` and beacon `genesis.ssz` | Run once per network in the genesis ceremony, outputs committed with hashes. |
| `ethstaker-deposit-cli` (or `staking-deposit-cli`) | Creates validator keys + deposit data | Offline, per validator. |
| Permissioned deposit contract (new) | Allowlist so only approved validators can stake | Emits the exact standard `DepositEvent`; allowlist controlled by a multisig. |

---

## 6. Proposed changes per area

### 6.1 node-setup.sh
- Preserve: script structure, env-file loading, mainnet/testnet separation, `gyds` user, directory permissions, the "refuse if chaindata exists" guard (line 288), UFW scoping (public/vpn/manual), backup/health timers, `gyds-*` command prefixing.
- Replace: Clique genesis generation (step 4), `--mine/--unlock/--allow-insecure-unlock`, `clique` API, `--syncmode light`, MAIN-only bootnode logic.
- Add: Lighthouse install (pinned + checksum), JWT secret (`/etc/gyds/jwt.hex`, 0640 root:gyds), `gyds-beacon.service` and `gyds-validator.service`, genesis hash verification before `geth init`, beacon checkpoint sync option, Lighthouse firewall rules, validator key import from `deposit-cli` output, doppelganger protection on by default.
- New install paths will use `/var/lib/gyds-pos` style directories (final names decided in Stage 8) so the current Clique data in `/var/lib/gyds` is never touched.

### 6.2 Genesis
- One checked-in genesis per network: `networks/mainnet/` and `networks/testnet/` with `genesis.json`, `config.yaml`, `genesis.ssz`, `deposit_contract_block.txt`, `bootnodes`, `MANIFEST.sha256`.
- `scripts/verify-genesis.sh` checks file hashes and the computed genesis block hash on every node before init.

### 6.3 Consensus
- See [CONSENSUS.md](CONSENSUS.md).

### 6.4 P2P
- Keep 30303 TCP/UDP for Geth. Add 9000 TCP/UDP and 9001 UDP for Lighthouse.
- Own bootnodes only: `--bootnodes` with GYDSchain enodes, and Lighthouse `--boot-nodes` with GYDSchain ENRs. Geth's default Ethereum bootnodes are replaced because a custom genesis plus `--networkid` is used. The installer will also fail if it sees Ethereum mainnet bootnodes.
- Peer abuse: `--maxpeers` limits, Lighthouse peer scoring (built in), optional `--netrestrict` for VPN mode.

### 6.5 RPC
- Keep 8545/8546 and the `rpc.` / `boost.` hostnames.
- Public API set: `eth,net,web3` (+ `txpool` read-only if wanted). `admin`, `debug`, `personal`, `miner`, `engine` never public.
- Remove `--allow-insecure-unlock` everywhere. No accounts unlocked on any node.
- Nginx in front: TLS, rate limits, request size limit, JSON-RPC method allowlist.

### 6.6 Explorer and indexer
- Keep: explorer frontend, API server, PostgreSQL schema, block/tx/address/token-transfer indexing.
- Add: reorg handling (compare stored `parent_hash`, roll back), track `finalized` and `safe` heads, a "finalized / not yet finalized" badge in the explorer, validator and epoch data from the Lighthouse beacon API, and a consistency checker.
- Remove mock nodes from production paths: `REPLIT_USE_MOCK_NODES` must never be honored when `NODE_ENV=production`, and mock responses get a clear `mock` flag.

---

## 7. Destructive operations found

| Location | What it deletes | Guard today | Proposed change |
|---|---|---|---|
| `deploy.sh` `reset_managed_state()` lines 285-313 | `rm -rf /var/lib/gyds /etc/gyds /var/log/gyds /var/backups/gyds`, `.env`, systemd unit | Interactive prompt, must type `YES` | Never delete `/var/backups/gyds`. Require a fresh verified backup before reset. Refuse reset when the node's chain ID is 198282 unless `--i-understand-mainnet-reset` is passed. Keep keystores and `jwt.hex` in a dated quarantine folder instead of deleting them. |
| `deploy.sh` `drop_existing_database()` lines 262-283 | `DROP DATABASE` for the explorer DB | Same `YES` prompt | Run `pg_dump` to the backup folder first, and abort if the dump fails. |
| `node-setup.sh` `gyds-testnet-reset` lines 1020-1104 | `rm -rf /var/lib/gyds-testnet/geth/chaindata` | Testnet only, MAIN only, chain ID 198281, opt-in `TESTNET_AUTO_RESET=yes`, symlink checks | Well guarded. Will need a PoS version (must also reset beacon DB and slashing protection together, or validators get slashed). |
| `node-setup.sh` `gyds-restore` | Extracts a tar over `/` | Manual command | Add a check that the node is stopped and the archive's chain ID matches. |
| `update.sh` | Nothing on-chain | — | No change needed. Its error message suggests `git reset --hard` to the operator. It is not run automatically. |

During this migration none of these reset paths will be used on production.

---

## 8. Security findings

1. Signing keys are unlocked in Geth with `--allow-insecure-unlock` on MAIN and validators, and password files sit next to the keystores.
2. Most of the genesis supply is held by the online block-signing key.
3. Public RPC/boost use wildcard `--http.vhosts *` / `--ws.origins *` with no TLS, rate limit or method allowlist set up by the installer.
4. Genesis is not pinned by hash, so a wrong or malicious genesis with the right chain ID would be accepted.
5. Backups are local only (same disk), with no restore drill and no off-site copy.
6. There are no validator keys yet in PoS terms; slashing protection will be new and must be backed up.

---

## 9. Decisions needed from the owner (before Stage 5)

1. **Existing mainnet balances.** A fresh genesis starts a new chain. Should current 198282 balances (and GYD holders) be snapshotted into the new genesis `alloc`, or does the new chain start clean with only the planned allocations?
2. **Supply policy.** PoS mints validator rewards on the beacon chain, so GYDS stops being a fixed 3,000,000,000 supply. Options: accept standard issuance; or fund rewards from a treasury and keep issuance low. The standard beacon chain cannot be made zero-issuance without modifying the client.
3. **Slot time.** Default 12-second slots give about 13 minutes to finality. A 6-second slot roughly halves block time and finality, at the cost of needing well-connected validators.
4. **Validator count.** Finality needs more than 2/3 of stake online. With 2 validators, one outage stops finality (blocks still continue). Recommended minimum is 4 validator machines run by at least 2 independent operators.
5. **Stake per validator.** The standard is 32 GYDS minimum per validator key. Keeping the standard preset is strongly recommended; changing it means a custom client build.

---

## 10. What is preserved, replaced and new

- **Preserved:** chain IDs 198282/198281, GYDS 18 decimals, GYD 6 decimals, ports 30303/8545/8546, RPC hostnames, mainnet/testnet directory separation, installer structure and safety guards, explorer, API, PostgreSQL, indexer, GYD contracts source, management command style, backup and health timers.
- **Replaced:** Geth 1.13.15 pin, Clique consensus and genesis, MAIN authority model, `clique.propose` onboarding, LES lite nodes, unlocked signer accounts.
- **New:** Lighthouse beacon + validator clients, JWT Engine API link, checked-in genesis with hash manifest, permissioned deposit contract, validator key tooling, finality-aware indexer, beacon-based validator pages, real-node integration tests.
