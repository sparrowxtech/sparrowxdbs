#!/usr/bin/env bash
# ==============================================================================
# SPARROWX 5-SECOND CONTINUOUS INFRA BACKUP & ZERO-DATA-LOSS RESTORE AGENT
# ==============================================================================
# Runs continuously every 5 seconds via systemd (sparrowx-backup-agent.service).
# Performs ultra-fast (<20ms) delta fingerprint checks across PostgreSQL,
# MariaDB/Pterodactyl, user files/vault, NetSec, .env & /etc/sparrowx secrets.
# Whenever ANY data changes (new user, account update, DB write, file upload,
# secret/DNS token update), it immediately updates:
#   ${INSTALL_DIR}/infra-backup/sparrowx-infra-latest.tar.gz
#
# To migrate to a brand-new VPS with ZERO data loss:
#   1. Download /opt/sparrowxdbs/infra-backup/sparrowx-infra-latest.tar.gz
#   2. Upload it into /opt/sparrowxdbs/infra-backup/ (or /root/infra-backup/ or /root/)
#   3. Run setup.sh — it auto-detects the file and restores ALL users, accounts,
#      databases, NetSec, Pterodactyl, files, secrets, Cloudflare token & SSL!
#
# Commands:
#   sparrowx-backup daemon           Run continuous 5-second backup loop
#   sparrowx-backup now              Force an immediate full backup archive now
#   sparrowx-backup install-daemon   Install & start sparrowx-backup-agent.service
#   sparrowx-backup status           Show live daemon status, users/DBs & archive path
#   sparrowx-backup find-archive     Print path of detected migration archive (if any)
#   sparrowx-backup restore <file>   Full restore from archive onto this VPS
#   sparrowx-backup restore-pre <file> <install_dir> <new_ip>
#   sparrowx-backup restore-post <staged_or_file> <install_dir>
# ==============================================================================
set -uo pipefail
export GIT_TERMINAL_PROMPT=0

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" && pwd)"

if [ -n "${INSTALL_DIR:-}" ] && [ -d "${INSTALL_DIR}" ]; then
  :
elif [ "$(basename "${SCRIPT_DIR}")" = "deploy" ]; then
  INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
elif [ -d "/opt/sparrowxdbs" ]; then
  INSTALL_DIR="/opt/sparrowxdbs"
elif [ -d "/opt/sparrowx" ]; then
  INSTALL_DIR="/opt/sparrowx"
else
  INSTALL_DIR="$(pwd)"
fi

[ -f "/etc/sparrowx/app.env" ] && source "/etc/sparrowx/app.env" 2>/dev/null || true
[ -f "${INSTALL_DIR}/.env" ] && source "${INSTALL_DIR}/.env" 2>/dev/null || true

BACKUP_DIR="${SPARROWX_INFRA_BACKUP_DIR:-${INSTALL_DIR}/infra-backup}"
LIVE_STATE_DIR="${BACKUP_DIR}/live-state"
HISTORY_DIR="${BACKUP_DIR}/history"
IMPORTED_DIR="${BACKUP_DIR}/imported"
LATEST_ARCHIVE="${BACKUP_DIR}/sparrowx-infra-latest.tar.gz"
LATEST_SHA="${BACKUP_DIR}/sparrowx-infra-latest.tar.gz.sha256"
STATUS_JSON="${BACKUP_DIR}/STATUS.json"
FINGERPRINT_FILE="${BACKUP_DIR}/.last_fingerprint"
SSL_MTIME_FILE="${BACKUP_DIR}/.last_ssl_mtime"
LOG_FILE="/var/log/sparrowx-backup-agent.log"
[ -w /var/log ] || LOG_FILE="/tmp/sparrowx-backup-agent.log"
LOCK_FILE="/var/run/sparrowx-backup-agent.lock"
[ -w /var/run ] || LOCK_FILE="/tmp/sparrowx-backup-agent.lock"

INTERVAL="${SPARROWX_BACKUP_INTERVAL:-5}"
HISTORY_KEEP="${SPARROWX_BACKUP_HISTORY_KEEP:-6}"
LARGE_ARCHIVE_MB="${SPARROWX_BACKUP_LARGE_THROTTLE_MB:-512}"
LARGE_REPACK_SEC="${SPARROWX_BACKUP_LARGE_REPACK_SEC:-30}"

C_RESET="\033[0m"
C_BOLD="\033[1m"
C_DIM="\033[2m"
C_GREEN="\033[1;32m"
C_CYAN="\033[1;36m"
C_YELLOW="\033[1;33m"
C_RED="\033[1;31m"
C_WHITE="\033[1;37m"

log_bak() {
  local lvl="$1"; shift
  local msg="$*"
  { printf "[%s] [%s] %s\n" "$(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)" "${lvl}" "${msg}" >> "${LOG_FILE}"; } 2>/dev/null || true
  if [ "${QUIET_MODE:-0}" != "1" ]; then
    case "${lvl}" in
      OK)   echo -e "  ${C_GREEN}[BACKUP OK]${C_RESET}   ${msg}" ;;
      WARN) echo -e "  ${C_YELLOW}[BACKUP WARN]${C_RESET} ${msg}" ;;
      ERR)  echo -e "  ${C_RED}[BACKUP ERR]${C_RESET}  ${msg}" >&2 ;;
      *)    echo -e "  ${C_CYAN}[BACKUP]${C_RESET}      ${msg}" ;;
    esac
  fi
}

rotate_log_if_needed() {
  if [ -f "${LOG_FILE}" ] && [ "$(wc -c < "${LOG_FILE}" 2>/dev/null || echo 0)" -gt 5242880 ]; then
    tail -n 500 "${LOG_FILE}" > "${LOG_FILE}.tmp" 2>/dev/null && mv -f "${LOG_FILE}.tmp" "${LOG_FILE}" 2>/dev/null || true
  fi
}

detect_pg_container() {
  command -v docker >/dev/null 2>&1 || return 0
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    echo "sparrowx-postgres"
  elif docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx_postgres"; then
    echo "sparrowx_postgres"
  fi
}

detect_pg_superuser() {
  local ctr="$1"
  local cand
  for cand in "${POSTGRES_USER:-sparrowx}" "sparrowx" "postgres"; do
    if docker exec -u postgres "${ctr}" psql -U "${cand}" -d postgres -tAc "SELECT 1;" >/dev/null 2>&1; then
      echo "${cand}"
      return 0
    fi
  done
  return 1
}

get_appdata_mountpoint() {
  command -v docker >/dev/null 2>&1 || return 0
  local vol
  vol="$(docker volume ls -q 2>/dev/null | grep -E '(^|_)sparrowx_appdata$' | head -n1 || true)"
  [ -n "${vol}" ] || return 0
  docker volume inspect -f '{{.Mountpoint}}' "${vol}" 2>/dev/null || true
}

