# GYDSchain Architecture (Proof of Stake target)

Status: Design, approved direction (Geth + Lighthouse, fresh genesis, permissioned deposit contract). Not yet deployed.
See also: [BLOCKCHAIN_ARCHITECTURE_AUDIT.md](BLOCKCHAIN_ARCHITECTURE_AUDIT.md), [CONSENSUS.md](CONSENSUS.md), [todo-pos.md](todo-pos.md).

## 1. Overview

GYDSchain is an independent, EVM-compatible Proof of Stake chain. It reuses the Ethereum client software but has its own genesis, chain IDs, bootnodes, validators and deposit contract. It never connects to Ethereum mainnet or any public testnet.

| Network | Chain ID / Network ID | Native coin |
|---|---|---|
| GYDSchain Mainnet | 198282 | GYDS (18 decimals) |
| GYDSchain Testnet | 198281 | tGYDS (18 decimals) |

GYD is a smart-contract stablecoin (ERC-20, 6 decimals per `chain-spec.json`), deployed after the chain launches.

## 2. Layers on every node

```
            +---------------------------------------------+
  Wallets   |  JSON-RPC HTTP :8545  /  WS :8546            |   (public only on RPC/BOOST, via Nginx+TLS)
  dApps --->|                                              |
            |  Execution layer: Geth                       |
            |   - EVM, state, txpool, devp2p :30303 tcp/udp|
            +----------------------^-----------------------+
                                   | Engine API :8551 (localhost only, JWT /etc/gyds-pos/jwt.hex)
            +----------------------v-----------------------+
            |  Consensus layer: Lighthouse beacon node     |
            |   - fork choice, finality, libp2p            |
            |     :9000 tcp/udp, :9001 udp (QUIC)          |
            |   - beacon REST API :5052 (localhost only)   |
            +----------------------^-----------------------+
                                   | (validators only)
            +----------------------v-----------------------+
            |  Lighthouse validator client                 |
            |   - BLS validator keys, slashing protection  |
            |   - no open ports                            |
            +----------------------------------------------+
```

## 3. Node roles

| Role | Geth | Beacon node | Validator client | Public ports | Notes |
|---|---|---|---|---|---|
| BOOTNODE | full (snap) | yes | no | 30303, 9000, 9001 | Publishes enode + ENR. Holds no keys. At least 2, on different hosts. |
| VALIDATOR | full (snap) | yes | yes | 30303, 9000, 9001 | Approved operators only. RPC bound to localhost. |
| FULL | full (snap) | yes | no | 30303, 9000, 9001 | Anyone can run one. |
| LITE | pruned, path-based state | yes, checkpoint sync | no | 30303, 9000, 9001 | Replaces old LES light mode (removed from Geth). Small disk, fast start. |
| RPC | full | yes | no | + 443 via Nginx | `rpc.netlifegy.com`. Only `eth,net,web3` exposed. Rate limited. |
| BOOST | full | yes | no | + 443 via Nginx | `boost.netlifegy.com`, secondary RPC. Same policy as RPC. |
| ARCHIVE | `--gcmode archive` | yes | no | 30303, 9000, 9001 | Used by the explorer indexer and historical `eth_call`. |
| MAIN / GENESIS | — | — | — | — | No longer a running role. It becomes a one-time offline **genesis ceremony**. The machine that ran it afterwards is an ordinary VALIDATOR + BOOTNODE. |

No node has special authority after genesis. Block production is decided by stake.

## 4. Ports

| Port | Proto | Service | Exposure |
|---|---|---|---|
| 30303 | TCP+UDP | Geth devp2p | Public (or VPN-only in `P2P_SCOPE=vpn`) |
| 9000 | TCP+UDP | Lighthouse libp2p | Public (or VPN-only) |
| 9001 | UDP | Lighthouse QUIC | Public (or VPN-only) |
| 8545 | TCP | Geth HTTP RPC | localhost; Nginx proxies it on RPC/BOOST |
| 8546 | TCP | Geth WS RPC | localhost; Nginx proxies it on RPC/BOOST |
| 8551 | TCP | Engine API | localhost only, never firewall-opened |
| 5052 | TCP | Beacon REST API | localhost only (explorer reads it through the API server) |
| 6060 / 5054 / 5064 | TCP | Metrics (Geth / beacon / validator) | localhost or VPN only |

Testnet runs on its own machines by default. If a testnet must share a host, it uses offset ports (RPC 9545, WS 9546, P2P 30304, libp2p 9100/9101, Engine 8552, beacon API 5152) like the current installer.

## 5. Directories

New PoS installs use new directories so the current Clique data is never touched.

| Path | Contents | Owner / mode |
|---|---|---|
| `/etc/gyds-pos/` | `node.env`, `jwt.hex`, network files (genesis, config.yaml, bootnodes) | root:gyds 0750; `jwt.hex` 0640 |
| `/var/lib/gyds-pos/geth/` | Execution chaindata | gyds:gyds 0700 |
| `/var/lib/gyds-pos/beacon/` | Beacon DB | gyds:gyds 0700 |
| `/var/lib/gyds-pos/validator/` | Validator keystores + slashing-protection DB | gyds-validator:gyds-validator 0700 |
| `/var/log/gyds-pos/` | Logs | gyds:gyds 0750 |
| `/var/backups/gyds-pos/` | Backups | root:root 0700 |

Testnet uses the same layout with the `gyds-pos-testnet` prefix. The existing `/var/lib/gyds`, `/etc/gyds`, `/var/backups/gyds` stay as they are until a migration is approved.

## 6. Network files in the repo

```
networks/
  mainnet/  genesis.json  config.yaml  genesis.ssz  deposit_contract_block.txt  bootnodes.txt  enr.txt  MANIFEST.sha256
  testnet/  (same files)
```

Every node runs `scripts/verify-genesis.sh` before `geth init` and before the beacon node starts. It checks the SHA256 manifest and the computed genesis block hash, and refuses to continue on mismatch.

## 7. Services (systemd)

- `gyds-geth.service` – execution client
- `gyds-beacon.service` – Lighthouse beacon node (starts after geth)
- `gyds-validator.service` – Lighthouse validator client (validators only, doppelganger protection on)
- Existing backup and health timers are kept and extended to cover the beacon and validator data.

## 8. Explorer stack

```
Nodes (ARCHIVE + RPC) --> indexer (PostgreSQL) --> API server --> explorer frontend
          \--> beacon API (validators, epochs, finality) --^
```

- Indexer follows `latest` for display but marks blocks final only once they are behind the `finalized` head.
- Reorgs are detected by comparing stored parent hashes and rolled back.
- Mock nodes are never used in production. See the audit, section 6.6.
