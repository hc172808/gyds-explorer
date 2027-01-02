# Wallet release: sections 18–19C

## Release boundaries

GYDS is native gas currency with 18 decimals. Mainnet is 198282 (`0x3068a`).
GYD is a separate six-decimal ERC-20 with a $1 target, not a verified market
price. Network setup does not automatically import GYD. Testnet is 198281
(`0x30689`) with native TGYDS and a separate TGYD contract.

No Mainnet GYD deployment, real issuance, registry submission or third-party
approval is performed by this work. The generic token builder is not the
protocol deployment flow. See `docs/gyd/ARCHITECTURE.md` for release prerequisites.

## Deployment and registration sequence

1. Complete and independently review the immutable controller-only minter,
   collateral vault, authenticated prices, risk accounting, redemption and
   multisignature/timelock governance. Rehearse on isolated staging first.
2. Obtain explicit Mainnet deployment approval. The future protocol deployment
   screen must connect the authorized wallet, switch to 198282, show governance
   and controller addresses, zero initial supply and six decimals before signing.
3. Wait for a successful confirmed receipt. Archive checksummed contract address,
   transaction hash, block, chain, compiler settings and constructor arguments.
   Never use a predicted address or a wallet address as the approved contract.
4. In authenticated Admin → Coins, save GYD's receipt address with name GYD and
   six decimals. The API refuses mismatched/undeployed contracts and unavailable
   validation. Metadata checks do not certify protocol security or reserves.
5. Check `/tokens/gyd`, `/tokens/<contract-address>`, wallet balances and
   `/wallet/setup`. Settings are persistent in the existing server PostgreSQL
   coin catalog. No private keys belong in these settings.
6. Read the public metadata JSON. Confirm it contains the official public RPC
   and explorer and exact integer supply. A failed token verification leaves
   `tokens` empty with a status explanation; do not submit that as a token listing.

## User troubleshooting

| Problem | Safe next action |
| --- | --- |
| No wallet detected | Open the official explorer in a normal extension-enabled browser or your wallet's in-app browser. Use Manual setup if there is no injected wallet. |
| User rejected | Finish or dismiss the wallet prompt, then deliberately retry. No funds moved. |
| Request already pending | Open/unlock your wallet and finish the existing request. |
| Unsupported network method | Copy manual network details and add them in wallet settings. |
| Unsupported token method | Switch to Mainnet and copy GYD contract, symbol and decimals into manual token import. |
| RPC unavailable | Fix the node through Admin settings; verify `eth_chainId` and a real `eth_blockNumber`. A chain-ID-only endpoint is not sufficient. |
| Localhost RPC | `127.0.0.1` in a wallet means the user's device, not your server. Use the saved public HTTPS proxy. Never expose validator/admin RPC to fix this. |
| Wrong chain | Use Mainnet 198282 for GYD. Testnet and Custom must not import Mainnet GYD. |
| Network added but GYD rejected | Network setup may have succeeded independently. Use the separate Add GYD token action after fixing the rejection; do not redeploy or move funds. |
| GYD button disabled | Check Mainnet selection, saved receipt address, deployed code and metadata. The button stays disabled while checks fail. |
| Metadata returns 503 | Set the official public HTTPS explorer and public wallet RPC; confirm the API can read its PostgreSQL settings. |
| Missing wallet logo | An offered image is not a registry approval. Do not claim Trust Wallet support from a successful watchAsset prompt. |

## Wallet support matrix

Application-level injected-provider simulations and desktop/mobile browser
checks are not tests of installed third-party wallet software.

| Wallet/context | Integration offered | Actual provider/device status |
| --- | --- | --- |
| MetaMask desktop | Standard EVM switch/add and ERC-20 watchAsset; manual fallback | External wallet verification pending |
| Rabby desktop | Compatible injected EVM provider; manual fallback | External wallet verification pending |
| Coinbase Wallet desktop | Compatible injected EVM provider; manual fallback | External wallet verification pending |
| Brave Wallet desktop | Compatible injected EVM provider; manual fallback | External wallet verification pending |
| Trust Wallet mobile in-app browser | Injected EVM provider where supported; manual fallback | Chain eligibility and device verification pending |
| Mobile Safari/Chrome without wallet injection | Instructions and copyable manual setup | No remote wallet-control or WalletConnect session implemented |
| Testnet | Separate network metadata; Mainnet GYD import disabled | Real simultaneous-node/device verification pending |

