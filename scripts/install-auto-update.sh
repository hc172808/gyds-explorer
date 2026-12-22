#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
UNIT_DIR="/etc/systemd/system"

if [ "${EUID}" -ne 0 ]; then
  echo "Run as root: sudo bash scripts/install-auto-update.sh" >&2
  exit 1
fi
if ! command -v systemctl >/dev/null 2>&1 || [ ! -d /run/systemd/system ]; then
  echo "systemd is not running here; monthly updates are available on the Ubuntu deployment server."
  exit 0
fi
if [ ! -x "${APP_DIR}/update.sh" ] && [ ! -f "${APP_DIR}/update.sh" ]; then
  echo "Update script not found at ${APP_DIR}/update.sh" >&2
  exit 1
fi

cat > "${UNIT_DIR}/gyds-explorer-auto-update.service" <<EOF
[Unit]
Description=Update Ubuntu packages and the GYDS Explorer
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=root
Environment=APP_DIR=${APP_DIR}
WorkingDirectory=${APP_DIR}
ExecStart=/bin/bash ${APP_DIR}/update.sh --scheduled
EOF

cat > "${UNIT_DIR}/gyds-explorer-auto-update.timer" <<'EOF'
[Unit]
Description=Run GYDS Explorer updates monthly

[Timer]
OnCalendar=*-*-15 03:00:00 America/Guyana
Persistent=true
AccuracySec=1min
Unit=gyds-explorer-auto-update.service

[Install]
WantedBy=timers.target
EOF

# The admin "Update now" button only stores a request in the database. This
# root runner polls for that request and performs the update outside the API.
cat > "${UNIT_DIR}/gyds-explorer-update-request.service" <<EOF
[Unit]
Description=Run an admin-requested GYDS Explorer update
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=root
Environment=APP_DIR=${APP_DIR}
WorkingDirectory=${APP_DIR}
ExecStart=/bin/bash ${APP_DIR}/update.sh --requested
EOF

cat > "${UNIT_DIR}/gyds-explorer-update-request.timer" <<'EOF'
[Unit]
Description=Check for admin-requested GYDS Explorer updates every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=5s
Unit=gyds-explorer-update-request.service

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable gyds-explorer-auto-update.timer
systemctl restart gyds-explorer-auto-update.timer
systemctl enable gyds-explorer-update-request.timer
systemctl restart gyds-explorer-update-request.timer
echo "Installed monthly timer: day 15 at 03:00 America/Guyana time."
echo "Installed admin update-request runner (checks every minute)."
systemctl list-timers gyds-explorer-auto-update.timer gyds-explorer-update-request.timer --no-pager
