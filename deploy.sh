#!/bin/bash
# ============================================================
# GYDS Explorer — Ubuntu 22.04 Full Deployment Script
# ============================================================
# Deploys the GYDS Explorer with:
#   - Blockchain node setup (optional, via node-setup.sh)
#   - PostgreSQL database
#   - Express API server (PM2 managed)
#   - Nginx reverse proxy + static frontend
#   - Optional pgAdmin web interface (Apache on port 8008)
#   - Supabase is not installed or configured by this script
#   - Optional SSL via Certbot
#
# Usage:
#   chmod +x deploy.sh
#   sudo ./deploy.sh [domain.com]
#   sudo ./deploy.sh --node-only --node-type=boost
#   sudo ./deploy.sh --web-port=8080 [domain.com]
#   sudo ./deploy.sh --no-web [domain.com]
#   sudo ./deploy.sh --with-pgadmin [domain.com]
#
# Prerequisites: Ubuntu 22.04 with root/sudo access
# ============================================================

set -eE

on_unexpected_error() {
  local status=$?
  local line="${BASH_LINENO[0]:-unknown}"
  printf '[✗ ERROR] Deployment stopped at deploy.sh line %s (exit %s). No credentials or command arguments were printed.\n' \
    "${line}" "${status}" >&2
  exit "${status}"
}
trap on_unexpected_error ERR

# ---------- Configuration ----------
APP_NAME="gyds-explorer"
APP_DIR="/var/www/${APP_NAME}"
API_DIR="${APP_DIR}/api"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_URL="https://github.com/hc172808/gyds-explorer.git"
REPO_BRANCH="${REPO_BRANCH:-main}"
DOMAIN=""
NODE_VERSION="22"
MIN_NODE_VERSION="22.18.0"
NPM_REGISTRY="https://registry.npmjs.org/"
DEPLOY_WEB=true
INSTALL_PGADMIN=false
NODE_ONLY=false
NODE_TYPE_OVERRIDE="${NODE_TYPE:-}"

# Database defaults (will be written to .env)
DB_NAME="gyds_explorer"
DB_USER="gyds_admin"
DB_PORT="5432"
API_PORT="3001"
WEB_PORT="${WEB_PORT:-8080}"

# ---------- Colors & logging (defined BEFORE argument parsing so err() exists) ----------
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${GREEN}[✓ STEP]${NC} $1"; }
warn() { echo -e "${YELLOW}[⚠ WARN]${NC} $1"; }
err()  { echo -e "${RED}[✗ ERROR]${NC} $1"; exit 1; }
info() { echo -e "${CYAN}[ℹ INFO]${NC} $1"; }

RESET_EXISTING=false
HAD_NODE_STATE=false
DATABASE_RESET_DONE=false

for ARG in "$@"; do
  case "$ARG" in
    --node-only|--node)
      NODE_ONLY=true
      ;;
    --rpc-node)
      NODE_ONLY=true
      NODE_TYPE_OVERRIDE="rpc"
      ;;
    --boost-node)
      NODE_ONLY=true
      NODE_TYPE_OVERRIDE="boost"
      ;;
    --no-web|--api-only)
      DEPLOY_WEB=false
      ;;
    --with-web)
      DEPLOY_WEB=true
      ;;
    --with-pgadmin)
      INSTALL_PGADMIN=true
      ;;
    --web-port=*)
      WEB_PORT="${ARG#*=}"
      ;;
    --validator)
      NODE_ONLY=true
      NODE_TYPE_OVERRIDE="validator"
      ;;
    --node-type=*)
      NODE_TYPE_OVERRIDE="${ARG#*=}"
      ;;
    --help|-h)
      echo "Usage: sudo ./deploy.sh [domain.com] [--web-port=8080] [--node-only] [--node-type=main|full|lite|rpc|boost|validator] [--validator] [--no-web] [--with-pgadmin]"
      echo "       On an existing deployment, the script asks before deleting database/node state."
      echo "       pgAdmin is not installed unless --with-pgadmin is supplied. Supabase is never installed."
      exit 0
      ;;
    --*)
      err "Unknown option: ${ARG}. Use --help for usage."
      ;;
    *)
      if [ -z "$DOMAIN" ]; then
        DOMAIN="$ARG"
      else
        err "Only one domain may be supplied: ${DOMAIN}"
      fi
      ;;
  esac
done

if [ "$INSTALL_PGADMIN" = true ] && [ "$DEPLOY_WEB" = false ]; then
  warn "--with-pgadmin requires the web interface; skipping pgAdmin because --no-web was supplied."
  INSTALL_PGADMIN=false
fi


version_at_least() {
  local current="$1"
  local minimum="$2"
  local current_major current_minor current_patch
  local minimum_major minimum_minor minimum_patch
  IFS=. read -r current_major current_minor current_patch <<< "${current%%-*}"
  IFS=. read -r minimum_major minimum_minor minimum_patch <<< "${minimum%%-*}"
  current_minor="${current_minor:-0}"
  current_patch="${current_patch:-0}"
  minimum_minor="${minimum_minor:-0}"
  minimum_patch="${minimum_patch:-0}"
  if [ "${current_major:-0}" -ne "${minimum_major:-0}" ]; then
    [ "${current_major:-0}" -gt "${minimum_major:-0}" ]
  elif [ "${current_minor:-0}" -ne "${minimum_minor:-0}" ]; then
    [ "${current_minor:-0}" -gt "${minimum_minor:-0}" ]
  else
    [ "${current_patch:-0}" -ge "${minimum_patch:-0}" ]
  fi
}

check_node_version() {
  command -v node >/dev/null 2>&1 || err "Node.js ${MIN_NODE_VERSION} or newer is required."
  local current_node
  current_node="$(node -v | sed 's/^v//')"
  version_at_least "${current_node}" "${MIN_NODE_VERSION}" || \
    err "Node.js ${MIN_NODE_VERSION} or newer is required; found v${current_node}."
  command -v npm >/dev/null 2>&1 || err "npm is required."
}

check_port_number() {
  local name="$1"
  local value="$2"
  [[ "$value" =~ ^[0-9]+$ ]] || err "${name} must be a numeric TCP port; found '${value}'."
  [ "$value" -ge 1 ] && [ "$value" -le 65535 ] || err "${name} must be between 1 and 65535; found '${value}'."
}

# ---------- Pre-flight ----------
if [ "$EUID" -ne 0 ]; then
  err "Please run as root: sudo ./deploy.sh"
fi

check_port_number "WEB_PORT" "${WEB_PORT}"
[ "${WEB_PORT}" != "${API_PORT}" ] || err "WEB_PORT ${WEB_PORT} conflicts with API_PORT ${API_PORT}."
# This script creates an HTTP listener. HTTPS on 443 is configured by Certbot
# when a domain is supplied; accepting --web-port=443 would serve plaintext
# HTTP on the HTTPS port and make browsers report a connection/TLS failure.
[ "${WEB_PORT}" != "443" ] || err "WEB_PORT 443 is reserved for HTTPS. Use the default port 80 or --web-port=8080."
for reserved_port in 22 3002 "${DB_PORT}" 6060 8008 8545 8546 30303; do
  [ "${WEB_PORT}" != "${reserved_port}" ] || \
    err "WEB_PORT ${WEB_PORT} is reserved for another service. Choose a different port, such as 8080."
done

if [ "${NODE_ONLY}" != true ]; then
  if [ -z "${ADMIN_WALLET:-}" ]; then
    read -r -p "Founder admin wallet address (public 0x... address): " ADMIN_WALLET || \
      err "ADMIN_WALLET is required for an explorer deployment."
  fi
  [[ "${ADMIN_WALLET}" =~ ^0[xX][0-9a-fA-F]{40}$ ]] || \
    err "ADMIN_WALLET must be a valid 20-byte EVM address."
  ADMIN_WALLET="${ADMIN_WALLET,,}"
  [ "${ADMIN_WALLET}" != "0x6422d12bfaddee5142bfad21b3006a74d09017b1" ] || \
    err "The built-in test founder wallet cannot be used for production."
  export ADMIN_WALLET
fi

