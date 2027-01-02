#!/usr/bin/env bash
# ==============================================================================
# SPARROWX MASTER A-TO-Z UPDATER, AUTO-HEALER & FULL-STACK DEPLOYMENT CLI
# ==============================================================================
# Run `./update.sh` (or `sparrowx-update`) anywhere on your OVH server to:
#  1. Normalize paths, strip CRLF line endings & install global CLI commands
#  2. Guard Disk/Swap against OOM & cleanly sync latest commits from GitHub
#  3. Harden OS Kernel, Fail2Ban, APT locks & UFW firewall rules
#  4. Validate/renew TLS certs & sync Nginx across all 6 SparrowX domains
#  5. Refresh the 5-minute systemd GitHub auto-upgrade daemon
#  6. Auto-heal port/container conflicts (5432/3001/3000/80/443) & rebuild stack
#  7. Verify PostgreSQL roles/schema, PostgREST, HTTP health & auto-invoke fix.sh
# ==============================================================================
set -u
export GIT_TERMINAL_PROMPT=0
export GCM_INTERACTIVE=never
export DOCKER_BUILDKIT=1
export COMPOSE_DOCKER_CLI_BUILD=1
UPSTREAM_APP_HOST="${UPSTREAM_APP_HOST:-sparrowx}"

AUTO_MODE="false"
FAST_MODE="false"
UPDATE_MODE="${SPARROWX_SELECTED_MODE:-}"
ALLOW_STANDALONE_SSL="false"
FORCE_DB_INSTALL="false"
DELEGATE_FIX="false"
XDP_SETUP_MODE="auto"
FORCE_REBUILD="false"
VAULT_PASS_ARG=""
SKIP_VAULT="false"
EXPORT_BUNDLE_PATH=""
IMPORT_BUNDLE_PATH=""
ORIG_ARGS=("$@")

while [ "$#" -gt 0 ]; do
  arg="$1"
  case "${arg}" in
    build|--build|ui|--ui|code|--code|app|--app) UPDATE_MODE="build" ;;
    full|--full) UPDATE_MODE="full" ;;
    --auto|-y|--yes|--non-interactive) AUTO_MODE="true" ;;
    --fast|--quick|--zap) FAST_MODE="true" ;;
    --allow-standalone-ssl) ALLOW_STANDALONE_SSL="true" ;;
    --export-bundle)
      if [ "$#" -ge 2 ] && [[ "${2:-}" != --* ]]; then
        shift || true
        EXPORT_BUNDLE_PATH="$1"
      else
        EXPORT_BUNDLE_PATH="/root/sparrowx-migration-$(date +%Y%m%d-%H%M%S).tar.gz.enc"
      fi
      ;;
    --export-bundle=*)
      EXPORT_BUNDLE_PATH="${arg#--export-bundle=}"
      ;;
    --import-bundle)
      shift || true
      IMPORT_BUNDLE_PATH="${1:-}"
      ;;
    --import-bundle=*)
      IMPORT_BUNDLE_PATH="${arg#--import-bundle=}"
      ;;
    --reinstall-db|--force-db) FORCE_DB_INSTALL="true" ;;
    --fix|--doctor) DELEGATE_FIX="true" ;;
    --ddos|--xdp) XDP_SETUP_MODE="auto" ;;
    --no-xdp) XDP_SETUP_MODE="off" ;;
    --rebuild) FORCE_REBUILD="true" ;;
    --vault-pass)
      shift || true
      VAULT_PASS_ARG="${1:-}"
      ;;
    --vault-pass=*)
      VAULT_PASS_ARG="${arg#--vault-pass=}"
      ;;
    --skip-vault) SKIP_VAULT="true" ;;
    --help|-h)
      cat <<'HELP'
SparrowX A-to-Z Full-Stack Updater & Auto-Healer (update.sh)

Usage:
  ./update.sh [options] [build|full]
  sparrowx-update [options] [build|full]

Modes (pass at the end, or pick interactively when run in a terminal):
  build, --build                 Code & UI build update ONLY (pulls code + rebuilds/swaps ONLY
                                 sparrowx-app with canary health check & auto-rollback; keeps
                                 DB, Redis, Nginx, Firewall, SSL & all other panels untouched)
  full, --full                   Full A-to-Z update.sh (OS, firewall, SSL, Nginx, DB & fleet)

Options:
  --auto, -y, --non-interactive  Non-interactive mode (used by systemd auto-updater)
  --fast, --quick, --zap         Fast zero-downtime code update (skips slow egg/SSL/tune passes)
  --allow-standalone-ssl         Allow stopping nginx briefly if webroot SSL renewal fails
  --reinstall-db                 Force re-sync of Local OVH PostgreSQL & per-user folders
  --ddos, --xdp                  Compile/refresh XDP/eBPF DDoS kernel scrubber alongside update
  --no-xdp                       Skip XDP attachment (keep sysctl, UFW & Fail2Ban hardening)
  --rebuild                      Force fresh app container image (--no-cache)
  --export-bundle [file.enc]     Export encrypted one-file migration bundle (DB + .env + DKIM + storage)
  --import-bundle <file.enc>     Restore encrypted migration bundle onto a new server & auto-start stack
  --vault-pass <pass>            Unlock deploy/secrets.vault.enc & cache key in /etc/sparrowx/vault.key
  --skip-vault                   Skip automatic decryption of deploy/secrets.vault.enc
  --fix, --doctor                Run deep 12-stage recovery engine (./fix.sh) immediately
  --help, -h                     Show this help screen
HELP
      exit 0
      ;;
  esac
  shift || true
done

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" && pwd)"
if [ "$(basename "${SCRIPT_DIR}")" = "ovh" ]; then
  INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
elif [ -f "${SCRIPT_DIR}/docker-compose.ovh.yml" ] || [ -d "${SCRIPT_DIR}/ovh" ]; then
  INSTALL_DIR="${SCRIPT_DIR}"
elif [ -d "/opt/sparrowxdbs" ]; then
  INSTALL_DIR="/opt/sparrowxdbs"
elif [ -d "/opt/sparrowx" ]; then
  INSTALL_DIR="/opt/sparrowx"
else
  INSTALL_DIR="${SCRIPT_DIR}"
fi
cd "${INSTALL_DIR}" || exit 1

if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  exec sudo -E bash "$0" "${ORIG_ARGS[@]}"
fi

# Prevent overlapping update.sh / fix.sh / 5-min systemd auto-updater runs racing on Docker Compose
DEPLOY_LOCK_FILE="/var/run/sparrowx-deploy.lock"
[ -w /var/run ] || DEPLOY_LOCK_FILE="/tmp/sparrowx-deploy.lock"
if [ "${SPARROWX_DEPLOY_LOCK_HELD:-0}" != "1" ] && command -v flock >/dev/null 2>&1; then
  exec 9>"${DEPLOY_LOCK_FILE}"
  if ! flock -n 9; then
    if [ "${AUTO_MODE}" = "true" ]; then
      echo "  [INFO]     Another SparrowX deploy/update is already running — skipping overlapping auto-update."
      exit 0
    fi
    _lock_holder="$(fuser "${DEPLOY_LOCK_FILE}" 2>/dev/null || lsof -t "${DEPLOY_LOCK_FILE}" 2>/dev/null || true)"
    echo "  [INFO]     Another SparrowX update/auto-updater is active (PID: ${_lock_holder:-unknown}) — waiting up to 90s..."
    if ! flock -w 90 9; then
      echo "  [WARN]     Lock still held after 90s on ${DEPLOY_LOCK_FILE} (PID: ${_lock_holder:-unknown})."
      echo "  [HINT]     Clear stuck updater: systemctl stop sparrowx-auto-update 2>/dev/null; pkill -f 'update\.sh|fix\.sh' || true"
      exit 1
    fi
  fi
  export SPARROWX_DEPLOY_LOCK_HELD=1
fi

if [ "${DELEGATE_FIX}" = "true" ] && [ -f "${INSTALL_DIR}/fix.sh" ]; then
  exec bash "${INSTALL_DIR}/fix.sh" "${ORIG_ARGS[@]}"
fi

# Load master service switchboard (services.config.json) so disabled/retired services
# are skipped completely from build, worker, optional containers, daemons & probes.
if [ -f "${INSTALL_DIR}/scripts/service-switch.sh" ]; then
  # shellcheck source=scripts/service-switch.sh
  source "${INSTALL_DIR}/scripts/service-switch.sh"
  spx_print_service_switch_banner
else
  spx_service_status() { echo "enabled"; }
  spx_service_enabled() { return 0; }
  spx_service_retired() { return 1; }
  spx_any_service_enabled() { return 0; }
fi

# ------------------------------------------------------------------------------
# One-File Encrypted Server Migration Bundle (Export / Import)
# ------------------------------------------------------------------------------
resolve_bundle_passphrase() {
  if [ -n "${VAULT_PASS_ARG:-}" ]; then
    printf '%s' "${VAULT_PASS_ARG}"
  elif [ -f /etc/sparrowx/vault.key ]; then
    tr -d '\r\n' < /etc/sparrowx/vault.key
  elif [ -n "${SPARROWX_BUNDLE_PASS:-}" ]; then
    printf '%s' "${SPARROWX_BUNDLE_PASS}"
  elif [ -t 0 ] && [ "${AUTO_MODE}" != "true" ]; then
    local _p=""
    read -r -s -p "Enter encryption passphrase for migration bundle: " _p >&2
    echo "" >&2
    printf '%s' "${_p}"
  fi
}

if [ -n "${EXPORT_BUNDLE_PATH}" ]; then
  echo "  [BUNDLE] Creating encrypted SparrowX migration bundle -> ${EXPORT_BUNDLE_PATH}"
  _BPASS="$(resolve_bundle_passphrase)"
  if [ -z "${_BPASS}" ]; then
    echo "  [ERR ] Missing passphrase. Pass --vault-pass <pass> or set SPARROWX_BUNDLE_PASS." >&2
    exit 1
  fi
  _STAGE="$(mktemp -d /tmp/spx-export-XXXXXX)"
  trap 'rm -rf "${_STAGE}"' EXIT
  mkdir -p "${_STAGE}/etc_sparrowx" "${_STAGE}/ovh_dkim" "${_STAGE}/data_storage"
  [ -f "${INSTALL_DIR}/.env" ] && cp -af "${INSTALL_DIR}/.env" "${_STAGE}/dotenv"
  [ -f /etc/sparrowx/app.env ] && cp -af /etc/sparrowx/app.env "${_STAGE}/etc_sparrowx/app.env"
  [ -f /etc/sparrowx/cf.env ] && cp -af /etc/sparrowx/cf.env "${_STAGE}/etc_sparrowx/cf.env"
  [ -d "${INSTALL_DIR}/ovh/dkim" ] && cp -af "${INSTALL_DIR}/ovh/dkim/." "${_STAGE}/ovh_dkim/" 2>/dev/null || true
  [ -d "${INSTALL_DIR}/data/storage" ] && cp -af "${INSTALL_DIR}/data/storage/." "${_STAGE}/data_storage/" 2>/dev/null || true
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    _PGU="$(grep -E '^POSTGRES_USER=' "${INSTALL_DIR}/.env" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"'"'"'\r')"
    _PGD="$(grep -E '^POSTGRES_DB=' "${INSTALL_DIR}/.env" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"'"'"'\r')"
    _PGU="${_PGU:-sparrowx}"
    _PGD="${_PGD:-sparrowx_db}"
    docker exec sparrowx-postgres pg_dump -U "${_PGU}" -d "${_PGD}" --clean --if-exists --no-owner > "${_STAGE}/postgres-dump.sql"
    echo "  [ OK ]   Dumped PostgreSQL database (${_PGD})"
  fi
  mkdir -p "$(dirname "${EXPORT_BUNDLE_PATH}")"
  (cd "${_STAGE}" && tar -czf - .) | openssl enc -aes-256-cbc -salt -pbkdf2 -pass "pass:${_BPASS}" -out "${EXPORT_BUNDLE_PATH}"
  chmod 600 "${EXPORT_BUNDLE_PATH}"
  echo "  [ OK ]   Encrypted bundle saved: ${EXPORT_BUNDLE_PATH}"
  echo "  [INFO]   Restore on new server: sudo bash update.sh --import-bundle ${EXPORT_BUNDLE_PATH}"
  exit 0
fi

if [ -n "${IMPORT_BUNDLE_PATH}" ]; then
  if [ ! -f "${IMPORT_BUNDLE_PATH}" ]; then
    echo "  [ERR ] Migration bundle not found: ${IMPORT_BUNDLE_PATH}" >&2
    exit 1
  fi
  echo "  [BUNDLE] Restoring encrypted SparrowX migration bundle <- ${IMPORT_BUNDLE_PATH}"
  _BPASS="$(resolve_bundle_passphrase)"
  if [ -z "${_BPASS}" ]; then
    echo "  [ERR ] Missing passphrase. Pass --vault-pass <pass> or set SPARROWX_BUNDLE_PASS." >&2
    exit 1
  fi
  _STAGE="$(mktemp -d /tmp/spx-import-XXXXXX)"
  trap 'rm -rf "${_STAGE}"' EXIT
  openssl enc -d -aes-256-cbc -pbkdf2 -pass "pass:${_BPASS}" -in "${IMPORT_BUNDLE_PATH}" | tar -xzf - -C "${_STAGE}"
  mkdir -p /etc/sparrowx "${INSTALL_DIR}/ovh/dkim" "${INSTALL_DIR}/data/storage"
  chmod 700 /etc/sparrowx
  [ -f "${_STAGE}/dotenv" ] && cp -af "${_STAGE}/dotenv" "${INSTALL_DIR}/.env" && chmod 600 "${INSTALL_DIR}/.env"
  [ -f "${_STAGE}/etc_sparrowx/app.env" ] && cp -af "${_STAGE}/etc_sparrowx/app.env" /etc/sparrowx/app.env && chmod 600 /etc/sparrowx/app.env
  [ -f "${_STAGE}/etc_sparrowx/cf.env" ] && cp -af "${_STAGE}/etc_sparrowx/cf.env" /etc/sparrowx/cf.env && chmod 600 /etc/sparrowx/cf.env
  [ -d "${_STAGE}/ovh_dkim" ] && cp -af "${_STAGE}/ovh_dkim/." "${INSTALL_DIR}/ovh/dkim/" 2>/dev/null || true
  [ -d "${_STAGE}/data_storage" ] && cp -af "${_STAGE}/data_storage/." "${INSTALL_DIR}/data/storage/" 2>/dev/null || true
  if [ -f "${_STAGE}/postgres-dump.sql" ]; then
    cp -af "${_STAGE}/postgres-dump.sql" /tmp/sparrowx-pending-restore.sql
    chmod 600 /tmp/sparrowx-pending-restore.sql
    echo "  [ OK ]   Staged PostgreSQL dump for automatic restore after container boot"
  fi
  echo "  [ OK ]   Bundle files restored — continuing with full automated update & boot..."
fi

# ------------------------------------------------------------------------------
# Cyber CLI Colors & Progress Bars
# ------------------------------------------------------------------------------
C_RESET="\033[0m"
C_BOLD="\033[1m"
C_DIM="\033[2m"
C_GREEN="\033[1;32m"
C_CYAN="\033[1;36m"
C_YELLOW="\033[1;33m"
C_RED="\033[1;31m"
C_BLUE="\033[1;34m"
C_MAGENTA="\033[1;35m"
C_WHITE="\033[1;37m"

HEALED_COUNT=0
declare -a HEAL_NOTES=()
declare -a INSPECTOR_CHECKS=()
declare -a INSPECTOR_FINDINGS=()

inspector_check() { INSPECTOR_CHECKS+=("$1 | $2"); }
inspector_finding() { INSPECTOR_FINDINGS+=("$1 | $2 | $3"); }

log_info() { echo -e "  ${C_CYAN}[INFO]${C_RESET}     $*"; }
log_ok()   { echo -e "  ${C_GREEN}[ OK ]${C_RESET}     $*"; }
log_err()  { echo -e "  ${C_RED}[ERR ]${C_RESET}     $*"; }
log_warn() {
  echo -e "  ${C_YELLOW}[AUTO-FIX]${C_RESET} ${C_WHITE}$*${C_RESET}"
  HEALED_COUNT=$((HEALED_COUNT + 1))
  HEAL_NOTES+=("$*")
}

draw_progress() {
  local step="$1"
  local total="$2"
  local title="$3"
  local width=26
  local filled=$((step * width / total))
  local empty=$((width - filled))
  local pct=$((step * 100 / total))
  local bar_f=""
  local bar_e=""
  local i
  for ((i = 0; i < filled; i++)); do bar_f="${bar_f}█"; done
  for ((i = 0; i < empty; i++)); do bar_e="${bar_e}░"; done
  echo ""
  echo -e "${C_BLUE}┌──────────────────────────────────────────────────────────────────────┐${C_RESET}"
  printf "${C_BLUE}│${C_RESET} ${C_CYAN}[%2d/%2d]${C_RESET} ${C_GREEN}%s${C_DIM}%s${C_RESET} ${C_BOLD}%3d%%${C_RESET}  ${C_WHITE}%-28s${C_RESET}${C_BLUE}│${C_RESET}\n" \
    "${step}" "${total}" "${bar_f}" "${bar_e}" "${pct}" "${title:0:28}"
  echo -e "${C_BLUE}└──────────────────────────────────────────────────────────────────────┘${C_RESET}"
}

# Load shared SparrowX ops UX library (live heartbeat runner, smart IPv4, Cloudflare DNS prompt, full summary)
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh"
fi
if ! declare -F run_live_step >/dev/null 2>&1; then
  run_live_step() { local _lbl="$1"; shift; echo -e "  [RUN ] ${_lbl}..."; "$@"; }
  run_live_shell() { local _lbl="$1"; shift; echo -e "  [RUN ] ${_lbl}..."; bash -c "$1"; }
fi

ensure_env_key() {
  local key="$1"
  local val="$2"
  local env_file="${INSTALL_DIR}/.env"
  upsert_env_kv_file "${env_file}" "${key}" "${val}"
}

is_port_busy() {
  local port="$1"
  if command -v ss >/dev/null 2>&1 && ss -tuln 2>/dev/null | grep -qE "(:|\.|\])${port}[[:space:]]"; then
    return 0
  fi
  if command -v lsof >/dev/null 2>&1 && lsof -i ":${port}" -sTCP:LISTEN >/dev/null 2>&1; then
    return 0
  fi
  if command -v netstat >/dev/null 2>&1 && netstat -tuln 2>/dev/null | grep -qE "(:|\.)${port}[[:space:]]"; then
    return 0
  fi
  if (echo >/dev/tcp/127.0.0.1/"${port}") >/dev/null 2>&1; then
    return 0
  fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Ports}}' 2>/dev/null | grep -qE "(:|0\.0\.0\.0:|127\.0\.0\.1:|\[::\]:)${port}->"; then
      return 0
    fi
  fi
  return 1
}

free_docker_port_conflicts() {
  local port="$1"
  local keep_name="$2"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    local ctrs
    ctrs="$(docker ps --format '{{.ID}} {{.Names}} {{.Ports}}' 2>/dev/null | grep -E "(:|0\.0\.0\.0:|127\.0\.0\.1:|\[::\]:)${port}->" | awk -v keep="${keep_name}" '$2 != keep {print $1}' || true)"
    if [ -n "${ctrs}" ]; then
      echo "${ctrs}" | xargs -r docker rm -f >/dev/null 2>&1 || true
    fi
  fi
}

port_held_by_other() {
  local port="$1"
  local expected_regex="$2"
  if ! is_port_busy "${port}"; then
    return 1
  fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E "^(${expected_regex}) " | grep -qE ":${port}->"; then
      return 1
    fi
  fi
  return 0
}

is_reserved_ptero_port() {
  local port="$1"
  case "${port}" in
    8080|8443|2022|3306|6379|"${PTERO_PORT:-8090}") return 0 ;;
    *) return 1 ;;
  esac
}

find_next_free_port() {
  local port="$1"
  local max_tries=60
  local i=0
  while [ "${i}" -lt "${max_tries}" ] && { is_reserved_ptero_port "${port}" || is_port_busy "${port}"; }; do
    port=$((port + 1))
    i=$((i + 1))
  done
  echo "${port}"
}

detect_php_fpm_sock() {
  local sock=""
  sock="$(find /run/php /var/run/php -maxdepth 2 -type s -name 'php*-fpm.sock' 2>/dev/null | sort -V | tail -n 1 || true)"
  if [ -z "${sock}" ] && command -v systemctl >/dev/null 2>&1; then
    for php_svc in $(systemctl list-unit-files 'php*-fpm.service' --no-legend 2>/dev/null | awk '{print $1}' | sort -V || true); do
      systemctl enable --now "${php_svc}" >/dev/null 2>&1 || true
    done
    sleep 1
    sock="$(find /run/php /var/run/php -maxdepth 2 -type s -name 'php*-fpm.sock' 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
  [ -z "${sock}" ] && sock="/run/php/php8.3-fpm.sock"
  echo "${sock}"
}

is_pterodactyl_installed() {
  [ -f /var/www/pterodactyl/artisan ] || [ -d /var/www/pterodactyl/public ]
}

get_docker_host_ip() {
  local gw_ip=""
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
      gw_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sparrowx-nginx 2>/dev/null | awk '{print $1}' | tr -d '[:space:]' || true)"
      if [ -z "${gw_ip}" ]; then
        gw_ip="$(docker exec sparrowx-nginx sh -c "getent hosts host.docker.internal 2>/dev/null | awk '{print \$1; exit}'" 2>/dev/null | tr -d '[:space:]' || true)"
      fi
    fi
    if [ -z "${gw_ip}" ]; then
      gw_ip="$(docker network inspect sparrowx_net -f '{{range .IPAM.Config}}{{.Gateway}} {{end}}' 2>/dev/null | awk '{print $1}' | tr -d '[:space:]' || true)"
    fi
    if [ -z "${gw_ip}" ]; then
      gw_ip="$(docker network inspect bridge -f '{{range .IPAM.Config}}{{.Gateway}} {{end}}' 2>/dev/null | awk '{print $1}' | tr -d '[:space:]' || true)"
    fi
  fi
  if [ -z "${gw_ip}" ] && command -v ip >/dev/null 2>&1; then
    gw_ip="$(ip -4 addr show docker0 2>/dev/null | awk '/inet / {sub(/\/.*/, "", $2); print $2; exit}' || true)"
  fi
  [ -z "${gw_ip}" ] && gw_ip="172.17.0.1"
  echo "${gw_ip}"
}

ensure_native_fallback_running() {
  local app_p="${APP_HOST_PORT:-3000}"
  local pgrst_p="${PGRST_HOST_PORT:-3001}"
  log_warn "Docker sparrowx-app unhealthy or build failed — activating native Node.js fallback on :${app_p}"

  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker stop sparrowx-app >/dev/null 2>&1 || true
    docker rm -f sparrowx-app >/dev/null 2>&1 || true
  fi

  if { ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; } && command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    curl -fsSL https://deb.nodesource.com/setup_22.x 2>/dev/null | bash - >/dev/null 2>&1 || true
    apt-get install -y -qq nodejs npm >/dev/null 2>&1 || apt-get install -y -qq nodejs >/dev/null 2>&1 || true
  fi

  export NODE_OPTIONS="--max-old-space-size=2048"
  export VITE_SOVEREIGN_SELF_HOSTED="true"
  export VITE_APP_URL="https://${SPARROWX_STUDIO_DOMAIN:-db.${SPARROWX_DOMAIN}}"
  export VITE_SITE_URL="https://${SPARROWX_DOMAIN}"
  export VITE_API_URL="https://${SPARROWX_STUDIO_DOMAIN:-db.${SPARROWX_DOMAIN}}"
  export VITE_SUPABASE_URL="https://${SPARROWX_STUDIO_DOMAIN:-db.${SPARROWX_DOMAIN}}"
  export VITE_SUPABASE_ANON_KEY="spx_ovh_sovereign_key"

  (cd "${INSTALL_DIR}" && npm install --legacy-peer-deps && npm run build) || return 1

  local node_bin=""
  node_bin="$(command -v node || echo /usr/bin/node)"
  if [ -d /etc/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
    cat > /etc/systemd/system/sparrowx-native.service <<EOF_NATIVE
[Unit]
Description=SparrowX Sovereign Web & API Engine (Native Fallback)
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=-${INSTALL_DIR}/.env
EnvironmentFile=-/etc/sparrowx/app.env
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=${app_p}
Environment=POSTGRES_HOST=127.0.0.1
Environment=POSTGRES_PORT=${PG_HOST_PORT:-5432}
Environment=POSTGREST_HOST=127.0.0.1
Environment=POSTGREST_PORT=${pgrst_p}
Environment=POSTGREST_INTERNAL_URL=http://127.0.0.1:${pgrst_p}
Environment=SPARROWX_DB_REST_URL=http://127.0.0.1:${pgrst_p}
Environment=SPARROWX_DATA_DIR=${INSTALL_DIR}/data
Environment=SPARROWX_DOMAIN=${SPARROWX_DOMAIN}
Environment=SPARROWX_PUBLIC_IP=${SPARROWX_PUBLIC_IP}
ExecStart=${node_bin} ${INSTALL_DIR}/ovh/node-server.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF_NATIVE
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl enable sparrowx-native.service >/dev/null 2>&1 || true
    systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
  else
    nohup env NODE_ENV=production HOST=0.0.0.0 PORT="${app_p}" POSTGRES_HOST=127.0.0.1 POSTGRES_PORT="${PG_HOST_PORT:-5432}" POSTGREST_HOST=127.0.0.1 POSTGREST_PORT="${pgrst_p}" POSTGREST_INTERNAL_URL="http://127.0.0.1:${pgrst_p}" SPARROWX_DB_REST_URL="http://127.0.0.1:${pgrst_p}" SPARROWX_DATA_DIR="${INSTALL_DIR}/data" SPARROWX_DOMAIN="${SPARROWX_DOMAIN}" SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP}" "${node_bin}" "${INSTALL_DIR}/ovh/node-server.mjs" >"${INSTALL_DIR}/logs/sparrowx-native.log" 2>&1 &
  fi

  # Ensure UFW allows Docker bridge -> host native fallback port (prevents 502 Bad Gateway when port shifts to 3010)
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow in from 172.16.0.0/12 to any port "${app_p}" proto tcp >/dev/null 2>&1 || true
    ufw allow in from 127.0.0.1 to any port "${app_p}" proto tcp >/dev/null 2>&1 || true
  fi

  if [ "${HAS_DOCKER:-false}" = "true" ] && [ -n "${COMPOSE_FILE:-}" ] && [ -f "${COMPOSE_FILE}" ]; then
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build postgres postgrest >/dev/null 2>&1 || true
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build nginx >/dev/null 2>&1 || true
    docker start sparrowx-postgres sparrowx-postgrest sparrowx-nginx >/dev/null 2>&1 || true
    render_sparrowx_nginx_conf
    docker restart sparrowx-nginx >/dev/null 2>&1 || true
  fi
  sleep 2
}

ensure_gamesec_landing_running() {
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN:-sparrowx.net}}"
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.net}}"

  # GameSec landing has been consolidated into netsec.sparrowx.net — retire legacy container/service
  if command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-gamesec"; then
    docker rm -f sparrowx-gamesec >/dev/null 2>&1 || true
  fi
  if command -v systemctl >/dev/null 2>&1; then
    systemctl disable --now sparrowx-gamesec.service >/dev/null 2>&1 || true
  fi
  log_ok "Retired legacy ${gamesec_domain} container — 301 redirecting to https://${netsec_domain}"
}

upsert_env_kv_file() {
  local env_file="$1"
  local key="$2"
  local val="$3"
  [ -n "${env_file}" ] || return 1
  touch "${env_file}"
  awk -v k="${key}" -v v="${val}" '
    BEGIN { found=0 }
    index($0, k "=") == 1 { print k "=" v; found=1; next }
    { print }
    END { if (!found) print k "=" v }
  ' "${env_file}" > "${env_file}.tmp" && mv -f "${env_file}.tmp" "${env_file}"
}

