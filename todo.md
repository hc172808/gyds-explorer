# GYDS Explorer and Blockchain TODO

Use this checklist to track blockchain code review and production deployment.
Keep the existing application architecture and use **npm only**. This document
records planned work; unchecked items are not claims that work is complete.

## Progress tracking

- Read this file before development and resume from the first applicable
  unfinished item.
- Mark verified completions `[x]`, leave unfinished work `[ ]`, and mark
  blocked work `[!]` with the reason and what is needed to unblock it.
- Update this file after each development task while preserving earlier
  project history.

## Blockchain codebase review — added 2026-11-20

Review every maintained blockchain subsystem before changing it. Keep the
production Geth node path separate from Replit's disposable test RPC nodes.
Treat `.migration-backup/blockchain-go/` as an archived prototype, not the
production node implementation. Do not inspect or copy private keys or secrets.

### Coverage map

- [x] **Chain identity and denominations** — `chain-spec.json`,
      `node.env.example`, `node.testnet.env.example`,
      `scripts/check-decimals.mjs`, and the Go chain/network configuration.
- [x] **Node setup and operations** — `node-setup.sh`, `node-verify.sh`,
      `pre-launch-check.sh`, `fix-gyds-node-tools.sh`, `deploy.sh`, `update.sh`,
      `scripts/replit-node.sh`, `scripts/replit-test-node.mjs`,
      `scripts/src/local-node.mjs`, `scripts/fix-gyds-enode.sh`,
      `scripts/gyds-enode`, and the node-health/update helper scripts.
- [x] **API, RPC, and node catalog** — `artifacts/api-server/src/routes/rpc.ts`,
      `artifacts/api-server/src/routes/nodes.ts`,
      `artifacts/api-server/src/routes/faucet.ts`, and related network/faucet
      database schemas and API contracts.
- [x] **Explorer and wallets** — `artifacts/solana-explorer/src/lib/` network,
      RPC, wallet-provider, token-deployment, and contract artifact files;
      block/transaction/wallet pages; and RPC/network/wallet UI components.
- [x] **Contracts and token assets** — `token-contract.sol`,
      `contracts/GYDSDexTestnet.sol`,
      `artifacts/solana-explorer/src/lib/TGYDTestToken.sol`, and their compiled
      contract artifacts (source/ABI reviewed; bytecode recompilation is
      blocked because the declared `solc` dependency is not installed here).
- [x] **Block indexer** — `indexer/indexer.js`, `indexer/helpers.js`, its
      package manifest, and tests.
- [x] **Archived Go prototype** — all tracked code and tests under
      `.migration-backup/blockchain-go/`, including chain/state/transaction
      rules, consensus, networking, crypto, storage, node entry points, and
      deployment helpers.

### Review and verification

- [x] Record which files are active production code, local-only test support,
      generated artifacts, or archived prototypes.
- [x] Check chain IDs, genesis/network settings, coin units, block/transaction
      validation, rewards, signature checks, RPC exposure, and wallet routing
      agree across the active components.
- [x] Check operational scripts for safe defaults, explicit network selection,
      reliable failure handling, and protection of persistent node state.
- [x] Add or update focused tests for confirmed correctness issues; do not
      change production behavior solely to make a test pass.
- [!] Run applicable Go tests/race checks, explorer and API tests, indexer
      tests, type checks, decimal validation, and clean production builds.
- [x] Fix confirmed issues in small subsystem-sized changes and update this
      checklist with results and any dependency or live-node blockers.
- [x] Keep public live-network connection and production deployment work in
      their separate approval steps.

### Audit results — 2026-11-20

- [x] Active production is the Geth-based node, Express API, React explorer,
      PostgreSQL node catalog, and PostgreSQL-backed block indexer.
- [x] Replit disposable RPC simulators and launcher scripts are development
      support only; generated Solidity JSON files are build outputs; the Go
      implementation under `.migration-backup/` is an archived prototype.
- [x] Made block, transaction, and address index writes atomic per block so a
      partial database failure cannot leave a block cursor ahead of its rows.
- [x] Enforced Mainnet-only GYD deployment and minting in the shared deployment
      path and admin mint panel; minting now resolves the authenticated wallet.
- [x] Queued the Testnet reset marker before clearing faucet cooldown records,
      preventing a missing or unwritable marker directory from clearing claims.
- [x] Redacted RPC URL credentials from node verification output and allowed
      `boost` nodes through pre-launch validation.
- [x] Corrected the Mainnet token helper's constructor arguments and whole-token
      supply handling; it now needs only a public deployer address, not a key.
- [x] Updated the archived Go pending-transaction path to validate against its
      configured chain ID.
- [!] The archived Go prototype also has production-blocking limitations:
      P-256 rather than Ethereum secp256k1 signatures, validator eligibility
      that does not stop non-validator mining, unverified LiteNode proofs,
      indexer cursor advancement despite storage errors, and block transactions
      validated against one pre-block state. Keep this prototype out of service.
- [!] Full archived Go tests need dependencies blocked in this Replit
      environment (`goleveldb` and `x/crypto`); dependency-free network and
      consensus tests pass.
- [!] The Solidity compiler is declared but absent from installed modules, so
      compiled bytecode could not be regenerated for artifact comparison.
- [!] No reachable GYDS Mainnet RPC is configured in this workspace; live-chain
      verification and publishing remain separate approved work.

### Audit recheck — 2026-11-22

- [x] Classified the maintained Geth setup/operation scripts, Express API and
      PostgreSQL node catalog, React explorer/wallet, block indexer, and
      Solidity sources as production code; Replit node launchers/gateways as
      local test support; Solidity JSON artifacts as generated compiler
      outputs; and `.migration-backup/blockchain-go/` as archived prototype.
- [x] Fixed peer-node setup to validate an existing genesis file's chain ID
      and run `geth init` for it instead of silently skipping initialization.
- [x] Prevented oversized supply strings from wrapping in Bash integer math
      before the Mainnet cap and Testnet fixed-supply checks.
- [x] Made `node-verify.sh` and `pre-launch-check.sh` select the correct
      Mainnet/Testnet chain and network IDs, RPC/service/data-directory
      defaults, and Testnet ports; mismatched pre-launch IDs now block launch.
- [x] Added focused shell-helper and node-verifier regression tests.
- [x] Explorer tests (31), indexer tests (5), node/setup tests (4), all
      workspace typechecks, decimal validation, shell syntax checks, explorer
      production build, and API production build passed.
- [!] Full archived Go tests are blocked by uncached `goleveldb` and
      `golang.org/x/crypto`; dependency-free network-identity and consensus
      tests pass.
- [!] `npm run compile:tgyd-token` is blocked because `solc` is declared but
      not installed in this workspace; generated contract bytecode could not
      be compared with source.
- [!] Exact Mainnet genesis identity and live Geth behavior remain unverified:
      chain ID alone does not prove two nodes use the same genesis file, and no
      reachable Mainnet RPC is configured. Verify a trusted genesis hash on an
      isolated staging node before promoting additional peers.
- [!] The production build reports an existing large JavaScript chunk warning;
      this audit did not change frontend bundling.

## Target production environment

- [!] Ubuntu 22.04 — blocked because this workspace cannot inspect the separate
      production host; need `lsb_release -a` output from that server.
- [ ] Node.js `22.18.0` or newer
- [ ] npm as the package manager
- [ ] PostgreSQL
- [ ] Nginx
- [ ] PM2
- [ ] Production deployment outside Replit

## 1. Remove pnpm enforcement

- [ ] Inspect the root `package.json` and every package/workspace
      `package.json`.
- [ ] Inspect `preinstall`, `install`, `postinstall`, and `prepare` scripts.
- [ ] Remove any script that blocks npm with messages such as
      `Use pnpm instead`.
- [ ] Ensure `npm install` is allowed.
- [ ] Do not add a pnpm requirement or pnpm-only configuration.
- [ ] Do not automatically delete `package-lock.json`.
- [ ] Do not automatically delete `yarn.lock` unless there is a documented,
      legitimate reason.

## 2. Require a compatible Node.js version

- [ ] Review all dependency engine requirements and deployment assumptions.
- [ ] Update the appropriate `package.json` `engines` field to clearly require
      Node.js `>=22.18.0`.
- [ ] Account for dependencies that require Node 22 or newer, including:
      `@scalar/helpers`, `@scalar/json-magic`, `@scalar/openapi-parser`,
      `commander@15`, and `orval@8.26.0`.
- [ ] Update deployment setup so it installs and verifies Node 22, not Node 20.
- [ ] Verify on the server with:

      node --version

  The result must be `v22.18.0` or newer.

## 3. Use the public npm registry

- [ ] Search the entire repository for:
  - `package-firewall.replit.local`
  - `.npmrc`
  - `npm_config_registry`
  - npm registry overrides
  - custom package registries
  - Replit-specific package installation settings
- [ ] Remove project configuration that redirects package downloads through
      Replit's internal package firewall.
- [ ] Ensure production npm resolves packages from:

      https://registry.npmjs.org/

- [ ] Check the effective registry on the server with:

      npm config get registry

- [ ] Confirm it prints `https://registry.npmjs.org/` and does not reference
      `package-firewall.replit.local` or another internal registry.
- [ ] Investigate and eliminate errors such as:
      `npm error 409 Conflict - GET http://package-firewall.replit.local/npm/...`

## 4. Make `package-lock.json` npm-compatible

- [ ] Review the existing `package-lock.json` for npm compatibility,
      workspace links, registry URLs, and stale package-manager metadata.
- [ ] Regenerate the lockfile with npm if it is stale or contains invalid
      dependency resolution data.
- [ ] Do not use pnpm or yarn to regenerate dependencies.
- [ ] Prefer this clean installation command:

      npm install

- [ ] If peer dependency resolution requires it, support:

      npm install --legacy-peer-deps

- [ ] Confirm installation does not require:
  - `pnpm install`
  - `yarn install`
- [ ] Record whether `package-lock.json` was regenerated and why.

## 5. Verify npm workspaces

- [ ] Review the root workspace declarations and all workspace package names.
- [ ] Confirm local workspace dependencies resolve correctly under npm.
- [ ] Verify the main explorer build:

      npm run build --workspace=@workspace/solana-explorer

- [ ] Verify the root build:

      npm run build

- [ ] Verify any additional package or workspace build commands used by the
      deployment script.
- [ ] Keep the existing workspace layout; do not migrate it to pnpm or
      restructure the repository.

## 6. Fix the deployment script

- [ ] Inspect `deploy.sh`, `update.sh`, setup scripts, PM2 configuration, and
      any related deployment helpers.
- [ ] Change any `NODE_VERSION="20"` or equivalent Node 20 setup to Node 22.
- [ ] Ensure the deployment process enforces or verifies Node.js
      `>=22.18.0`, rather than merely installing an unspecified Node 22.
- [ ] Keep npm commands in the deployment script.
- [ ] Do not replace npm commands with pnpm commands.
- [ ] Ensure the script installs dependencies, builds the correct workspaces,
      and starts the expected production processes.
- [ ] Confirm the script is safe to run on Ubuntu 22.04 with Nginx and PM2.

## 7. Audit every package manifest

- [ ] Review the root `package.json`.
- [ ] Review the package manifest for the API service.
- [ ] Review `indexer/package.json`.
- [ ] Review any `feature-gate-service/package.json`.
- [ ] Review every other `package.json` found under workspace/package
      directories.
- [ ] Remove any pnpm-only installation requirement.
- [ ] Remove any Replit-specific registry configuration.
- [ ] Check scripts, `engines`, package-manager fields, local `file:` links,
      and workspace dependency declarations for npm compatibility.

## 8. Audit all package lifecycle and run scripts

- [ ] Search all package manifests and shell scripts for:
  - `preinstall`
  - `install`
  - `postinstall`
  - `prepare`
  - `build`
  - `dev`
  - `start`
- [ ] Remove scripts that intentionally block npm.
- [ ] Confirm build and start scripts use commands available on the target
      Ubuntu server.
- [ ] Confirm development-only Replit behavior is not required for production.
- [ ] Preserve scripts that are legitimate and package-manager neutral.

## 9. Keep the scope limited

- [ ] Do not rewrite the application.
- [ ] Do not change the database schema unless a build fix absolutely
      requires it.
- [ ] Do not change the configured RPC endpoints.
- [ ] Do not change the frontend architecture.
- [ ] Do not migrate package managers.
- [ ] Do not make unrelated dependency upgrades or refactors.
- [ ] Do not replace npm with pnpm or add pnpm-only requirements.

## 10. Verify from a clean state

Perform this verification on a clean Ubuntu checkout after the changes:

      npm --version
      node --version
      npm config get registry
      npm install --legacy-peer-deps
      npm run build

- [ ] Confirm Node is `22.18.0` or newer.
- [ ] Confirm npm is the active package manager.
- [ ] Confirm the registry is exactly `https://registry.npmjs.org/`.
- [ ] Confirm dependency installation completes without the Replit package
      firewall.
- [ ] Confirm the full build completes successfully.
- [ ] If `npm install` works without peer compatibility overrides, prefer and
      document the simpler `npm install` command.
- [ ] Test the production process under PM2.
- [ ] Test the application through Nginx.
- [ ] Check relevant application, PM2, Nginx, and deployment logs.

## 11. Final repository search and warning report

Run a final search for:

- [ ] `Use pnpm instead`
- [ ] `pnpm`
- [ ] `package-firewall.replit.local`
- [ ] `replit.local`

- [ ] Report every remaining occurrence.
- [ ] Explain why each remaining occurrence is legitimate, such as historical
      documentation or a non-production Replit helper.
- [ ] Remove every occurrence that affects npm installation or standalone
      production deployment.
- [ ] Record remaining dependency warnings, peer dependency warnings, engine
      warnings, and known runtime limitations.

## 12. Final handoff summary

After implementation, provide a concise handoff containing:

