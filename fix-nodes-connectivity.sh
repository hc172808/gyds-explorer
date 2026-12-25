#!/usr/bin/env bash
# ============================================================
# GYDS Explorer — Fix node connection status, wallet RPC and features
# ============================================================
# Run on the server after pulling the latest code:
#   sudo ./fix-nodes-connectivity.sh
#   sudo ./fix-nodes-connectivity.sh --url https://explorer.example.com
#
# What it does:
#   0. Gives every database table to the API's database user (tables owned by
#      "postgres" stop the API from loading features and saving node status).
#   1. Enables every feature gate (admins can disable them later in the UI).
#   2. Probes every node in Admin -> Nodes from this server and updates its
#      connected/disconnected status in PostgreSQL.
#   3. Points wallet_rpc_mainnet / wallet_rpc_testnet at this server's own
#      /api/rpc proxy instead of the hosted app.netlifegy.com fallback.
#   4. Restarts gyds-api and verifies the local API responses.
#
# Options:
#   --app-dir DIR     Deployment directory (default: /var/www/gyds-explorer)
#   --url URL         Public URL of this explorer (default: auto-detected)
#   --features-only   Only enable feature gates
#   --nodes-only      Only repair nodes and wallet RPC settings
#   --no-restart      Skip the PM2 restart and verification
# ============================================================

set -uo pipefail

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'
info() { echo -e "${CYAN}[i]${NC} $1"; }
ok()   { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[x]${NC} $1" >&2; exit 1; }

APP_DIR="${APP_DIR:-/var/www/gyds-explorer}"
PUBLIC_URL=""
RESTART=true
NODE_FLAGS=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --app-dir)       APP_DIR="${2:-}"; shift 2 ;;
    --app-dir=*)     APP_DIR="${1#*=}"; shift ;;
    --url)           PUBLIC_URL="${2:-}"; shift 2 ;;
    --url=*)         PUBLIC_URL="${1#*=}"; shift ;;
    --features-only|--nodes-only) NODE_FLAGS+=("$1"); shift ;;
    --no-restart)    RESTART=false; shift ;;
    -h|--help)
      sed -n '1,30p' "$0"
      exit 0
      ;;
    *) err "Unknown option: $1" ;;
  esac
done

[ -d "${APP_DIR}" ] || err "App directory not found: ${APP_DIR}"
[ -f "${APP_DIR}/.env" ] || err "Missing ${APP_DIR}/.env"
command -v node >/dev/null 2>&1 || err "Node.js is required."

NODE_SCRIPT="${APP_DIR}/scripts/fix-nodes-connectivity.mjs"
[ -f "${NODE_SCRIPT}" ] || err "Missing ${NODE_SCRIPT}. Update the code first (sudo ./update.sh), then rerun this script."

NODE_ARGS=("${NODE_SCRIPT}" --app-dir "${APP_DIR}")
if [ -n "${PUBLIC_URL}" ]; then
  NODE_ARGS+=(--url "${PUBLIC_URL}")
fi
if [ "${#NODE_FLAGS[@]}" -gt 0 ]; then
  NODE_ARGS+=("${NODE_FLAGS[@]}")
fi

echo ""
echo "============================================================"
echo " GYDS Explorer node / wallet / feature repair"
echo " App dir: ${APP_DIR}"
echo "============================================================"

OWNERSHIP_SCRIPT="${APP_DIR}/scripts/fix-db-ownership.sh"
if [ -f "${OWNERSHIP_SCRIPT}" ]; then
  info "Making sure the API's database user owns every table..."
  APP_DIR="${APP_DIR}" bash "${OWNERSHIP_SCRIPT}" || warn "Could not repair table ownership; run it manually: sudo bash ${OWNERSHIP_SCRIPT}"
fi

if ! (cd "${APP_DIR}" && node "${NODE_ARGS[@]}"); then
  err "Repair script reported an error. Fix the message above and rerun."
fi

if [ "${RESTART}" = true ]; then
  if command -v pm2 >/dev/null 2>&1 && pm2 describe gyds-api >/dev/null 2>&1; then
    info "Restarting gyds-api so the new wallet/health logic is live..."
    pm2 restart gyds-api --update-env >/dev/null 2>&1 || warn "pm2 restart gyds-api failed; check 'pm2 logs gyds-api'."
    pm2 save >/dev/null 2>&1 || true
    ok "gyds-api restarted."
  else
    warn "PM2 service 'gyds-api' was not found; restart the API manually if it is running elsewhere."
  fi

  API_PORT="$(awk -F= '$1 == "API_PORT" {print $2; exit}' "${APP_DIR}/.env" 2>/dev/null || true)"
  API_PORT="${API_PORT:-3001}"
  sleep 2

  info "Verifying local API on port ${API_PORT}..."
  if command -v curl >/dev/null 2>&1; then
    FEATURES_JSON="$(curl -fsS --max-time 8 "http://127.0.0.1:${API_PORT}/api/feature-gates" 2>/dev/null || true)"
    if [ -n "${FEATURES_JSON}" ]; then
      echo "  feature-gates: ${FEATURES_JSON}"
    else
      warn "Could not read /api/feature-gates (API may still be starting)."
    fi
    NODES_JSON="$(curl -fsS --max-time 8 "http://127.0.0.1:${API_PORT}/api/nodes" 2>/dev/null || true)"
    if [ -n "${NODES_JSON}" ]; then
      echo "  public nodes:  ${NODES_JSON}"
    else
      warn "Could not read /api/nodes (API may still be starting)."
    fi
    RPC_JSON="$(curl -fsS --max-time 8 -X POST -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
      "http://127.0.0.1:${API_PORT}/api/rpc?network=mainnet" 2>/dev/null || true)"
    if [ -n "${RPC_JSON}" ]; then
      echo "  mainnet proxy: ${RPC_JSON}"
    else
      warn "Mainnet RPC proxy returned no response. Check node chain IDs and 'pm2 logs gyds-api'."
    fi
  fi
fi

echo ""
ok "Done."
echo "  - Open Admin -> Nodes: each working node should now show Connected."
echo "  - Wallets that already imported the network keep the old RPC URL cached;"
echo "    in MetaMask remove/re-add the network or update its RPC URL to this server's /api/rpc."
echo "  - Feature gates are all enabled now; disable any you want from /feature-gates."
echo ""
