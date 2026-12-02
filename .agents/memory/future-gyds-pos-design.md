---
name: Future GYDS PoS design
description: User requirements for a future proof-of-stake network and miner integration.
---

The user plans to connect globally distributed GYDS nodes through an existing VPN. For a future PoS network, they need miner/validator connection endpoints, protection against majority control (described as “50% prevention”), firewall rules, and protection against excessively fast block production.

**Why:** These are explicit future product requirements; the current GYDS node setup uses Clique proof-of-authority and does not provide PoS or a miner URL.

**How to apply:** Keep public wallet RPC separate from validator P2P. Before exposing miner-facing endpoints, design the consensus, validator/staking model, finality and reorganization assumptions, block-slot pacing, and firewall boundaries. Do not claim firewall rules alone prevent majority control.
