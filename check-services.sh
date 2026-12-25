#!/bin/bash
# ============================================================
# GYDS Explorer — Service and Port Health Check
# ============================================================
# Run on the server:
#   sudo bash check-services.sh
#
# This checks local listeners and local HTTP/RPC responses. A
# successful local check does not replace testing the cloud
# provider firewall from another machine.
# ============================================================

set -u

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'
FAILURES=0
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_ENV="${SCRIPT_DIR}/.env"
NODE_ENV="/etc/gyds/node.env"
MAINNET_CHAIN_ID=198282

pass() { echo -e "${GREEN}[PASS]${NC} $1"; }
warn() { echo -e "${YELLOW}[SKIP]${NC} $1"; }
fail() { echo -e "${RED}[FAIL]${NC} $1"; FAILURES=$((FAILURES + 1)); }
info() { echo -e "${CYAN}[INFO]${NC} $1"; }

env_value() {
  local file="$1"
  local key="$2"
  awk -F= -v key="${key}" '
    $1 == key {
      value = substr($0, index($0, "=") + 1)
      sub(/\r$/, "", value)
      print value
      exit
    }
  ' "${file}" 2>/dev/null
}

configured_value() {
  local file="$1"
  local key="$2"
  local default_value="$3"
  local value
  value="$(env_value "${file}" "${key}")"
  if [ -n "${value}" ]; then
    printf '%s' "${value}"
  else
    printf '%s' "${default_value}"
  fi
}

WEB_PORT="${WEB_PORT:-}"
if [ -z "${WEB_PORT}" ] && [ -f "${APP_ENV}" ]; then
  WEB_PORT="$(configured_value "${APP_ENV}" WEB_PORT 8080)"
fi
WEB_PORT="${WEB_PORT:-8080}"

API_PORT="${API_PORT:-3001}"
FEATURE_GATE_PORT="${FEATURE_GATE_PORT:-3002}"
DB_PORT="${DB_PORT:-5432}"
DB_HOST="${DB_HOST:-localhost}"
DB_NAME="${DB_NAME:-gyds_explorer}"
DB_USER="${DB_USER:-gyds_admin}"
PGADMIN_PORT="${PGADMIN_PORT:-8008}"
P2P_PORT="${P2P_PORT:-30303}"
RPC_PORT="${RPC_PORT:-8545}"
WS_PORT="${WS_PORT:-8546}"
METRICS_PORT="${METRICS_PORT:-6060}"
NODE_CHAIN_ID="${MAINNET_CHAIN_ID}"

if [ -f "${APP_ENV}" ]; then
  API_PORT="$(configured_value "${APP_ENV}" API_PORT "${API_PORT}")"
  FEATURE_GATE_PORT="$(configured_value "${APP_ENV}" FEATURE_GATE_PORT "${FEATURE_GATE_PORT}")"
  DB_PORT="$(configured_value "${APP_ENV}" DB_PORT "${DB_PORT}")"
  DB_HOST="$(configured_value "${APP_ENV}" DB_HOST "${DB_HOST}")"
  DB_NAME="$(configured_value "${APP_ENV}" DB_NAME "${DB_NAME}")"
  DB_USER="$(configured_value "${APP_ENV}" DB_USER "${DB_USER}")"
  PGADMIN_PORT="$(configured_value "${APP_ENV}" PGADMIN_PORT "${PGADMIN_PORT}")"
fi

if [ -f "${NODE_ENV}" ]; then
  P2P_PORT="$(configured_value "${NODE_ENV}" P2P_PORT "${P2P_PORT}")"
  RPC_PORT="$(configured_value "${NODE_ENV}" RPC_PORT "${RPC_PORT}")"
  WS_PORT="$(configured_value "${NODE_ENV}" WS_PORT "${WS_PORT}")"
  METRICS_PORT="$(configured_value "${NODE_ENV}" METRICS_PORT "${METRICS_PORT}")"
  NODE_CHAIN_ID="$(configured_value "${NODE_ENV}" CHAIN_ID "${NODE_CHAIN_ID}")"
fi

valid_port() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

for port_definition in \
  "WEB_PORT:${WEB_PORT}" \
  "API_PORT:${API_PORT}" \
  "FEATURE_GATE_PORT:${FEATURE_GATE_PORT}" \
  "DB_PORT:${DB_PORT}" \
  "PGADMIN_PORT:${PGADMIN_PORT}" \
  "P2P_PORT:${P2P_PORT}" \
  "RPC_PORT:${RPC_PORT}" \
  "WS_PORT:${WS_PORT}" \
  "METRICS_PORT:${METRICS_PORT}"; do
  port_name="${port_definition%%:*}"
  port_value="${port_definition#*:}"
  valid_port "${port_value}" || fail "${port_name} is not a valid TCP port: '${port_value}'"
