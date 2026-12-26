#!/bin/sh
# Runs once, when the PostgreSQL data directory is first created (docker-entrypoint-initdb.d).
# Creates the two runtime roles the API connects as (docs/design/03 §1.3):
#   ims_app       tenant requests; subject to row-level security
#   ims_platform  Super Admin, provisioning, jobs; BYPASSRLS
# POSTGRES_USER (ims_owner) owns the schema and runs the migrations. The migration grants table privileges.
set -eu

: "${APP_DB_PASSWORD:?set APP_DB_PASSWORD}"
: "${PLATFORM_DB_PASSWORD:?set PLATFORM_DB_PASSWORD}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$APP_DB_PASSWORD" -v platform_pw="$PLATFORM_DB_PASSWORD" <<'SQL'
CREATE ROLE ims_app LOGIN PASSWORD :'app_pw';
CREATE ROLE ims_platform LOGIN BYPASSRLS PASSWORD :'platform_pw';
GRANT CONNECT ON DATABASE inventory TO ims_app, ims_platform;
SQL
