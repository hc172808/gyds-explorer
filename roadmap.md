# RPC settings
- [ ] Add persistent admin public wallet RPC settings and verify saved URLs reach wallet imports and manual setup details.
- [x] Repair node RPC requests and wallet network switching; 24 regression tests passed and browser chain ID is 198282.
- [ ] Restore hosted RPC block/balance reads (currently HTTP 502), then verify wallet import and authorized wallet login end-to-end; app now uses the stable public proxy and blocks imports when block reads fail.
- [x] Update Go denominations and verify GYDS 18/GYD 6 with race tests and Go vet.
- [ ] Audit scripts for errors and fix identified failures, including decimal validation.
- [x] Configure the requested RPC URL using existing persistent admin node settings.
- [x] Verify defaults and protected save requests (8 passing tests), browser RPC chain ID (198282), and preview build health.
- [ ] Verify save and refresh with an authorized admin wallet; blocked on a signed-in admin session.

# Token details
- [ ] Implement and verify the available token overview, navigation, wallet actions, and bounded RPC transfer history; track data-source blockers in to-do.md.

- [ ] Explain market-data prerequisites and practical launch options; owner confirms no provider or trading venue is connected.

# GYD protocol request — 2026-12-16
- [x] Add uploaded master requirements to todo.md in ordered stages and record confirmed six-decimal GYD.
- [ ] Complete and test isolated token and reserve-arithmetic foundations locally; do not enable issuance or deploy Mainnet.
- [!] Complete subsequent registry/vault/oracle/controller/indexer/dashboard rollout after verified collateral/feed and governance configuration are available; full steps remain in todo.md.

# Sections 18–19C — wallet release
- [x] Verify saved GYD metadata before registration/import and keep wallet onboarding network-safe; 106 explorer tests passed.
- [x] Implement runtime public wallet metadata and registry guidance; owner links, immutable hosting and deployed GYD remain pending.
- [x] Exercise simulated desktop/mobile wallet flows and update sections 18–19C; real-wallet tests and external submissions remain pending.