done

WEB_DEPLOYED=false
[ -f "/etc/nginx/sites-enabled/gyds-explorer" ] && WEB_DEPLOYED=true
[ -d "${SCRIPT_DIR}/dist" ] && WEB_DEPLOYED=true

# The API now lives in artifacts/api-server; api/server.js is only on old installs.
API_EXPECTED=false
[ -f "${SCRIPT_DIR}/api/server.js" ] && API_EXPECTED=true
[ -d "${SCRIPT_DIR}/artifacts/api-server" ] && [ -f "${APP_ENV}" ] && API_EXPECTED=true
command -v pm2 >/dev/null 2>&1 && pm2 describe gyds-api >/dev/null 2>&1 && API_EXPECTED=true

PGADMIN_EXPECTED=false
[ -f "${APP_ENV}" ] && grep -q '^PGADMIN_URL=' "${APP_ENV}" && PGADMIN_EXPECTED=true

listener() {
  local port="$1"
  ss -H -ltn "sport = :${port}" 2>/dev/null | grep -q .
}

udp_listener() {
  local port="$1"
  ss -H -lun "sport = :${port}" 2>/dev/null | grep -q .
}

check_tcp() {
  local label="$1"
  local port="$2"
  if listener "${port}"; then
    pass "${label}: TCP ${port} is listening"
  else
    fail "${label}: TCP ${port} is not listening"
  fi
}

check_http() {
  local label="$1"
  local url="$2"
  if curl -fsS --max-time 5 "${url}" >/dev/null 2>&1; then
    pass "${label}: ${url} responded"
  else
    fail "${label}: ${url} did not respond"
  fi
}

to_hex_chain_id() {
  printf '0x%x' "$1" 2>/dev/null
}

# Prints the lowercase hex chain ID an RPC URL reports, or nothing.
rpc_chain_id() {
  curl -sS --max-time 8 -H 'Content-Type: application/json' \
    --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' "$1" 2>/dev/null \
    | sed -n 's/.*"result"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    | tr 'A-F' 'a-f'
}

# Visitors only see features listed here; if it fails, every page is hidden.
check_feature_gates() {
  local body
  body="$(curl -sS --max-time 8 "http://127.0.0.1:${API_PORT}/api/feature-gates" 2>/dev/null || true)"
  if printf '%s' "${body}" | grep -q '"enabledFeatureIds"'; then
    pass "Feature list: /api/feature-gates responded"
  else
    fail "Feature list: /api/feature-gates failed (${body:-no response}). Visitors will not see any features. See: pm2 logs gyds-api"
  fi
}

# The explorer shows node status through the API, not by calling the node directly.
check_explorer_node_link() {
  local expected got
  expected="$(to_hex_chain_id "${MAINNET_CHAIN_ID}")"
  got="$(rpc_chain_id "http://127.0.0.1:${API_PORT}/api/rpc?network=mainnet")"
  if [ "${got}" = "${expected}" ]; then
    pass "Explorer node link (mainnet): API reached a node on chain ${MAINNET_CHAIN_ID}"
  elif [ -n "${got}" ]; then
    fail "Explorer node link (mainnet): API reached a node on chain ${got}, expected ${expected} (${MAINNET_CHAIN_ID})"
  else
    fail "Explorer node link (mainnet): API could not reach a mainnet node, so the explorer shows it offline. Check GYDS_MAINNET_RPC_URL in .env and Admin -> Nodes"
  fi
}

# Tables owned by another role (usually postgres) block the API's startup repair.
check_db_ownership() {
  case "${DB_HOST}" in
    localhost|127.0.0.1|::1) ;;
    *) warn "Database is on ${DB_HOST}; table ownership not checked"; return ;;
  esac
  if [ "${EUID}" -ne 0 ] || ! id postgres >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
    warn "Table ownership not checked (run with sudo on the database server)"
    return
  fi
  local wrong
  if ! wrong="$(cd /tmp && runuser -u postgres -- psql -X -Atq -d "${DB_NAME}" -v owner="${DB_USER}" 2>/dev/null <<'SQL'