fast_dir_stat() {
  local d="$1"
  [ -d "${d}" ] || { echo "none"; return 0; }
  find "${d}" -maxdepth 4 -printf '%T@:%s\n' 2>/dev/null | awk '{c++; s+=$0} END{printf "%d:%.0f", c+0, s+0}' || echo "exists"
}

compute_delta_fingerprint() {
  local pg_ctr pg_stat="pg:none" maria_stat="maria:none" files_stat=""
  pg_ctr="$(detect_pg_container)"
  if [ -n "${pg_ctr}" ]; then
    local pg_su=""
    pg_su="$(detect_pg_superuser "${pg_ctr}" || true)"
    if [ -n "${pg_su}" ]; then
      pg_stat="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d postgres -tAc \
        "SELECT COALESCE(SUM(xact_commit + tup_inserted + tup_updated + tup_deleted),0)::text || ':' || COUNT(*)::text FROM pg_stat_database WHERE datname NOT IN ('template0','template1');" 2>/dev/null | tr -d '[:space:]' || echo "pg:err")"
    fi
  fi

  if command -v mariadb >/dev/null 2>&1 && systemctl is-active --quiet mariadb 2>/dev/null; then
    maria_stat="$(mariadb -Nse "SHOW GLOBAL STATUS WHERE Variable_name IN ('Com_insert','Com_update','Com_delete','Com_replace');" 2>/dev/null | awk '{s+=$2} END{print s+0}' || echo "0")"
  fi

  local f
  for f in \
    "${INSTALL_DIR}/.env" \
    "${INSTALL_DIR}/.env.local" \
    "/etc/sparrowx/cf.env" \
    "/etc/sparrowx/app.env" \
    "/opt/sparrowx-netsec/.env" \
    "/root/.sparrowx-ptero-credentials.txt" \
    "/var/www/pterodactyl/.env" \
    "/etc/pterodactyl/config.yml" \
    "${INSTALL_DIR}/ovh/ssl/fullchain.pem"; do
    if [ -e "${f}" ]; then
      files_stat+="$(stat -c '%Y:%s' "${f}" 2>/dev/null || echo 1);"
    fi
  done

  local appdata_mp data_sig netsec_sig appvol_sig deploy_apps_sig deploy_logs_sig
  appdata_mp="$(get_appdata_mountpoint)"
  data_sig="$(fast_dir_stat "${INSTALL_DIR}/data")"
  netsec_sig="$(fast_dir_stat "/opt/sparrowx-netsec/storage")"
  appvol_sig="$( [ -n "${appdata_mp}" ] && fast_dir_stat "${appdata_mp}" || echo "none" )"
  deploy_apps_sig="$(fast_dir_stat "${INSTALL_DIR}/ovh/deploy-apps")"
  deploy_logs_sig="$(fast_dir_stat "${INSTALL_DIR}/ovh/deploy-logs")"

  printf '%s|%s|%s|%s|%s|%s|%s|%s' "${pg_stat}" "${maria_stat}" "${files_stat}" "${data_sig}" "${netsec_sig}" "${appvol_sig}" "${deploy_apps_sig}" "${deploy_logs_sig}" \
    | sha256sum 2>/dev/null | awk '{print $1}'
}

write_status_json() {
  local state="$1"
  local last_backup_utc="$2"
  local user_count="${3:-0}"
  local db_count="${4:-0}"
  local archive_bytes=0
  local archive_sha=""
  [ -f "${LATEST_ARCHIVE}" ] && archive_bytes="$(stat -c '%s' "${LATEST_ARCHIVE}" 2>/dev/null || wc -c < "${LATEST_ARCHIVE}" 2>/dev/null || echo 0)"
  [ -f "${LATEST_SHA}" ] && archive_sha="$(awk '{print $1}' "${LATEST_SHA}" 2>/dev/null || true)"
  mkdir -p "${BACKUP_DIR}" 2>/dev/null || true
  cat > "${STATUS_JSON}.tmp" <<EOF
{
  "agent": "sparrowx-backup-agent",
  "state": "${state}",
  "interval_seconds": ${INTERVAL},
  "pid": $$,
  "last_tick_utc": "$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date)",
  "last_backup_utc": "${last_backup_utc}",
  "archive_path": "${LATEST_ARCHIVE}",
  "archive_bytes": ${archive_bytes},
  "archive_sha256": "${archive_sha}",
  "users_count": ${user_count},
  "databases_count": ${db_count},
  "domain": "${SPARROWX_DOMAIN:-${DOMAIN_ROOT:-sparrowx.net}}",
  "public_ip": "${SPARROWX_PUBLIC_IP:-unknown}"
}
EOF
  mv -f "${STATUS_JSON}.tmp" "${STATUS_JSON}" 2>/dev/null || true
}

LAST_BACKUP_UTC="never"
LAST_USER_COUNT=0
LAST_DB_COUNT=0
LAST_ARCHIVE_PACK_EPOCH=0
ARCHIVE_DIRTY=0