# ---------- Existing deployment reset prompt ----------
# The source directory alone is not treated as a deployed-state marker:
# deploy.sh may be run from a freshly cloned checkout before first install.
if [ -f "${APP_DIR}/.env" ] ||
   [ -d "/var/lib/gyds" ] ||
   [ -f "/etc/gyds/node.env" ] ||
   [ -f "/etc/systemd/system/gyds-node.service" ] ||
   [ -f "/etc/nginx/sites-available/${APP_NAME}" ]; then
  if [ -d "/var/lib/gyds" ] || [ -f "/etc/gyds/node.env" ] || [ -f "/etc/systemd/system/gyds-node.service" ]; then
    HAD_NODE_STATE=true
  fi

  echo ""
  echo -e "${RED}WARNING: An existing GYDS deployment was detected.${NC}"
  echo "A reset permanently deletes:"
  echo "  - the ${DB_NAME} database and all indexed/authentication data"
  echo "  - GYDS node chain data, genesis, keystores, configuration, logs, and backups"
  echo "  - the gyds-node systemd unit and PM2-managed API/indexer processes"
  echo "The application source directory is kept and recreated from the repository."
  echo ""
  read -r -p "Reset all generated deployment data and recreate it? Type YES to continue: " RESET_CONFIRM || \
    err "Could not read the reset confirmation. Existing data was not changed."
  if [ "${RESET_CONFIRM}" = "YES" ]; then
    RESET_EXISTING=true
    warn "Confirmed: this deployment will be reset before setup continues."
  else
    info "Reset declined. Existing database and node data will be preserved."
  fi
  echo ""
fi

echo ""
echo "╔════════════════════════════════════════════╗"
echo "║   GYDS Explorer Deployment Script          ║"
echo "║   Ubuntu 22.04                             ║"
echo "╠════════════════════════════════════════════╣"
echo "║   Steps:                                   ║"
echo "║   1.  System packages                      ║"
echo "║   2.  Node.js                              ║"
echo "║   3.  PostgreSQL database                  ║"
echo "║   4.  Clone repository                     ║"
echo "║   5.  Generate .env configuration          ║"
echo "║   6.  Create API server                    ║"
echo "║   7.  Install dependencies & build         ║"
echo "║   8.  Setup PM2 process manager            ║"
echo "║   9.  Configure Nginx                      ║"
echo "║  10.  pgAdmin web interface (optional)     ║"
echo "║  11.  SSL certificate (optional)           ║"
echo "╚════════════════════════════════════════════╝"
echo ""

# Generate secure random strings
generate_password() {
  openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 24
}

generate_secret() {
  openssl rand -hex 32
}

DB_PASSWORD=$(generate_password)
API_SECRET="${JWT_SECRET_KEY:-${API_SECRET_KEY:-${JWT_SECRET:-$(generate_secret)}}}"
[ "${#DB_PASSWORD}" -eq 24 ] || err "OpenSSL did not generate the database password; confirm openssl is installed and rerun."
[ "${#API_SECRET}" -ge 32 ] || err "A valid API signing secret could not be generated; confirm openssl is installed or set JWT_SECRET_KEY, API_SECRET_KEY, or JWT_SECRET in the environment."

drop_existing_database() {
  [ "${RESET_EXISTING}" = true ] || return 0
  [ "${DATABASE_RESET_DONE}" = true ] && return 0
  if ! command -v psql >/dev/null 2>&1 || ! id postgres >/dev/null 2>&1; then
    info "PostgreSQL is not installed yet; database reset will be retried after installation."
    return 0
  fi

  systemctl start postgresql 2>/dev/null || true
  if ! sudo -u postgres psql -d postgres -c "SELECT 1;" >/dev/null 2>&1; then
    info "PostgreSQL is not ready yet; database reset will be retried after installation."
    return 0
  fi

  info "Dropping existing database '${DB_NAME}'..."
  sudo -u postgres psql -v ON_ERROR_STOP=1 -d postgres \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null
  sudo -u postgres psql -v ON_ERROR_STOP=1 -d postgres \
    -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";"
  DATABASE_RESET_DONE=true
  log "Database '${DB_NAME}' removed. It will be recreated now."
}

reset_managed_state() {
  log "Resetting existing managed services and GYDS node state..."

  if command -v pm2 >/dev/null 2>&1; then
    pm2 delete gyds-api 2>/dev/null || true
    pm2 delete gyds-indexer 2>/dev/null || true
    pm2 delete gyds-feature-gates 2>/dev/null || true
    pm2 save --force >/dev/null 2>&1 || true
  fi

  if command -v systemctl >/dev/null 2>&1; then
    systemctl stop gyds-node 2>/dev/null || true
    systemctl disable gyds-node 2>/dev/null || true
  fi

  rm -rf \
    /var/lib/gyds \
    /etc/gyds \
    /var/log/gyds \
    /var/backups/gyds \
    "${APP_DIR}/.env"
  rm -f /etc/systemd/system/gyds-node.service /etc/logrotate.d/gyds-node

  if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload || true
    systemctl reset-failed gyds-node 2>/dev/null || true
  fi
  info "Node data, node configuration, generated secrets, and managed processes removed."
}

if [ "${RESET_EXISTING}" = true ]; then
  reset_managed_state
  drop_existing_database
fi

# ============================================================
# OPTIONAL: Run node-setup.sh first
# ============================================================
echo ""
echo "┌─────────────────────────────────────────────────────┐"
echo "│   GYDS Blockchain Node Setup (Optional)             │"
echo "│                                                     │"
echo "│   Do you want to set up a GYDS blockchain node      │"
echo "│   on this server? (main / full / lite / rpc / boost / validator) │"
echo "└─────────────────────────────────────────────────────┘"
echo ""
if [ "$NODE_ONLY" = true ] || { [ "${RESET_EXISTING}" = true ] && [ "${HAD_NODE_STATE}" = true ]; }; then
  SETUP_NODE_CHOICE="y"
  if [ "${RESET_EXISTING}" = true ] && [ "${HAD_NODE_STATE}" = true ] && [ "$NODE_ONLY" != true ]; then
    info "An existing node was reset; node setup is required to recreate it."
  fi
else
  read -p "Set up a blockchain node now? [y/N]: " SETUP_NODE_CHOICE
fi
if [[ "$SETUP_NODE_CHOICE" =~ ^[Yy]$ ]]; then
  NODE_SETUP_SCRIPT="${SCRIPT_DIR}/node-setup.sh"

  if [ ! -f "${NODE_SETUP_SCRIPT}" ]; then
    # Also check the APP_DIR in case the repo was already cloned
    NODE_SETUP_SCRIPT="${APP_DIR}/node-setup.sh"
  fi

  if [ -f "${NODE_SETUP_SCRIPT}" ]; then
    NODE_SETUP_DIR="$(cd "$(dirname "${NODE_SETUP_SCRIPT}")" && pwd)"
    [ -r "${NODE_SETUP_DIR}/scripts/node-setup-helpers.sh" ] ||
      err "Node setup helper scripts are missing from ${NODE_SETUP_DIR}/scripts; use a complete repository checkout."
    chmod +x "${NODE_SETUP_SCRIPT}"
    if [ -n "$NODE_TYPE_OVERRIDE" ]; then
      NODE_TYPE="$NODE_TYPE_OVERRIDE" bash "${NODE_SETUP_SCRIPT}"
    else
      bash "${NODE_SETUP_SCRIPT}"
    fi
    echo ""
    log "Blockchain node setup complete."
    echo ""
    if [ "$NODE_ONLY" = true ]; then
      log "Node-only mode selected. Web interface, API, database, and Nginx were skipped."
      exit 0
    fi
  else
    err "Node setup was requested, but node-setup.sh is missing. Use a complete repository checkout and rerun deploy.sh."
  fi
else
  info "Skipping blockchain node setup."
  echo ""
fi

# ============================================================
# STEP 1: System Update & Dependencies
# ============================================================
log "Step 1/11 — Updating system packages..."
apt-get update -y && apt-get upgrade -y
apt-get install -y curl git build-essential software-properties-common \
  apt-transport-https ca-certificates gnupg lsb-release openssl
info "System packages installed."

# ============================================================
# STEP 2: Install Node.js
# ============================================================
log "Step 2/11 — Installing Node.js ${NODE_VERSION}..."
if ! command -v node &> /dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
  apt-get install -y nodejs
else
  CURRENT_NODE=$(node -v | sed 's/^v//')
  if ! version_at_least "$CURRENT_NODE" "$MIN_NODE_VERSION"; then
    curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
    apt-get install -y nodejs
  else
    warn "Node.js $(node -v) already installed, skipping."
  fi