ensure_netsec_dashboard_running() {
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.net}}"
  local netsec_dir="${NETSEC_DIR:-/opt/sparrowx-netsec}"
  local netsec_repo="${NETSEC_REPO_URL:-https://github.com/cybersync-fxfx/saprrowx.sbs.git}"
  local netsec_p="${NETSEC_PORT:-3006}"

  if [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
    log_ok "Network DDoS Dashboard (${netsec_domain}) configured for external upstream ${NETSEC_UPSTREAM_URL}"
    return 0
  fi

  if ! command -v git >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get install -y -qq git >/dev/null 2>&1 || true
  fi
  if ! command -v git >/dev/null 2>&1; then
    log_warn "git unavailable; skipping ${netsec_domain} source deployment"
    return 1
  fi

  local local_sbs_src="${INSTALL_DIR:-/opt/sparrowxdbs}/sbs"
  mkdir -p "$(dirname "${netsec_dir}")" 2>/dev/null || true
  if [ ! -d "${netsec_dir}/.git" ]; then
    if [ -d "${netsec_dir}" ] && [ ! -f "${netsec_dir}/package.json" ]; then
      rm -rf "${netsec_dir}" 2>/dev/null || true
    fi
    if [ ! -d "${netsec_dir}" ] && [ ! -f "${local_sbs_src}/server.js" ]; then
      log_info "Cloning Network DDoS Dashboard (${netsec_repo}) -> ${netsec_dir}..."
      git clone --depth 1 "${netsec_repo}" "${netsec_dir}" >/dev/null 2>&1 || \
        log_warn "Failed to clone ${netsec_repo}; preserving any existing ${netsec_dir} bundle"
    fi
  else
    git config --global --add safe.directory "${netsec_dir}" >/dev/null 2>&1 || true
    git -C "${netsec_dir}" checkout -- package-lock.json frontend/package-lock.json frontend/dist node_modules/.package-lock.json >/dev/null 2>&1 || true
    git -C "${netsec_dir}" clean -fd frontend/dist >/dev/null 2>&1 || true
    git -C "${netsec_dir}" pull --ff-only >/dev/null 2>&1 || { git -C "${netsec_dir}" fetch origin --depth 1 >/dev/null 2>&1 && git -C "${netsec_dir}" reset --hard origin/main >/dev/null 2>&1; } || true
  fi

  local sbs_assets_changed="no"
  if [ -d "${local_sbs_src}" ] && [ -f "${local_sbs_src}/sparrowx-db-adapter.js" ]; then
    mkdir -p "${netsec_dir}" "${netsec_dir}/frontend/public" "${netsec_dir}/frontend/src/components" "${netsec_dir}/frontend/src/pages" 2>/dev/null || true
    for _js_f in "${local_sbs_src}"/*.js "${local_sbs_src}/package.json" "${local_sbs_src}/package-lock.json" "${local_sbs_src}/.npmrc" "${local_sbs_src}/.env.example"; do
      [ -f "${_js_f}" ] && cp -f "${_js_f}" "${netsec_dir}/" 2>/dev/null || true
    done
    for _sub_d in agent configs xdp; do
      [ -d "${local_sbs_src}/${_sub_d}" ] && mkdir -p "${netsec_dir}/${_sub_d}" && cp -rf "${local_sbs_src}/${_sub_d}/." "${netsec_dir}/${_sub_d}/" 2>/dev/null || true
    done
    if [ -d "${local_sbs_src}/frontend" ]; then
      if [ -f "${local_sbs_src}/frontend/public/logo.png" ] && ! cmp -s "${local_sbs_src}/frontend/public/logo.png" "${netsec_dir}/frontend/public/logo.png" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/index.html" ] && ! cmp -s "${local_sbs_src}/frontend/index.html" "${netsec_dir}/frontend/index.html" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/pages/Landing.jsx" ] && ! cmp -s "${local_sbs_src}/frontend/src/pages/Landing.jsx" "${netsec_dir}/frontend/src/pages/Landing.jsx" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/pages/Landing.css" ] && ! cmp -s "${local_sbs_src}/frontend/src/pages/Landing.css" "${netsec_dir}/frontend/src/pages/Landing.css" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/pages/Dashboard.jsx" ] && ! cmp -s "${local_sbs_src}/frontend/src/pages/Dashboard.jsx" "${netsec_dir}/frontend/src/pages/Dashboard.jsx" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/pages/Auth.jsx" ] && ! cmp -s "${local_sbs_src}/frontend/src/pages/Auth.jsx" "${netsec_dir}/frontend/src/pages/Auth.jsx" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/components/Layout.jsx" ] && ! cmp -s "${local_sbs_src}/frontend/src/components/Layout.jsx" "${netsec_dir}/frontend/src/components/Layout.jsx" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/App.jsx" ] && ! cmp -s "${local_sbs_src}/frontend/src/App.jsx" "${netsec_dir}/frontend/src/App.jsx" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/src/index.css" ] && ! cmp -s "${local_sbs_src}/frontend/src/index.css" "${netsec_dir}/frontend/src/index.css" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      if [ -f "${local_sbs_src}/frontend/package.json" ] && ! cmp -s "${local_sbs_src}/frontend/package.json" "${netsec_dir}/frontend/package.json" 2>/dev/null; then
        sbs_assets_changed="yes"
      fi
      [ -f "${local_sbs_src}/frontend/package.json" ] && cp -f "${local_sbs_src}/frontend/package.json" "${netsec_dir}/frontend/package.json" 2>/dev/null || true
      [ -f "${local_sbs_src}/frontend/package-lock.json" ] && cp -f "${local_sbs_src}/frontend/package-lock.json" "${netsec_dir}/frontend/package-lock.json" 2>/dev/null || true
      [ -f "${local_sbs_src}/frontend/.npmrc" ] && cp -f "${local_sbs_src}/frontend/.npmrc" "${netsec_dir}/frontend/.npmrc" 2>/dev/null || true
      for _vc in "${local_sbs_src}/frontend/vite.config."*; do
        [ -f "${_vc}" ] && cp -f "${_vc}" "${netsec_dir}/frontend/" 2>/dev/null || true
      done
      cp -rf "${local_sbs_src}/frontend/public/." "${netsec_dir}/frontend/public/" 2>/dev/null || true
      [ -f "${local_sbs_src}/frontend/index.html" ] && cp -f "${local_sbs_src}/frontend/index.html" "${netsec_dir}/frontend/index.html" 2>/dev/null || true
      [ -d "${local_sbs_src}/frontend/src" ] && cp -rf "${local_sbs_src}/frontend/src/." "${netsec_dir}/frontend/src/" 2>/dev/null || true
      if [ -d "${netsec_dir}/frontend/dist" ]; then
        cp -rf "${local_sbs_src}/frontend/public/." "${netsec_dir}/frontend/dist/" 2>/dev/null || true
      fi
    fi
  fi

  if [ ! -f "${netsec_dir}/package.json" ] || [ ! -f "${netsec_dir}/server.js" ]; then
    log_warn "Missing ${netsec_dir}/package.json or server.js; cannot build ${netsec_domain}"
    return 1
  fi
  mkdir -p "${netsec_dir}/storage" 2>/dev/null || true

  local cur_rev="" built_rev="" need_build="no"
  cur_rev="$(git -C "${netsec_dir}" rev-parse HEAD 2>/dev/null || echo 'local')"
  [ -f "${netsec_dir}/.sparrowx-built-rev" ] && built_rev="$(cat "${netsec_dir}/.sparrowx-built-rev" 2>/dev/null | tr -d '[:space:]' || true)"
  if [ ! -s "${netsec_dir}/frontend/dist/index.html" ] || [ ! -f "${netsec_dir}/pg-compat.js" ] || [ ! -d "${netsec_dir}/node_modules/express" ] || [ ! -d "${netsec_dir}/node_modules/bcrypt" ] || [ ! -d "${netsec_dir}/node_modules/pg" ] || [ "${cur_rev}" != "${built_rev}" ] || [ "${sbs_assets_changed}" = "yes" ] || [ "${NETSEC_REBUILD:-0}" = "1" ]; then
    need_build="yes"
  fi

  local docker_ok="no"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker_ok="yes"
  fi

  if [ "${need_build}" = "yes" ]; then
    log_info "Building ${netsec_domain} (saprrowx.sbs) backend + React frontend..."
    local build_rc=1
    if [ "${docker_ok}" = "yes" ]; then
      if declare -F run_live_step >/dev/null 2>&1; then
        if run_live_step "Building NetSec (${netsec_domain}) backend + React frontend via node:22-slim" \
          docker run --rm \
          -e NODE_OPTIONS="--max-old-space-size=1536" \
          -v "${netsec_dir}:/app" -w /app \
          node:22-slim sh -c '(npm install --legacy-peer-deps --no-audit --no-fund || { apt-get update -qq && apt-get install -y -qq python3 make g++ && npm install --legacy-peer-deps --no-audit --no-fund; }) && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build'; then
          build_rc=0
        fi
      else
        if docker run --rm \
          -e NODE_OPTIONS="--max-old-space-size=1536" \
          -v "${netsec_dir}:/app" -w /app \
          node:22-slim sh -c '(npm install --legacy-peer-deps --no-audit --no-fund || { apt-get update -qq && apt-get install -y -qq python3 make g++ >/dev/null 2>&1 && npm install --legacy-peer-deps --no-audit --no-fund; }) && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build' >/dev/null 2>&1; then
          build_rc=0
        fi
      fi
    fi

    if [ "${build_rc}" -ne 0 ]; then
      if { ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 20 ] || ! command -v npm >/dev/null 2>&1; } && command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        curl -fsSL https://deb.nodesource.com/setup_22.x 2>/dev/null | bash - >/dev/null 2>&1 || true
        apt-get install -y -qq nodejs npm build-essential >/dev/null 2>&1 || apt-get install -y -qq nodejs >/dev/null 2>&1 || true
      fi
      if command -v npm >/dev/null 2>&1; then
        if declare -F run_live_shell >/dev/null 2>&1; then
          run_live_shell "Building NetSec (${netsec_domain}) via host Node.js" \
            "cd '${netsec_dir}' && NODE_OPTIONS='--max-old-space-size=1536' npm install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build" && build_rc=0 || true
        else
          (cd "${netsec_dir}" && NODE_OPTIONS="--max-old-space-size=1536" npm install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build) >/dev/null 2>&1 && build_rc=0 || true
        fi
      fi
    fi

    if [ "${build_rc}" -eq 0 ] && [ -s "${netsec_dir}/frontend/dist/index.html" ] && [ -d "${netsec_dir}/node_modules/express" ]; then
      echo "${cur_rev}" > "${netsec_dir}/.sparrowx-built-rev"
      log_ok "Built ${netsec_domain} dashboard bundle (server.js + frontend/dist)"
    else
      log_warn "Build failed for ${netsec_dir}; preserving previous build if present"
      if [ ! -s "${netsec_dir}/frontend/dist/index.html" ] || [ ! -d "${netsec_dir}/node_modules/express" ]; then
        return 1
      fi
    fi
  fi

  local netsec_env="${netsec_dir}/.env"
  if [ ! -s "${netsec_env}" ]; then
    if [ -s "/opt/sbs/.env" ]; then
      cp -f "/opt/sbs/.env" "${netsec_env}" 2>/dev/null || true
      log_info "Imported existing /opt/sbs/.env configuration -> ${netsec_env}"
    else
      touch "${netsec_env}"
    fi
  fi

  local ns_url ns_anon ns_svc ns_jwt ns_guard
  ns_url="$(awk -F= '/^SUPABASE_URL=/{sub(/^[^=]*=/,""); print; exit}' "${netsec_env}" 2>/dev/null | tr -d "\"'\r" || true)"
  ns_anon="$(awk -F= '/^SUPABASE_ANON_KEY=/{sub(/^[^=]*=/,""); print; exit}' "${netsec_env}" 2>/dev/null | tr -d "\"'\r" || true)"
  ns_svc="$(awk -F= '/^SUPABASE_SERVICE_KEY=/{sub(/^[^=]*=/,""); print; exit}' "${netsec_env}" 2>/dev/null | tr -d "\"'\r" || true)"
  ns_jwt="$(awk -F= '/^JWT_SECRET=/{sub(/^[^=]*=/,""); print; exit}' "${netsec_env}" 2>/dev/null | tr -d "\"'\r" || true)"
  ns_guard="$(awk -F= '/^GUARD_PUBLIC_IP=/{sub(/^[^=]*=/,""); print; exit}' "${netsec_env}" 2>/dev/null | tr -d "\"'\r" || true)"

  [ -n "${NETSEC_SUPABASE_URL:-}" ] && ns_url="${NETSEC_SUPABASE_URL}"
  [ -n "${NETSEC_SUPABASE_ANON_KEY:-}" ] && ns_anon="${NETSEC_SUPABASE_ANON_KEY}"
  [ -n "${NETSEC_SUPABASE_SERVICE_KEY:-}" ] && ns_svc="${NETSEC_SUPABASE_SERVICE_KEY}"
  [ -n "${NETSEC_JWT_SECRET:-}" ] && ns_jwt="${NETSEC_JWT_SECRET}"
  [ -n "${NETSEC_GUARD_PUBLIC_IP:-}" ] && ns_guard="${NETSEC_GUARD_PUBLIC_IP}"

  if { [ -z "${ns_url}" ] || [ -z "${ns_anon}" ]; } && [ -s "/opt/supabase/.env" ]; then
    local local_anon local_svc
    local_anon="$(awk -F= '/^ANON_KEY=/{sub(/^[^=]*=/,""); print; exit}' /opt/supabase/.env 2>/dev/null | tr -d "\"'\r" || true)"
    local_svc="$(awk -F= '/^SERVICE_ROLE_KEY=/{sub(/^[^=]*=/,""); print; exit}' /opt/supabase/.env 2>/dev/null | tr -d "\"'\r" || true)"
    if [ -n "${local_anon}" ]; then
      if [ "${docker_ok}" = "yes" ]; then
        ns_url="http://host.docker.internal:8000"
      else
        ns_url="http://127.0.0.1:8000"
      fi
      ns_anon="${local_anon}"
      [ -z "${ns_svc}" ] && ns_svc="${local_svc}"
    fi
  fi

  local install_env="${INSTALL_DIR:-/opt/sparrowxdbs}/.env"
  local pg_user="${POSTGRES_USER:-}" pg_pass="${POSTGRES_PASSWORD:-}" pg_db="${POSTGRES_DB:-}" pg_host_port="${PG_HOST_PORT:-}" spx_jwt="${SPARROWX_JWT_SECRET:-}" root_dom="${SPARROWX_DOMAIN:-sparrowx.net}"
  for _env_src in "${install_env}" "/etc/sparrowx/app.env"; do
    if [ -s "${_env_src}" ]; then
      [ -z "${pg_user}" ] && pg_user="$(awk -F= '/^POSTGRES_USER=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      [ -z "${pg_pass}" ] && pg_pass="$(awk -F= '/^POSTGRES_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      [ -z "${pg_db}" ] && pg_db="$(awk -F= '/^POSTGRES_DB=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      [ -z "${pg_host_port}" ] && pg_host_port="$(awk -F= '/^PG_HOST_PORT=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      [ -z "${spx_jwt}" ] && spx_jwt="$(awk -F= '/^SPARROWX_JWT_SECRET=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      local env_dom=""
      env_dom="$(awk -F= '/^SPARROWX_DOMAIN=/{sub(/^[^=]*=/,""); print; exit}' "${_env_src}" 2>/dev/null | tr -d "\"'\r" || true)"
      [ -n "${env_dom}" ] && root_dom="${env_dom}"
    fi
  done
  if [ -z "${pg_pass}" ] && [ "${docker_ok}" = "yes" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    pg_pass="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-postgres 2>/dev/null | awk -F= '/^POSTGRES_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' | tr -d "\"'\r" || true)"
  fi
  pg_user="${pg_user:-sparrowx}"
  if [ -z "${pg_pass}" ]; then
    pg_pass="SpxPg_$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    upsert_env_kv_file "${install_env}" "POSTGRES_PASSWORD" "${pg_pass}"
  fi
  pg_db="${pg_db:-sparrowx_db}"
  pg_host_port="${pg_host_port:-5432}"

  local pg_host="127.0.0.1" pg_port="${pg_host_port}"
  if [ "${docker_ok}" = "yes" ]; then
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
      docker start sparrowx-postgres >/dev/null 2>&1 || true
      pg_host="sparrowx-postgres"
      pg_port="5432"
      # Wait briefly for Postgres and guarantee the role password matches pg_pass before NetSec connects
      for _pgw in 1 2 3 4 5 6 7 8 9 10; do
        docker exec sparrowx-postgres pg_isready -q >/dev/null 2>&1 && break
        sleep 1
      done
      local _ns_esc_pass="${pg_pass//\'/\'\'}"
      for _pg_cand in "${pg_user}" "sparrowx" "postgres"; do
        if docker exec -u postgres sparrowx-postgres psql -U "${_pg_cand}" -d postgres -tAc "SELECT 1;" >/dev/null 2>&1; then
          docker exec -u postgres sparrowx-postgres psql -U "${_pg_cand}" -d postgres -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${pg_user}') THEN CREATE ROLE \"${pg_user}\" WITH SUPERUSER LOGIN PASSWORD '${_ns_esc_pass}'; ELSE ALTER ROLE \"${pg_user}\" WITH SUPERUSER LOGIN PASSWORD '${_ns_esc_pass}'; END IF; END \$\$;" >/dev/null 2>&1 || true
          break
        fi
      done
    else
      # Inside Docker, 127.0.0.1 is the container itself (ECONNREFUSED) — reach host Postgres via host.docker.internal
      pg_host="host.docker.internal"
      pg_port="${pg_host_port}"
    fi
  fi
  local pg_pass_enc="${pg_pass}"
  if command -v python3 >/dev/null 2>&1; then
    pg_pass_enc="$(python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "${pg_pass}" 2>/dev/null || echo "${pg_pass}")"
  elif command -v node >/dev/null 2>&1; then
    pg_pass_enc="$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "${pg_pass}" 2>/dev/null || echo "${pg_pass}")"
  fi
  local pg_url="postgresql://${pg_user}:${pg_pass_enc}@${pg_host}:${pg_port}/${pg_db}"

  if [ -z "${ns_jwt}" ]; then
    ns_jwt="${spx_jwt:-$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
  fi
  local ns_sso_secret="${SPARROWX_MASTER_SSO_SECRET:-${spx_jwt:-${ns_jwt}}}"
  if [ -z "${ns_guard}" ]; then
    ns_guard="${SPARROWX_PUBLIC_IP:-}"
  fi

  upsert_env_kv_file "${netsec_env}" "PORT" "${netsec_p}"
  upsert_env_kv_file "${netsec_env}" "NODE_ENV" "production"
  upsert_env_kv_file "${netsec_env}" "SPARROWX_DOMAIN" "${netsec_domain}"
  upsert_env_kv_file "${netsec_env}" "SPARROWX_MASTER_URL" "https://${root_dom}"
  upsert_env_kv_file "${netsec_env}" "DATABASE_URL" "${pg_url}"
  upsert_env_kv_file "${netsec_env}" "SBS_DATABASE_URL" "${pg_url}"
  upsert_env_kv_file "${netsec_env}" "POSTGRES_HOST" "${pg_host}"
  upsert_env_kv_file "${netsec_env}" "POSTGRES_PORT" "${pg_port}"
  upsert_env_kv_file "${netsec_env}" "POSTGRES_USER" "${pg_user}"
  upsert_env_kv_file "${netsec_env}" "POSTGRES_PASSWORD" "${pg_pass}"
  upsert_env_kv_file "${netsec_env}" "POSTGRES_DB" "${pg_db}"
  upsert_env_kv_file "${netsec_env}" "PGHOST" "${pg_host}"
  upsert_env_kv_file "${netsec_env}" "PGPORT" "${pg_port}"
  upsert_env_kv_file "${netsec_env}" "PGUSER" "${pg_user}"
  upsert_env_kv_file "${netsec_env}" "PGPASSWORD" "${pg_pass}"
  upsert_env_kv_file "${netsec_env}" "PGDATABASE" "${pg_db}"
  upsert_env_kv_file "${netsec_env}" "SPARROWX_JWT_SECRET" "${ns_sso_secret}"
  upsert_env_kv_file "${netsec_env}" "SPARROWX_MASTER_SSO_SECRET" "${ns_sso_secret}"
  upsert_env_kv_file "${netsec_env}" "NETSEC_AUTO_APPROVE" "false"
  [ -n "${ns_url}" ] && upsert_env_kv_file "${netsec_env}" "SUPABASE_URL" "${ns_url}"
  [ -n "${ns_anon}" ] && upsert_env_kv_file "${netsec_env}" "SUPABASE_ANON_KEY" "${ns_anon}"
  [ -n "${ns_svc}" ] && upsert_env_kv_file "${netsec_env}" "SUPABASE_SERVICE_KEY" "${ns_svc}"
  upsert_env_kv_file "${netsec_env}" "JWT_SECRET" "${ns_jwt}"
  [ -n "${ns_guard}" ] && upsert_env_kv_file "${netsec_env}" "GUARD_PUBLIC_IP" "${ns_guard}"
  chmod 600 "${netsec_env}" 2>/dev/null || true

  local pg_ready="no"
  if [ -n "${pg_pass}" ] && [ -n "${pg_db}" ]; then
    pg_ready="yes"
  fi
  if [ "${pg_ready}" != "yes" ] && { [ -z "${ns_url}" ] || [ -z "${ns_anon}" ]; }; then
    log_warn "Network DDoS Dashboard (${netsec_domain}) built at ${netsec_dir}, waiting for PostgreSQL or Supabase credentials."
    return 1
  fi

  local edge_net="sparrowx_net"
  if [ "${docker_ok}" = "yes" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
    local detected_net=""
    detected_net="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' sparrowx-nginx 2>/dev/null | awk 'NF {print; exit}' || true)"
    [ -n "${detected_net}" ] && edge_net="${detected_net}"
  fi

  local netsec_started="no"
  if [ "${docker_ok}" = "yes" ]; then
    # Ensure sparrowx-postgres is attached to the same Docker network as sparrowx-netsec
    if [ "${pg_host}" = "sparrowx-postgres" ]; then
      docker network connect "${edge_net}" sparrowx-postgres >/dev/null 2>&1 || true
    fi
    if [ "${need_build}" != "yes" ] && \
       docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec" && \
       docker inspect -f '{{json .NetworkSettings.Networks}}' sparrowx-netsec 2>/dev/null | grep -q "\"${edge_net}\"" && \
       docker exec sparrowx-netsec env 2>/dev/null | grep -Fxq "POSTGRES_HOST=${pg_host}" && \
       docker exec sparrowx-netsec env 2>/dev/null | grep -Fxq "POSTGRES_PASSWORD=${pg_pass}" && \
       docker exec sparrowx-netsec env 2>/dev/null | grep -Fxq "DATABASE_URL=${pg_url}" && \
       docker exec sparrowx-netsec env 2>/dev/null | grep -Fxq "SPARROWX_MASTER_SSO_SECRET=${ns_sso_secret}" && \
       docker exec sparrowx-netsec node -e "const {Client}=require('pg');const c=new Client({host:process.env.POSTGRES_HOST,port:Number(process.env.POSTGRES_PORT||5432),user:process.env.POSTGRES_USER,password:process.env.POSTGRES_PASSWORD,database:process.env.POSTGRES_DB,connectionTimeoutMillis:3000});c.connect().then(()=>c.query('SELECT 1')).then(()=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1));" 2>/dev/null && \
       curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:${netsec_p}/api/health" 2>/dev/null; then
      netsec_started="yes"
      log_ok "Network DDoS Dashboard (${netsec_domain}) container sparrowx-netsec already healthy on :${netsec_p} (DB: ${pg_host}:${pg_port})"
    else
      docker network create "${edge_net}" >/dev/null 2>&1 || true
      docker rm -f sparrowx-netsec >/dev/null 2>&1 || true
      free_docker_port_conflicts "${netsec_p}" "sparrowx-netsec"
      systemctl stop sparrowx-netsec.service >/dev/null 2>&1 || true
      if docker run -d --name sparrowx-netsec --restart unless-stopped \
        --network "${edge_net}" --network-alias sparrowx-netsec \
        --add-host=host.docker.internal:host-gateway \
        -p "127.0.0.1:${netsec_p}:${netsec_p}" \
        --env-file "${netsec_env}" \
        -e NODE_ENV=production -e PORT="${netsec_p}" -e SPARROWX_DOMAIN="${netsec_domain}" \
        -v "${netsec_dir}:/app" -w /app \
        node:22-slim node server.js >/dev/null 2>&1; then
        for _nw in 1 2 3 4 5; do
          sleep 1
          curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${netsec_p}/api/health" 2>/dev/null && break
        done
        if docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
          netsec_started="yes"
          log_ok "Network DDoS Dashboard (${netsec_domain}) container live on ${edge_net} & 127.0.0.1:${netsec_p}"
        fi
      fi
    fi
  fi

  if [ "${netsec_started}" != "yes" ]; then
    # Native host systemd process reaches Postgres on host loopback 127.0.0.1:${pg_host_port}
    upsert_env_kv_file "${netsec_env}" "POSTGRES_HOST" "127.0.0.1"
    upsert_env_kv_file "${netsec_env}" "POSTGRES_PORT" "${pg_host_port}"
    upsert_env_kv_file "${netsec_env}" "PGHOST" "127.0.0.1"
    upsert_env_kv_file "${netsec_env}" "PGPORT" "${pg_host_port}"
    upsert_env_kv_file "${netsec_env}" "DATABASE_URL" "postgresql://${pg_user}:${pg_pass_enc}@127.0.0.1:${pg_host_port}/${pg_db}"
    upsert_env_kv_file "${netsec_env}" "SBS_DATABASE_URL" "postgresql://${pg_user}:${pg_pass_enc}@127.0.0.1:${pg_host_port}/${pg_db}"
    if [ "${ns_url}" = "http://host.docker.internal:8000" ]; then
      upsert_env_kv_file "${netsec_env}" "SUPABASE_URL" "http://127.0.0.1:8000"
    fi
    if { ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 20 ]; } && command -v apt-get >/dev/null 2>&1; then
      export DEBIAN_FRONTEND=noninteractive
      curl -fsSL https://deb.nodesource.com/setup_22.x 2>/dev/null | bash - >/dev/null 2>&1 || true
      apt-get install -y -qq nodejs >/dev/null 2>&1 || true
    fi
    local node_bin=""
    node_bin="$(command -v node || echo /usr/bin/node)"
    if [ -x "${node_bin}" ] && [ -s "${netsec_dir}/server.js" ]; then
      if [ -d /etc/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
        cat > /etc/systemd/system/sparrowx-netsec.service <<EOF_NETSEC
[Unit]
Description=SparrowX Network DDoS Dashboard (${netsec_domain})
After=network.target

[Service]
Type=simple
WorkingDirectory=${netsec_dir}
EnvironmentFile=-${netsec_env}
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=BIND_HOST=127.0.0.1
Environment=PORT=${netsec_p}
Environment=SPARROWX_DOMAIN=${netsec_domain}
ExecStart=${node_bin} ${netsec_dir}/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF_NETSEC
        systemctl daemon-reload >/dev/null 2>&1 || true
        systemctl enable --now sparrowx-netsec.service >/dev/null 2>&1 || systemctl restart sparrowx-netsec.service >/dev/null 2>&1 || true
        netsec_started="yes"
        log_ok "Network DDoS Dashboard (${netsec_domain}) systemd service live on :${netsec_p}"
      fi
    fi
  fi
}

set_ptero_env_key() {
  local key="$1"
  local val="$2"
  local ptero_env="/var/www/pterodactyl/.env"
  [ -f "${ptero_env}" ] || return 0
  awk -v k="${key}" -v v="${val}" '
    BEGIN { found=0 }
    index($0, k "=") == 1 { print k "=" v; found=1; next }
    { print }
    END { if (!found) print k "=" v }
  ' "${ptero_env}" > "${ptero_env}.tmp" && mv "${ptero_env}.tmp" "${ptero_env}"
  id -u www-data >/dev/null 2>&1 && chown www-data:www-data "${ptero_env}" 2>/dev/null || true
  chmod 640 "${ptero_env}" 2>/dev/null || true
}

fix_ptero_permissions() {
  local ptero_dir="/var/www/pterodactyl"
  [ -d "${ptero_dir}" ] || return 0
  mkdir -p "${ptero_dir}/storage/logs" "${ptero_dir}/storage/framework/sessions" "${ptero_dir}/storage/framework/views" "${ptero_dir}/storage/framework/cache/data" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
  if id -u www-data >/dev/null 2>&1; then
    chown -R www-data:www-data "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    [ -f "${ptero_dir}/.env" ] && chown www-data:www-data "${ptero_dir}/.env" 2>/dev/null || true
  fi
  chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
  [ -f "${ptero_dir}/.env" ] && chmod 640 "${ptero_dir}/.env" 2>/dev/null || true
}

heal_pterodactyl_host_nginx() {
  if ! is_pterodactyl_installed; then
    return 0
  fi
  local ptero_dir="/var/www/pterodactyl"
  local ptero_p="${PTERO_PORT:-8090}"
  local ptero_dom="${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN}}"
  local ptero_nginx_conf="/etc/nginx/sites-available/pterodactyl.conf"
  local ptero_nginx_backup=""
  if [ -s "${ptero_nginx_conf}" ]; then
    ptero_nginx_backup="${ptero_nginx_conf}.sparrowx-backup.$$"
    cp -p "${ptero_nginx_conf}" "${ptero_nginx_backup}" 2>/dev/null || ptero_nginx_backup=""
  fi
  if [ "${ptero_dom}" = "game.${SPARROWX_DOMAIN}" ]; then
    ptero_dom="game.panel.${SPARROWX_DOMAIN}"
  fi
  local php_sock="" php_bin=""
  php_bin="$(command -v php8.4 || command -v php8.3 || command -v php8.2 || command -v php8.1 || command -v php || true)"

  for dep_svc in mariadb mysql redis-server pteroq; do
    if systemctl list-unit-files "${dep_svc}.service" >/dev/null 2>&1; then
      systemctl enable --now "${dep_svc}" >/dev/null 2>&1 || true
    fi
  done
  for fpm_svc in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm php8.0-fpm; do
    if systemctl list-unit-files 2>/dev/null | grep -q "^${fpm_svc}.service"; then
      systemctl enable "${fpm_svc}" >/dev/null 2>&1 || true
      systemctl start "${fpm_svc}" >/dev/null 2>&1 || true
    fi
  done
  if systemctl list-unit-files wings.service >/dev/null 2>&1 && [ -f /etc/pterodactyl/config.yml ]; then
    systemctl enable --now wings >/dev/null 2>&1 || true
  fi
  php_sock="$(detect_php_fpm_sock)"

  local db_cli=""
  if command -v mariadb >/dev/null 2>&1; then
    db_cli="mariadb"
  elif command -v mysql >/dev/null 2>&1; then
    db_cli="mysql"
  fi
  for mdb_cnf in /etc/mysql/mariadb.conf.d/50-server.cnf /etc/mysql/mysql.conf.d/mysqld.cnf; do
    if [ -f "${mdb_cnf}" ] && grep -qE '^\s*bind-address\s*=\s*127\.0\.0\.1' "${mdb_cnf}"; then
      sed -i -E 's/^\s*bind-address\s*=\s*127\.0\.0\.1/bind-address = 0.0.0.0/' "${mdb_cnf}"
      systemctl restart mariadb >/dev/null 2>&1 || systemctl restart mysql >/dev/null 2>&1 || true
    fi
  done
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    # Restrict MariaDB port 3306 strictly to loopback + Docker private bridges (never expose 3306 to 0.0.0.0/0 internet)
    ufw delete allow 3306/tcp >/dev/null 2>&1 || true
    ufw allow from 127.0.0.1 to any port 3306 proto tcp >/dev/null 2>&1 || true
    ufw allow from 172.16.0.0/12 to any port 3306 proto tcp >/dev/null 2>&1 || true
    ufw allow from 10.0.0.0/8 to any port 3306 proto tcp >/dev/null 2>&1 || true
  fi

  local db_name="${PTERO_DB_NAME:-panel}"
  local db_user="${PTERO_DB_USER:-pterodactyl}"
  local db_pass="${PTERO_DB_PASSWORD:-}"
  local existing_ptero_db_pass=""
  local ptero_db_already_ok="false"
  local ptero_db_sync_ok="false"

  if [ -f "${ptero_dir}/.env" ]; then
    existing_ptero_db_pass="$(awk -F= '/^DB_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r" || true)"
  fi

  # Preserve a working Panel DB password — NEVER overwrite a live MariaDB/Panel credential
  if [ -n "${db_cli}" ] && [ -n "${existing_ptero_db_pass}" ]; then
    if "${db_cli}" -h 127.0.0.1 -P 3306 -u "${db_user}" -p"${existing_ptero_db_pass}" -e "SELECT 1;" "${db_name}" >/dev/null 2>&1; then
      db_pass="${existing_ptero_db_pass}"
      ptero_db_already_ok="true"
      ptero_db_sync_ok="true"
    fi
  fi

  if [ "${ptero_db_already_ok}" != "true" ] && [ -n "${db_cli}" ] && [ -n "${db_pass}" ]; then
    if "${db_cli}" -u root -e "
      CREATE DATABASE IF NOT EXISTS \`${db_name}\`;
      CREATE USER IF NOT EXISTS '${db_user}'@'127.0.0.1' IDENTIFIED BY '${db_pass}';
      ALTER USER '${db_user}'@'127.0.0.1' IDENTIFIED BY '${db_pass}';
      CREATE USER IF NOT EXISTS '${db_user}'@'localhost' IDENTIFIED BY '${db_pass}';
      ALTER USER '${db_user}'@'localhost' IDENTIFIED BY '${db_pass}';
      CREATE USER IF NOT EXISTS '${db_user}'@'%' IDENTIFIED BY '${db_pass}';
      ALTER USER '${db_user}'@'%' IDENTIFIED BY '${db_pass}';
      GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'127.0.0.1' WITH GRANT OPTION;
      GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'localhost' WITH GRANT OPTION;
      GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'%' WITH GRANT OPTION;
      FLUSH PRIVILEGES;
    " >/dev/null 2>&1; then
      ptero_db_sync_ok="true"
    fi
  fi

  if [ ! -f "${ptero_dir}/.env" ] && [ -f "${ptero_dir}/.env.example" ]; then
    cp "${ptero_dir}/.env.example" "${ptero_dir}/.env"
  fi
  if [ -f "${ptero_dir}/.env" ]; then
    set_ptero_env_key "APP_URL" "https://${ptero_dom}"
    set_ptero_env_key "APP_ENVIRONMENT_ONLY" "false"
    set_ptero_env_key "TRUSTED_PROXIES" "*"
    set_ptero_env_key "RECAPTCHA_ENABLED" "false"
    set_ptero_env_key "SESSION_SECURE_COOKIE" "true"
    set_ptero_env_key "DB_HOST" "127.0.0.1"
    set_ptero_env_key "DB_PORT" "3306"
    set_ptero_env_key "DB_DATABASE" "${db_name}"
    set_ptero_env_key "DB_USERNAME" "${db_user}"
    if [ "${ptero_db_sync_ok}" = "true" ] && [ -n "${db_pass}" ]; then
      set_ptero_env_key "DB_PASSWORD" "${db_pass}"
    fi

    local existing_salt=""
    existing_salt="$(awk -F= '/^HASHIDS_SALT=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r" || true)"
    if [ -z "${existing_salt}" ]; then
      set_ptero_env_key "HASHIDS_SALT" "$(openssl rand -hex 10 2>/dev/null || echo 'spx_hashids_salt_2026')"
    fi
    set_ptero_env_key "HASHIDS_LENGTH" "8"
    if [ -n "${PTERO_SSO_SECRET:-}" ]; then
      set_ptero_env_key "SPARROWX_SSO_SECRET" "${PTERO_SSO_SECRET}"
    fi

    local redis_ready="false"
    if command -v redis-cli >/dev/null 2>&1 && redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -qi "PONG"; then
      if [ -n "${php_bin}" ] && "${php_bin}" -m 2>/dev/null | grep -qi "^redis$"; then
        redis_ready="true"
      fi
    fi
    if [ "${redis_ready}" = "true" ]; then
      set_ptero_env_key "REDIS_HOST" "127.0.0.1"
      set_ptero_env_key "REDIS_PORT" "6379"
    else
      set_ptero_env_key "CACHE_DRIVER" "file"
      set_ptero_env_key "SESSION_DRIVER" "file"
      set_ptero_env_key "QUEUE_CONNECTION" "sync"
    fi
  fi

  if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
    if ! grep -q '^APP_KEY=base64:' "${ptero_dir}/.env" 2>/dev/null; then
      (cd "${ptero_dir}" && "${php_bin}" artisan key:generate --force --no-interaction >/dev/null 2>&1 || true)
    fi
    (cd "${ptero_dir}" && "${php_bin}" artisan migrate --seed --force --no-interaction >/dev/null 2>&1 || true)
    if [ -n "${db_pass}" ]; then
      SPX_DBH_HOST="${ptero_dom}" SPX_DBH_USER="${db_user}" SPX_DBH_PASS="${db_pass}" "${php_bin}" -r '
        require "/var/www/pterodactyl/vendor/autoload.php";
        $app = require "/var/www/pterodactyl/bootstrap/app.php";
        $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
        $host = getenv("SPX_DBH_HOST");
        $user = getenv("SPX_DBH_USER");
        $pass = getenv("SPX_DBH_PASS");
        $nodeId = Illuminate\Support\Facades\DB::table("nodes")->orderBy("id")->value("id");
        $enc = Illuminate\Support\Facades\Crypt::encryptString($pass);
        $existing = Illuminate\Support\Facades\DB::table("database_hosts")->whereIn("host", [$host, "127.0.0.1"])->first();
        if (!$existing) {
          Illuminate\Support\Facades\DB::table("database_hosts")->insert([
            "name" => "SparrowX MariaDB",
            "host" => $host,
            "port" => 3306,
            "username" => $user,
            "password" => $enc,
            "max_databases" => null,
            "node_id" => $nodeId,
            "created_at" => date("Y-m-d H:i:s"),
            "updated_at" => date("Y-m-d H:i:s"),
          ]);
        } else {
          Illuminate\Support\Facades\DB::table("database_hosts")->where("id", $existing->id)->update([
            "username" => $user,
            "password" => $enc,
            "node_id" => $existing->node_id ?: $nodeId,
            "updated_at" => date("Y-m-d H:i:s"),
          ]);
        }
      ' >/dev/null 2>&1 || true
    fi

    if [ -n "${db_cli}" ] && [ -n "${PTERO_ADMIN_PASSWORD:-}" ]; then
      local has_root_user="0"
      has_root_user="$("${db_cli}" -Nse "SELECT COUNT(*) FROM \`${db_name}\`.users WHERE username='root';" 2>/dev/null || echo "0")"
      if [ "${has_root_user:-0}" -eq 0 ] 2>/dev/null; then
        (cd "${ptero_dir}" && "${php_bin}" artisan p:user:make --no-interaction \
          --email="root@${SPARROWX_DOMAIN:-sparrowx.net}" \
          --username="root" \
          --name-first="Root" \
          --name-last="Admin" \
          --password="${PTERO_ADMIN_PASSWORD}" \
          --admin=1 >/dev/null 2>&1 || true)
      fi
      if [ "${RESET_PTERO_ADMIN_PASS:-false}" = "true" ]; then
        local bcrypt_pw=""
        bcrypt_pw="$(SPX_PASS="${PTERO_ADMIN_PASSWORD}" "${php_bin}" -r 'echo password_hash(getenv("SPX_PASS"), PASSWORD_BCRYPT);' 2>/dev/null || true)"
        if [ -n "${bcrypt_pw}" ]; then
          "${db_cli}" -u root -e "UPDATE \`${db_name}\`.users SET password='${bcrypt_pw}', root_admin=1 WHERE username IN ('${PTERO_ADMIN_USER:-admin}', 'admin', 'root') OR root_admin=1;" >/dev/null 2>&1 || true
        fi
      fi
    fi

    # Auto-provision Pterodactyl Application API Key (ptla_...) if missing so Client Area creates Panel users automatically
    local current_ptero_key="${PTERO_APPLICATION_API_KEY:-}"
    if [ -z "${current_ptero_key}" ] && [ -f "${INSTALL_DIR}/.env" ]; then
      current_ptero_key="$(awk -F= '/^PTERO_APPLICATION_API_KEY=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
    fi
    if [ -z "${current_ptero_key}" ]; then
      local generated_ptero_key=""
      generated_ptero_key="$("${php_bin}" -r '
        require "/var/www/pterodactyl/vendor/autoload.php";
        $app = require "/var/www/pterodactyl/bootstrap/app.php";
        $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
        $admin = Pterodactyl\Models\User::where("root_admin", 1)->orderBy("id")->first();
        if (!$admin) { exit(0); }
        $existing = Pterodactyl\Models\ApiKey::where("user_id", $admin->id)
          ->where("key_type", Pterodactyl\Models\ApiKey::TYPE_APPLICATION)
          ->where("memo", "SparrowX Client Area Auto-Sync")
          ->orderByDesc("id")
          ->first();
        $encrypter = $app->make(Illuminate\Contracts\Encryption\Encrypter::class);
        if ($existing) {
          echo $existing->identifier . $encrypter->decrypt($existing->token);
          exit(0);
        }
        $svc = $app->make(Pterodactyl\Services\Api\KeyCreationService::class);
        $svc->setKeyType(Pterodactyl\Models\ApiKey::TYPE_APPLICATION);
        $model = $svc->handle(
          [
            "user_id" => $admin->id,
            "memo" => "SparrowX Client Area Auto-Sync",
            "allowed_ips" => [],
          ],
          [
            "r_users" => 3,
            "r_servers" => 3,
            "r_allocations" => 3,
            "r_nests" => 1,
            "r_eggs" => 1,
            "r_locations" => 1,
            "r_nodes" => 1,
            "r_database_hosts" => 1,
            "r_server_databases" => 3,
          ]
        );
        echo $model->identifier . $encrypter->decrypt($model->token);
      ' 2>/dev/null | tr -d '\r\n[:space:]' || true)"
      if [ -n "${generated_ptero_key}" ] && [ "${#generated_ptero_key}" -ge 24 ]; then
        PTERO_APPLICATION_API_KEY="${generated_ptero_key}"
        ensure_env_key "PTERO_APPLICATION_API_KEY" "${PTERO_APPLICATION_API_KEY}"
        export PTERO_APPLICATION_API_KEY
        log_ok "Auto-provisioned Pterodactyl Application API Key into ${INSTALL_DIR}/.env"
      fi
    fi

    # Auto-provision Pterodactyl Client API Key (ptlc_...) for live RAM/CPU stats & remote Start/Restart/Stop power actions
    local current_ptero_client_key="${PTERO_CLIENT_API_KEY:-}"
    if [ -z "${current_ptero_client_key}" ] && [ -f "${INSTALL_DIR}/.env" ]; then
      current_ptero_client_key="$(awk -F= '/^PTERO_CLIENT_API_KEY=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
    fi
    if [ -z "${current_ptero_client_key}" ] && [ -f "/etc/sparrowx/app.env" ]; then
      current_ptero_client_key="$(awk -F= '/^PTERO_CLIENT_API_KEY=/{sub(/^[^=]*=/,""); print; exit}' /etc/sparrowx/app.env 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
    fi
    if [ -z "${current_ptero_client_key}" ]; then
      local generated_ptero_client_key=""
      generated_ptero_client_key="$("${php_bin}" -r '
        require "/var/www/pterodactyl/vendor/autoload.php";
        $app = require "/var/www/pterodactyl/bootstrap/app.php";
        $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
        $admin = Pterodactyl\Models\User::where("root_admin", 1)->orderBy("id")->first();
        if (!$admin) { exit(0); }
        $existing = Pterodactyl\Models\ApiKey::where("user_id", $admin->id)
          ->where("key_type", Pterodactyl\Models\ApiKey::TYPE_ACCOUNT)
          ->where("memo", "SparrowX Client Area Power & Usage")
          ->orderByDesc("id")
          ->first();
        $encrypter = $app->make(Illuminate\Contracts\Encryption\Encrypter::class);
        if ($existing) {
          echo $existing->identifier . $encrypter->decrypt($existing->token);
          exit(0);
        }
        $svc = $app->make(Pterodactyl\Services\Api\KeyCreationService::class);
        $svc->setKeyType(Pterodactyl\Models\ApiKey::TYPE_ACCOUNT);
        $model = $svc->handle([
          "user_id" => $admin->id,
          "memo" => "SparrowX Client Area Power & Usage",
          "allowed_ips" => [],
        ]);
        echo $model->identifier . $encrypter->decrypt($model->token);
      ' 2>/dev/null | tr -d '\r\n[:space:]' || true)"
      if [ -n "${generated_ptero_client_key}" ] && [ "${#generated_ptero_client_key}" -ge 24 ]; then
        PTERO_CLIENT_API_KEY="${generated_ptero_client_key}"
        ensure_env_key "PTERO_CLIENT_API_KEY" "${PTERO_CLIENT_API_KEY}"
        export PTERO_CLIENT_API_KEY
        log_ok "Auto-provisioned Pterodactyl Client API Key (ptlc_...) for live RAM/CPU & remote power actions"
      fi
    elif [ -f "/etc/sparrowx/app.env" ]; then
      ensure_env_key "PTERO_CLIENT_API_KEY" "${current_ptero_client_key}"
      PTERO_CLIENT_API_KEY="${current_ptero_client_key}"
      export PTERO_CLIENT_API_KEY
    fi

    (cd "${ptero_dir}" && "${php_bin}" artisan config:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan route:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan queue:restart >/dev/null 2>&1 || true)
    systemctl restart pteroq >/dev/null 2>&1 || true
    for fpm_svc in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm php8.0-fpm; do
      if systemctl is-active --quiet "${fpm_svc}" 2>/dev/null; then
        systemctl restart "${fpm_svc}" >/dev/null 2>&1 || true
      fi
    done
  fi

  mkdir -p "${ptero_dir}/storage/logs" "${ptero_dir}/storage/framework/sessions" "${ptero_dir}/storage/framework/views" "${ptero_dir}/storage/framework/cache/data" "${ptero_dir}/bootstrap/cache" "${ptero_dir}/public"
  if [ -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" ]; then
    cp -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" "${ptero_dir}/public/sparrowx-sso.php" 2>/dev/null || true
    chmod 644 "${ptero_dir}/public/sparrowx-sso.php" 2>/dev/null || true
  fi
  id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}" 2>/dev/null || true
  chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
  chmod 640 "${ptero_dir}/.env" 2>/dev/null || true

  rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
  mkdir -p /etc/nginx/sparrowx-disabled /etc/nginx/sites-available /etc/nginx/sites-enabled 2>/dev/null || true
  for ncfg in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
    [ -e "${ncfg}" ] || continue
    [ "$(basename "${ncfg}")" = "pterodactyl.conf" ] && continue
    if grep -qE "listen[[:space:]]+([^;]*:)?(80|443)([[:space:];]|$)" "${ncfg}" 2>/dev/null; then
      mv -f "${ncfg}" /etc/nginx/sparrowx-disabled/ 2>/dev/null || rm -f "${ncfg}" 2>/dev/null || true
    fi
  done

  mkdir -p "${INSTALL_DIR}/ovh/certbot-www/.well-known/acme-challenge" 2>/dev/null || true
  cat > /etc/nginx/sites-available/pterodactyl.conf <<PTEROEOF
server {
    listen ${ptero_p} default_server;
    listen [::]:${ptero_p} default_server;
    server_name ${ptero_dom} panel.${SPARROWX_DOMAIN} _;

    root /var/www/pterodactyl/public;
    index index.php;

    client_max_body_size 100m;
    client_body_timeout 120s;
    sendfile off;

    location ^~ /.well-known/acme-challenge/ {
        root ${INSTALL_DIR}/ovh/certbot-www;
        default_type "text/plain";
        allow all;
    }

    location = /assets/manifest.json {
        try_files \$uri =404;
        add_header Cache-Control "no-store, no-cache, must-revalidate";
        access_log off;
    }

    location ^~ /assets/ {
        try_files \$uri =404;
        expires 7d;
        add_header Cache-Control "public, immutable";
        access_log off;
    }

    location / {
        try_files \$uri \$uri/ /index.php?\$query_string;
    }

    location ~ \.php\$ {
        fastcgi_split_path_info ^(.+\.php)(/.+)\$;
        fastcgi_pass unix:${php_sock};
        fastcgi_index index.php;
        include fastcgi_params;
        fastcgi_param PHP_VALUE "upload_max_filesize = 100M \n post_max_size=100M";
        fastcgi_param SCRIPT_FILENAME \$document_root\$fastcgi_script_name;
        fastcgi_param HTTP_PROXY "";
        fastcgi_param HTTPS on;
        fastcgi_param HTTP_X_FORWARDED_PROTO https;
        fastcgi_intercept_errors off;
        fastcgi_buffer_size 16k;
        fastcgi_buffers 4 16k;
        fastcgi_connect_timeout 300;
        fastcgi_send_timeout 300;
        fastcgi_read_timeout 300;
    }

    location ~ /\.ht {
        deny all;
    }
}
PTEROEOF
  ln -sfn /etc/nginx/sites-available/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf 2>/dev/null || true

  if [ -s "/etc/letsencrypt/live/${ptero_dom}/fullchain.pem" ] && [ -s "/etc/letsencrypt/live/${ptero_dom}/privkey.pem" ]; then
    mkdir -p "${INSTALL_DIR}/ovh/ssl" /etc/ssl
    cp -fL "/etc/letsencrypt/live/${ptero_dom}/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/ptero-fullchain.pem" 2>/dev/null || true
    cp -fL "/etc/letsencrypt/live/${ptero_dom}/privkey.pem" "${INSTALL_DIR}/ovh/ssl/ptero-privkey.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${ptero_dom}/fullchain.pem" "/etc/ssl/${ptero_dom}.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${ptero_dom}/privkey.pem" "/etc/ssl/${ptero_dom}.key" 2>/dev/null || true
  fi

  if command -v nginx >/dev/null 2>&1; then
    if ! nginx -t >/dev/null 2>&1; then
      if [ -n "${ptero_nginx_backup}" ] && [ -s "${ptero_nginx_backup}" ]; then
        cp -p "${ptero_nginx_backup}" "${ptero_nginx_conf}" 2>/dev/null || true
      fi
      if nginx -t >/dev/null 2>&1; then
        systemctl reload nginx >/dev/null 2>&1 || true
      fi
      log_err "Pterodactyl Nginx config failed validation; restored the last known panel vhost and did not restart with the invalid config."
      return 1
    fi
    systemctl unmask nginx >/dev/null 2>&1 || true
    systemctl enable nginx >/dev/null 2>&1 || true
    if ! (systemctl restart nginx >/dev/null 2>&1 || systemctl reload nginx >/dev/null 2>&1) || ! systemctl is-active --quiet nginx 2>/dev/null; then
      if [ -n "${ptero_nginx_backup}" ] && [ -s "${ptero_nginx_backup}" ]; then
        cp -p "${ptero_nginx_backup}" "${ptero_nginx_conf}" 2>/dev/null || true
        nginx -t >/dev/null 2>&1 && systemctl restart nginx >/dev/null 2>&1 || true
      fi
      log_err "Pterodactyl Nginx did not recover after config validation; restored the previous vhost where available."
      return 1
    fi
    [ -n "${ptero_nginx_backup}" ] && rm -f "${ptero_nginx_backup}" 2>/dev/null || true
  fi

  # Read-only Laravel CSRF endpoint health probe; never submit a fake login.
  local csrf_code="000"
  csrf_code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -H "Host: ${ptero_dom}" -H "X-Forwarded-Proto: https" "http://127.0.0.1:${ptero_p}/sanctum/csrf-cookie" 2>/dev/null || echo "000")"
  if [ "${csrf_code}" = "500" ]; then
    log_warn "Pterodactyl CSRF endpoint returned HTTP 500; switching cache/session to the file driver as a targeted recovery. No fake login request was sent."
    if [ -f "${ptero_dir}/.env" ]; then
      set_ptero_env_key "CACHE_DRIVER" "file"
      set_ptero_env_key "SESSION_DRIVER" "file"
      set_ptero_env_key "QUEUE_CONNECTION" "sync"
    fi
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && "${php_bin}" artisan config:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
    systemctl restart pteroq >/dev/null 2>&1 || true
    for fpm_svc in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm php8.0-fpm; do
      if systemctl is-active --quiet "${fpm_svc}" 2>/dev/null; then
        systemctl restart "${fpm_svc}" >/dev/null 2>&1 || true
      fi
    done
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}" 2>/dev/null || true
    chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod 640 "${ptero_dir}/.env" 2>/dev/null || true
  fi
  heal_pterodactyl_frontend_assets "${ptero_dir}" "${ptero_p}" "${ptero_dom}" "${php_bin}"
  log_warn "Aligned host Pterodactyl Nginx onto internal port ${ptero_p} (preserving :80/:443 for SparrowX Edge)"
}

heal_pterodactyl_frontend_assets() {
  local ptero_dir="${1:-/var/www/pterodactyl}"
  local ptero_p="${2:-${PTERO_PORT:-8090}}"
  local ptero_dom="${3:-${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN:-sparrowx.net}}}"
  local php_bin="${4:-}"
  [ -d "${ptero_dir}/public" ] || return 0

  # 1. Always enforce nginx-readable ownership/permissions on public/ & public/assets/
  id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" 2>/dev/null || true
  chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true

  # 2. Verify manifest.json & Blade templates never reference missing bundle.*.js files
  #    (missing JS + Nginx fallback -> 200 text/html + nosniff -> Chrome blocks JS -> black screen)
  local asset_state="OK"
  if command -v python3 >/dev/null 2>&1; then
    asset_state="$(python3 - "${ptero_dir}" <<'PY' 2>/dev/null || echo "SKIP"
import json, os, re, sys

ptero_dir = sys.argv[1]
public_dir = os.path.join(ptero_dir, "public")
assets_dir = os.path.join(public_dir, "assets")
manifest_path = os.path.join(assets_dir, "manifest.json")
views_dir = os.path.join(ptero_dir, "resources", "views")
compiled_dir = os.path.join(ptero_dir, "storage", "framework", "views")
changed = False
missing_main = False

# Match ANY <script> tag referencing /assets/bundle.*.js (relative, full URL, query string, or Blade syntax)
script_re = re.compile(
    r'<script\b[^>]*\bsrc=["\'][^"\']*?(/assets/bundle\.[^"\'?}\s]+)(?:[^"\']*)?["\'][^>]*>\s*</script>',
    re.I,
)

if os.path.isdir(views_dir):
    for root, _, files in os.walk(views_dir):
        for fn in files:
            if not fn.endswith(".blade.php"):
                continue
            bf = os.path.join(root, fn)
            raw = open(bf, "r", encoding="utf-8", errors="ignore").read()
            def _keep_or_strip(m):
                nonlocal changed
                rel = m.group(1).lstrip("/")
                fp = os.path.join(public_dir, rel)
                if os.path.isfile(fp) and os.path.getsize(fp) > 0:
                    return m.group(0)
                changed = True
                return ""
            updated = script_re.sub(_keep_or_strip, raw)
            if updated != raw:
                open(bf, "w", encoding="utf-8").write(updated)

# Also detect stale compiled Blade views referencing missing bundle.*.js files
if os.path.isdir(compiled_dir):
    for fn in os.listdir(compiled_dir):
        if not fn.endswith(".php"):
            continue
        cf = os.path.join(compiled_dir, fn)
        raw = open(cf, "r", encoding="utf-8", errors="ignore").read()
        for m in script_re.finditer(raw):
            rel = m.group(1).lstrip("/")
            fp = os.path.join(public_dir, rel)
            if not (os.path.isfile(fp) and os.path.getsize(fp) > 0):
                changed = True
                break

if os.path.isfile(manifest_path):
    try:
        manifest = json.load(open(manifest_path, "r", encoding="utf-8"))
        for key in ("main.js", "dashboard.js", "auth.js", "server.js"):
            entry = manifest.get(key)
            if entry is None and key != "main.js":
                continue
            src = entry.get("src") if isinstance(entry, dict) else (entry if isinstance(entry, str) else "")
            rel = src.split("?", 1)[0].lstrip("/") if src else ""
            abs_p = os.path.join(public_dir, rel) if rel else ""
            if not abs_p or not os.path.isfile(abs_p) or os.path.getsize(abs_p) == 0:
                missing_main = True
                break
    except Exception:
        missing_main = True
else:
    missing_main = True

if missing_main:
    print("NEEDS_REBUILD")
elif changed:
    print("STRIPPED_DEAD_TAG")
else:
    print("OK")
PY
)"
  fi

  if [ "${asset_state}" = "NEEDS_REBUILD" ]; then
    log_warn "Pterodactyl manifest.json / main JS bundle missing or mismatched — auto-healing frontend assets..."
    local rebuilt="no"
    if command -v yarn >/dev/null 2>&1 && [ -f "${ptero_dir}/package.json" ] && [ -d "${ptero_dir}/node_modules" ]; then
      if (cd "${ptero_dir}" && NODE_OPTIONS="--openssl-legacy-provider --max-old-space-size=2048" yarn build:production >/dev/null 2>&1); then
        rebuilt="yes"
        log_ok "Rebuilt Pterodactyl frontend bundle cleanly (yarn build:production)"
      fi
    fi
    if [ "${rebuilt}" != "yes" ] && command -v python3 >/dev/null 2>&1; then
      python3 - "${ptero_dir}" <<'PY' >/dev/null 2>&1 || true
import glob, json, os, sys
ptero_dir = sys.argv[1]
assets_dir = os.path.join(ptero_dir, "public", "assets")
manifest_path = os.path.join(assets_dir, "manifest.json")
bundles = [p for p in glob.glob(os.path.join(assets_dir, "bundle.*.js")) if os.path.getsize(p) > 1024]
if not bundles:
    sys.exit(1)
bundles.sort(key=lambda p: os.path.getmtime(p), reverse=True)
newest = os.path.basename(bundles[0])
data = {}
if os.path.isfile(manifest_path):
    try:
        data = json.load(open(manifest_path, "r", encoding="utf-8"))
    except Exception:
        data = {}
if isinstance(data.get("main.js"), dict):
    data["main.js"]["src"] = f"/assets/{newest}"
else:
    data["main.js"] = {"src": f"/assets/{newest}"}
with open(manifest_path, "w", encoding="utf-8") as fh:
    json.dump(data, fh, indent=2)
PY
      log_warn "Repaired Pterodactyl manifest.json to point at newest valid bundle in public/assets/"
    fi
    rm -f "${ptero_dir}/storage/framework/views/"*.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan view:clear >/dev/null 2>&1 || "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan cache:clear >/dev/null 2>&1 || "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
  elif [ "${asset_state}" = "STRIPPED_DEAD_TAG" ]; then
    log_warn "Removed stale missing /assets/bundle.*.js tag from Pterodactyl Blade templates & cleared view cache"
    rm -f "${ptero_dir}/storage/framework/views/"*.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/storage/framework/views" 2>/dev/null || true
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan view:clear >/dev/null 2>&1 || "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan cache:clear >/dev/null 2>&1 || "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
  fi

  # 3. Live HTTP MIME verification on active main JS bundle
  if [ -f "${ptero_dir}/public/assets/manifest.json" ] && command -v python3 >/dev/null 2>&1; then
    local main_js_url=""
    main_js_url="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); m=d.get("main.js"); print(m.get("src","") if isinstance(m,dict) else (m if isinstance(m,str) else ""))' "${ptero_dir}/public/assets/manifest.json" 2>/dev/null || true)"
    if [ -n "${main_js_url}" ]; then
      local js_hdrs=""
      js_hdrs="$(curl -sI --max-time 5 -H "Host: ${ptero_dom}" -H "X-Forwarded-Proto: https" "http://127.0.0.1:${ptero_p}${main_js_url}" 2>/dev/null || true)"
      if echo "${js_hdrs}" | grep -qiE '^HTTP/[0-9.]+ 200' && echo "${js_hdrs}" | grep -qiE '^content-type:[[:space:]]*(application|text)/javascript'; then
        log_ok "Pterodactyl frontend bundle verified (${main_js_url} -> 200 application/javascript)"
      else
        log_warn "Pterodactyl bundle MIME check failed for ${main_js_url}; run yarn build:production inside ${ptero_dir}"
      fi
    fi
  fi
}

_spx_http01_reachable() {
  local dom="$1"
  local webroot="$2"
  mkdir -p "${webroot}/.well-known/acme-challenge" 2>/dev/null || return 1
  local tok="spx-acme-$$-${RANDOM:-0}"
  local pfile="${webroot}/.well-known/acme-challenge/${tok}"
  printf '%s' "${tok}" > "${pfile}" 2>/dev/null || return 1
  local got=""
  got="$(curl -fsSL --max-time 4 "http://${dom}/.well-known/acme-challenge/${tok}" 2>/dev/null || true)"
  rm -f "${pfile}" 2>/dev/null || true
  [ "${got}" = "${tok}" ]
}

issue_le_cert_to_ovh_ssl() {
  local target_domain="$1"
  local cert_prefix="$2"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"
  local live_dir="/etc/letsencrypt/live/${target_domain}"
  local ssl_email="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL:-admin@${SPARROWX_DOMAIN}}}"

  if [ -z "${target_domain}" ] || [[ "${target_domain}" == *.local ]] || [ "${target_domain}" = "localhost" ]; then
    return 0
  fi

  if [ -z "${ssl_email}" ] || [[ "${ssl_email}" == *.local ]]; then
    ssl_email="admin@${SPARROWX_DOMAIN}"
  fi

  if [ ! -s "${live_dir}/fullchain.pem" ] || [ ! -s "${live_dir}/privkey.pem" ]; then
    if ! _spx_http01_reachable "${target_domain}" "${webroot}"; then
      log_info "Deferring Let's Encrypt for ${target_domain} (HTTP-01 port 80 not routing here yet; active SAN TLS cert stays live)"
      return 0
    fi
    log_info "Requesting Let's Encrypt SSL for ${target_domain} via HTTP-01 port 80..."
    if timeout 45 certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos \
      -m "${ssl_email}" \
      --cert-name "${target_domain}" \
      -d "${target_domain}" >/dev/null 2>&1; then
      log_ok "Issued Let's Encrypt SSL for ${target_domain} via port 80 webroot"
    else
      log_warn "Let's Encrypt HTTP-01 deferred for ${target_domain} (active SAN TLS cert remains live)"
    fi
  else
    if _spx_http01_reachable "${target_domain}" "${webroot}"; then
      timeout 45 certbot certonly \
        --webroot -w "${webroot}" \
        --non-interactive --agree-tos --keep-until-expiring \
        -m "${ssl_email}" \
        --cert-name "${target_domain}" \
        -d "${target_domain}" >/dev/null 2>&1 || true
    fi
  fi

  if [ -s "${live_dir}/fullchain.pem" ] && [ -s "${live_dir}/privkey.pem" ]; then
    cp -fL "${live_dir}/fullchain.pem" "${ssl_dir}/${cert_prefix}-fullchain.pem" 2>/dev/null || true
    cp -fL "${live_dir}/privkey.pem" "${ssl_dir}/${cert_prefix}-privkey.pem" 2>/dev/null || true
    chmod 644 "${ssl_dir}/${cert_prefix}-fullchain.pem" 2>/dev/null || true
    chmod 600 "${ssl_dir}/${cert_prefix}-privkey.pem" 2>/dev/null || true
    ln -sf "${live_dir}/fullchain.pem" "/etc/ssl/${target_domain}.pem" 2>/dev/null || true
    ln -sf "${live_dir}/privkey.pem" "/etc/ssl/${target_domain}.key" 2>/dev/null || true
    log_ok "Live Let's Encrypt SSL wired for https://${target_domain}"
  fi
}

ensure_game_letsencrypt_ssl() {
  local game_panel_domain="${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN}}"
  local game_web_domain="${DOMAIN_GAME_WEB:-game.${SPARROWX_DOMAIN}}"
  local game_dash_domain="${DOMAIN_GAME_DASH:-game.dash.${SPARROWX_DOMAIN}}"
  local game_free_domain="${DOMAIN_GAME_FREE:-free.${SPARROWX_DOMAIN}}"
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN}}"
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}"
  local infra_domain="${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN}}"
  local php_domain="${DOMAIN_PHP:-php.${SPARROWX_DOMAIN}}"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"

  mkdir -p "${webroot}/.well-known/acme-challenge" "${ssl_dir}" /etc/ssl

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow 80/tcp >/dev/null 2>&1 || true
    ufw allow 443/tcp >/dev/null 2>&1 || true
  fi

  if ! command -v certbot >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y certbot >/dev/null 2>&1 || true
  fi

  if ! command -v certbot >/dev/null 2>&1; then
    log_warn "Certbot unavailable; skipping Let's Encrypt issuance for game domains"
    return 0
  fi

  if is_pterodactyl_installed; then
    issue_le_cert_to_ovh_ssl "${game_panel_domain}" "ptero"
  fi
  issue_le_cert_to_ovh_ssl "${game_web_domain}" "game-web"
  issue_le_cert_to_ovh_ssl "${game_dash_domain}" "game-dash"
  issue_le_cert_to_ovh_ssl "${game_free_domain}" "game-free"
  issue_le_cert_to_ovh_ssl "${netsec_domain}" "netsec"
  issue_le_cert_to_ovh_ssl "${infra_domain}" "infra"
  issue_le_cert_to_ovh_ssl "${php_domain}" "php"
  local extra_sub
  for extra_sub in ai deploy dpdp; do
    issue_le_cert_to_ovh_ssl "${extra_sub}.${SPARROWX_DOMAIN}" "${extra_sub}"
  done
  if dig +short A "dpd.${SPARROWX_DOMAIN}" @1.1.1.1 2>/dev/null | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
    issue_le_cert_to_ovh_ssl "dpd.${SPARROWX_DOMAIN}" "dpd"
  fi
}

ensure_core_letsencrypt_ssl() {
  local root_domain="${SPARROWX_DOMAIN:-}"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"
  local live_dir="/etc/letsencrypt/live/${root_domain}"
  local ssl_email="${SPARROWX_ADMIN_EMAIL:-${PTERO_ADMIN_EMAIL:-admin@${root_domain}}}"

  if [ -z "${root_domain}" ] || [[ "${root_domain}" == *.local ]] || [ "${root_domain}" = "localhost" ]; then
    return 0
  fi

  if [ -z "${ssl_email}" ] || [[ "${ssl_email}" == *.local ]]; then
    ssl_email="admin@${root_domain}"
  fi

  mkdir -p "${webroot}/.well-known/acme-challenge" "${ssl_dir}" /etc/ssl

  if ! command -v certbot >/dev/null 2>&1; then
    return 0
  fi

  local -a candidate_domains=(
    "${root_domain}"
    "www.${root_domain}"
    "db.${root_domain}"
    "sec.${root_domain}"
    "shield.${root_domain}"
    "file.${root_domain}"
    "drop.${root_domain}"
    "password.${root_domain}"
    "keys.${root_domain}"
    "api.${root_domain}"
    "infra.${root_domain}"
    "metal.${root_domain}"
    "deploy.${root_domain}"
    "ai.${root_domain}"
    "dpdp.${root_domain}"
    "dpd.${root_domain}"
    "console.${root_domain}"
    "admin.${root_domain}"
    "php.${root_domain}"
    "game.${root_domain}"
    "game.dash.${root_domain}"
    "free.${root_domain}"
    "game.panel.${root_domain}"
    "panel.${root_domain}"
    "netsec.${root_domain}"
  )

  local pub_ip="${SPARROWX_PUBLIC_IP:-}"
  if [ -z "${pub_ip}" ]; then
    pub_ip="$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"
  fi

  local -a domain_args=()
  local -a resolved_domains=()
  local d r_ip
  for d in "${candidate_domains[@]}"; do
    r_ip=""
    if command -v dig >/dev/null 2>&1; then
      r_ip="$(dig +short A "${d}" @1.1.1.1 2>/dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
    fi
    if [ -z "${r_ip}" ] && command -v getent >/dev/null 2>&1; then
      r_ip="$(getent ahostsv4 "${d}" 2>/dev/null | awk '{print $1; exit}' || true)"
    fi
    if [ -n "${r_ip}" ] && { [ -z "${pub_ip}" ] || [ "${r_ip}" = "${pub_ip}" ]; }; then
      resolved_domains+=("${d}")
      domain_args+=("-d" "${d}")
    fi
  done

  if [ "${#domain_args[@]}" -eq 0 ]; then
    resolved_domains=("${root_domain}")
    domain_args=("-d" "${root_domain}")
  fi

  local missing_san="false"
  if [ -s "${live_dir}/fullchain.pem" ] && command -v openssl >/dev/null 2>&1; then
    local cert_sans
    cert_sans="$(openssl x509 -in "${live_dir}/fullchain.pem" -noout -text 2>/dev/null | grep -oE 'DNS:[^, ]+' | sed 's/^DNS://' || true)"
    for d in "${resolved_domains[@]}"; do
      if ! printf '%s\n' "${cert_sans}" | grep -Fxiq "${d}"; then
        missing_san="true"
        break
      fi
    done
  fi

  if [ ! -s "${live_dir}/fullchain.pem" ] || [ ! -s "${live_dir}/privkey.pem" ] || [ "${missing_san}" = "true" ]; then
    log_info "Requesting/expanding Let's Encrypt SAN SSL for ${root_domain} (${#resolved_domains[@]} resolved domains) via HTTP-01..."
    if run_live_step "Issuing Let's Encrypt SAN SSL for ${root_domain} (webroot)" certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos --expand \
      -m "${ssl_email}" \
      --cert-name "${root_domain}" \
      "${domain_args[@]}"; then
      log_ok "Issued Let's Encrypt SAN SSL for ${root_domain} via port 80 webroot"
    else
      if [ -s "${live_dir}/fullchain.pem" ] && [ -s "${live_dir}/privkey.pem" ] && [ "${ALLOW_STANDALONE_SSL}" != "true" ]; then
        log_warn "Webroot SSL expansion deferred for ${root_domain} — keeping live nginx ONLINE (pass --allow-standalone-ssl to force standalone port 80 challenge)"
      else
        log_warn "Webroot challenge deferred; retrying ${root_domain} via standalone port 80 listener..."
        docker stop sparrowx-nginx >/dev/null 2>&1 || true
        systemctl stop nginx >/dev/null 2>&1 || true
        if command -v fuser >/dev/null 2>&1; then
          fuser -k 80/tcp >/dev/null 2>&1 || true
        fi
        sleep 1

        if run_live_step "Issuing Let's Encrypt SAN SSL for ${root_domain} (standalone)" certbot certonly \
          --standalone --preferred-challenges http \
          --non-interactive --agree-tos --expand \
          -m "${ssl_email}" \
          --cert-name "${root_domain}" \
          "${domain_args[@]}"; then
          log_ok "Issued Let's Encrypt SAN SSL for ${root_domain} via standalone port 80 challenge"
        else
          run_live_step "Issuing Let's Encrypt SSL for ${root_domain} (root fallback)" certbot certonly \
            --standalone --preferred-challenges http \
            --non-interactive --agree-tos \
            -m "${ssl_email}" \
            --cert-name "${root_domain}" \
            -d "${root_domain}" || true
        fi

        if is_pterodactyl_installed; then
          systemctl start nginx >/dev/null 2>&1 || true
        fi
        docker start sparrowx-nginx >/dev/null 2>&1 || compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps nginx >/dev/null 2>&1 || true
      fi
    fi
  else
    certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos --expand --keep-until-expiring \
      -m "${ssl_email}" \
      --cert-name "${root_domain}" \
      "${domain_args[@]}" >/dev/null 2>&1 || true
  fi

  if [ -s "${live_dir}/fullchain.pem" ] && [ -s "${live_dir}/privkey.pem" ]; then
    cp -fL "${live_dir}/fullchain.pem" "${ssl_dir}/fullchain.pem" 2>/dev/null || true
    cp -fL "${live_dir}/privkey.pem" "${ssl_dir}/privkey.pem" 2>/dev/null || true
    chmod 644 "${ssl_dir}/fullchain.pem" 2>/dev/null || true
    chmod 600 "${ssl_dir}/privkey.pem" 2>/dev/null || true
    ln -sf "${live_dir}/fullchain.pem" "/etc/ssl/${root_domain}.pem" 2>/dev/null || true
    ln -sf "${live_dir}/privkey.pem" "/etc/ssl/${root_domain}.key" 2>/dev/null || true
    log_ok "Live Let's Encrypt SAN SSL wired for https://${root_domain} (+ db/sec/file/password/api)"
  fi
}

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    return 1
  fi
}

reconcile_compose_containers() {
  local default_proj
  default_proj="$(basename "${INSTALL_DIR}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]//g')"
  if [ -f "${INSTALL_DIR}/docker-compose.ovh.yml" ]; then
    local _yaml_proj
    _yaml_proj="$(awk '/^name:/{print $2; exit}' "${INSTALL_DIR}/docker-compose.ovh.yml" 2>/dev/null | sed -nE 's/.*:-([^}]+).*/\1/p' || true)"
    [ -n "${_yaml_proj}" ] && default_proj="${_yaml_proj}"
  fi
  [ -z "${default_proj}" ] && default_proj="sparrowxdbs"

  # Preserve existing Compose project & data volume if sparrowx-postgres already belongs to service "postgres"
  if [ -z "${COMPOSE_PROJECT_NAME:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    local existing_pg_proj existing_pg_svc
    existing_pg_proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' sparrowx-postgres 2>/dev/null || true)"
    existing_pg_svc="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' sparrowx-postgres 2>/dev/null || true)"
    if [ -n "${existing_pg_proj}" ] && [ "${existing_pg_svc}" = "postgres" ]; then
      export COMPOSE_PROJECT_NAME="${existing_pg_proj}"
      log_info "Adopted Compose project '${COMPOSE_PROJECT_NAME}' from existing sparrowx-postgres"
    fi
  fi

  # Remove orphaned Compose temp-recreate containers (e.g. 593c0431fd4a_sparrowx-app) left by interrupted recreates
  local orphan_tmp
  orphan_tmp="$(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^[0-9a-f]{12}_sparrowx-' || true)"
  if [ -n "${orphan_tmp}" ]; then
    echo "${orphan_tmp}" | xargs -r docker rm -f >/dev/null 2>&1 || true
    log_warn "Cleared interrupted Compose recreate container(s): $(echo "${orphan_tmp}" | tr '\n' ' ')"
  fi

  local target_proj="${COMPOSE_PROJECT_NAME:-${default_proj}}"
  local pair ctr expected_svc ctr_proj ctr_svc ctr_state
  for pair in \
    "sparrowx-postgres:postgres" \
    "sparrowx-postgrest:postgrest" \
    "sparrowx-app:${APP_SERVICE:-sparrowx}" \
    "sparrowx-smtp:smtp" \
    "sparrowx-phpmyadmin:phpmyadmin" \
    "sparrowx-nginx:nginx"; do
    ctr="${pair%%:*}"
    expected_svc="${pair#*:}"
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${ctr}"; then
      ctr_proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "${ctr}" 2>/dev/null || true)"
      ctr_svc="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' "${ctr}" 2>/dev/null || true)"
      ctr_state="$(docker inspect -f '{{.State.Status}}' "${ctr}" 2>/dev/null || true)"
      if [ "${ctr_state}" != "running" ] || [ "${ctr_proj}" != "${target_proj}" ] || [ "${ctr_svc}" != "${expected_svc}" ]; then
        log_warn "Clearing conflicting/stale container ${ctr} (state=${ctr_state:-unknown}, project=${ctr_proj:-none}, service=${ctr_svc:-none})"
        docker rm -f "${ctr}" >/dev/null 2>&1 || true
      fi
    fi
  done
}

