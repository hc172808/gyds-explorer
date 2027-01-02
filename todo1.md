# GYDSchain Proof of Stake Migration TODO

Added 2027-01-02. Companion to the canonical `todo.md`; keep both in sync.

This file records the **planned** migration of GYDSchain from Clique Proof of
Authority to a genuine EVM-compatible Proof of Stake network. Unchecked items
are not claims that work is complete. No production changes are authorised by
this file.

## Progress tracking

- Mark verified completions `[x]`, unfinished work `[ ]`, and blocked work
  `[!]` with the reason and what is needed to unblock it.
- Record evidence (command output, test report, commit) next to each `[x]`.
- Never mark an item complete from a simulated node, mock RPC, or single-node
  test.
- Stop at every **APPROVAL GATE** until the owner signs off in writing.

## Owner-approved decisions

| Setting | Decision |
| --- | --- |
| Mainnet chain ID | 198282 |
| Testnet chain ID | 198281 |
| Existing balance migration | Clean genesis — no old balances or history |
| Consensus | Genuine Proof of Stake |
| Execution layer | Geth or another verified, maintained EVM execution client |
| Proposed consensus client | Lighthouse, subject to compatibility verification |
| Slot duration | 12 seconds |
| Initial validators | 4 independent validator machines |
| Minimum stake | 32 GYDS per validator (32 × 10^18 wei) |
| Initial aggregate stake | 128 GYDS |
| Reward policy | Protocol issuance |
| Native currency | GYDS, 18 decimals |
| Stablecoin | GYD, 6 decimals |
| Smart contracts | Preserve EVM and Solidity compatibility |
| Public node participation | Open |
| Validator participation | Permissioned initially, subject to approved staking rules |

## Unresolved parameters — NOT approved, do not deploy

- [ ] Initial GYDS genesis supply (the Clique 3-billion supply must not be
      copied automatically).
- [ ] Annual issuance rate.
- [ ] Reward distribution formula.
- [ ] Maximum supply policy.
- [ ] Validator reward percentage.
- [ ] Treasury reward percentage.
- [ ] Transaction-fee treatment (burn vs. proposer vs. treasury).
- [ ] Initial validator funding source.
- [ ] Allocation amounts for treasury, validator staking, ecosystem,
      development, community and any other category.
- [ ] Final consensus client choice (pending Stage 1 result).

## Preservation rules (apply to every stage)

- [ ] Do not delete, overwrite or reset `/var/lib/gyds`, `/etc/gyds`,
      `/var/log/gyds`, `/var/backups/gyds`, existing authority keystores,
      the production database, or existing genesis files.
- [ ] Use new PoS paths only (e.g. `/var/lib/gyds-pos`, `/etc/gyds-pos`,
      `/var/lib/gyds-pos-testnet`, `/etc/gyds-pos-testnet`).
- [ ] Never run the existing production deployment reset path.
- [ ] Keep the old Clique network running and accessible until the owner
      separately authorises retirement.
- [ ] Never expose validator keys, JWT secrets, or signing interfaces through
      the explorer, public RPC, browser, or application API.

---

## Stage 1: Architecture and compatibility verification

No production changes in this stage.

- [ ] Inspect the complete repository and record the current Clique
      architecture (node roles, scripts, ports, directories, services).
- [ ] Identify a maintained, post-Merge Geth release and pin its version and
      checksum.
- [ ] Identify a compatible Lighthouse beacon-node and validator-client
      release and pin version and checksum.
- [ ] Verify Engine API compatibility between the chosen versions.
- [ ] Verify JWT authentication between execution and beacon nodes.
- [ ] Verify Lighthouse supports a custom `config.yaml` (custom network name,
      `GENESIS_FORK_VERSION`, fork versions, `DEPOSIT_CHAIN_ID`,
      `DEPOSIT_NETWORK_ID`, `DEPOSIT_CONTRACT_ADDRESS`, `SECONDS_PER_SLOT=12`).
- [ ] Verify `MIN_GENESIS_ACTIVE_VALIDATOR_COUNT=4` works without client
      patches.
- [ ] Verify `MIN_DEPOSIT_AMOUNT`, `MAX_EFFECTIVE_BALANCE` and
      `EJECTION_BALANCE` semantics (Gwei units) map correctly to 32 GYDS with
      18 decimals and introduce no ETH dependency.
- [ ] Verify custom genesis generation path (execution genesis + beacon
      genesis state), e.g. via `ethereum-genesis-generator` or `eth2-testnet-
      genesis`, and document the exact tool versions.
- [ ] Verify deposit processing, validator activation, reward and penalty
      calculations, slashing, voluntary exits, withdrawal credentials (0x01)
      and withdrawal processing on a custom network.
- [ ] Verify Casper FFG finality behaviour with 4 validators (finality needs
      more than 2/3 of stake online: losing 2 of 4 halts finality).
- [ ] Verify execution payload validation and P2P interoperability between
      all GYDSchain nodes using only GYDSchain bootnodes.
- [ ] Document any required client modifications and their maintenance and
      security impact.
