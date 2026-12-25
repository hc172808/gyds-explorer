#!/bin/bash
# ============================================================
# GYDS Explorer — Update Script
# ============================================================
# Pulls latest code from git, installs application dependencies, rebuilds the
# frontend/API, restarts services, and checks health. Scheduled runs also apply
# non-removing Ubuntu package upgrades before updating the application.
#
# Usage:
#   chmod +x update.sh
#   sudo ./update.sh [--branch main]
#
# Options:
#   --branch NAME  Pull a specific branch (default: current branch)
#   --scheduled    Internal mode: only update when enabled in Admin settings;
#                  also apply Ubuntu package upgrades
#   --requested    Internal mode: only update when an admin clicked "Update now";
#                  records the outcome so the Admin dashboard can show it
#
# Every successful update installs dependencies, rebuilds the frontend and API,
# restarts production processes, reloads nginx, and verifies service health.
# ============================================================

set -e

# ---------- Configuration ----------
APP_DIR="${APP_DIR:-/var/www/gyds-explorer}"
API_DIR="${APP_DIR}/api"
# The current Vite config writes the production build directly to the
# workspace-level dist directory.
FRONTEND_BUILD_DIR="${APP_DIR}/dist"
HEALTH_CHECK="${APP_DIR}/check-services.sh"
LOG_FILE="/var/log/gyds-explorer-update.log"
MIN_NODE_VERSION="22.18.0"
NPM_REGISTRY="https://registry.npmjs.org/"
WEB_PORT="${WEB_PORT:-}"
if [ -z "${WEB_PORT}" ] && [ -f "${APP_DIR}/.env" ]; then
  WEB_PORT="$(awk -F= '$1 == "WEB_PORT" {print $2; exit}' "${APP_DIR}/.env" 2>/dev/null || true)"
fi
WEB_PORT="${WEB_PORT:-8080}"

# ---------- Flags ----------
BRANCH=""
SCHEDULED=false
REQUESTED=false

while [ "$#" -gt 0 ]; do
  case "$1" in
    --scheduled)   SCHEDULED=true; shift ;;
    --requested)   REQUESTED=true; shift ;;
    --branch)
      [ "$#" -ge 2 ] || { printf '%s\n' "--branch requires a branch name" >&2; exit 2; }
      BRANCH="$2"
      shift 2
      ;;
    --branch=*)
      BRANCH="${1#--branch=}"
      shift
      ;;
    *)
      printf 'Unknown option: %s\n' "$1" >&2
      exit 2
      ;;
  esac
done

# ---------- Colors ----------
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { local msg="[$(date '+%Y-%m-%d %H:%M:%S')] [✓] $1"; echo -e "${GREEN}${msg}${NC}"; echo "$msg" >> "${LOG_FILE}" 2>/dev/null || true; }
warn() { local msg="[$(date '+%Y-%m-%d %H:%M:%S')] [⚠] $1"; echo -e "${YELLOW}${msg}${NC}"; echo "$msg" >> "${LOG_FILE}" 2>/dev/null || true; }
err()  { LAST_ERROR="$1"; local msg="[$(date '+%Y-%m-%d %H:%M:%S')] [✗] $1"; echo -e "${RED}${msg}${NC}";    echo "$msg" >> "${LOG_FILE}" 2>/dev/null || true; exit 1; }
info() { local msg="[$(date '+%Y-%m-%d %H:%M:%S')] [ℹ] $1"; echo -e "${CYAN}${msg}${NC}";  echo "$msg" >> "${LOG_FILE}" 2>/dev/null || true; }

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

read_env_value() {
  local key="$1"
  [ -f "${APP_DIR}/.env" ] || return 0
  awk -F= -v key="${key}" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "${APP_DIR}/.env"
}