On each target wallet/device, record version, date, chain, network approval,
token approval, native balance, GYD balance, rejection, unsupported methods and
screenshots. Confirm balances against the same independent chain. Do not mark a
wallet supported before these checks pass. Provider-specific deep links are
intentionally omitted until their current formats and official destination are
verified; do not put private data into links.

## Registry submission packet — draft, not submitted

Collect these before creating an external submission:

- Official website, explorer, documentation, terms, privacy, support and social
  links confirmed by the owner. Current code defaults are not ownership proof.
- Chain name GYDSChain, ID/network ID 198282, native GYDS/18, independently
  verified genesis and canonical block data.
- Saved public HTTPS RPC endpoints, uptime/availability evidence and public
  method restrictions. Never include server-local URLs, credentials or keystores.
- Reviewed source and deployed GYD receipt address, GYD/6 and live total supply;
  source verification URL and security/release evidence.
- Separate network and token logos. Confirm artwork before promotion and use
  compact PNG exports. Publish immutable versioned HTTPS files, preserve older
  versions and check type, dimensions and unauthenticated access externally.
- Supply/circulation evidence required by each registry, with no invented
  holders, liquidity, backing or prices.

### EVM chain directories

Use the current [ethereum-lists/chains contribution documentation](https://github.com/ethereum-lists/chains).
It specifies `_data/chains/eip155-198282.json` and separate icon metadata when an
icon is supplied; icon URLs must resolve through IPFS. Do not label our explorer
EIP-3091-compatible without checking its links. The public wallet document is an
input for the packet, not this registry's submission format. Recheck chain-ID
and short-name conflicts and contribution checks before preparing a pull request.
Confirm the exact directory used by each wallet instead of assuming one listing
enables every wallet.

### Trust Wallet

Start with the official [trustwallet/assets repository](https://github.com/trustwallet/assets)
and its linked contribution/Assets App process. Its README says brand-new tokens
are not accepted and requires established information/non-minimal circulation.
Confirm GYDSChain network eligibility first; placing GYD into Ethereum's asset
folder would misidentify its chain. Recheck the current image, checksum, metadata,
circulation, review and any fee requirements there before submitting or paying.
No fee is paid and no listing is submitted here.

### Other token lists

Submit only after official links, source verification, receipt address and logo
are final. Meet each provider's format and eligibility separately. Wallet imports
must continue to work independently of listing approval.

### Official link status

The public wallet metadata exposes `officialLinks` and an `officialLinksStatus`.
The deployment default supplies the explorer and its `/terms` page. Website,
documentation, support and privacy remain `null` until the owner configures
`OFFICIAL_WEBSITE_URL`, `OFFICIAL_DOCUMENTATION_URL`, `OFFICIAL_SUPPORT_URL`
and `OFFICIAL_PRIVACY_URL` with public HTTPS addresses. Do not substitute an RPC
URL or invent a documentation/support destination. A complete packet still needs
external destination checks and owner confirmation before submission.

### Submission tracker

| Destination | Packet | Submission link | Review/approval |
| --- | --- | --- | --- |
| EVM chain directory | Waiting for owner links and independently checked live RPC | None | Not submitted |
| Trust Wallet network/native asset | Waiting for chain eligibility and official metadata | None | Not submitted |
| Trust Wallet GYD | Waiting for approved contract, eligibility and circulation evidence | None | Not submitted |
| Other token lists | Provider not chosen; contract and official links pending | None | Not submitted |

After approval, recheck chain, RPC, explorer, contract and image data externally.
For every change, retain old immutable image URLs, update approved metadata and
repeat the real-wallet checks; approvals are independent of this application.

## Official wallet references

- [MetaMask ERC-20 display/import guidance](https://docs.metamask.com/metamask-connect/evm/guides/metamask-exclusive/display-tokens/)
- [MetaMask wallet_addEthereumChain reference](https://docs.metamask.com/metamask-connect/evm/reference/json-rpc-api/wallet_addEthereumChain.md)

These document the standard prompts, not an assurance that our unlisted chain
works in every wallet. External registry rules should be re-read at submission.