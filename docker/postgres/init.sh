#!/bin/bash
set -euo pipefail
psql -v ON_ERROR_STOP=1 -U postgres -v pw="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE company_app LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE company OWNER company_app;
CREATE DATABASE company_test OWNER company_app;
SQL
for db in company company_test; do
  psql -v ON_ERROR_STOP=1 -U postgres -d "$db" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS vector;'
done
