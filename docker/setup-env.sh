#!/usr/bin/env bash
# Adds any missing CO_* secrets to .env. Never prints or changes existing values.
set -euo pipefail
cd "$(dirname "$0")/.."
touch .env
[ -z "$(tail -c1 .env)" ] || echo >> .env
add() { grep -q "^$1=" .env || { echo "$1=$2" >> .env; echo "added $1"; }; }
rand() { openssl rand -hex 32; }
add CO_APP_KEY "base64:$(openssl rand -base64 32)"
for k in CO_HELPER_TOKEN CO_DB_PASSWORD CO_PG_SUPER_PASSWORD CO_REDIS_PASSWORD CO_RUNNER_TOKEN CO_BACKUP_KEY; do add "$k" "$(rand)"; done