- [ ] Files changed.
- [ ] Node.js version requirement.
- [ ] npm registry configuration.
- [ ] Confirmation that npm is the package manager.
- [ ] Whether `package-lock.json` was regenerated.
- [ ] Exact Ubuntu deployment commands.
- [ ] Remaining warnings or dependency issues.
- [ ] Any required environment variables or external services, without
      committing secrets.

## Expected Ubuntu deployment sequence

Adapt paths and service names to the final deployment script, but the
documented production flow should be approximately:

      cd /path/to/gyds-explorer
      node --version
      npm --version
      npm config set registry https://registry.npmjs.org/
      npm config get registry
      npm install --legacy-peer-deps
      npm run build
      pm2 start <production-process-or-ecosystem-config>
      pm2 save
      sudo systemctl reload nginx

The final handoff must replace `<production-process-or-ecosystem-config>` with
the exact command supported by the repository after the deployment scripts have
been reviewed.

## Useful repository search commands

      find . -name package.json -o -name .npmrc -o -name package-lock.json
      grep -RInE 'Use pnpm instead|pnpm|package-firewall\.replit\.local|replit\.local|npm_config_registry' . --exclude-dir=node_modules --exclude-dir=.git
      npm config get registry
      npm ls

## Notes for future contributors

- This checklist intentionally describes the requested production work rather
  than silently applying it.
- Update each checkbox as the corresponding change or verification is
  completed.
- Add a dated note below when a decision, warning, or deployment constraint is
  discovered.

### Decision and verification log

- Date:
- Person/agent:
- Changes made:
- Commands run:
- Results:
- Remaining warnings:

### Deployment milestone status — 2026-08-23

- [x] Added Node.js `>=22.18.0` and npm `>=10` engine requirements to the
      root, explorer, API, and indexer package manifests.
- [x] Added the public npm registry to `.npmrc`.
- [x] Regenerated `package-lock.json` with npm against
      `https://registry.npmjs.org/`; verified there are no internal
      `replit.local` URLs in the lockfile.
- [x] Updated `deploy.sh` to install Node 22 and validate the full
      `22.18.0` minimum instead of checking only the major version.
- [x] Updated `update.sh` to enforce Node `22.18.0+` and the public npm registry.
- [x] `bash -n deploy.sh`, `bash -n update.sh`, and package JSON parsing pass.
- [x] Explorer and mockup preview workflows start successfully after npm
      dependencies were installed.
- [ ] Run the final clean Ubuntu verification on Node `22.18.0+`; this Replit
      environment currently has Node `v20.20.0`, so engine warnings are expected
      here.
- [ ] The optional API workflow requires `API_SECRET_KEY` or `JWT_SECRET_KEY`;
      do not reuse `SESSION_SECRET` without explicit approval. The API package
      builds successfully but will not start without its required secret.
- [ ] The npm install reported four moderate audit vulnerabilities and one
      deprecated dependency warning; review them on Node 22 before production.
- [x] Added default `PORT` and `BASE_PATH` values to the explorer and mockup
      build/preview scripts so `npm run build` works without Replit-only
      environment injection.
- [x] Full `npm run build` passed, including library typechecks, API build,
      mockup build, and explorer build.
- [x] Explorer and mockup workflows were restarted successfully after the
      build-script changes.

---

# GYDSChain and GYD token product TODO

This section extends the deployment checklist with the requested coin identity,
branding, wallet configuration, and token setup. It describes work to be
implemented later; the values below are the requested defaults and must be
verified before a production deployment.

## 13. Define the two assets clearly

- [ ] Treat **GYDSChain** as the network's native coin:
  - Full name: `GYDSChain`
  - Symbol: `GYDS`
  - Requested mainnet genesis supply target: `3,000,000,000 GYDS`
  - Native decimals: `18` (must be verified against the chain protocol and
    genesis configuration).
- [ ] Treat **GYD** as a separate token deployed on GYDSChain:
  - Token name: `GYD` or the final approved full name
  - Symbol: `GYD`
  - Initial supply: `0 GYD`, with owner-authorized minting on demand.
  - Intended value: pegged to USD at `1 GYD = 1 USD`, subject to the backing
    and redemption design below.
- [ ] Do not represent the native GYDS coin as an ERC-20 contract. Its balance
      and supply are part of the network/genesis or protocol configuration.
- [ ] Do not invent a GYD contract address. The address only exists after the
      GYD contract is deployed on chain and the deployment transaction
      confirms.
- [ ] Document supply policy before mainnet deployment:
  - GYDS: `3B` configured genesis allocation; changing an initialized chain's
    supply requires a separate migration decision.
  - GYD: zero initial supply and owner-authorized minting on demand; the current
    contract does not enforce a maximum or verify reserves.
- [ ] Record the smallest unit and display precision for both assets, and use
      integer base units for all balances and supply calculations:
  - GYDS: 18 decimals (`1 GYDS = 1,000,000,000,000,000,000` base units).
  - GYD: 6 decimals (`1 GYD = 1,000,000` base units).

## 14. Add coin logo and project information

- [x] Add a supported way to provide a GYDSChain logo without changing source
      code for each deployment:
  - Preferred: a checked-in public asset at
        `artifacts/solana-explorer/public/assets/gyds-logo.svg`.
  - Optional: a configurable public HTTPS logo URL.
- [ ] Add validation for logo files:
  - PNG, SVG, or WebP only.
  - Provide a square image with a documented minimum resolution.
  - Reject unsafe SVG content or sanitize SVG before displaying it.
  - Do not allow arbitrary filesystem paths or untrusted HTML.
- [x] Add the initial configurable wallet metadata:
  - Coin/network name: `GYDSChain`
  - Native symbol: `GYDS`
  - Short description and full “About GYDSChain” text
  - Official website, documentation, explorer, and support links
  - Logo URL or public asset path
  - Chain ID: `198282` (`0x3068a`)
  - Primary and secondary RPC URLs
- [ ] Display the logo and About information consistently in the explorer
      header, network information view, footer, token/network metadata, and
      wallet-add flow where appropriate.
- [ ] Add an admin or configuration screen only if this information must be
      edited at runtime; otherwise use build-time public configuration.
- [ ] Ensure public branding values are not treated as secrets and do not place
      private keys, deployer seed phrases, or credentials in `VITE_*` variables.

## 15. Add environment configuration

- [x] Add documented public configuration entries to `.env.example` and the
      explorer's environment documentation. Suggested names:

      VITE_NATIVE_COIN_NAME=GYDSChain
      VITE_NATIVE_COIN_SYMBOL=GYDS
       VITE_NATIVE_COIN_DECIMALS=18
      VITE_NATIVE_COIN_SUPPLY=3000000000
       VITE_NATIVE_COIN_LOGO_URL=/assets/gyds-logo.svg
      VITE_NATIVE_COIN_DESCRIPTION=
      VITE_GYD_NAME=GYD
      VITE_GYD_SYMBOL=GYD
       VITE_GYD_DECIMALS=6
      VITE_GYD_INITIAL_SUPPLY=0
      VITE_GYD_MAX_SUPPLY=
      VITE_GYD_PEG_CURRENCY=USD
      VITE_GYD_PEG_VALUE=1
      VITE_GYD_TOKEN_ADDRESS=

- [ ] Keep the actual GYD contract address empty until deployment, then set
      it to the checksummed address returned by the deployment.
- [ ] Decide whether `VITE_GYD_PEG_VALUE` is only display metadata or is used
      by application logic. It must not be presented as proof that the token
      is actually backed or redeemable.
- [ ] Clarify the requested “piggy USD” wording before implementation. The
      intended requirement appears to be “pegged to USD”; record the final
      legal/product wording and backing model.
- [ ] Keep all private deployment credentials in the server secret manager or
      wallet tooling. Never commit them to `.env`, `.env.example`, source
      control, or the browser bundle.
- [ ] Add runtime validation for required values:
  - Valid non-empty names and symbols.
  - Whole-number supplies that fit the chosen decimals.
  - A valid EVM contract address when `VITE_GYD_TOKEN_ADDRESS` is set.
  - A valid HTTPS logo URL when a URL is used.
  - No negative supply or silently truncated numeric values.

## 16. Establish GYDS native supply

- [ ] Locate the actual GYDSChain genesis, node, or protocol configuration
      that controls native coin supply. The explorer alone cannot mint or
      change the native coin supply.
- [ ] Configure or verify the requested `3,000,000,000 GYDS` supply at the
      protocol level.
- [ ] Define the initial distribution:
  - Genesis allocation wallet(s).
  - Treasury, validator, faucet, or ecosystem allocations.
  - Vesting and unlock rules, if any.
  - Transaction-fee policy and whether fees are burned or paid to validators.
- [ ] Decide whether the 3B amount is fixed forever or whether additional
      issuance is possible under consensus rules.
- [ ] Generate and securely record the genesis/deployment artifacts needed by
      validators. Do not store private keys in the repository.
- [ ] Verify total native supply from an independent node/RPC query and show it
      in the explorer's supply page.
- [ ] Add tests for base-unit conversion, total supply display, and rounding.

## 16A. Build and operate the GYDSChain blockchain and nodes

- [ ] Confirm the production consensus and execution stack:
  - Geth/EVM version and supported hardfork.
  - Consensus mode, validator authority, block time, gas limit, and chain ID.
  - Native GYDS uses an `18`-decimal base-unit/display convention. EVM does not
    store native-currency decimal metadata, so every wallet, RPC integration,
    and gas display must implement the convention consistently.
  - Genesis file, alloc accounts, premines, validator set, and bootnodes.

### Block creation and validation — explanation and current code

A signed transaction does **not** create a block by itself. The RPC node checks
and relays it into a transaction pool. A block producer selects eligible
transactions, executes them through the EVM, and proposes a block. The
consensus engine then decides whether the producer is allowed to seal it.
Other nodes check the parent, signer/consensus proof, transactions, and resulting
state before accepting the block. A block can contain transactions, or it can
be empty; the consensus timing and client policy determine whether empty blocks
are produced.

**What this repository currently configures:**

- `node-setup.sh` creates a Geth Clique proof-of-authority chain with
  `clique.period: 5`. The main node and authorized validator nodes run with
  `--mine`; in this Clique configuration, “mining” means a permitted signer
  seals a block, not proof-of-work hashing. Validators must be authorized with
  Clique’s signer-voting mechanism. This setup does not use GYDS staking or
  proof-of-stake.
- The five-second Clique period is a block-timing target/minimum, not a promise
  that a user transaction arrived. Verify the pinned Geth version’s idle/empty
  block behavior on staging; a growing block height alone does not prove
  transactions are being processed.
- The normal Replit API workflow defaults to `REPLIT_USE_MOCK_NODES=1` and runs
  `scripts/replit-test-node.mjs`. That test service advances a synthetic block
  height with time and returns deterministic mock data; it does not maintain a
  real transaction pool, execute transactions, or run consensus. Do not treat
  its blocks, balances, or transaction hashes as real chain activity.
- `scripts/replit-node.sh` is a separate disposable Geth/Clique development
  launcher. `chain-spec.json` only describes coin metadata/decimals; it is not
  the genesis file or the block-production implementation.
- `scripts/replit-node.sh` and its API development wrapper now default both
  chain ID and network ID to `198281` for development. Existing genesis/data
  directories still need to be checked before reusing them with this default.
- Both node setup scripts are pinned to Geth 1.13.15 for Clique support. Geth
  documents Clique as deprecated starting in v1.14; do not upgrade that client
  without choosing and testing a supported consensus migration.

**Read-only production configuration audit:**

- `node-setup.sh` pins Geth `1.13.15-c5ba367e`, enforces production chain and
  network IDs `198282`, and generates a Clique genesis with a five-second
  period, epoch `30000`, and a `30,000,000` gas limit. It activates hardfork
  rules through London at block zero; later fork rules are not explicitly
  configured in this genesis template and need a deliberate compatibility
  decision.
- The genesis template starts with the main account as its initial Clique
  signer. Main and validator nodes unlock signer accounts for Geth sealing;
  key custody and recovery must be designed before production use.
- Production genesis is generated from the chosen main signer and allocation
  inputs rather than one checked-in, reviewed artifact. Other nodes are told to
  copy the main genesis, but the setup does not enforce one expected genesis
  hash across the network. Archive the exact reviewed genesis and verify the
  same hash on every node before joining it.
- `NATIVE_DECIMALS=18` is enforced by the setup script, and genesis allocations
  multiply whole GYDS by `10^18`. The project decimals checker passes for GYDS
  `18` and GYD `6`; that verifies repository consistency, not compatibility with
  generic wallets or external RPC clients.
- RPC and boost roles default to public RPC. They bind HTTP/WS to all interfaces
  and allow wildcard host/origin settings; the setup warns operators to put
  Nginx in front but does not configure TLS, rate limits, or a method allowlist.
  Do not expose these endpoints publicly without that separate protection.
- Main and validator signing accounts are unlocked by Geth with
  `--allow-insecure-unlock`; password files and keystores are stored on the
  node. File permissions are restricted, but an external signer/HSM, key
  rotation, and recovery procedure are not configured.
- London fee-market rules and a 30-million gas limit are configured, but
  minimum fees, priority-fee policy, block reward/issuance, and fee distribution
  are not defined as a GYDSChain policy. The Replit mock's fixed fee values are
  not evidence of real Geth fee behavior.
- The setup includes log rotation, a local nightly backup, and basic peer/stall
  health checks. It does not establish off-site encrypted backups, restore
  drills, externally retained metrics, or the full alert coverage listed below.
- The normal API workflow still uses the synthetic test node. No Geth binary is
  installed or cached in this workspace, so real Clique idle-block production,
  transaction execution, and multi-node validation have not been tested here.
  Do not treat the mock RPC’s changing block height as staging evidence.

**Consensus and block-lifecycle work to complete later:**

- [ ] Confirm whether production will remain Clique proof-of-authority or move
      to another supported consensus design. If “stake” is required, specify
      the actual proof-of-stake engine, stake/deposit rules, validator selection,
      rewards/penalties, and finality; adding a staking balance alone does not
      make a Clique chain proof-of-stake.