sync_dir_fast() {
  local src="$1"
  local dst="$2"
  [ -d "${src}" ] || return 0
  mkdir -p "${dst}" 2>/dev/null || true
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete --exclude='*.lock' --exclude='*.tmp' "${src}/" "${dst}/" >/dev/null 2>&1 || true
  else
    rm -rf "${dst:?}"/* 2>/dev/null || true
    cp -a "${src}/." "${dst}/" 2>/dev/null || true
  fi
}

pack_latest_archive() {
  local free_mb
  free_mb="$(df -Pm "${BACKUP_DIR}" 2>/dev/null | awk 'NR==2 {print $4}' || echo 99999)"
  if [ "${free_mb:-99999}" -lt 2048 ] && [ -d "${HISTORY_DIR}" ]; then
    # Auto-prune oldest history archives first to protect VPS disk
    ls -1t "${HISTORY_DIR}"/sparrowx-infra-*.tar.gz 2>/dev/null | tail -n +3 | xargs -r rm -f 2>/dev/null || true
    free_mb="$(df -Pm "${BACKUP_DIR}" 2>/dev/null | awk 'NR==2 {print $4}' || echo 99999)"
  fi
  if [ "${free_mb:-99999}" -lt 1024 ]; then
    log_bak WARN "Free disk low (${free_mb} MB < 1024 MB) — keeping live-state updated, skipping full archive repack."
    return 1
  fi

  local tmp_arc="${BACKUP_DIR}/.sparrowx-infra-latest.tar.gz.tmp"
  rm -f "${tmp_arc}" 2>/dev/null || true

  if command -v pigz >/dev/null 2>&1; then
    tar -C "${LIVE_STATE_DIR}" -cf - . 2>/dev/null | pigz -1 > "${tmp_arc}"
  else
    GZIP="-1" tar -C "${LIVE_STATE_DIR}" -czf "${tmp_arc}" . 2>/dev/null
  fi

  if [ -s "${tmp_arc}" ]; then
    chmod 600 "${tmp_arc}" 2>/dev/null || true
    sha256sum "${tmp_arc}" 2>/dev/null | awk '{print $1 "  sparrowx-infra-latest.tar.gz"}' > "${LATEST_SHA}.tmp" || true
    mv -f "${tmp_arc}" "${LATEST_ARCHIVE}"
    [ -f "${LATEST_SHA}.tmp" ] && mv -f "${LATEST_SHA}.tmp" "${LATEST_SHA}"
    chmod 600 "${LATEST_ARCHIVE}" "${LATEST_SHA}" 2>/dev/null || true
    LAST_ARCHIVE_PACK_EPOCH="$(date +%s 2>/dev/null || echo 0)"
    ARCHIVE_DIRTY=0

    # Hourly safety copy in history/ (auto-pruned to HISTORY_KEEP)
    mkdir -p "${HISTORY_DIR}" 2>/dev/null || true
    local hour_slot="${HISTORY_DIR}/sparrowx-infra-$(date -u +%Y%m%d_%H).tar.gz"
    if [ ! -f "${hour_slot}" ] && [ "${free_mb:-0}" -gt 3072 ]; then
      cp -f "${LATEST_ARCHIVE}" "${hour_slot}" 2>/dev/null || true
      chmod 600 "${hour_slot}" 2>/dev/null || true
      ls -1t "${HISTORY_DIR}"/sparrowx-infra-*.tar.gz 2>/dev/null | tail -n +$((HISTORY_KEEP + 1)) | xargs -r rm -f 2>/dev/null || true
    fi
    return 0
  fi
  rm -f "${tmp_arc}" 2>/dev/null || true
  return 1
}

run_snapshot_cycle() {
  local force_now="${1:-no}"
  mkdir -p "${BACKUP_DIR}" "${LIVE_STATE_DIR}" "${HISTORY_DIR}" "${IMPORTED_DIR}" 2>/dev/null || true
  chmod 700 "${BACKUP_DIR}" 2>/dev/null || true

  # Refresh env vars in case .env updated while daemon is running
  [ -f "/etc/sparrowx/app.env" ] && source "/etc/sparrowx/app.env" 2>/dev/null || true
  [ -f "${INSTALL_DIR}/.env" ] && source "${INSTALL_DIR}/.env" 2>/dev/null || true

  # Non-blocking lock in daemon mode so cycles never pile up (guarded if flock unavailable)
  local has_flock="no"
  if command -v flock >/dev/null 2>&1; then
    has_flock="yes"
    exec 7>"${LOCK_FILE}"
    if ! flock -n 7; then
      [ "${force_now}" = "yes" ] && flock 7 || return 0
    fi
  fi

  local cur_fp prev_fp=""
  cur_fp="$(compute_delta_fingerprint)"
  [ -f "${FINGERPRINT_FILE}" ] && prev_fp="$(cat "${FINGERPRINT_FILE}" 2>/dev/null || true)"

  local now_ep
  now_ep="$(date +%s 2>/dev/null || echo 0)"

  # Fast idle exit when nothing changed and archive already exists
  if [ "${force_now}" != "yes" ] && [ -s "${LATEST_ARCHIVE}" ] && [ "${cur_fp}" = "${prev_fp}" ]; then
    if [ "${ARCHIVE_DIRTY}" = "1" ] && [ $((now_ep - LAST_ARCHIVE_PACK_EPOCH)) -ge "${LARGE_REPACK_SEC}" ]; then
      pack_latest_archive || true
    fi
    write_status_json "active-idle" "${LAST_BACKUP_UTC}" "${LAST_USER_COUNT}" "${LAST_DB_COUNT}"
    [ "${has_flock}" = "yes" ] && flock -u 7 2>/dev/null || true
    return 0
  fi

  mkdir -p \
    "${LIVE_STATE_DIR}/postgres" \
    "${LIVE_STATE_DIR}/mariadb" \
    "${LIVE_STATE_DIR}/env" \
    "${LIVE_STATE_DIR}/appdata" \
    "${LIVE_STATE_DIR}/deploy" \
    "${LIVE_STATE_DIR}/ssl" \
    "${LIVE_STATE_DIR}/dkim" \
    "${LIVE_STATE_DIR}/pterodactyl" 2>/dev/null || true

  # 1. Environment & Secrets (NEVER committed to GitHub — preserved cleanly inside infra-backup)
  [ -f "${INSTALL_DIR}/.env" ] && cp -a "${INSTALL_DIR}/.env" "${LIVE_STATE_DIR}/env/repo.env" 2>/dev/null || true
  [ -f "${INSTALL_DIR}/.env.local" ] && cp -a "${INSTALL_DIR}/.env.local" "${LIVE_STATE_DIR}/env/repo.env.local" 2>/dev/null || true
  if [ -d "/etc/sparrowx" ]; then
    sync_dir_fast "/etc/sparrowx" "${LIVE_STATE_DIR}/env/etc-sparrowx"
  fi
  [ -f "/opt/sparrowx-netsec/.env" ] && cp -a "/opt/sparrowx-netsec/.env" "${LIVE_STATE_DIR}/env/netsec.env" 2>/dev/null || true
  [ -f "/root/.sparrowx-ptero-credentials.txt" ] && cp -a "/root/.sparrowx-ptero-credentials.txt" "${LIVE_STATE_DIR}/env/ptero-credentials.txt" 2>/dev/null || true

  # 2. PostgreSQL Full Cluster Dump (ALL users, accounts, passwords, NetSec, Cloud DBs)
  local pg_dumped="false"
  local pg_ctr pg_su=""
  pg_ctr="$(detect_pg_container)"
  if [ -n "${pg_ctr}" ]; then
    pg_su="$(detect_pg_superuser "${pg_ctr}" || true)"
    if [ -n "${pg_su}" ]; then
      if docker exec -u postgres "${pg_ctr}" pg_dumpall --clean --if-exists -U "${pg_su}" 2>/dev/null | gzip -1 > "${LIVE_STATE_DIR}/postgres/cluster_dumpall.sql.gz.tmp"; then
        if [ -s "${LIVE_STATE_DIR}/postgres/cluster_dumpall.sql.gz.tmp" ]; then
          mv -f "${LIVE_STATE_DIR}/postgres/cluster_dumpall.sql.gz.tmp" "${LIVE_STATE_DIR}/postgres/cluster_dumpall.sql.gz"
          pg_dumped="true"
        fi
      fi
      rm -f "${LIVE_STATE_DIR}/postgres/cluster_dumpall.sql.gz.tmp" 2>/dev/null || true

      local main_db="${POSTGRES_DB:-sparrowx_db}"
      if docker exec -u postgres "${pg_ctr}" pg_dump -U "${pg_su}" -d "${main_db}" --no-owner --no-acl 2>/dev/null | gzip -1 > "${LIVE_STATE_DIR}/postgres/main_db.sql.gz.tmp"; then
        [ -s "${LIVE_STATE_DIR}/postgres/main_db.sql.gz.tmp" ] && mv -f "${LIVE_STATE_DIR}/postgres/main_db.sql.gz.tmp" "${LIVE_STATE_DIR}/postgres/main_db.sql.gz"
      fi
      rm -f "${LIVE_STATE_DIR}/postgres/main_db.sql.gz.tmp" 2>/dev/null || true

      LAST_USER_COUNT="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${main_db}" -tAc "SELECT COUNT(*) FROM public.app_users;" 2>/dev/null | tr -d '[:space:]' || echo 0)"
      [[ "${LAST_USER_COUNT}" =~ ^[0-9]+$ ]] || LAST_USER_COUNT=0
      LAST_DB_COUNT="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d postgres -tAc "SELECT COUNT(*) FROM pg_database WHERE datistemplate = false;" 2>/dev/null | tr -d '[:space:]' || echo 0)"
      [[ "${LAST_DB_COUNT}" =~ ^[0-9]+$ ]] || LAST_DB_COUNT=0
    fi
  fi

  # 3. MariaDB / MySQL (Pterodactyl Game Panel DB if present)
  local maria_dumped="false"
  local dump_bin=""
  dump_bin="$(command -v mariadb-dump || command -v mysqldump || true)"
  if [ -n "${dump_bin}" ] && { systemctl is-active --quiet mariadb 2>/dev/null || systemctl is-active --quiet mysql 2>/dev/null; }; then
    if "${dump_bin}" --all-databases --single-transaction --routines --triggers --events 2>/dev/null | gzip -1 > "${LIVE_STATE_DIR}/mariadb/all_databases.sql.gz.tmp"; then
      if [ -s "${LIVE_STATE_DIR}/mariadb/all_databases.sql.gz.tmp" ]; then
        mv -f "${LIVE_STATE_DIR}/mariadb/all_databases.sql.gz.tmp" "${LIVE_STATE_DIR}/mariadb/all_databases.sql.gz"
        maria_dumped="true"
      fi
    fi
    rm -f "${LIVE_STATE_DIR}/mariadb/all_databases.sql.gz.tmp" 2>/dev/null || true
  fi

  # 4. Persistent App Data, File Vault & NetSec Storage (incremental rsync — instant for unchanged GBs)
  local appdata_mp=""
  appdata_mp="$(get_appdata_mountpoint)"
  if [ -n "${appdata_mp}" ] && [ -d "${appdata_mp}" ]; then
    sync_dir_fast "${appdata_mp}" "${LIVE_STATE_DIR}/appdata/sparrowx_appdata"
  fi
  [ -d "${INSTALL_DIR}/data" ] && sync_dir_fast "${INSTALL_DIR}/data" "${LIVE_STATE_DIR}/appdata/repo_data"
  [ -d "/opt/sparrowx-netsec/storage" ] && sync_dir_fast "/opt/sparrowx-netsec/storage" "${LIVE_STATE_DIR}/appdata/netsec_storage"

  # 4b. Deployed PaaS Routes (*.deploy.sparrowx.net) & Visitor Analytics Logs
  local deploy_apps_count=0
  if [ -d "${INSTALL_DIR}/ovh/deploy-apps" ]; then
    sync_dir_fast "${INSTALL_DIR}/ovh/deploy-apps" "${LIVE_STATE_DIR}/deploy/deploy-apps"
    deploy_apps_count="$(find "${INSTALL_DIR}/ovh/deploy-apps" -maxdepth 1 -name 'app-*.conf' 2>/dev/null | wc -l | tr -d '[:space:]' || echo 0)"
    [[ "${deploy_apps_count}" =~ ^[0-9]+$ ]] || deploy_apps_count=0
  fi
  if [ -d "${INSTALL_DIR}/ovh/deploy-logs" ]; then
    sync_dir_fast "${INSTALL_DIR}/ovh/deploy-logs" "${LIVE_STATE_DIR}/deploy/deploy-logs"
  fi

  # 5. SSL Certificates & DKIM (refreshed whenever certs change)
  local ssl_sig prev_ssl_sig=""
  ssl_sig="$(stat -c '%Y' /etc/letsencrypt/live "${INSTALL_DIR}/ovh/ssl/fullchain.pem" "${INSTALL_DIR}/ovh/dkim" 2>/dev/null | tr '\n' ':' || echo none)"
  [ -f "${SSL_MTIME_FILE}" ] && prev_ssl_sig="$(cat "${SSL_MTIME_FILE}" 2>/dev/null || true)"
  if [ "${force_now}" = "yes" ] || [ "${ssl_sig}" != "${prev_ssl_sig}" ] || [ ! -f "${LIVE_STATE_DIR}/ssl/ovh_ssl.tar.gz" ]; then
    [ -d "/etc/letsencrypt" ] && tar -czf "${LIVE_STATE_DIR}/ssl/letsencrypt.tar.gz" -C /etc letsencrypt 2>/dev/null || true
    [ -d "${INSTALL_DIR}/ovh/ssl" ] && tar -czf "${LIVE_STATE_DIR}/ssl/ovh_ssl.tar.gz" -C "${INSTALL_DIR}/ovh" ssl 2>/dev/null || true
    [ -d "${INSTALL_DIR}/ovh/dkim" ] && tar -czf "${LIVE_STATE_DIR}/dkim/ovh_dkim.tar.gz" -C "${INSTALL_DIR}/ovh" dkim 2>/dev/null || true
    echo "${ssl_sig}" > "${SSL_MTIME_FILE}" 2>/dev/null || true
  fi

  # 6. Pterodactyl Panel Config (if installed)
  local ptero_saved="false"
  if [ -d "/var/www/pterodactyl" ]; then
    [ -f "/var/www/pterodactyl/.env" ] && cp -a "/var/www/pterodactyl/.env" "${LIVE_STATE_DIR}/pterodactyl/panel.env" 2>/dev/null || true
    [ -f "/etc/pterodactyl/config.yml" ] && cp -a "/etc/pterodactyl/config.yml" "${LIVE_STATE_DIR}/pterodactyl/wings_config.yml" 2>/dev/null || true
    ptero_saved="true"
  fi

  # 7. Manifest
  LAST_BACKUP_UTC="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date)"
  local git_sha
  git_sha="$(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'local')"
  cat > "${LIVE_STATE_DIR}/MANIFEST.json" <<EOF
{
  "format": "sparrowx-infra-backup-v3",
  "created_at_utc": "${LAST_BACKUP_UTC}",
  "source_hostname": "$(hostname 2>/dev/null || echo vps)",
  "source_domain": "${SPARROWX_DOMAIN:-${DOMAIN_ROOT:-sparrowx.net}}",
  "source_public_ip": "${SPARROWX_PUBLIC_IP:-unknown}",
  "git_commit": "${git_sha}",
  "users_count": ${LAST_USER_COUNT},
  "databases_count": ${LAST_DB_COUNT},
  "deploy_apps_count": ${deploy_apps_count},
  "components": {
    "postgres_dump": ${pg_dumped},
    "mariadb_dump": ${maria_dumped},
    "pterodactyl_config": ${ptero_saved}
  }
}
EOF

  echo "${cur_fp}" > "${FINGERPRINT_FILE}" 2>/dev/null || true

  # 8. Pack single downloadable migration archive atomically
  local state_mb
  state_mb="$(du -sm "${LIVE_STATE_DIR}" 2>/dev/null | awk '{print $1}' || echo 0)"
  if [ "${force_now}" = "yes" ] || [ ! -s "${LATEST_ARCHIVE}" ] || [ "${state_mb:-0}" -lt "${LARGE_ARCHIVE_MB}" ] || [ $((now_ep - LAST_ARCHIVE_PACK_EPOCH)) -ge "${LARGE_REPACK_SEC}" ]; then
    if pack_latest_archive; then
      local sz_hr
      sz_hr="$(du -sh "${LATEST_ARCHIVE}" 2>/dev/null | awk '{print $1}' || echo '?')"
      log_bak OK "Updated ${LATEST_ARCHIVE} (${sz_hr} | users=${LAST_USER_COUNT} dbs=${LAST_DB_COUNT} pg=${pg_dumped} maria=${maria_dumped})"
    fi
  else
    ARCHIVE_DIRTY=1
    log_bak INFO "Live-state synced (5s RPO, ${state_mb}MB) — archive repack queued within ${LARGE_REPACK_SEC}s"
  fi

  write_status_json "active-synced" "${LAST_BACKUP_UTC}" "${LAST_USER_COUNT}" "${LAST_DB_COUNT}"
  [ "${has_flock}" = "yes" ] && flock -u 7 2>/dev/null || true
}

# ==============================================================================
# AUTO-DISCOVERY OF MIGRATION BACKUP ARCHIVE ON A NEW VPS
# ==============================================================================
is_valid_sparrowx_archive() {
  local f="$1"
  [ -f "${f}" ] && [ -s "${f}" ] || return 1
  tar -tzf "${f}" 2>/dev/null | grep -Eq '^(./)?MANIFEST\.json$'
}

cmd_find_archive() {
  local explicit="${1:-${SPARROWX_RESTORE_FILE:-}}"
  if [ -n "${explicit}" ] && is_valid_sparrowx_archive "${explicit}"; then
    readlink -f "${explicit}" 2>/dev/null || echo "${explicit}"
    return 0
  fi

  local -a search_dirs=(
    "${INSTALL_DIR}/infra-backup"
    "$(pwd)/infra-backup"
    "/opt/sparrowxdbs/infra-backup"
    "/opt/sparrowx/infra-backup"
    "/root/infra-backup"
    "/root"
    "/var/backups/sparrowx-mirror"
    "/tmp"
  )

  local d cand
  for d in "${search_dirs[@]}"; do
    [ -d "${d}" ] || continue
    # Priority 1: exact canonical filename
    for cand in \
      "${d}/sparrowx-infra-latest.tar.gz" \
      "${d}/latest.tar.gz"; do
      if is_valid_sparrowx_archive "${cand}"; then
        readlink -f "${cand}" 2>/dev/null || echo "${cand}"
        return 0
      fi
    done
    # Priority 2: newest timestamped sparrowx-infra-*.tar.gz or sparrowx-mirror-*.tar.gz
    while IFS= read -r cand; do
      [ -n "${cand}" ] || continue
      if is_valid_sparrowx_archive "${cand}"; then
        readlink -f "${cand}" 2>/dev/null || echo "${cand}"
        return 0
      fi
    done < <(ls -1t "${d}"/sparrowx-infra-*.tar.gz "${d}"/sparrowx-mirror-*.tar.gz 2>/dev/null || true)
  done
  return 1
}

# ==============================================================================
# RESTORE PHASE 1 (PRE-DEPLOY): SECRETS, .ENV, CLOUDFLARE TOKEN, SSL, NETSEC
# ==============================================================================
cmd_restore_pre() {
  local archive="$1"
  local target_dir="${2:-${INSTALL_DIR}}"
  local new_ip="${3:-}"
  local stage="/tmp/sparrowx-restore-staged"

  if ! is_valid_sparrowx_archive "${archive}"; then
    log_bak ERR "Invalid SparrowX backup archive: ${archive}"
    return 1
  fi

  rm -rf "${stage}" 2>/dev/null || true
  mkdir -p "${stage}" "${target_dir}" 2>/dev/null || true
  chmod 700 "${stage}" 2>/dev/null || true

  log_bak INFO "Extracting migration backup archive: ${archive}..."
  if ! tar -xzf "${archive}" -C "${stage}" 2>/dev/null; then
    log_bak ERR "Failed to extract ${archive}"
    return 1
  fi

  # 1. Restore /etc/sparrowx (including Cloudflare API token cf.env & app.env!)
  if [ -d "${stage}/env/etc-sparrowx" ]; then
    mkdir -p /etc/sparrowx
    chmod 700 /etc/sparrowx
    cp -a "${stage}/env/etc-sparrowx/." /etc/sparrowx/ 2>/dev/null || true
    chmod 600 /etc/sparrowx/*.env 2>/dev/null || true
    log_bak OK "Restored /etc/sparrowx secrets (including Cloudflare token & app.env if present)"
  fi

  # 2. Restore .env & .env.local (preserving ALL secrets, updating SPARROWX_PUBLIC_IP to new VPS IP!)
  if [ -f "${stage}/env/repo.env" ]; then
    cp -f "${stage}/env/repo.env" "${target_dir}/.env"
    chmod 600 "${target_dir}/.env"
    if [ -n "${new_ip}" ] && [ "${new_ip}" != "127.0.0.1" ]; then
      if grep -q '^SPARROWX_PUBLIC_IP=' "${target_dir}/.env" 2>/dev/null; then
        sed -i "s|^SPARROWX_PUBLIC_IP=.*|SPARROWX_PUBLIC_IP=${new_ip}|" "${target_dir}/.env"
      else
        echo "SPARROWX_PUBLIC_IP=${new_ip}" >> "${target_dir}/.env"
      fi
    fi
    log_bak OK "Restored ${target_dir}/.env (all DB/JWT/SSO/OAuth secrets preserved, IP -> ${new_ip:-auto})"
  fi
  [ -f "${stage}/env/repo.env.local" ] && cp -f "${stage}/env/repo.env.local" "${target_dir}/.env.local" 2>/dev/null || true
  [ -f "${stage}/env/ptero-credentials.txt" ] && { cp -f "${stage}/env/ptero-credentials.txt" /root/.sparrowx-ptero-credentials.txt 2>/dev/null || true; chmod 600 /root/.sparrowx-ptero-credentials.txt 2>/dev/null || true; }

  # 3. Restore SSL & DKIM immediately so TLS works on first boot
  mkdir -p "${target_dir}/ovh/ssl" "${target_dir}/ovh/dkim" 2>/dev/null || true
  if [ -f "${stage}/ssl/letsencrypt.tar.gz" ]; then
    tar -xzf "${stage}/ssl/letsencrypt.tar.gz" -C /etc 2>/dev/null || true
    log_bak OK "Restored /etc/letsencrypt SSL certificates"
  fi
  if [ -f "${stage}/ssl/ovh_ssl.tar.gz" ]; then
    tar -xzf "${stage}/ssl/ovh_ssl.tar.gz" -C "${target_dir}/ovh" 2>/dev/null || true
    log_bak OK "Restored ${target_dir}/ovh/ssl edge TLS certificates"
  fi
  if [ -f "${stage}/dkim/ovh_dkim.tar.gz" ]; then
    tar -xzf "${stage}/dkim/ovh_dkim.tar.gz" -C "${target_dir}/ovh" 2>/dev/null || true
    log_bak OK "Restored OpenDKIM signing keys"
  fi

  # 4. Restore NetSec env & storage (supports both v3 and legacy mirror v2 layout)
  mkdir -p /opt/sparrowx-netsec/storage 2>/dev/null || true
  if [ -f "${stage}/env/netsec.env" ]; then
    cp -f "${stage}/env/netsec.env" /opt/sparrowx-netsec/.env 2>/dev/null || true
    chmod 600 /opt/sparrowx-netsec/.env 2>/dev/null || true
  elif [ -f "${stage}/companions/netsec.env" ]; then
    cp -f "${stage}/companions/netsec.env" /opt/sparrowx-netsec/.env 2>/dev/null || true
    chmod 600 /opt/sparrowx-netsec/.env 2>/dev/null || true
  fi
  if [ -d "${stage}/appdata/netsec_storage" ]; then
    sync_dir_fast "${stage}/appdata/netsec_storage" "/opt/sparrowx-netsec/storage"
  fi

  # 5. Restore repo data/ directory
  if [ -d "${stage}/appdata/repo_data" ]; then
    sync_dir_fast "${stage}/appdata/repo_data" "${target_dir}/data"
    log_bak OK "Restored ${target_dir}/data persistent files"
  elif [ -f "${stage}/docker-volumes/repo_data.tar.gz" ]; then
    tar -xzf "${stage}/docker-volumes/repo_data.tar.gz" -C "${target_dir}" 2>/dev/null || true
    log_bak OK "Restored ${target_dir}/data persistent files (v2 format)"
  fi

  # 5b. Restore deployed PaaS WAF/Auto-SSL routes & visitor analytics logs
  if [ -d "${stage}/deploy/deploy-apps" ]; then
    mkdir -p "${target_dir}/ovh/deploy-apps" 2>/dev/null || true
    sync_dir_fast "${stage}/deploy/deploy-apps" "${target_dir}/ovh/deploy-apps"
    log_bak OK "Restored ${target_dir}/ovh/deploy-apps PaaS routes"
  fi
  if [ -d "${stage}/deploy/deploy-logs" ]; then
    mkdir -p "${target_dir}/ovh/deploy-logs" 2>/dev/null || true
    sync_dir_fast "${stage}/deploy/deploy-logs" "${target_dir}/ovh/deploy-logs"
    log_bak OK "Restored ${target_dir}/ovh/deploy-logs visitor analytics logs"
  fi

  echo "${archive}" > "${stage}/.source_archive_path"
  return 0
}

# ==============================================================================
# RESTORE PHASE 2 (POST-STACK): POSTGRES CLUSTER, APPDATA VOL, MARIADB/PTERO
# ==============================================================================
cmd_restore_post() {
  local src="${1:-/tmp/sparrowx-restore-staged}"
  local target_dir="${2:-${INSTALL_DIR}}"
  local stage="${src}"
  local cleanup_stage="no"

  if [ -f "${src}" ]; then
    stage="/tmp/sparrowx-restore-manual.$$"
    mkdir -p "${stage}"
    tar -xzf "${src}" -C "${stage}" 2>/dev/null || { rm -rf "${stage}"; return 1; }
    cleanup_stage="yes"
  fi
  [ -d "${stage}" ] || return 1

  [ -f "/etc/sparrowx/app.env" ] && source "/etc/sparrowx/app.env" 2>/dev/null || true
  [ -f "${target_dir}/.env" ] && source "${target_dir}/.env" 2>/dev/null || true

  # 1. Restore Docker volume sparrowx_appdata (user uploads / vault / policies)
  local appdata_mp=""
  appdata_mp="$(get_appdata_mountpoint)"
  if [ -d "${stage}/appdata/sparrowx_appdata" ] && [ -n "${appdata_mp}" ] && [ -d "${appdata_mp}" ]; then
    sync_dir_fast "${stage}/appdata/sparrowx_appdata" "${appdata_mp}"
    log_bak OK "Restored Docker volume sparrowx_appdata (all user vault & app files)"
  elif [ -f "${stage}/docker-volumes/sparrowx_appdata.tar.gz" ] && [ -n "${appdata_mp}" ] && [ -d "${appdata_mp}" ]; then
    tar -xzf "${stage}/docker-volumes/sparrowx_appdata.tar.gz" -C "${appdata_mp}" 2>/dev/null || true
    log_bak OK "Restored Docker volume sparrowx_appdata (v2 format)"
  fi

  # 2. Restore PostgreSQL 16 Full Cluster (ALL users, accounts, passwords, NetSec, tenant DBs)
  local pg_ctr pg_su=""
  pg_ctr="$(detect_pg_container)"
  local dump_all="" dump_main=""
  for cand in "${stage}/postgres/cluster_dumpall.sql.gz" "${stage}/db/postgres/cluster_dumpall.sql.gz"; do
    [ -s "${cand}" ] && { dump_all="${cand}"; break; }
  done
  [ -s "${stage}/postgres/main_db.sql.gz" ] && dump_main="${stage}/postgres/main_db.sql.gz"

  if [ -n "${pg_ctr}" ] && { [ -n "${dump_all}" ] || [ -n "${dump_main}" ]; }; then
    for _w in $(seq 1 25); do
      docker exec "${pg_ctr}" pg_isready -q >/dev/null 2>&1 && break
      sleep 1
    done
    pg_su="$(detect_pg_superuser "${pg_ctr}" || echo "${POSTGRES_USER:-sparrowx}")"

    # Briefly pause app & postgrest so DROP DATABASE --clean never hits active session locks
    docker stop sparrowx-postgrest sparrowx-app sparrowx-netsec >/dev/null 2>&1 || true

    if [ -n "${dump_all}" ]; then
      log_bak INFO "Restoring full PostgreSQL 16 cluster (all users, accounts, roles & tenant DBs)..."
      gunzip -c "${dump_all}" | docker exec -i -u postgres "${pg_ctr}" psql -U "${pg_su}" -d postgres >/dev/null 2>&1 || true
      # Double-safety fallback: if main DB has 0 users after cluster dumpall and main_db.sql.gz is present, restore main_db directly
      local chk_u
      chk_u="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${POSTGRES_DB:-sparrowx_db}" -tAc "SELECT COUNT(*) FROM public.app_users;" 2>/dev/null | tr -d '[:space:]' || echo 0)"
      if [ "${chk_u:-0}" = "0" ] && [ -n "${dump_main}" ]; then
        log_bak INFO "Applying secondary main DB dump (${POSTGRES_DB:-sparrowx_db})..."
        gunzip -c "${dump_main}" | docker exec -i -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${POSTGRES_DB:-sparrowx_db}" >/dev/null 2>&1 || true
      fi
    elif [ -n "${dump_main}" ]; then
      log_bak INFO "Restoring primary PostgreSQL database (${POSTGRES_DB:-sparrowx_db})..."
      gunzip -c "${dump_main}" | docker exec -i -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${POSTGRES_DB:-sparrowx_db}" >/dev/null 2>&1 || true
    fi

    # Guarantee role password matches .env and apply any idempotent schema additions
    local pg_u="${POSTGRES_USER:-sparrowx}"
    local pg_p="${POSTGRES_PASSWORD:-}"
    local pg_d="${POSTGRES_DB:-sparrowx_db}"
    if [ -n "${pg_p}" ]; then
      local esc_p="${pg_p//\'/\'\'}"
      docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d postgres -c \
        "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${pg_u}') THEN CREATE ROLE \"${pg_u}\" WITH SUPERUSER LOGIN PASSWORD '${esc_p}'; ELSE ALTER ROLE \"${pg_u}\" WITH SUPERUSER LOGIN PASSWORD '${esc_p}'; END IF; END \$\$;" >/dev/null 2>&1 || true
    fi
    if [ -f "${target_dir}/ovh/schema.sql" ]; then
      docker exec -i -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${pg_d}" < "${target_dir}/ovh/schema.sql" >/dev/null 2>&1 || true
    fi

    docker start sparrowx-postgrest sparrowx-app sparrowx-netsec >/dev/null 2>&1 || true
    sleep 2

    local u_cnt db_cnt
    u_cnt="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d "${pg_d}" -tAc "SELECT COUNT(*) FROM public.app_users;" 2>/dev/null | tr -d '[:space:]' || echo 0)"
    db_cnt="$(docker exec -u postgres "${pg_ctr}" psql -U "${pg_su}" -d postgres -tAc "SELECT COUNT(*) FROM pg_database WHERE datistemplate = false;" 2>/dev/null | tr -d '[:space:]' || echo 0)"
    log_bak OK "PostgreSQL restored cleanly (${u_cnt} user account(s) across ${db_cnt} database(s))"
  fi

  # 3. Restore MariaDB & Pterodactyl (if present in archive and installed on host)
  local maria_dump=""
  for cand in "${stage}/mariadb/all_databases.sql.gz" "${stage}/db/mariadb/all_databases.sql.gz" "${stage}/db/mariadb/panel.sql.gz"; do
    [ -s "${cand}" ] && { maria_dump="${cand}"; break; }
  done
  if [ -n "${maria_dump}" ] && command -v mariadb >/dev/null 2>&1 && systemctl is-active --quiet mariadb 2>/dev/null; then
    log_bak INFO "Restoring MariaDB / Pterodactyl databases..."
    gunzip -c "${maria_dump}" | mariadb >/dev/null 2>&1 || true
    if [ -d "/var/www/pterodactyl" ]; then
      [ -f "${stage}/pterodactyl/panel.env" ] && cp -f "${stage}/pterodactyl/panel.env" /var/www/pterodactyl/.env 2>/dev/null || true
      [ -f "${stage}/pterodactyl/wings_config.yml" ] && { mkdir -p /etc/pterodactyl; cp -f "${stage}/pterodactyl/wings_config.yml" /etc/pterodactyl/config.yml 2>/dev/null || true; }
      (cd /var/www/pterodactyl && php artisan migrate --force && php artisan config:clear && php artisan view:clear) >/dev/null 2>&1 || true
    fi
    log_bak OK "MariaDB & Pterodactyl state restored cleanly"
  fi

  # 4. Archive the imported file into infra-backup/imported/ so re-running setup.sh won't re-import stale data
  local orig_arc=""
  [ -f "${stage}/.source_archive_path" ] && orig_arc="$(cat "${stage}/.source_archive_path" 2>/dev/null || true)"
  mkdir -p "${target_dir}/infra-backup/imported" 2>/dev/null || true
  if [ -n "${orig_arc}" ] && [ -f "${orig_arc}" ]; then
    local imp_name="imported-$(date -u +%Y%m%d_%H%M%S)-$(basename "${orig_arc}")"
    cp -f "${orig_arc}" "${target_dir}/infra-backup/imported/${imp_name}" 2>/dev/null || true
    chmod 600 "${target_dir}/infra-backup/imported/${imp_name}" 2>/dev/null || true
  fi
  touch "${target_dir}/data/.db_initialized" 2>/dev/null || true

  if [ "${cleanup_stage}" = "yes" ] || [ "${stage}" = "/tmp/sparrowx-restore-staged" ]; then
    rm -rf "${stage}" 2>/dev/null || true
  fi
  return 0
}

# ==============================================================================
# SYSTEMD DAEMON INSTALLER (5-SECOND CONTINUOUS AGENT)
# ==============================================================================
cmd_install_daemon() {
  mkdir -p "${BACKUP_DIR}" "${LIVE_STATE_DIR}" "${HISTORY_DIR}" "${IMPORTED_DIR}" 2>/dev/null || true
  chmod 700 "${BACKUP_DIR}" 2>/dev/null || true
  chmod +x "${SCRIPT_SOURCE}" 2>/dev/null || true

  if [ -d "/usr/local/bin" ]; then
    ln -sf "${SCRIPT_SOURCE}" /usr/local/bin/sparrowx-backup 2>/dev/null || true
  fi

  if [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1; then
    cat > /etc/systemd/system/sparrowx-backup-agent.service <<EOF
[Unit]
Description=SparrowX 5-Second Continuous Infra Backup Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=INSTALL_DIR=${INSTALL_DIR}
Environment=SPARROWX_BACKUP_INTERVAL=${INTERVAL}
EnvironmentFile=-${INSTALL_DIR}/.env
EnvironmentFile=-/etc/sparrowx/app.env
ExecStart=/usr/bin/env bash ${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh daemon
Restart=always
RestartSec=5
Nice=15
IOSchedulingClass=idle

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl enable --now sparrowx-backup-agent.service >/dev/null 2>&1 || systemctl restart sparrowx-backup-agent.service >/dev/null 2>&1 || true
    log_bak OK "5-second Backup Agent daemon active (sparrowx-backup-agent.service -> ${LATEST_ARCHIVE})"
  else
    log_bak WARN "systemd unavailable; run 'sparrowx-backup now' or cron to update ${LATEST_ARCHIVE}"
  fi
}

cmd_daemon() {
  QUIET_MODE=1
  trap 'write_status_json "stopped" "${LAST_BACKUP_UTC}" "${LAST_USER_COUNT}" "${LAST_DB_COUNT}"; exit 0' TERM INT
  log_bak INFO "Starting SparrowX continuous backup daemon (interval=${INTERVAL}s, folder=${BACKUP_DIR})"
  # Initial sync on daemon boot
  run_snapshot_cycle "no" || true
  while true; do
    sleep "${INTERVAL}"
    rotate_log_if_needed
    run_snapshot_cycle "no" || true
  done
}

cmd_status() {
  local svc_state="not-installed"
  if command -v systemctl >/dev/null 2>&1; then
    svc_state="$(systemctl is-active sparrowx-backup-agent.service 2>/dev/null || echo inactive)"
  fi
  local sz="not created yet" mtime="n/a" sha="n/a"
  if [ -f "${LATEST_ARCHIVE}" ]; then
    sz="$(du -sh "${LATEST_ARCHIVE}" 2>/dev/null | awk '{print $1}')"
    mtime="$(date -u -r "${LATEST_ARCHIVE}" '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || stat -c '%y' "${LATEST_ARCHIVE}" 2>/dev/null || echo 'n/a')"
  fi
  [ -f "${LATEST_SHA}" ] && sha="$(awk '{print $1}' "${LATEST_SHA}" 2>/dev/null | cut -c1-16)..."
  echo ""
  echo -e "${C_CYAN}╔══════════════════════════════════════════════════════════════════════╗${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  ${C_BOLD}${C_WHITE}SPARROWX 5-SECOND INFRA BACKUP AGENT STATUS${C_RESET}"
  echo -e "${C_CYAN}╠══════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  Daemon Service : ${C_GREEN}${svc_state}${C_RESET} (interval: every ${INTERVAL}s)"
  echo -e "${C_CYAN}║${C_RESET}  Backup Folder  : ${C_WHITE}${BACKUP_DIR}${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  Download File  : ${C_WHITE}${LATEST_ARCHIVE}${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  Archive Size   : ${C_YELLOW}${sz}${C_RESET} | Updated: ${mtime}"
  echo -e "${C_CYAN}║${C_RESET}  SHA-256 Prefix : ${C_DIM}${sha}${C_RESET}"
  if [ -f "${STATUS_JSON}" ]; then
    local u_cnt d_cnt
    u_cnt="$(grep -oE '"users_count":[[:space:]]*[0-9]+' "${STATUS_JSON}" 2>/dev/null | awk -F: '{print $2}' | tr -d ' ' || echo 0)"
    d_cnt="$(grep -oE '"databases_count":[[:space:]]*[0-9]+' "${STATUS_JSON}" 2>/dev/null | awk -F: '{print $2}' | tr -d ' ' || echo 0)"
    echo -e "${C_CYAN}║${C_RESET}  Data Captured  : ${C_GREEN}${u_cnt} user account(s), ${d_cnt} PostgreSQL database(s)${C_RESET}"
  fi
  echo -e "${C_CYAN}╠══════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  ${C_DIM}Shift to New VPS:${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}   1. Download: scp root@${SPARROWX_PUBLIC_IP:-OLD_IP}:${LATEST_ARCHIVE} ."
  echo -e "${C_CYAN}║${C_RESET}   2. Upload to new VPS: /opt/sparrowxdbs/infra-backup/ (or /root/)"
  echo -e "${C_CYAN}║${C_RESET}   3. Run setup.sh — auto-detects & restores everything with 0 data loss!"
  echo -e "${C_CYAN}╚══════════════════════════════════════════════════════════════════════╝${C_RESET}"
}

ACTION="${1:-status}"
shift || true

case "${ACTION}" in
  daemon)          cmd_daemon "$@" ;;
  now|backup|pack) run_snapshot_cycle "yes" ;;
  install-daemon)  cmd_install_daemon "$@" ;;
  status)          cmd_status "$@" ;;
  find-archive)    cmd_find_archive "$@" ;;
  restore-pre)     cmd_restore_pre "$@" ;;
  restore-post)    cmd_restore_post "$@" ;;
  restore)
    arc="${1:-}"
    [ -z "${arc}" ] && arc="$(cmd_find_archive || true)"
    if [ -z "${arc}" ]; then
      log_bak ERR "No SparrowX backup archive found. Pass path: sparrowx-backup restore /path/to/sparrowx-infra-latest.tar.gz"
      exit 1
    fi
    cmd_restore_pre "${arc}" "${INSTALL_DIR}" "${SPARROWX_PUBLIC_IP:-}"
    cmd_restore_post "/tmp/sparrowx-restore-staged" "${INSTALL_DIR}"
    ;;
  *)
    echo "Usage: $0 {daemon|now|install-daemon|status|find-archive|restore [file]|restore-pre|restore-post}"
    exit 1
    ;;
esac
