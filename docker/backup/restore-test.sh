#!/bin/bash
# Restores the newest backup into a scratch database and counts the tables.
set -euo pipefail
file=$(ls -1t /backups/*.dump.enc | head -1)
dropdb --if-exists restore_test
createdb restore_test
trap 'dropdb --if-exists restore_test' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_KEY -in "$file" | pg_restore --exit-on-error -d restore_test
for t in workspaces users tasks runs; do
  # assigned first, so a missing table fails the script
  n=$(psql -d restore_test -v ON_ERROR_STOP=1 -tAc "select count(*) from $t")
  echo "$t: $n rows"
done
echo "restore ok: $file"
