# GYDSchain Genesis

Status: Tooling ready. **No genesis generated yet.** The testnet genesis is produced once the owner supplies the inputs listed in section 3.
See also: [CONSENSUS.md](CONSENSUS.md), [ARCHITECTURE.md](ARCHITECTURE.md), [todo-pos.md](todo-pos.md).

## 1. What the genesis is

Every GYDSchain node must start from the same two files:

| File | Layer | Purpose |
|---|---|---|
| `genesis.json` | Execution (Geth) | Chain ID, fork rules, starting balances, deposit contract code |
| `genesis.ssz` + `config.yaml` | Consensus (Lighthouse) | Genesis validators, slot time, fork versions, deposit contract address |

If any byte differs, the node is on a different chain. The execution **genesis block hash** and the **genesis validators root** are the two fingerprints operators compare.

## 2. Fixed parameters (owner decisions, 2027-01-01)

| Parameter | Testnet | Mainnet |
|---|---|---|
| Chain ID / network ID | 198281 | 198282 |
| Start | Clean (no balances copied from the old chain) | Clean |
| Consensus | Proof of Stake from block 0 (no Clique, no PoW) | same |
| Slot time | 12 s, 32 slots per epoch | same |
| Genesis validators | ≥ 4, from ≥ 2 operators | same |
| Stake per validator | 32 GYDS | same |
| Execution forks active at genesis | Shanghai, Cancun, Prague, Osaka | same |
| Consensus forks active at genesis | Altair → Fulu | same |
| Later forks (Gloas/Amsterdam, Heze) | Disabled; scheduled later as planned upgrades | same |
| Gas limit | 60,000,000 | 60,000,000 |
| Deposit contract | Gated (allowlist) contract at `0x00000000219ab540356cBB839Cbe05303d7705Fa` | same |
| Fork versions | `0x<fork byte>030689` | `0x<fork byte>03068a` |
| Delay between ceremony and chain start | 30 min | 2 h |

Fork versions end in the chain ID, so signatures from testnet, mainnet and any public Ethereum network can never be mixed.

Issuance: validators earn the standard Proof of Stake rewards, so the GYDS supply grows over time (see CONSENSUS.md).

## 3. Inputs the owner must provide

Stored in `networks/<net>/` and committed to the repo (public data only, never private keys):

`ceremony-inputs.json` (copy from `ceremony-inputs.example.json`):
- `genesisTimestamp` – Unix seconds, in the future, at most 30 days away. The chain starts at this time plus the delay above.
- `depositAdmins` – cold-wallet or multisig address(es) that manage the validator allowlist.
- `allocations` – every account that starts with GYDS: label, address, whole-GYDS amount. Suggested: treasury multisig, testnet faucet, a small gas balance per operator.

`validators.json` (copy from `validators.example.json`), one entry per genesis validator:
- `operator` – who runs it
- `pubkey` – BLS public key from `ethstaker-deposit-cli` (generated offline by the operator)
- `withdrawalCredentials` – `0x01…` plus the operator's withdrawal address

The input checker rejects: wrong chain IDs, fewer than 4 validators or 2 operators, one operator with more than half the stake, duplicate keys, BLS-only (`0x00`) withdrawals, stakes below 32 GYDS (`0x01` validators must hold exactly 32), zero addresses, publicly known test keys (the generator's default mnemonic, Hardhat accounts), fractional amounts, and start times in the past. It warns when one operator holds a third or more of the stake, because that operator going offline stops finality.

## 4. Running the ceremony

Requirements: Docker, Node.js 20+, `jq`, `sha256sum`. Any machine works; it does not need to be a node.

```
cp networks/testnet/ceremony-inputs.example.json networks/testnet/ceremony-inputs.json
cp networks/testnet/validators.example.json     networks/testnet/validators.json
# edit both files
bash scripts/genesis/run-ceremony.sh testnet
```

What it does:
1. Validates the inputs (`scripts/genesis/build-values.mjs`).
2. Runs the pinned generator: `ethpandaops/ethereum-genesis-generator` 6.2.15, pinned by image digest `sha256:64873c7e…1b7a63`. Its default premine mnemonic and default bootnode are switched off.
3. Checks the output against the plan (`scripts/genesis/check-output.mjs`): chain IDs, fork rules, no Clique, exact balances, no unexpected funded accounts, deposit contract present, same validators and withdrawal credentials.
4. Copies the public files to `networks/<net>/` and writes `MANIFEST.sha256`.

It refuses to overwrite an existing genesis, and the mainnet run also requires `GYDS_MAINNET_CEREMONY_APPROVED=yes`. It never touches `/var/lib/gyds`, `/etc/gyds` or any running node.

After it finishes: review the diff, commit `networks/<net>/`, and send the genesis block hash and validators root to every operator through a second channel (for example a signed message), so a tampered repo cannot go unnoticed.

## 5. Verifying on each node

```
bash scripts/verify-genesis.sh networks/testnet 198281 <genesis-block-hash> --with-geth
```

Checks: every file matches `MANIFEST.sha256`; chain ID is correct on both layers; no Proof of Authority engine; the published hash equals the one received out of band; and, with `--with-geth`, the installed Geth computes the same block 0 in a throwaway folder. The PoS installer (milestone "Node installer for PoS") will run this automatically and stop on any failure.

## 6. Tests

`node --test scripts/genesis/test/*.test.mjs` runs 16 unit tests for the input rules, generated settings and output checks.

## 7. Known limits

- The output checker reads the generator's parsed beacon state (`parsedConsensusGenesis.json`). If a field name differs in practice, the check fails loudly rather than passing; it will be confirmed on the first testnet run.
- The gated deposit contract comes from the generator (source: github.com/pk910/gated-deposit-contract). Its audit and admin procedure are covered in the next milestone, "Permissioned staking contract".
- Bootnodes are not part of the genesis; they are added in the networking stage.
