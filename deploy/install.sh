#!/usr/bin/env bash
# One-time setup of the DCMS on a fresh Ubuntu 24.04 server. Run as root from the checked-out code:
#   git clone <repo> /opt/dcms && cd /opt/dcms && sudo DOMAIN=dcms.yourdomain.ng bash deploy/install.sh
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)."; exit 1; }
: "${DOMAIN:?Set DOMAIN, e.g. DOMAIN=dcms.yourdomain.ng}"
APP=/opt/dcms
[ -f "$APP/server.js" ] || { echo "Put the code in $APP first (git clone <repo> $APP)."; exit 1; }

echo "== packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg sqlite3 ufw debian-keyring debian-archive-keyring apt-transport-https
if ! node -v 2>/dev/null | grep -q '^v2[2-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "== user and folders"
id dcms >/dev/null 2>&1 || useradd --system --home /var/lib/dcms --shell /usr/sbin/nologin dcms
install -d -o dcms -g dcms -m 750 /var/lib/dcms /var/lib/dcms/uploads
install -d -o dcms -g dcms -m 700 /var/backups/dcms

echo "== application"
cd "$APP"
npm ci --omit=dev
chown -R root:root "$APP" && chmod 755 "$APP/deploy/backup.sh"

if [ ! -f /etc/dcms.env ]; then
  cat > /etc/dcms.env <<ENV
NODE_ENV=production
PORT=8080
DCMS_DB=/var/lib/dcms/dcms.db
DCMS_BACKUP_DIR=/var/backups/dcms
DCMS_HOOK_TOKEN=$(openssl rand -hex 24)
# SMS gateway: fill in ONE of these, restart (systemctl restart dcms), then choose it in Administration -> Settings
TERMII_API_KEY=
# TERMII_CHANNEL=dnd
AT_USERNAME=
AT_API_KEY=
ENV
fi
chown root:dcms /etc/dcms.env && chmod 640 /etc/dcms.env

echo "== services"
install -m 644 deploy/dcms.service deploy/dcms-backup.service deploy/dcms-backup.timer /etc/systemd/system/
sed "s/dcms.example.ng/$DOMAIN/" deploy/Caddyfile > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now dcms dcms-backup.timer
systemctl reload caddy || systemctl restart caddy

echo "== firewall"
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

echo "== first administrator"
sudo -u dcms env DCMS_DB=/var/lib/dcms/dcms.db NODE_ENV=production node --disable-warning=ExperimentalWarning scripts/create-admin.js "${ADMIN_USER:-admin}"
systemctl restart dcms
sudo -u dcms "$APP/deploy/backup.sh"

echo
echo "Done. Open https://$DOMAIN and sign in. Then work through Administration -> Go-live checklist."
echo "Gateway callback token (for the SMS gateway dashboard): see DCMS_HOOK_TOKEN in /etc/dcms.env"