SELECT COALESCE(string_agg(tablename || ' (' || tableowner || ')', ', '), '')
  FROM pg_tables WHERE schemaname = 'public' AND tableowner <> :'owner';
SQL
)"; then
    warn "Could not read table owners in database ${DB_NAME}"
    return
  fi
  if [ -z "${wrong}" ]; then
    pass "Database tables are owned by ${DB_USER}"
  else
    fail "Tables not owned by ${DB_USER}: ${wrong}. Fix: sudo bash ${SCRIPT_DIR}/scripts/fix-db-ownership.sh && pm2 restart gyds-api"
  fi
}

echo ""
echo "GYDS service and port health check"
echo "Host: $(hostname)"
echo "Configured direct web port: ${WEB_PORT}"
echo ""

if command -v systemctl >/dev/null 2>&1; then
  if [ "${WEB_DEPLOYED}" = true ]; then
    systemctl is-active --quiet nginx 2>/dev/null && pass "Nginx is active" || fail "Nginx is not active"
  else
    warn "Nginx is not expected because no web deployment was detected"
  fi

  if [ "${API_EXPECTED}" = true ]; then
    systemctl is-active --quiet postgresql 2>/dev/null && pass "PostgreSQL is active" || fail "PostgreSQL is not active"
  else
    warn "PostgreSQL is not expected because no API deployment was detected"
  fi
fi

if [ "${API_EXPECTED}" = true ] && command -v pm2 >/dev/null 2>&1 && pm2 describe gyds-api >/dev/null 2>&1; then
  pm2 describe gyds-api 2>/dev/null | grep -q "online" && pass "PM2 gyds-api is online" || fail "PM2 gyds-api is not online"
elif [ "${API_EXPECTED}" = true ] && listener "${API_PORT}"; then
  pass "API: TCP ${API_PORT} is listening"
elif [ "${API_EXPECTED}" = true ]; then
  fail "API: no PM2 gyds-api process or TCP ${API_PORT} listener detected"
else
  warn "API is not configured on this server"
fi

if [ "${API_EXPECTED}" = true ]; then
  check_tcp "PostgreSQL" "${DB_PORT}"
  check_http "API health" "http://127.0.0.1:${API_PORT}/api/health"
  check_db_ownership
  check_feature_gates
  check_explorer_node_link
fi

if [ -f "${SCRIPT_DIR}/feature-gate-service/server.js" ]; then
  check_tcp "Feature-gate service" "${FEATURE_GATE_PORT}"
else
  warn "Feature-gate service is not configured on this server"
fi

if [ -f "${NODE_ENV}" ] || systemctl is-enabled --quiet gyds-node 2>/dev/null; then
  systemctl is-active --quiet gyds-node 2>/dev/null && pass "gyds-node is active" || fail "gyds-node is not active"
  check_tcp "Node P2P" "${P2P_PORT}"
  if udp_listener "${P2P_PORT}"; then
    pass "Node P2P: UDP ${P2P_PORT} is listening"
  else
    fail "Node P2P: UDP ${P2P_PORT} is not listening"
  fi

  NODE_TYPE=""
  [ -f "${NODE_ENV}" ] && NODE_TYPE="$(env_value "${NODE_ENV}" NODE_TYPE)"
  case "${NODE_TYPE}" in
    main|full|lite|rpc)
      check_tcp "HTTP RPC" "${RPC_PORT}"
      check_tcp "WebSocket RPC" "${WS_PORT}"
      if listener "${RPC_PORT}"; then
        EXPECTED_HEX="$(to_hex_chain_id "${NODE_CHAIN_ID}")"
        NODE_HEX="$(rpc_chain_id "http://127.0.0.1:${RPC_PORT}")"
        if [ -z "${NODE_HEX}" ]; then
          fail "HTTP RPC did not return a valid eth_chainId response"
        elif [ "${NODE_HEX}" = "${EXPECTED_HEX}" ]; then
          pass "HTTP RPC is on chain ${NODE_CHAIN_ID} (${NODE_HEX})"
        else
          fail "HTTP RPC is on chain ${NODE_HEX}, expected ${EXPECTED_HEX} (${NODE_CHAIN_ID}). The explorer will treat this node as offline"
        fi
      fi
      ;;
    validator)
      info "Validator RPC is intentionally restricted to localhost"
      ;;
    *)
      warn "Node type is not set in ${NODE_ENV}; checked P2P only"
      ;;
  esac
else
  warn "gyds-node is not configured on this server"
