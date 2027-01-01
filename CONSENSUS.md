# GYDSchain Consensus (Proof of Stake)

Status: Design, owner decisions final (2027-01-01). Genesis parameters are in [GENESIS.md](GENESIS.md).

## 1. Model

GYDSchain uses the Ethereum beacon-chain Proof of Stake protocol (Gasper):

- **LMD-GHOST** fork choice picks the head block.
- **Casper FFG** finalizes checkpoints. A finalized block cannot be reverted without at least 1/3 of all stake being slashed.
- Consensus is run by **Lighthouse**; transactions and the EVM are run by **Geth**. They talk over the Engine API.

This replaces Clique Proof of Authority. There is no MAIN signer and no `clique.propose` voting.

## 2. Timing

| Parameter | Default | Notes |
|---|---|---|
| Slot time | 12 s (decided 2027-01-01) | One block proposal per slot (empty if the proposer is offline). |
| Slots per epoch | 32 | Standard preset. |
| Epoch | 6.4 min (12 s slots) | |
| Finality | ~2 epochs ≈ 12.8 min | Needs > 2/3 of active stake attesting. |

## 2a. Network identity

| | Testnet | Mainnet |
|---|---|---|
| Chain ID | 198281 | 198282 |
| Fork versions | `0x<fork byte>030689` | `0x<fork byte>03068a` |

Fork versions end in the chain ID, so validator signatures cannot be replayed between GYDSchain networks or public Ethereum networks.

## 3. Validator admission (permissioned)

Anyone may run a full node. Only approved operators may validate.

1. Operator generates validator keys offline with `ethstaker-deposit-cli`, using the GYDSchain fork version and a withdrawal address they control (`0x01` credentials).
2. Operator sends the public key and deposit data to the GYDSchain validator committee.
3. The committee adds the public key to the allowlist in the **permissioned deposit contract**. The allowlist is controlled by a multisig (recommended 2-of-3 or 3-of-5). Every change emits an event.
4. Operator calls `deposit()` with the stake. The contract rejects any key not on the allowlist, and otherwise emits the exact standard `DepositEvent`, so Lighthouse processes it unchanged.
5. After the deposit is seen by the beacon chain (follow distance + activation queue), the validator becomes active.

Genesis validators are included directly in the beacon genesis state during the genesis ceremony and do not need a deposit transaction.

Removing a validator: the committee removes the key from the allowlist (blocks new deposits), and the operator performs a voluntary exit. A misbehaving validator that will not exit can be forced out only by slashing or by the inactivity leak; the allowlist cannot eject an active key by itself. This is intentional: it keeps the chain's safety independent of the multisig.

## 4. Stake

| Parameter | Value |
|---|---|
| Minimum / activation stake per validator key | 32 GYDS (decided 2027-01-01) |
| Maximum effective balance | 32 GYDS (`0x01`) or up to 2048 GYDS with `0x02` compounding credentials (Pectra) |
| Ejection balance | 16 GYDS |

Changing the 32 GYDS constant requires a custom client build and is not recommended.

## 5. Proposer selection

Each slot, one active validator is chosen as proposer, weighted by effective balance, using the beacon chain's RANDAO randomness. Committees of validators attest to the head and to checkpoints every epoch.

## 6. Rewards, penalties and slashing

- **Rewards** (newly minted GYDS on the beacon chain): for correct, timely attestations, block proposals and sync committee participation. Transaction priority fees go to the proposer's fee recipient on the execution layer. The base fee is burned (EIP-1559).
- **Penalties**: small, for missed or late attestations.
- **Slashing**: for provably malicious actions — double proposal, double vote, or surround vote. A slashed validator loses part of its stake, is force-exited, and the penalty grows if many validators are slashed at the same time.
- **Slashing protection**: every validator client keeps a local database of what it signed. It must be backed up and moved with the keys. Never run the same key on two machines; doppelganger protection is enabled by default.

Supply impact (decided 2027-01-01): standard PoS issuance. GYDS is no longer a fixed 3,000,000,000 supply; the new chain starts clean, with only the genesis allocations listed in `networks/<net>/ceremony-inputs.json`.

## 7. Exits and withdrawals

- Voluntary exit is signed by the validator key and goes through the exit queue.
- After exit, the balance is withdrawn automatically to the withdrawal address (Capella/Shanghai withdrawals are active from genesis).
- Partial withdrawals of rewards above the effective balance happen automatically.

## 8. Liveness and recovery

- Blocks continue as long as at least one validator is online.
- Finality requires more than 2/3 of active stake online and in agreement.
- If finality stops for more than 4 epochs, the **inactivity leak** starts: offline validators lose stake progressively until online validators again hold > 2/3, and finality resumes.
- Recovery runbook (to be written in VALIDATORS.md): identify offline operators, bring nodes back, check that clients are on the same fork and genesis, never import keys on a second machine "to help".

## 9. Validator set sizing

- Minimum at launch: **4 validators from at least 2 independent operators** (decided 2027-01-01; enforced by `scripts/genesis/build-values.mjs`).
- With 2 validators, losing one stops finality. With 4 balanced validators, one can be offline and the chain still finalizes. With only 2 operators, either operator going fully offline stops finality (blocks continue); a third operator removes this risk.
- No single operator may hold more than 1/2 of the genesis stake (rejected by the ceremony checker); holding 1/3 or more triggers a warning. An operator with > 2/3 could finalize anything alone.

## 10. What stays EVM-compatible

- Same EVM as Ethereum with Shanghai, Cancun, Prague and Osaka rules active at genesis (consensus forks Altair to Fulu at epoch 0). Gloas/Amsterdam and Heze stay disabled until scheduled as planned upgrades.
- Solidity, ERC-20/721/1155, MetaMask, ethers.js, web3.js, Hardhat and Foundry work unchanged.
- `eth_getBlockByNumber("finalized" | "safe")` is available for apps that need finality.
