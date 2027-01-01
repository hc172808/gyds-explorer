#!/usr/bin/env bash
# Verifies a GYDSchain network directory before a node uses it.
# Run on every node before `geth init` and before the beacon node first starts.
#
# Usage: bash scripts/verify-genesis.sh <network-dir> <expected-chain-id> [expected-genesis-block-hash] [--with-geth]
#   expected-genesis-block-hash: the hash published by the ceremony, received out of band.
#   --with-geth: also compute block 0 with the installed geth in a throwaway datadir.
#
# Exit codes: 0 ok, 1 verification failed, 64 usage error.
set -euo pipefail

DIR="${1:-}"
CHAIN_ID="${2:-}"
EXPECTED_HASH=""
WITH_GETH="no"
for arg in "${@:3}"; do
  case "$arg" in
    --with-geth) WITH_GETH="yes" ;;
    0x*) EXPECTED_HASH="$(echo "$arg" | tr 'A-F' 'a-f')" ;;
    *) echo "Unknown argument: $arg" >&2; exit 64 ;;
  esac
done

[ -n "$DIR" ] && [ -n "$CHAIN_ID" ] || { echo "Usage: $0 <network-dir> <chain-id> [genesis-hash] [--with-geth]" >&2; exit 64; }
case "$CHAIN_ID" in 198281|198282) ;; *) echo "Chain ID must be 198281 or 198282" >&2; exit 64 ;; esac

fail() { echo "GENESIS VERIFICATION FAILED: $*" >&2; exit 1; }
ok() { echo "  ok  $*"; }

[ -f "$DIR/MANIFEST.sha256" ] || fail "no MANIFEST.sha256 in $DIR"
echo "Verifying $DIR"

(cd "$DIR" && sha256sum --quiet -c MANIFEST.sha256) || fail "a network file does not match MANIFEST.sha256"
ok "all files match MANIFEST.sha256"

actual_chain="$(jq -r '.config.chainId' "$DIR/genesis.json")"
[ "$actual_chain" = "$CHAIN_ID" ] || fail "genesis.json chainId is $actual_chain, expected $CHAIN_ID"
ok "execution chain ID $CHAIN_ID"

jq -e '.config | has("clique") or has("ethash") | not' "$DIR/genesis.json" >/dev/null || fail "genesis.json contains Clique/Ethash: this is not a PoS genesis"
ok "no Proof of Authority engine"

grep -Eq "^DEPOSIT_CHAIN_ID: *$CHAIN_ID *$" "$DIR/config.yaml" || fail "config.yaml DEPOSIT_CHAIN_ID is not $CHAIN_ID"
ok "beacon config chain ID $CHAIN_ID"

published_hash="$(tr -d ' \n' < "$DIR/genesis_block_hash.txt" | tr 'A-F' 'a-f')"
if [ -n "$EXPECTED_HASH" ]; then
  [ "$published_hash" = "$EXPECTED_HASH" ] || fail "genesis hash $published_hash does not match the expected $EXPECTED_HASH"
  ok "genesis hash matches the out-of-band value"
else
  echo "  warn no expected genesis hash given; only file integrity was checked"
fi

if [ "$WITH_GETH" = "yes" ]; then
  command -v geth >/dev/null 2>&1 || fail "--with-geth given but geth is not installed"
  tmp="$(mktemp -d -t gyds-verify-XXXXXX)"
  trap 'rm -rf "$tmp"' EXIT
  geth --datadir "$tmp" init "$DIR/genesis.json" >/dev/null 2>&1 || fail "geth could not initialise genesis.json"
  computed="$(geth --datadir "$tmp" --networkid "$CHAIN_ID" --nodiscover --maxpeers 0 --port 0 \
    --authrpc.port 0 --ipcdisable --exec 'eth.getBlock(0).hash' console 2>/dev/null | tr -d '"\r\n ' | tr 'A-F' 'a-f')"
  [ "$computed" = "$published_hash" ] || fail "geth computes block 0 as $computed, published value is $published_hash"
  ok "geth computes the same genesis block hash"
fi

echo "Genesis verification passed for chain $CHAIN_ID."