fi

if listener 80; then
  check_http "HTTP website" "http://127.0.0.1/"
elif [ "${WEB_DEPLOYED}" = true ]; then
  fail "TCP 80 is not listening"
else
  warn "TCP 80 is not listening (web deployment may be disabled)"
fi

if [ "${WEB_PORT}" != "80" ]; then
  if listener "${WEB_PORT}"; then
    check_http "Direct web port" "http://127.0.0.1:${WEB_PORT}/"
  elif [ "${WEB_DEPLOYED}" = true ]; then
    fail "TCP ${WEB_PORT} is not listening (check WEB_PORT/Nginx configuration)"
  else
    warn "TCP ${WEB_PORT} is not listening (check WEB_PORT/Nginx configuration)"
  fi
fi

if listener 443; then
  if curl -kfsS --max-time 5 https://127.0.0.1/ >/dev/null 2>&1; then
    pass "HTTPS website: https://127.0.0.1/ responded"
  else
    fail "HTTPS port 443 is listening but HTTPS did not respond"
  fi
else
  warn "TCP 443 is not listening (SSL may not be configured yet)"
fi

if [ "${PGADMIN_EXPECTED}" = true ]; then
  check_tcp "pgAdmin backend" "${PGADMIN_PORT}"
  check_http "pgAdmin proxy" "http://127.0.0.1/pgadmin4/"
else
  warn "pgAdmin is not configured on this server"
fi

echo ""
echo "Configured port map (local listener status):"
printf "  %-8s %-8s %-10s %s\n" "PORT" "PROTOCOL" "STATUS" "SERVICE"
port_status() {
  local port="$1"
  local protocol="$2"
  local service="$3"
  local state="closed"
  if [ "${protocol}" = "udp" ]; then
    udp_listener "${port}" && state="listening"
  else
    listener "${port}" && state="listening"
  fi
  printf "  %-8s %-8s %-10s %s\n" "${port}" "${protocol}" "${state}" "${service}"
}
port_status 22 tcp "SSH (public)"
port_status 80 tcp "Explorer UI, API, and pgAdmin proxy (public)"
[ "${WEB_PORT}" != "80" ] && port_status "${WEB_PORT}" tcp "Explorer UI direct port (public)"
port_status 443 tcp "HTTPS explorer (public when SSL is configured)"
port_status "${API_PORT}" tcp "API (private; proxied through /api/)"
port_status "${FEATURE_GATE_PORT}" tcp "Feature-gate API (private)"
port_status "${DB_PORT}" tcp "PostgreSQL (private)"
port_status "${PGADMIN_PORT}" tcp "pgAdmin backend (private; proxied through /pgadmin4/)"
port_status "${METRICS_PORT}" tcp "Node metrics (private)"
port_status "${P2P_PORT}" tcp "GYDS P2P (public only when a node is installed)"
port_status "${P2P_PORT}" udp "GYDS P2P (public only when a node is installed)"
port_status "${RPC_PORT}" tcp "GYDS HTTP RPC (public only for a public RPC node)"
port_status "${WS_PORT}" tcp "GYDS WebSocket RPC (public only for a public RPC node)"
echo ""

if command -v ufw >/dev/null 2>&1; then
  echo "UFW firewall rules:"
  ufw status 2>/dev/null || warn "Unable to read UFW status"
  echo ""
fi

if [ "${FAILURES}" -gt 0 ]; then
  echo -e "${RED}${FAILURES} health check(s) failed.${NC}"
  echo "For a failed GYDS node, inspect: systemctl status gyds-node --no-pager -l"
  echo "                  and: journalctl -u gyds-node -n 100 --no-pager"
  echo "For a failed API check, inspect: pm2 logs gyds-api --lines 50"
  exit 1
fi

echo -e "${GREEN}All configured services passed their local checks.${NC}"
echo "From another machine, also test the server firewall with:"
echo "  nc -vz YOUR_SERVER_IP 80"
echo "  nc -vz YOUR_SERVER_IP ${WEB_PORT}   # direct web port"
echo "  nc -vz YOUR_SERVER_IP 443          # when SSL is configured"
echo "  nc -vz YOUR_SERVER_IP ${P2P_PORT}  # public nodes only"
echo "  nc -vz YOUR_SERVER_IP ${RPC_PORT}  # public RPC nodes only"
echo "  nc -vz YOUR_SERVER_IP ${WS_PORT}   # public RPC nodes only"