database_psql() {
  local db_host db_port db_name db_user db_password
  db_host="${DB_HOST:-$(read_env_value DB_HOST)}"
  db_port="${DB_PORT:-$(read_env_value DB_PORT)}"
  db_name="${DB_NAME:-$(read_env_value DB_NAME)}"
  db_user="${DB_USER:-$(read_env_value DB_USER)}"
  db_password="${DB_PASSWORD:-$(read_env_value DB_PASSWORD)}"
  db_host="${db_host:-localhost}"
  db_port="${db_port:-5432}"
  db_name="${db_name:-gyds_explorer}"
  db_user="${db_user:-gyds_admin}"
  [ -n "${db_password}" ] || err "Database password is missing; cannot manage automatic updates."
  command -v psql >/dev/null 2>&1 || err "psql is required to manage update settings on this Ubuntu server."
  PGPASSWORD="${db_password}" psql -X -v ON_ERROR_STOP=1 \
    -h "${db_host}" -p "${db_port}" -U "${db_user}" -d "${db_name}" "$@"
}

database_query() {
  database_psql -Atq -c "$1"
}

if [ "${SCHEDULED}" = true ] && [ "${REQUESTED}" = true ]; then
  printf '%s\n' "--scheduled and --requested cannot be combined" >&2
  exit 2
fi

# Serialize manual, scheduled, and admin-requested runs.
LOCK_FILE="${LOCK_FILE:-/run/lock/gyds-explorer-update.lock}"
if command -v flock >/dev/null 2>&1 && [ -w "$(dirname "${LOCK_FILE}")" ]; then
  exec 9>>"${LOCK_FILE}"
  if ! flock -n 9; then
    if [ "${REQUESTED}" = true ] || [ "${SCHEDULED}" = true ]; then
      # Leave any pending admin request in place; the runner retries next minute.
      exit 0
    fi
    err "Another GYDS Explorer update is already running."
  fi
fi

MANUAL_UPDATE_KEY="manual_update_request"
LAST_ERROR=""

record_requested_result() {
  local exit_code=$?
  local status="succeeded"
  local message="Update completed."
  if [ "${exit_code}" -ne 0 ]; then
    status="failed"
    message="${LAST_ERROR:-Update failed with exit code ${exit_code}.} See ${LOG_FILE} on the server."
  fi
  message="${message:0:500}"
  ( database_psql -Atq \
      -v key="${MANUAL_UPDATE_KEY}" \
      -v status="${status}" \
      -v message="${message}" \
      -v from_commit="${CURRENT_COMMIT:-}" \
      -v to_commit="${NEW_COMMIT:-}" <<'SQL'
UPDATE system_settings
   SET value = (value::jsonb || jsonb_build_object(
         'status', :'status',
         'finishedAt', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'fromCommit', NULLIF(:'from_commit', ''),
         'toCommit', NULLIF(:'to_commit', ''),
         'message', :'message'))::text,
       updated_at = NOW()
 WHERE key = :'key' AND value::jsonb->>'status' = 'running';
SQL
  ) >/dev/null 2>&1 || true
  exit "${exit_code}"
}

if [ "${REQUESTED}" = true ]; then
  CLAIMED="$(database_psql -Atq -v key="${MANUAL_UPDATE_KEY}" <<'SQL'
UPDATE system_settings
   SET value = (value::jsonb || jsonb_build_object(
         'status', 'running',
         'startedAt', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'message', 'Pulling from Git and rebuilding.'))::text,
       updated_at = NOW()
 WHERE key = :'key' AND value::jsonb->>'status' = 'requested'
RETURNING 1;
SQL
)" || err "Could not read the admin update request."
  if [ "${CLAIMED}" != "1" ]; then
    exit 0
  fi
  trap record_requested_result EXIT
  info "Admin-requested update claimed; starting update."
fi

if [ "${SCHEDULED}" = true ]; then
  # Keep an existing Ubuntu timer aligned with this checkout before checking
  # the admin opt-in flag. This only refreshes the schedule; the app and OS
  # updates below still require the admin opt-in flag.
  if [ -f "${APP_DIR}/scripts/install-auto-update.sh" ]; then
    APP_DIR="${APP_DIR}" bash "${APP_DIR}/scripts/install-auto-update.sh" \
      || warn "Could not refresh the monthly systemd timer schedule."
  fi

  AUTO_UPDATE_ENABLED="$(database_query "SELECT COALESCE((SELECT lower(value) IN ('true','1','yes','on') FROM system_settings WHERE key = 'auto_update_enabled'), false);")" \
    || err "Could not read the automatic update setting. Skipping this scheduled run."
  if [ "${AUTO_UPDATE_ENABLED}" != "t" ]; then
    info "Automatic updates are disabled; scheduled run skipped."
    exit 0
  fi
