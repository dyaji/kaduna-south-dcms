#!/usr/bin/env bash
# Consistent hot backup of the SQLite database plus the photo folder. Keeps 14 days.
# Copy /var/backups/dcms off the server too (encrypted): it holds supporters' personal data.
set -euo pipefail
DB="${DCMS_DB:-/var/lib/dcms/dcms.db}"
UPLOADS="${DCMS_UPLOADS:-$(dirname "$DB")/uploads}"
OUT="${DCMS_BACKUP_DIR:-/var/backups/dcms}"
STAMP="$(date -u +%Y%m%d-%H%M)"
mkdir -p "$OUT"
umask 077
sqlite3 "$DB" ".backup '$OUT/dcms-$STAMP.db'"
sqlite3 "$OUT/dcms-$STAMP.db" "PRAGMA integrity_check;" | grep -qx ok
gzip -f "$OUT/dcms-$STAMP.db"
if [ -d "$UPLOADS" ]; then tar -C "$(dirname "$UPLOADS")" -czf "$OUT/uploads-$STAMP.tar.gz" "$(basename "$UPLOADS")"; fi
find "$OUT" -name 'dcms-*.db.gz' -mtime +14 -delete
find "$OUT" -name 'uploads-*.tar.gz' -mtime +14 -delete
echo "backup ok: $OUT/dcms-$STAMP.db.gz"