- [ ] Create `CONSENSUS_COMPATIBILITY_REPORT.md`.
- [ ] Create `POS_SECURITY_REVIEW.md` (initial threat model).
- [!] **APPROVAL GATE 1:** if Lighthouse is unsuitable, stop and present
      alternative maintained architectures for owner approval. Do not silently
      substitute another consensus engine.

## Stage 2: PoS protocol specification

- [ ] Write `POS_PROTOCOL_SPEC.md`: slots, epochs, fork schedule, fork
      versions, deposit contract, activation/exit queues, rewards, penalties,
      slashing, withdrawals, finality, network identifiers.
- [ ] Write `CONSENSUS.md` (operator-level consensus overview).
- [ ] Write `ARCHITECTURE.md` (execution, beacon, validator, Engine API,
      node roles, data flow).
- [ ] Document removal of Clique: `--mine`, Clique signer workflow,
      `clique.propose`, `clique.getSigners`, `--unlock`,
      `--allow-insecure-unlock`.
- [!] **APPROVAL GATE 2:** owner approves protocol specification.

## Stage 3: Tokenomics proposal

- [ ] Write `TOKENOMICS_POS_PROPOSAL.md` with separate categories (treasury,
      validator staking, ecosystem, development, community, other).
- [ ] Include multiple realistic issuance scenarios, projected supply growth
      tables and validator reward examples at 4, 16 and 64 validators.
- [ ] Analyse transaction-fee treatment options.
- [ ] Do not invent final percentages or mint amounts; present options only.
- [!] **APPROVAL GATE 3:** owner approves every parameter in "Unresolved
      parameters" before genesis generation.

## Stage 4: Genesis generation and verification

- [ ] Create `networks/mainnet/` and `networks/testnet/`, each containing:
      execution genesis JSON, beacon config, beacon genesis state, chain
      config, consensus config, fork schedule, deposit contract info, validator
      initialisation info, bootnode config, network parameters, genesis hash
      manifest, SHA256 checksums, verification scripts, reproducible
      generation instructions.
- [ ] Execution genesis uses chain ID 198282 (mainnet) / 198281 (testnet)
      with all post-Merge forks active from genesis and
      `terminalTotalDifficulty` set appropriately.
- [ ] Genesis is generated once in an offline ceremony; installers never
      generate a random genesis.
- [ ] Create `scripts/verify-genesis.sh` that checks all required files,
      SHA256 checksums, execution genesis block hash, beacon genesis
      validators root, fork version and genesis time. Chain ID alone is
      insufficient.
- [ ] Installers must run `verify-genesis.sh` before any database init.
- [ ] Write `GENESIS.md`.
- [!] **APPROVAL GATE 4:** owner reviews testnet genesis manifest. Mainnet
      genesis is generated only after Stage 14.

## Stage 5: Consensus client integration

- [ ] Pinned Lighthouse install with checksum verification.
- [ ] Beacon node service (systemd) with custom testnet directory, checkpoint
      / genesis state, GYDSchain ENR bootnodes only.
- [ ] Validator client service with slashing protection and doppelganger
      protection enabled.
- [ ] Ports: 9000 TCP/UDP P2P; 9001 UDP QUIC if supported.
- [ ] Beacon HTTP API bound to localhost/private only.

## Stage 6: Execution client integration

- [ ] Pinned Geth install with checksum verification.
- [ ] New PoS service units separate from existing Clique units.
- [ ] Engine API on 8551, localhost/private only, JWT secret with `0600`
      permissions, never exposed publicly.
- [ ] Preserve ports 30303 TCP/UDP, 8545 HTTP, 8546 WS; testnet uses
      separate ports and directories.
- [ ] Remove Clique flags and signer workflow from PoS configs.
- [ ] Use GYDSchain enode bootnodes only.

## Stage 7: Validator and deposit system

- [ ] Evaluate standard deposit contract + separate admission mechanism vs.
      modified deposit contract; document decision.
- [ ] Deposit events must exactly match the format Lighthouse expects.
- [ ] Permissioned admission: documented allowlist, multisig administration,
      duplicate/replay protection, signature and withdrawal-credential checks,
      documented removal and exit rules.
- [ ] Solidity contracts, unit tests, deployment scripts and security review.
- [ ] Offline validator key-generation tooling and instructions.
- [ ] Deposit-data generation for 32 GYDS (correct Gwei/wei units).
- [ ] Secure key import; never copy keys automatically between machines.
- [ ] Activation monitoring, exit procedure, slashing-protection backups,
      recovery procedure.
- [ ] Write `VALIDATOR_GUIDE.md`.
- [!] **APPROVAL GATE 5:** owner approves admission contract and multisig
      signers.

## Stage 8: Node installer and management commands

- [ ] Roles: MAIN/GENESIS (one-time offline ceremony, no permanent signer),
      BOOTNODE (enode + ENR, no validator keys), VALIDATOR (EL + BN + VC),
      FULL (public, no keys), LITE (supported pruned/snap strategy replacing
      LES, with capabilities documented honestly), RPC, BOOST, ARCHIVE.