fi

# Install npm if missing (bundled with nodejs from nodesource, but just in case)
if ! command -v npm &> /dev/null; then
  apt-get install -y npm
fi

check_node_version
export npm_config_registry="${NPM_REGISTRY}"
if [ "$(npm config get registry)" != "${NPM_REGISTRY}" ]; then
  err "npm registry must be ${NPM_REGISTRY}; found $(npm config get registry)."
fi
info "Node: $(node -v) | npm: $(npm -v) | registry: $(npm config get registry)"

# ============================================================
# STEP 3: Install & Configure PostgreSQL
# ============================================================
log "Step 3/11 — Installing and configuring PostgreSQL..."

if ! command -v psql &> /dev/null; then
  apt-get install -y postgresql postgresql-contrib
  systemctl enable postgresql
  systemctl start postgresql
  info "PostgreSQL installed and started."
else
  warn "PostgreSQL already installed."
  systemctl start postgresql 2>/dev/null || true
fi

# Wait for PostgreSQL to be ready
sleep 2

# Retry the reset here when PostgreSQL was not installed or ready before the
# optional node setup ran. This also covers --node-only reruns cleanly.
drop_existing_database

# Create database user and database
info "Creating database user '${DB_USER}' and database '${DB_NAME}'..."
if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
  # A rerun generates a fresh .env password. Keep the existing role usable
  # when the database was preserved, and after a reset as well.
  sudo -u postgres psql -v ON_ERROR_STOP=1 \
    -c "ALTER ROLE \"${DB_USER}\" WITH LOGIN PASSWORD '${DB_PASSWORD}';"
else
  sudo -u postgres psql -v ON_ERROR_STOP=1 \
    -c "CREATE USER \"${DB_USER}\" WITH LOGIN PASSWORD '${DB_PASSWORD}';"
fi

sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1 || \
  sudo -u postgres psql -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"${DB_NAME}\" OWNER \"${DB_USER}\";"

sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER};"

