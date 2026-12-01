#!/usr/bin/env bash
set -Eeuo pipefail

# Installs the project-compatible Geth build when --mine is unavailable, either
# before first-time node setup or on an existing MAIN/validator service.
# It never resets or edits chain data.

SERVICE="gyds-node"
CONFIG_FILE="/etc/gyds/node.env"
BACKUP_DIR="/var/backups/gyds"
GETH_VERSION="1.13.15-c5ba367e"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_DIR=""
STAGED_GETH=""
source "${SCRIPT_DIR}/node-setup-helpers.sh"

cleanup() {
  if [ -n "${TMP_DIR}" ] && [ -d "${TMP_DIR}" ]; then
    rm -rf -- "${TMP_DIR}"
  fi
  if [ -n "${STAGED_GETH}" ] && [ -e "${STAGED_GETH}" ]; then
    rm -f -- "${STAGED_GETH}"
  fi
}
trap cleanup EXIT

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

if [ "${EUID}" -ne 0 ]; then
  fail "Run this repair as root: sudo bash scripts/fix-gyds-enode.sh"
fi

command -v systemctl >/dev/null || fail "systemctl is not available."
command -v journalctl >/dev/null || fail "journalctl is not available."
if systemctl cat "${SERVICE}" >/dev/null 2>&1; then
  SERVICE_CONFIGURED=yes
else
  SERVICE_CONFIGURED=no
fi

# Existing installations use this root-owned config to find the data directory.
# On a fresh installation, stage Geth first; node-setup.sh will create the unit.
if [ -r "${CONFIG_FILE}" ]; then
  source "${CONFIG_FILE}"
  DATA_DIR="${DATA_DIR:-/var/lib/gyds}"
elif [ "${SERVICE_CONFIGURED}" = "yes" ]; then
  fail "Systemd unit ${SERVICE} exists but ${CONFIG_FILE} is missing; refusing to modify the node binary."
else
  DATA_DIR="/var/lib/gyds"
fi
IPC_PATH="${DATA_DIR}/geth.ipc"

GETH_BIN=""
if [ "${SERVICE_CONFIGURED}" = "yes" ]; then
  GETH_BIN="$(systemctl show -p ExecStart --value "${SERVICE}" |
    sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -n 1)"
fi
if [ -z "${GETH_BIN}" ]; then
  GETH_BIN="$(command -v geth || true)"
fi
[ -n "${GETH_BIN}" ] && [ -x "${GETH_BIN}" ] ||
  fail "Could not locate an installed Geth executable."

echo "Node data directory: ${DATA_DIR}"
echo "Geth executable:     ${GETH_BIN}"
INSTALLED_VERSION="$("${GETH_BIN}" version 2>/dev/null | sed -n '1,2p' | tr '\n' ' ' || true)"
echo "Installed version:   ${INSTALLED_VERSION:-unknown}"

if [ "${SERVICE_CONFIGURED}" = "no" ] && gyds_geth_is_pinned "${GETH_BIN}" "${GETH_VERSION}"; then
  echo "The pinned Clique-compatible Geth is installed, but no ${SERVICE} systemd unit exists yet."
  echo "Rerun node-setup.sh or deploy.sh to complete the node setup."
  exit 0
fi

if ! gyds_geth_is_pinned "${GETH_BIN}" "${GETH_VERSION}"; then
  echo
  echo "The installed Geth is not the pinned Clique-compatible build ${GETH_VERSION}."
  TMP_DIR="$(mktemp -d)"

  DOWNLOADED_GETH="$(gyds_download_pinned_geth "${GETH_VERSION}" "${TMP_DIR}")" ||
    fail "Could not retrieve and validate the official Geth ${GETH_VERSION} build."

  BACKUP_PATH="${BACKUP_DIR}/geth-before-enode-fix-$(date -u +%Y%m%dT%H%M%SZ)"
  STAGED_GETH="${GETH_BIN}.gyds-new.$$"
  install -o root -g root -m 0755 "${DOWNLOADED_GETH}" "${STAGED_GETH}"
  gyds_geth_is_pinned "${STAGED_GETH}" "${GETH_VERSION}" || {
    rm -f -- "${STAGED_GETH}"
    fail "Staged Geth build did not pass version, commit, and --mine validation; the installed binary was not changed."
  }

  echo
  echo "This will replace only ${GETH_BIN}."
  echo "The current executable will be saved as ${BACKUP_PATH}."
  echo "It will not change PostgreSQL, /var/lib/gyds, the genesis file, or keystore."
  if [ "${SERVICE_CONFIGURED}" = "yes" ]; then
    read -r -p "Install this Geth build and restart ${SERVICE}? [y/N] " CONFIRM
  else
    read -r -p "Install this Geth build for a fresh node setup? [y/N] " CONFIRM
  fi
  [[ "${CONFIRM}" =~ ^[Yy]$ ]] || {
    rm -f -- "${STAGED_GETH}"
    echo "Cancelled. No service or installed binary was changed."
    exit 0
  }

  install -d -o root -g root -m 0750 "${BACKUP_DIR}"
  cp -a -- "${GETH_BIN}" "${BACKUP_PATH}"
  if [ "${SERVICE_CONFIGURED}" = "yes" ]; then
    systemctl stop "${SERVICE}" ||
      fail "Could not stop ${SERVICE}; the installed Geth binary was not replaced."
  fi
  mv -f -- "${STAGED_GETH}" "${GETH_BIN}"
  STAGED_GETH=""

  echo "Installed Geth ${GETH_VERSION}; backup: ${BACKUP_PATH}"
fi

if [ "${SERVICE_CONFIGURED}" = "no" ]; then
  echo "Compatible Geth is ready. No node service was configured or started."
  echo "Rerun node-setup.sh or deploy.sh to complete the node setup."
  exit 0
fi

# Refresh the command itself when this script is run from the project checkout.
if [ -f "${SCRIPT_DIR}/gyds-enode" ]; then
  install -d -o root -g root -m 0755 /usr/local/lib/gyds
  install -o root -g root -m 0644 \
    "${SCRIPT_DIR}/node-setup-helpers.sh" \
    /usr/local/lib/gyds/node-setup-helpers.sh
  install -o root -g root -m 0755 \
    "${SCRIPT_DIR}/gyds-enode" /usr/local/bin/gyds-enode
fi

systemctl reset-failed "${SERVICE}" || true
systemctl start "${SERVICE}" || true

READY=0
for _ in $(seq 1 30); do
  if systemctl is-active --quiet "${SERVICE}" && [ -S "${IPC_PATH}" ]; then
    READY=1
    break
  fi
  sleep 1
done

if [ "${READY}" -ne 1 ]; then
  echo "GYDS node did not become ready. Recent service status and logs:" >&2
  systemctl --no-pager --full status "${SERVICE}" >&2 || true
  journalctl -u "${SERVICE}" -n 60 --no-pager >&2 || true
  fail "Node startup failed. Chain data and keystore were left untouched."
fi

ENODE_OUTPUT="$("${GETH_BIN}" attach --exec 'admin.nodeInfo.enode' "${IPC_PATH}")" ||
  fail "Node is running, but Geth could not return its enode over IPC."
ENODE="$(gyds_normalize_enode_output "${ENODE_OUTPUT}")"
gyds_is_valid_enode_url "${ENODE}" || fail "Geth returned an invalid enode URL."

echo
echo "GYDS node is running."
echo "Enode URL: ${ENODE}"