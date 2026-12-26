#!/usr/bin/env bash
# ==============================================================================
# SPARROWX MULTI-DATABASE AUTOMATED BACKUP ENGINE
# Backs up active sovereign OVH PostgreSQL DBs and multi-DB clusters
# ==============================================================================
set -euo pipefail

INSTALL_DIR="/opt/sparrowxdbs"
for dir in "$(pwd)" "/opt/sparrowxdbs" "/opt/sparrowx"; do
  if [ -f "${dir}/docker-compose.ovh.yml" ] || [ -f "${dir}/docker-compose.standalone.yml" ]; then
    INSTALL_DIR="${dir}"
    break
  fi
done
cd "${INSTALL_DIR}" 2>/dev/null || exit 0

if [ -f "${INSTALL_DIR}/.env" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/.env" || true
fi

BACKUP_ROOT="${INSTALL_DIR}/backups"
STAMP="$(date +%Y%m%d_%H%M%S)"
DAY_DIR="${BACKUP_ROOT}/$(date +%Y-%m-%d)"
mkdir -p "${DAY_DIR}"
FAILED=0

if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
  PG_CTR="sparrowx-postgres"
  PG_USER="${POSTGRES_USER:-sparrowx}"
  PG_MAIN_DB="${POSTGRES_DB:-sparrowx_db}"
elif docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx_postgres"; then
  PG_CTR="sparrowx_postgres"
  PG_USER="${POSTGRES_USER:-postgres}"
  PG_MAIN_DB="${POSTGRES_DB:-sparrowbase}"
else
  PG_CTR=""
fi

if [ -n "${PG_CTR}" ]; then
  DATABASES=("${PG_MAIN_DB}" "sparrowbase" "sparrowx_db_studio" "sparrowx_shield" "sparrowx_files" "sparrowx_api")
  for db in "${DATABASES[@]}"; do
    exists="$(docker exec -e PGPASSWORD="${POSTGRES_PASSWORD:-}" "${PG_CTR}" psql -U "${PG_USER}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'" 2>/dev/null | tr -d '[:space:]' || true)"
    [ "${exists}" = "1" ] || continue
    OUT_FILE="${DAY_DIR}/${db}_${STAMP}.sql.gz"
    if docker exec -e PGPASSWORD="${POSTGRES_PASSWORD:-}" "${PG_CTR}" pg_dump -U "${PG_USER}" -d "${db}" --no-owner --no-acl | gzip -9 > "${OUT_FILE}"; then
      if [ -s "${OUT_FILE}" ] && gzip -t "${OUT_FILE}"; then
        chmod 600 "${OUT_FILE}"
        echo "[backup] OK ${OUT_FILE} ($(du -h "${OUT_FILE}" | cut -f1))"
      else
        echo "[backup] ERROR corrupt or empty dump: ${OUT_FILE}" >&2
        rm -f "${OUT_FILE}"
        FAILED=1
      fi
    else
      echo "[backup] ERROR pg_dump failed for database ${db}" >&2
      rm -f "${OUT_FILE}"
      FAILED=1
    fi
  done
fi

# Archive application state (/app/data: infra-servers.json, proxmox creds, WAF policies, storage)
APPDATA_OUT="${DAY_DIR}/sparrowx_appdata_${STAMP}.tar.gz"
if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app"; then
  if docker exec sparrowx-app tar -czf - -C /app data > "${APPDATA_OUT}" && [ -s "${APPDATA_OUT}" ] && gzip -t "${APPDATA_OUT}"; then
    chmod 600 "${APPDATA_OUT}"
    echo "[backup] OK ${APPDATA_OUT} ($(du -h "${APPDATA_OUT}" | cut -f1))"
  else
    echo "[backup] ERROR failed to archive sparrowx-app /app/data" >&2
    rm -f "${APPDATA_OUT}"
    FAILED=1
  fi
elif [ -d "${INSTALL_DIR}/data" ]; then
  if tar -czf "${APPDATA_OUT}" -C "${INSTALL_DIR}" data && [ -s "${APPDATA_OUT}" ] && gzip -t "${APPDATA_OUT}"; then
    chmod 600 "${APPDATA_OUT}"
    echo "[backup] OK ${APPDATA_OUT} ($(du -h "${APPDATA_OUT}" | cut -f1))"
  else
    echo "[backup] ERROR failed to archive ${INSTALL_DIR}/data" >&2
    rm -f "${APPDATA_OUT}"
    FAILED=1
  fi
fi

# Archive DKIM keys (SMTP signing continuity)
if [ -d "${INSTALL_DIR}/ovh/dkim" ]; then
  DKIM_OUT="${DAY_DIR}/ovh_dkim_${STAMP}.tar.gz"
  if tar -czf "${DKIM_OUT}" -C "${INSTALL_DIR}/ovh" dkim && [ -s "${DKIM_OUT}" ] && gzip -t "${DKIM_OUT}"; then
    chmod 600 "${DKIM_OUT}"
    echo "[backup] OK ${DKIM_OUT} ($(du -h "${DKIM_OUT}" | cut -f1))"
  else
    echo "[backup] ERROR failed to archive ovh/dkim" >&2
    rm -f "${DKIM_OUT}"
    FAILED=1
  fi
fi

# Retain backups for 14 days
find "${BACKUP_ROOT}" -maxdepth 1 -type d -mtime +14 -exec rm -rf {} + 2>/dev/null || true

if [ "${FAILED}" -ne 0 ]; then
  exit 1
fi