# Create application tables
info "Creating database tables..."
sudo -u postgres psql -d "${DB_NAME}" <<'EOSQL'
-- Blocks cache table
CREATE TABLE IF NOT EXISTS blocks (
    number BIGINT PRIMARY KEY,
    hash VARCHAR(66) UNIQUE NOT NULL,
    parent_hash VARCHAR(66),
    timestamp BIGINT,
    miner VARCHAR(42),
    gas_used BIGINT,
    gas_limit BIGINT,
    transaction_count INT DEFAULT 0,
    size BIGINT,
    extra_data TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Transactions cache table
CREATE TABLE IF NOT EXISTS transactions (
    hash VARCHAR(66) PRIMARY KEY,
    block_number BIGINT REFERENCES blocks(number) ON DELETE CASCADE,
    from_address VARCHAR(42) NOT NULL,
    to_address VARCHAR(42),
    value TEXT,
    gas BIGINT,
    gas_price TEXT,
    input TEXT,
    nonce BIGINT,
    transaction_index INT,
    status SMALLINT,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Addresses stats table
CREATE TABLE IF NOT EXISTS addresses (
    address VARCHAR(42) PRIMARY KEY,
    balance TEXT DEFAULT '0',
    transaction_count BIGINT DEFAULT 0,
    is_contract BOOLEAN DEFAULT FALSE,
    first_seen TIMESTAMP DEFAULT NOW(),
    last_seen TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Network stats history
CREATE TABLE IF NOT EXISTS network_stats (
    id SERIAL PRIMARY KEY,
    block_height BIGINT,
    gas_price TEXT,
    peer_count INT,
    chain_id INT,
    recorded_at TIMESTAMP DEFAULT NOW()
);

-- Admin wallets (wallet-signature login)
CREATE TABLE IF NOT EXISTS admin_wallets (
    id SERIAL PRIMARY KEY,
    wallet_address VARCHAR(42) UNIQUE NOT NULL,
    label TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT NOW()
);

-- One-time nonces for wallet signature auth
CREATE TABLE IF NOT EXISTS auth_nonces (
    wallet_address VARCHAR(42) PRIMARY KEY,
    nonce TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Feature gates
CREATE TABLE IF NOT EXISTS feature_gates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    status BOOLEAN DEFAULT TRUE,
    updated_at TIMESTAMP DEFAULT NOW(),
    updated_by VARCHAR(42)
);
ALTER TABLE feature_gates ADD COLUMN IF NOT EXISTS updated_by VARCHAR(42);

-- Server-side settings used by the monthly update timer
CREATE TABLE IF NOT EXISTS system_settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by VARCHAR(42)
);

-- Mainnet GYD/GYDS DEX quote snapshots collected once per minute
CREATE TABLE IF NOT EXISTS market_price_snapshots (
    token_address VARCHAR(42) NOT NULL,
    sampled_at TIMESTAMPTZ NOT NULL,
    price NUMERIC(78, 36) NOT NULL CHECK (price > 0),
    PRIMARY KEY (token_address, sampled_at)
);
CREATE INDEX IF NOT EXISTS idx_market_price_snapshots_sampled_at
    ON market_price_snapshots (sampled_at);

-- Indexes for performance

CREATE INDEX IF NOT EXISTS idx_transactions_block ON transactions(block_number);
CREATE INDEX IF NOT EXISTS idx_transactions_from ON transactions(from_address);
CREATE INDEX IF NOT EXISTS idx_transactions_to ON transactions(to_address);
CREATE INDEX IF NOT EXISTS idx_blocks_timestamp ON blocks(timestamp);
CREATE INDEX IF NOT EXISTS idx_network_stats_time ON network_stats(recorded_at);

-- Grant permissions
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO gyds_admin;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO gyds_admin;
EOSQL

info "Database tables created successfully."

# ============================================================
# STEP 4: Clone / Pull Repository
# ============================================================
log "Step 4/11 — Setting up application code..."
if [ -d "${APP_DIR}/.git" ]; then
  warn "Directory ${APP_DIR} exists. Updating from Git..."
  cd "${APP_DIR}"
  if ! git remote get-url origin >/dev/null 2>&1; then
    git remote add origin "${REPO_URL}"
  fi
  git fetch --prune origin
  CURRENT_BRANCH="$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  if [ -z "${CURRENT_BRANCH}" ]; then
    CURRENT_BRANCH="${REPO_BRANCH}"
  fi
  if git show-ref --verify --quiet "refs/remotes/origin/${CURRENT_BRANCH}"; then
    REPO_BRANCH="${CURRENT_BRANCH}"
  elif git show-ref --verify --quiet "refs/remotes/origin/${REPO_BRANCH}"; then
    git checkout -B "${REPO_BRANCH}" "origin/${REPO_BRANCH}"
  else
    warn "No matching remote branch found; using the existing checkout."
  fi
  if git show-ref --verify --quiet "refs/remotes/origin/${REPO_BRANCH}"; then
    git pull --ff-only origin "${REPO_BRANCH}" \
      || warn "Fast-forward pull failed; local changes were preserved."
  fi
elif [ -d "${APP_DIR}" ] && [ -f "${APP_DIR}/package.json" ]; then
  warn "Directory ${APP_DIR} exists with code but no git repo. Using existing files."
  cd "${APP_DIR}"
else
  git clone "${REPO_URL}" "${APP_DIR}"
  cd "${APP_DIR}"
fi

# ============================================================
# STEP 5: Generate .env Configuration
# ============================================================
log "Step 5/11 — Generating .env configuration..."
info "Using the supplied domain if present; otherwise resolving this server's IP address."

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
BASE_URL="http://localhost:${WEB_PORT}"
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
  BASE_URL="https://${DOMAIN}"
elif [ -n "${SERVER_IP}" ]; then
  BASE_URL="http://${SERVER_IP}"
fi
# Frontend must use RELATIVE paths so the app works over the bare IP, over the
# domain, and over both http and https. Absolute localhost URLs break the browser.
API_URL="/api"
PUBLIC_WALLET_RPC_URL="${PUBLIC_WALLET_RPC_URL:-${BASE_URL}/api/rpc}"
CORS_ORIGINS="http://localhost:${WEB_PORT},http://localhost"
if [ -n "${SERVER_IP}" ]; then
  CORS_ORIGINS+=",http://${SERVER_IP}"
  if [ "${WEB_PORT}" != "80" ]; then
    CORS_ORIGINS+=",http://${SERVER_IP}:${WEB_PORT}"
  fi
fi
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
  CORS_ORIGINS+=",http://${DOMAIN},https://${DOMAIN},http://www.${DOMAIN},https://www.${DOMAIN}"
  if [ "${WEB_PORT}" != "80" ]; then
    CORS_ORIGINS+=",http://${DOMAIN}:${WEB_PORT},http://www.${DOMAIN}:${WEB_PORT}"
  fi
fi
GYDS_REMOTE_RPC_URL="${GYDS_REMOTE_RPC_URL:-}"
GYDS_REMOTE_RPC_URL_2="${GYDS_REMOTE_RPC_URL_2:-}"

# Create Supabase-compatible anon/service-role JWTs signed with the same secret
# used by the explorer API. These are for compatible services; this app itself
# uses API_SECRET_KEY/JWT_SECRET and PostgreSQL, not Supabase.
generate_supabase_jwt() {
  local role="$1"
  JWT_SIGNING_SECRET="${API_SECRET}" JWT_ROLE="${role}" node <<'NODE'
const { createHmac } = require("node:crypto");
const secret = process.env.JWT_SIGNING_SECRET;
const role = process.env.JWT_ROLE;
if (!secret || !["anon", "service_role"].includes(role)) process.exit(1);
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const header = encode({ alg: "HS256", typ: "JWT" });
const now = Math.floor(Date.now() / 1000);
const payload = encode({
  iss: "supabase",
  role,
  iat: now,
  exp: now + 10 * 365 * 24 * 60 * 60,
});
const unsigned = `${header}.${payload}`;
const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
process.stdout.write(`${unsigned}.${signature}`);
NODE
}

info "Generating application compatibility tokens."
ANON_KEY="$(generate_supabase_jwt anon)" || err "Could not generate the public compatibility token. Verify the API signing secret and Node.js installation."
SERVICE_ROLE_KEY="$(generate_supabase_jwt service_role)" || err "Could not generate the service compatibility token. Verify the API signing secret and Node.js installation."
[ -n "${ANON_KEY}" ] || err "The public compatibility token is empty; stopping before writing .env."
[ -n "${SERVICE_ROLE_KEY}" ] || err "The service compatibility token is empty; stopping before writing .env."

# Restrict access from the first byte written; chmod below keeps this invariant
# if the file already existed with broader permissions.
info "Writing the protected environment file."
umask 077
cat > "${APP_DIR}/.env" <<EOF
# ============================================================
# GYDS Explorer Environment Configuration
# Auto-generated by deploy.sh on $(date)
# ============================================================

# ---------- RPC Configuration ----------
GYDS_RPC_MODE=auto
GYDS_LOCAL_RPC_URL=http://127.0.0.1:${RPC_PORT}
# Set these to real, reachable chain-198282 RPC URLs, or configure them later
# in the authenticated admin dashboard. Leave blank rather than using a dead default.
GYDS_REMOTE_RPC_URL=${GYDS_REMOTE_RPC_URL}
GYDS_REMOTE_RPC_URL_2=${GYDS_REMOTE_RPC_URL_2}
# Browser calls use the same-origin API proxy. The indexer uses absolute server-side RPC URLs.
VITE_RPC_URL=/api/rpc
VITE_RPC_URL_2=/api/rpc
VITE_BOOSTNODE_RPC_URL=/api/rpc
VITE_PUBLIC_WALLET_RPC_URL=${PUBLIC_WALLET_RPC_URL}
PUBLIC_WALLET_RPC_URL=${PUBLIC_WALLET_RPC_URL}
RPC_URL=${GYDS_REMOTE_RPC_URL}
RPC_URL_2=${GYDS_REMOTE_RPC_URL_2}
BOOSTNODE_RPC_URL=${GYDS_REMOTE_RPC_URL_2}

# ---------- Application Settings ----------
VITE_PORT=${WEB_PORT}
WEB_PORT=${WEB_PORT}
VITE_APP_TITLE=GYDS Explorer
VITE_CHAIN_ID=198282
VITE_BASE_URL=${BASE_URL}

# ---------- PostgreSQL Database ----------
DB_HOST=localhost
DB_PORT=${DB_PORT}
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
DATABASE_URL=postgresql://${DB_USER}:${DB_PASSWORD}@localhost:${DB_PORT}/${DB_NAME}

# ---------- API Server ----------
API_PORT=${API_PORT}
API_HOST=127.0.0.1
TRUST_PROXY_HOPS=1
NODE_ENV=production
VITE_API_BASE_URL=${API_URL}
VITE_API_URL=${API_URL}
API_SECRET_KEY=${API_SECRET}
JWT_SECRET=${API_SECRET}
ANON_KEY=${ANON_KEY}
# Privileged Supabase-compatible token; keep private.
SERVICE_ROLE_KEY=${SERVICE_ROLE_KEY}

# ---------- Admin / Feature Gate API ----------
# Same-origin relative path — works on an IP, a domain, HTTP or HTTPS.
FEATURE_GATE_PORT=3002
VITE_FEATURE_GATE_URL=/api

# ---------- Wallet (Add network / Add token) ----------
VITE_NATIVE_COIN_NAME=GYDSChain
VITE_NATIVE_COIN_SYMBOL=GYDS
VITE_NATIVE_COIN_DECIMALS=18
# Display-only launch reference; not a live market price or protocol oracle input.
VITE_GYDS_INITIAL_PRICE_USD=0.0001
VITE_NATIVE_COIN_LOGO_URL=/assets/gyds-logo.png
VITE_EXPLORER_URL=${BASE_URL}
# Set this to the deployed GYD token contract before "Add GYD to wallet" can work.
VITE_GYD_TOKEN_ADDRESS=${GYD_TOKEN_ADDRESS:-}
VITE_GYD_SYMBOL=GYD
VITE_GYD_DECIMALS=6
VITE_GYD_LOGO_URL=/assets/gyd-logo.png
# Optional Testnet token metadata; do not set before verifying the Testnet deployment.
VITE_TGYD_TOKEN_ADDRESS=${TGYD_TOKEN_ADDRESS:-}
VITE_TGYD_LOGO_URL=/assets/gyd-logo.png

# ---------- Optional ----------
API_RATE_LIMIT=100
CORS_ALLOWED_ORIGINS=${CORS_ORIGINS}
API_CORS_ORIGINS=${CORS_ORIGINS}
API_RPC_RATE_LIMIT=300
API_AUTH_RATE_LIMIT=20
EOF

chmod 600 "${APP_DIR}/.env"
[ -s "${APP_DIR}/.env" ] || err "Environment file was not created at ${APP_DIR}/.env."
info "Checking the generated environment file without displaying its contents."

# Drizzle reads DATABASE_URL from the process environment; unlike the API's
# Node --env-file startup, `npm run push` does not automatically load .env.
# Load only this required value so shell parsing cannot break on spaces or
# other valid dotenv values. Ignore any inherited DATABASE_URL so this install
# uses the database credentials it just provisioned, and never print the value.
if ! DATABASE_URL="$(env -u DATABASE_URL node --env-file="${APP_DIR}/.env" -e 'process.stdout.write(process.env.DATABASE_URL || "")')"; then
  err "Could not read DATABASE_URL from the generated environment file."
fi
[ -n "${DATABASE_URL}" ] || err "Generated environment file is missing DATABASE_URL."
export DATABASE_URL

info ".env file generated with secure credentials."
info "Database connection configured for the schema setup."
info "Database password saved in ${APP_DIR}/.env"

# ============================================================
# STEP 6: Create API Server
# ============================================================
log "Step 6/11 — Creating Express API server..."

mkdir -p "${API_DIR}"

cat > "${API_DIR}/package.json" <<'EOF'
{
  "name": "gyds-explorer-api",
  "version": "1.0.0",
  "description": "GYDS Explorer API Server",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "dev": "node --watch server.js"
  },
  "dependencies": {
    "express": "^4.18.2",
    "pg": "^8.12.0",
    "cors": "^2.8.5",
    "dotenv": "^16.3.1",
    "express-rate-limit": "^7.1.4",
    "ethers": "^6.13.4",
    "jsonwebtoken": "^9.0.2"
  }
}
EOF

cat > "${API_DIR}/server.js" <<'SERVERJS'
const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const path = require("path");

// Load .env from parent directory
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const app = express();
const PORT = process.env.API_PORT || 3001;

// ---------- Database Connection ----------
const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432"),
  database: process.env.DB_NAME || "gyds_explorer",
  user: process.env.DB_USER || "gyds_admin",
  password: process.env.DB_PASSWORD,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Test database connection
pool.query("SELECT NOW()")
  .then(() => console.log("[DB] PostgreSQL connected successfully"))
  .catch((err) => console.error("[DB] PostgreSQL connection failed:", err.message));

// ---------- Middleware ----------
const allowedOrigins = (process.env.API_CORS_ORIGINS || "http://localhost:8080")
  .split(",")
  .map((s) => s.trim());

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json());

