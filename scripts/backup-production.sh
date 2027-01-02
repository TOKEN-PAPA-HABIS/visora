#!/usr/bin/env bash
# Saves the production database and keeps the backups of the last 7 days. Cron runs it every night.
# See docs/deploy.md for how to put a backup back.
set -euo pipefail
umask 077

compose="$(cd "$(dirname "$0")/.." && pwd)/docker-compose.production.yml"
folder="${BACKUP_DIR:-$HOME/backups/visora}"
file="$folder/visora-$(date +%Y%m%d-%H%M%S).dump"

mkdir -p "$folder"
# Under another name until it is complete, so a failed dump never looks like a backup.
trap 'rm -f "$file.part"' EXIT
docker compose -f "$compose" exec -T postgres pg_dump -U postgres -Fc visora > "$file.part"
mv "$file.part" "$file"

# Only reached after a good dump, so a broken cron job never deletes the last good one.
find "$folder" -name 'visora-*.dump' -mtime +6 -delete
echo "$(date '+%F %T') saved $file ($(du -h "$file" | cut -f1))"