strip_crlf_all() {
  local cleaned=0
  for f in \
    "${INSTALL_DIR}/.env" \
    "${INSTALL_DIR}"/*.sh \
    "${INSTALL_DIR}"/ovh/*.sh \
    "${INSTALL_DIR}"/deploy/*.sh \
    "${INSTALL_DIR}"/deploy/xdp/*.sh \
    "${INSTALL_DIR}"/public/*.sh \
    "${INSTALL_DIR}"/public/xdp/*.sh \
    "${INSTALL_DIR}"/init-scripts/*.sh \
    "${INSTALL_DIR}/ovh/nginx.conf" \
    "${INSTALL_DIR}/ovh/schema.sql" \
    "${INSTALL_DIR}"/docker-compose*.yml; do
    if [ -f "${f}" ] && grep -q $'\r' "${f}" 2>/dev/null; then
      sed -i 's/\r$//' "${f}" 2>/dev/null || true
      cleaned=$((cleaned + 1))
    fi
  done
  if [ "${cleaned}" -gt 0 ]; then
    log_warn "Normalized LF line endings across ${cleaned} file(s)"
  fi
}

run_code_build_only_update() {
  if [ "${AUTO_MODE}" != "true" ]; then
    clear 2>/dev/null || true
  fi
  echo -e "${C_CYAN}╔══════════════════════════════════════════════════════════════════════════╗${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  ${C_BOLD}${C_WHITE}⚡ SPARROWX CODE & UI BUILD UPDATE (ZERO-DISRUPTION MODE)${C_RESET}               ${C_CYAN}║${C_RESET}"
  echo -e "${C_CYAN}║${C_RESET}  ${C_DIM}Updates ONLY sparrowx-app · Keeps DB, Nginx & all other panels online${C_RESET}   ${C_CYAN}║${C_RESET}"
  echo -e "${C_CYAN}╚══════════════════════════════════════════════════════════════════════════╝${C_RESET}"
  echo -e "  ${C_DIM}Path: ${INSTALL_DIR} • Host: $(hostname 2>/dev/null || echo ovh) • Mode: BUILD (Code & UI only)${C_RESET}"

  # ----------------------------------------------------------------------------
  # BUILD STEP 1/4: Safe Git Sync (preserves .env & live ovh/nginx.conf)
  # ----------------------------------------------------------------------------
  draw_progress 1 4 "Syncing Latest Code (GitHub)"
  if [ -d "${INSTALL_DIR}/.git" ] && command -v git >/dev/null 2>&1; then
    if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "${INSTALL_DIR}"; then
      git config --global --add safe.directory "${INSTALL_DIR}" 2>/dev/null || true
    fi
    for gitlock in "${INSTALL_DIR}/.git/index.lock" "${INSTALL_DIR}/.git/HEAD.lock" "${INSTALL_DIR}/.git/shallow.lock"; do
      if [ -f "${gitlock}" ] && ! pgrep -x "git" >/dev/null 2>&1; then
        rm -f "${gitlock}" 2>/dev/null || true
      fi
    done

    git -C "${INSTALL_DIR}" config core.fileMode false 2>/dev/null || true
    local _before_hash _after_hash _env_preserve _ngx_preserve _git_sync_ok
    _before_hash="$(git -C "${INSTALL_DIR}" rev-parse HEAD 2>/dev/null || echo "")"
    _env_preserve="/etc/sparrowx/.env.build-preserve"
    [ -d /etc/sparrowx ] || mkdir -p /etc/sparrowx 2>/dev/null || _env_preserve="/tmp/.sparrowx-env.build-preserve"
    _ngx_preserve="/tmp/.sparrowx-nginx-conf.build-preserve"

    if [ -f "${INSTALL_DIR}/.env" ]; then
      (umask 077; cp -af "${INSTALL_DIR}/.env" "${_env_preserve}") 2>/dev/null || true
      chmod 600 "${_env_preserve}" 2>/dev/null || true
    fi
    if [ -f "${INSTALL_DIR}/ovh/nginx.conf" ]; then
      cp -af "${INSTALL_DIR}/ovh/nginx.conf" "${_ngx_preserve}" 2>/dev/null || true
    fi

    _git_sync_ok="false"
    if run_live_shell "Syncing latest commits from GitHub (origin/main)" "cd '${INSTALL_DIR}' && git fetch origin main --depth=1 && git reset --hard origin/main"; then
      _git_sync_ok="true"
    fi

    # Always restore operator .env and live rendered ovh/nginx.conf untouched
    if [ -f "${_env_preserve}" ]; then
      mv -f "${_env_preserve}" "${INSTALL_DIR}/.env" 2>/dev/null || cp -af "${_env_preserve}" "${INSTALL_DIR}/.env" 2>/dev/null || true
      rm -f "${_env_preserve}" 2>/dev/null || true
      chmod 600 "${INSTALL_DIR}/.env" 2>/dev/null || true
    fi
    if [ -f "${_ngx_preserve}" ]; then
      mv -f "${_ngx_preserve}" "${INSTALL_DIR}/ovh/nginx.conf" 2>/dev/null || cp -af "${_ngx_preserve}" "${INSTALL_DIR}/ovh/nginx.conf" 2>/dev/null || true
      rm -f "${_ngx_preserve}" 2>/dev/null || true
    fi

    if [ "${_git_sync_ok}" = "true" ]; then
      _after_hash="$(git -C "${INSTALL_DIR}" rev-parse HEAD 2>/dev/null || echo "")"
      log_ok "Code synced to commit $(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo unknown) (.env & nginx.conf preserved)"
      strip_crlf_all
      chmod +x \
        "${INSTALL_DIR}"/*.sh \
        "${INSTALL_DIR}"/ovh/*.sh \
        "${INSTALL_DIR}"/deploy/*.sh \
        "${INSTALL_DIR}"/public/*.sh 2>/dev/null || true
      git -C "${INSTALL_DIR}" config core.fileMode false 2>/dev/null || true
      if [ "${_before_hash}" != "${_after_hash}" ] && [ "${SPARROWX_REEXEC:-0}" != "1" ]; then
        export SPARROWX_REEXEC=1
        export SPARROWX_SELECTED_MODE="build"
        log_info "Updater script updated — resuming build mode seamlessly..."
        exec bash "${INSTALL_DIR}/update.sh" "${ORIG_ARGS[@]}"
      fi
    else
      log_warn "GitHub sync hit a transient error — building from current local checkout"
    fi
  else
    log_info "Git repository not detected — building from current local files in ${INSTALL_DIR}"
  fi

  # ----------------------------------------------------------------------------
  # BUILD STEP 2/4: Resolve Live Compose Project & Build ONLY sparrowx Image
  # ----------------------------------------------------------------------------
  draw_progress 2 4 "Building Web & UI Image"
  local _app_port="3000"
  if [ -f "${INSTALL_DIR}/.env" ]; then
    local _env_port _env_proj
    _env_port="$(awk -F= '/^[[:space:]]*APP_HOST_PORT=/{val=$2; gsub(/["'\''[:space:]\r]/, "", val); print val; exit}' "${INSTALL_DIR}/.env" 2>/dev/null || true)"
    [ -n "${_env_port}" ] && _app_port="${_env_port}"
    _env_proj="$(awk -F= '/^[[:space:]]*COMPOSE_PROJECT_NAME=/{val=$2; gsub(/["'\''[:space:]\r]/, "", val); print val; exit}' "${INSTALL_DIR}/.env" 2>/dev/null || true)"
    [ -n "${_env_proj}" ] && [ -z "${COMPOSE_PROJECT_NAME:-}" ] && export COMPOSE_PROJECT_NAME="${_env_proj}"
  fi

  # Adopt live Docker Compose project name so we NEVER create duplicate containers/networks
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    local _live_proj=""
    for _cname in sparrowx-app sparrowx-postgres; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${_cname}"; then
        _live_proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "${_cname}" 2>/dev/null || true)"
        [ -n "${_live_proj}" ] && break
      fi
    done
    if [ -n "${_live_proj}" ]; then
      export COMPOSE_PROJECT_NAME="${_live_proj}"
    else
      export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-sparrowxdbs}"
    fi
  fi

  local _compose_file="${INSTALL_DIR}/docker-compose.ovh.yml"
  [ ! -f "${_compose_file}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ] && _compose_file="${INSTALL_DIR}/docker-compose.yml"

  local _use_docker="false"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && compose_cmd version >/dev/null 2>&1 && [ -f "${_compose_file}" ]; then
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app" || ! systemctl is-active --quiet sparrowx-web 2>/dev/null; then
      _use_docker="true"
    fi
  fi

  if [ "${_use_docker}" = "true" ]; then
    local -a _build_args=("build")
    [ "${FORCE_REBUILD}" = "true" ] && _build_args+=("--no-cache")
    _build_args+=("sparrowx")

    log_info "Compose project: ${COMPOSE_PROJECT_NAME} • Building ONLY 'sparrowx' (live site & all other panels stay online)..."
    if ! run_live_step "Building sparrowx Web & UI image" compose_cmd -f "${_compose_file}" "${_build_args[@]}"; then
      log_err "Docker image build failed — live sparrowx-app and all other services remain untouched and online."
      exit 1
    fi

    # --------------------------------------------------------------------------
    # BUILD STEP 3/4: Canary Check & Hot-Swap ONLY sparrowx-app (--no-deps)
    # --------------------------------------------------------------------------
    draw_progress 3 4 "Canary Check & App Hot-Swap"
    local _prev_img _new_img _canary_ok="true"
    _prev_img="$(docker inspect -f '{{.Image}}' sparrowx-app 2>/dev/null || true)"
    [ -n "${_prev_img}" ] && docker tag "${_prev_img}" "sparrowx-app:prev" >/dev/null 2>&1 || true

    _new_img="$(compose_cmd -f "${_compose_file}" images -q sparrowx 2>/dev/null | head -n1 || true)"
    if [ -n "${_new_img}" ] \
      && docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app" \
      && docker network inspect sparrowx_net >/dev/null 2>&1; then
      log_info "Running canary health check on new sparrowx image before swapping live traffic..."
      docker rm -f sparrowx-app-canary >/dev/null 2>&1 || true
      local -a _canary_env=()
      [ -f "${INSTALL_DIR}/.env" ] && _canary_env+=("--env-file" "${INSTALL_DIR}/.env")
      if docker run -d --name sparrowx-app-canary --network sparrowx_net \
        "${_canary_env[@]}" \
        -e NODE_ENV=production -e PORT=3000 -e HOST=0.0.0.0 \
        -e POSTGREST_INTERNAL_URL=http://postgrest:3001 \
        -e SPARROWX_DB_REST_URL=http://postgrest:3001 \
        -e SPARROWX_NETWORK_PULSE_ENABLED=false \
        "${_new_img}" >/dev/null 2>&1; then
        _canary_ok="false"
        for _cw in $(seq 1 20); do
          if docker exec sparrowx-app-canary wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1; then
            _canary_ok="true"
            break
          fi
          sleep 1
        done
        docker rm -f sparrowx-app-canary >/dev/null 2>&1 || true
      fi
    fi

    if [ "${_canary_ok}" != "true" ]; then
      log_err "Canary health check FAILED — keeping OLD live sparrowx-app running (zero disruption)!"
      exit 1
    fi
    log_ok "Canary passed — swapping ONLY sparrowx-app (--no-deps; DB, Nginx & panels untouched)"

    if ! run_live_step "Hot-swapping sparrowx-app container" compose_cmd -f "${_compose_file}" up -d --no-deps --no-build sparrowx; then
      log_warn "Clearing orphaned temp sparrowx-app container and retrying scoped swap..."
      docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^[0-9a-f]{12}_sparrowx-app$' | xargs -r docker rm -f >/dev/null 2>&1 || true
      if ! run_live_step "Retrying hot-swap of sparrowx-app" compose_cmd -f "${_compose_file}" up -d --no-deps --no-build sparrowx; then
        log_err "Failed to swap sparrowx-app — DB, Nginx & all other panels were NOT touched."
        exit 1
      fi
    fi

    local _post_ok="false"
    for _pw in $(seq 1 20); do
      if docker exec sparrowx-app wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1 \
        || curl -fsS --max-time 3 "http://127.0.0.1:${_app_port}/api/v1/health" >/dev/null 2>&1; then
        _post_ok="true"
        break
      fi
      sleep 1
    done

    if [ "${_post_ok}" != "true" ] && docker image inspect sparrowx-app:prev >/dev/null 2>&1; then
      log_err "Post-swap health check FAILED — automatically rolling back sparrowx-app to previous image!"
      if [ -n "${_new_img}" ]; then
        local _prev_repo_tag
        _prev_repo_tag="$(docker inspect -f '{{index .RepoTags 0}}' "${_new_img}" 2>/dev/null || true)"
        [ -n "${_prev_repo_tag}" ] && docker tag sparrowx-app:prev "${_prev_repo_tag}" >/dev/null 2>&1 || true
      fi
      compose_cmd -f "${_compose_file}" up -d --no-deps --no-build --force-recreate sparrowx >/dev/null 2>&1 || true
      exit 1
    fi
    log_ok "sparrowx-app is LIVE & healthy (http://127.0.0.1:${_app_port}/api/v1/health -> 200 OK)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet sparrowx-web 2>/dev/null; then
    run_live_shell "Building Vite + Nitro production bundle" "cd '${INSTALL_DIR}' && npm ci --no-audit --no-fund || npm install --no-audit --no-fund && npm run build" || exit 1
    draw_progress 3 4 "Restarting Native Web Engine"
    systemctl restart sparrowx-web || exit 1
    log_ok "Restarted sparrowx-web service (DB, Nginx & all other panels untouched)"
  else
    log_err "Neither Docker Compose (sparrowx-app) nor sparrowx-web systemd service was found. Run './update.sh full' to initialize the stack."
    exit 1
  fi

  # ----------------------------------------------------------------------------
  # BUILD STEP 4/4: Optional Static Asset Copy (No Service Restarts) & Summary
  # ----------------------------------------------------------------------------
  draw_progress 4 4 "Finalizing Static Assets"
  if [ -d /var/www/pterodactyl/public ]; then
    [ -d /var/www/pterodactyl/public/sparrowx ] && [ -f "${INSTALL_DIR}/public/sparrowx-logo.png" ] \
      && cp -f "${INSTALL_DIR}/public/sparrowx-logo.png" /var/www/pterodactyl/public/sparrowx/sparrowx-logo.png 2>/dev/null || true
    [ -d /var/www/pterodactyl/public/favicons ] && [ -f "${INSTALL_DIR}/public/favicon.ico" ] \
      && cp -f "${INSTALL_DIR}/public/favicon.ico" /var/www/pterodactyl/public/favicons/favicon.ico 2>/dev/null || true
    log_ok "Synced static brand assets (file copy only — zero panel/Nginx restarts)"
  fi

  echo ""
  echo -e "${C_GREEN}╔══════════════════════════════════════════════════════════════════════════╗${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}✅ SPARROWX CODE & UI BUILD UPDATE COMPLETE${C_RESET}                             ${C_GREEN}║${C_RESET}"
  echo -e "${C_GREEN}╚══════════════════════════════════════════════════════════════════════════╝${C_RESET}"
  log_ok "Deployed commit: $(git -C "${INSTALL_DIR}" rev-parse --short HEAD 2>/dev/null || echo local)"
  log_ok "Untouched (0 downtime): PostgreSQL, PostgREST, Redis, Nginx, Firewall/SSL, Game Panel & all other servers."
  echo -e "  ${C_DIM}Tip: Need full OS/SSL/Nginx/DB healing later? Run: sudo bash update.sh full${C_RESET}"
  echo ""
  exit 0
}

# Interactive mode chooser when neither 'build' nor 'full' was passed on the CLI
if [ -z "${UPDATE_MODE}" ]; then
  if [ "${AUTO_MODE}" != "true" ] && [ "${FAST_MODE}" != "true" ] && [ "${FORCE_DB_INSTALL}" != "true" ] && [ "${SPARROWX_REEXEC:-0}" != "1" ] && [ -t 0 ]; then
    echo ""
    echo -e "${C_CYAN}┌──────────────────────────────────────────────────────────────────────┐${C_RESET}"
    echo -e "${C_CYAN}│${C_RESET}  ${C_BOLD}${C_WHITE}Select SparrowX Update Mode${C_RESET}                                         ${C_CYAN}│${C_RESET}"
    echo -e "${C_CYAN}│${C_RESET}  ${C_GREEN}[1] build${C_RESET}  Code & UI only — rebuilds ONLY sparrowx-app; keeps DB,   ${C_CYAN}│${C_RESET}"
    echo -e "${C_CYAN}│${C_RESET}             Nginx, Game Panel & all other servers online/untouched   ${C_CYAN}│${C_RESET}"
    echo -e "${C_CYAN}│${C_RESET}  ${C_YELLOW}[2] full${C_RESET}   Full update.sh — complete OS, SSL, Nginx, DB & fleet     ${C_CYAN}│${C_RESET}"
    echo -e "${C_CYAN}└──────────────────────────────────────────────────────────────────────┘${C_RESET}"
    _mode_choice=""
    read -r -p "  Choose update mode [build/full] (default: build): " _mode_choice || _mode_choice="build"
    case "$(printf '%s' "${_mode_choice}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')" in
      ""|1|build|b|ui|code|app) UPDATE_MODE="build" ;;
      2|full|f) UPDATE_MODE="full" ;;
      *)
        log_warn "Unrecognized option '${_mode_choice}' — defaulting to safe 'build' mode (code & UI only)"
        UPDATE_MODE="build"
        ;;
    esac
  else
    UPDATE_MODE="full"
  fi
fi

if [ "${UPDATE_MODE}" = "build" ]; then
  run_code_build_only_update
fi

if [ "${AUTO_MODE}" != "true" ]; then
  clear 2>/dev/null || true
fi
echo -e "${C_CYAN}╔══════════════════════════════════════════════════════════════════════════╗${C_RESET}"
echo -e "${C_CYAN}║${C_RESET}  ${C_BOLD}${C_WHITE}🚀 SPARROWX A-TO-Z FULL-STACK UPDATER & SELF-HEALING DEPLOY ENGINE${C_RESET}      ${C_CYAN}║${C_RESET}"
echo -e "${C_CYAN}║${C_RESET}  ${C_DIM}Auto-Sync · Port/Docker Conflict Healer · Multi-Domain Reverse Proxy${C_RESET}    ${C_CYAN}║${C_RESET}"
echo -e "${C_CYAN}╚══════════════════════════════════════════════════════════════════════════╝${C_RESET}"
echo -e "  ${C_DIM}Path: ${INSTALL_DIR} • Host: $(hostname 2>/dev/null || echo ovh) • Mode: $([ "${AUTO_MODE}" = "true" ] && echo "AUTO" || echo "FULL")${C_RESET}"

# ==============================================================================
# STEP 1/7: Pre-Flight Sanitizer, .env Validation & Global CLI Links
# ==============================================================================
draw_progress 1 7 "Pre-Flight Sanitizer & .env"

if [ ! -e "/opt/sparrowx" ] && [ "${INSTALL_DIR}" != "/opt/sparrowx" ]; then
  ln -sfn "${INSTALL_DIR}" /opt/sparrowx 2>/dev/null || true
  log_warn "Linked /opt/sparrowx -> ${INSTALL_DIR} for legacy path compatibility"
fi

strip_crlf_all
chmod +x \
  "${INSTALL_DIR}/setup.sh" \
  "${INSTALL_DIR}/update.sh" \
  "${INSTALL_DIR}/fix.sh" \
  "${INSTALL_DIR}/mirror.sh" \
  "${INSTALL_DIR}/manage-db.sh" \
  "${INSTALL_DIR}/ovh/update.sh" \
  "${INSTALL_DIR}/ovh/fix.sh" \
  "${INSTALL_DIR}/ovh/manage-db.sh" \
  "${INSTALL_DIR}/deploy/ddos-setup.sh" \
  "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" \
  "${INSTALL_DIR}/deploy/doctor-fix.sh" \
  "${INSTALL_DIR}/scripts/"*.sh \
  "${INSTALL_DIR}/public/"*.sh \
  "${INSTALL_DIR}/public/xdp/"*.sh 2>/dev/null || true

if [ -d "/usr/local/bin" ]; then
  ln -sf "${INSTALL_DIR}/setup.sh" /usr/local/bin/sparrowx-setup 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/manage-db.sh" /usr/local/bin/sparrowx-db 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/update.sh" /usr/local/bin/sparrowx-update 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-fix 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-doctor 2>/dev/null || true
  [ -f "${INSTALL_DIR}/mirror.sh" ] && ln -sf "${INSTALL_DIR}/mirror.sh" /usr/local/bin/sparrowx-mirror 2>/dev/null || true
  if [ -f "${INSTALL_DIR}/scripts/sparrowx-coins.sh" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/scripts/sparrowx-coins.sh" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/scripts/sparrowx-coins.sh" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/scripts/sparrowx-coins.sh" /usr/local/bin/sparrowx-coins 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/scripts/sparrowx-admin.sh" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/scripts/sparrowx-admin.sh" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/scripts/sparrowx-admin.sh" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/scripts/sparrowx-admin.sh" /usr/local/bin/sparrowx-admin 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" /usr/local/bin/sparrowx-ovh-ip 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/scripts/sparrowx-net-wizard.sh" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/scripts/sparrowx-net-wizard.sh" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/scripts/sparrowx-net-wizard.sh" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/scripts/sparrowx-net-wizard.sh" /usr/local/bin/sparrowx-net-wizard 2>/dev/null || true
  fi
  [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ] && chmod +x "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" 2>/dev/null && ln -sf "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" /usr/local/bin/sparrowx-backup 2>/dev/null || true
  [ -f "${INSTALL_DIR}/deploy/secrets-vault.sh" ] && chmod +x "${INSTALL_DIR}/deploy/secrets-vault.sh" 2>/dev/null && ln -sf "${INSTALL_DIR}/deploy/secrets-vault.sh" /usr/local/bin/sparrowx-vault 2>/dev/null || true
  if [ -f "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" /usr/local/bin/sparrowx-manager 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" /usr/local/bin/sparrowx-eggs 2>/dev/null || true
    log_ok "Installed/updated Egg Manager CLI (/usr/local/bin/sparrowx-eggs)"
  fi
  [ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ] && ln -sf "${INSTALL_DIR}/deploy/ddos-setup.sh" /usr/local/bin/sparrowx-ddos 2>/dev/null || true
  [ -f "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" ] && ln -sf "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" /usr/local/bin/sparrowx-xdp 2>/dev/null || true
  if [ -f "${INSTALL_DIR}/deploy/sparrowx-noc.py" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-noc 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-master 2>/dev/null || true
  fi
  if [ -f "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" /usr/local/bin/sparrowx-gen-client 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" /usr/local/bin/sparrowx-protect-gen 2>/dev/null || true
  fi
fi

# Ensure persistent runtime data dirs exist (Shield Edge WAF policies, File Vault storage, DB backups)
mkdir -p "${INSTALL_DIR}/data/storage" "${INSTALL_DIR}/backups" 2>/dev/null || true
chmod 755 "${INSTALL_DIR}/data" "${INSTALL_DIR}/data/storage" 2>/dev/null || true

mkdir -p /etc/sparrowx 2>/dev/null || true
chmod 700 /etc/sparrowx 2>/dev/null || true
[ -f "/etc/sparrowx/app.env" ] || (umask 077; : > /etc/sparrowx/app.env)
chmod 600 /etc/sparrowx/app.env 2>/dev/null || true
SPARROWX_LAST_GOOD_ENV="/etc/sparrowx/last-good.env"
[ -f "${SPARROWX_LAST_GOOD_ENV}" ] || (umask 077; : > "${SPARROWX_LAST_GOOD_ENV}")
chmod 600 "${SPARROWX_LAST_GOOD_ENV}" 2>/dev/null || true

SPARROWX_CRITICAL_ENV_KEYS=(
  PROXMOX_API_URL
  PROXMOX_NODE
  PROXMOX_TOKEN_ID
  PROXMOX_TOKEN_SECRET
  PROXMOX_TLS_INSECURE
  PROXMOX_TLS_FINGERPRINT
  PROXMOX_BRIDGE
  PROXMOX_GATEWAY
  PROXMOX_STORAGE
  RAZORPAY_KEY_ID
  RAZORPAY_KEY_SECRET
  RAZORPAY_WEBHOOK_SECRET
  SPARROWX_UPI_ID
  SPARROWX_UPI_BRIDGE_SECRET
  GITHUB_CLIENT_ID
  GITHUB_CLIENT_SECRET
  GITHUB_CALLBACK_URL
  GITHUB_REDIRECT_URI
)

read_env_kv_file() {
  local env_file="$1" key="$2"
  [ -f "${env_file}" ] || return 0
  awk -v k="${key}" '
    {
      line = $0
      sub(/\r$/, "", line)
      sub(/^[[:space:]]*(export[[:space:]]+)?/, "", line)
      if (index(line, k "=") == 1) {
        v = substr(line, length(k) + 2)
        sub(/[[:space:]]*$/, "", v)
        if (length(v) >= 2 && ((substr(v, 1, 1) == "\"" && substr(v, length(v), 1) == "\"") ||
            (substr(v, 1, 1) == "\047" && substr(v, length(v), 1) == "\047"))) {
          v = substr(v, 2, length(v) - 2)
        }
        val = v
      }
    }
    END { if (val != "") print val }
  ' "${env_file}" 2>/dev/null || true
}

read_env_kv_text() {
  local text="$1" key="$2"
  [ -n "${text}" ] || return 0
  printf '%s\n' "${text}" | awk -v k="${key}" '
    {
      line = $0
      sub(/\r$/, "", line)
      if (index(line, k "=") == 1) {
        v = substr(line, length(k) + 2)
        sub(/[[:space:]]*$/, "", v)
        if (length(v) >= 2 && ((substr(v, 1, 1) == "\"" && substr(v, length(v), 1) == "\"") ||
            (substr(v, 1, 1) == "\047" && substr(v, length(v), 1) == "\047"))) {
          v = substr(v, 2, length(v) - 2)
        }
        val = v
      }
    }
    END { if (val != "") print val }
  ' 2>/dev/null || true
}

get_running_app_container_env() {
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && \
     docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app"; then
    local out=""
    out="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-app 2>/dev/null || true)"
    if [ -z "${out}" ]; then
      out="$(docker exec sparrowx-app env 2>/dev/null || true)"
    fi
    printf '%s' "${out}"
  fi
}

upsert_nonempty_env_kv() {
  local env_file="$1" key="$2" val="$3"
  [ -n "${env_file}" ] && [ -n "${key}" ] && [ -n "${val}" ] || return 0
  local dir
  dir="$(dirname "${env_file}")"
  mkdir -p "${dir}" 2>/dev/null || true
  if [ "${dir}" = "/etc/sparrowx" ]; then
    chmod 700 /etc/sparrowx 2>/dev/null || true
    [ -f "${env_file}" ] || (umask 077; : > "${env_file}")
  fi
  (umask 077; upsert_env_kv_file "${env_file}" "${key}" "${val}")
  if [ "${dir}" = "/etc/sparrowx" ] || [ "${env_file}" = "${INSTALL_DIR}/.env" ]; then
    chmod 600 "${env_file}" 2>/dev/null || true
  fi
}

normalize_proxmox_url() {
  local u="${1:-}"
  u="${u#"${u%%[![:space:]]*}"}"
  u="${u%"${u##*[![:space:]]}"}"
  while [[ "${u}" == */ ]]; do
    u="${u%/}"
  done
  printf '%s' "${u}"
}

