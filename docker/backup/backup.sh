#!/bin/bash
# Encrypted dump of the company database. Keeps the newest 14.
set -euo pipefail
out=/backups/company-$(date +%Y%m%d-%H%M%S).dump.enc
pg_dump -Fc company | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_KEY -out "$out.part"
mv "$out.part" "$out"
ls -1t /backups/*.dump.enc | tail -n +15 | xargs -r rm --
echo "backup written: $out"
