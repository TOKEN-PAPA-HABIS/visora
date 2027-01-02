#!/usr/bin/env bash
# Saves the production database and keeps the last 7 backups. Cron runs it every night.
# See docs/deploy.md for how to put a backup back.
set -euo pipefail
umask 077

compose="$(cd "$(dirname "$0")/.." && pwd)/docker-compose.production.yml"
folder="$HOME/backups/visora"
file="$folder/visora-$(date +%Y%m%d-%H%M%S).dump"

mkdir -p "$folder"
# Under another name until it is complete, so a failed dump never looks like a backup.
trap 'rm -f "$file.part"' EXIT
docker compose -f "$compose" exec -T postgres pg_dump -U postgres -Fc visora > "$file.part"
mv "$file.part" "$file"

# At least 7 stay, and all of the last week: several made by hand on one day do not push out older ones.
ls -1t "$folder"/visora-*.dump | tail -n +8 | xargs -r -I{} find {} -mtime +6 -delete
echo "$(date '+%F %T') saved $file ($(du -h "$file" | cut -f1))"