- [ ] Decide and document the target block interval and idle policy:
  - Should authorized signers create empty blocks when the transaction pool is
    empty, or wait for pending transactions?
  - What is the acceptable block-time drift and what should the explorer show
    when no signer is available?
- [ ] Run a multi-node staging test with no transactions, then with one signed
      transaction. Record block timestamps/heights, transaction-pool contents,
      receipt, balances/state before and after, signer identity, and whether all
      nodes agree on the same canonical head.
- [ ] Test transaction validation: wrong chain ID, invalid signature, reused
      nonce, low fee, insufficient balance, gas-limit failure, and duplicate
      submission. Confirm rejected transactions never change chain state.
- [ ] Define signer onboarding/removal, required signer participation, key
      custody/rotation, failover, and monitoring for a stalled chain.
- [x] Align Replit development chain/network IDs to `198281` and confirm the
      production setup enforces `198282`. The API RPC returned `0x30689` /
      `198281` after restart; no standalone Geth data directory existed.
- [ ] Confirm staging uses `198283` with its own genesis and data directory.
      Never reuse a data directory across these genesis configurations or reset
      existing chain data without the explicit reset confirmation.

### Plan 12: Switch safely between Mainnet, Testnet, and custom RPC

Goal: Make the explorer switch between Mainnet (`198282`), Testnet (`198281`),
and a user-supplied Custom RPC, while Mainnet and Testnet run simultaneously on
one server with separate services, data directories, and ports. Keep staging
(`198283`) independent.

- [x] Provide distinct production network targets in the explorer:
  - Mainnet: chain ID `198282`.
  - Testnet: chain ID `198281`.
  - Custom RPC: use the URL entered by the user.
  Switching targets must change the RPC endpoint and expected chain identity,
  not only the displayed label.
- [x] Configure Mainnet and Testnet to run independently on one server:
  - Use separate node processes/service units, data directories, genesis
    configurations, logs, and backups. Mainnet uses HTTP/WS/P2P/metrics ports
    `8545/8546/30303/6060`; Testnet uses `9545/9546/30304/6061`.
  - Assign and document nonconflicting ports for HTTP RPC, WebSocket RPC, P2P,
    and metrics/health endpoints. Set the exact port numbers in the deployment
    configuration and matching firewall rules.
- [x] Configure separate Mainnet and Testnet RPC endpoints and expected chain
  IDs in the explorer and API. Validate each endpoint's `eth_chainId` before
  serving it for the selected network.
- [x] Ensure Custom RPC selection routes explorer requests to the entered URL
      and clearly reports the chain ID returned by that endpoint; reject invalid
      non-HTTP(S) custom endpoints and cover chain-ID discovery in RPC tests.
- [ ] Keep staging chain ID `198283` separate from Testnet `198281`; if staging
  runs on the same server, give it its own data directory and nonconflicting
  ports as well.
- [ ] Verify both nodes run concurrently on one host, their ports do not
  collide, and the explorer displays data from the selected chain.

- [x] Configure Testnet native coin `TGYDS` with a 1,000,000-token genesis
  supply and 5,000 TGYDS allocated to the configured admin wallet.
- [x] Add the Testnet-only `TGYD` token with 5,000 initial tokens for the admin
  wallet and an immutable 1,000,000-token maximum supply.
- [x] Add a Testnet faucet button for 100 TGYDS and 100 TGYD per wallet every
  24 hours, with persistent API rate limits and an on-chain TGYD cooldown.
- [x] Set the exhaustion policy to reset the whole Testnet when faucet reserves
  are exhausted. This erases Testnet balances, history, and the TGYD contract.
- [ ] Add a guarded Testnet-only reset service and define how TGYD is redeployed
  after each reset; Mainnet state must never be touched.
- [ ] Initialize the Testnet node and deploy TGYD from the authorized admin
  wallet; configure the private faucet RPC and deployed token address on the
  server. This requires a wallet-signed deployment transaction.