- [ ] Management commands: status, health, peers, sync, finality, validator
      status, backup, restore.
- [ ] Installers never touch existing Clique directories or services.
- [ ] Write `NODE_OPERATOR_GUIDE.md`.

## Stage 9: P2P, RPC and security

- [ ] Nginx TLS for `https://rpc.netlifegy.com` and
      `https://boost.netlifegy.com`.
- [ ] Rate limits, request size limits, JSON-RPC method allowlists.
- [ ] Never expose `admin`, `debug`, `personal`, `miner`, or `engine` APIs
      publicly.
- [ ] Firewall rules per role.
- [ ] Encrypted and off-site backups, restore drills, JWT secret management,
      secure file permissions, health checks, validator monitoring.
- [ ] Incident response documentation.
- [ ] Write `SECURITY.md`; update `POS_SECURITY_REVIEW.md`.

## Stage 10: Explorer and indexer

- [ ] Preserve existing explorer, API, PostgreSQL schema and frontend.
- [ ] Add validator info, public keys, status, active/pending, stake, epoch,
      slot, proposer, attestations, rewards, penalties, slashings, exits,
      withdrawals.
- [ ] Show finalized / safe / unfinalized status clearly.
- [ ] Indexer: track finalized and safe heads, compare parent hashes, detect
      reorgs, roll back affected rows, resume safely, avoid duplicates, check
      execution/consensus consistency.
- [ ] Audit and isolate mock data: `scripts/replit-test-node.mjs`,
      `scripts/replit-node.sh`, `REPLIT_USE_MOCK_NODES`, and all synthetic
      block/transaction responses.
- [ ] Production shows honest offline/error state; never invents heights,
      balances, transactions or finality. Dev mock mode stays clearly labelled.

## Stage 11: Testnet deployment (chain ID 198281)

- [ ] Run offline testnet genesis ceremony and publish manifest.
- [ ] Deploy bootnodes, 4 validator machines, full node, RPC, archive.
- [ ] Every node passes `verify-genesis.sh` before init.

## Stage 12: Independent validator testing

- [ ] 4 independent validators join and activate.
- [ ] Blocks produced at 12-second slots; attestations correct; finality
      reached.
- [ ] Full nodes sync independently; nodes restart and recover.
- [ ] Demonstrate loss of 1, 2 and 3 validators and loss of network
      connectivity; record finality and liveness impact.
- [ ] Slashing protection prevents double signing; doppelganger protection
      verified.
- [ ] Voluntary exits and withdrawals work.
- [ ] No external blockchain is required for consensus or execution.

## Stage 13: Smart-contract and wallet testing

- [ ] Contracts deploy and execute on testnet.
- [ ] Wallets connect using chain ID 198281.
- [ ] Review existing GYD contracts (collateral vault, oracle router,
      redemption, reserve): ownership, admin privileges, collateral
      accounting, oracle dependencies, redemption.
- [ ] Prepare fresh GYD deployment plan (6 decimals); do not redeploy old
      contracts or migrate old balances automatically.
- [ ] Never describe a bridged or locally issued USDT as genuine USDT without
      a legitimate issuance or bridge arrangement.
- [ ] Explorer indexes real testnet data; reorg handling verified.
- [ ] RPC security tests pass.
- [ ] Write `BLOCKCHAIN_TEST_REPORT.md` with real evidence only.

## Stage 14: Production migration preparation

- [ ] Write `MIGRATION_PLAN.md` (mainnet ceremony, validator onboarding,
      RPC cut-over, explorer switch, rollback plan, Clique preservation).
- [ ] Generate mainnet genesis (chain ID 198282) only with approved
      tokenomics.
- [ ] Independent audit of admission contract and GYD contracts.
- [ ] Confirm 4 independent operators and their machines.

## Stage 15: Final owner approval

- [!] **APPROVAL GATE 6:** owner explicitly approves mainnet launch.
- [!] **APPROVAL GATE 7:** owner separately approves any retirement of the
      old Clique network.

## Required documents

- [ ] `ARCHITECTURE.md`
- [ ] `CONSENSUS.md`
- [ ] `CONSENSUS_COMPATIBILITY_REPORT.md`
- [ ] `POS_PROTOCOL_SPEC.md`
- [ ] `POS_SECURITY_REVIEW.md`
- [ ] `TOKENOMICS_POS_PROPOSAL.md`
- [ ] `GENESIS.md`
- [ ] `VALIDATOR_GUIDE.md`
- [ ] `NODE_OPERATOR_GUIDE.md`
- [ ] `SECURITY.md`
- [ ] `MIGRATION_PLAN.md`
- [ ] `BLOCKCHAIN_TEST_REPORT.md`

## Final acceptance criteria

The migration is complete only when GYDSchain independently operates a real
EVM-compatible Proof of Stake network with verified genesis, four functioning
independent validators, genuine stake deposits, real block proposals,
attestations, finality, secure RPC, open full-node participation and a working
explorer — and the old Clique network has been preserved until the owner
explicitly approved production migration.