normalize_proxmox_node() {
  local n="${1:-}" lower=""
  n="${n#"${n%%[![:space:]]*}"}"
  n="${n%"${n##*[![:space:]]}"}"
  lower="$(printf '%s' "${n}" | tr '[:upper:]' '[:lower:]')"
  case "${lower}" in
    ""|sg-sin|in-mum|in-bom|au-syd|de-fra|us-east|cloud|ryzen-manual-queue)
      printf 'spa'
      ;;
    *)
      printf '%s' "${n}"
      ;;
  esac
}

probe_proxmox_credentials() {
  local url node tid tsec code
  url="$(normalize_proxmox_url "${1:-}")"
  node="$(normalize_proxmox_node "${2:-}")"
  tid="${3:-}"
  tsec="${4:-}"
  if [ -z "${url}" ] || [ -z "${tid}" ] || [ -z "${tsec}" ]; then
    printf '000'
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    printf '000'
    return 0
  fi
  code="$(curl -sk --max-time 6 -o /dev/null -w '%{http_code}' \
    -H "Authorization: PVEAPIToken=${tid}=${tsec}" \
    -H "Accept: application/json" \
    "${url%/}/api2/json/nodes/${node}/status" 2>/dev/null || echo '000')"
  [ -z "${code}" ] && code="000"
  printf '%s' "${code}"
}

snapshot_last_good_env() {
  local env_file="${INSTALL_DIR}/.env"
  local app_env="/etc/sparrowx/app.env"
  local k val
  mkdir -p /etc/sparrowx 2>/dev/null || true
  chmod 700 /etc/sparrowx 2>/dev/null || true
  [ -f "${SPARROWX_LAST_GOOD_ENV}" ] || (umask 077; : > "${SPARROWX_LAST_GOOD_ENV}")
  chmod 600 "${SPARROWX_LAST_GOOD_ENV}" 2>/dev/null || true

  for k in "${SPARROWX_CRITICAL_ENV_KEYS[@]}"; do
    val="$(read_env_kv_file "${env_file}" "${k}")"
    [ -z "${val}" ] && val="$(read_env_kv_file "${app_env}" "${k}")"
    [ -z "${val}" ] && val="${!k:-}"
    if [ "${k}" = "PROXMOX_API_URL" ] && [ -n "${val}" ]; then
      val="$(normalize_proxmox_url "${val}")"
    elif [ "${k}" = "PROXMOX_NODE" ] && [ -n "${val}" ]; then
      val="$(normalize_proxmox_node "${val}")"
    elif [ "${k}" = "RAZORPAY_KEY_ID" ] || [ "${k}" = "RAZORPAY_KEY_SECRET" ] || \
         [ "${k}" = "RAZORPAY_WEBHOOK_SECRET" ] || [ "${k}" = "SPARROWX_UPI_ID" ] || \
         [ "${k}" = "SPARROWX_UPI_BRIDGE_SECRET" ]; then
      val="$(normalize_payment_val "${val}")"
    fi
    if [ -n "${val}" ]; then
      upsert_nonempty_env_kv "${SPARROWX_LAST_GOOD_ENV}" "${k}" "${val}"
    fi
  done
  chmod 600 "${SPARROWX_LAST_GOOD_ENV}" 2>/dev/null || true
}

sync_proxmox_keys_from_source() {
  local mode="$1" src="$2" norm_url="$3" norm_node="$4"
  local env_file="${INSTALL_DIR}/.env"
  local app_env="/etc/sparrowx/app.env"
  local pve_keys=(
    PROXMOX_API_URL
    PROXMOX_NODE
    PROXMOX_TOKEN_ID
    PROXMOX_TOKEN_SECRET
    PROXMOX_TLS_INSECURE
    PROXMOX_TLS_FINGERPRINT
    PROXMOX_BRIDGE
    PROXMOX_GATEWAY
    PROXMOX_STORAGE
  )
  local k val
  for k in "${pve_keys[@]}"; do
    if [ "${mode}" = "file" ]; then
      val="$(read_env_kv_file "${src}" "${k}")"
    else
      val="$(read_env_kv_text "${src}" "${k}")"
    fi
    case "${k}" in
      PROXMOX_API_URL)
        [ -n "${norm_url}" ] && val="${norm_url}"
        ;;
      PROXMOX_NODE)
        [ -n "${norm_node}" ] && val="${norm_node}"
        ;;
      PROXMOX_TOKEN_ID)
        if [ -z "${val}" ]; then
          [ "${mode}" = "file" ] && val="$(read_env_kv_file "${src}" "PVE_TOKEN_ID")" || val="$(read_env_kv_text "${src}" "PVE_TOKEN_ID")"
        fi
        ;;
      PROXMOX_TOKEN_SECRET)
        if [ -z "${val}" ]; then
          [ "${mode}" = "file" ] && val="$(read_env_kv_file "${src}" "PVE_TOKEN_SECRET")" || val="$(read_env_kv_text "${src}" "PVE_TOKEN_SECRET")"
        fi
        ;;
      PROXMOX_TLS_FINGERPRINT)
        if [ -z "${val}" ]; then
          [ "${mode}" = "file" ] && val="$(read_env_kv_file "${src}" "PVE_TLS_FINGERPRINT")" || val="$(read_env_kv_text "${src}" "PVE_TLS_FINGERPRINT")"
        fi
        ;;
    esac
    if [ -n "${val}" ]; then
      upsert_nonempty_env_kv "${env_file}" "${k}" "${val}"
      upsert_nonempty_env_kv "${app_env}" "${k}" "${val}"
      upsert_nonempty_env_kv "${SPARROWX_LAST_GOOD_ENV}" "${k}" "${val}"
      export "${k}=${val}"
    fi
  done
}

auto_heal_proxmox_env() {
  local env_file="${INSTALL_DIR}/.env"
  local app_env="/etc/sparrowx/app.env"
  local cur_url cur_node cur_tid cur_tsec norm_url norm_node cur_http

  cur_url="$(read_env_kv_file "${env_file}" "PROXMOX_API_URL")"
  [ -z "${cur_url}" ] && cur_url="$(read_env_kv_file "${env_file}" "PVE_URL")"
  cur_node="$(read_env_kv_file "${env_file}" "PROXMOX_NODE")"
  [ -z "${cur_node}" ] && cur_node="$(read_env_kv_file "${env_file}" "PVE_NODE")"
  cur_tid="$(read_env_kv_file "${env_file}" "PROXMOX_TOKEN_ID")"
  [ -z "${cur_tid}" ] && cur_tid="$(read_env_kv_file "${env_file}" "PVE_TOKEN_ID")"
  cur_tsec="$(read_env_kv_file "${env_file}" "PROXMOX_TOKEN_SECRET")"
  [ -z "${cur_tsec}" ] && cur_tsec="$(read_env_kv_file "${env_file}" "PVE_TOKEN_SECRET")"

  norm_url="$(normalize_proxmox_url "${cur_url}")"
  norm_node="$(normalize_proxmox_node "${cur_node}")"

  if [ -n "${cur_url}" ] && [ "${cur_url}" != "${norm_url}" ]; then
    upsert_nonempty_env_kv "${env_file}" "PROXMOX_API_URL" "${norm_url}"
    export PROXMOX_API_URL="${norm_url}"
  fi
  if [ -n "${cur_node}" ] && [ "${cur_node}" != "${norm_node}" ]; then
    log_warn "Normalized PROXMOX_NODE '${cur_node}' -> '${norm_node}'"
    upsert_nonempty_env_kv "${env_file}" "PROXMOX_NODE" "${norm_node}"
    export PROXMOX_NODE="${norm_node}"
  fi

  cur_http="$(probe_proxmox_credentials "${norm_url}" "${norm_node}" "${cur_tid}" "${cur_tsec}")"
  if [ "${cur_http}" = "200" ]; then
    sync_proxmox_keys_from_source "file" "${env_file}" "${norm_url}" "${norm_node}"
    log_ok "Proxmox credentials verified live (HTTP 200 on node ${norm_node}) — synced to /etc/sparrowx/app.env & last-good.env"
    return 0
  fi

  # Current .env failed live probe — test fallback candidates in priority order
  local cand_file cand_url cand_node cand_tid cand_tsec cand_http
  for cand_file in "${app_env}" "${SPARROWX_LAST_GOOD_ENV}"; do
    [ -s "${cand_file}" ] || continue
    cand_url="$(read_env_kv_file "${cand_file}" "PROXMOX_API_URL")"
    [ -z "${cand_url}" ] && cand_url="$(read_env_kv_file "${cand_file}" "PVE_URL")"
    cand_node="$(read_env_kv_file "${cand_file}" "PROXMOX_NODE")"
    [ -z "${cand_node}" ] && cand_node="$(read_env_kv_file "${cand_file}" "PVE_NODE")"
    cand_tid="$(read_env_kv_file "${cand_file}" "PROXMOX_TOKEN_ID")"
    [ -z "${cand_tid}" ] && cand_tid="$(read_env_kv_file "${cand_file}" "PVE_TOKEN_ID")"
    cand_tsec="$(read_env_kv_file "${cand_file}" "PROXMOX_TOKEN_SECRET")"
    [ -z "${cand_tsec}" ] && cand_tsec="$(read_env_kv_file "${cand_file}" "PVE_TOKEN_SECRET")"

    cand_url="$(normalize_proxmox_url "${cand_url}")"
    cand_node="$(normalize_proxmox_node "${cand_node}")"
    cand_http="$(probe_proxmox_credentials "${cand_url}" "${cand_node}" "${cand_tid}" "${cand_tsec}")"
    if [ "${cand_http}" = "200" ]; then
      sync_proxmox_keys_from_source "file" "${cand_file}" "${cand_url}" "${cand_node}"
      log_warn "Self-healed Proxmox credentials from ${cand_file} (HTTP 200 on node ${cand_node}) -> synced .env, /etc/sparrowx/app.env & last-good.env"
      return 0
    fi
  done

  local ctr_env=""
  ctr_env="$(get_running_app_container_env)"
  if [ -n "${ctr_env}" ]; then
    cand_url="$(read_env_kv_text "${ctr_env}" "PROXMOX_API_URL")"
    [ -z "${cand_url}" ] && cand_url="$(read_env_kv_text "${ctr_env}" "PVE_URL")"
    cand_node="$(read_env_kv_text "${ctr_env}" "PROXMOX_NODE")"
    [ -z "${cand_node}" ] && cand_node="$(read_env_kv_text "${ctr_env}" "PVE_NODE")"
    cand_tid="$(read_env_kv_text "${ctr_env}" "PROXMOX_TOKEN_ID")"
    [ -z "${cand_tid}" ] && cand_tid="$(read_env_kv_text "${ctr_env}" "PVE_TOKEN_ID")"
    cand_tsec="$(read_env_kv_text "${ctr_env}" "PROXMOX_TOKEN_SECRET")"
    [ -z "${cand_tsec}" ] && cand_tsec="$(read_env_kv_text "${ctr_env}" "PVE_TOKEN_SECRET")"

    cand_url="$(normalize_proxmox_url "${cand_url}")"
    cand_node="$(normalize_proxmox_node "${cand_node}")"
    cand_http="$(probe_proxmox_credentials "${cand_url}" "${cand_node}" "${cand_tid}" "${cand_tsec}")"
    if [ "${cand_http}" = "200" ]; then
      sync_proxmox_keys_from_source "text" "${ctr_env}" "${cand_url}" "${cand_node}"
      log_warn "Self-healed Proxmox credentials from running sparrowx-app container (HTTP 200 on node ${cand_node}) -> synced .env, /etc/sparrowx/app.env & last-good.env"
      return 0
    fi
  fi

  # Even if Proxmox is temporarily unreachable, restore any missing non-empty keys into .env without overwriting existing values
  local pve_k pve_cur pve_rec
  for pve_k in PROXMOX_API_URL PROXMOX_NODE PROXMOX_TOKEN_ID PROXMOX_TOKEN_SECRET PROXMOX_TLS_INSECURE PROXMOX_TLS_FINGERPRINT PROXMOX_BRIDGE PROXMOX_GATEWAY PROXMOX_STORAGE; do
    pve_cur="$(read_env_kv_file "${env_file}" "${pve_k}")"
    if [ -z "${pve_cur}" ]; then
      pve_rec="$(read_env_kv_file "${app_env}" "${pve_k}")"
      [ -z "${pve_rec}" ] && pve_rec="$(read_env_kv_file "${SPARROWX_LAST_GOOD_ENV}" "${pve_k}")"
      [ -z "${pve_rec}" ] && [ -n "${ctr_env}" ] && pve_rec="$(read_env_kv_text "${ctr_env}" "${pve_k}")"
      if [ "${pve_k}" = "PROXMOX_API_URL" ] && [ -n "${pve_rec}" ]; then
        pve_rec="$(normalize_proxmox_url "${pve_rec}")"
      elif [ "${pve_k}" = "PROXMOX_NODE" ] && [ -n "${pve_rec}" ]; then
        pve_rec="$(normalize_proxmox_node "${pve_rec}")"
      fi
      if [ -n "${pve_rec}" ]; then
        upsert_nonempty_env_kv "${env_file}" "${pve_k}" "${pve_rec}"
        export "${pve_k}=${pve_rec}"
      fi
    fi
  done
  return 1
}