- Reference: [Clique consensus specification (EIP-225)](https://eips.ethereum.org/EIPS/eip-225)
  and [Geth private-network documentation](https://geth.ethereum.org/docs/fundamentals/private-network).

- [ ] Produce a reproducible genesis process:
  - Keep a reviewed genesis template without private keys.
  - Generate genesis artifacts from a clean, documented process.
  - Hash and securely archive the exact production genesis file.
  - Ensure every production node uses the same chain ID and genesis hash.
- [ ] Define node roles and permissions:
  - Public RPC/read node.
  - Private validator/sealer node.
  - Bootnode/peer-discovery node.
  - Explorer/indexer node.
  - Backup or disaster-recovery node.
  - Never expose validator signing or admin RPC methods publicly.
- [ ] Provision at least two geographically separate production nodes and one
      recovery node with firewall rules, private peer networking, SSH hardening,
      automatic security updates, encrypted disks, and restricted operators.
- [ ] Configure peer discovery and static peers with authenticated,
      documented enode identities. Do not put node private keys or enodes with
      sensitive credentials in the repository.
- [ ] Configure RPC security:
  - HTTPS/TLS, domain allowlist, rate limits, request-size limits, and abuse
        protection.
  - Public methods only on public RPC nodes.
  - Admin, debug, personal, miner, and signing namespaces disabled externally.
  - Separate authenticated internal RPC for operations.
- [ ] Configure transaction and gas policy:
  - Minimum gas price, base-fee rules, gas limit, and fee recipient/burn rules.
  - Verify how 18-decimal GYDS interacts with EVM wallet display and gas math.
  - Document whether users need GYDS for gas before they can send tokens.
- [ ] Run health checks for block height, peer count, consensus progress, RPC
      latency, chain ID, genesis hash, disk space, memory, CPU, and clock drift.
- [ ] Add monitoring and alerts for halted blocks, validator loss, peer loss,
      RPC errors, reorgs, disk exhaustion, abnormal gas usage, and unauthorized
      configuration changes.
- [ ] Configure log rotation, metrics retention, encrypted backups, restore
      drills, node resynchronization procedures, and documented rollback limits.
- [ ] Define upgrade operations:
  - Staging/testnet rehearsal.
  - Version compatibility matrix.
  - Governance/approval and maintenance window.
  - Coordinated validator upgrade and rollback plan.
  - Post-upgrade chain ID, block, RPC, and contract compatibility checks.
- [ ] Test node restart, validator failure, bootnode failure, RPC failover,
      database corruption recovery, chain re-sync, time drift, and network
      partition scenarios before mainnet.

## 17. Design and deploy GYD

- [ ] Decide the token standard supported by GYDSChain. The current code and
      wallet flow assume an EVM-compatible ERC-20 token.
- [ ] Review `token-contract.sol` and the generated artifact before production.
      The current template supports configurable name, symbol, decimals,
      initial supply, owner, minting, burning, and ownership transfer, but it
      does not by itself create USD reserves, an oracle, redemption, audits, or
      compliance controls.
- [ ] Create a production-specific GYD contract configuration:
  - Name and symbol fixed to the approved values.
  - Decimals fixed to `6` and documented for GYD.
  - Initial supply and maximum supply set according to the approved tokenomics.
  - Minting disabled for a fixed-supply token, or strictly controlled if
      reserves-backed issuance is required.
  - Burning behavior defined for redemption.
  - Ownership and admin roles secured with a multisig or approved custody
      process rather than a personal hot wallet.
- [ ] Define and enforce an on-chain GYD maximum if one is required; the current
      owner-mintable contract has no maximum supply.
- [ ] Implement the approved GYD minting model:
  - Minting is on demand only through an authorized on-chain minter role.
  - Admin minting requires a dedicated role, not unrestricted contract owner
        access, and must be protected by multisig or approved custody.
  - Every mint request records destination wallet, amount in 6-decimal base
        units, reason, reserve/payment evidence, approver, timestamp, and
        transaction hash.
  - Support minting from the admin dashboard only after server-side role
        verification, current asset status checks, wallet-limit checks, and
        two-person approval or timelock where required.
  - Provide a dry-run/preview that shows the exact amount, recipient, current
        total supply, resulting supply, and remaining cap before signing.
  - Enforce the maximum supply on chain; the UI and API must never be the only
        minting control.
  - Emit and index a clear `Mint` event and show it in the explorer and audit
        log.
  - Add emergency pause and revoke-minter procedures with recovery testing.
- [ ] Decide whether user purchases mint GYD on demand or draw from treasury
      inventory. Do not allow both paths without explicit supply accounting.
- [ ] Add mint controls for per-transaction, daily, reserve-backed, and total
      supply limits. Define whether a failed transaction consumes any quota.
- [ ] Test unauthorized minting, zero address, zero amount, decimals,
      over-cap minting, paused minting, revoked minter, duplicate request,
      replayed approval, concurrent requests, and failed transaction recovery.
- [ ] If GYD is intended to be USD-backed, define before deployment:
  - Who holds the USD or equivalent reserves.
  - How reserves are verified and reported.
  - Who can mint and burn, and what evidence is required.
  - How users redeem GYD for USD, including fees and limits.
  - What happens if the peg breaks or the reserve provider is unavailable.
  - Legal, accounting, compliance, and independent audit requirements.
- [ ] Do not describe GYD as “stable” in the UI until the backing, issuance,
      redemption, and risk controls have been approved.
- [ ] Compile and test the final contract with the chosen Solidity toolchain.
- [ ] Test transfer, approval, transferFrom, mint, burn, ownership transfer,
      zero-address rejection, supply cap, decimals, and failure cases.
- [ ] Perform an independent smart-contract security review before mainnet
      deployment.
- [ ] Deploy first to a test network or private staging chain.
- [ ] Deploy to GYDSChain mainnet only after recording:
  - Contract address.
  - Deployment transaction hash.
  - Deployer and owner/multisig address.
  - Compiler version and verified source.
  - Constructor arguments.
  - Decimals and supply in base units.
  - Deployment date and network chain ID.
- [ ] Verify and publish the contract source and ABI in the explorer.

## 18. Create and register the GYD token address

> Protocol deployment remains intentionally disabled until the controller, governance and independent review are complete. The generic token builder cannot create GYD.

- [ ] Add a deliberate deployment flow that connects a wallet, switches to
      chain ID `198282`, and shows the exact constructor settings before the
      user confirms.
- [ ] After confirmation, wait for the deployment transaction and read the
      contract address from the confirmed receipt.
- [ ] Show the address, transaction hash, network, token name, symbol,
      decimals, and total supply with copy buttons and explorer links.
- [x] Persist the approved address in the public deployment configuration or a
      trusted token registry. Do not make users guess or manually type it.
- [x] Validate that the address is deployed on GYDSChain and that its
      `name()`, `symbol()`, `decimals()`, and `totalSupply()` match the approved
      GYD configuration before publishing it.
- [x] Make the address available to token-balance queries and token detail
      pages.
- [x] Support a clear “Add GYD token to wallet” action using
      `wallet_watchAsset` where the wallet supports it, with:
  - Token contract address.
  - Symbol `GYD`.
  - Decimals.
  - Logo URL.
- [x] Explain that a token contract address is different from the user's
      wallet address. The user must not send tokens to the contract address
      unless the documented operation requires it.

## 19. Make both assets available when adding the network to a wallet

- [x] Update the wallet network-add request with:
  - Chain name: `GYDSChain` or the final approved network name.
  - Chain ID: `0x3068a`.
  - RPC URL(s): the final production HTTPS endpoints.
  - Native currency name: `GYDSChain`.
  - Native currency symbol: `GYDS`.
  - Native decimals: the verified value.
  - Block explorer URL: the final public explorer URL.
- [x] Understand the wallet behavior:
  - Adding the network makes native `GYDS` available automatically as the
        network currency.
  - Adding the network alone does not automatically add arbitrary ERC-20
        tokens in every wallet.
  - GYD must be added using its deployed contract address and token metadata,
        either through `wallet_watchAsset` or a wallet token-import flow.
- [x] Provide one user-facing “Add GYDSChain to wallet” action for the network.
- [x] Provide a separate “Add GYD token to wallet” action after the verified
      contract address is available.
- [x] If a wallet supports a combined onboarding flow, call the network-add
      request first, wait for success, then call the token-add request.
- [x] Handle rejected requests, unsupported wallet methods, wrong-network
      errors, unavailable RPC endpoints, and mobile/deep-link behavior.
- [ ] Test MetaMask and other target wallets on desktop and mobile.
- [ ] Confirm the wallet displays the native `GYDS` balance and imported `GYD`
      balance from the same chain.

## 19A. Build a broad wallet onboarding flow

- [x] Implement the standard EVM network-add request (`wallet_addEthereumChain`)
      with the final production values:
  - `chainId`: `0x3068a` / decimal `198282`.
  - `chainName`: `GYDSChain`.
  - Production HTTPS RPC URL(s).
  - Native currency name `GYDSChain`, symbol `GYDS`, and verified decimals.
  - Public HTTPS block explorer URL.
  - `iconUrls` containing the official network icon where the wallet supports
        this optional field.
- [x] Use the same user-facing “Add GYDSChain” button for injected wallets
      such as MetaMask, Rabby, Coinbase Wallet, Brave Wallet, and compatible
      EVM wallets.
- [x] Detect whether `window.ethereum` is available and show a clear fallback
      when the user is on a mobile browser or a wallet that does not expose the
      network-add method.
- [ ] Add wallet-specific deep links or wallet-browser instructions only after
      confirming each provider's current documented format. Do not claim one
      web button can control every wallet.
- [x] Provide copyable network details for wallets that require
      manual setup:
  - Network name, chain ID, RPC URL, native symbol/decimals, explorer URL.
  - A warning to verify the chain ID and RPC domain before saving.
- [x] After the network request succeeds, offer “Add GYD token” as the next
      action. Call `wallet_watchAsset` with the verified contract address,
      symbol, decimals, and logo URL when supported.
- [x] Provide manual GYD import details for wallets that reject or do
      not implement `wallet_watchAsset`.
- [x] Handle the core onboarding states visibly: wallet not installed, mobile
      wallet, request pending, user rejected, unsupported method, wrong chain,
      invalid RPC, network added, and token added.
- [x] Never auto-submit a transaction, switch funds, or send GYDS/GYD as part
      of onboarding. Adding a network or token must be a user-approved
      metadata action only.
- [ ] Maintain a tested wallet support matrix covering desktop extension,
      mobile browser, in-app wallet browser, and manual setup behavior.

## 19B. Publish wallet logos and metadata

- [x] Create initial separate assets for:
  - GYDSChain network/native coin logo.
  - GYD token logo.
  - Light and dark backgrounds if a registry requires them.
- [x] Export compact wallet-compatible PNG fallbacks: 256×256, transparent, and under 100 KB; keep existing SVG logos for scalable explorer rendering.
- [ ] Submit GYDSChain and GYD logos to Trust Wallet's official registry process after confirming chain eligibility and the verified GYD contract address. Passing `iconUrls` / `wallet_watchAsset` images alone does not publish an asset in Trust Wallet.
- [ ] Host immutable public HTTPS logo URLs on a reliable domain or CDN. Do
      not use localhost, a Replit preview URL, an expiring URL, or a URL that
      requires authentication.
- [ ] Add cache-safe asset versioning and keep old URLs available after an
      update so previously cached wallet metadata does not break.
- [x] Add the logo URL to the network-add request's optional `iconUrls` field
      and to the GYD token-import request.
- [ ] Publish a machine-readable public metadata document containing the
      chain name, chain ID, RPC, explorer, native currency, official links,
      logo URLs, and verified GYD contract address.
      The runtime endpoint is implemented; owner-confirmed links and a deployed,
      verified GYD contract are still required before the packet is complete.
- [ ] Keep testnet and mainnet logos, metadata, RPC URLs, and token addresses
      clearly separated.
- [ ] Check every public asset URL from an external network and verify HTTPS,
      correct content type, stable redirects, usable dimensions, and no
      authentication requirement.

## 19C. Submit GYDSChain and GYD to wallet registries

- [ ] Prepare a registry submission packet containing:
  - Final chain name and chain ID.
  - Mainnet RPC endpoint(s) with reliable uptime and rate limits.
  - Block explorer URL and verified chain data.
  - Native currency name, symbol, decimals, and logo.
  - Official website, documentation, terms, privacy page, support contact,
        and project/social links.
  - GYD contract address, token metadata, decimals, logo, and explorer link
        after the contract is actually deployed and verified.
- [ ] Submit GYDSChain to the relevant chain/network directories used by
      wallets, such as Chainlist or other current EVM network registries.
      Confirm each directory's current contribution and review requirements.
- [ ] Submit the native coin and GYD token metadata to Trust Wallet's current
      official asset/network repository or submission process. Follow its
      exact folder, filename, image, checksumming, and pull-request rules at
      the time of submission.
- [ ] Track Trust Wallet review status and resolve validation feedback. Do not
      represent a pending submission as approved or supported.
- [ ] Submit GYD to other relevant token-list providers only after the
      contract address, source verification, logo, decimals, and official
      links are final.
- [x] Treat third-party listings as independent approvals: the explorer's
      logo and one-click onboarding must continue to work even if a registry
      has not approved the asset.
- [ ] Re-check registry metadata after approval and after any chain, RPC,
      explorer, logo, or token-contract change.


### Sections 18–19C verification — 2027-01-02

- 164 project tests passed, including GYD registration, wallet onboarding,
  deployment validation, reserve accounting, vault, oracle and contract tests.
- Simulated desktop and mobile browser checks confirmed GYD opens `/tokens/gyd`,
  the network action is labelled “Add GYDSChain”, RPC readiness is checked, and
  GYD import stays disabled until a deployed contract is verified.
- Real MetaMask/Rabby/Coinbase/Brave/Trust Wallet device tests, Mainnet
  deployment, immutable public asset hosting and registry submissions remain
  pending. No external submission or approval is claimed.

## 20. Explorer and API integration for both assets

- [ ] Add native GYDS metadata to network info, supply, address, transaction,
      fee, and balance displays.
- [ ] Add the verified GYD token to token lists, token balances, token detail
      pages, search, and contract metadata.
- [ ] Display token balances using the contract's decimals and never JavaScript
      floating-point arithmetic for raw amounts.
- [ ] Add clear labels distinguishing:
  - Native coin: `GYDSChain (GYDS)`.
  - USD-pegged token: `GYD`.
  - Contract address versus wallet address.
- [ ] Make unknown or unverified token metadata visibly distinct from the
      official GYD listing.
- [ ] Add backend/API registry support only if token metadata must be managed
      server-side. Otherwise keep the official public token configuration
      version-controlled and reviewable.
- [ ] Add tests for wallet network payloads, token-add payloads, contract
      metadata validation, and wrong-chain rejection.
- [ ] Add an automated wallet metadata smoke check that confirms:
  - The network payload uses chain ID `198282` and the official production
        endpoints.
  - The network and token logo URLs are public HTTPS URLs.
  - The GYD token address is present only after deployment verification.
  - Testnet values cannot appear in the mainnet onboarding flow.

## 21. Acceptance checklist for the coin/token release

- [ ] The explorer shows the GYDSChain logo, name, symbol, description, chain
      ID, and official links.
- [ ] The network's native supply is verified as `3B GYDS` or the approved
      final tokenomics.
- [ ] GYD's final name, symbol, decimals, supply/cap, peg wording, and backing
      model are approved.
- [ ] GYD is deployed on chain ID `198282` and its source is verified.
- [ ] The official GYD contract address is recorded and validated.
- [ ] Adding GYDSChain to a compatible wallet shows native `GYDS`.
- [ ] Adding the official GYD token shows `GYD` with the correct logo,
      decimals, and balance.
- [ ] At least one injected desktop wallet completes the one-click network
      add flow, and a wallet without that capability receives working QR and
      manual setup instructions.
- [ ] Trust Wallet submission has been made using its current official process,
      and the release notes clearly state whether approval is pending or
      complete.
- [ ] The official network and token logos load from stable public HTTPS URLs
      and are included in the applicable wallet/chain registries.
- [ ] The explorer links to the correct contract and transaction pages.
- [ ] No private keys or credentials are included in the repository or browser
      bundle.
- [ ] Testnet and mainnet addresses are clearly separated.
- [ ] Supply, peg, reserve, and admin controls are documented for users.

---

# Authority, asset controls, wallet limits, and user transactions

This section records the authority and product controls needed for both the
native `GYDS` coin and the `GYD` token. Admin controls must be explicit,
audited, role-protected, and fail closed. Disabling an asset in the explorer
must not falsely imply that already-deployed blockchain contracts or native
protocol balances have been erased.

## 22. Define authority and roles

- [ ] Define the authority model for the network and both assets:
  - Network/protocol authority for native GYDS issuance, fees, validators, and
    genesis settings.
  - GYD token owner/minter authority for minting, burning, pausing, and supply
    controls.
  - Explorer administrator for listings, metadata, feature flags, and UI
    availability.
  - Compliance or operations role for reviewing purchases, limits, freezes,
    and support cases, if legally required.
  - Read-only auditor role for viewing settings, logs, and balances without
    changing them.
- [ ] Decide whether authority is held by a multisig, timelock, DAO, or another
      approved control system. Do not rely on one personal hot-wallet key for
      irreversible production actions.
- [ ] Separate on-chain authority from off-chain explorer administration.
      An explorer admin must not be able to secretly change the blockchain's
      native supply or bypass a token contract's on-chain permissions.
- [ ] Use least privilege: each role can perform only the actions it needs.
- [ ] Require wallet-based authentication with signed, expiring messages for
      admin access. Never use a wallet address alone as proof of authority.
- [ ] Protect admin APIs with server-side authorization checks; do not trust
      hidden buttons, browser state, or client-supplied role fields.
- [ ] Add two-person approval or a timelock for high-risk actions:
      minting, changing limits, pausing transfers, changing peg settings,
      changing contract addresses, and changing treasury destinations.
- [ ] Add session expiry, replay protection, nonce tracking, origin checks,
      rate limits, and audit logging for administrative actions.
- [ ] Define emergency recovery, key rotation, lost-admin-wallet, and
      compromised-key procedures before mainnet.
- [ ] Never put private keys, seed phrases, signing secrets, or multisig
      credentials in `.env`, source control, or browser-exposed variables.

## 22A. Web3 user dashboard and public/admin routing

- [ ] Define the public Web3 user journey:
  - A visitor can open the live public explorer and view network, supply,
        token, transaction, and project information without an admin account.
  - A user can connect an EVM wallet from the public site and be redirected to
        the user dashboard after a successful connection.
  - Preserve the intended destination when a user connects from a specific
        page, such as wallet setup, token balances, or an address page.
  - Provide a clear disconnect action and never expose private keys or seed
        phrases to the website.
- [ ] Define the user dashboard contents:
  - Connected wallet address and shortened display with copy action.
  - Current network and wrong-network warning.
  - Native GYDS balance and verified GYD balance.
  - Transaction history and links to the live public explorer.
  - Add-network and add-token actions.
  - Buy/send actions only when the corresponding asset and account are
        enabled and authorized.
- [ ] Create explicit routes for the public site and authenticated user area.
      A wallet connection alone is not proof of admin authority.
- [ ] Add a wallet connection state machine:
  - Disconnected, connecting, connected, wrong network, rejected, unavailable,
        and session expired.
  - Handle account changes, chain changes, wallet lock, and disconnect events.
  - Re-check the connected chain and account before every sensitive action.
- [ ] Redirect connected Web3 users to the live public user dashboard using
      the final production URL. Do not hardcode a preview URL, localhost URL,
      or an unverified domain.
- [ ] Define public versus private data:
  - Public: chain metadata, verified token metadata, confirmed on-chain data,
        project documentation, and public transaction pages.
  - Private/authenticated: wallet-specific dashboard data, pending orders,
        limits, support cases, and account preferences.
  - Admin-only: roles, asset switches, limits, treasury settings, approvals,
        audit logs, and operational controls.
- [ ] Protect admin routing separately:
  - Use a dedicated “Admin dashboard” entry point that is not shown as a user
        dashboard feature.
  - Require wallet signature authentication with nonce, expiry, replay
        protection, and server-side role verification.
  - Redirect unauthorized users to the public explorer or a clear access-denied
        page without leaking admin data.
  - Enforce authorization on every admin API request; client-side route guards
        and hidden buttons are not security controls.
- [ ] Add safe redirect rules:
  - Allow only same-origin internal paths or an explicit production allowlist.
  - Reject arbitrary user-controlled redirect URLs to prevent open redirects.
  - Use HTTPS in production and configure the canonical public origin.
- [ ] Add session and privacy controls:
  - Expiring signed sessions, logout, session revocation, and account switching.
  - Do not persist sensitive wallet data beyond the minimum required session
        state.
  - Do not treat a wallet address as identity, legal verification, or proof of
        ownership of off-chain funds.
- [ ] Test the user and admin paths separately on desktop extensions, mobile
      in-app browsers, unsupported wallets, wrong chains, rejected signatures,
      changed accounts, expired sessions, and direct URL access.
- [ ] Acceptance criteria:
  - A public visitor can open the live dashboard without admin privileges.
  - A connected Web3 user reaches the correct user dashboard and sees only
        data authorized for that wallet.
  - An authorized admin reaches the admin dashboard after signature and
        server-side role verification.
  - An unauthorized wallet cannot access admin data or mutate admin settings.
  - Public links remain usable after redirect and no open redirect exists.

## 23. Admin enable/disable controls for GYDS and GYD

- [ ] Add separate controls for the two assets:
  - `GYDS` native coin: visible/hidden in the explorer, wallet actions
    enabled/disabled, and purchase/send availability.
  - `GYD` token: listed/unlisted, transfers enabled/disabled where technically
    enforceable, purchases enabled/disabled, sends enabled/disabled, and
    contract address active/inactive.
- [ ] Define the meaning of each switch:
  - **Visible** controls explorer display only.
  - **Listed** controls whether the official asset appears in searches and
        token lists.
  - **Buy enabled** controls whether the application starts new purchase
        orders.
  - **Send enabled** controls whether the page offers a send flow.
  - **Transfers paused** must be enforced by the token contract or protocol,
        not only by hiding a UI button.
- [ ] Make disable actions fail closed:
  - Block new purchases and sends at the server/API and UI layers.
  - Re-check the current flag immediately before signing or submitting.
  - Explain why the action is unavailable and whether pending transactions are
        still processing.
  - Do not cancel, reverse, or claim to reverse confirmed blockchain
        transactions.
- [ ] Decide whether GYD requires an on-chain pause mechanism. If so, document
      who can pause, what events trigger it, how users are notified, and how
      it is resumed.
- [ ] Add an emergency global pause and separate per-asset pause, with
      prominent status display and an immutable audit trail.
- [ ] Prevent an admin from silently changing an official token address:
      require a new approval, chain/metadata validation, timelock, and visible
      change history.
- [ ] Show the current status, effective time, actor role, reason, and last
      change in the admin dashboard and relevant user pages.
- [ ] Add tests proving disabled assets cannot start a purchase or send flow,
      while read-only balances and confirmed transaction history remain
      available.

## 24. Configure wallet holding limits

- [ ] Define whether limits apply to:
  - Maximum native `GYDS` balance per wallet.
  - Maximum `GYD` balance per wallet.
  - Maximum amount per transfer.
  - Maximum daily/rolling-period sent amount.
  - Maximum daily/rolling-period purchased amount.
  - Maximum amount held by an unverified or restricted wallet.
- [ ] Add admin-configurable limits independently for `GYDS` and `GYD`, with
      optional global, wallet, role, jurisdiction, and risk-tier overrides.
- [ ] Store limits in integer base units with explicit decimals and never use
      floating-point comparisons for monetary values.
- [ ] Define the value `0` clearly; use an explicit enabled/disabled field so
      zero cannot be confused with “unlimited.”
- [ ] Define whether a limit is checked against pre-transaction balance,
      post-transaction balance, gross balance, or net balance after fees.
- [ ] Decide whether limits are enforced:
  - On chain in the native protocol or GYD contract.
  - In the purchase/send service before a transaction is signed.
  - In both places for defense in depth.
- [ ] Do not claim that an explorer-only limit prevents transfers made directly
      through another wallet or RPC. Enforce any mandatory limit on chain or
      through an authoritative transaction gateway.
- [ ] Reject transactions that would exceed a limit before collecting payment
      or requesting a wallet signature.
- [ ] Handle pending transactions and concurrent purchases without allowing
      users to bypass limits through parallel requests.
- [ ] Define an approved exception process with expiry, reason, approver, and
      audit record.
- [ ] Show users their current limit, remaining allowance, reset time, and a
      clear reason when an action is rejected.
- [ ] Add tests for exact-limit success, one-unit-over-limit failure, decimals,
      daily reset, concurrent requests, admin changes, and disabled assets.

## 25. Let users buy GYDS and GYD safely

- [ ] Decide what “buy” means for each asset:
  - Native GYDS sale, faucet, treasury distribution, or exchange order.
  - GYD purchase/mint against USD or another approved payment asset.
- [ ] Choose and document the payment provider, on-ramp, exchange, or
      treasury service. Do not build a fake balance update or mark an order
      paid without an authoritative payment confirmation.
- [ ] Before implementation, define price source, quote expiry, fees, spread,
      minimum/maximum purchase, slippage, settlement asset, and refund rules.
- [ ] Define whether GYD is minted on purchase, transferred from treasury
      inventory, or obtained through an exchange. Only an authorized on-chain
      minter may mint.
- [ ] Require identity, sanctions, fraud, age, jurisdiction, and transaction
      monitoring controls where applicable to the chosen product and location.
- [ ] Use a server-side order state machine:
      quoted → payment pending → payment confirmed → blockchain submitted →
      confirmed → failed/refunded.
- [ ] Make order processing idempotent so retries cannot deliver duplicate
      coins or tokens.
- [ ] Re-check asset enabled status, wallet limits, destination address, quote
      expiry, and available inventory/reserves at settlement time.
- [ ] Show users the quote, amount, fees, destination wallet, network, token
      contract (for GYD), and final confirmation before payment/signature.
- [ ] Never ask users to send funds to an address shown only in client-side
      code. Use verified server configuration and display the exact network.
- [ ] Add payment webhooks with signature verification, replay protection, and
      reconciliation against provider records.
- [ ] Do not expose payment-provider secrets, treasury private keys, or
      signing credentials to the browser.
- [ ] Add purchase receipts, transaction hashes, status polling, failure
      handling, refunds, support references, and exportable audit records.
- [ ] Test underpayment, overpayment, expired quote, duplicate webhook,
      rejected wallet signature, wrong network, failed transaction, RPC outage,
      and disabled-asset conditions.

## 25A. Support purchases with ETH, SOL, and other payment assets

- [ ] Define the initial GYDS launch price as:
  - `1 GYDS = $0.0001 USD` as the requested initial launch reference, equivalent to
        `10,000 GYDS per $1 USD` before fees.
  - Treat this as an initial sale/quote parameter, not a guaranteed market
        price, exchange rate, profit, or permanent USD value.
  - Require admin approval, effective timestamp, supply allocation, sale
        window, minimum purchase, maximum purchase, and pause state.
- [ ] Store the authoritative launch price and quote logic server-side or in
      an approved sale contract. Do not rely on a browser-only
      `VITE_GYDS_INITIAL_PRICE_USD` value to calculate or settle purchases. This display-only launch reference does not authorize pricing, reserve valuation or settlement.
- [ ] Add a public display-only configuration entry to `.env.example` if
      needed:
      `VITE_GYDS_INITIAL_PRICE_USD=0.0001`
      and label it clearly as launch metadata until the authoritative sale
      mechanism exists.
- [ ] Support payment assets by their native network, not by symbol alone:
  - ETH on the approved Ethereum network or supported EVM payment network.
  - SOL on Solana mainnet through a Solana-compatible payment/on-ramp
        provider.
  - USDC/USDT only on explicitly supported networks and contract addresses.
  - Add BTC or other assets later only with a provider that supplies reliable
        quotes, confirmations, refunds, and compliance controls.
- [ ] Choose one authoritative purchase architecture:
  - A regulated on-ramp/payment provider that accepts ETH, SOL, and approved
        stablecoins and settles to the treasury.
  - A treasury-controlled swap/bridge service with audited contracts and
        verified destination chains.
  - A supported exchange or marketplace with a documented withdrawal and
        delivery process.
  - Do not ask users to send SOL directly to an EVM address or ETH directly
        to a Solana address.
- [ ] Show the payment network and exact deposit/payment destination for every
      quote. Require the user to confirm the network before payment.
- [ ] Require sufficient confirmations on the source chain before delivery and
      define confirmation thresholds independently for Ethereum, Solana, and
      each additional network.
- [ ] Use a quote service that records:
  - Source asset and source network.
  - GYDS amount and destination wallet.
  - USD reference price and conversion rate.
  - Quote ID, creation time, expiry, block/transaction reference, and status.
  - All fees, spread, slippage tolerance, and final delivered amount.
- [ ] Expire quotes quickly, such as 5 minutes, and require a new quote when
      price, inventory, limits, or fees change.
- [ ] Define underpayment, overpayment, wrong-network, duplicate-payment,
      chain reorganization, stuck transaction, and refund handling before
      accepting production funds.
- [ ] Never mark a purchase paid from a client callback. Reconcile provider
      webhooks and source-chain transactions server-side with idempotency keys.
- [ ] Deliver GYDS only after payment confirmation, compliance checks, wallet
      limit checks, asset-enabled checks, and final quote validation pass.
- [ ] Decide whether GYD is purchasable with the same assets. Do not imply that
      buying GYD at `$1` is possible until reserves, redemption, minting,
      custody, and legal backing are approved.

## 25B. Recommended transparent launch fee schedule

- [ ] Use this proposed default schedule unless governance approves a different
      schedule:
  - **GYDS purchase service fee:** `1.00%` of the payment value, with a
        clearly displayed minimum of `$0.50` and maximum of `$25` per order.
  - **Cross-chain conversion/bridge fee:** pass through the provider's actual
        quoted fee; target a maximum disclosed estimate of `0.50%` when
        selecting a provider.
  - **Payment/on-ramp fee:** pass through the provider's actual fee and show it
        before confirmation; do not add an undisclosed markup.
  - **Source-chain gas/network fee:** pass through the actual quoted network
        fee for ETH, SOL, or the selected payment network.
  - **Exchange/DEX spread and price impact:** disclose separately in the quote;
        do not hide it inside “service fee.”
  - **GYDS/GYD send fee on GYDSChain:** no additional platform fee at launch;
        charge only the network gas required by the protocol, unless an
        approved future schedule is published.
  - **Refund fee:** no extra application fee; deduct only unavoidable provider,
        network, or conversion costs, with the exact amount shown in the refund
        policy.
- [ ] Display a fee breakdown before every purchase:
      source amount, provider fee, cross-chain fee, network gas estimate,
      service fee, spread/price impact, GYDS received, and total.
- [ ] Never charge a fee twice when a quote retries or a webhook is delivered
      more than once. Persist the fee calculation with the order.
- [ ] Define fee destinations and accounting:
  - Treasury/service-fee destination.
  - Provider and network fee destination.
  - Revenue/refund reserve, if applicable.
  - Reconciliation report by order, asset, network, and date.
- [ ] Put maximum fee caps and fee changes under admin approval, audit logging,
      visible effective times, and a pause if the quote cannot be calculated.
- [ ] Publish the fee schedule, refund policy, supported assets, supported
      networks, minimums, maximums, and confirmation requirements in the user
      dashboard and project documentation.
- [ ] Test fee rounding with integer base units, very small orders, maximum
      orders, volatile prices, zero/failed quotes, refunds, and provider
      outages. Never use floating-point arithmetic for settlement.

## 26. Let users send GYDS and GYD from the page

- [ ] Add a wallet-connected send form with:
  - Asset selector limited to enabled/official assets.
  - Checksummed destination address validation.
  - Amount and decimal validation.
  - Max available balance and fee preview.
  - Current network/chain ID confirmation.
  - GYD contract-address and token-symbol confirmation.
  - Optional memo only if the network actually supports it.
- [ ] Clearly label the asset before signing:
  - Native coin: `GYDSChain (GYDS)`.
  - Token: `GYD` plus the verified contract address.
- [ ] Use native transaction submission for GYDS and the verified ERC-20
      `transfer` call for GYD. Never send an ERC-20 amount as native currency
      or use an unverified token contract.
- [ ] Re-check admin enable/disable state, holding limits, balance, network,
      destination, and current gas fee immediately before submission.
- [ ] Require the user's wallet to approve the transaction; the page must not
      hold or request the user's private key.
- [ ] Show a review step and transaction simulation or preflight where
      available, then display the exact transaction details being signed.
- [ ] Track submitted, pending, confirmed, failed, and replaced transactions
      by hash. Do not show “sent” until the receipt is confirmed.
- [ ] Prevent duplicate submissions from double-clicks, retries, refreshes, or
      repeated wallet events.
- [ ] Show a receipt with sender, recipient, asset, amount, fee, network,
      transaction hash, block, timestamp, and explorer link.
- [ ] Warn users that blockchain transfers are generally irreversible and that
      sending to the wrong address or network may permanently lose funds.
- [ ] Handle insufficient balance, insufficient gas, rejected signature,
      wrong-chain wallet, token approval errors, paused asset, limit exceeded,
      invalid recipient, RPC timeout, and reorg/replacement cases.
- [ ] Add tests for native sends, ERC-20 sends, exact decimals, zero address,
      self-send policy, insufficient funds, disabled assets, limits, and
      confirmation polling.

## 27. Admin screens, API, data, and audit records

- [ ] Extend the existing admin dashboard with dedicated sections for:
  - Asset status and metadata.
  - Native GYDS controls.
  - GYD token controls and verified contract address.
  - Wallet holding and transaction limits.
  - Purchase settings and settlement status.
  - Pending/confirmed/failed transactions.
  - Admin roles, approvals, and emergency pause.
- [ ] Add server-side endpoints for reading and changing settings; do not
      persist authoritative admin settings only in browser local storage.
- [ ] Persist versioned settings with actor, role, timestamp, reason, previous
      value, new value, approval status, and effective time.
- [ ] Persist wallet limits, overrides, purchase orders, payment references,
      blockchain transaction hashes, and audit events with idempotency keys.
- [ ] Add database constraints and server validation for addresses, asset
      identifiers, decimal precision, nonnegative amounts, and valid status
      transitions.
- [ ] Add role-based authorization to every read/write endpoint, including
      direct API calls that bypass the UI.
- [ ] Add rate limiting, abuse monitoring, structured logs, alerting, and
      retention/deletion rules appropriate for financial activity.
- [ ] Separate testnet and mainnet configuration, databases, treasury
      addresses, token addresses, and admin roles.
- [ ] Add reconciliation jobs that compare purchase records, payment records,
      on-chain receipts, treasury balances, and GYD total supply.

## 28. Authority and transaction acceptance criteria

- [ ] An authorized admin can independently enable or disable GYDS and GYD,
      and the result is enforced by every relevant API and user flow.
- [ ] Disabling an asset does not alter confirmed blockchain history or falsely
      promise reversal of completed transfers.
- [ ] An authorized admin can set and review separate holding, purchase, and
      transfer limits for GYDS and GYD.
- [ ] A wallet cannot exceed a mandatory limit through concurrent requests,
      retries, or direct alternate UI paths.
- [ ] Users can buy only through a verified payment/order flow and receive
      assets only after authoritative settlement.
- [ ] Users can send native GYDS and official GYD from the page after reviewing
      and signing the correct transaction in their own wallet.
- [ ] Every administrative change and financial action has an auditable actor,
      timestamp, reason/status, and transaction or payment reference.
- [ ] Emergency pause, key compromise, RPC outage, payment failure, refund,
      and wrong-address support procedures are documented and tested.
- [ ] Legal, custody, stablecoin, consumer-protection, and compliance review
      is complete before enabling real-money purchases or describing GYD as
      USD-pegged.
### Deployment milestone status — 2026-08-27

- [x] Removed the stale `package-firewall.replit.local` tarball URLs that
      remained inside `package-lock.json` (they broke `ethers@6.17.0` installs);
      all resolved URLs now point at `https://registry.npmjs.org/`.
- [x] Dependency install completes and `ethers` + `dotenv` resolve correctly.
- [x] Added root `dev` and `start` scripts so the explorer workspace can be
      served with the required `PORT` / `BASE_PATH` variables (npm only).
- [x] Fixed a TypeScript error in `artifacts/solana-explorer/src/lib/wallet.ts`
      (`getRpcUrls` returned `(string | undefined)[]`) that blocked
      `npm run build`.
- [x] `npm run build` (typecheck + all workspace builds) now passes end to end.
- [x] Preview/dev server verified serving HTTP 200 on port 8080.
- [x] Final repo search: remaining `pnpm` / `replit.local` matches are only in
      `todo.md`, `attached_assets/` (historical prompts), and
      `.migration-backup/` — none affect npm install or production deploy.
      `update.sh` sets `npm_config_registry` to the public registry, which is
      intentional.

### Continuation log — 2026-08-31

- [x] Split typechecking out of the default `npm run build` (now
      `npm run build:check`) so the production/preview build finishes inside the
      build deadline. Full typecheck still runs via `npm run typecheck`.
- [x] Added a Vite dev proxy for `/api` (override with `API_PROXY_TARGET`,
      defaults to `http://127.0.0.1:3001`) so local dev hits the API server.
- [x] Hardened `featureGateApi.ts`: unreachable API now reports
      "API server unreachable …" instead of a raw `Failed to fetch`, and
      non-JSON error responses fall back to an `HTTP <status>` message.

## Explorer reliability & correctness backlog — added 2026-09-05

### A. RPC / decimals / UX

- [ ] **Staging end-to-end smoke test** that hits `rpc.netlifegy.com` and
      `rpc2.netlifegy.com` from a staging environment and verifies chain id,
      latest block, and a sample transfer render correctly with 18 decimals
      (run in CI against staging, not the sandbox).
- [ ] **UI decimals guard**: detect when fetched/assumed GYDS decimals differ
      from `chain-spec.json` and show a clear warning banner stating the
      expected decimals instead of silently formatting wrong values.
- [ ] **Token-aware totals on `/search`**: each address result shows the
      formatted GYDS balance and transfer count, with pagination over the
      address's transfers.
- [ ] **Extend `/tx/:hash`**: display gas used, effective gas price, and total
      fee, all converted from raw values with the shared decimals-aware
      formatting utilities.
- [ ] **RPC caching + rate limiting**: cache repeated calls (latest block,
      chain id, address/tx detail) with short TTLs, de-duplicate in-flight
      requests, and throttle bursts so heavy search usage stays fast and
      stable.

### B. Node files — gaps found in `node-setup.sh` / `node-verify.sh` /
`check-services.sh` / `node.env.example`

- [ ] Add automated **chain data backup & restore** (periodic snapshot of the
      datadir/LevelDB plus a documented restore path).
- [ ] Add **log rotation** (`logrotate` or journald limits) for node logs so
      disks do not fill on long-running validators.
- [ ] Add a **node health monitor**: periodic peer count / block-height-stall
      check with alerting and automatic restart on a stuck node.
- [ ] Restrict RPC exposure: bind RPC/WS to localhost by default and only open
      the firewall when the operator explicitly requests a public RPC, plus an
      RPC method allow-list.
- [ ] Add **rate limiting / DDoS protection** in front of public RPC nodes.
- [ ] Add **key/keystore protection**: strict file permissions, optional
      passphrase file outside the repo, and a documented key rotation path.
- [ ] Extend `node-verify.sh` to check chain id, sync status, peer count,
      disk space, and systemd unit state — not just service liveness.
- [ ] Add a **node upgrade / rollback script** (versioned binary, graceful
      stop, restart, verify, revert on failure).
- [ ] Document and script **bootnode/enode registration** so new nodes can
      join without manual editing.
- [ ] Add **time sync (chrony/NTP)** setup — clock drift breaks PoS block
      timing.
- [ ] Add all node environment variables to `node.env.example` with comments
      and safe defaults, and validate required ones at startup.
- [ ] Add a **multi-node integration test** (boot + full + lite node) that
      verifies block propagation and dual-coin balances before release.

## Node & admin-dashboard backlog — added 2026-09-06

### C. Node configuration & operations

- [ ] **Refresh `node.env.example`**: document every variable used by
      `node-setup.sh` / `node-verify.sh` (NODE_TYPE, NODE_NAME, CHAIN_ID,
      NETWORK_ID, DATA_DIR, CONFIG_DIR, LOG_DIR, RPC_PORT, WS_PORT, P2P_PORT,
      PUBLIC_RPC, RPC_ALLOWED_METHODS, RPC_RATE_LIMIT, MAIN_NODE_IP,
      MAIN_NODE_ENODE, FULL_NODE_IPS, VALIDATOR_ADDRESS, ADMIN_WALLET,
      ADMIN_WALLET_LABEL, ADMIN_SUPPLY, EXPLORER_API_URL) with safe defaults,
      and set `NATIVE_DECIMALS=18`.
- [x] **GYDS = 18 decimals everywhere**: align explorer formatting, wallet
      transactions, node scripts, genesis allocation metadata and the decimal
      guard with `chain-spec.json`; keep GYD at 6.
- [ ] **Refresh `check-services.sh`**: match current unit names
      (`gyds-node`, `nginx`, `postgresql`, PM2 `gyds-api` / `gyds-indexer` /
      `gyds-feature-gates`), respect `PUBLIC_RPC` when deciding whether an
      external RPC listener is expected, check sync status and peer count, and
      report the restart/auto-heal state of each unit.
- [ ] **Public RPC rate limiting & throttling** for the `PUBLIC_RPC=yes` path:
      Nginx `limit_req` / `limit_conn` zones per IP, request body size caps,
      method allow-list, upstream timeouts, and a burst policy documented in
      the env example.
- [ ] **Key rotation & key operations doc**: keystore file permissions
      (0600 / 0700 dirs, dedicated user), passphrase file kept outside the
      repo, step-by-step rotation for validator and admin keys (create new key,
      register, drain, retire old key), backup and recovery procedure, and what
      to do on suspected compromise.
- [ ] **Multi-node integration test**: script that brings up boot + full +
      lite (+ validator) nodes locally or in CI and asserts peer discovery,
      block propagation across all nodes, sync progress reaching head, and
      correct dual-coin balances; fail the run on stall or divergence.

### D. Admin dashboard — node management

- [ ] **Add node from the dashboard with automatic enode discovery**: on save,
      the API calls the node's RPC (`admin_nodeInfo` / `net_info`) to fetch the
      enode URL and public key, stores it, and shows an error if unreachable
      instead of requiring manual entry.
- [ ] **Bind discovery to `0.0.0.0`** so nodes accept local and LAN peers, while
      advertising the correct external address; make the bind address and the
      advertised address separate settings.
- [ ] **All settings editable from the dashboard or `.env`**: dashboard values
      override file defaults, with the effective source shown per setting.
- [ ] **Enable / disable nodes** from the dashboard (already partly present in
      `artifacts/api-server/src/routes/nodes.ts` — surface it in the UI and make
      disabling drop the node from public RPC rotation).
- [ ] **Sync gating**: a node only reports "online"/eligible for traffic once it
      has fully caught up; a lagging node stays "syncing" and is excluded from
      the public rotation until complete.
- [ ] **Sync percentage per node in the dashboard**: poll each node's
      `eth_syncing` / latest block vs. network head and show a percentage plus
      blocks-behind, peer count, last-seen time, and version.

### E. Additional items worth covering

- [ ] Node status polling service (background job) so the dashboard reads
      cached status instead of hitting every node per page load.
- [ ] Alerting when a node falls behind, loses peers, or goes offline.
- [ ] Role-scoped admin actions and an audit log of node add/remove/toggle.
- [ ] Automatic failover: public RPC endpoint list rebuilt from healthy,
      fully-synced nodes only.
- [ ] Per-node resource metrics (disk, CPU, memory, datadir size) in the
      dashboard.
- [ ] Documented network bootstrap order (boot node first, then full, then
      lite/validator) and a one-command node join flow using a token from the
      dashboard.

### F. Observability, security & recovery — added 2026-09-06

- [ ] **Prometheus metrics per node**: expose block height, peer count, sync
      status, RPC latency and restart count from each node (metrics port,
      scrape config), plus a **Grafana dashboard** embedded/linked in the
      explorer admin view.
- [ ] **Alerting & notifications in the admin dashboard** for stalled sync,
      falling peer count, failed health checks, and backup/restore errors, with
      thresholds configurable via `.env` (e.g. `ALERT_MAX_BLOCKS_BEHIND`,
      `ALERT_MIN_PEERS`, `ALERT_HEALTH_FAIL_COUNT`, notification channel URLs).
- [ ] **Role-based access control** for the admin dashboard: only authorized
      roles may add/enable/disable nodes or change `.env` settings; roles stored
      in a separate `user_roles` table, checked server-side, with an **audit
      log** recording actor, action, before/after values and timestamp for every
      change.
- [ ] **Enode validation & reachability checks on add**: validate enode URL
      format and public key, attempt a real TCP/UDP connection on the P2P port,
      and return detailed errors when discovery on `0.0.0.0` or local
      connectivity fails (which port, which address, what the node replied).
- [ ] **Backup/restore integration test**: automated run that takes a backup,
      restores it onto a fresh node, and verifies the chain resumes syncing to
      the expected block height with the expected peer count.
- [ ] **Explorer RPC & cache metrics**: instrument the explorer's RPC layer and
      request cache with Prometheus metrics — RPC call latency (per method/endpoint),
      cache hit/miss rate, and error counts per RPC host (rpc.netlifegy.com /
      rpc2.netlifegy.com); add matching **Grafana panels** to the admin view.
- [ ] **OpenTelemetry tracing**: add tracing across the explorer and admin flows
      (page load → RPC call spans, cache lookups, admin mutations, failures) and
      export to Grafana (Tempo/Jaeger) so slow or failing RPC calls can be
      visualized end-to-end.
- [ ] **Notification channels for alerts**: configurable channels for email,
      Slack, and generic webhook (URLs/credentials via `.env` or admin
      dashboard), plus a **"send test alert" button** per alert type (stalled
      sync, low peers, failed health check, backup/restore error) in the admin
      dashboard.
- [ ] **Scheduled backup verification**: periodic job that verifies backup
      integrity (checksum/size/schema) and performs a **lightweight restore
      check** confirming a node can resume syncing to the expected block height;
      schedule and target height via `.env`, failures routed into the alerting
      system above.

### G. Pre-launch verification — added 2026-09-07

- [x] **`pre-launch-check.sh`**: single go/no-go script run on a node before it is
      promoted to production. Verifies env sanity (required vars, node type,
      GYDS `NATIVE_DECIMALS=18` cross-checked against `chain-spec.json`, GYD 6,
      no secrets in `node.env`, keystore mode 700, free disk), service active +
      enabled at boot, NTP sync, required ports listening (RPC/WS localhost-only
      unless `PUBLIC_RPC=yes`, P2P open, metrics localhost-only), RPC/metrics
      endpoints responding with matching chain/network id, and sync state
      (`eth_syncing`, peer count, minimum block height, live block progress,
      genesis hash). Exits non-zero with a NOT READY verdict on any failure.
- [x] **Go core debug pass** (`blockchain-go`): fixed a state-DB data race
      (read paths created accounts under an RLock), made block hashes
      reproducible (hash field excluded from hashing) and validated on receipt,
      added a future-timestamp guard, moved the block reward into `AddBlock` so
      replaying nodes reach identical state, replaced the stubbed tx root with a
      real Merkle root, fixed a panic-prone state root slice, charged gas in
      GYDS to the miner, and made `Miner.Stop` idempotent. Added race-enabled
      unit tests covering all of the above.
- [ ] Wire `pre-launch-check.sh` into the deploy flow (run automatically after
      `node-setup.sh` and before a node is marked production in the admin
      dashboard).

### H. Single chain, two environments (mainnet + testnet) — added 2026-09-08

- [x] **One blockchain, different ports**: testnet and mainnet run the same
      Guardian Chain codebase/genesis rules on one host, separated only by port
      and data dir — not by a forked build. Testnet identifier: **198281**
      (mainnet stays 198282).
- [x] **Port map**: Mainnet RPC/WS/P2P/metrics `8545/8546/30303/6060`;
      Testnet `9545/9546/30304/6061`.
- [x] **`node-setup.sh` `NETWORK_ENV=mainnet|testnet` flag** that selects chain
      id/port set, data dir (`/var/lib/gyds` vs `/var/lib/gyds-testnet`),
      service name (`gyds-node` vs `gyds-node-testnet`) and firewall rules.
- [x] **Explorer network switch** points Testnet at the 198281 endpoint and
      shows a clear testnet banner; daily 100 TGYDS + 100 TGYD faucet claims are
      implemented. Automatic reset is requested but not installed until the
      post-reset TGYD deployment path is defined.
- [ ] **Admin dashboard**: per-node environment field (mainnet/testnet) and
      filtering, so nodes of both environments are managed in one place.
- [x] **Pre-launch + verify scripts**: accept the environment flag and check the
      correct ports, data directories, service names, and chain/network IDs for
      Testnet runs.

### I. Wallet sign-in for everyone — added 2026-09-08

- [x] Any wallet can sign in with Web3 (nonce + `personal_sign`), not just
      admins; admins are detected automatically from the authorized wallet list.
- [x] After sign-in users are redirected to their dashboard (`/dashboard`),
      admins to `/admin`.
- [x] Admin dashboard can edit each coin's logo URL, name and about text
      (Coin Settings tab, saved server-side).

## Recent verified changes

- [x] Ensure `deploy.sh` exports the database URL it just wrote to `.env` so
      the Drizzle schema push can connect; shell and dotenv handoff checks pass.
- [x] Run the app's Git updater on the 15th of each month at 03:00
      America/Guyana time; the Admin switch still controls whether updates run.
- [x] Pull the full Git branch, install application dependencies, build the
      web/API apps, restart configured services, and check health monthly.
- [x] Add Ubuntu package-list refresh and non-removing package upgrades to
      scheduled runs; report reboot-required state without rebooting.
- [x] Align the Admin display, API responses, setup guide and systemd timer
      with the 15th-of-month schedule; scheduled runs refresh an old timer.
- [x] Check saved RPC nodes server-side every five seconds and show their
      connection status only in Admin settings.
- [x] Use GYDS=18 decimals and GYD=6 in the chain spec, node setup defaults,
      API, and explorer formatting.
- [!] Apply and verify the changed timer on the Ubuntu host; this workspace
      cannot access that server's systemd state. Run `sudo ./update.sh`, then
      check `systemctl list-timers gyds-explorer-auto-update.timer`.

## Blockchain Go and chain identity review

- [x] Verify active Geth configuration: Mainnet uses chain/network ID `198282`
      (`0x3068a`), Testnet uses `198281` (`0x30689`), and `node-setup.sh`
      validates both and writes the selected chain ID to genesis.
- [x] Confirm the archived Go backup already uses GYDS=18 decimals and
      GYD=6 decimals.
- [x] Make the archived Go prototype chain-aware: require Mainnet/Testnet,
      bind genesis and persisted data to chain identity, reject mismatched peers,
      and verify chain-bound P-256 signatures.
- [x] Add secret-safe Step 5 progress and failure diagnostics to `deploy.sh`;
      a domain is optional and omitted domains use the server IP over HTTP.
- [!] Run `deploy.sh` again on Ubuntu to confirm Step 5 proceeds; domains are
      optional. If it stops, provide the new line-numbered error output.
- [ ] Fix the wallet's Add Network action in Wallet Setup and shared wallet
      flows; the click currently does not successfully add the selected network.
- [!] Verify a live Mainnet `eth_chainId` after configuring a reachable RPC;
      the Replit preview's Mainnet RPC currently returns 502.
- [!] Run the full archived Go test suite when the Go package firewall permits
      the pinned dependency; it blocked `golang.org/x/crypto@v0.17.0` for a
      critical CVE. Do not bypass that block.

### Fresh isolated Testnet rollout — added 2026-11-29

- [x] Updated node setup to install and validate pinned Geth
      `1.13.15-c5ba367e` for every role, retry the official download, and fail
      rather than silently use an incompatible PPA build.
- [ ] On fresh servers, deploy Testnet MAIN first, then FULL, RPC, and LITE;
      verify the same genesis hash, chain ID `198281`, Geth version, peer/sync
      health, and local RPC. Publish test RPC only through the separate
      Cloudflare Tunnel hostname; keep ports `9545/9546` private.

## Token details implementation — 2026-12-15

See [to-do.md](to-do.md) for the ordered token-page requirements, missing data sources, implementation progress, and verification blockers. Existing deployment tasks above remain unchanged.


# GYD multi-collateral stablecoin protocol — 2026-12-16

This is the ordered implementation checklist for the uploaded MASTER DEVELOPMENT PROMPT. Earlier deployment and token-page checklists remain preserved. **Owner override: GYD uses 6 decimals, not 18.** Existing GYD contracts/balances, GYDS native gas (18 decimals), Mainnet chain ID 198282 and administrator-managed RPC settings must remain unchanged. The brief names https://rpc.netlifegy.com as its target, but must not overwrite runtime settings or presume connectivity.

Status: [x] COMPLETED AND TESTED or source inspection verified; [ ] NOT YET IMPLEMENTED; [!] BLOCKED BY EXTERNAL DEPENDENCY. Code awaiting execution tests is explicitly identified.

## Stage 1 — Inspect and preserve existing infrastructure
- [x] Inspect Solidity: token-contract.sol uses ^0.8.20, general owner minting/burning, configurable decimals; contracts/GYDSDexTestnet.sol is a testnet AMM, not protocol reserves. Root solc compiler exists; no Hardhat/Foundry configuration found.
- [x] Inspect explorer/wallet/token deployment: existing token details, RPC reads, runtime public wallet RPC settings and wallet-signed deployment can be reused. Do not reuse unrestricted owner minting for collateral-backed GYD.
- [x] Inspect API/PostgreSQL/indexer/auth: existing Express wallet-signature/JWT admin checks, coin settings and block/transaction indexing exist. Protocol collateral/oracle/claim event indexing is missing.
- [x] Resolve decimals: owner confirmed 6 for the new GYD protocol; no stored balances are rescaled.
- [x] Record architecture and reserve formulas in docs/gyd/ARCHITECTURE.md and RESERVE_ACCOUNTING.md.

## Stage 2 — Local contract foundations
- [x] Compile and execute tests for isolated GYDToken: fixed name/symbol, 6 decimals, zero initial supply, immutable contract-only controller, allowance-based burning, role-separated pause/recovery, mint/burn events, no administrator minting. `npm run test:gyd` passed.
- [x] Compile and execute tests for ReserveMath: verified-price input interface, decimal normalization, haircuts, 100% minimum, 110% preferred issuance capacity, burned pending liabilities, conservative rounding, redemption fees. `npm run test:gyd` passed.
- [x] Add deterministic transaction-sequence invariants for token supply across mint, transfer, and allowance-based burn. Arithmetic/token tests still do not establish protocol solvency.

## Stage 3 — Registry, custody and pricing
- [x] Add and test `contracts/gyd/CollateralRegistry.sol`: approved name/symbol/address/current chain/decimals/feed/haircut/allocation/deposit/mint limits; disabled-by-default deposits/redemptions; role-controlled configuration requiring a nonzero-delay timelock interface; emergency suspension by a separate pauser; timelock-only resumption. Registration verifies contract code and local chain identity, not asset/feed authenticity or backing. Configuration still requires a genuine reviewed asset/feed and an actual OpenZeppelin TimelockController; aggregate exposure enforcement is deferred to RiskManager.
- [x] Add and test `contracts/gyd/CollateralVault.sol`: exact received-balance accounting, SafeERC20, reentrancy protection, controller-only deposits/withdrawals, redemption registry checks, operation-ID replay protection, emergency pause and timelocked recovery. Fee-on-transfer/rebasing behavior is unsupported and fails closed; unsolicited surplus requires explicit reconciliation while paused. Local adversarial simulations verify unauthorized calls, caps, donation mismatch, pause and fee-on-transfer rejection.
- [x] Add and test `contracts/gyd/OracleRouter.sol`: Chainlink V3-compatible feed adapter, positive USD-18 prices, timestamp/round freshness checks, decimal validation, per-asset deviation limits, persistent circuit breaker, and timelocked policy/recovery. No fixed price fallback; no live GYDSchain feeds are configured or assumed.
- [!] Register genuine USDC/USDT/DAI only after owner supplies verified GYDSchain collateral addresses and authenticity/backing evidence. External-chain assets need secured bridge/custody verification first.
- [!] Configure live oracle adapters only after verified feed/provider availability is established; Chainlink availability on 198282 is not assumed.

## Stage 4 — Enforced issuance, redemption and accounting
- [ ] RiskManager.sol: minimum 100% and preferred 110%, exposure/concentration/liquidity checks, timelocked target, emergency issuance/redemption controls.
- [ ] ReserveAccounting.sol: exact supply/custody/risk-adjusted values, non-duplicated pending claims, reconciliation and accounting events.
- [ ] MintRedeemController.sol: approved deposit, verify actual receipt, fresh valuation, enforce resulting reserve ratio and mint caps, disclose fees and mint directly to user only after all checks pass.
- [ ] Redemption: validate balance/allowance, minimum and daily limits, collateral eligibility/liquidity, burn and release atomically; uniquely identified pending claims if necessary, settle only once and account liabilities until payout.
- [ ] Reject unauthorized mint/withdraw, zero/invalid inputs, stale/invalid/depegged prices, insufficient backing/liquidity, disabled assets, reentrancy, duplicate redemption and pause violations.

## Stage 5 — Existing backend and PostgreSQL integration
- [ ] Define reviewed migrations in the self-hosted PostgreSQL workflow for gyd_collateral_assets, gyd_reserve_snapshots, gyd_mint_transactions, gyd_redemption_transactions, gyd_collateral_deposits, gyd_collateral_withdrawals, gyd_oracle_observations, gyd_protocol_events and gyd_governance_actions; do not add unnecessary tables/columns.
- [ ] Extend existing indexer for authoritative chain events, unique event identities, confirmations, block-hash checkpoints, reorg rollback and periodic on-chain reconciliation. Never store private keys.
- [ ] Adapt authenticated admin APIs and public read APIs for protocol configuration/reserves/history; enforce roles server-side. Database balances are never mint authority.

## Stage 6 — Actual explorer and wallet interfaces
- [ ] Add /gyd overview, mint, redeem, transaction history and holdings using actual contract reads and wallet-approved transactions; disable operations until verified configuration exists.
- [ ] Add /gyd/reserves: actual outstanding GYD, reserves, adjusted backing/ratio/target, liquidity, pending claims, composition charts, oracle health, operation status, reconciliation and reserve events with clickable contracts/transactions.
- [ ] Extend GYD token details: target peg distinguished from actual market price; links to reserves, collateral, redemption, mint/burn history and verified audit/source information only when available.
- [!] Full holders/circulating supply/history depend on complete event indexing; actual price/charts depend on a reliable trading-data source. Never fabricate missing figures.
- [ ] Browser-check desktop/mobile wallet approval, mint/redeem confirmations, failures, unavailable data, navigation and admin access without changing existing wallet/network behavior.

## Stage 7 — Governance and independent security validation
- [ ] Integrate AccessControl, SafeERC20, ReentrancyGuard, Pausable, checks-effects-interactions and input validation across protocol contracts.
- [ ] Configure separated default admin/controller/collateral/oracle/pauser/read-only roles, timelock and recommended 3-of-5 multisignature. No individual key can mint without checks or withdraw all collateral.
- [ ] Execute local contract tests for deployment, registration, multiple collateral deposits, pricing, mint/redeem/burn, reconciliation, suspension, unauthorized access, depegging, stale feeds, reserve insufficiency, emergency pause, governance/key compromise and supply invariants.
- [ ] Add fuzz/invariant sequences for custody/supply/pending claims and migration tests if upgrades are chosen.
- [!] Independent security audit and legal/custody arrangements require qualified external parties; no audit or reserve attestation is claimed.

## Stage 8 — Deployment and documentation
- [ ] Add deploy.ts, configure.ts, verify.ts and initialize-reserves.ts with local/staging defaults, chain validation, explicit authorization gates and no automatic Mainnet deployment.
- [ ] Manifest: names/addresses/deployment tx/block/compiler/source verification/constructor configuration/network/chain ID; use RPC_URL, CHAIN_ID, DEPLOYER_PRIVATE_KEY, MULTISIG_ADDRESS, TIMELOCK_ADDRESS, EXPLORER_API_URL, ORACLE_CONFIGURATION privately where appropriate. No secrets in browser variables.
- [ ] Add docs/gyd/COLLATERAL_POLICY.md, REDEMPTION_POLICY.md, SECURITY.md, DEPLOYMENT.md and ORACLE_INTEGRATION.md; extend architecture/accounting docs with final functions, events, roles and administrative procedures.
- [!] Local-to-staging rollout requires working RPC, configured contracts/collateral/oracles and governance addresses. Production host access and approved wallet signatures are not available here.
- [!] Mainnet/public issuance stays prohibited until explicit human approval, verified collateral, operational oracles/redemption, tested reserves, multisignature, independent audit and legal/custody readiness.
- [ ] Final delivery report: inspected architecture; created/modified files; contracts/APIs/migrations/pages/wallet/oracle/collateral status; exact test results; security findings; readiness/dependencies; classify every feature as COMPLETED AND TESTED, IMPLEMENTED BUT NOT TESTED, BLOCKED BY EXTERNAL DEPENDENCY or NOT YET IMPLEMENTED.

### Implementation update — 2026-12-20
- [x] Token catalog cards open network-specific details for GYDS, GYD, TGYDS, and TGYD; GYD/TGYD show honest contract-unavailable states until their deployment addresses are configured. Added optional `VITE_TGYD_TOKEN_ADDRESS` deployment configuration.
- [x] The auto-update API detects the installed systemd timer directly, so `update.sh` installing the timer makes the protected Admin switch available without a separately injected environment flag.
- [x] Added the GYD contract/math simulation suite to the root `npm test` script. `npm run test:gyd` compiled and passed 14 Ganache tests.
- [!] Full `npm test` is blocked in this workspace because database-backed API tests require `DATABASE_URL`; focused token and auto-update tests passed.
- [!] Live Admin toggle/scheduled update behavior still needs verification on the Ubuntu deployment with its PostgreSQL configuration and systemd timer.
- [!] Remaining GYD protocol stages require verified collateral contracts and backing evidence, available oracle feeds, governance/timelock addresses, and finalized redemption policy. No live GYD deployment or issuance was performed; Mainnet remains blocked pending external security, legal, custody, and explicit deployment approval.

### Implementation update — 2026-12-21
- [x] Implemented and tested the initial same-chain GYD collateral registry with disabled-by-default operation flags, role-separated timelock configuration/emergency pause, risk metadata and per-asset caps. `npm run test:gyd` passed all 18 tests at that milestone.
- [x] Implemented and tested `CollateralVault` exact-transfer custody, per-token accounted balances, controller-only deposit/withdraw paths, pause/recovery controls, duplicate-operation rejection, and paused surplus reconciliation.
- [x] Implemented and tested `OracleRouter` Chainlink V3-compatible feed reads, positive USD-18 normalization, feed/timestamp/round validation, deviation limits, circuit-breaker trip, and timelock reset. The focused GYD suite now passes all 23 tests.
- [x] Set the requested GYDS launch reference to `$0.0001` (10,000 GYDS/USD) as display-only metadata; it is not used as a live price or sale settlement input.
- [!] Wallet-compatible PNGs are locally configured at public logo paths, but the Trust Wallet chain/token registry submission remains pending; no registered GYD contract address or acceptance is recorded.
- [!] Tests use local mock token/feed/timelock-interface contracts; they do not validate a production TimelockController deployment, collateral authenticity, oracle quality, aggregate risk enforcement, custody or solvency. No deployment or on-chain configuration was performed.
- [ ] Future separate multi-network liquidity-pool work: Ethereum EVM first, then Solana/other networks as requested. This is distinct from the GYD collateral registry; do not treat bridged or remote assets as local collateral without a separately reviewed trust/bridge design.


## GYDSchain token creation standards — requested 2026-12-21

This section records the requested standards for future token-creation work. Preserve existing wallet, deployment, and explorer infrastructure and backwards compatibility with deployed tokens. Do not claim completion until implemented and verified; never deploy to mainnet as part of testing.

### Standards, input, and supply
- [ ] Inspect current wallet connection, transaction confirmation, deployment, API, explorer, and existing contract flows before changes; preserve deployed-token compatibility.
- [ ] Support standards-compliant ERC-20, ERC-721, and ERC-1155 creation; use audited OpenZeppelin implementations where appropriate.
- [ ] Collect and validate name, symbol, description, supply, decimals (18 by default for ERC-20), logo, category, creator wallet, token type, and initial distribution.
- [ ] Validate supply ranges and distribution totals with overflow-safe bounds; show maximum supply and distinguish circulating, total, and maximum supply.
- [ ] Support fixed and controlled mintable supply. Disclose unlimited minting; identify mint authority. If burning is enabled, identify burn authority.

### Permissions and security
- [ ] Define and disclose owner, mint, burn, pause, blacklist, transfer-restriction, ownership-transfer, and renunciation permissions where supported.
- [ ] Enforce privileged operations on-chain with appropriate access control and transparent event records; do not rely on frontend-only checks.
- [ ] Use secure implementations, prevent unauthorized mint/burn, validate inputs, and apply reentrancy protection where relevant.
- [ ] Add emergency pause only when appropriate. Recommend multisignature ownership for high-value or critical deployments.
- [ ] Prevent duplicate/conflicting deployments. Never expose private keys, seed phrases, or deployment secrets; never add hidden backdoors or undisclosed administrator privileges.
- [ ] If transfer fees exist, disclose the percentage and recipient, configure a maximum, limit fee changes transparently, and prevent hidden/unlimited fee increases.

### Network and deployment confirmation
- [ ] Use GYDSchain chain ID 198282, native gas currency GYDS, and RPC `https://rpc.netlifegy.com`.
- [ ] Read the explorer URL from existing configuration; do not invent one or substitute for working blockchain infrastructure.
- [ ] Verify the connected wallet network before preparing a deployment.
- [ ] Show a pre-deployment confirmation with full token configuration, supply, permissions, estimated gas, creator wallet, applicable fees, and security warnings.
- [ ] Require explicit user confirmation and wallet confirmation before submitting any deployment transaction.

### Deployment records and token information
- [ ] Record contract address, transaction hash, deploying wallet, deployment block, and deployment date after a successful deployment.
- [ ] Verify source code on the configured explorer when available and show verified/unverified status accurately; never claim a token is audited without evidence.
- [ ] List deployed tokens on the GYDSchain explorer and support import into compatible EVM wallets.
- [ ] Provide a public token page with logo, name, symbol, address, standard, supply, decimals, creator, deployment date, holder count, transfer history, transactions, mint/burn history, ownership, verification status, permissions, and buy/sell information where supported.
- [ ] Clearly report unavailable holder/circulation/history data instead of fabricating it.

### Risk warnings, administration, and monitoring
- [ ] Warn about unlimited minting, centralized ownership, blacklist/transfer restrictions, and high transfer taxes before deployment and before interaction with risky tokens.
- [ ] Build an authorized management dashboard for statistics, holders/transfers, contract events, and information export.
- [ ] Gate mint, burn, pause/unpause, and ownership actions by verified on-chain authority and require wallet confirmation for state changes.

### Test-network release gate
- [ ] Add tests for supply boundaries, permissions, transfers, pause/restriction behavior, fee caps, duplicate-deployment handling, and transaction rejection paths.
- [ ] Test ERC-20, ERC-721, and ERC-1155 deployment, wallet compatibility, transfers, minting, burning, metadata, explorer indexing, and source verification on a GYDSchain test network before any mainnet release.
- [ ] Record test evidence and limitations. Mark features working only after relevant tests pass.
- [ ] Require a separate explicit release decision before mainnet deployment.

### Implementation update — 2026-12-21 (admin access and ERC-20 safeguards)
- [x] Added admin-managed feature visibility for the explorer modules. Public clients receive only enabled feature IDs; full configuration and toggle operations require the signed admin session.
- [x] Hid disabled modules from navigation and direct app routes, and gated their corresponding proxied API paths. Gate checks fail closed when the database cannot verify a feature; verified admin JWTs can still manage and access gated APIs.
- [x] Kept the existing USDT/Chainlink collateral page as an admin-only review draft with a static, non-operational $1.00 demo value; no oracle or collateral action is enabled by this UI.
- [x] Added the OpenZeppelin ERC-20 deployment review step with RPC gas estimate, token metadata (description/category/optional HTTPS logo), initial allocation disclosure (all to deployer), mint/supply permissions, 0% transfer fee, and no pause/blacklist/address restrictions.
- [x] Recorded the deployer, transaction hash, deployment block when returned, timestamp, and explicit `unverified` source status in the existing browser-local token registry. Non-TGYD metadata is also sent to the shared coin-settings catalog.
- [x] Recompiled the ERC-20 artifact for Shanghai and passed 5 Ganache contract tests covering cap, owner mint permissions, ownership transfer, disabled minting, fee-free transfers, holder burns, and invalid initial supply. `npm run typecheck` and `npm run test:deploy-token` also passed.
- [!] Admin toggle writes and server-side feature checks were not exercised against a live admin session/database in the preview. The preview confirmed guests see only the admin sign-in prompt; the authenticated toggle flow still needs an environment with the API and database available.
- [!] These gates govern this app and its proxied APIs; they cannot prevent users from accessing public blockchain data through unrelated RPC providers or other explorers.
- [ ] ERC-721/ERC-1155 creation, holder/transfer indexing, full public token information pages, and contract source verification remain unimplemented.
- [ ] Deployment records are still browser-local; durable cross-device token records and category metadata need a database-backed registry and deployment.
- [ ] Multisig ownership, pause/blacklist options, and configurable transfer taxes are intentionally not included in the current ERC-20 template; no tax functions exist, so the template transfer fee is fixed at 0%.

---

# GYD backed-reserve ecosystem — implementation backlog

This is a staged, not-yet-live plan for the requested GYD/USDT collateral system on the existing GYDSchain (chain ID 198282). It does not assert that USDT is deployed on GYDSchain, that any reserve exists, or that any mint, redemption, pool, oracle, or audit has succeeded. Do not enable financial actions or claim backing until the applicable verification, testnet, legal, and independent audit gates pass.

- [!] **1. Verify integrations and custody model:** inspect existing GYD/GYDS contracts, wallet and RPC integration, explorer/indexer, database, and admin authorization. Controlled custody on Ethereum mainnet is the selected direction for canonical USDT; the official Ethereum USD₮ contract address is pinned in the read-only monitor. Still required: independently verify deployed contract code through a configured mainnet RPC and document custody/control evidence. Do not treat a symbol/name as proof of token identity.
- [!] **2. Reserve monitoring and accounting:** a read-only admin monitor now supports up to 20 configured Ethereum addresses and queries balances at one finalized mainnet block for the expected USDT contract and six decimals. It reports gross observed balances only. Still required: RPC configuration, custody attestations, persisted snapshots, replay-safe deposit/redemption event tracking, liabilities and available/reserved accounting, GYD supply, treasury GYD, and pool separation. Never count unconfirmed or duplicate transfers.
- [ ] **3. Minting:** require independently verified, finalized collateral evidence; enforce the eligible-value limit and minimum 100% collateralization, two-person/multisig approval, replay protection, pause/fail-closed behavior, and auditable issuance-to-collateral references.
- [ ] **4. Redemption:** define whether processing is automatic or manual, eligibility, limits, fees, liquidity checks, state machine, and failure/reconciliation handling. Burn or irreversibly lock GYD before any reserve release.
- [ ] **5. GYD/USDT pool:** use a tested AMM implementation and keep LP funds separate from reserve accounting; expose pool balances, pricing, fees, liquidity shares, volume, and impact without implying LP assets back GYD.
- [ ] **6. GYDS/GYD pool:** use real on-chain pool prices and do not assume GYDS is worth USD 1; show depth, rates, fee, volume, and impact.
- [ ] **7. Swap UI and execution:** use on-chain quotes, slippage/minimum-output enforcement at execution, token/network verification, fee disclosure, wallet confirmation, and truthful transaction states/history.
- [ ] **8. Peg/reserve monitoring:** report measured price, deviation, reserve verification freshness, supply, collateral ratio, and redemption liquidity. Alert on configured thresholds and pause minting when verification fails or backing is insufficient; never claim a guaranteed peg.
- [ ] **9. Public transparency:** provide downloadable, timestamped reserve reports that separate independently verified on-chain observations from manual assertions and include liabilities, mint/redemption history, and verification time.
- [ ] **10. Security and release gates:** test authorization, replay/double-counting, reentrancy, pause, arithmetic, decimals, oracle/bridge/custody failures, concurrency, and redemption invariants on testnet. Require independent audit, multisig operations, and a separate explicit release decision before mainnet. Do not deploy unaudited financial contracts.
- [ ] Apply `scripts/sql/gyd-reserve-schema.sql` manually in pgAdmin only after reviewing it against the actual remote PostgreSQL version/database and taking an appropriate backup. This file only creates accounting schema; it does not connect to or modify a remote database from this workspace.
- [x] Keep one canonical checklist at lowercase `todo.md`; the former `to-do.md` checklist is merged below and its duplicate file is removed.

## Merged checklist — GYDSchain token details (formerly `to-do.md`)

Requested 2026-12-15. This checklist complements the existing explorer and deployment work and is preserved here so there is one canonical project checklist.

### 1. Inspect and preserve the existing explorer
- [x] Review token balances, coin settings, network/RPC helpers, wallets, transaction routes, and PostgreSQL indexer.
- [x] Identify the route conflict: `/tokens/:address` currently looks up a wallet rather than a token contract.
- [x] Confirm available data: published coin settings and ERC-20 RPC reads. The maintained indexer indexes blocks/transactions but does not provide token transfer/holder analytics; no token market-data provider is integrated.
- [x] Preserve wallet lookups under `/token-balances/:address`; use `/tokens/:contractAddress` for token details and `/tokens` for the asset list.

### 2. Dynamic overview and contract reads
- [x] Link listed assets to details; represent native GYDS separately with no invented contract address. GYD/TGYD catalog pages remain informational until a verified contract address is configured.
- [x] Read deployed ERC-20 name, symbol, decimals, total supply, and optional owner/pause state from the selected network; validate chain ID and deployed bytecode. Unit tests cover these reads; live Mainnet verification remains blocked below.
- [x] Reuse published descriptions/logos, copy addresses, and show contract/network details.
- [x] Show loading, retryable errors, invalid-address states, and mobile-friendly layouts.
- [!] Creator, creation transaction, verified source, maximum/circulating supply, and mint/burn permissions still need trustworthy indexed or registry data. Contract ownership alone does not prove permissions; total supply is not circulating supply. Native genesis allocation is read by `/api/network-supply` from the node's configured genesis file (`GYDS_MAINNET_GENESIS_PATH` / `GYDS_TESTNET_GENESIS_PATH`; defaults `/etc/gyds/genesis.json` and `/etc/gyds-testnet/genesis.json`). The production API must be able to read the node file. This is genesis allocation, not live or circulating supply.

### 3. Connected wallet holdings and actions
- [x] Read the connected wallet's actual balance with the token's on-chain decimals (`balanceOf` for ERC-20 and `eth_getBalance` for native coin).
- [x] Add receive/copy address and compatible `wallet_watchAsset` import actions.
- [x] Add wallet-confirmed ERC-20 transfers with amount/address/network validation and confirmed-transaction links; unit tests cover send validation. Live wallet signing still needs a configured deployed token and wallet.
- [!] Portfolio USD value and allocation require actual prices for all portfolio assets; do not infer USD value from an intended GYD peg.

### 4. Actual token transaction history
- [x] Read bounded recent Transfer logs from RPC, classify transfers/mints/burns, add search/type filters and pagination, and link hashes/addresses/blocks to existing details pages; Mainnet also supports indexed pagination.
- [x] Explain the scanned block range and show unavailable/error states instead of invented activity.
- [!] Transfer events are indexed from block 0 onward and exposed through a paginated read API, but reorg rollback/replay is not implemented. Contract interactions beyond Transfer, arbitrary event search, timestamp/status enrichment from receipts/blocks, and finality remain unverified; do not treat a mined log as finality proof.

### 5. Market analytics
- [!] Integrate a provider or actual trading venue that lists these tokens; awaiting the owner's provider/venue details.
- [x] For native Mainnet GYDS, show the requested `$0.0001 USD` launch reference as a clearly labeled display-only fallback; a configured live market quote takes precedence automatically.
- [!] Once connected, show price, 24-hour change, market cap, volume and historical price/volume/market-cap charts with 24H, 7D, 1M, 3M, 1Y, ALL filters. Show honest unavailable states until real data exists.

### 6. Holder analytics and tokenomics
- [!] Implement full Transfer indexing with reorg handling, checkpointing, mint/burn accounting, pagination and exact integer balances, then expose holder count, top 10, supply percentages and distribution.
- [!] Allocation, vesting, circulating/maximum supply, reserves/redemption, staking, audits and oracles require verified contracts or reliable published records. Do not invent or claim these integrations.

### 7. Verification and rollout
- [x] Add and run focused tests for chain identity, contract validation, decimals, transfer classification and send rules (16 token-detail tests pass).
- [!] Check token navigation, actual RPC error states, and simulated ERC-20 success states in desktop/mobile browsers. Supply navigation and the missing-node fallback were checked at 369×509 and 1280×800; the native Mainnet GYDS details route renders the `$0.0001 USD` display-only fallback. No readable production genesis file is available in this preview, and wallet-confirmed ERC-20 success remains unverified until a deployed address and wallet RPC are available.
- [x] Root type-check passes; `npm run test:gyd` passes all 23 local protocol tests, including OracleRouter and CollateralVault.
- [!] The explorer test suite has 67 passing tests; two API/database-dependent suites could not load because `DATABASE_URL` is not configured in this workspace.
- [!] Verify real deployed token contracts on Mainnet chain ID 198282 once a working RPC and deployed token address are available. Mocked checks are not live-chain verification.
- [!] Deploy updated explorer/API code to the separate production server and verify wallet-signed sends there; production host access and wallet approval are not available here.

## Additional admin-managed network RPC settings — 2026-12-21
- [x] Add admin-managed, persistent RPC settings for EVM, Solana, and other networks without implying chain-specific explorer, swap, or pool support.
- [x] Validate public HTTPS RPC endpoints server-side and restrict writes to authenticated admins.
- [x] Add an idempotent pgAdmin SQL seed file: `scripts/sql/additional-network-rpc-settings.sql`.
- [x] Configure Vercel SPA rewrites so direct refreshes on client routes serve the app entry point.
- [ ] Run the SQL seed on the remote PostgreSQL database before deploying the API change; this workspace cannot access that database.
