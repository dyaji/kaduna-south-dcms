#!/usr/bin/env bash
# Deploy a new version: back up, pull, install, restart, check health.
set -euo pipefail
cd /opt/dcms
sudo -u dcms env $(grep -v '^#' /etc/dcms.env | xargs) /opt/dcms/deploy/backup.sh
git pull --ff-only
npm ci --omit=dev
systemctl restart dcms
sleep 2
curl -fsS http://127.0.0.1:8080/api/health && echo " — DCMS is up"
