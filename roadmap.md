# RPC settings
- [x] Repair node RPC requests and wallet network switching; 24 regression tests passed and browser chain ID is 198282.
- [ ] Verify live block/balance reads and authorized wallet login; hosted RPC returns HTTP 502 for block/balance requests, and failing node URL/admin wallet access are needed.
- [x] Update Go denominations and verify GYDS 18/GYD 6 with race tests and Go vet.
- [ ] Audit scripts for errors and fix identified failures, including decimal validation.
- [x] Configure the requested RPC URL using existing persistent admin node settings.
- [x] Verify defaults and protected save requests (8 passing tests), browser RPC chain ID (198282), and preview build health.
- [ ] Verify save and refresh with an authorized admin wallet; blocked on a signed-in admin session.