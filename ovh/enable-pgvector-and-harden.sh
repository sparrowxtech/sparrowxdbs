#!/usr/bin/env bash
# ==============================================================================
# SparrowX Production Readiness Activator (pgvector + Redis + Self-Hosted SMTP + RLS)
# Idempotent and safe: preserves all existing PostgreSQL data & volumes.
# ==============================================================================
set -euo pipefail

INSTALL_DIR="/opt/sparrowxdbs"
[ -d "${INSTALL_DIR}" ] || INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${INSTALL_DIR}"

COMPOSE_FILE="${INSTALL_DIR}/docker-compose.ovh.yml"
PG_USER="${POSTGRES_USER:-sparrowx}"
PG_DB="${POSTGRES_DB:-sparrowx_db}"

if [ -f "${INSTALL_DIR}/.env" ]; then
  _u="$(awk -F= '/^POSTGRES_USER=/{print $2; exit}' "${INSTALL_DIR}/.env" | tr -d "\"'\r")"
  _d="$(awk -F= '/^POSTGRES_DB=/{print $2; exit}' "${INSTALL_DIR}/.env" | tr -d "\"'\r")"
  [ -n "${_u}" ] && PG_USER="${_u}"
  [ -n "${_d}" ] && PG_DB="${_d}"
fi

echo "==> [1/4] Enabling SparrowX DB Vector Engine (pgvector)"
if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-postgres"; then
  echo "    Detected Docker PostgreSQL (sparrowx-postgres). Building Alpine pgvector image..."
  docker compose -f "${COMPOSE_FILE}" build postgres
  docker compose -f "${COMPOSE_FILE}" up -d postgres redis smtp
  echo "    Waiting for sparrowx-postgres to accept connections..."
  for i in $(seq 1 30); do
    if docker exec sparrowx-postgres pg_isready -U "${PG_USER}" -d "${PG_DB}" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done

  echo "    Enabling pgvector & pgcrypto on ${PG_DB} and all tenant databases (spx_db_*)..."
  docker exec -u postgres sparrowx-postgres psql -U "${PG_USER}" -d "${PG_DB}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;" || \
    docker exec -u postgres sparrowx-postgres psql -d "${PG_DB}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;"

  TENANT_DBS="$(docker exec -u postgres sparrowx-postgres psql -U "${PG_USER}" -d "${PG_DB}" -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'spx_db_%';" 2>/dev/null || true)"
  for tdb in ${TENANT_DBS}; do
    echo "      -> Enabling vector on ${tdb}"
    docker exec -u postgres sparrowx-postgres psql -U "${PG_USER}" -d "${tdb}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;" || true
  done

  if [ -f "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" ]; then
    echo "==> [2/4] Applying PostgREST RLS & role hardening migration"
    docker exec -i sparrowx-postgres psql -U "${PG_USER}" -d "${PG_DB}" < "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" || true
  fi
elif command -v psql >/dev/null 2>&1; then
  echo "    Detected host PostgreSQL 16. Installing postgresql-16-pgvector via apt..."
  apt-get update -qq && apt-get install -y -qq postgresql-16-pgvector
  systemctl restart postgresql || true
  sudo -u postgres psql -d "${PG_DB}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;" || true
  TENANT_DBS="$(sudo -u postgres psql -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'spx_db_%';" 2>/dev/null || true)"
  for tdb in ${TENANT_DBS}; do
    echo "      -> Enabling vector on ${tdb}"
    sudo -u postgres psql -d "${tdb}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;" || true
  done
  if [ -f "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" ]; then
    echo "==> [2/4] Applying PostgREST RLS & role hardening migration"
    sudo -u postgres psql -d "${PG_DB}" -f "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" || true
  fi
fi

echo "==> [3/4] Rebuilding & restarting SparrowX application with updated /etc/sparrowx/app.env"
docker compose -f "${COMPOSE_FILE}" build sparrowx
docker compose -f "${COMPOSE_FILE}" up -d sparrowx postgrest smtp redis nginx

echo "==> [4/4] Verifying live SparrowX config status"
sleep 4
curl -fsS http://127.0.0.1:3000/api/system/config-status || true
echo ""
echo "Done! Refresh db.sparrowx.net, sec.sparrowx.net, and infra.sparrowx.net."