fi

if ! [[ "${WEB_PORT}" =~ ^[0-9]+$ ]] || [ "${WEB_PORT}" -lt 1 ] || [ "${WEB_PORT}" -gt 65535 ]; then
  err "WEB_PORT must be a TCP port between 1 and 65535; found '${WEB_PORT}'."
fi

# ---------- Pre-flight ----------
if [ "$EUID" -ne 0 ]; then
  err "Please run as root: sudo ./update.sh"
fi

if [ ! -d "${APP_DIR}/.git" ]; then
  err "No git repository found at ${APP_DIR}. Run deploy.sh first."
fi

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║   GYDS Explorer — Update Script              ║"
echo "║   $(date '+%Y-%m-%d %H:%M:%S')                         ║"
echo "╠══════════════════════════════════════════════╣"
printf "║   App dir:     %-29s║\n" "${APP_DIR}"
printf "║   Dependencies: %-27s║\n" "install + rebuild"
printf "║   Restart:      %-27s║\n" "required"
printf "║   Branch:       %-27s║\n" "${BRANCH:-current}"
echo "╚══════════════════════════════════════════════╝"
echo ""

cd "${APP_DIR}"
check_node_version
export npm_config_registry="${NPM_REGISTRY}"
if [ "$(npm config get registry)" != "${NPM_REGISTRY}" ]; then
  err "npm registry must be ${NPM_REGISTRY}; found $(npm config get registry)."
fi

# Never attempt to stash or pull while Git has unresolved merge entries.
# This commonly happens when the repository was migrated away from pnpm
# while an older update was already in progress.
if git ls-files -u | grep -q .; then
  err "Git has unresolved merge conflicts. Resolve them first with 'git merge --abort' or, if this server must exactly match origin, 'git fetch origin && git reset --hard origin/main'."
fi

# ============================================================
# STEP 1: Snapshot current state
# ============================================================
CURRENT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
info "Current commit: ${CURRENT_COMMIT} on branch '${CURRENT_BRANCH}'"

# ============================================================
# STEP 2: Git pull
# ============================================================
log "Pulling latest code from git..."

if ! git remote get-url origin >/dev/null 2>&1; then
  err "No Git remote named 'origin' is configured in ${APP_DIR}."
fi

git fetch --prune origin

TARGET_BRANCH="${BRANCH:-${CURRENT_BRANCH}}"
if [ "${TARGET_BRANCH}" = "HEAD" ] || [ "${TARGET_BRANCH}" = "unknown" ]; then
  TARGET_BRANCH="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
fi
[ -n "${TARGET_BRANCH}" ] || err "Could not determine the Git branch to update."

if ! git show-ref --verify --quiet "refs/remotes/origin/${TARGET_BRANCH}"; then
  err "Remote branch origin/${TARGET_BRANCH} does not exist."
fi

if [ "${CURRENT_BRANCH}" != "${TARGET_BRANCH}" ]; then
  info "Switching to branch '${TARGET_BRANCH}'..."
  if git show-ref --verify --quiet "refs/heads/${TARGET_BRANCH}"; then
    git checkout "${TARGET_BRANCH}"
  else
    git checkout -b "${TARGET_BRANCH}" "origin/${TARGET_BRANCH}"
  fi
fi

# Never stash deployment changes during an unattended or manual update.
if ! git diff --quiet HEAD || [ -n "$(git ls-files --others --exclude-standard)" ]; then
  err "The Git checkout has local changes. Commit or move them before updating; this script will not stash or overwrite them."
fi

