#!/usr/bin/env bash
# ============================================================
# GYDS Explorer — give database tables to the API's user
# ============================================================
# Usage: sudo bash scripts/fix-db-ownership.sh
#
# Tables created as the "postgres" superuser cannot be altered by the API
# user (DB_USER in .env). The API repairs its tables on startup, so this
# made /api/feature-gates fail and hid every feature from visitors.
# Safe to run any number of times.
# ============================================================

set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
SQL_FILE="${APP_DIR}/scripts/sql/fix-table-ownership.sql"

read_env() {
  awk -F= -v key="$1" '$1 == key { sub(/^[^=]*=/, ""); sub(/\r$/, ""); print; exit }' \
    "${APP_DIR}/.env" 2>/dev/null || true
}

DB_NAME="${DB_NAME:-$(read_env DB_NAME)}"
DB_NAME="${DB_NAME:-gyds_explorer}"
DB_USER="${DB_USER:-$(read_env DB_USER)}"
DB_USER="${DB_USER:-gyds_admin}"
DB_HOST="${DB_HOST:-$(read_env DB_HOST)}"
DB_HOST="${DB_HOST:-localhost}"

[ "${EUID}" -eq 0 ] || { echo "Please run as root: sudo bash $0" >&2; exit 1; }
[ -f "${SQL_FILE}" ] || { echo "Missing ${SQL_FILE}" >&2; exit 1; }

case "${DB_HOST}" in
  localhost|127.0.0.1|::1) ;;
  *) echo "Database is on ${DB_HOST}, not this server; skipping ownership repair."; exit 0 ;;
esac

if ! id postgres >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "Local PostgreSQL not found; skipping ownership repair."
  exit 0
fi

# Run from /tmp so psql doesn't warn about the root home directory.
cd /tmp
runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 -v owner="${DB_USER}" -d "${DB_NAME}" < "${SQL_FILE}"
echo "All tables in ${DB_NAME} are owned by ${DB_USER}."