// Rate limiting
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.API_RATE_LIMIT || "100"),
  message: { error: "Too many requests, please try again later." },
});
app.use("/api/", limiter);

// ---------- JSON-RPC Proxy ----------
const rpcEndpoints = [
  process.env.GYDS_REMOTE_RPC_URL || process.env.RPC_URL,
  process.env.GYDS_REMOTE_RPC_URL_2 || process.env.RPC_URL_2,
];

app.post("/api/rpc", async (req, res) => {
  const { method, params = [], id = Date.now() } = req.body || {};
  if (typeof method !== "string" || !Array.isArray(params)) {
    return res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid JSON-RPC request" },
      id,
    });
  }

  for (const endpoint of rpcEndpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
      });
      const payload = await response.json();
      if (response.ok) return res.status(200).json(payload);
    } catch (error) {
      console.warn(`[RPC] ${endpoint} unavailable: ${error.message}`);
    }
  }

  res.status(502).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Configured RPC endpoints are unavailable" },
    id,
  });
});

// ---------- Health Check ----------
app.get("/api/health", async (req, res) => {
  try {
    const dbResult = await pool.query("SELECT NOW() as time");
    res.json({
      status: "healthy",
      database: "connected",
      timestamp: dbResult.rows[0].time,
      uptime: process.uptime(),
    });
  } catch (err) {
    res.status(500).json({ status: "unhealthy", database: "disconnected", error: err.message });
  }
});