if [ "${SCHEDULED}" = true ]; then
  [ -r /etc/os-release ] || err "Cannot identify the operating system; refusing unattended package upgrades."
  . /etc/os-release
  [ "${ID:-}" = "ubuntu" ] || err "Scheduled OS package upgrades are supported only on Ubuntu; found '${ID:-unknown}'."
  command -v apt-get >/dev/null 2>&1 || err "apt-get is required for scheduled Ubuntu package upgrades."

  log "Refreshing Ubuntu package lists..."
  if ! apt-get update -o Acquire::Retries=3 >> "${LOG_FILE}" 2>&1; then
    tail -n 40 "${LOG_FILE}" >&2 || true
    err "Ubuntu package list update failed; application update was stopped."
  fi

  log "Applying available Ubuntu package upgrades..."
  if ! DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none NEEDRESTART_MODE=a \
    apt-get upgrade --with-new-pkgs -y \
      -o DPkg::Lock::Timeout=300 \
      -o Dpkg::Options::=--force-confdef \
      -o Dpkg::Options::=--force-confold \
      >> "${LOG_FILE}" 2>&1; then
    tail -n 40 "${LOG_FILE}" >&2 || true
    err "Ubuntu package upgrade failed; review the package log before retrying."
  fi
  check_node_version
  if [ -f /var/run/reboot-required ]; then
    warn "Ubuntu package updates require a reboot. No automatic reboot will be performed."
  fi
  log "Ubuntu package upgrades completed."
fi

PULL_OUTPUT=$(git pull --ff-only origin "${TARGET_BRANCH}" 2>&1)
echo "$PULL_OUTPUT"

NEW_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")

if [ "${CURRENT_COMMIT}" = "${NEW_COMMIT}" ]; then
  warn "Already up to date (commit: ${CURRENT_COMMIT}). No changes pulled."
  # Still continue — deps or services may need updating
else
  log "Updated: ${CURRENT_COMMIT} → ${NEW_COMMIT}"
fi

# Show what changed
if [ "${CURRENT_COMMIT}" != "${NEW_COMMIT}" ]; then
  info "Changes in this update:"
  git log --oneline "${CURRENT_COMMIT}..${NEW_COMMIT}" 2>/dev/null || true
fi

# ============================================================
# STEP 3: Install / update dependencies
# ============================================================
log "Installing/updating workspace dependencies..."
npm install --legacy-peer-deps

if [ -d "${API_DIR}" ]; then
  log "Installing/updating API dependencies..."
  cd "${API_DIR}"
  npm install --legacy-peer-deps
  cd "${APP_DIR}"
fi

if [ -d "${APP_DIR}/indexer" ]; then
  log "Installing/updating indexer dependencies..."
  cd "${APP_DIR}/indexer"
  npm install --legacy-peer-deps
  cd "${APP_DIR}"
fi

if [ -d "${APP_DIR}/feature-gate-service" ]; then
  log "Installing/updating feature-gate-service dependencies..."
  cd "${APP_DIR}/feature-gate-service"
  npm install --legacy-peer-deps
  cd "${APP_DIR}"
fi

# ============================================================
# STEP 3b: Apply additive update-scheduler database schema
# ============================================================
# Tables created as the postgres superuser block the API's startup repair,
# which hides every feature. Hand them to the API user before anything else.
if [ -f "${APP_DIR}/scripts/fix-db-ownership.sh" ]; then
  log "Making sure the API's database user owns every table..."
  APP_DIR="${APP_DIR}" bash "${APP_DIR}/scripts/fix-db-ownership.sh" \
    || warn "Could not repair database table ownership. Run: sudo bash ${APP_DIR}/scripts/fix-db-ownership.sh"
fi

log "Ensuring automatic update settings table exists..."
DATABASE_MIGRATION="${APP_DIR}/scripts/sql/auto-update-settings.sql"
[ -f "${DATABASE_MIGRATION}" ] || err "Missing database migration: ${DATABASE_MIGRATION}"
database_psql -f "${DATABASE_MIGRATION}" \
  || err "Could not create the automatic update settings table."

# Existing deployments generated server.js before this route existed. Hook the
# protected endpoints into that server without overwriting its other routes.
if [ -f "${API_DIR}/server.js" ]; then
  node "${APP_DIR}/scripts/install-legacy-auto-update-hook.mjs" "${API_DIR}/server.js"
