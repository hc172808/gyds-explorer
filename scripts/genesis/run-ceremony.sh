#!/usr/bin/env bash
# GYDSchain genesis ceremony. Builds the execution + beacon genesis for ONE network
# from the reviewed inputs in networks/<net>/, checks the result, and writes a manifest.
#
# Usage: bash scripts/genesis/run-ceremony.sh <testnet|mainnet>
#
# Safe by design:
#   - Never touches /var/lib/gyds, /etc/gyds or any running node.
#   - Refuses to overwrite a genesis that already exists in networks/<net>/.
#   - Uses a pinned generator image (by digest), no private keys or mnemonics.
set -euo pipefail

NET="${1:-}"
case "$NET" in
  testnet|mainnet) ;;
  *) echo "Usage: $0 <testnet|mainnet>" >&2; exit 64 ;;
esac

# ethpandaops/ethereum-genesis-generator 6.2.15 (released 2026-12-18), multi-arch index digest.
GENERATOR_IMAGE="ethpandaops/ethereum-genesis-generator@sha256:64873c7e251f419a161e696138d4a7a6fa437797e0b3fc14200288c93c1b7a63"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NET_DIR="$REPO_ROOT/networks/$NET"
# Files published to every node. mnemonics.yaml, jwt and bootstrap_nodes.txt are deliberately excluded.
PUBLISHED_FILES=(
  genesis.json config.yaml genesis.ssz
  deposit_contract.txt deposit_contract_block.txt deposit_contract_block_hash.txt
  genesis_validators_root.txt genesis_block_hash.txt
)

die() { echo "ERROR: $*" >&2; exit 1; }

for tool in docker node jq sha256sum; do
  command -v "$tool" >/dev/null 2>&1 || die "'$tool' is required"
done
[ -f "$NET_DIR/network.json" ] || die "missing $NET_DIR/network.json"
[ -f "$NET_DIR/ceremony-inputs.json" ] || die "missing $NET_DIR/ceremony-inputs.json (copy ceremony-inputs.example.json and fill it in)"
[ -f "$NET_DIR/validators.json" ] || die "missing $NET_DIR/validators.json (copy validators.example.json and fill it in)"
for f in "${PUBLISHED_FILES[@]}" MANIFEST.sha256; do
  [ -e "$NET_DIR/$f" ] && die "$NET_DIR/$f already exists. A published genesis is never regenerated in place."
done

if [ "$NET" = "mainnet" ] && [ "${GYDS_MAINNET_CEREMONY_APPROVED:-}" != "yes" ]; then
  die "mainnet ceremony needs explicit owner approval: re-run with GYDS_MAINNET_CEREMONY_APPROVED=yes"
fi

WORK="$(mktemp -d -t gyds-genesis-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/output"

echo "==> Validating ceremony inputs for $NET"
node "$REPO_ROOT/scripts/genesis/build-values.mjs" "$NET" "$WORK"

echo "==> Running pinned genesis generator"
docker run --rm -u "$(id -u):$(id -g)" \
  -v "$WORK/output:/data" \
  -v "$WORK/values.env:/config/values.env:ro" \
  -v "$WORK/validators.txt:/config/validators.txt:ro" \
  "$GENERATOR_IMAGE" all

echo "==> Checking generated files against the plan"
node "$REPO_ROOT/scripts/genesis/check-output.mjs" "$WORK"

echo "==> Publishing to networks/$NET"
for f in "${PUBLISHED_FILES[@]}"; do
  [ -f "$WORK/output/metadata/$f" ] || die "generator did not produce $f"
  cp "$WORK/output/metadata/$f" "$NET_DIR/$f"
done
cp "$WORK/values.env" "$NET_DIR/values.env"
(cd "$NET_DIR" && sha256sum "${PUBLISHED_FILES[@]}" network.json > MANIFEST.sha256)

echo
echo "Genesis for $NET created."
echo "  Execution genesis block hash: $(cat "$NET_DIR/genesis_block_hash.txt")"
echo "  Genesis validators root:      $(cat "$NET_DIR/genesis_validators_root.txt")"
echo "Next: review the diff, commit networks/$NET, and share both hashes with every operator out of band."
