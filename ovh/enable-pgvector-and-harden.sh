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
APP_ENV_FILE="/etc/sparrowx/app.env"
LOCAL_ENV_FILE="${INSTALL_DIR}/.env"

# Load existing env files for Docker Compose interpolation
set -a
[ -f "${LOCAL_ENV_FILE}" ] && source "${LOCAL_ENV_FILE}" 2>/dev/null || true
[ -f "${APP_ENV_FILE}" ] && source "${APP_ENV_FILE}" 2>/dev/null || true
set +a

# Auto-recover live POSTGRES_PASSWORD & SPARROWX_JWT_SECRET from running containers so we never break existing data/sessions
if [ -z "${POSTGRES_PASSWORD:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-postgres"; then
  POSTGRES_PASSWORD="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-postgres 2>/dev/null | awk -F= '/^POSTGRES_PASSWORD=/{sub(/^[^=]+=/,""); print; exit}' | tr -d '\r')"
fi
if [ -z "${POSTGRES_USER:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-postgres"; then
  POSTGRES_USER="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-postgres 2>/dev/null | awk -F= '/^POSTGRES_USER=/{sub(/^[^=]+=/,""); print; exit}' | tr -d '\r')"
fi
if [ -z "${POSTGRES_DB:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-postgres"; then
  POSTGRES_DB="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-postgres 2>/dev/null | awk -F= '/^POSTGRES_DB=/{sub(/^[^=]+=/,""); print; exit}' | tr -d '\r')"
fi
if [ -z "${SPARROWX_JWT_SECRET:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-app"; then
  SPARROWX_JWT_SECRET="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-app 2>/dev/null | awk -F= '/^SPARROWX_JWT_SECRET=/{sub(/^[^=]+=/,""); print; exit}' | tr -d '\r')"
fi
if [ -z "${SPARROWX_JWT_SECRET:-}" ]; then
  SPARROWX_JWT_SECRET="$(openssl rand -hex 32)"
fi

export POSTGRES_USER="${POSTGRES_USER:-sparrowx}"
export POSTGRES_DB="${POSTGRES_DB:-sparrowx_db}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-}"
export SPARROWX_JWT_SECRET="${SPARROWX_JWT_SECRET}"
export SPARROWX_MASTER_SSO_SECRET="${SPARROWX_MASTER_SSO_SECRET:-${SPARROWX_JWT_SECRET}}"

# Preserve the existing Compose project name so Docker reuses the exact sparrowx_pgdata volume
if [ -z "${COMPOSE_PROJECT_NAME:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-postgres"; then
  _proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' sparrowx-postgres 2>/dev/null || true)"
  [ -n "${_proj}" ] && export COMPOSE_PROJECT_NAME="${_proj}"
fi

PG_USER="${POSTGRES_USER}"
PG_DB="${POSTGRES_DB}"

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