fi

# ============================================================
# STEP 4: Build frontend and API
# ============================================================
log "Building frontend..."
cd "${APP_DIR}"
PORT="${WEB_PORT}" BASE_PATH=/ NODE_ENV=production \
  npm run build --workspace=@workspace/solana-explorer

if [ ! -f "${FRONTEND_BUILD_DIR}/index.html" ]; then
  err "Build failed — frontend index.html not found in ${FRONTEND_BUILD_DIR}."
fi
chmod 755 "${APP_DIR}/dist" "${APP_DIR}" /var/www 2>/dev/null || true
if id -u www-data >/dev/null 2>&1; then
  chown -R www-data:www-data "${APP_DIR}/dist"
fi
find "${APP_DIR}/dist" -type d -exec chmod 755 {} \;
find "${APP_DIR}/dist" -type f -exec chmod 644 {} \;
log "Frontend built successfully → ${APP_DIR}/dist"

log "Building API server..."
npm run build --workspace=@workspace/api-server

# ============================================================
# STEP 5: Restart services
# ============================================================
log "Restarting services..."
command -v pm2 >/dev/null 2>&1 || err "PM2 is required to apply this update, but was not found."
pm2 describe gyds-api >/dev/null 2>&1 || err "The required PM2 service 'gyds-api' is not running; refusing to report the update as applied."
pm2 restart gyds-api --update-env || err "Could not restart the required PM2 service 'gyds-api'."
info "PM2: gyds-api restarted."

# Restart optional deployed workers only when they are already managed by PM2.
for svc in gyds-indexer gyds-feature-gates; do
  if pm2 describe "${svc}" >/dev/null 2>&1; then
    pm2 restart "${svc}" --update-env || err "Could not restart PM2 service '${svc}'."
    info "PM2: ${svc} restarted."
  fi
done
pm2 save || err "Could not persist the restarted PM2 process list."

# The frontend is served from the freshly built dist directory; reload nginx so
# the active worker configuration and static assets are picked up immediately.
command -v nginx >/dev/null 2>&1 || err "Nginx is required to serve the rebuilt frontend, but was not found."
nginx -t || err "Nginx configuration validation failed; the update was not applied."
if systemctl is-active --quiet nginx; then
  systemctl reload nginx || err "Nginx reload failed; the rebuilt frontend may not be serving."
  log "Nginx reloaded."
else
  systemctl start nginx || err "Nginx could not be started after the frontend build."
  log "Nginx started."
fi

# The API needs a moment after restart before its feature/node checks answer.
sleep 3

[ -x "${HEALTH_CHECK}" ] || err "Health checker is missing or not executable at ${HEALTH_CHECK}."
log "Running service and port health check..."
"${HEALTH_CHECK}" || err "Service health check failed; update is not considered applied."

# Install or refresh the timer on a manual update. The database flag still
# decides whether scheduled runs perform the Git/dependency/build update.
if [ "${SCHEDULED}" = false ] && [ -f "${APP_DIR}/scripts/install-auto-update.sh" ]; then
  APP_DIR="${APP_DIR}" bash "${APP_DIR}/scripts/install-auto-update.sh" \
    || warn "Could not install the monthly systemd timer. Run scripts/install-auto-update.sh manually."
fi

# ============================================================
# Summary
# ============================================================
echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║   ✅ Update complete!                        ║"
echo "╠══════════════════════════════════════════════╣"
printf "║   Was:  %-36s║\n" "${CURRENT_COMMIT} (${CURRENT_BRANCH})"
printf "║   Now:  %-36s║\n" "${NEW_COMMIT}"
echo "║                                              ║"
echo "║   Useful commands:                           ║"
echo "║   pm2 logs gyds-api     — API logs           ║"
echo "║   pm2 logs gyds-indexer — Indexer logs       ║"
echo "║   pm2 list              — All service status ║"
echo "╚══════════════════════════════════════════════╝"
echo ""
info "Full update log saved to: ${LOG_FILE}"