normalize_payment_val() {
  local v="${1:-}"
  v="${v//$'\r'/}"
  local prev=""
  while [ "${v}" != "${prev}" ]; do
    prev="${v}"
    v="${v#"${v%%[![:space:]]*}"}"
    v="${v%"${v##*[![:space:]]}"}"
    if [ "${#v}" -ge 2 ]; then
      if { [ "${v:0:1}" = '"' ] && [ "${v: -1}" = '"' ]; } || \
         { [ "${v:0:1}" = "'" ] && [ "${v: -1}" = "'" ]; }; then
        v="${v:1:${#v}-2}"
      fi
    fi
  done
  printf '%s' "${v}"
}

read_payment_key_from_source() {
  local mode="$1" src="$2" canonical="$3" alias_key="${4:-}"
  local val=""
  if [ "${mode}" = "file" ]; then
    [ -s "${src}" ] || return 0
    val="$(read_env_kv_file "${src}" "${canonical}")"
    if [ -z "${val}" ] && [ -n "${alias_key}" ]; then
      val="$(read_env_kv_file "${src}" "${alias_key}")"
    fi
  else
    [ -n "${src}" ] || return 0
    val="$(read_env_kv_text "${src}" "${canonical}")"
    if [ -z "${val}" ] && [ -n "${alias_key}" ]; then
      val="$(read_env_kv_text "${src}" "${alias_key}")"
    fi
  fi
  normalize_payment_val "${val}"
}

probe_razorpay_credentials() {
  local rzp_id rzp_sec code
  rzp_id="$(normalize_payment_val "${1:-}")"
  rzp_sec="$(normalize_payment_val "${2:-}")"
  if [ -z "${rzp_id}" ] || [ -z "${rzp_sec}" ]; then
    printf '000'
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    printf '000'
    return 0
  fi
  code="$(curl -sS -o /dev/null -w "%{http_code}" --max-time 8 \
    -u "${rzp_id}:${rzp_sec}" \
    "https://api.razorpay.com/v1/orders?count=1" 2>/dev/null || echo '000')"
  [ -z "${code}" ] && code="000"
  printf '%s' "${code}"
}

persist_payment_kv_all() {
  local key="$1" val="$2"
  local env_file="${INSTALL_DIR}/.env"
  local app_env="/etc/sparrowx/app.env"
  val="$(normalize_payment_val "${val}")"
  [ -n "${key}" ] && [ -n "${val}" ] || return 0
  upsert_nonempty_env_kv "${env_file}" "${key}" "${val}"
  upsert_nonempty_env_kv "${app_env}" "${key}" "${val}"
  upsert_nonempty_env_kv "${SPARROWX_LAST_GOOD_ENV}" "${key}" "${val}"
  export "${key}=${val}"
}

auto_heal_payment_env() {
  local env_file="${INSTALL_DIR}/.env"
  local app_env="/etc/sparrowx/app.env"
  local ctr_env=""
  ctr_env="$(get_running_app_container_env)"

  # 1. Live-probe Razorpay credentials from .env first, then fallback candidates:
  #    /etc/sparrowx/app.env -> /etc/sparrowx/last-good.env -> running sparrowx-app container
  local cur_id cur_sec cur_http=""
  local rzp_verified="false" rzp_healed="false" rzp_net_unreachable="false"
  local rzp_win_id="" rzp_win_sec="" rzp_win_src="" rzp_last_http=""

  cur_id="$(read_payment_key_from_source "file" "${env_file}" "RAZORPAY_KEY_ID" "SPARROWX_RAZORPAY_KEY_ID")"
  cur_sec="$(read_payment_key_from_source "file" "${env_file}" "RAZORPAY_KEY_SECRET" "SPARROWX_RAZORPAY_KEY_SECRET")"

  if [ -n "${cur_id}" ] && [ -n "${cur_sec}" ]; then
    cur_http="$(probe_razorpay_credentials "${cur_id}" "${cur_sec}")"
    rzp_last_http="${cur_http}"
    if [ "${cur_http}" = "200" ]; then
      rzp_verified="true"
      rzp_win_id="${cur_id}"
      rzp_win_sec="${cur_sec}"
      rzp_win_src="${env_file}"
    elif [ "${cur_http}" = "000" ]; then
      rzp_net_unreachable="true"
    fi
  fi

  if [ "${rzp_verified}" != "true" ]; then
    local cand_file cand_id cand_sec cand_http
    for cand_file in "${app_env}" "${SPARROWX_LAST_GOOD_ENV}"; do
      [ -s "${cand_file}" ] || continue
      cand_id="$(read_payment_key_from_source "file" "${cand_file}" "RAZORPAY_KEY_ID" "SPARROWX_RAZORPAY_KEY_ID")"
      cand_sec="$(read_payment_key_from_source "file" "${cand_file}" "RAZORPAY_KEY_SECRET" "SPARROWX_RAZORPAY_KEY_SECRET")"
      [ -n "${cand_id}" ] && [ -n "${cand_sec}" ] || continue
      if [ "${cand_id}" = "${cur_id}" ] && [ "${cand_sec}" = "${cur_sec}" ] && [ -n "${cur_http}" ]; then
        continue
      fi
      cand_http="$(probe_razorpay_credentials "${cand_id}" "${cand_sec}")"
      rzp_last_http="${cand_http}"
      if [ "${cand_http}" = "200" ]; then
        rzp_verified="true"
        rzp_healed="true"
        rzp_win_id="${cand_id}"
        rzp_win_sec="${cand_sec}"
        rzp_win_src="${cand_file}"
        break
      elif [ "${cand_http}" = "000" ]; then
        rzp_net_unreachable="true"
      fi
    done
  fi

  if [ "${rzp_verified}" != "true" ] && [ -n "${ctr_env}" ]; then
    local ctr_id ctr_sec ctr_http
    ctr_id="$(read_payment_key_from_source "text" "${ctr_env}" "RAZORPAY_KEY_ID" "SPARROWX_RAZORPAY_KEY_ID")"
    ctr_sec="$(read_payment_key_from_source "text" "${ctr_env}" "RAZORPAY_KEY_SECRET" "SPARROWX_RAZORPAY_KEY_SECRET")"
    if [ -n "${ctr_id}" ] && [ -n "${ctr_sec}" ]; then
      if [ "${ctr_id}" != "${cur_id}" ] || [ "${ctr_sec}" != "${cur_sec}" ] || [ -z "${cur_http}" ]; then
        ctr_http="$(probe_razorpay_credentials "${ctr_id}" "${ctr_sec}")"
        rzp_last_http="${ctr_http}"
        if [ "${ctr_http}" = "200" ]; then
          rzp_verified="true"
          rzp_healed="true"
          rzp_win_id="${ctr_id}"
          rzp_win_sec="${ctr_sec}"
          rzp_win_src="running sparrowx-app container"
        elif [ "${ctr_http}" = "000" ]; then
          rzp_net_unreachable="true"
        fi
      fi
    fi
  fi

  # 2. Apply verified Razorpay pair OR gracefully preserve non-empty keys without wiping
  if [ "${rzp_verified}" = "true" ]; then
    persist_payment_kv_all "RAZORPAY_KEY_ID" "${rzp_win_id}"
    persist_payment_kv_all "RAZORPAY_KEY_SECRET" "${rzp_win_sec}"
    if [ "${rzp_healed}" = "true" ]; then
      log_warn "Self-healed Razorpay API credentials from ${rzp_win_src} (live HTTP 200) -> synced .env, /etc/sparrowx/app.env & last-good.env"
    else
      log_ok "Razorpay API credentials verified live (HTTP 200) — synced .env, /etc/sparrowx/app.env & last-good.env"
    fi
  else
    # Preserve any non-empty RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET (normalized, never wiped)
    local rk ralias rval
    for rk in RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET; do
      ralias="SPARROWX_${rk}"
      rval="$(read_payment_key_from_source "file" "${env_file}" "${rk}" "${ralias}")"
      [ -z "${rval}" ] && rval="$(read_payment_key_from_source "file" "${app_env}" "${rk}" "${ralias}")"
      [ -z "${rval}" ] && rval="$(read_payment_key_from_source "file" "${SPARROWX_LAST_GOOD_ENV}" "${rk}" "${ralias}")"
      [ -z "${rval}" ] && [ -n "${ctr_env}" ] && rval="$(read_payment_key_from_source "text" "${ctr_env}" "${rk}" "${ralias}")"
      [ -z "${rval}" ] && rval="$(normalize_payment_val "${!rk:-${!ralias:-}}")"
      if [ -n "${rval}" ]; then
        persist_payment_kv_all "${rk}" "${rval}"
      fi
    done

    if [ "${rzp_net_unreachable}" = "true" ]; then
      log_warn "Razorpay API unreachable during live probe (HTTP 000) — preserved existing non-empty credentials across .env, /etc/sparrowx/app.env & last-good.env"
    elif [ -t 0 ] && [ "${AUTO_MODE:-false}" != "true" ] && [ "${SPARROWX_RAZORPAY_PROMPTED:-false}" != "true" ]; then
      SPARROWX_RAZORPAY_PROMPTED="true"
      local _rzp_ans=""
      read -r -p "  Razorpay API keys missing or unauthorized (HTTP ${rzp_last_http:-none}). Enter Razorpay credentials now? [y/N]: " _rzp_ans || _rzp_ans=""
      case "${_rzp_ans}" in
        [yY]|[yY][eE][sS])
          local _in_id="" _in_sec="" _in_wh="" _new_http=""
          read -r -p "  RAZORPAY_KEY_ID (blank to skip & keep existing): " _in_id || _in_id=""
          read -r -s -p "  RAZORPAY_KEY_SECRET (blank to skip & keep existing): " _in_sec || _in_sec=""
          echo ""
          read -r -s -p "  RAZORPAY_WEBHOOK_SECRET (blank to skip & keep existing): " _in_wh || _in_wh=""
          echo ""
          _in_id="$(normalize_payment_val "${_in_id}")"
          _in_sec="$(normalize_payment_val "${_in_sec}")"
          _in_wh="$(normalize_payment_val "${_in_wh}")"
          [ -n "${_in_id}" ] && persist_payment_kv_all "RAZORPAY_KEY_ID" "${_in_id}"
          [ -n "${_in_sec}" ] && persist_payment_kv_all "RAZORPAY_KEY_SECRET" "${_in_sec}"
          [ -n "${_in_wh}" ] && persist_payment_kv_all "RAZORPAY_WEBHOOK_SECRET" "${_in_wh}"
          if [ -n "${RAZORPAY_KEY_ID:-}" ] && [ -n "${RAZORPAY_KEY_SECRET:-}" ]; then
            _new_http="$(probe_razorpay_credentials "${RAZORPAY_KEY_ID}" "${RAZORPAY_KEY_SECRET}")"
            if [ "${_new_http}" = "200" ]; then
              log_ok "Entered Razorpay API credentials verified live (HTTP 200) — persisted to .env, /etc/sparrowx/app.env & last-good.env"
            else
              log_warn "Saved Razorpay credentials, but live probe returned HTTP ${_new_http} (verify key pair in Razorpay Dashboard)"
            fi
          fi
          ;;
        *)
          log_warn "Skipped Razorpay credential prompt — existing values preserved (configure RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET & RAZORPAY_WEBHOOK_SECRET in ${env_file} or /etc/sparrowx/app.env)"
          ;;
      esac
    else
      log_warn "Razorpay API credentials missing or unauthorized (HTTP ${rzp_last_http:-none}) — set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET & RAZORPAY_WEBHOOK_SECRET in ${env_file} or /etc/sparrowx/app.env"
    fi
  fi

  # 3. Sync & normalize RAZORPAY_WEBHOOK_SECRET, SPARROWX_UPI_ID, SPARROWX_UPI_BRIDGE_SECRET
  local extra_keys=(
    RAZORPAY_WEBHOOK_SECRET
    SPARROWX_UPI_ID
    SPARROWX_UPI_BRIDGE_SECRET
  )
  local k alias_k val src recovered=0
  for k in "${extra_keys[@]}"; do
    alias_k=""
    [ "${k}" = "RAZORPAY_WEBHOOK_SECRET" ] && alias_k="SPARROWX_RAZORPAY_WEBHOOK_SECRET"
    val=""
    src=""
    if [ "${k}" = "RAZORPAY_WEBHOOK_SECRET" ] && [ -n "${rzp_win_src}" ]; then
      if [ "${rzp_win_src}" = "running sparrowx-app container" ]; then
        val="$(read_payment_key_from_source "text" "${ctr_env}" "${k}" "${alias_k}")"
      else
        val="$(read_payment_key_from_source "file" "${rzp_win_src}" "${k}" "${alias_k}")"
      fi
      [ -n "${val}" ] && [ "${rzp_win_src}" != "${env_file}" ] && src="${rzp_win_src}"
    fi
    if [ -z "${val}" ]; then
      val="$(read_payment_key_from_source "file" "${env_file}" "${k}" "${alias_k}")"
    fi
    if [ -z "${val}" ]; then
      val="$(read_payment_key_from_source "file" "${app_env}" "${k}" "${alias_k}")"
      [ -n "${val}" ] && src="/etc/sparrowx/app.env"
    fi
    if [ -z "${val}" ]; then
      val="$(read_payment_key_from_source "file" "${SPARROWX_LAST_GOOD_ENV}" "${k}" "${alias_k}")"
      [ -n "${val}" ] && src="${SPARROWX_LAST_GOOD_ENV}"
    fi
    if [ -z "${val}" ] && [ -n "${ctr_env}" ]; then
      val="$(read_payment_key_from_source "text" "${ctr_env}" "${k}" "${alias_k}")"
      [ -n "${val}" ] && src="sparrowx-app container"
    fi
    if [ -z "${val}" ]; then
      if [ -n "${!k:-}" ]; then
        val="$(normalize_payment_val "${!k}")"
        [ -n "${val}" ] && src="environment"
      elif [ -n "${alias_k}" ] && [ -n "${!alias_k:-}" ]; then
        val="$(normalize_payment_val "${!alias_k}")"
        [ -n "${val}" ] && src="environment"
      fi
    fi

    if [ -n "${val}" ]; then
      [ -n "${src}" ] && recovered=$((recovered + 1))
      persist_payment_kv_all "${k}" "${val}"
    fi
  done

  if [ -z "${SPARROWX_UPI_BRIDGE_SECRET:-}" ]; then
    local gen_upi_secret=""
    gen_upi_secret="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    if [ -n "${gen_upi_secret}" ]; then
      persist_payment_kv_all "SPARROWX_UPI_BRIDGE_SECRET" "${gen_upi_secret}"
      log_warn "Auto-generated 64-hex SPARROWX_UPI_BRIDGE_SECRET -> persisted to .env, /etc/sparrowx/app.env & last-good.env"
    fi
  fi

  if [ "${recovered}" -gt 0 ]; then
    log_warn "Self-healed ${recovered} Payment Webhook / UPI env key(s) -> synced .env, /etc/sparrowx/app.env & last-good.env"
  fi
}