// ---------- Blocks API ----------
app.get("/api/blocks", async (req, res) => {
  try {
    const page = parseInt(req.query.page || "1");
    const limit = Math.min(parseInt(req.query.limit || "20"), 100);
    const offset = (page - 1) * limit;
    const [blocks, countResult] = await Promise.all([
      pool.query("SELECT * FROM blocks ORDER BY number DESC LIMIT $1 OFFSET $2", [limit, offset]),
      pool.query("SELECT COUNT(*) FROM blocks"),
    ]);
    res.json({
      blocks: blocks.rows,
      total: parseInt(countResult.rows[0].count),
      page,
      limit,
      totalPages: Math.ceil(parseInt(countResult.rows[0].count) / limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/blocks/:number", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM blocks WHERE number = $1", [req.params.number]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Block not found" });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/blocks", requireAdmin, async (req, res) => {
  try {
    const { number, hash, parent_hash, timestamp, miner, gas_used, gas_limit, transaction_count, size, extra_data } = req.body;
    const result = await pool.query(
      `INSERT INTO blocks (number, hash, parent_hash, timestamp, miner, gas_used, gas_limit, transaction_count, size, extra_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (number) DO UPDATE SET
         hash=EXCLUDED.hash, timestamp=EXCLUDED.timestamp, gas_used=EXCLUDED.gas_used,
         transaction_count=EXCLUDED.transaction_count
       RETURNING *`,
      [number, hash, parent_hash, timestamp, miner, gas_used, gas_limit, transaction_count, size, extra_data]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Transactions API ----------
app.get("/api/transactions", async (req, res) => {
  try {
    const page = parseInt(req.query.page || "1");
    const limit = Math.min(parseInt(req.query.limit || "20"), 100);
    const offset = (page - 1) * limit;
    const address = req.query.address;
    let query = "SELECT * FROM transactions";
    let countQuery = "SELECT COUNT(*) FROM transactions";
    const params = [];
    const countParams = [];
    if (address) {
      query += " WHERE from_address = $1 OR to_address = $1";
      countQuery += " WHERE from_address = $1 OR to_address = $1";
      params.push(address);
      countParams.push(address);
    }
    query += ` ORDER BY block_number DESC, transaction_index ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    const [txs, countResult] = await Promise.all([
      pool.query(query, params),
      pool.query(countQuery, countParams),
    ]);
    res.json({
      transactions: txs.rows,
      total: parseInt(countResult.rows[0].count),
      page,
      limit,
      totalPages: Math.ceil(parseInt(countResult.rows[0].count) / limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/transactions/:hash", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM transactions WHERE hash = $1", [req.params.hash]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Transaction not found" });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Addresses API ----------
app.get("/api/addresses/:address", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM addresses WHERE address = $1", [req.params.address]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Address not found in cache" });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Network Stats API ----------
app.get("/api/stats", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM network_stats ORDER BY recorded_at DESC LIMIT 1");
    if (result.rows.length === 0) return res.json({ message: "No stats recorded yet" });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/stats/history", async (req, res) => {
  try {
    const hours = Math.min(parseInt(req.query.hours || "24"), 168);
    const result = await pool.query(
      "SELECT * FROM network_stats WHERE recorded_at > NOW() - INTERVAL '1 hour' * $1 ORDER BY recorded_at ASC",
      [hours]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/stats", requireAdmin, async (req, res) => {
  try {
    const { block_height, gas_price, peer_count, chain_id } = req.body;
    const result = await pool.query(
      "INSERT INTO network_stats (block_height, gas_price, peer_count, chain_id) VALUES ($1,$2,$3,$4) RETURNING *",
      [block_height, gas_price, peer_count, chain_id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Search API ----------
app.get("/api/search", async (req, res) => {
  try {
    const q = (req.query.q || "").trim();
    if (!q) return res.status(400).json({ error: "Query parameter 'q' is required" });
    if (/^\d+$/.test(q)) {
      const block = await pool.query("SELECT * FROM blocks WHERE number = $1", [q]);
      if (block.rows.length > 0) return res.json({ type: "block", data: block.rows[0] });
    }
    if (/^0x[a-fA-F0-9]{64}$/.test(q)) {
      const tx = await pool.query("SELECT * FROM transactions WHERE hash = $1", [q]);
      if (tx.rows.length > 0) return res.json({ type: "transaction", data: tx.rows[0] });
      const block = await pool.query("SELECT * FROM blocks WHERE hash = $1", [q]);
      if (block.rows.length > 0) return res.json({ type: "block", data: block.rows[0] });
    }
    if (/^0x[a-fA-F0-9]{40}$/.test(q)) {
      const addr = await pool.query("SELECT * FROM addresses WHERE address = $1", [q.toLowerCase()]);
      if (addr.rows.length > 0) return res.json({ type: "address", data: addr.rows[0] });
      return res.json({ type: "address", data: { address: q, message: "Address not yet cached" } });
    }
    res.status(404).json({ error: "No results found" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Admin Wallet Auth (SIWE-style signature login) ----------
const jwt = require("jsonwebtoken");
const { ethers } = require("ethers");

const JWT_SECRET = process.env.API_SECRET_KEY || process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error("API_SECRET_KEY or JWT_SECRET is required.");
const AUTH_MESSAGE = (nonce) =>
  `Sign this message to authenticate as GYDS admin:\n\nNonce: ${nonce}`;

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "No token provided" });
  try {
    req.admin = jwt.verify(header.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

app.post("/api/auth/nonce", async (req, res) => {
  try {
    const { walletAddress } = req.body || {};
    if (!walletAddress || !ethers.isAddress(walletAddress)) {
      return res.status(400).json({ error: "Invalid wallet address" });
    }
    const address = walletAddress.toLowerCase();
    const admin = await pool.query(
      "SELECT 1 FROM admin_wallets WHERE LOWER(wallet_address) = $1 AND is_active = TRUE",
      [address]
    );
    if (admin.rows.length === 0) {
      return res.status(403).json({ error: "Wallet not authorized as admin" });
    }
    const nonce = require("crypto").randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO auth_nonces (wallet_address, nonce, created_at) VALUES ($1, $2, NOW())
       ON CONFLICT (wallet_address) DO UPDATE SET nonce = EXCLUDED.nonce, created_at = NOW()`,
      [address, nonce]
    );
    res.json({ nonce, message: AUTH_MESSAGE(nonce) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/verify", async (req, res) => {
  try {
    const { walletAddress, signature } = req.body || {};
    if (!walletAddress || !signature) {
      return res.status(400).json({ error: "Missing walletAddress or signature" });
    }
    const address = walletAddress.toLowerCase();
    const row = (
      await pool.query("SELECT nonce, created_at FROM auth_nonces WHERE wallet_address = $1", [address])
    ).rows[0];
    if (!row) return res.status(400).json({ error: "No nonce found. Request a new one." });
    if (Date.now() - new Date(row.created_at).getTime() > 5 * 60 * 1000) {
      return res.status(400).json({ error: "Nonce expired. Request a new one." });
    }
    let recovered;
    try {
      recovered = ethers.verifyMessage(AUTH_MESSAGE(row.nonce), signature).toLowerCase();
    } catch {
      return res.status(401).json({ error: "Signature verification failed" });
    }
    if (recovered !== address) return res.status(401).json({ error: "Signature verification failed" });

    const admin = (
      await pool.query(
        "SELECT label FROM admin_wallets WHERE LOWER(wallet_address) = $1 AND is_active = TRUE",
        [address]
      )
    ).rows[0];
    if (!admin) return res.status(403).json({ error: "Wallet not authorized" });

    await pool.query("DELETE FROM auth_nonces WHERE wallet_address = $1", [address]);
    const token = jwt.sign({ walletAddress: address, label: admin.label, role: "admin" }, JWT_SECRET, {
      expiresIn: "24h",
    });
    res.json({ token, walletAddress: address, label: admin.label });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/auth/me", requireAdmin, (req, res) => {
  res.json({ walletAddress: req.admin.walletAddress, label: req.admin.label, role: req.admin.role });
});

// Adds the API root status route and protected monthly auto-update settings.
require(path.resolve(__dirname, "../scripts/legacy-auto-update-routes.cjs"))({ app, pool, requireAdmin });

// ---------- Admin Wallet Management ----------
app.get("/api/admin/wallets", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM admin_wallets ORDER BY id ASC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/wallets", requireAdmin, async (req, res) => {
  try {
    const { walletAddress, label } = req.body || {};
    if (!walletAddress || !ethers.isAddress(walletAddress)) {
      return res.status(400).json({ error: "Invalid wallet address" });
    }
    const { rows } = await pool.query(
      `INSERT INTO admin_wallets (wallet_address, label, is_active) VALUES ($1, $2, TRUE)
       ON CONFLICT (wallet_address) DO UPDATE SET label = EXCLUDED.label, is_active = TRUE RETURNING *`,
      [walletAddress.toLowerCase(), label || null]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/admin/wallets/:id/toggle", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      "UPDATE admin_wallets SET is_active = $1 WHERE id = $2 RETURNING *",
      [Boolean(req.body?.is_active), req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: "Wallet not found" });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/admin/wallets/:id", requireAdmin, async (req, res) => {
  try {
    const { rowCount } = await pool.query("DELETE FROM admin_wallets WHERE id = $1", [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: "Wallet not found" });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Feature Gates ----------
app.get("/api/feature-gates", async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM feature_gates ORDER BY id ASC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/feature-gates/:id", requireAdmin, async (req, res) => {
  try {
    const status = Boolean(req.body?.status);
    const { rows } = await pool.query(
      `INSERT INTO feature_gates (id, name, status, updated_at) VALUES ($1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW() RETURNING *`,
      [req.params.id, status]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Start Server ----------

app.listen(PORT, () => {
  console.log(`[API] GYDS Explorer API running on port ${PORT}`);
  console.log(`[API] Health check: http://localhost:${PORT}/api/health`);
});
SERVERJS

info "API server files created at ${API_DIR}"

# ============================================================
# STEP 7: Install Dependencies & Build
# ============================================================
log "Step 7/11 — Installing dependencies and building..."
cd "${APP_DIR}"

# Workspace dependencies
npm install --legacy-peer-deps

# Install feature-gate-service dependencies if present
if [ -d "${APP_DIR}/feature-gate-service" ]; then
  cd "${APP_DIR}/feature-gate-service"
  npm install --legacy-peer-deps
  cd "${APP_DIR}"
fi

# Install indexer dependencies if present
if [ -d "${APP_DIR}/indexer" ]; then
  cd "${APP_DIR}/indexer"
  npm install --legacy-peer-deps
  cd "${APP_DIR}"
fi

if [ "$DEPLOY_WEB" = true ]; then
  # Build frontend
    PORT=${WEB_PORT} BASE_PATH=/ NODE_ENV=production \
    npm run build --workspace=@workspace/solana-explorer

  # vite.config.ts writes the frontend build to the workspace-level dist/
  # directory so the same output is used by local and production builds.
  FRONTEND_DIST="${APP_DIR}/dist"
  if [ ! -f "${FRONTEND_DIST}/index.html" ]; then
    err "Build failed — no index.html in ${FRONTEND_DIST}. Run 'npm run build --workspace=@workspace/solana-explorer' manually to see the error."
  fi

  # Nginx (www-data) must be able to traverse and read the web root, otherwise
  # the browser gets a blank page / 403 even though the build succeeded.
  chmod 755 /var/www "${APP_DIR}" 2>/dev/null || true
  chown -R www-data:www-data "${APP_DIR}/dist"
  find "${APP_DIR}/dist" -type d -exec chmod 755 {} \;
  find "${APP_DIR}/dist" -type f -exec chmod 644 {} \;
  info "Frontend built to ${APP_DIR}/dist ($(find "${APP_DIR}/dist" -type f | wc -l) files)"
else
  info "Web interface disabled. Building API only."
fi

# The running API is the current workspace service, not the legacy generated API template.
npm run build --workspace=@workspace/api-server || err "API build failed."

# ============================================================
# STEP 7b: Database schema + seed the configured admin wallet
# ============================================================
cd "${APP_DIR}"
# Push drizzle schema (creates admin_wallets, feature_gates, etc. if missing)
npm run push --workspace=@workspace/db || \
  err "Database schema push failed. No forced schema change was attempted; review the migration before retrying."
ADMIN_WALLET="${ADMIN_WALLET}" npm run seed:admin --workspace=@workspace/api-server || \
  err "Could not seed the configured admin wallet."

# Disable the known legacy test wallet on upgrades, without affecting the newly configured admin.
sudo -u postgres psql -v ON_ERROR_STOP=1 -d "${DB_NAME}" <<SQL
UPDATE admin_wallets
SET is_active = FALSE
WHERE LOWER(wallet_address) = '0x6422d12bfaddee5142bfad21b3006a74d09017b1'
  AND LOWER(wallet_address) <> LOWER('${ADMIN_WALLET}');
SQL

# ============================================================
# STEP 8: Setup PM2 Process Manager
# ============================================================
log "Step 8/11 — Setting up PM2 process manager..."

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2 || err "PM2 installation failed. Check the npm error above and verify Node.js/npm and network access."
fi
command -v pm2 >/dev/null 2>&1 || err "PM2 is not available after installation."

# Stop existing processes if any
pm2 delete gyds-api 2>/dev/null || true
pm2 delete gyds-indexer 2>/dev/null || true
pm2 delete gyds-feature-gates 2>/dev/null || true

# Start the current built workspace API. The generated legacy API template is not used.
cd "${APP_DIR}/artifacts/api-server"
PORT="${API_PORT}" API_HOST=127.0.0.1 NODE_ENV=production \
  pm2 start npm --name gyds-api -- run start

# Start indexer if present. It reads admin-configured RPC nodes from PostgreSQL,
# then falls back to absolute server-side RPC URLs in .env.
if [ -d "${APP_DIR}/indexer" ] && [ -f "${APP_DIR}/indexer/indexer.js" ]; then
  cd "${APP_DIR}/indexer"
  pm2 start indexer.js --name gyds-indexer
  info "Block indexer started via PM2."
fi

# Start legacy feature gate service only when an existing install still has it.
if [ -d "${APP_DIR}/feature-gate-service" ] && [ -f "${APP_DIR}/feature-gate-service/server.js" ]; then
  cd "${APP_DIR}/feature-gate-service"
  pm2 start server.js --name gyds-feature-gates --env production
  info "Legacy Feature Gate Service started via PM2."
fi

# ------------------------------------------------------------
# Start everything automatically on server boot
# ------------------------------------------------------------
# `pm2 startup` only PRINTS the systemd command — it must be executed.
PM2_STARTUP_CMD="$(env PATH="$PATH:/usr/bin" pm2 startup systemd -u root --hp /root 2>/dev/null | grep -E '^\s*sudo env' | tail -n 1 || true)"
if [ -n "$PM2_STARTUP_CMD" ]; then
  eval "${PM2_STARTUP_CMD#sudo }" || warn "Could not install the PM2 systemd unit automatically."
fi
systemctl enable pm2-root >/dev/null 2>&1 || true

# Persist the current process list so PM2 resurrects it after a reboot.
pm2 save --force

# Other services that must survive a reboot.
systemctl enable postgresql >/dev/null 2>&1 || true
systemctl enable nginx >/dev/null 2>&1 || true
systemctl list-unit-files | grep -q '^gyds-node' && systemctl enable gyds-node >/dev/null 2>&1 || true

if systemctl is-enabled pm2-root >/dev/null 2>&1; then
  info "Auto-start on boot enabled (pm2-root, nginx, postgresql)."
else
  warn "PM2 boot service not enabled. Run manually: pm2 startup systemd -u root --hp /root"
fi

cd "${APP_DIR}"
info "Services running via PM2. Use 'pm2 list' to check status."

# ============================================================
# STEP 9: Configure Nginx (optional web interface)
# ============================================================
if [ "$DEPLOY_WEB" = true ]; then
log "Step 9/11 — Installing and configuring Nginx..."

if ! command -v nginx &> /dev/null; then
  apt-get install -y nginx
  systemctl enable nginx
  systemctl start nginx
fi

NGINX_CONF="/etc/nginx/sites-available/${APP_NAME}"
# Match the bare IP, the domain, and anything else pointed at this box.
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
  SERVER_NAME="${DOMAIN} www.${DOMAIN} _"
else
  SERVER_NAME="_"
fi
if [ "${WEB_PORT}" = "80" ]; then
  WEB_LISTEN_DIRECTIVE=""
else
  WEB_LISTEN_DIRECTIVE="    listen ${WEB_PORT} default_server;"
fi

PGADMIN_PROXY_BLOCK=""
if [ "$INSTALL_PGADMIN" = true ]; then
  PGADMIN_PROXY_BLOCK=$(cat <<'NGINX_PGADMIN'
    # Proxy pgAdmin (Apache runs on port 8008 to avoid nginx conflict)
    location /pgadmin4/ {
        proxy_pass http://127.0.0.1:8008/pgadmin4/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Script-Name /pgadmin4;
        proxy_redirect off;
    }
NGINX_PGADMIN
)
fi

cat > "${NGINX_CONF}" <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
${WEB_LISTEN_DIRECTIVE}
    server_name ${SERVER_NAME};

    root ${APP_DIR}/dist;
    index index.html;

    # Gzip compression
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;

    # Cache static assets
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    # Proxy API requests to Express server
    location /api/ {
        proxy_pass http://127.0.0.1:${API_PORT}/api/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }

    # Proxy Feature Gate Service requests
    location /fgate/ {
        proxy_pass http://127.0.0.1:3002/api/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

${PGADMIN_PROXY_BLOCK}

    # SPA fallback — all other routes serve index.html
    location / {
        try_files \$uri \$uri/ /index.html;
    }

    # Security headers
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
}
EOF

ln -sf "${NGINX_CONF}" /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default

# Another enabled vhost claiming default_server would make nginx -t fail.
for OTHER in /etc/nginx/sites-enabled/*; do
  [ -e "$OTHER" ] || continue
  case "$(readlink -f "$OTHER")" in
    "$(readlink -f "${NGINX_CONF}")") continue ;;
  esac
  if grep -q "default_server" "$OTHER" 2>/dev/null; then
    warn "Disabling conflicting vhost $(basename "$OTHER") (also declares default_server)."
    rm -f "$OTHER"
  fi
done

nginx -t || err "Nginx config test failed! Check the config at ${NGINX_CONF}"
systemctl enable nginx >/dev/null 2>&1 || true
systemctl restart nginx || err "Nginx failed to start. Check: systemctl status nginx"

# Verify the site actually answers locally before declaring success.
sleep 2
if curl -fsS -o /dev/null -w '%{http_code}' "http://127.0.0.1/" | grep -q '^200$'; then
  info "Nginx is serving the explorer on port 80 (HTTP 200)."
else
  warn "http://127.0.0.1/ did not return 200. Check: nginx -t, ls ${APP_DIR}/dist, journalctl -u nginx -n 50, and tail /var/log/nginx/error.log"
fi

info "Nginx configured with API reverse proxy."
else
  info "Web interface disabled. Skipping Nginx configuration."
fi

# ============================================================
# STEP 9b: Allow only the public web/node ports
# ============================================================
if [ "$DEPLOY_WEB" = true ] && command -v ufw &>/dev/null; then
  log "Opening firewall ports for SSH and the explorer..."
  ufw allow ssh >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow "${WEB_PORT}/tcp" >/dev/null 2>&1 || true
  if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
    ufw allow 443/tcp >/dev/null 2>&1 || true
  fi
  ufw --force enable >/dev/null 2>&1 || warn "UFW could not be enabled; open the listed ports in your cloud firewall."
  info "Web ports open: 80/tcp and ${WEB_PORT}/tcp. API/database ports remain private."
fi

# ============================================================
# STEP 10: Install pgAdmin Web Interface (optional)
# ============================================================
if [ "$INSTALL_PGADMIN" = true ]; then
log "Step 10/11 — Installing pgAdmin web interface..."

if ! dpkg -l pgadmin4-web &>/dev/null; then
  curl -fsSL https://www.pgadmin.org/static/packages_pgadmin_org.pub \
    | gpg --dearmor -o /usr/share/keyrings/pgadmin-archive-keyring.gpg 2>/dev/null || true
  echo "deb [signed-by=/usr/share/keyrings/pgadmin-archive-keyring.gpg] \
https://ftp.postgresql.org/pub/pgadmin/pgadmin4/apt/$(lsb_release -cs) pgadmin4 main" \
    > /etc/apt/sources.list.d/pgadmin4.list
  apt-get update -y
  apt-get install -y pgadmin4-web
  info "pgAdmin4 installed."
else
  warn "pgAdmin4 already installed."
fi

# --- Move Apache off port 80 so it doesn't conflict with Nginx ---
# pgAdmin4-web uses Apache; we move Apache to port 8008
if command -v apache2 &>/dev/null; then
  # Update ports.conf
  sed -i 's/^Listen 80$/Listen 8008/' /etc/apache2/ports.conf
  # Update default vhost to listen on 8008
  if [ -f /etc/apache2/sites-available/000-default.conf ]; then
    sed -i 's/<VirtualHost \*:80>/<VirtualHost *:8008>/' /etc/apache2/sites-available/000-default.conf
  fi
  info "Apache moved to port 8008 to avoid conflict with Nginx."
fi

# Generate pgAdmin credentials
PGADMIN_EMAIL="admin@${DOMAIN:-gyds.local}"
PGADMIN_PASSWORD=$(generate_password)

# Configure pgAdmin
export PGADMIN_SETUP_EMAIL="${PGADMIN_EMAIL}"
export PGADMIN_SETUP_PASSWORD="${PGADMIN_PASSWORD}"
/usr/pgadmin4/bin/setup-web.sh --yes 2>/dev/null || warn "pgAdmin web setup script returned non-zero (may be normal on re-runs)."

# Restart Apache after port change
if command -v apache2 &>/dev/null; then
  systemctl restart apache2 2>/dev/null || warn "Apache2 restart failed — check 'systemctl status apache2'."
fi

# Save pgAdmin credentials to .env
cat >> "${APP_DIR}/.env" <<EOF

# ---------- pgAdmin Web Interface ----------
PGADMIN_EMAIL=${PGADMIN_EMAIL}
PGADMIN_PASSWORD=${PGADMIN_PASSWORD}
PGADMIN_URL=http://your-server/pgadmin4
EOF

# Reload nginx so the /pgadmin4/ proxy block takes effect. The pgAdmin install
# pulls in Apache, which tries to grab port 80 — make sure nginx still owns it.
if ss -ltnp 2>/dev/null | grep -q ':80 .*apache2'; then
  warn "Apache grabbed port 80 — moving it off and restoring nginx."
  systemctl stop apache2 || true
  sed -i 's/^Listen 80$/Listen 8008/' /etc/apache2/ports.conf || true
  systemctl start apache2 || true
fi
nginx -t && systemctl restart nginx

info "pgAdmin configured."
info "  Access via: http://your-server/pgadmin4"
info "  Email:      ${PGADMIN_EMAIL}"
info "  Password:   ${PGADMIN_PASSWORD}  (also saved in ${APP_DIR}/.env)"
else
  info "pgAdmin not requested. Skipping pgAdmin installation."
fi

# ============================================================
# STEP 11: SSL with Certbot (optional)
# ============================================================
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
  log "Step 11/11 — Setting up SSL with Certbot..."
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos \
    --email "admin@${DOMAIN}" || warn "Certbot failed — run manually: certbot --nginx -d ${DOMAIN}"
else
  log "Step 11/11 — Skipping SSL (no domain provided)."
  warn "To add SSL later: sudo certbot --nginx -d yourdomain.com"
fi

# ============================================================
# Install the monthly updater timer (disabled by default in the database)
# ============================================================
if [ -f "${APP_DIR}/scripts/install-auto-update.sh" ]; then
  APP_DIR="${APP_DIR}" bash "${APP_DIR}/scripts/install-auto-update.sh" \
    || warn "Could not install the monthly update timer. Run scripts/install-auto-update.sh manually."
fi

# ============================================================
# FINAL VERIFICATION — catch "nothing loads" before we claim success
# ============================================================
if [ "$DEPLOY_WEB" = true ]; then
  log "Verifying the deployment..."
  VERIFY_FAILED=false

  [ -f "${APP_DIR}/dist/index.html" ] || { warn "Missing ${APP_DIR}/dist/index.html — the frontend was never copied."; VERIFY_FAILED=true; }
  systemctl is-active --quiet nginx || { warn "nginx is not running: systemctl status nginx"; VERIFY_FAILED=true; }
  ss -ltn 2>/dev/null | grep -q ':80 ' || { warn "Nothing is listening on port 80."; VERIFY_FAILED=true; }

  HTTP_CODE=$(curl -sf -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1/" || echo "000")
  [ "${HTTP_CODE}" = "200" ] || { warn "Local HTTP check returned ${HTTP_CODE} (expected 200). See /var/log/nginx/error.log"; VERIFY_FAILED=true; }

  if [ "${WEB_PORT}" != "80" ]; then
    DIRECT_HTTP_CODE=$(curl -sf -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${WEB_PORT}/" || echo "000")
    [ "${DIRECT_HTTP_CODE}" = "200" ] || {
      warn "Direct web port ${WEB_PORT} returned ${DIRECT_HTTP_CODE} (expected 200). Check the Nginx listener and firewall."
      VERIFY_FAILED=true
    }
  fi

  API_CODE=$(curl -sf -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${API_PORT}/api/health" || echo "000")
  [ "${API_CODE}" = "200" ] || warn "API health check returned ${API_CODE} — check 'pm2 logs gyds-api'."

  if [ "${VERIFY_FAILED}" = true ]; then
    warn "Deployment finished with problems — the site may not load in a browser."
    warn "Debug: nginx -t | systemctl status nginx | pm2 list | tail -50 /var/log/nginx/error.log"
    warn "If the local check passed but the public IP/domain does not load, the port is blocked by your cloud provider's firewall (open 80/443) or DNS is not pointing here."
  else
    info "All local checks passed. Open TCP 80 (and 443 after SSL) in your cloud firewall and confirm the DNS A record points to this server."
  fi
fi

# Print the configured port map and test each installed local endpoint before
# the final deployment summary. This intentionally excludes cloud firewalls,
# which cannot be verified from the server itself.
PORT_REPORT_FAILED=false
if [ "$DEPLOY_WEB" = true ] && [ -f "${SCRIPT_DIR}/check-services.sh" ]; then
  echo ""
  log "Running the complete local service and port report..."
  if ! bash "${SCRIPT_DIR}/check-services.sh"; then
    PORT_REPORT_FAILED=true
    warn "One or more local checks failed; review the report above before opening the explorer to users."
  fi
fi

# ============================================================
# Summary
# ============================================================
SERVER_IP=$(curl -sf --max-time 5 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')

echo ""
echo "╔════════════════════════════════════════════════════════╗"
if [ "${DEPLOY_WEB}" = true ] && { [ "${VERIFY_FAILED:-false}" = true ] || [ "${PORT_REPORT_FAILED:-false}" = true ]; }; then
  echo "║   ⚠️  GYDS Explorer setup needs attention               ║"
else
  echo "║   ✅ GYDS Explorer deployed successfully!              ║"
fi
echo "╠════════════════════════════════════════════════════════╣"
echo "║                                                        ║"
printf "║   📁 App directory:  %-35s║\n" "${APP_DIR}"
if [ "$DEPLOY_WEB" = true ]; then
  printf "║   🌐 Web root:       %-35s║\n" "${APP_DIR}/dist"
  if [ "${WEB_PORT}" = "80" ]; then
    WEB_PORT_SUMMARY="80"
  else
    WEB_PORT_SUMMARY="80 and ${WEB_PORT}"
  fi
  printf "║   🌐 Web ports:      %-35s║\n" "${WEB_PORT_SUMMARY}"
else
  echo "║   🌐 Web interface:  disabled                           ║"
fi
printf "║   🔌 API server:     %-35s║\n" "http://localhost:${API_PORT}/api"
printf "║   🗄️  Database:       %-35s║\n" "${DB_NAME} @ localhost:${DB_PORT}"
printf "║   👤 DB User:        %-35s║\n" "${DB_USER}"
echo "║   🔑 DB Password:    saved in ${APP_DIR}/.env          ║"
if [ "$INSTALL_PGADMIN" = true ]; then
  printf "║   📊 pgAdmin:        %-35s║\n" "http://${SERVER_IP}/pgadmin4"
else
  echo "║   📊 pgAdmin:        not installed (optional)             ║"
fi
echo "║                                                        ║"
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != "_" ]; then
  printf "║   🌍 URL: %-47s║\n" "https://${DOMAIN}"
else
  printf "║   🌍 URL: %-47s║\n" "http://${SERVER_IP}"
fi
if [ "$DEPLOY_WEB" = true ]; then
  printf "║   🌍 Direct port: %-43s║\n" "http://${SERVER_IP}:${WEB_PORT}"
fi
echo "║                                                        ║"
echo "╠════════════════════════════════════════════════════════╣"
echo "║   Useful commands:                                     ║"
echo "╠════════════════════════════════════════════════════════╣"
echo "║                                                        ║"
echo "║   # Check API health                                   ║"
printf "║   curl http://localhost:%s/api/health%-17s║\n" "${API_PORT}" ""
echo "║                                                        ║"
echo "║   # View API logs                                      ║"
echo "║   pm2 logs gyds-api                                    ║"
echo "║                                                        ║"
echo "║   # Restart services                                   ║"
echo "║   pm2 restart all                                      ║"
echo "║   sudo systemctl restart nginx                         ║"
echo "║   sudo systemctl restart postgresql                    ║"
echo "║                                                        ║"
echo "║   # Access database via CLI                            ║"
printf "║   psql -U %s -d %s -h localhost%-9s║\n" "${DB_USER}" "${DB_NAME}" ""
echo "║                                                        ║"
echo "║   # Rebuild after code changes                         ║"
printf "║   cd %s && npm run build%-22s║\n" "${APP_DIR}" ""
echo "║   sudo systemctl reload nginx                          ║"
echo "║                                                        ║"
echo "║   # Update from git                                    ║"
printf "║   cd %s && git pull%-24s║\n" "${APP_DIR}" ""
echo "║   npm install --legacy-peer-deps && npm run build      ║"
echo "║   pm2 restart all                                      ║"
echo "║                                                        ║"
echo "╚════════════════════════════════════════════════════════╝"
echo ""