load_env_file() {
  local f="$1" line="" key="" val=""
  [ -f "$f" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ""|\#*) continue ;;
    esac
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[2]}"
      val="${BASH_REMATCH[3]}"
      if [[ "$val" =~ ^\"(.*)\"[[:space:]]*$ ]]; then
        val="${BASH_REMATCH[1]}"
      elif [[ "$val" =~ ^\'(.*)\'[[:space:]]*$ ]]; then
        val="${BASH_REMATCH[1]}"
      fi
      export "${key}=${val}"
    fi
  done < "$f"
}

load_env_file "${INSTALL_DIR}/.env"
# Load /etc/sparrowx/app.env LAST so operator production secrets (GitHub/Google OAuth, Proxmox, AI, SMTP)
# always override any blank template keys in ${INSTALL_DIR}/.env
load_env_file "/etc/sparrowx/app.env"
load_env_file "/etc/sparrowx/cf.env"

# Encode credentials before embedding them in a PostgreSQL URI. Compose does
# not URL-encode interpolated values, so characters such as @, :, /, #, and %
# otherwise make PostgREST authenticate with a different password.
urlencode_component() {
  local LC_ALL=C input="$1" output="" char code escaped i
  for ((i = 0; i < ${#input}; i++)); do
    char="${input:i:1}"
    case "${char}" in
      [a-zA-Z0-9.~_-]) output+="${char}" ;;
      *)
        printf -v code '%d' "'${char}"
        printf -v escaped '%%%02X' "${code}"
        output+="${escaped}"
        ;;
    esac
  done
  printf '%s' "${output}"
}

# Authenticate the Proxmox probe using the same strict TLS rules as the app.
# Normal CA/hostname verification is mandatory unless an explicit certificate
# fingerprint pin is configured. Never fall back to an insecure curl request.
probe_proxmox_api() {
  local probe_node="$1"
  command -v node >/dev/null 2>&1 || { echo 000; return 0; }
  PROBE_NODE="${probe_node}" node <<'NODE_PROBE'
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');
let target;
try {
  target = new URL(process.env.PROXMOX_API_URL || process.env.PVE_URL || '');
  if (target.protocol !== 'https:') throw new Error('https-required');
} catch { process.stdout.write('000'); process.exit(0); }
const tokenId = process.env.PROXMOX_TOKEN_ID || process.env.PVE_TOKEN_ID || '';
const tokenSecret = process.env.PROXMOX_TOKEN_SECRET || process.env.PVE_TOKEN_SECRET || '';
const pin = (process.env.PROXMOX_TLS_FINGERPRINT || process.env.PVE_TLS_FINGERPRINT || '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
if (!tokenId || !tokenSecret) { process.stdout.write('000'); process.exit(0); }
target.pathname = `${target.pathname.replace(/\/$/, '')}/api2/json/nodes/${encodeURIComponent(process.env.PROBE_NODE || 'spa')}/qemu`;
target.search = '';
let finished = false;
const finish = (status) => { if (!finished) { finished = true; process.stdout.write(String(status)); } };
let agent = false;
if (pin) {
  agent = new https.Agent({ keepAlive: false });
  // Do not hand the socket to HTTPS (and therefore do not send the token)
  // until the peer certificate fingerprint has been verified.
  agent.createConnection = (options, callback) => {
    let callbackCalled = false;
    const socket = tls.connect({ ...options, servername: target.hostname, rejectUnauthorized: false });
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(true);
      const actual = (cert && cert.fingerprint256 || '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
      const expected = Buffer.from(pin, 'hex');
      const received = Buffer.from(actual, 'hex');
      if (!actual || expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
        callbackCalled = true;
        callback(new Error('TLS fingerprint mismatch'));
        socket.destroy();
        return;
      }
      callbackCalled = true;
      callback(null, socket);
    });
    socket.once('error', (error) => {
      if (!callbackCalled) { callbackCalled = true; callback(error); }
    });
    return socket;
  };
}
const req = https.request(target, {
  method: 'GET', timeout: 5000, agent,
  headers: { Authorization: `PVEAPIToken=${tokenId}=${tokenSecret}`, Accept: 'application/json' },
}, (res) => {
  res.resume();
  res.on('end', () => finish(res.statusCode || '000'));
});
req.on('timeout', () => req.destroy());
req.on('error', () => finish('000'));
req.end();
NODE_PROBE
}

# Self-heal sparrowx-noc-alerts.service (uses explicit /usr/bin/python3 to prevent status=203/EXEC forever)
if [ -f "${INSTALL_DIR}/deploy/sparrowx-noc.py" ] && [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1; then
  _NOC_PY3="$(command -v python3 || echo /usr/bin/python3)"
  if [ -x "${_NOC_PY3}" ] && { [ -n "${SPARROWX_DISCORD_WEBHOOK_URL:-}" ] || [ -n "${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-}" ] || [ -f "/etc/systemd/system/sparrowx-noc-alerts.service" ]; }; then
    cat > /etc/systemd/system/sparrowx-noc-alerts.service <<EOF_NOCSVC
[Unit]
Description=SparrowX Master NOC 24/7 Discord Alerting Daemon
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=-${INSTALL_DIR}/.env
EnvironmentFile=-/etc/sparrowx/app.env
ExecStart=${_NOC_PY3} /usr/local/bin/sparrowx-noc --daemon --autoguard monitor --discord-interval 0
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF_NOCSVC
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl enable --now sparrowx-noc-alerts.service >/dev/null 2>&1 || systemctl restart sparrowx-noc-alerts.service >/dev/null 2>&1 || true
  fi
fi

if declare -F detect_public_ipv4_smart >/dev/null 2>&1; then
  detect_public_ipv4_smart
else
  DETECTED_IP="$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || curl -4 -fsS --max-time 4 https://ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
  SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP:-${DETECTED_IP}}"
  [ -z "${SPARROWX_PUBLIC_IP}" ] && SPARROWX_PUBLIC_IP="${DETECTED_IP}"
fi

if [ -z "${SPARROWX_DOMAIN:-}" ]; then
  EXISTING_ZONE="$(ls -1 "${INSTALL_DIR}"/ovh/dns/db.* /etc/bind/zones/db.* 2>/dev/null | head -n 1 || true)"
  if [ -n "${EXISTING_ZONE}" ]; then
    SPARROWX_DOMAIN="$(basename "${EXISTING_ZONE}" | sed 's/^db\.//')"
  elif [ -f "${INSTALL_DIR}/ovh/nginx.conf" ]; then
    SPARROWX_DOMAIN="$(awk '/server_name/ {print $2; exit}' "${INSTALL_DIR}/ovh/nginx.conf" | tr -d ';' || true)"
  fi
fi
SPARROWX_DOMAIN="$(echo "${SPARROWX_DOMAIN:-sparrowx.net}" | sed -E 's#^https?://##; s#/.*$##' | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
if [ -z "${SPARROWX_DOMAIN}" ] || [ "${SPARROWX_DOMAIN}" = "_" ]; then
  SPARROWX_DOMAIN="sparrowx.net"
fi

SPARROWX_STUDIO_DOMAIN="$(echo "${SPARROWX_STUDIO_DOMAIN:-db.${SPARROWX_DOMAIN}}" | sed -E 's#^https?://##; s#/.*$##' | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
if [ -z "${SPARROWX_STUDIO_DOMAIN}" ] || [ "${SPARROWX_STUDIO_DOMAIN}" = "${SPARROWX_DOMAIN}" ]; then
  SPARROWX_STUDIO_DOMAIN="db.${SPARROWX_DOMAIN}"
fi

HTTP_PORT="${HTTP_PORT:-80}"
HTTPS_PORT="${HTTPS_PORT:-443}"
APP_HOST_PORT="${APP_HOST_PORT:-3000}"
PGRST_HOST_PORT="${PGRST_HOST_PORT:-3001}"
PG_HOST_PORT="${PG_HOST_PORT:-5432}"
DOMAIN_GAME_WEB="${DOMAIN_GAME_WEB:-game.${SPARROWX_DOMAIN}}"
DOMAIN_GAME_DASH="${DOMAIN_GAME_DASH:-game.dash.${SPARROWX_DOMAIN}}"
DOMAIN_GAME_FREE="${DOMAIN_GAME_FREE:-free.${SPARROWX_DOMAIN}}"
DOMAIN_INFRA="${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN}}"
DOMAIN_AI="${DOMAIN_AI:-ai.${SPARROWX_DOMAIN}}"
DOMAIN_DEPLOY="${DOMAIN_DEPLOY:-deploy.${SPARROWX_DOMAIN}}"
DOMAIN_DPDP="${DOMAIN_DPDP:-dpdp.${SPARROWX_DOMAIN}}"
DOMAIN_CONSOLE="${DOMAIN_CONSOLE:-console.${SPARROWX_DOMAIN}}"
DOMAIN_ADMIN="${DOMAIN_ADMIN:-admin.${SPARROWX_DOMAIN}}"
DOMAIN_PHP="${DOMAIN_PHP:-php.${SPARROWX_DOMAIN}}"
DOMAIN_GAMESEC="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN}}"
GAMESEC_REPO_URL="${GAMESEC_REPO_URL:-https://github.com/cybersync-fxfx/sbs-detrion-landing.git}"
GAMESEC_DIR="${GAMESEC_DIR:-/opt/sparrowx-gamesec}"
GAMESEC_UPSTREAM_URL="${GAMESEC_UPSTREAM_URL:-}"
GAMESEC_PORT="${GAMESEC_PORT:-3005}"
if port_held_by_other "${GAMESEC_PORT}" "sparrowx-gamesec"; then
  GAMESEC_PORT="$(find_next_free_port 3015)"
fi
DOMAIN_NETSEC="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}"
NETSEC_REPO_URL="${NETSEC_REPO_URL:-https://github.com/cybersync-fxfx/saprrowx.sbs.git}"
NETSEC_DIR="${NETSEC_DIR:-/opt/sparrowx-netsec}"
NETSEC_UPSTREAM_URL="${NETSEC_UPSTREAM_URL:-}"
NETSEC_PORT="${NETSEC_PORT:-3006}"
if port_held_by_other "${NETSEC_PORT}" "sparrowx-netsec"; then
  NETSEC_PORT="$(find_next_free_port 3026)"
fi
if [ -z "${DOMAIN_GAME:-}" ] || [ "${DOMAIN_GAME}" = "game.${SPARROWX_DOMAIN}" ]; then
  DOMAIN_GAME="game.panel.${SPARROWX_DOMAIN}"
fi
PTERO_PORT="${PTERO_PORT:-8090}"
POSTGRES_USER="${POSTGRES_USER:-sparrowx}"
_APP_ENV_HAS_POSTGRES_PASSWORD="false"
if grep -q '^POSTGRES_PASSWORD=' "/etc/sparrowx/app.env" 2>/dev/null; then
  _APP_ENV_HAS_POSTGRES_PASSWORD="true"
fi
if [ -z "${POSTGRES_PASSWORD:-}" ] || [ "${#POSTGRES_PASSWORD}" -lt 12 ] || [ "${POSTGRES_PASSWORD}" = "sparrowx_ovh_secret_2026" ] || [ "${POSTGRES_PASSWORD}" = "SparrowxMasterSecretPass2026!" ]; then
  if [ "${_APP_ENV_HAS_POSTGRES_PASSWORD}" = "true" ]; then
    log_info "Preserving operator-managed POSTGRES_PASSWORD from /etc/sparrowx/app.env; routine updates will not rotate it."
  else
    POSTGRES_PASSWORD="SpxPg_$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  fi
fi
POSTGRES_PASSWORD_URLENCODED="$(urlencode_component "${POSTGRES_PASSWORD}")"
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
  _ESC_PG_PASS="${POSTGRES_PASSWORD//\'/\'\'}"
  for _pg_cand in "${POSTGRES_USER}" "sparrowx" "postgres"; do
    if docker exec -u postgres sparrowx-postgres psql -U "${_pg_cand}" -d postgres -tAc "SELECT 1;" >/dev/null 2>&1; then
      docker exec -u postgres sparrowx-postgres psql -U "${_pg_cand}" -d postgres -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${POSTGRES_USER}') THEN CREATE ROLE \"${POSTGRES_USER}\" WITH SUPERUSER LOGIN PASSWORD '${_ESC_PG_PASS}'; ELSE ALTER ROLE \"${POSTGRES_USER}\" WITH SUPERUSER LOGIN PASSWORD '${_ESC_PG_PASS}'; END IF; END \$\$;" >/dev/null 2>&1 || true
      break
    fi
  done
fi
POSTGRES_DB="${POSTGRES_DB:-sparrowx_db}"
if [ -z "${SPARROWX_JWT_SECRET:-}" ] || [ "${#SPARROWX_JWT_SECRET}" -lt 24 ] || [ "${SPARROWX_JWT_SECRET}" = "sparrowx_jwt_secret_key_32_characters_2026" ]; then
  SPARROWX_JWT_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
if [ -z "${SPARROWX_MASTER_SSO_SECRET:-}" ] || [ "${#SPARROWX_MASTER_SSO_SECRET}" -lt 24 ]; then
  SPARROWX_MASTER_SSO_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
SPARROWX_REDIS_SECRET="${SPARROWX_REDIS_SECRET:-$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
PTERO_SSO_SECRET="${PTERO_SSO_SECRET:-$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
PTERO_URL="https://${DOMAIN_GAME}"

if [ -f "/root/.sparrowx-ptero-credentials.txt" ]; then
  # shellcheck disable=SC1091
  source "/root/.sparrowx-ptero-credentials.txt" 2>/dev/null || true
fi
if [ -f "/var/www/pterodactyl/.env" ]; then
  _EX_DB="$(awk -F= '/^DB_DATABASE=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  _EX_USER="$(awk -F= '/^DB_USERNAME=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  _EX_PASS="$(awk -F= '/^DB_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  [ -n "${_EX_DB}" ] && PTERO_DB_NAME="${_EX_DB}"
  [ -n "${_EX_USER}" ] && PTERO_DB_USER="${_EX_USER}"
  [ -n "${_EX_PASS}" ] && PTERO_DB_PASSWORD="${_EX_PASS}"
fi
PTERO_DB_NAME="${PTERO_DB_NAME:-panel}"
PTERO_DB_USER="${PTERO_DB_USER:-pterodactyl}"
PTERO_DB_PASSWORD="${PTERO_DB_PASSWORD:-}"
PTERO_ADMIN_EMAIL="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL:-admin@${SPARROWX_DOMAIN}}}"
PTERO_ADMIN_USER="${PTERO_ADMIN_USER:-admin}"
PTERO_ADMIN_PASSWORD="${PTERO_ADMIN_PASSWORD:-}"
if is_pterodactyl_installed && command -v mariadb >/dev/null 2>&1; then
  _ADMIN_ROW="$(mariadb -Nse "SELECT username, email FROM \`${PTERO_DB_NAME}\`.users WHERE root_admin=1 ORDER BY id ASC LIMIT 1;" 2>/dev/null || true)"
  if [ -n "${_ADMIN_ROW}" ]; then
    PTERO_ADMIN_USER="$(echo "${_ADMIN_ROW}" | awk '{print $1}')"
    PTERO_ADMIN_EMAIL="$(echo "${_ADMIN_ROW}" | awk '{print $2}')"
  fi
fi

ensure_env_key "SPARROWX_DOMAIN" "${SPARROWX_DOMAIN}"
ensure_env_key "DOMAIN_ROOT" "${SPARROWX_DOMAIN}"
ensure_env_key "SPARROWX_STUDIO_DOMAIN" "${SPARROWX_STUDIO_DOMAIN}"
ensure_env_key "DOMAIN_STUDIO" "${SPARROWX_STUDIO_DOMAIN}"
ensure_env_key "DOMAIN_GAME" "${DOMAIN_GAME}"
ensure_env_key "DOMAIN_GAME_WEB" "${DOMAIN_GAME_WEB}"
ensure_env_key "DOMAIN_GAME_DASH" "${DOMAIN_GAME_DASH}"
ensure_env_key "DOMAIN_INFRA" "${DOMAIN_INFRA}"
ensure_env_key "DOMAIN_AI" "${DOMAIN_AI}"
ensure_env_key "DOMAIN_DEPLOY" "${DOMAIN_DEPLOY}"
ensure_env_key "DOMAIN_DPDP" "${DOMAIN_DPDP}"
ensure_env_key "DOMAIN_CONSOLE" "${DOMAIN_CONSOLE}"
ensure_env_key "DOMAIN_ADMIN" "${DOMAIN_ADMIN}"
ensure_env_key "DOMAIN_PHP" "${DOMAIN_PHP}"
ensure_env_key "DOMAIN_GAMESEC" "${DOMAIN_GAMESEC}"
ensure_env_key "GAMESEC_PORT" "${GAMESEC_PORT}"
ensure_env_key "GAMESEC_REPO_URL" "${GAMESEC_REPO_URL}"
ensure_env_key "GAMESEC_DIR" "${GAMESEC_DIR}"
ensure_env_key "GAMESEC_UPSTREAM_URL" "${GAMESEC_UPSTREAM_URL:-}"
ensure_env_key "DOMAIN_NETSEC" "${DOMAIN_NETSEC}"
ensure_env_key "NETSEC_PORT" "${NETSEC_PORT}"
ensure_env_key "NETSEC_REPO_URL" "${NETSEC_REPO_URL}"
ensure_env_key "NETSEC_DIR" "${NETSEC_DIR}"
ensure_env_key "NETSEC_UPSTREAM_URL" "${NETSEC_UPSTREAM_URL:-}"
ensure_env_key "PTERO_PORT" "${PTERO_PORT}"
ensure_env_key "SPARROWX_PUBLIC_IP" "${SPARROWX_PUBLIC_IP}"
ensure_env_key "HTTP_PORT" "${HTTP_PORT}"
ensure_env_key "HTTPS_PORT" "${HTTPS_PORT}"
ensure_env_key "APP_HOST_PORT" "${APP_HOST_PORT}"
ensure_env_key "PGRST_HOST_PORT" "${PGRST_HOST_PORT}"
ensure_env_key "PG_HOST_PORT" "${PG_HOST_PORT}"
ensure_env_key "POSTGRES_USER" "${POSTGRES_USER}"
ensure_env_key "POSTGRES_PASSWORD" "${POSTGRES_PASSWORD}"
ensure_env_key "POSTGRES_PASSWORD_URLENCODED" "${POSTGRES_PASSWORD_URLENCODED}"
ensure_env_key "POSTGRES_DB" "${POSTGRES_DB}"
ensure_env_key "SPARROWX_JWT_SECRET" "${SPARROWX_JWT_SECRET}"
ensure_env_key "SPARROWX_MASTER_SSO_SECRET" "${SPARROWX_MASTER_SSO_SECRET}"
ensure_env_key "SPARROWX_REDIS_SECRET" "${SPARROWX_REDIS_SECRET}"
ensure_env_key "PTERO_URL" "${PTERO_URL}"
ensure_env_key "PTERO_SSO_SECRET" "${PTERO_SSO_SECRET}"
[ -n "${PTERO_ADMIN_EMAIL}" ] && ensure_env_key "PTERO_ADMIN_EMAIL" "${PTERO_ADMIN_EMAIL}"
[ -n "${PTERO_ADMIN_USER}" ] && ensure_env_key "PTERO_ADMIN_USER" "${PTERO_ADMIN_USER}"
[ -n "${PTERO_ADMIN_PASSWORD}" ] && ensure_env_key "PTERO_ADMIN_PASSWORD" "${PTERO_ADMIN_PASSWORD}"
[ -n "${PTERO_DB_NAME}" ] && ensure_env_key "PTERO_DB_NAME" "${PTERO_DB_NAME}"
[ -n "${PTERO_DB_USER}" ] && ensure_env_key "PTERO_DB_USER" "${PTERO_DB_USER}"
[ -n "${PTERO_DB_PASSWORD}" ] && ensure_env_key "PTERO_DB_PASSWORD" "${PTERO_DB_PASSWORD}"
[ -n "${GOOGLE_CLIENT_ID:-}" ] && ensure_env_key "GOOGLE_CLIENT_ID" "${GOOGLE_CLIENT_ID}"
[ -n "${GOOGLE_CLIENT_SECRET:-}" ] && ensure_env_key "GOOGLE_CLIENT_SECRET" "${GOOGLE_CLIENT_SECRET}"
[ -n "${GOOGLE_REDIRECT_URI:-}" ] && ensure_env_key "GOOGLE_REDIRECT_URI" "${GOOGLE_REDIRECT_URI}"
# Enforce canonical Compose project name so /opt/sparrowx symlink never forks Postgres volumes
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-sparrowxdbs}"
ensure_env_key "COMPOSE_PROJECT_NAME" "${COMPOSE_PROJECT_NAME}"
export COMPOSE_PROJECT_NAME

# Keep GITHUB_CALLBACK_URL and GITHUB_REDIRECT_URI synchronized without touching GITHUB_CLIENT_SECRET
if [ -n "${GITHUB_CLIENT_ID:-}" ]; then
  _CANON_GH_CB="https://${SPARROWX_DOMAIN}/api/auth/github/callback"
  GITHUB_REDIRECT_URI="${GITHUB_REDIRECT_URI:-${GITHUB_CALLBACK_URL:-${_CANON_GH_CB}}}"
  GITHUB_CALLBACK_URL="${GITHUB_CALLBACK_URL:-${GITHUB_REDIRECT_URI}}"
  ensure_env_key "GITHUB_CALLBACK_URL" "${GITHUB_CALLBACK_URL}"
  export GITHUB_CALLBACK_URL
fi

# Guard against UI display region labels mistakenly set as real Proxmox node hostname
case "${PROXMOX_NODE:-}" in
  sg-sin|in-mum|in-bom|au-syd|de-fra|us-east|cloud|ryzen-manual-queue)
    log_warn "PROXMOX_NODE='${PROXMOX_NODE}' is a UI region label — correcting to real Proxmox node 'spa'"
    PROXMOX_NODE="spa"
    ensure_env_key "PROXMOX_NODE" "spa"
    export PROXMOX_NODE
    ;;
esac

# Pre-update persistent env snapshot + self-healing for Proxmox, Payment Gateway & UPI
snapshot_last_good_env
if spx_service_enabled infra; then
  auto_heal_proxmox_env || true
else
  log_info "Service switch: infra is $(spx_service_status infra) — skipping Proxmox env auto-heal"
fi
if spx_service_enabled billing; then
  auto_heal_payment_env
else
  log_info "Service switch: billing is $(spx_service_status billing) — skipping payment env auto-heal"
fi
snapshot_last_good_env

# Preserve Discord Free-Hosting OAuth/Bot configuration keys without overwriting operator values
[ -n "${DISCORD_CLIENT_ID:-}" ] && ensure_env_key "DISCORD_CLIENT_ID" "${DISCORD_CLIENT_ID}"
[ -n "${DISCORD_CLIENT_SECRET:-}" ] && ensure_env_key "DISCORD_CLIENT_SECRET" "${DISCORD_CLIENT_SECRET}"
[ -n "${DISCORD_REDIRECT_URI:-}" ] && ensure_env_key "DISCORD_REDIRECT_URI" "${DISCORD_REDIRECT_URI}"
[ -n "${DISCORD_BOT_TOKEN:-}" ] && ensure_env_key "DISCORD_BOT_TOKEN" "${DISCORD_BOT_TOKEN}"
[ -n "${DISCORD_GUILD_ID:-}" ] && ensure_env_key "DISCORD_GUILD_ID" "${DISCORD_GUILD_ID}"
[ -n "${DISCORD_INVITE_URL:-}" ] && ensure_env_key "DISCORD_INVITE_URL" "${DISCORD_INVITE_URL}"

[ -n "${GITHUB_CLIENT_ID:-}" ] && ensure_env_key "GITHUB_CLIENT_ID" "${GITHUB_CLIENT_ID}"
[ -n "${GITHUB_CLIENT_SECRET:-}" ] && ensure_env_key "GITHUB_CLIENT_SECRET" "${GITHUB_CLIENT_SECRET}"
[ -n "${GITHUB_REDIRECT_URI:-}" ] && ensure_env_key "GITHUB_REDIRECT_URI" "${GITHUB_REDIRECT_URI}"
export SPARROWX_DOMAIN SPARROWX_STUDIO_DOMAIN DOMAIN_INFRA DOMAIN_AI DOMAIN_DEPLOY DOMAIN_DPDP DOMAIN_CONSOLE DOMAIN_ADMIN DOMAIN_PHP DOMAIN_GAME DOMAIN_GAME_WEB DOMAIN_GAME_DASH DOMAIN_GAMESEC GAMESEC_PORT GAMESEC_REPO_URL GAMESEC_DIR GAMESEC_UPSTREAM_URL DOMAIN_NETSEC NETSEC_PORT NETSEC_REPO_URL NETSEC_DIR NETSEC_UPSTREAM_URL PTERO_PORT SPARROWX_PUBLIC_IP HTTP_PORT HTTPS_PORT APP_HOST_PORT PGRST_HOST_PORT PG_HOST_PORT POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB SPARROWX_JWT_SECRET SPARROWX_MASTER_SSO_SECRET SPARROWX_REDIS_SECRET PTERO_URL PTERO_SSO_SECRET PTERO_ADMIN_EMAIL PTERO_ADMIN_USER PTERO_ADMIN_PASSWORD PTERO_DB_NAME PTERO_DB_USER PTERO_DB_PASSWORD GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REDIRECT_URI GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_REDIRECT_URI

log_ok "Environment validated (${SPARROWX_DOMAIN} @ ${SPARROWX_PUBLIC_IP})"

# ==============================================================================
# STEP 2/7: Disk/Swap OOM Protection & GitHub Sync (origin/main)
# ==============================================================================
draw_progress 2 7 "Disk, Swap & GitHub Sync"

FREE_DISK_MB="$(df -Pm "${INSTALL_DIR}" 2>/dev/null | awk 'NR==2 {print $4}' || echo 99999)"
if [ "${FREE_DISK_MB:-99999}" -lt 2048 ]; then
  log_warn "Low free disk (${FREE_DISK_MB} MB) — pruning dangling Docker images & caches before build"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker container prune -f >/dev/null 2>&1 || true
    docker image prune -f >/dev/null 2>&1 || true
    docker builder prune -f >/dev/null 2>&1 || true
  fi
  journalctl --vacuum-size=100M >/dev/null 2>&1 || true
fi

TOTAL_RAM_MB="$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo 4096)"
TOTAL_SWAP_MB="$(free -m 2>/dev/null | awk '/^Swap:/ {print $2}' || echo 2048)"
if [ "${TOTAL_SWAP_MB:-0}" -lt 512 ] && [ "${TOTAL_RAM_MB:-4096}" -lt 4096 ] && [ ! -f /swapfile ] && [ "${FREE_DISK_MB:-0}" -gt 4096 ]; then
  log_warn "Provisioning 2 GB /swapfile to prevent build OOM kills (${TOTAL_RAM_MB} MB RAM)"
  (fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none) && \
    chmod 600 /swapfile && \
    mkswap /swapfile >/dev/null 2>&1 && \
    swapon /swapfile 2>/dev/null || true
  if ! grep -q "^/swapfile " /etc/fstab 2>/dev/null; then
    echo "/swapfile none swap sw 0 0" >> /etc/fstab
  fi
fi

if [ -d "${INSTALL_DIR}/.git" ] && command -v git >/dev/null 2>&1; then
  if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "${INSTALL_DIR}"; then
    git config --global --add safe.directory "${INSTALL_DIR}" 2>/dev/null || true
    log_warn "Registered ${INSTALL_DIR} in git safe.directory"
  fi
  for gitlock in "${INSTALL_DIR}/.git/index.lock" "${INSTALL_DIR}/.git/HEAD.lock" "${INSTALL_DIR}/.git/shallow.lock"; do
    if [ -f "${gitlock}" ] && ! pgrep -x "git" >/dev/null 2>&1; then
      rm -f "${gitlock}" 2>/dev/null || true
      log_warn "Cleared stale $(basename "${gitlock}") before pull"
    fi
  done

  git -C "${INSTALL_DIR}" config core.fileMode false 2>/dev/null || true
  BEFORE_HASH="$(git rev-parse HEAD 2>/dev/null || echo "")"
  _SPX_ENV_PRESERVE="/etc/sparrowx/.env.git-preserve"
  if [ -f "${INSTALL_DIR}/.env" ]; then
    mkdir -p /etc/sparrowx 2>/dev/null || true
    (umask 077; cp -af "${INSTALL_DIR}/.env" "${_SPX_ENV_PRESERVE}") 2>/dev/null || true
    chmod 600 "${_SPX_ENV_PRESERVE}" 2>/dev/null || true
  fi
  # Backup any local ovh/nginx.conf changes before git reset so pull never loses operator tweaks
  if ! git -C "${INSTALL_DIR}" diff --quiet -- ovh/nginx.conf 2>/dev/null; then
    _NGX_BAK="/root/nginx-local-backup-$(date +%Y%m%d-%H%M%S).patch"
    git -C "${INSTALL_DIR}" diff -- ovh/nginx.conf > "${_NGX_BAK}" 2>/dev/null || true
    log_warn "Backed up local ovh/nginx.conf diff to ${_NGX_BAK} before syncing origin/main"
  fi
  _GIT_SYNC_OK="false"
  if run_live_shell "Syncing latest commits from GitHub (origin/main)" "cd '${INSTALL_DIR}' && git fetch origin main --depth=1 && git reset --hard origin/main"; then
    _GIT_SYNC_OK="true"
  fi
  # Unconditionally restore operator .env in parent shell so git reset --hard can never revert it to the repo template
  if [ -f "${_SPX_ENV_PRESERVE}" ]; then
    mv -f "${_SPX_ENV_PRESERVE}" "${INSTALL_DIR}/.env" 2>/dev/null || cp -af "${_SPX_ENV_PRESERVE}" "${INSTALL_DIR}/.env" 2>/dev/null || true
    rm -f "${_SPX_ENV_PRESERVE}" 2>/dev/null || true
    chmod 600 "${INSTALL_DIR}/.env" 2>/dev/null || true
  fi
  if [ "${_GIT_SYNC_OK}" = "true" ]; then
    AFTER_HASH="$(git rev-parse HEAD 2>/dev/null || echo "")"
    log_ok "Repository synced to commit $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
    strip_crlf_all
    chmod +x \
      "${INSTALL_DIR}"/*.sh \
      "${INSTALL_DIR}"/ovh/*.sh \
      "${INSTALL_DIR}"/deploy/*.sh \
      "${INSTALL_DIR}"/deploy/xdp/*.sh \
      "${INSTALL_DIR}"/public/*.sh \
      "${INSTALL_DIR}"/public/xdp/*.sh 2>/dev/null || true
    git -C "${INSTALL_DIR}" config core.fileMode false 2>/dev/null || true
    if [ "${BEFORE_HASH}" != "${AFTER_HASH}" ] && [ "${SPARROWX_REEXEC:-0}" != "1" ]; then
      export SPARROWX_REEXEC=1
      log_info "Updater updated itself — re-launching new update.sh seamlessly..."
      exec bash "${INSTALL_DIR}/update.sh" "${ORIG_ARGS[@]}"
    fi
  else
    log_err "GitHub sync hit a transient network issue — continuing with local files + self-healing"
  fi
fi

# Refresh shared ops lib & auto-unlock encrypted GitHub secrets vault (deploy/secrets.vault.enc)
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
  SPARROWX_OPS_LIB_LOADED=0
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh"
fi
if declare -F sync_sparrowx_secrets_vault >/dev/null 2>&1; then
  sync_sparrowx_secrets_vault || true
fi
if [ -f "${INSTALL_DIR}/deploy/secrets-vault.sh" ] && [ -d "/usr/local/bin" ]; then
  chmod +x "${INSTALL_DIR}/deploy/secrets-vault.sh" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/secrets-vault.sh" /usr/local/bin/sparrowx-vault 2>/dev/null || true
fi

# ==============================================================================
# STEP 3/7: Kernel Security Hardening, Package Locks & UFW Firewall
# ==============================================================================
draw_progress 3 7 "Kernel Hardening & DDoS Protection"

if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  if ! pgrep -x "apt|apt-get|dpkg|unattended-upgr" >/dev/null 2>&1; then
    for lck in /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock; do
      if [ -e "${lck}" ] && command -v fuser >/dev/null 2>&1 && ! fuser "${lck}" >/dev/null 2>&1; then
        rm -f "${lck}" 2>/dev/null || true
        dpkg --configure -a >/dev/null 2>&1 || true
        log_warn "Cleaned stale package manager lock (${lck})"
      fi
    done
  fi
fi

if spx_service_enabled security && [ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ]; then
  run_live_step "Synchronizing L3/L4 kernel sysctl, Fail2Ban, UFW & XDP DDoS (mode=${XDP_SETUP_MODE})" \
    bash "${INSTALL_DIR}/deploy/ddos-setup.sh" --auto --xdp-mode "${XDP_SETUP_MODE}" || \
    log_warn "DDoS/XDP refresh reported a warning; verifying baseline sysctl profile"
elif ! spx_service_enabled security; then
  log_info "Service switch: security is $(spx_service_status security) — skipping ddos-setup.sh / XDP refresh"
fi

cat > /etc/sysctl.d/99-sparrowx-hardening.conf <<'EOF'
# SparrowX L3/L4 DDoS, SYN-Flood & Anti-Spoofing Kernel Profile
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_synack_retries = 2
net.ipv4.tcp_syn_retries = 3
net.ipv4.tcp_fin_timeout = 15
net.ipv4.tcp_rfc1337 = 1
net.ipv4.conf.all.rp_filter = 2
net.ipv4.conf.default.rp_filter = 2
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_ignore_bogus_error_responses = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.log_martians = 0
net.core.somaxconn = 65535
net.core.netdev_max_backlog = 16384
net.ipv4.tcp_max_syn_backlog = 65535
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
EOF
if [ -f /etc/wireguard/wg0.conf ]; then
  cat > /etc/sysctl.d/99-sparrowx-zz-wireguard.conf <<'EOF_WG_SYS'
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_WG_SYS
fi
sysctl --system >/dev/null 2>&1 || true
if [ -f /etc/wireguard/wg0.conf ]; then
  sysctl -w net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.conf.wg0.rp_filter=0 >/dev/null 2>&1 || true
fi
if [ ! -f /etc/apt/apt.conf.d/20auto-upgrades ] && command -v apt-get >/dev/null 2>&1; then
  apt-get install -y -qq unattended-upgrades fail2ban psmisc iproute2 >/dev/null 2>&1 || true
  systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
  systemctl enable --now fail2ban >/dev/null 2>&1 || true
fi
log_ok "Kernel SYN-cookie shield, BBR, Fail2Ban & L3/L4 DDoS layer active"

if command -v ufw >/dev/null 2>&1; then
  ufw allow 22/tcp >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTP_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTPS_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow in from 127.0.0.1 to any port "${GAMESEC_PORT:-3005}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${GAMESEC_PORT:-3005}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 127.0.0.1 to any port "${NETSEC_PORT:-3006}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${NETSEC_PORT:-3006}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 127.0.0.1 to any port "${APP_HOST_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${APP_HOST_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 127.0.0.1 to any port "${PTERO_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${PTERO_PORT}" proto tcp >/dev/null 2>&1 || true
  if [ -d /etc/pterodactyl ] || systemctl list-unit-files wings.service >/dev/null 2>&1; then
    ufw allow 8080/tcp >/dev/null 2>&1 || true
    ufw allow 2022/tcp >/dev/null 2>&1 || true
  fi
  if [ -f /etc/wireguard/wg0.conf ]; then
    _wg_ufw_port="$(awk -F= '/^[[:space:]]*ListenPort[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || echo 51820)"
    _wg_ufw_net="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' | sed -E 's/\.[0-9]+(\/[0-9]+)?$//' || echo 10.99.0)"
    ufw allow "${_wg_ufw_port:-51820}/udp" >/dev/null 2>&1 || true
    ufw allow 8006/tcp >/dev/null 2>&1 || true
    ufw route allow proto tcp to "${_wg_ufw_net:-10.99.0}.2" port 8006 >/dev/null 2>&1 || true
  fi
  log_ok "UFW ports opened (22, 80, 443, ${HTTP_PORT}, ${HTTPS_PORT}, App:${APP_HOST_PORT}, Ptero:${PTERO_PORT})"
fi

# ==============================================================================
# STEP 4/7: SSL Certificates & Multi-Domain Nginx Proxy
# ==============================================================================
draw_progress 4 7 "SSL & Multi-Domain Nginx"

mkdir -p "${INSTALL_DIR}/ovh/ssl" "${INSTALL_DIR}/ovh/certbot-www/.well-known/acme-challenge" "${INSTALL_DIR}/data/users" "${INSTALL_DIR}/data/backups"

SSL_CERT="${INSTALL_DIR}/ovh/ssl/fullchain.pem"
SSL_KEY="${INSTALL_DIR}/ovh/ssl/privkey.pem"
if [ ! -s "${SSL_CERT}" ] || [ ! -s "${SSL_KEY}" ] || ! openssl x509 -in "${SSL_CERT}" -noout >/dev/null 2>&1; then
  log_warn "Generating valid TLS certificate (SAN: ${SPARROWX_DOMAIN} + subdomains)"
  if ! openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "${SSL_KEY}" \
    -out "${SSL_CERT}" \
    -subj "/CN=${SPARROWX_DOMAIN}" \
    -addext "subjectAltName=DNS:${SPARROWX_DOMAIN},DNS:*.${SPARROWX_DOMAIN},DNS:${DOMAIN_INFRA},DNS:${DOMAIN_AI},DNS:${DOMAIN_DEPLOY},DNS:${DOMAIN_DPDP},DNS:dpd.${SPARROWX_DOMAIN},DNS:${DOMAIN_PHP},DNS:${DOMAIN_GAME_WEB},DNS:${DOMAIN_GAME_DASH},DNS:${DOMAIN_GAME_FREE},DNS:${DOMAIN_GAMESEC},DNS:${DOMAIN_NETSEC},DNS:${DOMAIN_GAME},DNS:panel.${SPARROWX_DOMAIN}" >/dev/null 2>&1; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
      -keyout "${SSL_KEY}" \
      -out "${SSL_CERT}" \
      -subj "/CN=${SPARROWX_DOMAIN}" >/dev/null 2>&1 || true
  fi
fi

if spx_service_enabled game && is_pterodactyl_installed; then
  heal_pterodactyl_host_nginx
fi

for _cert_prefix in ptero game-web game-dash gamesec netsec infra php ai deploy dpdp; do
  if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/fullchain.pem" ]; then
    cp -f "${INSTALL_DIR}/ovh/ssl/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" 2>/dev/null || true
  fi
  if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/privkey.pem" ]; then
    cp -f "${INSTALL_DIR}/ovh/ssl/privkey.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" 2>/dev/null || true
  fi
done

render_sparrowx_nginx_conf() {
  local docker_host_ip
  docker_host_ip="$(get_docker_host_ip)"
  local ptero_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local ptero_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/ptero-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/ptero-privkey.pem" ]; then
    ptero_ssl_cert="/etc/nginx/ssl/ptero-fullchain.pem"
    ptero_ssl_key="/etc/nginx/ssl/ptero-privkey.pem"
  fi
  local game_web_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local game_web_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/game-web-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/game-web-privkey.pem" ]; then
    game_web_ssl_cert="/etc/nginx/ssl/game-web-fullchain.pem"
    game_web_ssl_key="/etc/nginx/ssl/game-web-privkey.pem"
  fi
  local game_dash_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local game_dash_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/game-dash-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/game-dash-privkey.pem" ]; then
    game_dash_ssl_cert="/etc/nginx/ssl/game-dash-fullchain.pem"
    game_dash_ssl_key="/etc/nginx/ssl/game-dash-privkey.pem"
  fi
  local game_free_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local game_free_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/game-free-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/game-free-privkey.pem" ]; then
    game_free_ssl_cert="/etc/nginx/ssl/game-free-fullchain.pem"
    game_free_ssl_key="/etc/nginx/ssl/game-free-privkey.pem"
  fi
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN:-sparrowx.local}}"
  local gamesec_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local gamesec_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-privkey.pem" ]; then
    gamesec_ssl_cert="/etc/nginx/ssl/gamesec-fullchain.pem"
    gamesec_ssl_key="/etc/nginx/ssl/gamesec-privkey.pem"
  fi
  local gamesec_redirect_target="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.net}}"
  local gamesec_backend="    return 301 https://${gamesec_redirect_target}\$request_uri;"
  local infra_domain="${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN:-sparrowx.local}}"
  local infra_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local infra_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/infra-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/infra-privkey.pem" ]; then
    infra_ssl_cert="/etc/nginx/ssl/infra-fullchain.pem"
    infra_ssl_key="/etc/nginx/ssl/infra-privkey.pem"
  fi
  local php_domain="${DOMAIN_PHP:-php.${SPARROWX_DOMAIN:-sparrowx.local}}"
  local php_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local php_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/php-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/php-privkey.pem" ]; then
    php_ssl_cert="/etc/nginx/ssl/php-fullchain.pem"
    php_ssl_key="/etc/nginx/ssl/php-privkey.pem"
  fi
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.local}}"
  local netsec_p="${NETSEC_PORT:-3006}"
  local netsec_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local netsec_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/netsec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/netsec-privkey.pem" ]; then
    netsec_ssl_cert="/etc/nginx/ssl/netsec-fullchain.pem"
    netsec_ssl_key="/etc/nginx/ssl/netsec-privkey.pem"
  fi
  local netsec_backend=""
  if [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
    netsec_backend="    location /api/ {
        auth_request /_sparrowx_netsec_admin_check;
        error_page 401 = @netsec_api_unauthorized;
        error_page 403 = @netsec_api_forbidden;
        proxy_pass ${NETSEC_UPSTREAM_URL};
        proxy_http_version 1.1;
        proxy_ssl_server_name on;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$proxy_host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location / {
        auth_request /_sparrowx_netsec_admin_check;
        error_page 401 = @netsec_admin_login;
        error_page 403 = @netsec_admin_forbidden;
        proxy_pass ${NETSEC_UPSTREAM_URL};
        proxy_http_version 1.1;
        proxy_ssl_server_name on;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$proxy_host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }"
  else
    netsec_backend="    location /api/ {
        auth_request /_sparrowx_netsec_admin_check;
        error_page 401 = @netsec_api_unauthorized;
        error_page 403 = @netsec_api_forbidden;
        set \$upstream_netsec http://sparrowx-netsec:${netsec_p};
        proxy_pass \$upstream_netsec;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_intercept_errors on;
        error_page 502 503 504 = @netsec_host_fallback;
    }

    location / {
        auth_request /_sparrowx_netsec_admin_check;
        error_page 401 = @netsec_admin_login;
        error_page 403 = @netsec_admin_forbidden;
        set \$upstream_netsec http://sparrowx-netsec:${netsec_p};
        proxy_pass \$upstream_netsec;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_intercept_errors on;
        error_page 502 503 504 = @netsec_host_fallback;
    }

    location @netsec_host_fallback {
        set \$fallback_netsec http://${docker_host_ip}:${netsec_p};
        proxy_pass \$fallback_netsec;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }"
  fi
  local ptero_backend=""
  if is_pterodactyl_installed; then
    ptero_backend="    location / {
        proxy_pass http://${docker_host_ip}:${PTERO_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Port \$server_port;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
        proxy_buffer_size 64k;
        proxy_buffers 16 32k;
        proxy_busy_buffers_size 64k;
    }"
  else
    ptero_backend="    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }"
  fi

  local _ngx_out="${INSTALL_DIR}/ovh/nginx.generated.conf"
  cat > "${_ngx_out}" <<EOF
# ============================================================================
# SPARROWX MULTI-SERVICE NGINX REVERSE PROXY (HTTP/2 + GZIP + L7 DDOS SHIELD)
# Auto-generated by update.sh (keeps tracked ovh/nginx.conf clean)
# ============================================================================
http2 on;

gzip on;
gzip_vary on;
gzip_proxied any;
gzip_comp_level 5;
gzip_min_length 256;
gzip_types
    text/plain
    text/css
    text/xml
    text/javascript
    application/javascript
    application/x-javascript
    application/json
    application/xml
    application/rss+xml
    application/wasm
    image/svg+xml
    font/ttf
    font/otf
    application/vnd.ms-fontobject;

map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      '';
}

map \$http_origin \$spx_cors_origin {
    default "";
    ~^https://(www\.|db\.|sec\.|file\.|password\.|api\.|infra\.|deploy\.|ai\.|dpdp\.|dpd\.|netsec\.|game\.|game\.dash\.|game\.panel\.|console\.|admin\.)?sparrowx\.net$ \$http_origin;
    ~^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ \$http_origin;
}

limit_req_zone \$binary_remote_addr zone=spx_edge_req:20m rate=45r/s;
limit_req_zone \$binary_remote_addr zone=spx_api_req:10m rate=25r/s;
limit_conn_zone \$binary_remote_addr zone=spx_conn_limit:10m;

log_format spx_app_json escape=json '{"ts":"\$time_iso8601","ip":"\$remote_addr","method":"\$request_method","uri":"\$uri","status":\$status,"bytes":\$body_bytes_sent,"rt":\$request_time,"ref":"\$http_referer","ua":"\$http_user_agent"}';

# 1. Master SparrowX Command Center & Default Fallback (${SPARROWX_DOMAIN})
server {
    listen 80 default_server;
    listen 443 ssl default_server;
    server_name ${SPARROWX_DOMAIN} www.${SPARROWX_DOMAIN} _;
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 150M;
    client_body_timeout 60s;
    client_header_timeout 30s;
    send_timeout 60s;
    keepalive_timeout 65s;
    reset_timedout_connection on;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    limit_conn spx_conn_limit 200;
    limit_conn_status 429;
    limit_req zone=spx_edge_req burst=300 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "0" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    # Block internal / diagnostic / schema-doc endpoints publicly
    location ~* ^/(debug|test|metrics|swagger|openapi|internal)(/|\$) {
        return 404;
    }

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    # Immutable cache for content-hashed Vite build assets
    location ^~ /assets/ {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 10s;
        proxy_send_timeout 30s;
        proxy_read_timeout 60s;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-XSS-Protection "0" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
        add_header X-SparrowX-WAF "ACTIVE" always;
        add_header X-SparrowX-Shield "PROTECTED" always;
    }

    # Long-lived SWR cache for static brand media, icons, 3D assets, and web fonts
    location ~* ^/(images|logos|mascot|3d|fonts)/.*\.(png|jpe?g|webp|avif|svg|ico|woff2?)\$ {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 10s;
        proxy_send_timeout 30s;
        proxy_read_timeout 60s;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
        add_header Cache-Control "public, max-age=604800, stale-while-revalidate=86400" always;
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-XSS-Protection "0" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
        add_header X-SparrowX-WAF "ACTIVE" always;
        add_header X-SparrowX-Shield "PROTECTED" always;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 10s;
        proxy_send_timeout 30s;
        proxy_read_timeout 60s;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
        add_header X-Frame-Options "SAMEORIGIN" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-XSS-Protection "0" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    # Torrent-style parallel verified piece uploads (unbuffered streaming + generous timeouts)
    location ^~ /api/storage/upload/ {
        limit_req zone=spx_edge_req burst=500 nodelay;
        client_max_body_size 150M;
        client_body_timeout 300s;
        send_timeout 300s;
        proxy_request_buffering off;
        proxy_buffering off;
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 10s;
        proxy_send_timeout 30s;
        proxy_read_timeout 60s;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 2. Dedicated Database Studio Domain (${SPARROWX_STUDIO_DOMAIN})
server {
    listen 80;
    listen 443 ssl;
    server_name ${SPARROWX_STUDIO_DOMAIN} studio.${SPARROWX_DOMAIN};
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 150M;
    client_body_timeout 60s;
    client_header_timeout 30s;
    send_timeout 60s;
    keepalive_timeout 65s;
    reset_timedout_connection on;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    limit_conn spx_conn_limit 200;
    limit_req zone=spx_edge_req burst=500 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-SparrowX-Studio "1";
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-SparrowX-Studio "1";
    }
}

# 3. Standalone Product Subdomains (Drop, Keys, Shield, API)
server {
    listen 80;
    listen 443 ssl;
    server_name file.${SPARROWX_DOMAIN} drop.${SPARROWX_DOMAIN} password.${SPARROWX_DOMAIN} passwd.${SPARROWX_DOMAIN} keys.${SPARROWX_DOMAIN} sec.${SPARROWX_DOMAIN} shield.${SPARROWX_DOMAIN} api.${SPARROWX_DOMAIN} rest.${SPARROWX_DOMAIN};
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 150M;
    client_body_timeout 60s;
    client_header_timeout 30s;
    send_timeout 60s;
    keepalive_timeout 65s;
    reset_timedout_connection on;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    limit_conn spx_conn_limit 200;
    limit_req zone=spx_edge_req burst=500 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    # Torrent-style parallel verified piece uploads (unbuffered streaming + generous timeouts)
    location ^~ /api/storage/upload/ {
        limit_req zone=spx_edge_req burst=500 nodelay;
        client_max_body_size 150M;
        client_body_timeout 300s;
        send_timeout 300s;
        proxy_request_buffering off;
        proxy_buffering off;
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 4. Pterodactyl Game Panel (${DOMAIN_GAME})
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAME} panel.${SPARROWX_DOMAIN};
    ssl_certificate ${ptero_ssl_cert};
    ssl_certificate_key ${ptero_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 150M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

${ptero_backend}
}

# 5. Game Hosting Storefront (${DOMAIN_GAME_WEB})
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAME_WEB};
    ssl_certificate ${game_web_ssl_cert};
    ssl_certificate_key ${game_web_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 150M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 6. Game Client Dashboard (${DOMAIN_GAME_DASH})
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAME_DASH};
    ssl_certificate ${game_dash_ssl_cert};
    ssl_certificate_key ${game_dash_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 150M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 6b. Free Game Hosting Dashboard (${DOMAIN_GAME_FREE})
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAME_FREE};
    ssl_certificate ${game_free_ssl_cert};
    ssl_certificate_key ${game_free_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 150M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 7. Game DDoS Defense (${gamesec_domain})
server {
    listen 80;
    listen 443 ssl;
    server_name ${gamesec_domain};
    ssl_certificate ${gamesec_ssl_cert};
    ssl_certificate_key ${gamesec_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 50M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

${gamesec_backend}
}

# 8. Network DDoS Dashboard (${netsec_domain}) — Admin-Only Edge Lockdown
server {
    listen 80;
    listen 443 ssl;
    server_name ${netsec_domain};
    ssl_certificate ${netsec_ssl_cert};
    ssl_certificate_key ${netsec_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 50M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    add_header X-Robots-Tag "noindex, nofollow" always;

    location /.well-known/acme-challenge/ {
        auth_request off;
        root /var/www/certbot;
    }

    location = /_sparrowx_netsec_admin_check {
        internal;
        set \$upstream_netsec_auth http://sparrowx-app:3000;
        proxy_pass \$upstream_netsec_auth/api/auth/netsec-admin-check;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header Host \$host;
        proxy_set_header Cookie \$http_cookie;
        proxy_set_header Authorization \$http_authorization;
        proxy_set_header X-Original-URI \$request_uri;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 3s;
        proxy_read_timeout 5s;
    }

    location @netsec_admin_login {
        add_header Cache-Control "no-store" always;
        add_header X-Robots-Tag "noindex, nofollow" always;
        return 302 https://${SPARROWX_DOMAIN}/login?service=netsec&next=https://${netsec_domain}\$request_uri;
    }

    location @netsec_admin_forbidden {
        default_type text/html;
        add_header Cache-Control "no-store" always;
        add_header X-Robots-Tag "noindex, nofollow" always;
        return 403 '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>403 Forbidden — SparrowX NetSec</title></head><body style="background:#000;color:#e5e7eb;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><main><h1 style="font-size:1.5rem;margin:0 0 8px">403 Forbidden</h1><p style="color:#9ca3af;margin:0 0 16px">Restricted to SparrowX Administrators.</p><a href="https://${SPARROWX_DOMAIN}/" style="color:#fff">Return to ${SPARROWX_DOMAIN}</a></main></body></html>';
    }

    location @netsec_api_unauthorized {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header X-Robots-Tag "noindex, nofollow" always;
        return 401 '{"ok":false,"error":"Authentication required. Restricted to SparrowX Administrators."}';
    }

    location @netsec_api_forbidden {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header X-Robots-Tag "noindex, nofollow" always;
        return 403 '{"ok":false,"error":"Restricted to SparrowX Administrators."}';
    }

${netsec_backend}
}

# 9. Cloud Infrastructure Storefront (${infra_domain})
server {
    listen 80;
    listen 443 ssl;
    server_name ${infra_domain} metal.${SPARROWX_DOMAIN};
    ssl_certificate ${infra_ssl_cert};
    ssl_certificate_key ${infra_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 50M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    limit_conn spx_conn_limit 200;
    limit_req zone=spx_edge_req burst=500 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-SparrowX-Infra "1";
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 10. phpMyAdmin Database Console (${php_domain})
server {
    listen 80;
    listen 443 ssl;
    server_name ${php_domain};
    ssl_certificate ${php_ssl_cert};
    ssl_certificate_key ${php_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 128M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        set \$upstream_pma http://sparrowx-phpmyadmin:80;
        proxy_pass \$upstream_pma;
        proxy_http_version 1.1;
        proxy_redirect http:// https://;
        proxy_redirect http://${php_domain}:80/ https://${php_domain}/;
        proxy_redirect https://${php_domain}:80/ https://${php_domain}/;
        proxy_read_timeout 300s;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Port 443;
    }
}
EOF

  # 11. Standalone Platform Subdomains (ai, deploy, dpdp+dpd, console, admin)
  local _sub _sub_dom _sub_server_names _sub_cert _sub_key _sub_extra_headers
  for _sub in ai deploy dpdp; do
    _sub_dom="${_sub}.${SPARROWX_DOMAIN:-sparrowx.local}"
    _sub_server_names="${_sub_dom}"
    if [ "${_sub}" = "dpdp" ]; then
      _sub_server_names="${_sub_dom} dpd.${SPARROWX_DOMAIN:-sparrowx.local}"
    fi
    _sub_extra_headers=""
    if [ "${_sub}" = "admin" ] || [ "${_sub}" = "console" ]; then
      _sub_extra_headers='    add_header X-Robots-Tag "noindex, nofollow" always;'
    fi
    _sub_cert="/etc/nginx/ssl/fullchain.pem"
    _sub_key="/etc/nginx/ssl/privkey.pem"
    if [ -s "${INSTALL_DIR}/ovh/ssl/${_sub}-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/${_sub}-privkey.pem" ]; then
      _sub_cert="/etc/nginx/ssl/${_sub}-fullchain.pem"
      _sub_key="/etc/nginx/ssl/${_sub}-privkey.pem"
    fi
    cat >> "${_ngx_out}" <<EOF

# 11.${_sub}. Platform Subdomain (${_sub_dom})
server {
    listen 80;
    listen 443 ssl;
    server_name ${_sub_server_names};
    ssl_certificate ${_sub_cert};
    ssl_certificate_key ${_sub_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 100M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-Shield "PROTECTED" always;
${_sub_extra_headers}

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        set \$upstream_app http://sparrowx:3000;
        proxy_pass \$upstream_app;
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }

    location @sparrowx_host_fallback {
        set \$fallback_app http://${docker_host_ip}:${APP_HOST_PORT:-3000};
        proxy_pass \$fallback_app;
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  done
  mkdir -p "${INSTALL_DIR}/ovh/deploy-apps" "${INSTALL_DIR}/ovh/deploy-logs"
  cat >> "${_ngx_out}" <<EOF

# Dynamic SparrowX Deploy PaaS Project Routes (*.deploy.${SPARROWX_DOMAIN:-sparrowx.net})
include /etc/nginx/conf.d/apps/*.conf;
EOF
  ensure_env_key "SPARROWX_NGINX_CONF" "./ovh/nginx.generated.conf"
  export SPARROWX_NGINX_CONF="./ovh/nginx.generated.conf"
}

render_sparrowx_nginx_conf
log_ok "Nginx reverse proxy configured for SparrowX + ${DOMAIN_INFRA}, ${DOMAIN_AI}, ${DOMAIN_DEPLOY}, ${DOMAIN_DPDP}, ${DOMAIN_PHP}, ${DOMAIN_GAME_WEB}, ${DOMAIN_GAME_DASH}, ${DOMAIN_GAMESEC}, ${DOMAIN_NETSEC} & ${DOMAIN_GAME}"

# ==============================================================================
# STEP 5/7: Auto-Upgrade Systemd Daemon & CLI Symlinks
# ==============================================================================
draw_progress 5 7 "Auto-Upgrade Daemon & CLI"

if [ -d /etc/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  _autoupdate_interval="${SPARROWX_AUTOUPDATE_INTERVAL:-15min}"
  cat > /etc/systemd/system/sparrowx-autoupdate.service <<EOF
[Unit]
Description=SparrowX Automatic GitHub Sync & Self-Healing Rebuild
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=${INSTALL_DIR}
Nice=15
IOSchedulingClass=idle
OOMScoreAdjust=500
TimeoutStartSec=20min
ExecStart=/usr/bin/flock -n /run/sparrowx-autoupdate.lock /bin/bash -c 'LOCAL=\$(git rev-parse HEAD 2>/dev/null) || exit 0; REMOTE=\$(git ls-remote --heads origin main 2>/dev/null | cut -f1) || exit 0; [ -n "\$REMOTE" ] && [ "\$LOCAL" != "\$REMOTE" ] && exec ${INSTALL_DIR}/update.sh --auto || exit 0'
EOF
  cat > /etc/systemd/system/sparrowx-autoupdate.timer <<EOF
[Unit]
Description=Check GitHub every ${_autoupdate_interval} for SparrowX updates (low-overhead ls-remote)

[Timer]
OnBootSec=3min
OnUnitActiveSec=${_autoupdate_interval}
RandomizedDelaySec=60s
AccuracySec=1min
Persistent=false

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-autoupdate.timer >/dev/null 2>&1 || true
  log_ok "Auto-upgrade timer active; CLIs linked (sparrowx-update, sparrowx-vault, sparrowx-fix, sparrowx-db, sparrowx-backup)"
fi

if [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
  mkdir -p "${INSTALL_DIR}/infra-backup" 2>/dev/null || true
  chmod +x "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" 2>/dev/null || true
  run_live_step "Binding 5-second Continuous Infra Backup Agent (sparrowx-backup-agent.service)" \
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" install-daemon || \
    log_warn "Backup agent daemon refresh reported a non-fatal warning"
fi
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" ] && [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
  chmod 755 "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" /usr/local/bin/sparrowx-manager 2>/dev/null || true
  run_live_step "Binding Autonomous AI Ops Manager daemon (sparrowx-ai-manager.service)" \
    python3 "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" install-daemon --interval 60 || \
    log_warn "AI Ops Manager daemon refresh reported a non-fatal warning"
fi
if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
  run_live_step "Installing 60s WireGuard, Proxmox NAT & Website self-heal daemon (sparrowx-wg-heal.timer)" \
    bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon || \
    log_warn "WireGuard self-heal daemon install reported a non-fatal warning"
fi
if [ -f "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" /usr/local/bin/sparrowx-keeper 2>/dev/null || true
  if systemctl list-unit-files 2>/dev/null | grep -q '^sparrowx-keeper\.timer' || [ -f /etc/sparrowx/keeper.env ]; then
    run_live_step "Refreshing 24/7 Master Keeper daemon (sparrowx-keeper.timer)" \
      bash "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" --install-daemon || \
      log_warn "Keeper daemon refresh reported a non-fatal warning"
  fi
fi
if spx_service_enabled infra && [ -f "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" /usr/local/bin/sparrowx-ip-auto 2>/dev/null || true
  _ip_auto_region="${SPARROWX_IP_AUTO_REGION:-}"
  if [ -z "${_ip_auto_region}" ]; then
    if command -v ip >/dev/null 2>&1 && ip link show wg-in >/dev/null 2>&1; then
      _ip_auto_region="in-mum"
    elif command -v ip >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1; then
      _ip_auto_region="sg-sin"
    else
      _ip_auto_region="in-mum"
    fi
  fi
  _ip_auto_args=(--region "${_ip_auto_region}")
  _ip_auto_admin_key="${SPARROWX_ADMIN_API_KEY:-${SPARROWX_SERVICE_KEY:-}}"
  if ! (command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${SPARROWX_PG_CONTAINER:-sparrowx-postgres}"); then
    if [ -n "${_ip_auto_admin_key}" ]; then
      _ip_auto_args+=(--api-base "${SPARROWX_API_BASE:-https://infra.${SPARROWX_DOMAIN:-sparrowx.net}}" --admin-key "${_ip_auto_admin_key}")
    fi
  fi
  [ -n "${OVH_ENDPOINT:-}" ] && _ip_auto_args+=(--ovh-endpoint "${OVH_ENDPOINT}")
  [ -n "${OVH_APP_KEY:-}" ] && _ip_auto_args+=(--ovh-app-key "${OVH_APP_KEY}")
  [ -n "${OVH_APP_SECRET:-}" ] && _ip_auto_args+=(--ovh-app-secret "${OVH_APP_SECRET}")
  [ -n "${OVH_CONSUMER_KEY:-}" ] && _ip_auto_args+=(--ovh-consumer-key "${OVH_CONSUMER_KEY}")
  if [ "${_ip_auto_region}" = "in-mum" ] && [ -n "${OVH_INDIA_SERVICE_NAME:-}" ]; then
    _ip_auto_args+=(--ovh-service "${OVH_INDIA_SERVICE_NAME}")
  elif [ -n "${OVH_SERVICE_NAME:-}" ]; then
    _ip_auto_args+=(--ovh-service "${OVH_SERVICE_NAME}")
  fi
  run_live_step "Installing adaptive 24/7 OVH Additional IP Auto-Pool & NAT Binder (${_ip_auto_region})" \
    bash "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" --install-daemon "${_ip_auto_args[@]}" || \
    log_warn "OVH IP Auto-Pool daemon install reported a non-fatal warning"
elif ! spx_service_enabled infra; then
  log_info "Service switch: infra is $(spx_service_status infra) — skipping ovh-ip-auto.sh daemon setup"
fi

# ==============================================================================
# STEP 6/7: Pre-Healed Container Fleet Rebuild & Port Conflict Protection
# ==============================================================================
draw_progress 6 7 "Container Build & Port Shield"

DB_MARKER_FILE="${INSTALL_DIR}/data/.db_initialized"
COMPOSE_FILE="${INSTALL_DIR}/docker-compose.ovh.yml"
if [ ! -f "${COMPOSE_FILE}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
  COMPOSE_FILE="${INSTALL_DIR}/docker-compose.yml"
fi
APP_SERVICE="sparrowx"
HAS_DOCKER="false"
BUILD_FAILED="false"

if command -v docker >/dev/null 2>&1; then
  if ! docker info >/dev/null 2>&1; then
    log_warn "Docker daemon unresponsive — restarting containerd & docker"
    systemctl restart containerd docker >/dev/null 2>&1 || true
    sleep 3
  fi
  if docker info >/dev/null 2>&1; then
    HAS_DOCKER="true"
    declare -F ensure_docker_iptables_healthy >/dev/null 2>&1 && ensure_docker_iptables_healthy
  fi
fi

if [ "${HAS_DOCKER}" = "true" ]; then
  # Stop conflicting host daemons (keep host nginx alive if Pterodactyl Panel is installed)
  for svc in sparrowx-native.service postgresql pgbouncer apache2 caddy; do
    if systemctl is-active --quiet "${svc}" 2>/dev/null; then
      systemctl stop "${svc}" >/dev/null 2>&1 || true
      log_warn "Stopped conflicting host service: ${svc}"
    fi
  done
  if spx_service_enabled game && is_pterodactyl_installed; then
    heal_pterodactyl_host_nginx
  elif systemctl is-active --quiet nginx 2>/dev/null && ! is_pterodactyl_installed; then
    systemctl stop nginx >/dev/null 2>&1 || true
    log_warn "Stopped conflicting host service: nginx"
  fi
  for pg_unit in $(systemctl list-units --type=service --state=active --no-legend 'postgresql@*' 2>/dev/null | awk '{print $1}' || true); do
    systemctl stop "${pg_unit}" >/dev/null 2>&1 || true
    log_warn "Stopped conflicting versioned PostgreSQL unit: ${pg_unit}"
  done

  # Remove legacy/duplicate standalone containers BEFORE checking ports
  if [ -f "${INSTALL_DIR}/docker-compose.standalone.yml" ]; then
    compose_cmd -f "${INSTALL_DIR}/docker-compose.standalone.yml" down --remove-orphans >/dev/null 2>&1 || true
  fi
  for old_c in sparrowx_postgres sparrowx_pgbouncer sparrowx_postgrest sparrowx_threat_cache sparrowx_studio sparrowx_edge_proxy; do
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${old_c}"; then
      docker rm -f "${old_c}" >/dev/null 2>&1 || true
      log_warn "Removed legacy conflicting container: ${old_c}"
    fi
  done

  # Clear crashed/non-running sparrowx-postgres + stray host postgres/docker-proxy on 5432, and uninitialized sparrowx_pgdata
  if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    docker rm -f sparrowx-postgres >/dev/null 2>&1 || true
    pkill -9 -x postgres >/dev/null 2>&1 || true
    pkill -9 -f "docker-proxy.*-host-port ${PG_HOST_PORT}( |$)" >/dev/null 2>&1 || true
    command -v fuser >/dev/null 2>&1 && fuser -k "${PG_HOST_PORT}/tcp" >/dev/null 2>&1 || true
  fi
  if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
    pkill -9 -f "docker-proxy.*-host-port ${HTTP_PORT}( |$)" >/dev/null 2>&1 || true
    pkill -9 -f "docker-proxy.*-host-port ${HTTPS_PORT}( |$)" >/dev/null 2>&1 || true
  fi
  for pg_vol in $(docker volume ls -q 2>/dev/null | grep 'sparrowx_pgdata' || true); do
    vol_mp="$(docker volume inspect -f '{{.Mountpoint}}' "${pg_vol}" 2>/dev/null || true)"
    if [ -n "${vol_mp}" ] && [ -d "${vol_mp}" ] && [ ! -f "${vol_mp}/PG_VERSION" ] && [ -n "$(ls -A "${vol_mp}" 2>/dev/null)" ]; then
      docker rm -f sparrowx-postgres >/dev/null 2>&1 || true
      rm -rf "${vol_mp:?}"/* "${vol_mp:?}"/.[!.]* "${vol_mp:?}"/..?* 2>/dev/null || true
      log_warn "Cleared uninitialized/corrupted PostgreSQL volume ${pg_vol} (missing PG_VERSION)"
    fi
  done

  # Remove foreign Docker containers holding SparrowX ports (80, 443, 5432, 3000, 3001)
  free_docker_port_conflicts "${HTTP_PORT}" "sparrowx-nginx"
  free_docker_port_conflicts "${HTTPS_PORT}" "sparrowx-nginx"
  free_docker_port_conflicts "${PG_HOST_PORT}" "sparrowx-postgres"
  free_docker_port_conflicts "${PGRST_HOST_PORT}" "sparrowx-postgrest"
  free_docker_port_conflicts "${APP_HOST_PORT}" "sparrowx-app"

  # Remove conflicting Traefik proxy container if present so sparrowx-nginx exclusively owns :80/:443
  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
    log_warn "Stopping & removing conflicting sparrowx-traefik container (fighting sparrowx-nginx for :80/:443)..."
    docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
  fi

  # Free HTTP/HTTPS ports if held by non-sparrowx-nginx processes
  for wp in "${HTTP_PORT}" "${HTTPS_PORT}"; do
    if port_held_by_other "${wp}" "sparrowx-nginx"; then
      log_warn "Clearing foreign process holding port ${wp}/tcp"
      command -v fuser >/dev/null 2>&1 && fuser -k "${wp}/tcp" >/dev/null 2>&1 || true
      sleep 1
    fi
  done

  # Check PostgREST & App port conflicts before launch
  if port_held_by_other "${PGRST_HOST_PORT}" "sparrowx-postgrest"; then
    PGRST_HOST_PORT="$(find_next_free_port 3002)"
    ensure_env_key "PGRST_HOST_PORT" "${PGRST_HOST_PORT}"
    export PGRST_HOST_PORT
    log_warn "Shifted PGRST_HOST_PORT=${PGRST_HOST_PORT} to bypass port conflict"
  fi
  if port_held_by_other "${APP_HOST_PORT}" "sparrowx-app"; then
    APP_HOST_PORT="$(find_next_free_port 3010)"
    ensure_env_key "APP_HOST_PORT" "${APP_HOST_PORT}"
    export APP_HOST_PORT
    if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
      ufw allow in from 172.16.0.0/12 to any port "${APP_HOST_PORT}" proto tcp >/dev/null 2>&1 || true
    fi
    render_sparrowx_nginx_conf
    log_warn "Shifted APP_HOST_PORT=${APP_HOST_PORT} to bypass port conflict"
  fi

  reconcile_compose_containers

  # Sync & self-heal Proxmox, Payment Gateway & UPI env across .env, /etc/sparrowx/app.env & last-good.env
  # BEFORE rebuilding/recreating sparrowx-app so docker-compose.ovh.yml loads clean working credentials
  if spx_service_enabled infra; then auto_heal_proxmox_env || true; fi
  if spx_service_enabled billing; then auto_heal_payment_env; fi
  snapshot_last_good_env

  IS_PG_RUNNING="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx "sparrowx-postgres" || true)"
  IS_PGRST_RUNNING="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx "sparrowx-postgrest" || true)"

  ENABLED_FLEET_SERVICES=("postgres" "postgrest" "redis" "${APP_SERVICE}" "nginx")
  spx_service_enabled smtp && ENABLED_FLEET_SERVICES+=("smtp")
  spx_service_enabled phpmyadmin && ENABLED_FLEET_SERVICES+=("phpmyadmin")
  if spx_any_service_enabled deploy ai game; then
    ENABLED_FLEET_SERVICES+=("deploy-worker")
  fi

  BUILD_ARGS=("build")
  [ "${FORCE_REBUILD}" = "true" ] && BUILD_ARGS+=("--no-cache")
  BUILD_ARGS+=("${APP_SERVICE}")
  NEED_WORKER_BUILD="false"
  if ! spx_any_service_enabled deploy ai game; then
    log_info "Service switch: deploy, ai, game are all disabled/retired — skipping deploy-worker build"
  elif grep -qE '^[[:space:]]+deploy-worker:' "${COMPOSE_FILE}" 2>/dev/null; then
    if [ "${FORCE_REBUILD}" = "true" ] || ! docker image inspect "$(basename "${COMPOSE_FILE%.*}" | tr '[:upper:]' '[:lower:]')" >/dev/null 2>&1; then
      if [ "${FAST_MODE}" != "true" ]; then
        if [ -n "${BEFORE_HASH:-}" ] && [ -n "${AFTER_HASH:-}" ] && [ "${BEFORE_HASH}" != "${AFTER_HASH}" ] && [ -d "${INSTALL_DIR}/.git" ]; then
          if git -C "${INSTALL_DIR}" diff --name-only "${BEFORE_HASH}" "${AFTER_HASH}" 2>/dev/null | grep -qE '^(worker/|Dockerfile|package\.json|package-lock\.json|services\.config\.json|src/services/)'; then
            NEED_WORKER_BUILD="true"
          fi
        elif [ "${FORCE_REBUILD}" = "true" ]; then
          NEED_WORKER_BUILD="true"
        fi
      fi
    fi
    if [ "${NEED_WORKER_BUILD}" = "true" ] || ! docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-deploy-worker"; then
      BUILD_ARGS+=("deploy-worker")
      NEED_WORKER_BUILD="true"
    else
      log_info "Skipping deploy-worker rebuild (unchanged — use --rebuild to force)"
    fi
  fi

  if [ -n "${IS_PG_RUNNING}" ] && [ -n "${IS_PGRST_RUNNING}" ] && [ "${FORCE_DB_INSTALL}" = "false" ]; then
    log_info "PostgreSQL & PostgREST running cleanly — zero-downtime update for ${APP_SERVICE} (old container stays LIVE during build & canary check)..."
    APP_UPDATE_SERVICES=("${APP_SERVICE}")
    if [ "${NEED_WORKER_BUILD}" = "true" ]; then
      APP_UPDATE_SERVICES+=("deploy-worker")
    fi
    UP_FLAGS=("up" "-d" "--no-deps" "--no-build")
    [ "${SPARROWX_VAULT_UPDATED:-no}" = "yes" ] && UP_FLAGS+=("--force-recreate")
    UP_FLAGS+=("${APP_UPDATE_SERVICES[@]}")
    if run_live_step "Building ${BUILD_ARGS[*]} image (BuildKit cache enabled)" compose_cmd -f "${COMPOSE_FILE}" "${BUILD_ARGS[@]}"; then
      # Tag previous live image as :prev so we can auto-rollback if post-swap health fails
      PREV_APP_IMAGE="$(docker inspect -f '{{.Image}}' sparrowx-app 2>/dev/null || true)"
      if [ -n "${PREV_APP_IMAGE}" ]; then
        docker tag "${PREV_APP_IMAGE}" "sparrowx-app:prev" >/dev/null 2>&1 || true
      fi

      # Canary boot check: verify the new image starts and passes /api/v1/health BEFORE replacing live sparrowx-app
      NEW_APP_IMAGE="$(compose_cmd -f "${COMPOSE_FILE}" images -q "${APP_SERVICE}" 2>/dev/null | head -n1 || true)"
      CANARY_OK="true"
      if [ -n "${NEW_APP_IMAGE}" ] && docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app"; then
        log_info "Running canary health check on new ${APP_SERVICE} image (live traffic stays on current container)..."
        docker rm -f sparrowx-app-canary >/dev/null 2>&1 || true
        if docker run -d --name sparrowx-app-canary --network sparrowx_net \
          --env-file "${INSTALL_DIR}/.env" \
          -e NODE_ENV=production -e PORT=3000 -e HOST=0.0.0.0 \
          -e POSTGREST_INTERNAL_URL=http://postgrest:3001 \
          -e SPARROWX_DB_REST_URL=http://postgrest:3001 \
          -e SPARROWX_NETWORK_PULSE_ENABLED=false \
          "${NEW_APP_IMAGE}" >/dev/null 2>&1; then
          CANARY_OK="false"
          for _cw in $(seq 1 15); do
            if docker exec sparrowx-app-canary wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1; then
              CANARY_OK="true"
              break
            fi
            sleep 1
          done
          docker rm -f sparrowx-app-canary >/dev/null 2>&1 || true
        fi
      fi

      if [ "${CANARY_OK}" != "true" ]; then
        log_err "Canary health check FAILED — keeping OLD live sparrowx-app running (zero downtime rollback)!"
        BUILD_FAILED="true"
      elif ! run_live_step "Swapping ${APP_UPDATE_SERVICES[*]} (zero-downtime for DB, nginx & client nodes)" compose_cmd -f "${COMPOSE_FILE}" "${UP_FLAGS[@]}"; then
        log_warn "Scoped recreate of ${APP_UPDATE_SERVICES[*]} hit a conflict — clearing only orphaned temp containers and retrying (preserving postgres, postgrest, nginx & all client servers)"
        docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^[0-9a-f]{12}_sparrowx-(app|deploy-worker)$' | xargs -r docker rm -f >/dev/null 2>&1 || true
        if ! run_live_step "Retrying scoped startup of ${APP_UPDATE_SERVICES[*]}" compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build "${APP_UPDATE_SERVICES[@]}"; then
          BUILD_FAILED="true"
          log_warn "Scoped update failed — existing live containers, database volumes, and client servers were NOT torn down."
        fi
      fi
      if [ "${BUILD_FAILED}" != "true" ]; then
        # Post-swap health verification with automatic rollback to sparrowx-app:prev
        POST_SWAP_OK="false"
        for _psw in $(seq 1 15); do
          if docker exec sparrowx-app wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1; then
            POST_SWAP_OK="true"
            break
          fi
          sleep 1
        done
        if [ "${POST_SWAP_OK}" != "true" ] && docker image inspect sparrowx-app:prev >/dev/null 2>&1; then
          log_err "Post-swap health check FAILED — rolling back ${APP_SERVICE} to sparrowx-app:prev!"
          if [ -n "${NEW_APP_IMAGE}" ]; then
            _PREV_REPO_TAG="$(docker inspect -f '{{index .RepoTags 0}}' "${NEW_APP_IMAGE}" 2>/dev/null || true)"
            [ -n "${_PREV_REPO_TAG}" ] && docker tag sparrowx-app:prev "${_PREV_REPO_TAG}" >/dev/null 2>&1 || true
          fi
          compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build --force-recreate "${APP_SERVICE}" >/dev/null 2>&1 || true
          BUILD_FAILED="true"
        else
          render_sparrowx_nginx_conf
          if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
            docker exec sparrowx-nginx nginx -t >/dev/null 2>&1 && docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
          else
            compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build nginx >/dev/null 2>&1 || docker start sparrowx-nginx >/dev/null 2>&1 || true
          fi
          log_ok "Updated ${APP_UPDATE_SERVICES[*]} and gracefully reloaded sparrowx-nginx (zero downtime for DB, nginx & client servers)"
        fi
      fi
    else
      BUILD_FAILED="true"
    fi
  else
    if port_held_by_other "${PG_HOST_PORT}" "sparrowx-postgres"; then
      log_warn "Host port ${PG_HOST_PORT} is in use by another process — reassigning PG_HOST_PORT instead of killing it"
      PG_HOST_PORT="$(find_next_free_port 5433)"
      ensure_env_key "PG_HOST_PORT" "${PG_HOST_PORT}"
      export PG_HOST_PORT
      log_warn "Reassigned PG_HOST_PORT=${PG_HOST_PORT} in .env"
    fi

    log_info "Building ${APP_SERVICE} image & launching Full-Stack Docker fleet via $(basename "${COMPOSE_FILE}") (preserving existing DB volumes & client servers)..."
    if run_live_step "Building ${APP_SERVICE} Docker image (Vite + Nitro SSR)" compose_cmd -f "${COMPOSE_FILE}" "${BUILD_ARGS[@]}"; then
      if ! run_live_step "Launching enabled Docker fleet (${ENABLED_FLEET_SERVICES[*]})" compose_cmd -f "${COMPOSE_FILE}" up -d --no-build "${ENABLED_FLEET_SERVICES[@]}"; then
        log_warn "Initial Compose startup hit a conflict — retrying safely without tearing down postgres, sparrowx_net, or client servers"
        docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^[0-9a-f]{12}_sparrowx-' | xargs -r docker rm -f >/dev/null 2>&1 || true
        if ! run_live_step "Retrying safe Docker fleet startup" compose_cmd -f "${COMPOSE_FILE}" up -d --no-build "${ENABLED_FLEET_SERVICES[@]}"; then
          BUILD_FAILED="true"
          log_warn "Fleet startup failed — no volumes, networks, or running client servers were removed. Run 'docker ps' and check the failing container error above."
        fi
      fi
    else
      BUILD_FAILED="true"
    fi
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build postgres postgrest >/dev/null 2>&1 || true
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build nginx >/dev/null 2>&1 || true
    render_sparrowx_nginx_conf
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
      docker exec sparrowx-nginx nginx -t >/dev/null 2>&1 && docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
    else
      docker start sparrowx-nginx >/dev/null 2>&1 || true
    fi
  fi

  if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app"; then
    rm -rf "${INSTALL_DIR}/.output" 2>/dev/null || true
    docker cp sparrowx-app:/app/.output "${INSTALL_DIR}/.output" >/dev/null 2>&1 || true
  fi

  if declare -F prompt_and_sync_cloudflare_dns >/dev/null 2>&1; then
    prompt_and_sync_cloudflare_dns || true
  elif [ -f "${INSTALL_DIR}/deploy/cf-dns-sync.sh" ]; then
    INSTALL_DIR="${INSTALL_DIR}" SPARROWX_DOMAIN="${SPARROWX_DOMAIN}" SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP}" \
      bash "${INSTALL_DIR}/deploy/cf-dns-sync.sh" || true
  fi
  if spx_service_enabled game; then
    ensure_gamesec_landing_running || true
  else
    log_info "Service switch: game is $(spx_service_status game) — skipping gamesec landing"
  fi
  if spx_service_enabled security; then
    ensure_netsec_dashboard_running || true
  else
    log_info "Service switch: security is $(spx_service_status security) — skipping netsec dashboard"
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
      docker stop sparrowx-netsec >/dev/null 2>&1 && log_info "Stopped sparrowx-netsec (security disabled/retired)" || true
    fi
  fi
  ensure_game_letsencrypt_ssl
  ensure_core_letsencrypt_ssl
  render_sparrowx_nginx_conf
  docker exec sparrowx-nginx nginx -t >/dev/null 2>&1 && docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
  if [ "${FAST_MODE}" != "true" ] && [ -x "${INSTALL_DIR}/deploy/ssl-renew.sh" ]; then
    run_live_step "Refreshing Let's Encrypt SSL certificates" bash "${INSTALL_DIR}/deploy/ssl-renew.sh" || true
  elif [ "${FAST_MODE}" = "true" ]; then
    log_info "Fast mode: skipped ssl-renew.sh"
  fi

  if [ "${BUILD_FAILED}" = "true" ]; then
    if [ -x "${INSTALL_DIR}/fix.sh" ]; then
      log_warn "Build/startup reported errors — invoking autonomous doctor (fix.sh --auto --rebuild)"
      "${INSTALL_DIR}/fix.sh" --auto --rebuild
    fi
    if ! curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
      ensure_native_fallback_running || true
    fi
  fi
else
  log_info "Docker unavailable — rebuilding native Node.js SparrowX server..."
  if declare -F prompt_and_sync_cloudflare_dns >/dev/null 2>&1; then
    prompt_and_sync_cloudflare_dns || true
  elif [ -f "${INSTALL_DIR}/deploy/cf-dns-sync.sh" ]; then
    INSTALL_DIR="${INSTALL_DIR}" SPARROWX_DOMAIN="${SPARROWX_DOMAIN}" SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP}" \
      bash "${INSTALL_DIR}/deploy/cf-dns-sync.sh" || true
  fi
  ensure_native_fallback_running || true
  if spx_service_enabled game; then
    ensure_gamesec_landing_running || true
  else
    log_info "Service switch: game is $(spx_service_status game) — skipping gamesec landing"
  fi
  if spx_service_enabled security; then
    ensure_netsec_dashboard_running || true
  else
    log_info "Service switch: security is $(spx_service_status security) — skipping netsec dashboard"
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
      docker stop sparrowx-netsec >/dev/null 2>&1 && log_info "Stopped sparrowx-netsec (security disabled/retired)" || true
    fi
  fi
fi

# ==============================================================================
# STEP 7/7: PostgreSQL Role/Schema Verify, DB Sync & Live Health Gate
# ==============================================================================
draw_progress 7 7 "DB Schema Sync & Health Probe"

if [ "${HAS_DOCKER}" = "true" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
  for _pgw in $(seq 1 15); do
    docker exec sparrowx-postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -q >/dev/null 2>&1 && break
    sleep 1
  done
  _ESC_PG_PASS="${POSTGRES_PASSWORD//\'/\'\'}"
  _PG_SU=""
  for _pg_cand in "${POSTGRES_USER}" "sparrowx" "postgres"; do
    if docker exec -u postgres sparrowx-postgres psql -U "${_pg_cand}" -d postgres -tAc "SELECT 1;" >/dev/null 2>&1; then
      _PG_SU="${_pg_cand}"
      break
    fi
  done
  if [ -n "${_PG_SU}" ]; then
    docker exec -u postgres sparrowx-postgres psql -U "${_PG_SU}" -d postgres -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${POSTGRES_USER}') THEN CREATE ROLE \"${POSTGRES_USER}\" WITH SUPERUSER LOGIN PASSWORD '${_ESC_PG_PASS}'; ELSE ALTER ROLE \"${POSTGRES_USER}\" WITH SUPERUSER LOGIN PASSWORD '${_ESC_PG_PASS}'; END IF; END \$\$;" >/dev/null 2>&1 || true
    if ! docker exec -u postgres sparrowx-postgres psql -U "${_PG_SU}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${POSTGRES_DB}';" 2>/dev/null | grep -qx "1"; then
      docker exec -u postgres sparrowx-postgres psql -U "${_PG_SU}" -d postgres -c "CREATE DATABASE \"${POSTGRES_DB}\" OWNER \"${POSTGRES_USER}\";" >/dev/null 2>&1 || true
    fi
  fi
  if [ -f /tmp/sparrowx-pending-restore.sql ]; then
    log_info "Restoring PostgreSQL database from migration bundle..."
    if docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" sparrowx-postgres psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < /tmp/sparrowx-pending-restore.sql >/dev/null 2>&1; then
      log_ok "Migration bundle PostgreSQL dump restored successfully"
    else
      log_warn "PostgreSQL restore hit non-fatal warnings — continuing with idempotent schema sync"
    fi
    rm -f /tmp/sparrowx-pending-restore.sql
  fi
  if [ -f "${INSTALL_DIR}/ovh/schema.sql" ]; then
    if ! docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" sparrowx-postgres psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1; then
      if [ -n "${_PG_SU}" ]; then
        docker exec -i -u postgres sparrowx-postgres psql -U "${_PG_SU}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1 || true
      fi
    fi
    if [ -f "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" ]; then
      docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" sparrowx-postgres psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" >/dev/null 2>&1 || true
    fi
    # Zero-downtime PostgREST schema cache reload (SIGUSR1) instead of container restart
    docker kill -s SIGUSR1 sparrowx-postgrest >/dev/null 2>&1 || true
    if docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" sparrowx-postgres psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT 1 FROM public.clients LIMIT 0;" >/dev/null 2>&1; then
      log_ok "Synchronized sovereign PostgreSQL 16 password, schema, roles & Game Portal tables"
    else
      log_warn "PostgreSQL TCP verification failed for ${POSTGRES_USER}@${POSTGRES_DB} — check sparrowx-postgres logs"
    fi
  fi
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-redis"; then
    log_ok "Redis 7 rate-limiter & BullMQ queue running (sparrowx-redis)"
  else
    compose_cmd -f "${COMPOSE_FILE}" up -d redis >/dev/null 2>&1 && log_ok "Started sparrowx-redis" || log_warn "Could not start sparrowx-redis"
  fi
  if spx_any_service_enabled deploy ai game; then
    if compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build deploy-worker >/dev/null 2>&1; then
      log_ok "BullMQ deploy-worker active (+ enabled deploy/ai/game loops)"
    else
      log_warn "deploy-worker not started (check compose profile/logs)"
    fi
  else
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-deploy-worker"; then
      docker stop sparrowx-deploy-worker >/dev/null 2>&1 && log_info "Stopped sparrowx-deploy-worker (deploy, ai & game disabled/retired)" || true
    else
      log_info "Service switch: deploy/ai/game disabled/retired — skipping deploy-worker"
    fi
  fi
  if ! spx_service_enabled phpmyadmin && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-phpmyadmin"; then
    docker stop sparrowx-phpmyadmin >/dev/null 2>&1 && log_info "Stopped sparrowx-phpmyadmin (disabled/retired)" || true
  fi
  if ! spx_service_enabled smtp && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-smtp"; then
    docker stop sparrowx-smtp >/dev/null 2>&1 && log_info "Stopped sparrowx-smtp (disabled/retired)" || true
  fi
  if [ -x "${INSTALL_DIR}/deploy/backup-all-dbs.sh" ] || [ -f "${INSTALL_DIR}/deploy/backup-all-dbs.sh" ]; then
    mkdir -p "${INSTALL_DIR}/backups" 2>/dev/null || true
    if [ -z "$(find "${INSTALL_DIR}/backups" -maxdepth 2 \( -name '*.sql*' -o -name '*.dump*' -o -name '*.gz' \) 2>/dev/null | head -n1)" ]; then
      bash "${INSTALL_DIR}/deploy/backup-all-dbs.sh" >/dev/null 2>&1 || true
    fi
  fi
fi

# Verify HTTP health endpoint responds 200 OK
log_info "Probing SparrowX HTTP & PostgREST health endpoints..."
HEALTH_OK="false"
for _i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    HEALTH_OK="true"
    break
  fi
  sleep 2
done

if [ "${HEALTH_OK}" = "true" ]; then
  log_ok "SparrowX Web Server healthy (http://127.0.0.1:${APP_HOST_PORT}/api/v1/health -> 200 OK)"
else
  log_warn "Health probe failed — running deep recovery doctor (fix.sh --auto)"
  if [ -x "${INSTALL_DIR}/fix.sh" ]; then
    "${INSTALL_DIR}/fix.sh" --auto
    curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1 && HEALTH_OK="true"
  fi
  if [ "${HEALTH_OK}" != "true" ]; then
    ensure_native_fallback_running || true
    for _nf in 1 2 3 4 5; do
      if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
        HEALTH_OK="true"
        break
      fi
      sleep 2
    done
  fi
fi

# Seed or verify local DB population
EXISTING_USERS_COUNT="0"
if curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/app_users?select=id&limit=1" 2>/dev/null | grep -q '"id"'; then
  EXISTING_USERS_COUNT="1"
fi

if [ -f "${DB_MARKER_FILE}" ] || [ "${EXISTING_USERS_COUNT}" = "1" ]; then
  if [ "${FORCE_DB_INSTALL}" = "true" ]; then
    log_info "--reinstall-db requested: re-syncing Local OVH DB & per-user folders..."
    sleep 2
    "${INSTALL_DIR}/manage-db.sh" sync >/dev/null 2>&1 && touch "${DB_MARKER_FILE}" || true
  else
    touch "${DB_MARKER_FILE}" 2>/dev/null || true
    log_ok "PostgreSQL database & accounts intact (use './update.sh --reinstall-db' to force re-sync)"
  fi
else
  log_info "First-time setup: seeding Local OVH DB & per-user directories..."
  sleep 3
  "${INSTALL_DIR}/manage-db.sh" sync >/dev/null 2>&1 && touch "${DB_MARKER_FILE}" || true
fi

PGRST_STATUS="$(curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/" >/dev/null 2>&1 && echo "ONLINE" || echo "STARTING")"
EDGE_STATUS="$(curl -fsS -o /dev/null -w "%{http_code}" "http://127.0.0.1:${HTTP_PORT}/api/v1/health" 2>/dev/null | grep -qE "^(200|301|302)$" && echo "ONLINE" || echo "CHECK")"
if [ "${FAST_MODE}" != "true" ] && [ -f "${INSTALL_DIR}/ovh/optimize-and-maintain.sh" ]; then
  run_live_step "Applying SparrowX performance tuning (BBR, PHP-FPM, OPcache, MariaDB)" \
    bash "${INSTALL_DIR}/ovh/optimize-and-maintain.sh" --optimize || log_warn "Optimizer completed with non-fatal warnings."
  run_live_step "Installing 2-minute autonomous maintainer daemon" \
    bash "${INSTALL_DIR}/ovh/optimize-and-maintain.sh" --install-daemon || log_warn "Maintainer timer install had warnings."
elif [ "${FAST_MODE}" = "true" ]; then
  log_info "Fast mode: skipped host optimizer & maintainer daemon reinstall"
fi

PTERO_STATUS="NOT INSTALLED"
if spx_service_enabled game && is_pterodactyl_installed; then
  # Always sync the fixed Pterodactyl SSO bridge (bypasses routes-v7.php / React SPA 404)
  if [ -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" ] && [ -d /var/www/pterodactyl/public ]; then
    cp -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" /var/www/pterodactyl/public/sparrowx-sso.php 2>/dev/null || true
    chmod 644 /var/www/pterodactyl/public/sparrowx-sso.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown www-data:www-data /var/www/pterodactyl/public/sparrowx-sso.php 2>/dev/null || true
    log_ok "Synced Pterodactyl SSO bridge (/var/www/pterodactyl/public/sparrowx-sso.php)"
  fi
  if [ "${FAST_MODE}" != "true" ] && [ -f "${INSTALL_DIR}/ovh/ptero-eggs-sync.sh" ]; then
    log_info "Syncing Lightweight Stellar Midnight Black & Red Palette + Curated Game/Bot Eggs into Pterodactyl..."
    bash "${INSTALL_DIR}/ovh/ptero-eggs-sync.sh" || log_warn "Pterodactyl eggs/theme sync had non-fatal warnings."
  fi
  if [ "${FAST_MODE}" != "true" ] && [ -f "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" ]; then
    log_info "Checking & syncing ALL official Pterodactyl eggs, first-boot default gamemodes & server repairs..."
    if [ -x /usr/local/bin/sparrowx-eggs ]; then
      /usr/local/bin/sparrowx-eggs sync && log_ok "Egg Manager (sparrowx-eggs sync) completed." || log_warn "Full Pterodactyl egg packager sync had non-fatal warnings."
    else
      bash "${INSTALL_DIR}/deploy/ptero-egg-packager.sh" sync && log_ok "Egg Manager (ptero-egg-packager.sh sync) completed." || log_warn "Full Pterodactyl egg packager sync had non-fatal warnings."
    fi
  fi
  # Always restore www-data ownership after egg/theme scripts bootstrap Laravel as root
  fix_ptero_permissions
  PTERO_EDGE_CODE="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000")"
  if ! echo "${PTERO_EDGE_CODE}" | grep -qE "^(200|301|302)$"; then
    heal_pterodactyl_host_nginx
    fix_ptero_permissions
    if [ "${PTERO_EDGE_CODE}" = "500" ] && [ -f /var/www/pterodactyl/artisan ]; then
      local _ptero_php
      _ptero_php="$(command -v php || true)"
      if [ -n "${_ptero_php}" ]; then
        rm -f /var/www/pterodactyl/bootstrap/cache/config.php 2>/dev/null || true
        (cd /var/www/pterodactyl && sudo -u www-data env HOME=/tmp "${_ptero_php}" artisan config:clear >/dev/null 2>&1 || true)
        (cd /var/www/pterodactyl && sudo -u www-data env HOME=/tmp "${_ptero_php}" artisan view:clear >/dev/null 2>&1 || true)
        (cd /var/www/pterodactyl && sudo -u www-data env HOME=/tmp "${_ptero_php}" artisan cache:clear >/dev/null 2>&1 || true)
        fix_ptero_permissions
      fi
    fi
    render_sparrowx_nginx_conf
    docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    sleep 2
    PTERO_EDGE_CODE="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || true)"
    [ -z "${PTERO_EDGE_CODE}" ] && PTERO_EDGE_CODE="000"
    if [ "${PTERO_EDGE_CODE}" = "500" ]; then
      local _latest_ptero_log
      _latest_ptero_log="$(ls -1t /var/www/pterodactyl/storage/logs/laravel*.log 2>/dev/null | head -n1 || true)"
      if [ -n "${_latest_ptero_log}" ]; then
        local _ptero_exc
        _ptero_exc="$(grep -oE '[A-Za-z0-9_\\]+(Exception|Error)' "${_latest_ptero_log}" 2>/dev/null | tail -n1 || true)"
        log_warn "Pterodactyl returned HTTP 500 (latest exception in $(basename "${_latest_ptero_log}"): ${_ptero_exc:-unknown})."
      fi
    fi
  fi
  PTERO_STATUS="$(echo "${PTERO_EDGE_CODE}" | grep -qE "^(200|301|302)$" && echo "ONLINE (:${PTERO_PORT})" || echo "CHECK (HTTP ${PTERO_EDGE_CODE})")"
fi

# Live Multi-Domain Edge Probe & Auto-Heal across ALL platform subdomains
probe_platform_domain() {
  local host_dom="$1"
  local code
  code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${host_dom}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || true)"
  [ -z "${code}" ] && code="000"
  echo "${code}"
}

# Active enabled platform hosts only (skips disabled/retired services from services.config.json).
PLATFORM_DOMAINS_ALL=()
spx_service_enabled infra   && PLATFORM_DOMAINS_ALL+=("${DOMAIN_INFRA}")
spx_service_enabled deploy  && PLATFORM_DOMAINS_ALL+=("${DOMAIN_DEPLOY}")
spx_service_enabled db      && PLATFORM_DOMAINS_ALL+=("db.${SPARROWX_DOMAIN}")
spx_service_enabled drop    && PLATFORM_DOMAINS_ALL+=("file.${SPARROWX_DOMAIN}")
spx_service_enabled gateway && PLATFORM_DOMAINS_ALL+=("api.${SPARROWX_DOMAIN}")
spx_service_enabled game    && PLATFORM_DOMAINS_ALL+=("${DOMAIN_GAME_WEB}" "${DOMAIN_GAME_DASH}" "${DOMAIN_GAME_FREE}")

FAILED_PLAT_DOMAINS=()
for _pd in "${PLATFORM_DOMAINS_ALL[@]}"; do
  _pc="$(probe_platform_domain "${_pd}")"
  if ! echo "${_pc}" | grep -qE "^(200|301|302|307|308|401|403)$"; then
    FAILED_PLAT_DOMAINS+=("${_pd}:${_pc}")
  fi
done

if [ "${#FAILED_PLAT_DOMAINS[@]}" -gt 0 ]; then
  log_warn "Platform subdomain probe detected failure(s): ${FAILED_PLAT_DOMAINS[*]} — auto-healing Nginx & app upstream"
  if [ "${HAS_DOCKER}" = "true" ]; then
    if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-app"; then
      docker start sparrowx-app >/dev/null 2>&1 || true
    fi
    render_sparrowx_nginx_conf
    if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
      compose_cmd -f "${COMPOSE_FILE}" up -d --force-recreate --no-deps --no-build nginx >/dev/null 2>&1 || docker start sparrowx-nginx >/dev/null 2>&1 || true
    elif docker exec sparrowx-nginx nginx -t >/dev/null 2>&1; then
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    else
      compose_cmd -f "${COMPOSE_FILE}" up -d --force-recreate --no-deps --no-build nginx >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    fi
    sleep 2
  fi
  if ! curl -fsS --max-time 4 "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    ensure_native_fallback_running || true
  fi
  STILL_FAILED_PLAT=()
  for _pd in "${PLATFORM_DOMAINS_ALL[@]}"; do
    _pc="$(probe_platform_domain "${_pd}")"
    if ! echo "${_pc}" | grep -qE "^(200|301|302|307|308|401|403)$"; then
      STILL_FAILED_PLAT+=("${_pd}:${_pc}")
    fi
  done
  if [ "${#STILL_FAILED_PLAT[@]}" -eq 0 ]; then
    log_ok "Auto-healed all ${#PLATFORM_DOMAINS_ALL[@]} SparrowX platform subdomains successfully"
  else
    log_err "Subdomain(s) still returning errors after heal: ${STILL_FAILED_PLAT[*]}"
  fi
else
  log_ok "All ${#PLATFORM_DOMAINS_ALL[@]} active platform subdomains verified ONLINE over HTTPS (infra, deploy, db, file, api, game)"
fi

INFRA_EDGE_CODE="$(spx_service_enabled infra && probe_platform_domain "${DOMAIN_INFRA}" || echo "OFF")"
AI_EDGE_CODE="$(spx_service_enabled ai && probe_platform_domain "${DOMAIN_AI}" || echo "OFF")"
DEPLOY_EDGE_CODE="$(spx_service_enabled deploy && probe_platform_domain "${DOMAIN_DEPLOY}" || echo "OFF")"
DPDP_EDGE_CODE="OFF"
PLAT_SUITE_STATUS="INFRA:${INFRA_EDGE_CODE} AI:${AI_EDGE_CODE} DEPLOY:${DEPLOY_EDGE_CODE} DPDP:${DPDP_EDGE_CODE}"

GAMESEC_STATUS="RETIRED -> 301 https://${DOMAIN_NETSEC}"
if spx_service_enabled security; then
  NETSEC_EDGE_CODE="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || true)"
  [ -z "${NETSEC_EDGE_CODE}" ] && NETSEC_EDGE_CODE="000"
  if ! echo "${NETSEC_EDGE_CODE}" | grep -qE "^(200|301|302|307|308)$"; then
    ensure_netsec_dashboard_running || true
    sleep 2
    NETSEC_EDGE_CODE="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || true)"
    [ -z "${NETSEC_EDGE_CODE}" ] && NETSEC_EDGE_CODE="000"
  fi
  if echo "${NETSEC_EDGE_CODE}" | grep -qE "^(200|301|302|307|308)$"; then
    NETSEC_STATUS="ONLINE (HTTP ${NETSEC_EDGE_CODE} -> :${NETSEC_PORT})"
  elif [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
    NETSEC_STATUS="CHECK UPSTREAM (HTTP ${NETSEC_EDGE_CODE})"
  elif [ ! -s "${NETSEC_DIR}/.env" ] || { ! grep -qE '^DATABASE_URL=.+' "${NETSEC_DIR}/.env" 2>/dev/null && ! grep -qE '^SUPABASE_URL=.+' "${NETSEC_DIR}/.env" 2>/dev/null; }; then
    NETSEC_STATUS="NEEDS DB CONFIG (${NETSEC_DIR}/.env)"
  else
    NETSEC_STATUS="CHECK (HTTP ${NETSEC_EDGE_CODE} -> :${NETSEC_PORT})"
  fi
else
  NETSEC_STATUS="SWITCHED OFF ($(spx_service_status security | tr '[:lower:]' '[:upper:]'))"
fi

if [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
  run_live_step "Refreshing live infra backup archive (infra-backup/sparrowx-infra-latest.tar.gz)" \
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" now || true
fi

if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
  run_live_step "Healing WireGuard wg0, Proxmox :8006 NAT, Docker iptables & web health" \
    bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --once || true
fi

# ==============================================================================
# FULL-FLOW VERIFICATION GATE (Auto-jumps into fix.sh / Proxmox Wizard on issue)
# ==============================================================================
_FLOW_NEEDS_CORE_FIX="false"
_FLOW_NEEDS_PVE_WIZARD="false"
[ "${#STILL_FAILED_PLAT[@]:-0}" -gt 0 ] 2>/dev/null && _FLOW_NEEDS_CORE_FIX="true"
if ! curl -fsS --max-time 4 "http://127.0.0.1:${APP_HOST_PORT:-3000}/api/v1/health" >/dev/null 2>&1; then
  _FLOW_NEEDS_CORE_FIX="true"
fi

# Detect conflicting Proxmox values where /etc/sparrowx/app.env shadows ${INSTALL_DIR}/.env in Docker Compose
if [ -f "${INSTALL_DIR}/.env" ] && [ -f "/etc/sparrowx/app.env" ]; then
  _ENV_PVE_TID="$(awk -F= '/^PROXMOX_TOKEN_ID=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
  _APP_PVE_TID="$(awk -F= '/^PROXMOX_TOKEN_ID=/{sub(/^[^=]*=/,""); print; exit}' "/etc/sparrowx/app.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
  _ENV_PVE_URL="$(awk -F= '/^PROXMOX_API_URL=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
  _APP_PVE_URL="$(awk -F= '/^PROXMOX_API_URL=/{sub(/^[^=]*=/,""); print; exit}' "/etc/sparrowx/app.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
  if { [ -n "${_ENV_PVE_TID}" ] && [ -n "${_APP_PVE_TID}" ] && [ "${_ENV_PVE_TID}" != "${_APP_PVE_TID}" ]; } || \
     { [ -n "${_ENV_PVE_URL}" ] && [ -n "${_APP_PVE_URL}" ] && [ "${_ENV_PVE_URL}" != "${_APP_PVE_URL}" ]; }; then
    log_warn "Proxmox config conflict: /etc/sparrowx/app.env overrides ${INSTALL_DIR}/.env in Docker Compose! Sync them or remove stale PROXMOX_* lines from /etc/sparrowx/app.env (or click 'Verify & Save Live Connection' in Infra Setup)."
  fi
fi

_UPD_PVE_URL="${PROXMOX_API_URL:-${PVE_URL:-}}"
_UPD_PVE_TID="${PROXMOX_TOKEN_ID:-${PVE_TOKEN_ID:-}}"
_UPD_PVE_TSEC="${PROXMOX_TOKEN_SECRET:-${PVE_TOKEN_SECRET:-}}"
_UPD_PVE_NODE="${PROXMOX_NODE:-${PVE_NODE:-spa}}"
_UPD_PVE_HTTP="000"
if [ -n "${_UPD_PVE_URL}" ] && [ -n "${_UPD_PVE_TID}" ] && [ -n "${_UPD_PVE_TSEC}" ]; then
  _UPD_PVE_HTTP="$(probe_proxmox_api "${_UPD_PVE_NODE}")"
  [ -z "${_UPD_PVE_HTTP}" ] && _UPD_PVE_HTTP="000"
fi
[ "${_UPD_PVE_HTTP}" != "200" ] && _FLOW_NEEDS_PVE_WIZARD="true"

_UPD_WG_HS="0"
if command -v wg >/dev/null 2>&1 && systemctl is-active --quiet wg-quick@wg0 2>/dev/null; then
  _UPD_WG_HS="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>0) c++} END{print c+0}' || echo "0")"
else
  [ -n "${_UPD_PVE_URL}" ] && _FLOW_NEEDS_PVE_WIZARD="true"
fi
[ "${_UPD_WG_HS:-0}" -eq 0 ] 2>/dev/null && [ -n "${_UPD_PVE_URL}" ] && _FLOW_NEEDS_PVE_WIZARD="true"

_UPD_IP_POOL_FREE="0"
if [ "${HAS_DOCKER:-false}" = "true" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
  _UPD_IP_POOL_FREE="$(docker exec -i sparrowx-postgres psql -U "${POSTGRES_USER:-sparrowx}" -d "${POSTGRES_DB:-sparrowx_db}" -Atc \
    "SELECT COUNT(*) FROM public.infra_ip_pool WHERE status = 'free';" 2>/dev/null | tr -d '[:space:]' || echo "0")"
fi
[ "${_UPD_IP_POOL_FREE:-0}" -eq 0 ] 2>/dev/null && _FLOW_NEEDS_PVE_WIZARD="true"

if [ "${_FLOW_NEEDS_CORE_FIX}" = "true" ] && [ -f "${INSTALL_DIR}/fix.sh" ]; then
  log_warn "Full-flow check detected edge/backend errors — automatically jumping into fix.sh recovery mode..."
  if [ -t 0 ]; then
    bash "${INSTALL_DIR}/fix.sh" || true
  else
    bash "${INSTALL_DIR}/fix.sh" --auto || true
  fi
elif [ "${_FLOW_NEEDS_PVE_WIZARD}" = "true" ] && [ -t 0 ] && [ -f "${INSTALL_DIR}/fix.sh" ]; then
  log_warn "Core stack is healthy, but Proxmox API (HTTP ${_UPD_PVE_HTTP}), WireGuard (handshakes=${_UPD_WG_HS:-0}), or OVH IP Pool (free=${_UPD_IP_POOL_FREE:-0}) needs attention — launching Proxmox/OVH Wizard..."
  bash "${INSTALL_DIR}/fix.sh" --proxmox-wizard || true
elif [ "${_FLOW_NEEDS_PVE_WIZARD}" = "true" ]; then
  log_warn "Non-interactive run: Proxmox API (HTTP ${_UPD_PVE_HTTP}), WireGuard (handshakes=${_UPD_WG_HS:-0}), or OVH IP Pool (free=${_UPD_IP_POOL_FREE:-0}) unconfigured. Run: sparrowx-fix --proxmox-wizard (or bash ${INSTALL_DIR}/scripts/ovh-proxmox-setup.sh)"
else
  log_ok "Full-Flow Verification Passed: Subdomains + Backend + Proxmox (${_UPD_PVE_NODE}) + OVH IP Pool (${_UPD_IP_POOL_FREE} free)"
fi

# Post-update persistent last-good env snapshot (never overwrites non-empty values with empty)
snapshot_last_good_env

# Post-update live Payment Gateway & Webhook check (secret-free)
_PAY_CFG_HTTP="000"
_PAY_CFG_BODY=""
if command -v curl >/dev/null 2>&1; then
  _PAY_CFG_TMP="$(mktemp "${TMPDIR:-/tmp}/sparrowx-pay-cfg.XXXXXX" 2>/dev/null || true)"
  if [ -n "${_PAY_CFG_TMP}" ]; then
    _PAY_CFG_HTTP="$(curl -sS --max-time 6 -o "${_PAY_CFG_TMP}" -w "%{http_code}" \
      "http://127.0.0.1:${APP_HOST_PORT:-3000}/api/pay/order?config=1" 2>/dev/null || echo '000')"
    [ -z "${_PAY_CFG_HTTP}" ] && _PAY_CFG_HTTP="000"
    _PAY_CFG_BODY="$(cat "${_PAY_CFG_TMP}" 2>/dev/null || true)"
    rm -f "${_PAY_CFG_TMP}" 2>/dev/null || true
  fi
fi
_PAY_WH_CONFIGURED="false"
if [ -n "$(normalize_payment_val "${RAZORPAY_WEBHOOK_SECRET:-}")" ] || \
   [ -n "$(read_payment_key_from_source "file" "${INSTALL_DIR}/.env" "RAZORPAY_WEBHOOK_SECRET" "SPARROWX_RAZORPAY_WEBHOOK_SECRET")" ] || \
   [ -n "$(read_payment_key_from_source "file" "/etc/sparrowx/app.env" "RAZORPAY_WEBHOOK_SECRET" "SPARROWX_RAZORPAY_WEBHOOK_SECRET")" ]; then
  _PAY_WH_CONFIGURED="true"
fi
if [ "${_PAY_CFG_HTTP}" = "200" ] && \
   printf '%s' "${_PAY_CFG_BODY}" | grep -qE '"checkoutReady"[[:space:]]*:[[:space:]]*true' && \
   printf '%s' "${_PAY_CFG_BODY}" | grep -qE '"configured"[[:space:]]*:[[:space:]]*true'; then
  if [ "${_PAY_WH_CONFIGURED}" = "true" ]; then
    log_ok "Payment Gateway: LIVE (Razorpay checkoutReady=true, configured=true, webhook secret configured)"
    inspector_check "PASS" "Payment Gateway: LIVE (Razorpay checkoutReady=true, configured=true, webhook secret configured)."
  else
    log_warn "Payment Gateway: LIVE (Razorpay checkoutReady=true, configured=true) — CHECK: missing RAZORPAY_WEBHOOK_SECRET"
    inspector_check "PASS" "Payment Gateway: LIVE (Razorpay checkoutReady=true, configured=true)."
    inspector_finding "WARNING" "Payment Gateway webhook secret missing (RAZORPAY_WEBHOOK_SECRET)" "Set RAZORPAY_WEBHOOK_SECRET in ${INSTALL_DIR}/.env and /etc/sparrowx/app.env to verify Razorpay webhook signatures."
  fi
elif [ "${_PAY_CFG_HTTP}" = "200" ]; then
  _PAY_MISSING_VARS=""
  if printf '%s' "${_PAY_CFG_BODY}" | grep -q '"missingEnvVars"'; then
    _PAY_MISSING_VARS="$(printf '%s' "${_PAY_CFG_BODY}" | sed -n 's/.*"missingEnvVars"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' | tr -d '"' | tr ',' ' ' | sed 's/[^A-Z0-9_ ]//g; s/[[:space:]]\+/ /g; s/^ //; s/ $//')"
  fi
  [ -z "${_PAY_MISSING_VARS}" ] && _PAY_MISSING_VARS="RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET"
  log_warn "Payment Gateway: CHECK — missing ${_PAY_MISSING_VARS}"
  inspector_finding "CONFIG" "Payment Gateway: CHECK — missing ${_PAY_MISSING_VARS}" "Configure Razorpay API credentials in ${INSTALL_DIR}/.env and /etc/sparrowx/app.env; secret values are never printed."
else
  log_warn "Payment Gateway: CHECK — /api/pay/order?config=1 returned HTTP ${_PAY_CFG_HTTP}"
  inspector_finding "WARNING" "Payment Gateway probe /api/pay/order?config=1 returned HTTP ${_PAY_CFG_HTTP}" "Verify sparrowx-app is running on port ${APP_HOST_PORT:-3000} and inspect container logs."
fi

# ============================================================================
# STRICT POST-UPDATE INSPECTOR + SECRET-FREE, DETAILED DISCORD AUDIT REPORT
# ============================================================================
inspector_check "PASS" "Updater completed under the deployment lock; revision $(git rev-parse --short HEAD 2>/dev/null || echo unknown)."
for _check_script in update.sh public/update.sh ovh/update.sh; do
  if [ -f "${INSTALL_DIR}/${_check_script}" ] && bash -n "${INSTALL_DIR}/${_check_script}" 2>/dev/null; then
    inspector_check "PASS" "${_check_script}: Bash syntax valid."
  else
    inspector_finding "FAIL" "${_check_script}: missing file or Bash syntax error" "Repair the script and rerun update.sh; no syntax repair is guessed automatically."
  fi
done
if git diff --check -- update.sh public/update.sh ovh/update.sh >/dev/null 2>&1; then
  inspector_check "PASS" "Updater copies have no whitespace or patch-marker errors."
else
  inspector_finding "FAIL" "Updater copies contain whitespace or patch-marker errors" "Review git diff --check output on the server and correct the reported lines."
fi
if [ "${HEALTH_OK:-false}" = "true" ] && curl -fsS --max-time 5 "http://127.0.0.1:${APP_HOST_PORT:-3000}/api/v1/health" >/dev/null 2>&1; then
  inspector_check "PASS" "App health endpoint returned success after update and recovery actions."
else
  inspector_finding "BLOCKER" "App health endpoint is still unavailable after updater recovery" "Inspect container/service logs, then run ./fix.sh --auto; report is diagnostic and does not claim recovery succeeded."
fi
if is_pterodactyl_installed; then
  _UPD_PTERO_HTTP="${PTERO_EDGE_CODE:-000}"
  if systemctl is-active --quiet mariadb 2>/dev/null || systemctl is-active --quiet mysql 2>/dev/null; then
    inspector_check "PASS" "Pterodactyl database service is active."
  else
    inspector_finding "BLOCKER" "Pterodactyl database service is not active" "Check systemctl status mariadb/mysql and its journal before retrying panel migrations."
  fi
  _ptero_queue_connection="$(awk -F= '/^QUEUE_CONNECTION=/{sub(/^[^=]*=/,""); gsub(/["\047\r]/,"",$0); print tolower($0); exit}' /var/www/pterodactyl/.env 2>/dev/null || true)"
  if systemctl is-active --quiet pteroq 2>/dev/null; then
    inspector_check "PASS" "Pterodactyl queue worker is active."
  elif [ "${_ptero_queue_connection}" = "sync" ]; then
    inspector_check "INFO" "Pterodactyl uses the synchronous queue; pteroq is not required."
  else
    inspector_finding "BLOCKER" "Pterodactyl queue worker is not active" "Check systemctl status pteroq and Laravel queue errors in storage/logs/laravel.log."
  fi
  _ptero_cache_driver="$(awk -F= '/^CACHE_(DRIVER|STORE)=/{sub(/^[^=]*=/,""); gsub(/["\047\r]/,"",$0); print tolower($0); exit}' /var/www/pterodactyl/.env 2>/dev/null || true)"
  _ptero_session_driver="$(awk -F= '/^SESSION_DRIVER=/{sub(/^[^=]*=/,""); gsub(/["\047\r]/,"",$0); print tolower($0); exit}' /var/www/pterodactyl/.env 2>/dev/null || true)"
  if systemctl is-active --quiet redis-server 2>/dev/null || systemctl is-active --quiet redis 2>/dev/null; then
    inspector_check "PASS" "Pterodactyl Redis service is active."
  elif [ "${_ptero_cache_driver}" = "file" ] && [ "${_ptero_session_driver}" = "file" ]; then
    inspector_check "INFO" "Redis is offline; Pterodactyl cache and sessions are configured for the file fallback."
  else
    inspector_finding "WARNING" "Redis is offline and Pterodactyl is not using the file fallback" "Check Redis reachability or switch Laravel cache/session drivers to file after confirming Redis is unavailable."
  fi
  if systemctl is-active --quiet nginx 2>/dev/null; then
    inspector_check "PASS" "Pterodactyl host Nginx is active."
  else
    inspector_finding "BLOCKER" "Pterodactyl host Nginx is not active" "Check systemctl status nginx and the Nginx journal after validating the Pterodactyl vhost."
  fi
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
    inspector_check "PASS" "Nginx configuration passed validation after the Pterodactyl repair."
  else
    inspector_finding "BLOCKER" "Nginx configuration is invalid after Pterodactyl repair" "Restore the last known-good Pterodactyl vhost from its .sparrowx-backup file, run nginx -t, then reload Nginx."
  fi
  if echo "${_UPD_PTERO_HTTP}" | grep -qE "^(200|301|302)$"; then
    inspector_check "PASS" "Pterodactyl panel edge returned HTTP ${_UPD_PTERO_HTTP} after repair."
  else
    _ptero_log="/var/www/pterodactyl/storage/logs/laravel.log"
    _ptero_error_signatures="0"
    if [ -f "${_ptero_log}" ]; then
      _ptero_error_signatures="$(tail -n 600 "${_ptero_log}" 2>/dev/null | grep -Eic 'SQLSTATE|RedisException|No application encryption key|MaxAttemptsExceededException|Connection refused|SQLSTATE\[HY000\]' || true)"
    fi
    inspector_finding "BLOCKER" "Pterodactyl panel edge remains HTTP ${_UPD_PTERO_HTTP} after auto-repair (${_ptero_error_signatures} recent database/cache/queue error signatures)" "Review /var/www/pterodactyl/storage/logs/laravel.log and journalctl -u pteroq -u nginx. Credentials and raw log lines are intentionally omitted from this report."
  fi
else
  inspector_check "INFO" "Pterodactyl is not installed on this host; panel checks were skipped."
fi
if [ -z "${_UPD_PVE_URL}" ] || [ -z "${_UPD_PVE_TID}" ] || [ -z "${_UPD_PVE_TSEC}" ]; then
  inspector_finding "CONFIG" "Proxmox API credentials are not fully configured" "Set the URL, token ID, and token secret in /etc/sparrowx/app.env; secret values are never included in this report."
elif [ "${_UPD_PVE_HTTP}" = "200" ]; then
  inspector_check "PASS" "Proxmox API authenticated successfully over verified or fingerprint-pinned TLS (node ${_UPD_PVE_NODE})."
elif [ "${_UPD_PVE_HTTP}" = "401" ] || [ "${_UPD_PVE_HTTP}" = "403" ]; then
  inspector_finding "BLOCKER" "Proxmox API returned HTTP ${_UPD_PVE_HTTP}; authentication or token permissions are invalid" "Check the token ID, matching secret, privilege separation, and VM.Audit permissions in /etc/sparrowx/app.env and Proxmox. The updater will not invent or rewrite credentials."
else
  inspector_finding "BLOCKER" "Proxmox API probe returned HTTP ${_UPD_PVE_HTTP}; node ${_UPD_PVE_NODE} remains unreachable" "Check network/firewall reachability, API URL, node name, and PROXMOX_TLS_FINGERPRINT if using a self-signed certificate. TLS verification remains enabled."
fi
if [ "${_FLOW_NEEDS_CORE_FIX}" = "true" ]; then
  inspector_check "ACTION" "Existing fix.sh recovery path was invoked because the full-flow app/edge check failed."
fi
if [ "${_FLOW_NEEDS_PVE_WIZARD}" = "true" ]; then
  inspector_check "ACTION" "Proxmox/WireGuard/IP-pool setup was identified; interactive wizard was only launched for an interactive run."
fi

_INSPECTOR_REPORT="$(mktemp "${TMPDIR:-/tmp}/sparrowx-inspector.XXXXXX" 2>/dev/null || true)"
if [ -n "${_INSPECTOR_REPORT}" ]; then
  {
    echo "SparrowX Update Inspector — Detailed Report"
    echo "When: $(date -Is 2>/dev/null || date)"
    echo "Host: $(hostname 2>/dev/null || echo unknown)"
    echo "Install path: ${INSTALL_DIR}"
    echo "Revision: $(git rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "Result: $([ "${#INSPECTOR_FINDINGS[@]}" -eq 0 ] && echo 'PASS' || echo 'ATTENTION REQUIRED')"
    echo
    echo "Checks and results:"
    for _line in "${INSPECTOR_CHECKS[@]}"; do echo "- ${_line}"; done
    echo
    echo "Findings requiring attention:"
    if [ "${#INSPECTOR_FINDINGS[@]}" -eq 0 ]; then echo "- None."; fi
    for _line in "${INSPECTOR_FINDINGS[@]}"; do echo "- ${_line}"; done
    echo
    echo "Repair events recorded by update.sh (some events are attempts; final checks above show verified outcomes):"
    if [ "${#HEAL_NOTES[@]}" -eq 0 ]; then echo "- No automatic repair events recorded."; fi
    for _line in "${HEAL_NOTES[@]}"; do echo "- ${_line}"; done
    echo
    echo "Why/how/where: The updater verifies the Pterodactyl edge, Nginx config, and MariaDB/Redis/queue services after scoped recovery. It only switches cache/session drivers after a confirmed HTTP 500 from the CSRF endpoint and no longer sends a fake login request. The Proxmox probe validates TLS before sending its API token."
    echo "Report contains no credential values or raw panel log lines."
  } > "${_INSPECTOR_REPORT}"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "${_INSPECTOR_REPORT}" <<'PY_INSPECTOR_REDACT'
import re, sys
path = sys.argv[1]
with open(path, encoding="utf-8") as report_file:
    report = report_file.read()
report = re.sub(r"(?im)(authorization|(?:api[_ -]?)?token(?:[_ -]?secret)?|password|secret|webhook)\s*[:=]\s*\S+", r"\1=[REDACTED]", report)
report = re.sub(r"(?i)bearer\s+\S+", "Bearer [REDACTED]", report)
report = re.sub(r"https://(?:discord\.com|discordapp\.com)/api/webhooks/\d+/[A-Za-z0-9._-]+", "https://discord.com/api/webhooks/[REDACTED]", report)
with open(path, "w", encoding="utf-8") as report_file:
    report_file.write(report)
PY_INSPECTOR_REDACT
  fi
  chmod 600 "${_INSPECTOR_REPORT}" 2>/dev/null || true
  install -d -m 700 /var/log/sparrowx 2>/dev/null || true
  if [ -d /var/log/sparrowx ] && cp "${_INSPECTOR_REPORT}" /var/log/sparrowx/update-inspector-latest.md 2>/dev/null; then
    chmod 600 /var/log/sparrowx/update-inspector-latest.md 2>/dev/null || true
    log_info "Detailed inspector report saved to /var/log/sparrowx/update-inspector-latest.md"
  fi
  if [ -n "${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-${SPARROWX_DISCORD_WEBHOOK_URL:-}}" ] && command -v python3 >/dev/null 2>&1; then
    if SPARROWX_INSPECTOR_WEBHOOK="${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-${SPARROWX_DISCORD_WEBHOOK_URL:-}}" python3 - "${_INSPECTOR_REPORT}" <<'PY_INSPECTOR_DISCORD'
import datetime, json, os, re, sys, urllib.parse, urllib.request
path = sys.argv[1]
url = os.environ.get("SPARROWX_INSPECTOR_WEBHOOK", "")
parsed = urllib.parse.urlparse(url)
if parsed.scheme != "https" or parsed.hostname not in {"discord.com", "www.discord.com", "discordapp.com", "www.discordapp.com"} or not re.fullmatch(r"/api/webhooks/\d+/[A-Za-z0-9._-]+/?", parsed.path):
    raise SystemExit("invalid or unsupported Discord webhook URL")
with open(path, encoding="utf-8") as report_file:
    report = report_file.read()
report = re.sub(r"(?im)(authorization|(?:api[_ -]?)?token(?:[_ -]?secret)?|password|secret|webhook)\s*[:=]\s*\S+", r"\1=[REDACTED]", report)
report = re.sub(r"(?i)bearer\s+\S+", "Bearer [REDACTED]", report)
report = re.sub(r"@(everyone|here)", "@\u200b\\1", report, flags=re.IGNORECASE)
report = re.sub(r"<@!?\d+>|<@&\d+>", "[mention]", report)

meta = {}
sections = {"checks": [], "findings": [], "repairs": []}
cur_section = None
for raw_line in report.splitlines():
    line = raw_line.strip()
    if not line:
        continue
    if line.startswith("Checks and results:"):
        cur_section = "checks"; continue
    if line.startswith("Findings requiring attention:"):
        cur_section = "findings"; continue
    if line.startswith("Repair events recorded by update.sh"):
        cur_section = "repairs"; continue
    if line.startswith("Why/how/where:") or line.startswith("Report contains no credential"):
        cur_section = None; continue
    if cur_section is None and ":" in line:
        k, v = line.split(":", 1)
        meta[k.strip().lower()] = v.strip()
    elif cur_section and line.startswith("- "):
        sections[cur_section].append(line[2:].strip())

def _pack_bullets(items, max_chars=960):
    if not items:
        return "• None."
    lines = []
    used = 0
    for idx, item in enumerate(items):
        row = f"• {item[:280]}"
        need = len(row) + (1 if lines else 0)
        if used + need > max_chars:
            left = len(items) - idx
            lines.append(f"• _…and {left} more item(s)._")
            break
        lines.append(row)
        used += need
    return "\n".join(lines) or "• None."

result_label = meta.get("result", "UNKNOWN").upper()
has_blocker = any("BLOCKER" in x.upper() for x in sections["findings"])
if result_label == "PASS":
    title = "✅ Update Inspector — PASS"
    color = 0x10B981
elif has_blocker:
    title = "🚨 Update Inspector — ATTENTION REQUIRED"
    color = 0xEF4444
else:
    title = "⚠️ Update Inspector — ATTENTION REQUIRED"
    color = 0xF59E0B

host_val = meta.get("host", "unknown")[:48]
rev_val = meta.get("revision", "unknown")[:12]
path_val = meta.get("install path", "/opt/sparrowxdbs")[:80]
logo_url = "https://sparrowx.net/sparrowx-logo.png"
now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
now_unix = int(datetime.datetime.now(datetime.timezone.utc).timestamp())

desc = f"Host: `{host_val}` · Rev: `{rev_val}` · Path: `{path_val}` · <t:{now_unix}:R>\n\n**Result:** `{result_label}` · Checks: **{len(sections['checks'])}** · Findings: **{len(sections['findings'])}** · Repairs: **{len(sections['repairs'])}**"
fields = [
    {"name": "Checks", "value": _pack_bullets(sections["checks"], 960), "inline": False},
    {"name": "Findings Requiring Attention", "value": _pack_bullets(sections["findings"], 960), "inline": False},
    {"name": "Recorded Repair Events", "value": _pack_bullets(sections["repairs"], 960), "inline": False},
]

embed = {
    "author": {"name": "SparrowX · Update Inspector", "icon_url": logo_url},
    "title": title,
    "description": desc[:1900],
    "color": color,
    "fields": fields,
    "footer": {"text": "Secret-free report · Saved locally to /var/log/sparrowx/update-inspector-latest.md"},
    "timestamp": now_iso,
}

# Strict Discord total embed budget guard (<= 5400 chars)
def _total(e):
    return len(e.get("title", "")) + len(e.get("description", "")) + len(e.get("author", {}).get("name", "")) + len(e.get("footer", {}).get("text", "")) + sum(len(f["name"]) + len(f["value"]) for f in e.get("fields", []))

while _total(embed) > 5400 and embed["fields"]:
    longest = max(embed["fields"], key=lambda f: len(f["value"]))
    if len(longest["value"]) <= 120:
        break
    longest["value"] = longest["value"][:max(120, len(longest["value"]) - (_total(embed) - 5400) - 2)].rstrip() + "…"

body_obj = {"username": "SparrowX Update Inspector", "avatar_url": logo_url, "embeds": [embed], "allowed_mentions": {"parse": []}}
payload = json.dumps(body_obj).encode()
request = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json", "User-Agent": "SparrowX-Update-Inspector"}, method="POST")
try:
    response_context = urllib.request.urlopen(request, timeout=12)
except Exception as error:
    # Do not print urllib's exception: it may contain the secret webhook URL.
    raise SystemExit(f"Discord delivery failed ({type(error).__name__})")
with response_context as response:
    if response.status not in (200, 204):
        raise SystemExit(f"Discord returned HTTP {response.status}")
PY_INSPECTOR_DISCORD
    then
      log_ok "Detailed inspector report sent to the configured Discord security/business webhook."
    else
      log_warn "Inspector report could not be delivered to Discord; local report is retained and deployment continues."
    fi
  else
    log_info "Discord report skipped: no configured webhook or Python 3; local report is retained when /var/log/sparrowx is writable."
  fi
  rm -f "${_INSPECTOR_REPORT}" 2>/dev/null || true
fi

if declare -F print_sparrowx_full_summary >/dev/null 2>&1; then
  print_sparrowx_full_summary \
    "ALL UPDATES APPLIED & FULL-STACK SPARROWX SYSTEM IS LIVE (A-TO-Z)" \
    "Auto-Healed Fixes" \
    "${HEALED_COUNT} issue(s) resolved automatically"
else
  echo ""
  echo -e "${C_GREEN}✅ ALL UPDATES APPLIED (${SPARROWX_DOMAIN} @ ${SPARROWX_PUBLIC_IP})${C_RESET}"
fi
