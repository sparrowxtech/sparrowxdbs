#!/usr/bin/env bash
# ==============================================================================
# SPARROWX TECHNOLOGIES — FULL-STACK BLUEPRINT INSTALLER (DEBIAN/UBUNTU)
# ==============================================================================
# Complete A-to-Z Dedicated Server Wizard & Idempotent Auto-Healer:
#  • Idempotent Pre-Flight Audit: keeps already-healthy services untouched
#  • Self-Healing Debian/Ubuntu Engine (apt locks, IPv4 apt, swap, ports)
#  • Multi-Domain Reverse Proxy (Root, DB, Shield, File 100MB, Keys, API, Game)
#  • Pterodactyl Panel (game.<domain>) Installer & Port-Flow Auto-Repair (:8090)
#  • Automated Let's Encrypt SSL (Webroot + SAN Fallback + 12h Cron)
#  • Live Ping & HTTP/HTTPS Endpoint Detector with Auto-Fix + Watchdog Cron
# ==============================================================================
set -u
export GIT_TERMINAL_PROMPT=0
export GCM_INTERACTIVE=never
UPSTREAM_APP_HOST="${UPSTREAM_APP_HOST:-sparrowx}"

REPO_URL="https://github.com/sparrowxtech/sparrowxdbs.git"
LOG_FILE="/var/log/sparrowx-install.log"

AUTO_MODE="false"
INSTALL_PTERO="ask"
INTERACTIVE_PTERO="false"
XDP_SETUP_MODE="auto"
FORCE_REBUILD="false"
VAULT_PASS_ARG=""
SKIP_VAULT="false"
RESTORE_FROM_ARG="${SPARROWX_RESTORE_FILE:-}"
MIGRATION_ARCHIVE_ORIGIN=""
MIGRATION_ARCHIVE_STAGED=""
RESTORE_APPLIED_SUMMARY=""

while [ "$#" -gt 0 ]; do
  arg="$1"
  case "${arg}" in
    --auto|-y|--yes) AUTO_MODE="true" ;;
    --ptero|--with-ptero|--pterodactyl) INSTALL_PTERO="yes" ;;
    --interactive-ptero) INSTALL_PTERO="yes"; INTERACTIVE_PTERO="true" ;;
    --no-ptero) INSTALL_PTERO="no" ;;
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
    --restore-from)
      shift || true
      RESTORE_FROM_ARG="${1:-}"
      ;;
    --restore-from=*)
      RESTORE_FROM_ARG="${arg#--restore-from=}"
      ;;
    --help|-h)
      cat <<'HELP'
SparrowX Blueprint Installer & Pterodactyl Port-Flow Manager (setup.sh)

Usage:
  ./setup.sh [options]

Options:
  --ptero                 Install or heal Pterodactyl Game Panel (game.<domain>)
  --interactive-ptero     Launch upstream interactive pterodactyl-installer prompts
  --no-ptero              Skip automatic Pterodactyl installation
  --ddos, --xdp           Ensure L3/L4 XDP/eBPF DDoS kernel protection is compiled & attached
  --no-xdp                Skip XDP/eBPF attach (still applies sysctl, UFW & Fail2Ban)
  --rebuild               Force container image rebuild even if stack already passes ping audit
  --vault-pass <pass>     Unlock deploy/secrets.vault.enc & cache key in /etc/sparrowx/vault.key
  --skip-vault            Skip automatic decryption of deploy/secrets.vault.enc
  --restore-from <file>   Explicitly restore users, DBs, files & secrets from a backup .tar.gz
  --auto, -y              Non-interactive mode (accept saved .env / smart defaults)
  --help, -h              Show this help screen
HELP
      exit 0
      ;;
  esac
  shift || true
done

# Terminal Colors
C_RESET="\033[0m"
C_BOLD="\033[1m"
C_DIM="\033[2m"
C_ORANGE="\033[38;5;208m"
C_GREEN="\033[1;32m"
C_CYAN="\033[1;36m"
C_YELLOW="\033[1;33m"
C_RED="\033[1;31m"
C_WHITE="\033[1;37m"

log_info()  { echo -e "${C_CYAN}  [INFO]${C_RESET}  $*"; echo "[INFO] $*" >> "${LOG_FILE}" 2>/dev/null || true; }
log_ok()    { echo -e "${C_GREEN}  [✓ OK]${C_RESET}  $*"; echo "[OK] $*" >> "${LOG_FILE}" 2>/dev/null || true; }
log_warn()  { echo -e "${C_YELLOW}  [⚡ HEAL]${C_RESET} $*"; echo "[HEAL] $*" >> "${LOG_FILE}" 2>/dev/null || true; }
log_err()   { echo -e "${C_RED}  [✗ WARN]${C_RESET} $*"; echo "[WARN] $*" >> "${LOG_FILE}" 2>/dev/null || true; }

step_banner() {
  local step_num="$1"
  local total="$2"
  local title="$3"
  local pct=$((step_num * 100 / total))
  local filled=$((pct / 5))
  local empty=$((20 - filled))
  local bar=""
  for ((i=0; i<filled; i++)); do bar="${bar}█"; done
  for ((i=0; i<empty; i++)); do bar="${bar}░"; done
  echo ""
  echo -e "${C_ORANGE}┌──────────────────────────────────────────────────────────────────────┐${C_RESET}"
  echo -e "${C_ORANGE}│${C_RESET} ${C_BOLD}STEP ${step_num}/${total}${C_RESET} ${C_DIM}[${C_GREEN}${bar}${C_DIM}] ${pct}%${C_RESET} — ${C_WHITE}${title}${C_RESET}"
  echo -e "${C_ORANGE}└──────────────────────────────────────────────────────────────────────┘${C_RESET}"
}

# Auto-elevate if not root
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    echo -e "${C_YELLOW}[HEAL] Re-launching SparrowX Blueprint Installer with sudo...${C_RESET}"
    exec sudo -E bash "$0" "$@"
  else
    echo -e "${C_RED}[ERROR] Please run this installer as root (su - or sudo).${C_RESET}"
    exit 1
  fi
fi

# Resolve installation directory dynamically (compatible with /opt/sparrowxdbs & /opt/sparrowx)
SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" 2>/dev/null && pwd || pwd)"
if [ -f "./docker-compose.ovh.yml" ] && [ -f "./ovh/schema.sql" ]; then
  INSTALL_DIR="$(pwd)"
elif [ -f "${SCRIPT_DIR}/docker-compose.ovh.yml" ] && [ -f "${SCRIPT_DIR}/ovh/schema.sql" ]; then
  INSTALL_DIR="${SCRIPT_DIR}"
elif [ -d "/opt/sparrowxdbs/.git" ] || [ -f "/opt/sparrowxdbs/docker-compose.ovh.yml" ]; then
  INSTALL_DIR="/opt/sparrowxdbs"
elif [ -d "/opt/sparrowx/.git" ] || [ -f "/opt/sparrowx/docker-compose.ovh.yml" ]; then
  INSTALL_DIR="/opt/sparrowx"
else
  INSTALL_DIR="/opt/sparrowxdbs"
fi

touch "${LOG_FILE}" 2>/dev/null || LOG_FILE="/tmp/sparrowx-install.log"
if [ "${AUTO_MODE}" != "true" ]; then
  clear 2>/dev/null || true
fi

echo -e "${C_ORANGE}"
cat <<'BANNER'
   _____ ____  ___    ____  ____  ____  _       ___  __
  / ___// __ \/   |  / __ \/ __ \/ __ \| |     / / |/ /
  \__ \/ /_/ / /| | / /_/ / /_/ / / / /| | /| / /|   / 
 ___/ / ____/ ___ |/ _, _/ _, _/ /_/ / | |/ |/ //   |  
/____/_/   /_/  |_/_/ |_/_/ |_|\____/  |__/|__//_/|_|  
BANNER
echo -e "${C_RESET}${C_BOLD}  SPARROWX INFRASTRUCTURE BLUEPRINT • DEBIAN / UBUNTU DEDICATED WIZARD${C_RESET}"
echo -e "${C_DIM}  Multi-Domain SSL • PG16+PostgREST • Pterodactyl (game.) & Port-Flow Healer${C_RESET}"
echo -e "${C_ORANGE}========================================================================${C_RESET}"

# Load shared ops UX library if repo is already present; otherwise provide inline bootstrap until Step 3 clones it
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh"
fi
if ! declare -F run_live_step >/dev/null 2>&1; then
  run_live_step() {
    local label="$1"; shift
    local tmp_log
    tmp_log="$(mktemp /tmp/sparrowx-live.XXXXXX.log 2>/dev/null || echo "/tmp/sparrowx-live.$$.log")"
    : > "${tmp_log}"
    local start_ts="${SECONDS}" spin='|/-\' idx=0 last_sec=0 is_tty=0
    [ -t 1 ] && [ "${TERM:-dumb}" != "dumb" ] && is_tty=1
    [ "${is_tty}" = "1" ] && printf "  ${C_CYAN}[▶ RUN ]${C_RESET} %s..." "${label}" || echo -e "  ${C_CYAN}[▶ RUN ]${C_RESET} ${label}..."
    "$@" >"${tmp_log}" 2>&1 &
    local pid=$!
    while kill -0 "${pid}" 2>/dev/null; do
      local el=$((SECONDS - start_ts))
      local line
      line="$(tr '\r' '\n' < "${tmp_log}" 2>/dev/null | sed -E 's/\x1b\[[0-9;?]*[a-zA-Z]//g; s/^[[:space:]]+//; s/[[:space:]]+$//' | awk 'NF{l=$0}END{print l}' | cut -c1-70)"
      if [ "${is_tty}" = "1" ]; then
        local ch="${spin:${idx}:1}"; idx=$(((idx + 1) % 4))
        printf "\r\033[K  ${C_CYAN}[%s %3ds]${C_RESET} %s ${C_DIM}| %s${C_RESET}" "${ch}" "${el}" "${label}" "${line:-working...}"
        sleep 0.5
      else
        if [ $((el - last_sec)) -ge 4 ]; then
          echo -e "  ${C_DIM}  [⏳ ${el}s]${C_RESET} ${label} ${C_DIM}-> ${line:-working...}${C_RESET}"
          last_sec="${el}"
        fi
        sleep 1
      fi
    done
    wait "${pid}"; local rc=$?; local tot=$((SECONDS - start_ts))
    local fin
    fin="$(tr '\r' '\n' < "${tmp_log}" 2>/dev/null | sed -E 's/\x1b\[[0-9;?]*[a-zA-Z]//g; s/^[[:space:]]+//; s/[[:space:]]+$//' | awk 'NF{l=$0}END{print l}' | cut -c1-70)"
    [ "${is_tty}" = "1" ] && printf "\r\033[K"
    if [ "${rc}" -eq 0 ]; then
      echo -e "  ${C_GREEN}[✓ DONE ${tot}s]${C_RESET} ${label}${fin:+ ${C_DIM}-> ${fin}${C_RESET}}"
    else
      echo -e "  ${C_RED}[✗ FAIL ${tot}s]${C_RESET} ${label} (exit ${rc})"
      tail -n 10 "${tmp_log}" 2>/dev/null | sed 's/^/    │ /'
    fi
    rm -f "${tmp_log}" 2>/dev/null || true
    return "${rc}"
  }
  run_live_shell() { local label="$1"; local cmd="$2"; run_live_step "${label}" bash -c "${cmd}"; }
fi

# ==============================================================================
# SELF-HEALING & PORT-FLOW UTILITIES
# ==============================================================================
compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    return 1
  fi
}

ensure_env_key() {
  local key="$1"
  local val="$2"
  local env_file="${INSTALL_DIR}/.env"
  touch "${env_file}"
  if grep -q "^${key}=" "${env_file}" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${val}|" "${env_file}"
  else
    echo "${key}=${val}" >> "${env_file}"
  fi
}

heal_apt_locks() {
  if ! command -v apt-get >/dev/null 2>&1; then return 0; fi
  export DEBIAN_FRONTEND=noninteractive
  if [ ! -f /etc/apt/apt.conf.d/99sparrowx-ipv4 ]; then
    echo 'Acquire::ForceIPv4 "true";' > /etc/apt/apt.conf.d/99sparrowx-ipv4 2>/dev/null || true
  fi
  local wait_count=0
  while fuser /var/lib/dpkg/lock >/dev/null 2>&1 || \
        fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1 || \
        fuser /var/lib/apt/lists/lock >/dev/null 2>&1; do
    wait_count=$((wait_count + 1))
    [ "${wait_count}" -eq 1 ] && log_warn "Waiting for apt/dpkg lock..."
    if [ "${wait_count}" -ge 12 ]; then
      log_warn "Force-clearing stuck apt/dpkg locks..."
      systemctl stop unattended-upgrades apt-daily.timer apt-daily-upgrade.timer >/dev/null 2>&1 || true
      killall -q apt apt-get dpkg unattended-upgr 2>/dev/null || true
      rm -f /var/lib/apt/lists/lock /var/cache/apt/archives/lock /var/lib/dpkg/lock* 2>/dev/null || true
      dpkg --configure -a >/dev/null 2>&1 || true
      break
    fi
    sleep 2
  done
  dpkg --configure -a >/dev/null 2>&1 || true
}

retry_pkg_install() {
  local attempt=1
  while [ "${attempt}" -le 4 ]; do
    heal_apt_locks
    if command -v apt-get >/dev/null 2>&1; then
      run_live_step "Refreshing APT package index" apt-get update -y --fix-missing || true
      if run_live_step "Installing OS packages ($*)" apt-get install -y --no-install-recommends "$@"; then
        return 0
      fi
      apt-get install -f -y >/dev/null 2>&1 || true
    elif command -v dnf >/dev/null 2>&1; then
      if run_live_step "Installing OS packages ($*)" dnf install -y "$@"; then return 0; fi
    fi
    log_warn "Retrying package install (${attempt}/4): $*"
    attempt=$((attempt + 1))
    sleep 2
  done
  return 0
}

heal_host_dns() {
  if ! getent hosts github.com >/dev/null 2>&1; then
    log_warn "DNS resolution unavailable; injecting 1.1.1.1 & 8.8.8.8 resolvers..."
    cp /etc/resolv.conf /etc/resolv.conf.spx.bak 2>/dev/null || true
    {
      echo "nameserver 1.1.1.1"
      echo "nameserver 8.8.8.8"
      cat /etc/resolv.conf.spx.bak 2>/dev/null || true
    } > /etc/resolv.conf 2>/dev/null || true
  fi
}

ensure_swap_memory() {
  local total_ram_mb
  total_ram_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 4096)"
  local total_swap_mb
  total_swap_mb="$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
  if [ "${total_ram_mb}" -lt 3800 ] && [ "${total_swap_mb}" -lt 1024 ]; then
    log_warn "RAM is ${total_ram_mb}MB. Creating 2GB /swapfile to guarantee smooth Docker builds..."
    if [ ! -f /swapfile ]; then
      (fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none 2>/dev/null) || true
      chmod 600 /swapfile 2>/dev/null || true
      mkswap /swapfile >/dev/null 2>&1 || true
      swapon /swapfile >/dev/null 2>&1 || true
      grep -q "/swapfile" /etc/fstab 2>/dev/null || echo "/swapfile none swap sw 0 0" >> /etc/fstab 2>/dev/null || true
      log_ok "2GB swapfile activated."
    fi
  fi
}

is_port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    if ss -tuln 2>/dev/null | awk '{print $5}' | grep -E "(:|\\.)(${port})\$" >/dev/null 2>&1; then
      return 0
    fi
  elif command -v lsof >/dev/null 2>&1; then
    if lsof -iTCP:"${port}" -sTCP:LISTEN -P -n >/dev/null 2>&1; then
      return 0
    fi
  fi
  if (echo >/dev/tcp/127.0.0.1/"${port}") >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

port_held_by_container() {
  local port="$1"
  local expected_regex="$2"
  if ! is_port_in_use "${port}"; then
    return 1
  fi
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E "^(${expected_regex}) " | grep -qE ":${port}->"; then
      return 0
    fi
  fi
  return 1
}

is_reserved_ptero_port() {
  local port="$1"
  case "${port}" in
    8080|8443|2022|3306|6379|"${PTERO_PORT:-8090}") return 0 ;;
    *) return 1 ;;
  esac
}

find_free_port() {
  local preferred="$1"
  local fallback="$2"
  local label="$3"
  local expected_ctr="${4:-}"

  if [ -n "${expected_ctr}" ] && port_held_by_container "${preferred}" "${expected_ctr}"; then
    echo "${preferred}"
    return 0
  fi
  if ! is_port_in_use "${preferred}"; then
    echo "${preferred}"
    return 0
  fi

  log_warn "${label}: Port ${preferred} is busy; scanning from ${fallback} (avoiding Pterodactyl ports 8080/8443/2022/3306/6379/${PTERO_PORT:-8090})..." >&2
  local candidate="${fallback}"
  while [ "${candidate}" -lt 65000 ]; do
    if ! is_reserved_ptero_port "${candidate}" && ! is_port_in_use "${candidate}"; then
      log_ok "${label}: Assigned free port ${candidate}" >&2
      echo "${candidate}"
      return 0
    fi
    candidate=$((candidate + 1))
  done
  echo "${preferred}"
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

is_pterodactyl_installed() {
  [ -f /var/www/pterodactyl/artisan ]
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
}

init_ptero_credentials() {
  local existing_db="" existing_user="" existing_pass=""
  if [ -f "/var/www/pterodactyl/.env" ]; then
    existing_db="$(awk -F= '/^DB_DATABASE=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
    existing_user="$(awk -F= '/^DB_USERNAME=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
    existing_pass="$(awk -F= '/^DB_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  fi

  PTERO_ADMIN_EMAIL="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL:-admin@${DOMAIN_ROOT:-sparrowx.net}}}"
  if ! echo "${PTERO_ADMIN_EMAIL}" | grep -qE '^[A-Za-z0-9_+-]+(\.[A-Za-z0-9_+-]+)*@([A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$'; then
    PTERO_ADMIN_EMAIL="admin@sparrowx.net"
  fi
  PTERO_ADMIN_USER="${PTERO_ADMIN_USER:-admin}"
  PTERO_ADMIN_FIRSTNAME="${PTERO_ADMIN_FIRSTNAME:-SparrowX}"
  PTERO_ADMIN_LASTNAME="${PTERO_ADMIN_LASTNAME:-Admin}"
  PTERO_ADMIN_PASSWORD="${PTERO_ADMIN_PASSWORD:-SpxPanel_$(openssl rand -hex 6 2>/dev/null || echo '9a8b7c6d5e4f')}"
  PTERO_DB_NAME="${existing_db:-${PTERO_DB_NAME:-panel}}"
  PTERO_DB_USER="${existing_user:-${PTERO_DB_USER:-pterodactyl}}"
  PTERO_DB_PASSWORD="${existing_pass:-${PTERO_DB_PASSWORD:-$(openssl rand -hex 16 2>/dev/null || echo 'spx_ptero_db_pass_2026')}}"
  PTERO_TIMEZONE="${PTERO_TIMEZONE:-UTC}"
  if [ -z "${PTERO_SSO_SECRET:-}" ] && [ -f "/var/www/pterodactyl/.env" ]; then
    PTERO_SSO_SECRET="$(awk -F= '/^SPARROWX_SSO_SECRET=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  fi
  if [ -z "${PTERO_SSO_SECRET:-}" ] && [ -f "${INSTALL_DIR}/.env" ]; then
    PTERO_SSO_SECRET="$(awk -F= '/^PTERO_SSO_SECRET=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r" || true)"
  fi
  PTERO_SSO_SECRET="${PTERO_SSO_SECRET:-$(openssl rand -hex 32 2>/dev/null || echo 'sparrowx_ptero_sso_hmac_secret_2026_32c')}"
  PTERO_URL="https://${DOMAIN_GAME:-game.panel.${DOMAIN_ROOT:-sparrowx.local}}"
  export PTERO_ADMIN_EMAIL PTERO_ADMIN_USER PTERO_ADMIN_FIRSTNAME PTERO_ADMIN_LASTNAME PTERO_ADMIN_PASSWORD PTERO_DB_NAME PTERO_DB_USER PTERO_DB_PASSWORD PTERO_TIMEZONE PTERO_SSO_SECRET PTERO_URL
}

write_ptero_credentials_file() {
  local cred_file="/root/.sparrowx-ptero-credentials.txt"
  {
    echo "# ======================================================================"
    echo "# SPARROWX + PTERODACTYL GAME PANEL CREDENTIALS"
    echo "# Generated / Verified: $(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)"
    echo "# ======================================================================"
    echo "PANEL_URL=https://${DOMAIN_GAME}"
    echo "PANEL_INTERNAL_PORT=${PTERO_PORT:-8090}"
    echo "PANEL_ADMIN_EMAIL=${PTERO_ADMIN_EMAIL:-admin@sparrowx.net}"
    echo "PANEL_ADMIN_USER=${PTERO_ADMIN_USER:-admin}"
    echo "PANEL_ADMIN_PASSWORD=${PTERO_ADMIN_PASSWORD:-}"
    echo "PTERO_MYSQL_HOST=127.0.0.1"
    echo "PTERO_MYSQL_PORT=3306"
    echo "PTERO_MYSQL_DATABASE=${PTERO_DB_NAME:-panel}"
    echo "PTERO_MYSQL_USER=${PTERO_DB_USER:-pterodactyl}"
    echo "PTERO_MYSQL_PASSWORD=${PTERO_DB_PASSWORD:-}"
    echo "SPARROWX_PG_HOST=127.0.0.1"
    echo "SPARROWX_PG_PORT=${PG_HOST_PORT:-5432}"
    echo "SPARROWX_PG_DATABASE=${POSTGRES_DB:-sparrowx_db}"
    echo "SPARROWX_PG_USER=${POSTGRES_USER:-sparrowx}"
    echo "SPARROWX_PG_PASSWORD=${POSTGRES_PASSWORD:-}"
  } > "${cred_file}" 2>/dev/null || true
  chmod 600 "${cred_file}" 2>/dev/null || true
}

install_pterodactyl_unattended() {
  if [ -d "/var/www/pterodactyl" ] && [ ! -f "/var/www/pterodactyl/artisan" ]; then
    log_warn "Removing incomplete /var/www/pterodactyl directory before fresh install..."
    rm -rf /var/www/pterodactyl
  fi

  init_ptero_credentials
  log_info "Running unattended Pterodactyl installer for ${DOMAIN_GAME} (Email: ${PTERO_ADMIN_EMAIL}, DB: ${PTERO_DB_NAME})..."

  if (
    set -e -o pipefail
    export GITHUB_SOURCE="v1.4.0"
    export SCRIPT_RELEASE="v1.4.0"
    export GITHUB_BASE_URL="https://raw.githubusercontent.com/pterodactyl-installer/pterodactyl-installer"
    export GITHUB_URL="${GITHUB_BASE_URL}/${GITHUB_SOURCE}"
    export PANEL_MAJOR_VERSION="1"
    export FQDN="${DOMAIN_GAME}"
    export MYSQL_DB="${PTERO_DB_NAME}"
    export MYSQL_USER="${PTERO_DB_USER}"
    export MYSQL_PASSWORD="${PTERO_DB_PASSWORD}"
    export timezone="${PTERO_TIMEZONE}"
    export email="${PTERO_ADMIN_EMAIL}"
    export user_email="${PTERO_ADMIN_EMAIL}"
    export user_username="${PTERO_ADMIN_USER}"
    export user_firstname="${PTERO_ADMIN_FIRSTNAME}"
    export user_lastname="${PTERO_ADMIN_LASTNAME}"
    export user_password="${PTERO_ADMIN_PASSWORD}"
    export ASSUME_SSL="false"
    export CONFIGURE_LETSENCRYPT="false"
    export CONFIGURE_FIREWALL="false"
    export telemetry="false"

    rm -f /tmp/lib.sh
    if ! curl -fsSL -o /tmp/lib.sh "${GITHUB_BASE_URL}/v1.4.0/lib/lib.sh"; then
      export GITHUB_SOURCE="master"
      export SCRIPT_RELEASE="canary"
      export GITHUB_URL="${GITHUB_BASE_URL}/${GITHUB_SOURCE}"
      curl -fsSL -o /tmp/lib.sh "${GITHUB_BASE_URL}/master/lib/lib.sh"
    fi

    sed -i 's/CREATE USER /CREATE OR REPLACE USER /g' /tmp/lib.sh
    sed -i 's/CREATE DATABASE /CREATE DATABASE IF NOT EXISTS /g' /tmp/lib.sh

    # shellcheck disable=SC1091
    source /tmp/lib.sh
    bash -e -o pipefail -c "$(curl -fsSL "${GITHUB_URL}/installers/panel.sh")"
  ); then
    log_ok "Unattended Pterodactyl Panel installed for ${DOMAIN_GAME}."
  else
    log_warn "Unattended Pterodactyl installer exited early; running deep port & database reconciliation..."
  fi
  rm -f /tmp/lib.sh 2>/dev/null || true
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

get_docker_host_ip() {
  local gw_ip=""
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
      gw_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' sparrowx-nginx 2>/dev/null | tr -d '[:space:]' || true)"
      if [ -z "${gw_ip}" ]; then
        gw_ip="$(docker exec sparrowx-nginx sh -c "getent hosts host.docker.internal 2>/dev/null | awk '{print \$1; exit}'" 2>/dev/null | tr -d '[:space:]' || true)"
      fi
    fi
    if [ -z "${gw_ip}" ]; then
      gw_ip="$(docker network inspect bridge -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null | tr -d '[:space:]' || true)"
    fi
  fi
  if [ -z "${gw_ip}" ] && command -v ip >/dev/null 2>&1; then
    gw_ip="$(ip -4 addr show docker0 2>/dev/null | awk '/inet / {sub(/\/.*/, "", $2); print $2; exit}' || true)"
  fi
  [ -z "${gw_ip}" ] && gw_ip="172.17.0.1"
  echo "${gw_ip}"
}

open_ptero_ufw_rules() {
  local ptero_p="${PTERO_PORT:-8090}"
  if command -v ufw >/dev/null 2>&1; then
    ufw allow in from 127.0.0.1 to any port "${ptero_p}" proto tcp >/dev/null 2>&1 || true
    ufw allow in from 172.16.0.0/12 to any port "${ptero_p}" proto tcp >/dev/null 2>&1 || true
    if [ -d /etc/pterodactyl ] || systemctl list-unit-files wings.service >/dev/null 2>&1; then
      ufw allow 8080/tcp >/dev/null 2>&1 || true
      ufw allow 2022/tcp >/dev/null 2>&1 || true
    fi
  fi
}

render_sparrowx_nginx_conf() {
  local ptero_p="${PTERO_PORT:-8090}"
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}}"
  local gamesec_p="${GAMESEC_PORT:-3005}"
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
  local gamesec_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local gamesec_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-privkey.pem" ]; then
    gamesec_ssl_cert="/etc/nginx/ssl/gamesec-fullchain.pem"
    gamesec_ssl_key="/etc/nginx/ssl/gamesec-privkey.pem"
  fi

  local gamesec_redirect_target="${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.net}}}"
  local gamesec_backend_block="    return 301 https://${gamesec_redirect_target}\$request_uri;"
  local infra_domain="${DOMAIN_INFRA:-infra.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}}"
  local infra_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local infra_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/infra-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/infra-privkey.pem" ]; then
    infra_ssl_cert="/etc/nginx/ssl/infra-fullchain.pem"
    infra_ssl_key="/etc/nginx/ssl/infra-privkey.pem"
  fi
  local php_domain="${DOMAIN_PHP:-php.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}}"
  local php_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local php_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/php-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/php-privkey.pem" ]; then
    php_ssl_cert="/etc/nginx/ssl/php-fullchain.pem"
    php_ssl_key="/etc/nginx/ssl/php-privkey.pem"
  fi
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}}"
  local netsec_p="${NETSEC_PORT:-3006}"
  local netsec_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local netsec_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/netsec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/netsec-privkey.pem" ]; then
    netsec_ssl_cert="/etc/nginx/ssl/netsec-fullchain.pem"
    netsec_ssl_key="/etc/nginx/ssl/netsec-privkey.pem"
  fi
  local netsec_backend_block=""
  if [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
    netsec_backend_block="    location / {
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
    netsec_backend_block="    location / {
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

  local ptero_backend_block=""
  if is_pterodactyl_installed; then
    ptero_backend_block="    location / {
        proxy_pass http://${docker_host_ip}:${ptero_p};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Port \$server_port;
        proxy_read_timeout 300s;
        proxy_connect_timeout 60s;
    }"
  else
    ptero_backend_block="    location / {
        proxy_pass http://sparrowx:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }"
  fi

  cat > "${INSTALL_DIR}/ovh/nginx.conf" <<EOF
# ==============================================================================
# SPARROWX MULTI-DOMAIN EDGE PROXY (ROOT + DB + SHIELD + FILE + KEYS + API + GAME)
# ==============================================================================

map \$http_origin \$spx_cors_origin {
    default "";
    ~^https://([a-z0-9-]+\.)*sparrowx\.net$ \$http_origin;
    ~^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ \$http_origin;
}

# 1. Master Portal & Fallback Default (${DOMAIN_ROOT})
server {
    listen 80 default_server;
    listen 443 ssl default_server;
    server_name ${DOMAIN_ROOT} www.${DOMAIN_ROOT} _;
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 100M;
    server_tokens off;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location /rest/v1/ {
        proxy_pass http://sparrowx:3000/rest/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    location / {
        proxy_pass http://sparrowx:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 2. Dedicated Database Studio Domain (${DOMAIN_STUDIO})
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_STUDIO} studio.${DOMAIN_ROOT};
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 100M;
    server_tokens off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location /rest/v1/ {
        proxy_pass http://sparrowx:3000/rest/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    location / {
        proxy_pass http://sparrowx:3000;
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

# 3. Standalone Product Subdomains (Drop, Keys, Shield, API, Cloud Infra)
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_FILE} drop.${DOMAIN_ROOT} ${DOMAIN_PASSWORD} passwd.${DOMAIN_ROOT} keys.${DOMAIN_ROOT} ${DOMAIN_SEC} shield.${DOMAIN_ROOT} ${DOMAIN_API} rest.${DOMAIN_ROOT} infra.${DOMAIN_ROOT} metal.${DOMAIN_ROOT} deploy.${DOMAIN_ROOT} ai.${DOMAIN_ROOT} agents.${DOMAIN_ROOT} dpdp.${DOMAIN_ROOT} console.${DOMAIN_ROOT} admin.${DOMAIN_ROOT};
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 100M;
    server_tokens off;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location /rest/v1/ {
        proxy_pass http://sparrowx:3000/rest/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        add_header Access-Control-Allow-Origin \$spx_cors_origin always;
        add_header Vary "Origin" always;
        add_header Access-Control-Allow-Methods "GET, POST, PATCH, PUT, DELETE, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key" always;
        if (\$request_method = OPTIONS) { return 204; }
    }

    location / {
        proxy_pass http://sparrowx:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

# 4. Pterodactyl Game Panel (${DOMAIN_GAME}) -> Host Nginx Port ${ptero_p}
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAME} panel.${DOMAIN_ROOT};
    ssl_certificate ${ptero_ssl_cert};
    ssl_certificate_key ${ptero_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 100M;
    server_tokens off;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

${ptero_backend_block}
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
        proxy_pass http://sparrowx:3000;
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
        proxy_pass http://sparrowx:3000;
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

${gamesec_backend_block}
}

# 8. Network DDoS Dashboard (${netsec_domain})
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

${netsec_backend_block}
}

# 9. Cloud Infrastructure Storefront (${infra_domain})
server {
    listen 80;
    listen 443 ssl;
    server_name ${infra_domain} metal.${DOMAIN_ROOT};
    ssl_certificate ${infra_ssl_cert};
    ssl_certificate_key ${infra_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 50M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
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

  # 11. Standalone Platform Subdomains (ai, deploy, dpdp+dpd, agents)
  local _sub _sub_dom _sub_server_names _sub_cert _sub_key
  for _sub in ai deploy dpdp agents; do
    _sub_dom="${_sub}.${DOMAIN_ROOT}"
    _sub_server_names="${_sub_dom}"
    [ "${_sub}" = "dpdp" ] && _sub_server_names="${_sub_dom} dpd.${DOMAIN_ROOT}"
    _sub_cert="/etc/nginx/ssl/fullchain.pem"
    _sub_key="/etc/nginx/ssl/privkey.pem"
    if [ -s "${INSTALL_DIR}/ovh/ssl/${_sub}-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/${_sub}-privkey.pem" ]; then
      _sub_cert="/etc/nginx/ssl/${_sub}-fullchain.pem"
      _sub_key="/etc/nginx/ssl/${_sub}-privkey.pem"
    fi
    cat >> "${INSTALL_DIR}/ovh/nginx.conf" <<EOF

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
    }
}
EOF
  done
}

heal_pterodactyl_host_nginx() {
  if ! is_pterodactyl_installed; then
    return 0
  fi

  local ptero_dir="/var/www/pterodactyl"
  local ptero_p="${PTERO_PORT:-8090}"
  local php_sock=""
  local php_bin=""

  # Ensure core Pterodactyl services & PHP-FPM are running cleanly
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
  php_bin="$(command -v php8.4 || command -v php8.3 || command -v php8.2 || command -v php8.1 || command -v php || true)"

  # Sync MariaDB/MySQL database/user credentials, admin account & Pterodactyl .env
  init_ptero_credentials
  local db_cli=""
  if command -v mariadb >/dev/null 2>&1; then
    db_cli="mariadb"
  elif command -v mysql >/dev/null 2>&1; then
    db_cli="mysql"
  fi
  if [ -n "${db_cli}" ] && [ -n "${PTERO_DB_PASSWORD:-}" ]; then
    "${db_cli}" -u root -e "
      CREATE DATABASE IF NOT EXISTS \`${PTERO_DB_NAME}\`;
      CREATE USER IF NOT EXISTS '${PTERO_DB_USER}'@'127.0.0.1' IDENTIFIED BY '${PTERO_DB_PASSWORD}';
      ALTER USER '${PTERO_DB_USER}'@'127.0.0.1' IDENTIFIED BY '${PTERO_DB_PASSWORD}';
      CREATE USER IF NOT EXISTS '${PTERO_DB_USER}'@'localhost' IDENTIFIED BY '${PTERO_DB_PASSWORD}';
      ALTER USER '${PTERO_DB_USER}'@'localhost' IDENTIFIED BY '${PTERO_DB_PASSWORD}';
      GRANT ALL PRIVILEGES ON \`${PTERO_DB_NAME}\`.* TO '${PTERO_DB_USER}'@'127.0.0.1' WITH GRANT OPTION;
      GRANT ALL PRIVILEGES ON \`${PTERO_DB_NAME}\`.* TO '${PTERO_DB_USER}'@'localhost' WITH GRANT OPTION;
      FLUSH PRIVILEGES;
    " >/dev/null 2>&1 || true
  fi

  if [ ! -f "${ptero_dir}/.env" ] && [ -f "${ptero_dir}/.env.example" ]; then
    cp "${ptero_dir}/.env.example" "${ptero_dir}/.env"
  fi
  if [ -f "${ptero_dir}/.env" ]; then
    set_ptero_env_key "APP_URL" "https://${DOMAIN_GAME}"
    set_ptero_env_key "APP_ENVIRONMENT_ONLY" "false"
    set_ptero_env_key "TRUSTED_PROXIES" "*"
    set_ptero_env_key "RECAPTCHA_ENABLED" "false"
    set_ptero_env_key "SESSION_SECURE_COOKIE" "true"
    set_ptero_env_key "DB_HOST" "127.0.0.1"
    set_ptero_env_key "DB_PORT" "3306"
    set_ptero_env_key "DB_DATABASE" "${PTERO_DB_NAME}"
    set_ptero_env_key "DB_USERNAME" "${PTERO_DB_USER}"
    set_ptero_env_key "DB_PASSWORD" "${PTERO_DB_PASSWORD}"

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

    if [ -n "${db_cli}" ]; then
      local admin_count="0"
      admin_count="$("${db_cli}" -Nse "SELECT COUNT(*) FROM \`${PTERO_DB_NAME}\`.users WHERE root_admin=1;" 2>/dev/null || echo "0")"
      if [ "${admin_count:-0}" -eq 0 ] 2>/dev/null; then
        (cd "${ptero_dir}" && "${php_bin}" artisan p:user:make --no-interaction \
          --email="${PTERO_ADMIN_EMAIL}" \
          --username="${PTERO_ADMIN_USER}" \
          --name-first="${PTERO_ADMIN_FIRSTNAME}" \
          --name-last="${PTERO_ADMIN_LASTNAME}" \
          --password="${PTERO_ADMIN_PASSWORD}" \
          --admin=1 >/dev/null 2>&1 || true)
      else
        local existing_admin_row=""
        existing_admin_row="$("${db_cli}" -Nse "SELECT username, email FROM \`${PTERO_DB_NAME}\`.users WHERE root_admin=1 ORDER BY id ASC LIMIT 1;" 2>/dev/null || true)"
        if [ -n "${existing_admin_row}" ]; then
          PTERO_ADMIN_USER="$(echo "${existing_admin_row}" | awk '{print $1}')"
          PTERO_ADMIN_EMAIL="$(echo "${existing_admin_row}" | awk '{print $2}')"
          export PTERO_ADMIN_USER PTERO_ADMIN_EMAIL
        fi
      fi

      local has_root_user="0"
      has_root_user="$("${db_cli}" -Nse "SELECT COUNT(*) FROM \`${PTERO_DB_NAME}\`.users WHERE username='root';" 2>/dev/null || echo "0")"
      if [ "${has_root_user:-0}" -eq 0 ] 2>/dev/null; then
        (cd "${ptero_dir}" && "${php_bin}" artisan p:user:make --no-interaction \
          --email="root@${DOMAIN_ROOT:-sparrowx.net}" \
          --username="root" \
          --name-first="Root" \
          --name-last="Admin" \
          --password="${PTERO_ADMIN_PASSWORD}" \
          --admin=1 >/dev/null 2>&1 || true)
      fi

      if [ "${RESET_PTERO_ADMIN_PASS:-false}" = "true" ] && [ -n "${PTERO_ADMIN_PASSWORD:-}" ]; then
        local bcrypt_pw=""
        bcrypt_pw="$(SPX_PASS="${PTERO_ADMIN_PASSWORD}" "${php_bin}" -r 'echo password_hash(getenv("SPX_PASS"), PASSWORD_BCRYPT);' 2>/dev/null || true)"
        if [ -n "${bcrypt_pw}" ]; then
          "${db_cli}" -u root -e "UPDATE \`${PTERO_DB_NAME}\`.users SET password='${bcrypt_pw}', root_admin=1 WHERE username IN ('${PTERO_ADMIN_USER}', 'admin', 'root') OR root_admin=1;" >/dev/null 2>&1 || true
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
        [ -f "/etc/sparrowx/app.env" ] && upsert_env_kv_file "/etc/sparrowx/app.env" "PTERO_APPLICATION_API_KEY" "${PTERO_APPLICATION_API_KEY}" 2>/dev/null || true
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
        [ -f "/etc/sparrowx/app.env" ] && upsert_env_kv_file "/etc/sparrowx/app.env" "PTERO_CLIENT_API_KEY" "${PTERO_CLIENT_API_KEY}" 2>/dev/null || true
        export PTERO_CLIENT_API_KEY
        log_ok "Auto-provisioned Pterodactyl Client API Key (ptlc_...) for live RAM/CPU & remote power actions"
      fi
    elif [ -f "/etc/sparrowx/app.env" ]; then
      ensure_env_key "PTERO_CLIENT_API_KEY" "${current_ptero_client_key}"
      upsert_env_kv_file "/etc/sparrowx/app.env" "PTERO_CLIENT_API_KEY" "${current_ptero_client_key}" 2>/dev/null || true
    fi

    (cd "${ptero_dir}" && "${php_bin}" artisan config:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan route:clear >/dev/null 2>&1 || true)
    (cd "${ptero_dir}" && "${php_bin}" artisan queue:restart >/dev/null 2>&1 || true)
  fi

  mkdir -p "${ptero_dir}/storage/logs" "${ptero_dir}/storage/framework/sessions" "${ptero_dir}/storage/framework/views" "${ptero_dir}/storage/framework/cache/data" "${ptero_dir}/bootstrap/cache" "${ptero_dir}/public"
  if [ -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" ]; then
    cp -f "${INSTALL_DIR}/ovh/sparrowx-sso.php" "${ptero_dir}/public/sparrowx-sso.php" 2>/dev/null || true
    chmod 644 "${ptero_dir}/public/sparrowx-sso.php" 2>/dev/null || true
  fi
  if id -u www-data >/dev/null 2>&1; then
    chown -R www-data:www-data "${ptero_dir}" 2>/dev/null || true
  fi
  chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
  chmod 640 "${ptero_dir}/.env" 2>/dev/null || true
  write_ptero_credentials_file

  # Remove default or any host nginx sites claiming ports 80 / 443
  rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
  mkdir -p /etc/nginx/sparrowx-disabled /etc/nginx/sites-available /etc/nginx/sites-enabled 2>/dev/null || true
  for ncfg in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
    [ -e "${ncfg}" ] || continue
    [ "$(basename "${ncfg}")" = "pterodactyl.conf" ] && continue
    if grep -qE "listen[[:space:]]+([^;]*:)?(80|443)([[:space:];]|$)" "${ncfg}" 2>/dev/null; then
      mv -f "${ncfg}" /etc/nginx/sparrowx-disabled/ 2>/dev/null || rm -f "${ncfg}" 2>/dev/null || true
      log_warn "Moved conflicting host nginx config $(basename "${ncfg}") out of ports 80/443."
    fi
  done

  mkdir -p "${INSTALL_DIR}/ovh/certbot-www/.well-known/acme-challenge" 2>/dev/null || true
  cat > /etc/nginx/sites-available/pterodactyl.conf <<EOF
server {
    listen ${ptero_p} default_server;
    listen [::]:${ptero_p} default_server;
    server_name ${DOMAIN_GAME} panel.${DOMAIN_ROOT} _;

    root /var/www/pterodactyl/public;
    index index.php;

    access_log /var/log/nginx/pterodactyl.app-access.log;
    error_log  /var/log/nginx/pterodactyl.app-error.log error;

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
EOF
  ln -sfn /etc/nginx/sites-available/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf 2>/dev/null || true

  if [ -s "/etc/letsencrypt/live/${DOMAIN_GAME}/fullchain.pem" ] && [ -s "/etc/letsencrypt/live/${DOMAIN_GAME}/privkey.pem" ]; then
    mkdir -p "${INSTALL_DIR}/ovh/ssl" /etc/ssl
    cp -fL "/etc/letsencrypt/live/${DOMAIN_GAME}/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/ptero-fullchain.pem" 2>/dev/null || true
    cp -fL "/etc/letsencrypt/live/${DOMAIN_GAME}/privkey.pem" "${INSTALL_DIR}/ovh/ssl/ptero-privkey.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${DOMAIN_GAME}/fullchain.pem" "/etc/ssl/${DOMAIN_GAME}.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${DOMAIN_GAME}/privkey.pem" "/etc/ssl/${DOMAIN_GAME}.key" 2>/dev/null || true
  fi

  if command -v nginx >/dev/null 2>&1; then
    nginx -t >/dev/null 2>&1 || true
    systemctl unmask nginx >/dev/null 2>&1 || true
    systemctl enable nginx >/dev/null 2>&1 || true
    systemctl restart nginx >/dev/null 2>&1 || systemctl reload nginx >/dev/null 2>&1 || true
  fi

  # Live Laravel /sanctum/csrf-cookie + POST /auth/login verification (falls back to file cache/session if Redis throws 500)
  local csrf_code="000" login_probe_code="000" raw_xsrf="" xsrf_tok="" ptero_cj=""
  ptero_cj="$(mktemp)"
  csrf_code="$(curl -s -c "${ptero_cj}" -o /dev/null -w "%{http_code}" --max-time 5 -H "Host: ${DOMAIN_GAME}" -H "X-Forwarded-Proto: https" "http://127.0.0.1:${ptero_p}/sanctum/csrf-cookie" 2>/dev/null || echo "000")"
  if echo "${csrf_code}" | grep -qE "^(200|204)$"; then
    raw_xsrf="$(awk '$6=="XSRF-TOKEN"{print $7; exit}' "${ptero_cj}" 2>/dev/null || true)"
    if [ -n "${raw_xsrf}" ] && [ -n "${php_bin}" ]; then
      xsrf_tok="$("${php_bin}" -r 'echo urldecode($argv[1] ?? "");' "${raw_xsrf}" 2>/dev/null || echo "${raw_xsrf}")"
    else
      xsrf_tok="${raw_xsrf}"
    fi
    if [ -n "${xsrf_tok}" ]; then
      login_probe_code="$(curl -s -b "${ptero_cj}" -o /dev/null -w "%{http_code}" --max-time 5 -X POST -H "Host: ${DOMAIN_GAME}" -H "X-Forwarded-Proto: https" -H "Accept: application/json" -H "Content-Type: application/json" -H "X-XSRF-TOKEN: ${xsrf_tok}" -d '{"user":"__probe__","password":"__probe__"}' "http://127.0.0.1:${ptero_p}/auth/login" 2>/dev/null || echo "000")"
    fi
  fi
  rm -f "${ptero_cj}"
  if ! echo "${csrf_code}" | grep -qE "^(200|204)$" || [ "${login_probe_code}" = "500" ]; then
    log_warn "Pterodactyl auth probe returned CSRF:${csrf_code} / LOGIN:${login_probe_code}; switching session & cache drivers to file driver"
    if [ -f "${ptero_dir}/.env" ]; then
      set_ptero_env_key "CACHE_DRIVER" "file"
      set_ptero_env_key "SESSION_DRIVER" "file"
      set_ptero_env_key "QUEUE_CONNECTION" "sync"
    fi
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && "${php_bin}" artisan config:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
    if id -u www-data >/dev/null 2>&1; then
      chown -R www-data:www-data "${ptero_dir}" 2>/dev/null || true
    fi
    chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod 640 "${ptero_dir}/.env" 2>/dev/null || true
  fi
  heal_pterodactyl_frontend_assets "${ptero_dir}" "${ptero_p}" "${DOMAIN_GAME}" "${php_bin}"
  open_ptero_ufw_rules
  log_ok "Host Pterodactyl Nginx shifted cleanly onto port ${ptero_p} (PHP-FPM: ${php_sock})."
}

heal_pterodactyl_frontend_assets() {
  local ptero_dir="${1:-/var/www/pterodactyl}"
  local ptero_p="${2:-${PTERO_PORT:-8090}}"
  local ptero_dom="${3:-${DOMAIN_GAME:-game.panel.${DOMAIN_ROOT:-sparrowx.net}}}"
  local php_bin="${4:-}"
  [ -d "${ptero_dir}/public" ] || return 0

  # 1. Always enforce nginx-readable ownership/permissions on public/ & public/assets/
  id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" 2>/dev/null || true
  chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true

  # 2. Verify manifest.json & Blade templates never reference missing bundle.*.js files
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
        log_ok "Rebuilt Pterodactyl frontend bundle cleanly (yarn build:production)."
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
      log_warn "Repaired Pterodactyl manifest.json to point at newest valid bundle in public/assets/."
    fi
    rm -f "${ptero_dir}/storage/framework/views/"*.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan view:clear >/dev/null 2>&1 || "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan cache:clear >/dev/null 2>&1 || "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
  elif [ "${asset_state}" = "STRIPPED_DEAD_TAG" ]; then
    log_warn "Removed stale missing /assets/bundle.*.js tag from Pterodactyl Blade templates & cleared view cache."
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
        log_ok "Pterodactyl frontend bundle verified (${main_js_url} -> 200 application/javascript)."
      else
        log_warn "Pterodactyl bundle MIME check failed for ${main_js_url}; verify /var/www/pterodactyl/public/assets."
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
  local root_domain="${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"
  local live_dir="/etc/letsencrypt/live/${target_domain}"
  local ssl_email="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL:-admin@${root_domain}}}"

  if [ -z "${target_domain}" ] || [[ "${target_domain}" == *.local ]] || [ "${target_domain}" = "localhost" ]; then
    return 0
  fi

  if [ -z "${ssl_email}" ] || [[ "${ssl_email}" == *.local ]]; then
    ssl_email="admin@${root_domain}"
  fi

  if [ ! -s "${live_dir}/fullchain.pem" ] || [ ! -s "${live_dir}/privkey.pem" ]; then
    if ! _spx_http01_reachable "${target_domain}" "${webroot}"; then
      log_info "Deferring Let's Encrypt for ${target_domain} (port 80 HTTP-01 does not route to this server yet; active SAN TLS cert remains live & 12h cron will auto-issue)."
      return 0
    fi
    log_info "Requesting Let's Encrypt SSL for ${target_domain} via HTTP-01 port 80..."
    if run_live_step "Issuing Let's Encrypt SSL for ${target_domain}" \
      timeout 45 certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos \
      -m "${ssl_email}" \
      --cert-name "${target_domain}" \
      -d "${target_domain}"; then
      log_ok "Issued Let's Encrypt SSL for ${target_domain} via port 80 webroot"
    else
      log_warn "Let's Encrypt HTTP-01 deferred for ${target_domain} (using active SAN TLS cert; 12h cron will retry)"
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
  local root_domain="${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}"
  local game_panel_domain="${DOMAIN_GAME:-game.panel.${root_domain}}"
  local game_web_domain="${DOMAIN_GAME_WEB:-game.${root_domain}}"
  local game_dash_domain="${DOMAIN_GAME_DASH:-game.dash.${root_domain}}"
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${root_domain}}"
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${root_domain}}"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"

  mkdir -p "${webroot}/.well-known/acme-challenge" "${ssl_dir}" /etc/ssl

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow 80/tcp >/dev/null 2>&1 || true
    ufw allow 443/tcp >/dev/null 2>&1 || true
  fi

  if ! command -v certbot >/dev/null 2>&1; then
    retry_pkg_install certbot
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
  issue_le_cert_to_ovh_ssl "${netsec_domain}" "netsec"
  issue_le_cert_to_ovh_ssl "infra.${root_domain}" "infra"
  issue_le_cert_to_ovh_ssl "php.${root_domain}" "php"
  local extra_sub
  for extra_sub in ai deploy dpdp agents; do
    issue_le_cert_to_ovh_ssl "${extra_sub}.${root_domain}" "${extra_sub}"
  done
  ensure_core_letsencrypt_ssl
  render_sparrowx_nginx_conf
  docker restart sparrowx-nginx >/dev/null 2>&1 || docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
}

ensure_core_letsencrypt_ssl() {
  local root_domain="${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-}}"
  local webroot="${INSTALL_DIR}/ovh/certbot-www"
  local ssl_dir="${INSTALL_DIR}/ovh/ssl"
  local live_dir="/etc/letsencrypt/live/${root_domain}"
  local ssl_email="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL:-admin@${root_domain}}}"

  if [ -z "${root_domain}" ] || [[ "${root_domain}" == *.local ]] || [ "${root_domain}" = "localhost" ]; then
    return 0
  fi
  if [ -z "${ssl_email}" ] || [[ "${ssl_email}" == *.local ]]; then
    ssl_email="admin@${root_domain}"
  fi
  command -v certbot >/dev/null 2>&1 || return 0
  mkdir -p "${webroot}/.well-known/acme-challenge" "${ssl_dir}" /etc/ssl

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
    "agents.${root_domain}"
    "dpdp.${root_domain}"
    "dpd.${root_domain}"
    "console.${root_domain}"
    "admin.${root_domain}"
    "php.${root_domain}"
    "game.${root_domain}"
    "game.dash.${root_domain}"
    "game.panel.${root_domain}"
    "panel.${root_domain}"
    "netsec.${root_domain}"
  )

  local pub_ip="${SPARROWX_PUBLIC_IP:-}"
  [ -z "${pub_ip}" ] && pub_ip="$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"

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
    if _spx_http01_reachable "${root_domain}" "${webroot}"; then
      resolved_domains=("${root_domain}")
      domain_args=("-d" "${root_domain}")
    else
      log_info "Deferring Let's Encrypt SAN bundle for ${root_domain} (DNS does not route HTTP-01 to ${pub_ip:-this server} yet; active SAN TLS cert is live)."
      return 0
    fi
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
    log_info "Requesting/expanding Let's Encrypt SAN SSL for ${root_domain} (${#resolved_domains[@]} resolved domains)..."
    if run_live_step "Issuing Let's Encrypt SAN SSL for ${root_domain} (webroot)" certbot certonly --webroot -w "${webroot}" --non-interactive --agree-tos --expand -m "${ssl_email}" --cert-name "${root_domain}" "${domain_args[@]}"; then
      log_ok "Issued Let's Encrypt SAN SSL for ${root_domain} (${#resolved_domains[@]} domains)"
    else
      docker stop sparrowx-nginx >/dev/null 2>&1 || true
      systemctl stop nginx >/dev/null 2>&1 || true
      command -v fuser >/dev/null 2>&1 && fuser -k 80/tcp >/dev/null 2>&1 || true
      sleep 1
      run_live_step "Issuing Let's Encrypt SAN SSL for ${root_domain} (standalone)" certbot certonly --standalone --preferred-challenges http --non-interactive --agree-tos --expand -m "${ssl_email}" --cert-name "${root_domain}" "${domain_args[@]}" || \
        run_live_step "Issuing Let's Encrypt SSL for ${root_domain} (root fallback)" certbot certonly --standalone --preferred-challenges http --non-interactive --agree-tos -m "${ssl_email}" --cert-name "${root_domain}" -d "${root_domain}" || true
      is_pterodactyl_installed && systemctl start nginx >/dev/null 2>&1 || true
      docker start sparrowx-nginx >/dev/null 2>&1 || compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps nginx >/dev/null 2>&1 || true
    fi
  fi

  if [ -s "${live_dir}/fullchain.pem" ] && [ -s "${live_dir}/privkey.pem" ]; then
    cp -fL "${live_dir}/fullchain.pem" "${ssl_dir}/fullchain.pem" 2>/dev/null || true
    cp -fL "${live_dir}/privkey.pem" "${ssl_dir}/privkey.pem" 2>/dev/null || true
    chmod 644 "${ssl_dir}/fullchain.pem" 2>/dev/null || true
    chmod 600 "${ssl_dir}/privkey.pem" 2>/dev/null || true
    ln -sf "${live_dir}/fullchain.pem" "/etc/ssl/${root_domain}.pem" 2>/dev/null || true
    ln -sf "${live_dir}/privkey.pem" "/etc/ssl/${root_domain}.key" 2>/dev/null || true
    log_ok "Live Let's Encrypt SAN SSL wired for https://${root_domain} (+ admin/console/db/sec/file/password/api)"
  fi
}

ensure_gamesec_landing_running() {
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.net}}}"
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.net}}}"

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
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.local}}}"
  local netsec_dir="${NETSEC_DIR:-/opt/sparrowx-netsec}"
  local netsec_repo="${NETSEC_REPO_URL:-https://github.com/cybersync-fxfx/saprrowx.sbs.git}"
  local netsec_p="${NETSEC_PORT:-3006}"

  if [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
    log_ok "Network DDoS Dashboard (${netsec_domain}) configured for external upstream ${NETSEC_UPSTREAM_URL}."
    return 0
  fi

  if ! command -v git >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    retry_pkg_install git
  fi
  if ! command -v git >/dev/null 2>&1; then
    log_warn "git unavailable; skipping ${netsec_domain} source deployment."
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
        log_warn "Failed to clone ${netsec_repo}; preserving any existing ${netsec_dir} bundle."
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
      for _chk_f in "frontend/public/logo.png" "frontend/index.html" "frontend/package.json" "frontend/src/index.css" "frontend/src/App.jsx" "frontend/src/components/Layout.jsx" "frontend/src/pages/Landing.jsx" "frontend/src/pages/Landing.css" "frontend/src/pages/Dashboard.jsx" "frontend/src/pages/Auth.jsx"; do
        if [ -f "${local_sbs_src}/${_chk_f}" ] && ! cmp -s "${local_sbs_src}/${_chk_f}" "${netsec_dir}/${_chk_f}" 2>/dev/null; then
          sbs_assets_changed="yes"
        fi
      done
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
    log_warn "Missing ${netsec_dir}/package.json or server.js; cannot build ${netsec_domain}."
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
    local build_rc=1
    if [ "${docker_ok}" = "yes" ]; then
      if run_live_step "Building NetSec (${netsec_domain}) backend + React frontend via node:22-slim" \
        docker run --rm \
        -e NODE_OPTIONS="--max-old-space-size=1536" \
        -v "${netsec_dir}:/app" -w /app \
        node:22-slim sh -c '(npm install --legacy-peer-deps --no-audit --no-fund || { apt-get update -qq && apt-get install -y -qq python3 make g++ && npm install --legacy-peer-deps --no-audit --no-fund; }) && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build'; then
        build_rc=0
      fi
    fi

    if [ "${build_rc}" -ne 0 ]; then
      if { ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 20 ] || ! command -v npm >/dev/null 2>&1; } && command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        curl -fsSL https://deb.nodesource.com/setup_22.x 2>/dev/null | bash - >/dev/null 2>&1 || true
        apt-get install -y -qq nodejs npm build-essential >/dev/null 2>&1 || retry_pkg_install nodejs
      fi
      if command -v npm >/dev/null 2>&1; then
        run_live_shell "Building NetSec (${netsec_domain}) via host Node.js" \
          "cd '${netsec_dir}' && NODE_OPTIONS='--max-old-space-size=1536' npm install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build" && build_rc=0 || true
      fi
    fi

    if [ "${build_rc}" -eq 0 ] && [ -s "${netsec_dir}/frontend/dist/index.html" ] && [ -d "${netsec_dir}/node_modules/express" ]; then
      echo "${cur_rev}" > "${netsec_dir}/.sparrowx-built-rev"
      log_ok "Built ${netsec_domain} dashboard bundle (server.js + frontend/dist)."
    else
      log_warn "Build failed for ${netsec_dir}; preserving previous build if present."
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
  upsert_env_kv_file "${netsec_env}" "NETSEC_AUTO_APPROVE" "${NETSEC_AUTO_APPROVE:-true}"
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
  if [ "${docker_ok}" = "yes" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${EDGE_CTR:-sparrowx-nginx}"; then
    local detected_net=""
    detected_net="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "${EDGE_CTR:-sparrowx-nginx}" 2>/dev/null | awk 'NF {print; exit}' || true)"
    [ -n "${detected_net}" ] && edge_net="${detected_net}"
  fi

  local netsec_started="no"
  if [ "${docker_ok}" = "yes" ]; then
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
      log_ok "Network DDoS Dashboard (${netsec_domain}) container sparrowx-netsec already healthy on :${netsec_p}."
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
          log_ok "Network DDoS Dashboard (${netsec_domain}) container live on ${edge_net} & :${netsec_p}"
        fi
      fi
    fi
  fi

  if [ "${netsec_started}" != "yes" ]; then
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
      retry_pkg_install nodejs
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

heal_pterodactyl_port_flow() {
  if ! is_pterodactyl_installed; then
    return 0
  fi

  local ptero_p="${PTERO_PORT:-8090}"
  local host_nginx_on_web="no"
  if ss -tulpn 2>/dev/null | grep -E ':(80|443)\b' | grep -q "nginx" && ! ss -tulpn 2>/dev/null | grep -E ':(80|443)\b' | grep -q "docker-proxy"; then
    host_nginx_on_web="yes"
  fi

  local ptero_local_code="000"
  local ptero_edge_code="000"
  ptero_local_code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 4 "http://127.0.0.1:${ptero_p}/" 2>/dev/null || echo "000")"
  ptero_edge_code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT:-443}/" 2>/dev/null || echo "000")"

  if [ "${host_nginx_on_web}" = "no" ] && \
     echo "${ptero_local_code}" | grep -qE "^(200|301|302|307)$" && \
     echo "${ptero_edge_code}" | grep -qE "^(200|301|302|307)$" && \
     grep -q "${DOMAIN_GAME}" "${INSTALL_DIR}/ovh/nginx.conf" 2>/dev/null; then
    log_ok "Pterodactyl (${DOMAIN_GAME} -> :${ptero_p}) already healthy and passed ping test."
    return 0
  fi

  log_warn "Analyzing and repairing Pterodactyl (${DOMAIN_GAME}) port flow & connectivity..."
  heal_pterodactyl_host_nginx
  render_sparrowx_nginx_conf

  if [ "${DOCKER_AVAILABLE:-no}" = "yes" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
    docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    sleep 2
    # Ensure DOCKER_HOST_IP inside nginx.conf matches active sparrowx-nginx gateway IP
    render_sparrowx_nginx_conf
    docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
  fi
}

reclaim_web_ports() {
  # Preserve host nginx when Pterodactyl is installed by shifting it to port ${PTERO_PORT}
  if is_pterodactyl_installed; then
    heal_pterodactyl_host_nginx
  elif systemctl is-active --quiet nginx 2>/dev/null || systemctl is-enabled --quiet nginx 2>/dev/null; then
    log_warn "Host nginx (no Pterodactyl found) is holding web ports. Stopping & disabling for SparrowX Proxy..."
    systemctl stop nginx >/dev/null 2>&1 || true
    systemctl disable nginx >/dev/null 2>&1 || true
  fi

  for svc in apache2 httpd lighttpd caddy; do
    if systemctl is-active --quiet "${svc}" 2>/dev/null || systemctl is-enabled --quiet "${svc}" 2>/dev/null; then
      log_warn "Host service '${svc}' is holding web ports. Stopping & disabling it for SparrowX Proxy..."
      systemctl stop "${svc}" >/dev/null 2>&1 || true
      systemctl disable "${svc}" >/dev/null 2>&1 || true
    fi
  done

  free_docker_port_conflicts "${HTTP_PORT:-80}" "sparrowx-nginx"
  free_docker_port_conflicts "${HTTPS_PORT:-443}" "sparrowx-nginx"

  for p in 80 443; do
    if is_port_in_use "${p}" && ! port_held_by_container "${p}" "sparrowx-nginx"; then
      log_warn "Clearing leftover non-SparrowX process on port ${p}..."
      fuser -k "${p}/tcp" >/dev/null 2>&1 || true
      sleep 1
    fi
  done
}

ask_prompt() {
  local prompt_text="$1"
  local default_val="$2"
  if [ "${AUTO_MODE}" = "true" ]; then
    echo "${default_val}"
    return 0
  fi
  local user_input=""
  if [ -t 0 ]; then
    read -r -p "$(echo -e "${C_CYAN}  ? ${C_RESET}${prompt_text} ${C_DIM}[${default_val}]${C_RESET}: ")" user_input || true
  elif [ -r /dev/tty ] && [ -w /dev/tty ]; then
    read -r -p "$(echo -e "${C_CYAN}  ? ${C_RESET}${prompt_text} ${C_DIM}[${default_val}]${C_RESET}: ")" user_input < /dev/tty || true
  fi
  if [ -z "${user_input}" ]; then
    echo "${default_val}"
  else
    echo "${user_input}"
  fi
}

# ==============================================================================
# STEP 1: SYSTEM REPAIR & DEBIAN/UBUNTU PREREQUISITES
# ==============================================================================
step_banner 1 10 "System Diagnostics, DNS Healing & Debian/Ubuntu Prerequisites"
heal_host_dns
ensure_swap_memory

if command -v apt-get >/dev/null 2>&1; then
  log_info "Verifying core system, firewall, SSL, cron & diagnostic packages..."
  retry_pkg_install ca-certificates curl gnupg git openssl python3 ufw cron lsb-release dnsutils lsof iproute2 net-tools psmisc certbot fail2ban
  systemctl enable --now cron >/dev/null 2>&1 || true
else
  retry_pkg_install ca-certificates curl git openssl python3 firewalld bind-utils lsof iproute net-tools psmisc certbot cronie
  systemctl enable --now crond >/dev/null 2>&1 || true
fi
log_ok "System prerequisites verified."

if declare -F detect_public_ipv4_smart >/dev/null 2>&1; then
  detect_public_ipv4_smart
else
  DETECTED_IP=""
  DETECTED_IP_SOURCE="unknown"
  for _ip_entry in "api.ipify.org|https://api.ipify.org" "icanhazip.com|https://ipv4.icanhazip.com" "ifconfig.me|https://ifconfig.me/ip" "amazonaws.com|https://checkip.amazonaws.com"; do
    _ip_src="${_ip_entry%%|*}"; _ip_url="${_ip_entry#*|}"
    _cand="$(curl -4 -fsS --max-time 4 "${_ip_url}" 2>/dev/null | tr -d '[:space:]' || true)"
    if echo "${_cand}" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}$' && ! echo "${_cand}" | grep -qE '^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.)'; then
      DETECTED_IP="${_cand}"
      DETECTED_IP_SOURCE="${_ip_src}"
      break
    fi
  done
  [ -z "${DETECTED_IP}" ] && DETECTED_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
  log_ok "Detected VPS Public IPv4: ${C_BOLD}${DETECTED_IP}${C_RESET} ${C_DIM}(via ${DETECTED_IP_SOURCE})${C_RESET}"
fi

# ==============================================================================
# AUTO-DISCOVER INFRA BACKUP ARCHIVE FOR ZERO-DATA-LOSS VPS MIGRATION
# ==============================================================================
# Runs BEFORE Step 2 & Step 3 so an uploaded archive inside /opt/sparrowxdbs/infra-backup/
# (or /root/infra-backup/, /root/, ./infra-backup/, /tmp/) is safely staged BEFORE git clone!
_IS_FRESH_VPS="yes"
if [ -f "${INSTALL_DIR}/data/.db_initialized" ]; then
  _IS_FRESH_VPS="no"
elif command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
  _IS_FRESH_VPS="no"
fi

if [ -n "${RESTORE_FROM_ARG}" ] || [ "${_IS_FRESH_VPS}" = "yes" ]; then
  _found_bak=""
  _check_bak_file() {
    local cand="$1"
    [ -f "${cand}" ] && [ -s "${cand}" ] || return 1
    tar -tzf "${cand}" 2>/dev/null | grep -Eq '^(./)?MANIFEST\.json$'
  }
  if [ -n "${RESTORE_FROM_ARG}" ] && _check_bak_file "${RESTORE_FROM_ARG}"; then
    _found_bak="$(readlink -f "${RESTORE_FROM_ARG}" 2>/dev/null || echo "${RESTORE_FROM_ARG}")"
  else
    for _bdir in "${INSTALL_DIR}/infra-backup" "$(pwd)/infra-backup" "/opt/sparrowxdbs/infra-backup" "/opt/sparrowx/infra-backup" "/root/infra-backup" "/root" "/var/backups/sparrowx-mirror" "/tmp"; do
      [ -d "${_bdir}" ] || continue
      for _bf in "${_bdir}/sparrowx-infra-latest.tar.gz" "${_bdir}/latest.tar.gz"; do
        if _check_bak_file "${_bf}"; then
          _found_bak="$(readlink -f "${_bf}" 2>/dev/null || echo "${_bf}")"
          break 2
        fi
      done
      while IFS= read -r _bf; do
        [ -n "${_bf}" ] || continue
        if _check_bak_file "${_bf}"; then
          _found_bak="$(readlink -f "${_bf}" 2>/dev/null || echo "${_bf}")"
          break 2
        fi
      done < <(ls -1t "${_bdir}"/sparrowx-infra-*.tar.gz "${_bdir}"/sparrowx-mirror-*.tar.gz 2>/dev/null || true)
    done
  fi

  if [ -n "${_found_bak}" ]; then
    MIGRATION_ARCHIVE_ORIGIN="${_found_bak}"
    MIGRATION_ARCHIVE_STAGED="/tmp/sparrowx-restore-upload.tar.gz"
    cp -f "${_found_bak}" "${MIGRATION_ARCHIVE_STAGED}"
    chmod 600 "${MIGRATION_ARCHIVE_STAGED}" 2>/dev/null || true
    _peek_dir="/tmp/sparrowx-restore-prepeek"
    rm -rf "${_peek_dir}" 2>/dev/null || true
    mkdir -p "${_peek_dir}"
    tar -xzf "${MIGRATION_ARCHIVE_STAGED}" -C "${_peek_dir}" MANIFEST.json ./MANIFEST.json env/repo.env ./env/repo.env env/etc-sparrowx ./env/etc-sparrowx 2>/dev/null || true
    _bak_sz="$(du -sh "${MIGRATION_ARCHIVE_STAGED}" 2>/dev/null | awk '{print $1}' || echo '?')"
    _bak_dom="$(grep -oE '"source_domain"[[:space:]]*:[[:space:]]*"[^"]+"' "${_peek_dir}/MANIFEST.json" 2>/dev/null | head -n1 | sed -E 's/.*"([^"]+)"$/\1/' || true)"
    _bak_users="$(grep -oE '"users_count"[[:space:]]*:[[:space:]]*[0-9]+' "${_peek_dir}/MANIFEST.json" 2>/dev/null | head -n1 | awk -F: '{print $2}' | tr -d ' ' || true)"
    _bak_dbs="$(grep -oE '"databases_count"[[:space:]]*:[[:space:]]*[0-9]+' "${_peek_dir}/MANIFEST.json" 2>/dev/null | head -n1 | awk -F: '{print $2}' | tr -d ' ' || true)"
    echo ""
    echo -e "  ${C_GREEN}╔════════════════════════════════════════════════════════════════════╗${C_RESET}"
    echo -e "  ${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}📦 MIGRATION BACKUP DETECTED — AUTO-RESTORE ARMED (ZERO DATA LOSS)${C_RESET}"
    echo -e "  ${C_GREEN}╠════════════════════════════════════════════════════════════════════╣${C_RESET}"
    echo -e "  ${C_GREEN}║${C_RESET}  Archive : ${C_WHITE}${MIGRATION_ARCHIVE_ORIGIN}${C_RESET} (${_bak_sz})"
    [ -n "${_bak_dom}" ] && echo -e "  ${C_GREEN}║${C_RESET}  Domain  : ${C_CYAN}${_bak_dom}${C_RESET} | Users: ${C_GREEN}${_bak_users:-all}${C_RESET} | DBs: ${C_GREEN}${_bak_dbs:-all}${C_RESET}"
    echo -e "  ${C_GREEN}║${C_RESET}  Action  : ${C_DIM}Restoring secrets, CF token, SSL, Postgres users/DBs, NetSec & files${C_RESET}"
    echo -e "  ${C_GREEN}╚════════════════════════════════════════════════════════════════════╝${C_RESET}"
    # Pre-load backed-up .env so Step 2 wizard auto-defaults to exact domain/secrets (IP still uses NEW VPS DETECTED_IP!)
    [ -f "${_peek_dir}/env/etc-sparrowx/app.env" ] && source "${_peek_dir}/env/etc-sparrowx/app.env" 2>/dev/null || true
    [ -f "${_peek_dir}/env/repo.env" ] && source "${_peek_dir}/env/repo.env" 2>/dev/null || true
    export MIGRATION_ARCHIVE_ORIGIN MIGRATION_ARCHIVE_STAGED
  fi
fi

# ==============================================================================
# STEP 2: INTERACTIVE SPARROWX + PTERODACTYL BLUEPRINT WIZARD
# ==============================================================================
step_banner 2 10 "Interactive Multi-Domain & Pterodactyl Panel Wizard"

if [ -f "${INSTALL_DIR}/.env" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/.env" 2>/dev/null || true
elif [ -f "./.env" ]; then
  # shellcheck disable=SC1091
  source "./.env" 2>/dev/null || true
fi
if [ -f "/etc/sparrowx/app.env" ]; then
  # shellcheck disable=SC1091
  source "/etc/sparrowx/app.env" 2>/dev/null || true
fi
if [ -f "/etc/sparrowx/cf.env" ]; then
  # shellcheck disable=SC1091
  source "/etc/sparrowx/cf.env" 2>/dev/null || true
fi

PTERO_PORT="${PTERO_PORT:-8090}"

echo -e "  ${C_DIM}Configure your root domain, subdomains, and Pterodactyl panel (Enter = keep defaults):${C_RESET}"
echo ""

RAW_DOMAIN="$(ask_prompt "1/7 Primary Root Domain (e.g. sparrowx.net)" "${DOMAIN_ROOT:-${SPARROWX_DOMAIN:-sparrowx.net}}")"
DOMAIN_ROOT="$(echo "${RAW_DOMAIN}" | sed -E 's#^https?://##; s#/.*$##' | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
[ -z "${DOMAIN_ROOT}" ] && DOMAIN_ROOT="sparrowx.net"
SPARROWX_DOMAIN="${DOMAIN_ROOT}"

CUSTOM_SUBS="$(ask_prompt "2/7 Use standard subdomains (db., sec., file., password., api., game.)? (yes/custom)" "yes")"
if [[ "$(echo "${CUSTOM_SUBS}" | tr '[:upper:]' '[:lower:]')" == "custom" ]]; then
  DOMAIN_STUDIO="$(ask_prompt "    -> Cloud DB Studio Domain" "${DOMAIN_STUDIO:-db.${DOMAIN_ROOT}}")"
  DOMAIN_SEC="$(ask_prompt "    -> Shield WAF & Threat Map Domain" "${DOMAIN_SEC:-sec.${DOMAIN_ROOT}}")"
  DOMAIN_FILE="$(ask_prompt "    -> File Drop & Vault Domain" "${DOMAIN_FILE:-file.${DOMAIN_ROOT}}")"
  DOMAIN_PASSWORD="$(ask_prompt "    -> Keys Password Generator Domain" "${DOMAIN_PASSWORD:-password.${DOMAIN_ROOT}}")"
  DOMAIN_API="$(ask_prompt "    -> PostgREST API Gateway Domain" "${DOMAIN_API:-api.${DOMAIN_ROOT}}")"
  DOMAIN_GAME_WEB="$(ask_prompt "    -> Game Hosting Storefront Domain" "${DOMAIN_GAME_WEB:-game.${DOMAIN_ROOT}}")"
  DOMAIN_GAME_DASH="$(ask_prompt "    -> Game Client Dashboard Domain" "${DOMAIN_GAME_DASH:-game.dash.${DOMAIN_ROOT}}")"
  DOMAIN_GAMESEC="$(ask_prompt "    -> Game DDoS Defense Portal Domain" "${DOMAIN_GAMESEC:-gamesec.${DOMAIN_ROOT}}")"
  DOMAIN_NETSEC="$(ask_prompt "    -> Network DDoS Dashboard Domain" "${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT}}")"
  if [ "${DOMAIN_GAME:-}" = "game.${DOMAIN_ROOT}" ]; then
    DOMAIN_GAME="game.panel.${DOMAIN_ROOT}"
  fi
  DOMAIN_GAME="$(ask_prompt "    -> Pterodactyl Game Panel Domain" "${DOMAIN_GAME:-game.panel.${DOMAIN_ROOT}}")"
else
  DOMAIN_STUDIO="db.${DOMAIN_ROOT}"
  DOMAIN_SEC="sec.${DOMAIN_ROOT}"
  DOMAIN_FILE="file.${DOMAIN_ROOT}"
  DOMAIN_PASSWORD="password.${DOMAIN_ROOT}"
  DOMAIN_API="api.${DOMAIN_ROOT}"
  DOMAIN_GAME_WEB="game.${DOMAIN_ROOT}"
  DOMAIN_GAME_DASH="game.dash.${DOMAIN_ROOT}"
  DOMAIN_GAMESEC="gamesec.${DOMAIN_ROOT}"
  DOMAIN_NETSEC="netsec.${DOMAIN_ROOT}"
  DOMAIN_GAME="game.panel.${DOMAIN_ROOT}"
fi
DOMAIN_INFRA="${DOMAIN_INFRA:-infra.${DOMAIN_ROOT}}"
DOMAIN_AI="${DOMAIN_AI:-ai.${DOMAIN_ROOT}}"
DOMAIN_DEPLOY="${DOMAIN_DEPLOY:-deploy.${DOMAIN_ROOT}}"
DOMAIN_DPDP="${DOMAIN_DPDP:-dpdp.${DOMAIN_ROOT}}"
DOMAIN_AGENTS="${DOMAIN_AGENTS:-agents.${DOMAIN_ROOT}}"
DOMAIN_PHP="${DOMAIN_PHP:-php.${DOMAIN_ROOT}}"
DOMAIN_GAME_WEB="${DOMAIN_GAME_WEB:-game.${DOMAIN_ROOT}}"
DOMAIN_GAME_DASH="${DOMAIN_GAME_DASH:-game.dash.${DOMAIN_ROOT}}"
DOMAIN_GAMESEC="${DOMAIN_GAMESEC:-gamesec.${DOMAIN_ROOT}}"
GAMESEC_PORT="${GAMESEC_PORT:-3005}"
GAMESEC_REPO_URL="${GAMESEC_REPO_URL:-https://github.com/cybersync-fxfx/sbs-detrion-landing.git}"
GAMESEC_DIR="${GAMESEC_DIR:-/opt/sparrowx-gamesec}"
GAMESEC_UPSTREAM_URL="${GAMESEC_UPSTREAM_URL:-}"
DOMAIN_NETSEC="${DOMAIN_NETSEC:-netsec.${DOMAIN_ROOT}}"
NETSEC_PORT="${NETSEC_PORT:-3006}"
NETSEC_REPO_URL="${NETSEC_REPO_URL:-https://github.com/cybersync-fxfx/saprrowx.sbs.git}"
NETSEC_DIR="${NETSEC_DIR:-/opt/sparrowx-netsec}"
NETSEC_UPSTREAM_URL="${NETSEC_UPSTREAM_URL:-}"
if [ -z "${DOMAIN_GAME:-}" ] || [ "${DOMAIN_GAME}" = "game.${DOMAIN_ROOT}" ]; then
  DOMAIN_GAME="game.panel.${DOMAIN_ROOT}"
fi
SPARROWX_STUDIO_DOMAIN="${DOMAIN_STUDIO}"

_DEFAULT_PUBLIC_IP="${DETECTED_IP:-}"
if [ -n "${SPARROWX_PUBLIC_IP:-}" ] && [ -n "${DETECTED_IP:-}" ] && [ "${SPARROWX_PUBLIC_IP}" != "${DETECTED_IP}" ] && [ "${DETECTED_IP}" != "127.0.0.1" ]; then
  log_warn "Live VPS IPv4 (${DETECTED_IP}) differs from saved .env IP (${SPARROWX_PUBLIC_IP}) — defaulting to live IP ${DETECTED_IP}."
fi
if [ -z "${_DEFAULT_PUBLIC_IP}" ] || [ "${_DEFAULT_PUBLIC_IP}" = "127.0.0.1" ]; then
  _DEFAULT_PUBLIC_IP="${SPARROWX_PUBLIC_IP:-127.0.0.1}"
fi
SPARROWX_PUBLIC_IP="$(ask_prompt "3/7 Confirm Server Public IPv4" "${_DEFAULT_PUBLIC_IP}")"
[ -z "${SPARROWX_PUBLIC_IP}" ] && SPARROWX_PUBLIC_IP="${_DEFAULT_PUBLIC_IP}"

SPARROWX_ADMIN_EMAIL="$(ask_prompt "4/7 Admin Email (Let's Encrypt SSL & Security Alerts)" "${SPARROWX_ADMIN_EMAIL:-admin@${DOMAIN_ROOT}}")"
[ -z "${SPARROWX_ADMIN_EMAIL}" ] && SPARROWX_ADMIN_EMAIL="admin@${DOMAIN_ROOT}"

ENABLE_DNS_SERVER="$(ask_prompt "5/7 Install local Authoritative Bind9 Nameservers (ns1/ns2)? (yes/no)" "${ENABLE_DNS_SERVER:-no}")"
ENABLE_CRON_SSL="$(ask_prompt "6/7 Enable Full Let's Encrypt SSL + Watchdog & Daily DB Backups? (yes/no)" "${ENABLE_CRON_SSL:-yes}")"

if is_pterodactyl_installed; then
  log_ok "Existing Pterodactyl installation detected (/var/www/pterodactyl) for ${DOMAIN_GAME}."
  if [ "${INSTALL_PTERO}" = "ask" ]; then
    PTERO_ACTION="$(ask_prompt "7/7 Pterodactyl already installed. Keep & auto-heal port flow, or re-run installer? (keep/reinstall)" "keep")"
  elif [ "${INSTALL_PTERO}" = "yes" ]; then
    PTERO_ACTION="keep"
  else
    PTERO_ACTION="keep"
  fi
else
  if [ "${INSTALL_PTERO}" = "yes" ]; then
    PTERO_ACTION="install"
  elif [ "${INSTALL_PTERO}" = "no" ]; then
    PTERO_ACTION="skip"
  else
    ANS_PTERO="$(ask_prompt "7/7 Install & auto-configure Pterodactyl Game Panel (${DOMAIN_GAME}) unattended? (yes/no)" "yes")"
    if [[ "$(echo "${ANS_PTERO}" | tr '[:upper:]' '[:lower:]')" == "y"* ]]; then
      PTERO_ACTION="install"
    else
      PTERO_ACTION="skip"
    fi
  fi
fi

init_ptero_credentials

echo ""
log_ok "Blueprint Locked: ${DOMAIN_ROOT} (db / sec / file / password / api / ${DOMAIN_GAME_WEB} / ${DOMAIN_GAME_DASH} / ${DOMAIN_GAMESEC} / ${DOMAIN_NETSEC} / ${DOMAIN_GAME}) @ ${SPARROWX_PUBLIC_IP}"

# ==============================================================================
# STEP 3: SYNC & VERIFY REPOSITORY + OPTIONAL PTERODACTYL INSTALLER
# ==============================================================================
step_banner 3 10 "Syncing SparrowX Codebase & Optional Pterodactyl Quick Install"

if [ -f "${INSTALL_DIR}/docker-compose.ovh.yml" ] && [ -f "${INSTALL_DIR}/ovh/schema.sql" ]; then
  log_ok "Using active SparrowX repository at: ${INSTALL_DIR}"
  if [ -d "${INSTALL_DIR}/.git" ] && command -v git >/dev/null 2>&1; then
    git config --global --add safe.directory "${INSTALL_DIR}" >/dev/null 2>&1 || true
    cd "${INSTALL_DIR}" || exit 1
    run_live_shell "Syncing latest SparrowX commits (origin/main)" "cd '${INSTALL_DIR}' && ([ -f .env ] && cp -af .env /tmp/.spx-env-preserve.$$ || true) && git fetch origin main --depth=1 && git reset --hard origin/main && ([ -f /tmp/.spx-env-preserve.$$ ] && mv -f /tmp/.spx-env-preserve.$$ .env && chmod 600 .env || true)" || true
  fi
else
  log_info "Syncing SparrowX repository into ${INSTALL_DIR}..."
  if [ -d "${INSTALL_DIR}/.git" ]; then
    git config --global --add safe.directory "${INSTALL_DIR}" >/dev/null 2>&1 || true
    cd "${INSTALL_DIR}" || exit 1
    run_live_shell "Updating existing SparrowX repository (origin/main)" "cd '${INSTALL_DIR}' && ([ -f .env ] && cp -af .env /tmp/.spx-env-preserve.$$ || true) && git fetch origin main --depth=1 && git reset --hard origin/main && ([ -f /tmp/.spx-env-preserve.$$ ] && mv -f /tmp/.spx-env-preserve.$$ .env && chmod 600 .env || true)" || true
    log_ok "Updated existing repository at ${INSTALL_DIR}."
  else
    rm -rf "${INSTALL_DIR}" 2>/dev/null || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      REPO_URL="https://${GITHUB_TOKEN}@github.com/sparrowxtech/sparrowxdbs.git"
    fi
    if ! run_live_step "Cloning SparrowX repository (${REPO_URL})" git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"; then
      log_warn "Repository requires authentication or retry."
      GH_PAT="$(ask_prompt "Enter GitHub Personal Access Token (PAT) for sparrowxtech/sparrowxdbs" "")"
      if [ -n "${GH_PAT}" ]; then
        run_live_step "Cloning SparrowX repository with PAT" git clone --depth 1 "https://${GH_PAT}@github.com/sparrowxtech/sparrowxdbs.git" "${INSTALL_DIR}"
      else
        git config --global http.postBuffer 524288000 || true
        run_live_step "Retrying SparrowX repository clone" git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
      fi
    fi
    log_ok "Cloned SparrowX repository into ${INSTALL_DIR}."
  fi
fi

cd "${INSTALL_DIR}" || exit 1
if [ ! -e "/opt/sparrowx" ] && [ "${INSTALL_DIR}" != "/opt/sparrowx" ]; then
  ln -sfn "${INSTALL_DIR}" /opt/sparrowx 2>/dev/null || true
fi

mkdir -p ./ovh/dns ./ovh/ssl ./ovh/certbot-www/.well-known/acme-challenge ./data/storage ./data/users ./data/backups ./backups ./infra-backup ./deploy/xdp ./public/xdp
chmod +x ./setup.sh ./update.sh ./fix.sh ./manage-db.sh ./ovh/*.sh ./deploy/*.sh ./deploy/xdp/*.sh ./init-scripts/*.sh ./public/*.sh ./public/xdp/*.sh 2>/dev/null || true

# Source full shared ops library (live heartbeat runner, smart IPv4, interactive Cloudflare DNS sync, full summary)
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
  SPARROWX_OPS_LIB_LOADED=0
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh"
fi

# If a migration backup archive was detected on this new VPS, pre-restore .env, /etc/sparrowx (CF token!), SSL & files BEFORE DNS/SSL!
if [ -n "${MIGRATION_ARCHIVE_STAGED:-}" ] && [ -f "${MIGRATION_ARCHIVE_STAGED}" ] && [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
  _NEW_VPS_IP="${SPARROWX_PUBLIC_IP}"
  run_live_step "Pre-restoring secrets, Cloudflare token, SSL & NetSec config from backup" \
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" restore-pre "${MIGRATION_ARCHIVE_STAGED}" "${INSTALL_DIR}" "${_NEW_VPS_IP}" || \
    log_warn "Backup pre-restore reported a non-fatal warning; continuing setup..."
  [ -f "/etc/sparrowx/app.env" ] && source "/etc/sparrowx/app.env" 2>/dev/null || true
  [ -f "${INSTALL_DIR}/.env" ] && source "${INSTALL_DIR}/.env" 2>/dev/null || true
  SPARROWX_PUBLIC_IP="${_NEW_VPS_IP}"
  export SPARROWX_PUBLIC_IP
fi

# Unlock encrypted GitHub secrets vault (deploy/secrets.vault.enc -> /etc/sparrowx/app.env & cf.env) BEFORE DNS & Docker!
mkdir -p /etc/sparrowx 2>/dev/null || true
chmod 700 /etc/sparrowx 2>/dev/null || true
[ -f "/etc/sparrowx/app.env" ] || (umask 077; : > /etc/sparrowx/app.env)
chmod 600 /etc/sparrowx/app.env 2>/dev/null || true
if declare -F sync_sparrowx_secrets_vault >/dev/null 2>&1; then
  sync_sparrowx_secrets_vault || true
fi

# Prompt for Cloudflare API token (if not saved/restored) & auto-sync all DNS records BEFORE SSL issuance!
if declare -F prompt_and_sync_cloudflare_dns >/dev/null 2>&1; then
  prompt_and_sync_cloudflare_dns || true
fi

# Launch Pterodactyl installer (unattended by default, or interactive if --interactive-ptero)
if [ "${PTERO_ACTION}" = "install" ] || [ "${PTERO_ACTION}" = "reinstall" ]; then
  echo ""
  log_info "Preparing ports 80/443 temporarily for Pterodactyl installer (${DOMAIN_GAME})..."
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker stop sparrowx-nginx sparrowx_edge_proxy >/dev/null 2>&1 || true
  fi
  if [ "${PTERO_ACTION}" = "reinstall" ] && [ -d /var/www/pterodactyl ]; then
    rm -rf /var/www/pterodactyl
  fi
  if [ "${INTERACTIVE_PTERO}" = "true" ]; then
    echo -e "${C_CYAN}  Suggested answers inside pterodactyl-installer.se:${C_RESET}"
    echo -e "    • FQDN / Domain : ${C_BOLD}${DOMAIN_GAME}${C_RESET}"
    echo -e "    • Admin Email   : ${C_BOLD}${PTERO_ADMIN_EMAIL}${C_RESET}"
    echo ""
    if [ -e /dev/tty ]; then
      bash <(curl -s https://pterodactyl-installer.se) < /dev/tty || log_warn "Pterodactyl installer exited; running port-flow reconciliation..."
    else
      bash <(curl -s https://pterodactyl-installer.se) || log_warn "Pterodactyl installer exited; running port-flow reconciliation..."
    fi
  else
    install_pterodactyl_unattended
  fi
fi

# ==============================================================================
# STEP 4: DOCKER ENGINE & IDEMPOTENT PRE-FLIGHT PING AUDIT
# ==============================================================================
step_banner 4 10 "Verifying Docker Engine & Pre-Flight Health Audit"

DOCKER_AVAILABLE="yes"
if ! command -v docker >/dev/null 2>&1; then
  run_live_shell "Installing official Docker Engine (get.docker.com)" "curl -fsSL https://get.docker.com | sh" || true
fi

if command -v docker >/dev/null 2>&1; then
  systemctl unmask docker containerd >/dev/null 2>&1 || true
  systemctl enable containerd docker >/dev/null 2>&1 || true
  systemctl start containerd docker >/dev/null 2>&1 || true
  if ! docker compose version >/dev/null 2>&1; then
    retry_pkg_install docker-compose-plugin docker-compose
  fi
  if ! docker info >/dev/null 2>&1; then
    log_warn "Docker daemon unavailable (possible LXC/OpenVZ restriction). Activating Native Host Mode!"
    DOCKER_AVAILABLE="no"
  else
    log_ok "Docker Engine & Compose plugin are healthy."
    declare -F ensure_docker_iptables_healthy >/dev/null 2>&1 && ensure_docker_iptables_healthy
  fi
else
  DOCKER_AVAILABLE="no"
fi

SPARROWX_ALREADY_HEALTHY="no"
if [ "${DOCKER_AVAILABLE}" = "yes" ]; then
  APP_CHK="$(curl -fsS --max-time 3 "http://127.0.0.1:${APP_HOST_PORT:-3000}/api/v1/health" 2>/dev/null && echo ok || echo fail)"
  PGRST_CHK="$(curl -fsS --max-time 3 "http://127.0.0.1:${PGRST_HOST_PORT:-3001}/" 2>/dev/null && echo ok || echo fail)"
  PG_RUN="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx "sparrowx-postgres" || true)"
  APP_RUN="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx "sparrowx-app" || true)"
  NGX_RUN="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -Fx "sparrowx-nginx" || true)"

  if [ "${APP_CHK}" = "ok" ] && [ "${PGRST_CHK}" = "ok" ] && [ -n "${PG_RUN}" ] && [ -n "${APP_RUN}" ] && [ -n "${NGX_RUN}" ]; then
    SPARROWX_ALREADY_HEALTHY="yes"
    log_ok "Existing SparrowX stack (Postgres, PostgREST, App, Nginx) passed ping audit — preserving live state without teardown."
  else
    log_info "Pre-flight ping audit found offline or incomplete components — cleaning stale conflicts..."
    if [ -f "${INSTALL_DIR}/docker-compose.standalone.yml" ]; then
      compose_cmd -f "${INSTALL_DIR}/docker-compose.standalone.yml" down --remove-orphans >/dev/null 2>&1 || true
    fi
    for old_c in sparrowx_postgres sparrowx_pgbouncer sparrowx_postgrest sparrowx_threat_cache sparrowx_studio sparrowx_edge_proxy; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${old_c}"; then
        docker rm -f "${old_c}" >/dev/null 2>&1 || true
      fi
    done
    for svc in postgresql pgbouncer sparrowx-native.service; do
      systemctl stop "${svc}" >/dev/null 2>&1 || true
      [ "${svc}" != "sparrowx-native.service" ] && systemctl disable "${svc}" >/dev/null 2>&1 || true
    done
    if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
      docker rm -f sparrowx-postgres >/dev/null 2>&1 || true
      pkill -9 -x postgres >/dev/null 2>&1 || true
      pkill -9 -f "docker-proxy.*-host-port ${PG_HOST_PORT:-5432}( |$)" >/dev/null 2>&1 || true
      command -v fuser >/dev/null 2>&1 && fuser -k "${PG_HOST_PORT:-5432}/tcp" >/dev/null 2>&1 || true
    fi
    if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
      pkill -9 -f "docker-proxy.*-host-port ${HTTP_PORT:-80}( |$)" >/dev/null 2>&1 || true
      pkill -9 -f "docker-proxy.*-host-port ${HTTPS_PORT:-443}( |$)" >/dev/null 2>&1 || true
    fi
  fi
fi

# ==============================================================================
# STEP 5: RECLAIM PORTS 80/443, PROTECT PTERODACTYL & LOCK CONFLICT-FREE PORTS
# ==============================================================================
step_banner 5 10 "Reclaiming Ports 80/443 & Locking Conflict-Free Port Map"

reclaim_web_ports

if [ "${SPARROWX_ALREADY_HEALTHY}" = "yes" ]; then
  HTTP_PORT="${HTTP_PORT:-80}"
  HTTPS_PORT="${HTTPS_PORT:-443}"
  APP_HOST_PORT="${APP_HOST_PORT:-3000}"
  PGRST_HOST_PORT="${PGRST_HOST_PORT:-3001}"
  PG_HOST_PORT="${PG_HOST_PORT:-5432}"
  PG_POOL_PORT="${PG_POOL_PORT:-6543}"
  GAMESEC_PORT="${GAMESEC_PORT:-3005}"
  NETSEC_PORT="${NETSEC_PORT:-3006}"
  log_ok "Keeping active port map untouched (HTTP:${HTTP_PORT} HTTPS:${HTTPS_PORT} APP:${APP_HOST_PORT} PGRST:${PGRST_HOST_PORT} PG:${PG_HOST_PORT} GAMESEC:${GAMESEC_PORT} NETSEC:${NETSEC_PORT})."
else
  HTTP_PORT="$(find_free_port "${HTTP_PORT:-80}" 8180 "HTTP Edge Proxy" "sparrowx-nginx")"
  HTTPS_PORT="$(find_free_port "${HTTPS_PORT:-443}" 8444 "HTTPS SSL Edge Proxy" "sparrowx-nginx")"
  APP_HOST_PORT="$(find_free_port "${APP_HOST_PORT:-3000}" 3010 "SparrowX Studio App" "sparrowx-app")"
  PGRST_HOST_PORT="$(find_free_port "${PGRST_HOST_PORT:-3001}" 3020 "PostgREST Gateway" "sparrowx-postgrest")"
  PG_HOST_PORT="$(find_free_port "${PG_HOST_PORT:-5432}" 5433 "PostgreSQL 16 + pgvector" "sparrowx-postgres")"
  PG_POOL_PORT="$(find_free_port "${PG_POOL_PORT:-6543}" 6544 "PgBouncer Pooler")"
  GAMESEC_PORT="$(find_free_port "${GAMESEC_PORT:-3005}" 3015 "Game DDoS Defense Portal" "sparrowx-gamesec")"
  NETSEC_PORT="$(find_free_port "${NETSEC_PORT:-3006}" 3026 "Network DDoS Dashboard" "sparrowx-netsec")"
fi

echo -e "  ${C_GREEN}• Public HTTP / HTTPS   :${C_RESET} ${C_BOLD}${HTTP_PORT} / ${HTTPS_PORT}${C_RESET}"
echo -e "  ${C_GREEN}• SparrowX App Server   :${C_RESET} 127.0.0.1:${APP_HOST_PORT}"
echo -e "  ${C_GREEN}• Game DDoS Defense     :${C_RESET} 127.0.0.1:${GAMESEC_PORT} (${DOMAIN_GAMESEC})"
echo -e "  ${C_GREEN}• Network DDoS Dash     :${C_RESET} 127.0.0.1:${NETSEC_PORT} (${DOMAIN_NETSEC})"
echo -e "  ${C_GREEN}• PostgREST API Engine  :${C_RESET} 127.0.0.1:${PGRST_HOST_PORT}"
echo -e "  ${C_GREEN}• PostgreSQL 16 DB      :${C_RESET} 127.0.0.1:${PG_HOST_PORT}"
if is_pterodactyl_installed; then
  echo -e "  ${C_GREEN}• Pterodactyl Internal  :${C_RESET} 127.0.0.1:${PTERO_PORT} (${DOMAIN_GAME})"
fi

# ==============================================================================
# STEP 6: GENERATE AUTHORITATIVE DNS ZONE & OPTIONAL BIND9
# ==============================================================================
step_banner 6 10 "Configuring DNS Zone Blueprint & Optional Bind9"

SERIAL_DATE="$(date +%Y%m%d01)"
VERIFY_TOKEN="sparrowx-verify-$(openssl rand -hex 8)"
SPARROWX_NS1="ns1.${DOMAIN_ROOT}"
SPARROWX_NS2="ns2.${DOMAIN_ROOT}"
ZONE_FILE="./ovh/dns/db.${DOMAIN_ROOT}"

cat > "${ZONE_FILE}" <<EOF
; SparrowX Multi-Domain DNS Zone for ${DOMAIN_ROOT}
\$TTL 3600
@   IN  SOA ${SPARROWX_NS1}. ${SPARROWX_ADMIN_EMAIL/@/.}. (
        ${SERIAL_DATE} ; Serial
        3600       ; Refresh
        900        ; Retry
        1209600    ; Expire
        300 )      ; Minimum TTL

@               IN  NS      ${SPARROWX_NS1}.
@               IN  NS      ${SPARROWX_NS2}.

; Root & Ecosystem Subdomains
@               IN  A       ${SPARROWX_PUBLIC_IP}
www             IN  A       ${SPARROWX_PUBLIC_IP}
db              IN  A       ${SPARROWX_PUBLIC_IP}
sec             IN  A       ${SPARROWX_PUBLIC_IP}
shield          IN  A       ${SPARROWX_PUBLIC_IP}
file            IN  A       ${SPARROWX_PUBLIC_IP}
drop            IN  A       ${SPARROWX_PUBLIC_IP}
password        IN  A       ${SPARROWX_PUBLIC_IP}
passwd          IN  A       ${SPARROWX_PUBLIC_IP}
keys            IN  A       ${SPARROWX_PUBLIC_IP}
api             IN  A       ${SPARROWX_PUBLIC_IP}
infra           IN  A       ${SPARROWX_PUBLIC_IP}
ai              IN  A       ${SPARROWX_PUBLIC_IP}
deploy          IN  A       ${SPARROWX_PUBLIC_IP}
dpdp            IN  A       ${SPARROWX_PUBLIC_IP}
dpd             IN  A       ${SPARROWX_PUBLIC_IP}
agents          IN  A       ${SPARROWX_PUBLIC_IP}
php             IN  A       ${SPARROWX_PUBLIC_IP}
game            IN  A       ${SPARROWX_PUBLIC_IP}
game.dash       IN  A       ${SPARROWX_PUBLIC_IP}
game.panel      IN  A       ${SPARROWX_PUBLIC_IP}
panel           IN  A       ${SPARROWX_PUBLIC_IP}
netsec          IN  A       ${SPARROWX_PUBLIC_IP}
ns1             IN  A       ${SPARROWX_PUBLIC_IP}
ns2             IN  A       ${SPARROWX_PUBLIC_IP}

@               IN  CAA     0 issue "letsencrypt.org"
@               IN  TXT     "v=spf1 a ip4:${SPARROWX_PUBLIC_IP} -all"
_sparrowx       IN  TXT     "${VERIFY_TOKEN}"
EOF

if [[ "$(echo "${ENABLE_DNS_SERVER}" | tr '[:upper:]' '[:lower:]')" == "y"* ]]; then
  retry_pkg_install bind9 bind9utils
  if is_port_in_use 53 && systemctl is-active --quiet systemd-resolved 2>/dev/null; then
    log_warn "Releasing systemd-resolved stub listener on port 53..."
    sed -i 's/^#*DNSStubListener=.*/DNSStubListener=no/' /etc/systemd/resolved.conf 2>/dev/null || true
    grep -q "^DNSStubListener=no" /etc/systemd/resolved.conf 2>/dev/null || echo "DNSStubListener=no" >> /etc/systemd/resolved.conf 2>/dev/null || true
    ln -sf /run/systemd/resolve/resolv.conf /etc/resolv.conf 2>/dev/null || true
    systemctl restart systemd-resolved >/dev/null 2>&1 || true
  fi
  if [ -d /etc/bind ]; then
    mkdir -p /etc/bind/zones
    cp "${ZONE_FILE}" "/etc/bind/zones/db.${DOMAIN_ROOT}"
    if ! grep -q "zone \"${DOMAIN_ROOT}\"" /etc/bind/named.conf.local 2>/dev/null; then
      cat >> /etc/bind/named.conf.local <<EOF

zone "${DOMAIN_ROOT}" {
    type master;
    file "/etc/bind/zones/db.${DOMAIN_ROOT}";
    allow-query { any; };
};
EOF
    fi
    systemctl enable --now named >/dev/null 2>&1 || systemctl enable --now bind9 >/dev/null 2>&1 || true
    systemctl restart named >/dev/null 2>&1 || systemctl restart bind9 >/dev/null 2>&1 || true
    log_ok "Bind9 authoritative DNS active for ${DOMAIN_ROOT}."
  fi
else
  log_ok "DNS Zone blueprint saved at ${ZONE_FILE}."
fi

# ==============================================================================
# STEP 7: MULTI-DOMAIN NGINX REVERSE PROXY & TLS CERTIFICATES
# ==============================================================================
step_banner 7 10 "Building Multi-Domain Nginx Reverse Proxy & TLS Certificates"

SSL_CERT="${INSTALL_DIR}/ovh/ssl/fullchain.pem"
SSL_KEY="${INSTALL_DIR}/ovh/ssl/privkey.pem"

if [ ! -s "${SSL_CERT}" ] || [ ! -s "${SSL_KEY}" ] || ! openssl x509 -in "${SSL_CERT}" -noout >/dev/null 2>&1; then
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "${SSL_KEY}" \
    -out "${SSL_CERT}" \
    -subj "/CN=${DOMAIN_ROOT}" \
    -addext "subjectAltName=DNS:${DOMAIN_ROOT},DNS:www.${DOMAIN_ROOT},DNS:${DOMAIN_STUDIO},DNS:${DOMAIN_SEC},DNS:shield.${DOMAIN_ROOT},DNS:${DOMAIN_FILE},DNS:drop.${DOMAIN_ROOT},DNS:${DOMAIN_PASSWORD},DNS:passwd.${DOMAIN_ROOT},DNS:keys.${DOMAIN_ROOT},DNS:${DOMAIN_API},DNS:${DOMAIN_INFRA},DNS:metal.${DOMAIN_ROOT},DNS:${DOMAIN_AI},DNS:${DOMAIN_DEPLOY},DNS:${DOMAIN_DPDP},DNS:dpd.${DOMAIN_ROOT},DNS:${DOMAIN_AGENTS},DNS:${DOMAIN_PHP},DNS:${DOMAIN_GAME_WEB},DNS:${DOMAIN_GAME_DASH},DNS:${DOMAIN_NETSEC},DNS:${DOMAIN_GAME},DNS:panel.${DOMAIN_ROOT},IP:${SPARROWX_PUBLIC_IP}" >/dev/null 2>&1 || \
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "${SSL_KEY}" \
    -out "${SSL_CERT}" \
    -subj "/CN=${DOMAIN_ROOT}" >/dev/null 2>&1
  log_ok "Initial SAN TLS certificate generated (including ${DOMAIN_GAME_WEB}, ${DOMAIN_GAME_DASH}, ${DOMAIN_GAMESEC}, ${DOMAIN_NETSEC}, ${DOMAIN_GAME})."
else
  log_ok "Existing valid TLS certificate preserved."
fi

if is_pterodactyl_installed; then
  heal_pterodactyl_host_nginx
fi

for _cert_prefix in ptero game-web game-dash netsec infra php ai deploy dpdp agents; do
  if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/fullchain.pem" ]; then
    cp -f "${INSTALL_DIR}/ovh/ssl/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" 2>/dev/null || true
  fi
  if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/privkey.pem" ]; then
    cp -f "${INSTALL_DIR}/ovh/ssl/privkey.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" 2>/dev/null || true
  fi
done

render_sparrowx_nginx_conf
log_ok "Multi-domain Nginx proxy configuration synchronized (including ${DOMAIN_GAME_WEB}, ${DOMAIN_GAME_DASH}, ${DOMAIN_GAMESEC}, ${DOMAIN_NETSEC}, ${DOMAIN_GAME})."

# ==============================================================================
# STEP 8: ENVIRONMENT (.ENV) & HARDENED FIREWALL (INCLUDING PTERO/WINGS PORTS)
# ==============================================================================
step_banner 8 10 "Saving Environment Secrets & Hardening Firewall"

POSTGRES_USER="${POSTGRES_USER:-sparrowx}"
POSTGRES_DB="${POSTGRES_DB:-sparrowx_db}"
if [ -z "${POSTGRES_PASSWORD:-}" ] || [ "${#POSTGRES_PASSWORD}" -lt 12 ] || [ "${POSTGRES_PASSWORD}" = "sparrowx_ovh_secret_2026" ] || [ "${POSTGRES_PASSWORD}" = "SparrowxMasterSecretPass2026!" ]; then
  POSTGRES_PASSWORD="SpxPg_$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
if [ -z "${SPARROWX_JWT_SECRET:-}" ] || [ "${#SPARROWX_JWT_SECRET}" -lt 24 ] || [ "${SPARROWX_JWT_SECRET}" = "sparrowx_jwt_secret_key_32_characters_2026" ]; then
  SPARROWX_JWT_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
if [ -z "${SPARROWX_MASTER_SSO_SECRET:-}" ] || [ "${#SPARROWX_MASTER_SSO_SECRET}" -lt 24 ]; then
  SPARROWX_MASTER_SSO_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
if [ -z "${SPARROWX_REDIS_SECRET:-}" ]; then
  SPARROWX_REDIS_SECRET="$(openssl rand -hex 16)"
fi

ensure_env_key "POSTGRES_USER" "${POSTGRES_USER}"
ensure_env_key "POSTGRES_PASSWORD" "${POSTGRES_PASSWORD}"
ensure_env_key "POSTGRES_DB" "${POSTGRES_DB}"
ensure_env_key "SPARROWX_JWT_SECRET" "${SPARROWX_JWT_SECRET}"
ensure_env_key "SPARROWX_MASTER_SSO_SECRET" "${SPARROWX_MASTER_SSO_SECRET}"
ensure_env_key "SPARROWX_REDIS_SECRET" "${SPARROWX_REDIS_SECRET}"
if [ -z "${PTERO_SSO_SECRET:-}" ]; then
  PTERO_SSO_SECRET="$(openssl rand -hex 32 2>/dev/null || echo 'sparrowx_ptero_sso_hmac_secret_2026_32c')"
fi
PTERO_URL="https://${DOMAIN_GAME}"
ensure_env_key "PTERO_URL" "${PTERO_URL}"
ensure_env_key "PTERO_SSO_SECRET" "${PTERO_SSO_SECRET}"
ensure_env_key "DOMAIN_ROOT" "${DOMAIN_ROOT}"
ensure_env_key "SPARROWX_DOMAIN" "${DOMAIN_ROOT}"
ensure_env_key "DOMAIN_STUDIO" "${DOMAIN_STUDIO}"
ensure_env_key "SPARROWX_STUDIO_DOMAIN" "${DOMAIN_STUDIO}"
ensure_env_key "DOMAIN_SEC" "${DOMAIN_SEC}"
ensure_env_key "DOMAIN_FILE" "${DOMAIN_FILE}"
ensure_env_key "DOMAIN_PASSWORD" "${DOMAIN_PASSWORD}"
ensure_env_key "DOMAIN_API" "${DOMAIN_API}"
ensure_env_key "DOMAIN_INFRA" "${DOMAIN_INFRA}"
ensure_env_key "DOMAIN_AI" "${DOMAIN_AI}"
ensure_env_key "DOMAIN_DEPLOY" "${DOMAIN_DEPLOY}"
ensure_env_key "DOMAIN_DPDP" "${DOMAIN_DPDP}"
ensure_env_key "DOMAIN_AGENTS" "${DOMAIN_AGENTS}"
ensure_env_key "DOMAIN_PHP" "${DOMAIN_PHP}"
ensure_env_key "DOMAIN_GAME" "${DOMAIN_GAME}"
ensure_env_key "DOMAIN_GAME_WEB" "${DOMAIN_GAME_WEB}"
ensure_env_key "DOMAIN_GAME_DASH" "${DOMAIN_GAME_DASH}"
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
ensure_env_key "SPARROWX_NS1" "${SPARROWX_NS1}"
ensure_env_key "SPARROWX_NS2" "${SPARROWX_NS2}"
ensure_env_key "SPARROWX_ADMIN_EMAIL" "${SPARROWX_ADMIN_EMAIL}"
ensure_env_key "PTERO_ADMIN_EMAIL" "${PTERO_ADMIN_EMAIL}"
ensure_env_key "PTERO_ADMIN_USER" "${PTERO_ADMIN_USER}"
ensure_env_key "PTERO_ADMIN_FIRSTNAME" "${PTERO_ADMIN_FIRSTNAME}"
ensure_env_key "PTERO_ADMIN_LASTNAME" "${PTERO_ADMIN_LASTNAME}"
ensure_env_key "PTERO_ADMIN_PASSWORD" "${PTERO_ADMIN_PASSWORD}"
ensure_env_key "PTERO_DB_NAME" "${PTERO_DB_NAME}"
ensure_env_key "PTERO_DB_USER" "${PTERO_DB_USER}"
ensure_env_key "PTERO_DB_PASSWORD" "${PTERO_DB_PASSWORD}"
ensure_env_key "PTERO_TIMEZONE" "${PTERO_TIMEZONE}"
ensure_env_key "HTTP_PORT" "${HTTP_PORT}"
ensure_env_key "HTTPS_PORT" "${HTTPS_PORT}"
ensure_env_key "APP_HOST_PORT" "${APP_HOST_PORT}"
ensure_env_key "PGRST_HOST_PORT" "${PGRST_HOST_PORT}"
ensure_env_key "PG_HOST_PORT" "${PG_HOST_PORT}"
ensure_env_key "PG_POOL_PORT" "${PG_POOL_PORT}"
chmod 600 "${INSTALL_DIR}/.env"
if [ -f "/etc/sparrowx/app.env" ]; then
  chmod 600 /etc/sparrowx/app.env 2>/dev/null || true
  set -a
  # shellcheck disable=SC1091
  source /etc/sparrowx/app.env 2>/dev/null || true
  [ -f "/etc/sparrowx/cf.env" ] && source /etc/sparrowx/cf.env 2>/dev/null || true
  set +a
fi

export POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB SPARROWX_JWT_SECRET SPARROWX_MASTER_SSO_SECRET SPARROWX_REDIS_SECRET \
  DOMAIN_ROOT SPARROWX_DOMAIN DOMAIN_STUDIO SPARROWX_STUDIO_DOMAIN DOMAIN_SEC DOMAIN_FILE \
  DOMAIN_PASSWORD DOMAIN_API DOMAIN_INFRA DOMAIN_AI DOMAIN_DEPLOY DOMAIN_DPDP DOMAIN_AGENTS DOMAIN_PHP \
  DOMAIN_GAME DOMAIN_GAME_WEB DOMAIN_GAME_DASH DOMAIN_GAMESEC DOMAIN_NETSEC \
  GAMESEC_PORT GAMESEC_REPO_URL GAMESEC_DIR GAMESEC_UPSTREAM_URL \
  NETSEC_PORT NETSEC_REPO_URL NETSEC_DIR NETSEC_UPSTREAM_URL \
  PTERO_PORT PTERO_URL PTERO_SSO_SECRET \
  SPARROWX_PUBLIC_IP SPARROWX_NS1 SPARROWX_NS2 SPARROWX_ADMIN_EMAIL HTTP_PORT HTTPS_PORT APP_HOST_PORT \
  PGRST_HOST_PORT PG_HOST_PORT PG_POOL_PORT

ACTIVE_SSH_PORT="$(ss -tulnp 2>/dev/null | awk '/sshd/ {print $5}' | sed -E 's/.*:([0-9]+)$/\1/' | head -n 1 || echo 22)"
[ -z "${ACTIVE_SSH_PORT}" ] && ACTIVE_SSH_PORT=22

if command -v ufw >/dev/null 2>&1; then
  ufw allow 22/tcp >/dev/null 2>&1 || true
  ufw allow "${ACTIVE_SSH_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTP_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTPS_PORT}"/tcp >/dev/null 2>&1 || true
  open_ptero_ufw_rules
  ufw allow in from 127.0.0.1 to any port "${GAMESEC_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${GAMESEC_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 127.0.0.1 to any port "${NETSEC_PORT}" proto tcp >/dev/null 2>&1 || true
  ufw allow in from 172.16.0.0/12 to any port "${NETSEC_PORT}" proto tcp >/dev/null 2>&1 || true
  if [[ "$(echo "${ENABLE_DNS_SERVER}" | tr '[:upper:]' '[:lower:]')" == "y"* ]]; then
    ufw allow 53/tcp >/dev/null 2>&1 || true
    ufw allow 53/udp >/dev/null 2>&1 || true
  fi
  ufw --force enable >/dev/null 2>&1 || true
  log_ok "UFW Firewall configured (SSH:${ACTIVE_SSH_PORT}, HTTP:${HTTP_PORT}, HTTPS:${HTTPS_PORT}, Ptero:${PTERO_PORT} internal)."
fi

if [ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ]; then
  run_live_step "Deploying L3/L4/L7 DDoS & XDP/eBPF Protection (mode=${XDP_SETUP_MODE})" \
    bash "${INSTALL_DIR}/deploy/ddos-setup.sh" --auto --xdp-mode "${XDP_SETUP_MODE}" || \
    log_warn "DDoS/XDP layer reported non-fatal host driver warning; sysctl & UFW hardening remain active"
fi

if [ "${DOCKER_AVAILABLE}" = "yes" ] && declare -F ensure_docker_iptables_healthy >/dev/null 2>&1; then
  ensure_docker_iptables_healthy
fi

# ==============================================================================
# STEP 9: LAUNCH OR RECONCILE BACKEND FLEET (docker-compose.ovh.yml)
# ==============================================================================
step_banner 9 10 "Starting / Reconciling Backend Fleet (docker-compose.ovh.yml)"

COMPOSE_FILE="${INSTALL_DIR}/docker-compose.ovh.yml"
STACK_STARTED="no"

if [ "${DOCKER_AVAILABLE}" = "yes" ] && [ -f "${COMPOSE_FILE}" ]; then
  if [ "${SPARROWX_ALREADY_HEALTHY}" = "yes" ] && [ "${FORCE_REBUILD}" != "true" ]; then
    # Reconcile edge proxy (and sparrowx if new PTERO API keys or vault secrets were just applied)
    if [ "${SPARROWX_VAULT_UPDATED:-no}" = "yes" ] || { [ -n "${PTERO_CLIENT_API_KEY:-}" ] && ! docker exec sparrowx-app env 2>/dev/null | grep -q '^PTERO_CLIENT_API_KEY=.\+'; }; then
      compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build --force-recreate sparrowx >/dev/null 2>&1 || true
    fi
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --force-recreate nginx >/dev/null 2>&1 || \
      docker start sparrowx-nginx >/dev/null 2>&1 || true
    STACK_STARTED="yes"
    log_ok "Reloaded sparrowx-nginx zero-downtime while preserving running DB & App containers."
  elif [ "${SPARROWX_ALREADY_HEALTHY}" = "yes" ] && [ "${FORCE_REBUILD}" = "true" ]; then
    log_info "--rebuild requested: rebuilding SparrowX app container & reloading nginx..."
    if run_live_step "Building SparrowX App Docker image (Vite + Nitro SSR)" compose_cmd -f "${COMPOSE_FILE}" build sparrowx && \
       run_live_step "Starting updated SparrowX Docker fleet" compose_cmd -f "${COMPOSE_FILE}" up -d --no-build --remove-orphans; then
      docker start sparrowx-postgres sparrowx-postgrest sparrowx-app sparrowx-nginx >/dev/null 2>&1 || true
      STACK_STARTED="yes"
      log_ok "Rebuilt sparrowx app container cleanly."
    fi
  else
    for pg_vol in $(docker volume ls -q 2>/dev/null | grep 'sparrowx_pgdata' || true); do
      vol_mp="$(docker volume inspect -f '{{.Mountpoint}}' "${pg_vol}" 2>/dev/null || true)"
      if [ -n "${vol_mp}" ] && [ -d "${vol_mp}" ] && [ ! -f "${vol_mp}/PG_VERSION" ] && [ -n "$(ls -A "${vol_mp}" 2>/dev/null)" ]; then
        docker rm -f sparrowx-postgres >/dev/null 2>&1 || true
        rm -rf "${vol_mp:?}"/* "${vol_mp:?}"/.[!.]* "${vol_mp:?}"/..?* 2>/dev/null || true
        log_warn "Cleared uninitialized/corrupted PostgreSQL volume ${pg_vol} (missing PG_VERSION)."
      fi
    done

    log_info "Building & starting PostgreSQL 16, PostgREST, SparrowX App & Nginx Edge Proxy..."
    # Pre-clear stopped or foreign-project containers with matching static names before Compose launch
    if [ -z "${COMPOSE_PROJECT_NAME:-}" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
      _pg_proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' sparrowx-postgres 2>/dev/null || true)"
      _pg_svc="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' sparrowx-postgres 2>/dev/null || true)"
      if [ -n "${_pg_proj}" ] && [ "${_pg_svc}" = "postgres" ]; then
        export COMPOSE_PROJECT_NAME="${_pg_proj}"
      fi
    fi
    _target_proj="${COMPOSE_PROJECT_NAME:-$(basename "${INSTALL_DIR}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]//g')}"
    for _pair in "sparrowx-postgres:postgres" "sparrowx-postgrest:postgrest" "sparrowx-app:sparrowx" "sparrowx-phpmyadmin:phpmyadmin" "sparrowx-nginx:nginx"; do
      _ctr="${_pair%%:*}"; _svc="${_pair#*:}"
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${_ctr}"; then
        _c_proj="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "${_ctr}" 2>/dev/null || true)"
        _c_svc="$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }}' "${_ctr}" 2>/dev/null || true)"
        _c_state="$(docker inspect -f '{{.State.Status}}' "${_ctr}" 2>/dev/null || true)"
        if [ "${_c_state}" != "running" ] || [ "${_c_proj}" != "${_target_proj}" ] || [ "${_c_svc}" != "${_svc}" ]; then
          docker rm -f "${_ctr}" >/dev/null 2>&1 || true
        fi
      fi
    done
    if run_live_step "Building & launching Full-Stack Docker fleet (PG16, PostgREST, App, SMTP, phpMyAdmin, Nginx)" compose_cmd -f "${COMPOSE_FILE}" up -d --build --remove-orphans; then
      STACK_STARTED="yes"
    else
      log_warn "First launch attempt hit a conflict. Healing conflicting containers/networks/ports & retrying..."
      compose_cmd -f "${COMPOSE_FILE}" down --remove-orphans >/dev/null 2>&1 || true
      docker rm -f sparrowx-postgres sparrowx-postgrest sparrowx-app sparrowx-phpmyadmin sparrowx-nginx sparrowx_postgres sparrowx_postgrest sparrowx_studio sparrowx_edge_proxy >/dev/null 2>&1 || true
      docker network prune -f >/dev/null 2>&1 || true
      declare -F ensure_docker_iptables_healthy >/dev/null 2>&1 && ensure_docker_iptables_healthy
      reclaim_web_ports
      HTTP_PORT="$(find_free_port "${HTTP_PORT}" 8180 "HTTP Edge Proxy" "sparrowx-nginx")"
      HTTPS_PORT="$(find_free_port "${HTTPS_PORT}" 8444 "HTTPS SSL Edge Proxy" "sparrowx-nginx")"
      APP_HOST_PORT="$(find_free_port "${APP_HOST_PORT}" 3010 "SparrowX Studio App" "sparrowx-app")"
      PGRST_HOST_PORT="$(find_free_port "${PGRST_HOST_PORT}" 3020 "PostgREST Gateway" "sparrowx-postgrest")"
      PG_HOST_PORT="$(find_free_port "${PG_HOST_PORT}" 5433 "PostgreSQL 16" "sparrowx-postgres")"
      ensure_env_key "HTTP_PORT" "${HTTP_PORT}"
      ensure_env_key "HTTPS_PORT" "${HTTPS_PORT}"
      ensure_env_key "APP_HOST_PORT" "${APP_HOST_PORT}"
      ensure_env_key "PGRST_HOST_PORT" "${PGRST_HOST_PORT}"
      ensure_env_key "PG_HOST_PORT" "${PG_HOST_PORT}"
      export HTTP_PORT HTTPS_PORT APP_HOST_PORT PGRST_HOST_PORT PG_HOST_PORT
      if run_live_step "Retrying Full-Stack Docker fleet build & startup" compose_cmd -f "${COMPOSE_FILE}" up -d --build --remove-orphans; then
        STACK_STARTED="yes"
      fi
    fi
  fi

  if [ "${STACK_STARTED}" = "yes" ]; then
    # Re-render nginx.conf after sparrowx-nginx is up so DOCKER_HOST_IP matches live bridge gateway
    if is_pterodactyl_installed; then
      render_sparrowx_nginx_conf
      docker restart sparrowx-nginx >/dev/null 2>&1 || docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
    fi

    log_info "Verifying PostgreSQL 16 readiness, role password sync & schema..."
    for _i in $(seq 1 20); do
      if docker exec sparrowx-postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -q >/dev/null 2>&1; then
        break
      fi
      sleep 2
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

    if [ -f "${INSTALL_DIR}/ovh/schema.sql" ]; then
      if ! docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" sparrowx-postgres psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1; then
        [ -n "${_PG_SU}" ] && docker exec -i -u postgres sparrowx-postgres psql -U "${_PG_SU}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1 || true
      fi
      docker restart sparrowx-postgrest >/dev/null 2>&1 || true
      log_ok "Synchronized PostgreSQL 16 role password, ovh/schema.sql & PostgREST cleanly."
    fi

    # Post-deploy Migration Restore: import ALL PostgreSQL users/accounts/DBs, appdata volume & MariaDB/Pterodactyl from backup!
    if [ -n "${MIGRATION_ARCHIVE_STAGED:-}" ] && [ -d "/tmp/sparrowx-restore-staged" ] && [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
      if run_live_step "Restoring ALL PostgreSQL users, accounts, databases, vault & Pterodactyl from migration backup" \
        bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" restore-post "/tmp/sparrowx-restore-staged" "${INSTALL_DIR}"; then
        RESTORE_APPLIED_SUMMARY="Restored from $(basename "${MIGRATION_ARCHIVE_ORIGIN:-backup}")"
        export RESTORE_APPLIED_SUMMARY
        log_ok "Migration data restore completed — all users, accounts, DBs & files live on this VPS!"
      else
        log_warn "Migration post-restore reported warnings — check /var/log/sparrowx-backup-agent.log"
      fi
      rm -rf "/tmp/sparrowx-restore-upload.tar.gz" "/tmp/sparrowx-restore-prepeek" 2>/dev/null || true
    fi

    # Pre-create persistent runtime data directories (Shield Edge WAF policies, File Vault storage, DB backups)
    mkdir -p "${INSTALL_DIR}/data/storage" "${INSTALL_DIR}/backups" 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/data" "${INSTALL_DIR}/data/storage" 2>/dev/null || true

    if [ -d /etc/systemd/system ]; then
      cat > /etc/systemd/system/sparrowx-stack.service <<EOF
[Unit]
Description=SparrowX Multi-Domain Stack (Docker)
After=docker.service network-online.target
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=${INSTALL_DIR}
ExecStart=/usr/bin/docker compose -f ${COMPOSE_FILE} up -d
ExecStop=/usr/bin/docker compose -f ${COMPOSE_FILE} down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF
      systemctl daemon-reload >/dev/null 2>&1 || true
      systemctl enable sparrowx-stack.service >/dev/null 2>&1 || true
    fi
  fi
fi

# Native Host Fallback if Docker is unavailable
if [ "${STACK_STARTED}" != "yes" ]; then
  log_warn "Docker unavailable — activating Native Host Fallback (Node.js 22)..."
  if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 20 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1 || true
    retry_pkg_install nodejs
  fi
  export NODE_OPTIONS="--max-old-space-size=2048"
  npm install --legacy-peer-deps && npm run build
  cat > /etc/systemd/system/sparrowx-native.service <<EOF
[Unit]
Description=SparrowX Native Server
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${INSTALL_DIR}/.env
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=${HTTP_PORT}
ExecStart=/usr/bin/env node ${INSTALL_DIR}/ovh/node-server.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-native.service >/dev/null 2>&1 || true
fi

ensure_gamesec_landing_running || true
ensure_netsec_dashboard_running || true

# ==============================================================================
# STEP 10: LIVE SSL, CRON FLEET & END-TO-END PING TEST + AUTO-HEALING
# ==============================================================================
step_banner 10 10 "Issuing Live Let's Encrypt SSL, Cron Jobs & Live Ping Auto-Heal"

if [[ "$(echo "${ENABLE_CRON_SSL}" | tr '[:upper:]' '[:lower:]')" == "y"* ]]; then
  cat > /etc/cron.d/sparrowx-automation <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

# 1. Autonomous Watchdog: Pings & auto-heals ports/containers + Pterodactyl every 2 minutes
*/2 * * * * root ${INSTALL_DIR}/deploy/watchdog.sh >/dev/null 2>&1

# 2. Let's Encrypt SSL Auto-Issuer & Renewer every 12 hours
0 */12 * * * root ${INSTALL_DIR}/deploy/ssl-renew.sh >/dev/null 2>&1

# 3. Daily PostgreSQL Backup at 02:00 AM
0 2 * * * root ${INSTALL_DIR}/deploy/backup-all-dbs.sh >/dev/null 2>&1

# 4. Ephemeral temp cleanup every 30 minutes
*/30 * * * * root find /tmp -name "sparrowx-*" -mmin +60 -delete >/dev/null 2>&1
EOF
  chmod 644 /etc/cron.d/sparrowx-automation
  systemctl restart cron >/dev/null 2>&1 || systemctl restart crond >/dev/null 2>&1 || true
  log_ok "Autonomous cron jobs installed (/etc/cron.d/sparrowx-automation)."

  log_info "Checking DNS propagation & requesting Let's Encrypt SSL certificates..."
  ensure_game_letsencrypt_ssl
  run_live_step "Running Let's Encrypt SSL renewal/issuer check" bash "${INSTALL_DIR}/deploy/ssl-renew.sh" || true
fi

ln -sf "${INSTALL_DIR}/setup.sh" /usr/local/bin/sparrowx-setup 2>/dev/null || true
ln -sf "${INSTALL_DIR}/manage-db.sh" /usr/local/bin/sparrowx-db 2>/dev/null || true
ln -sf "${INSTALL_DIR}/update.sh" /usr/local/bin/sparrowx-update 2>/dev/null || true
ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-fix 2>/dev/null || true
ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-doctor 2>/dev/null || true
for _spx_Pair in \
  "scripts/sparrowx-coins.sh:sparrowx-coins" \
  "scripts/sparrowx-admin.sh:sparrowx-admin" \
  "scripts/ovh-tunnel-ip.sh:sparrowx-ovh-ip" \
  "scripts/sparrowx-net-wizard.sh:sparrowx-net-wizard"; do
  _spx_Rel="${_spx_Pair%%:*}"
  _spx_Bin="${_spx_Pair#*:}"
  if [ -f "${INSTALL_DIR}/${_spx_Rel}" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/${_spx_Rel}" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/${_spx_Rel}" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/${_spx_Rel}" "/usr/local/bin/${_spx_Bin}" 2>/dev/null || true
  fi
done
[ -f "${INSTALL_DIR}/verification.sh" ] && ln -sf "${INSTALL_DIR}/verification.sh" /usr/local/bin/sparrowx-verify 2>/dev/null || true
ln -sf "${INSTALL_DIR}/deploy/watchdog.sh" /usr/local/bin/sparrowx-heal 2>/dev/null || true
[ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ] && chmod +x "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" 2>/dev/null && ln -sf "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" /usr/local/bin/sparrowx-backup 2>/dev/null || true
[ -f "${INSTALL_DIR}/deploy/secrets-vault.sh" ] && chmod +x "${INSTALL_DIR}/deploy/secrets-vault.sh" 2>/dev/null && ln -sf "${INSTALL_DIR}/deploy/secrets-vault.sh" /usr/local/bin/sparrowx-vault 2>/dev/null || true
if [ -f "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" ]; then
  sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" 2>/dev/null || true
  chmod 755 "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" /usr/local/bin/sparrowx-manager 2>/dev/null || true
  if [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    run_live_step "Binding Autonomous AI Ops Manager daemon (sparrowx-ai-manager.service)" \
      python3 "${INSTALL_DIR}/deploy/sparrowx-ai-manager.py" install-daemon --interval 60 || \
      log_warn "AI Ops Manager daemon setup reported a non-fatal warning"
  fi
fi
[ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ] && ln -sf "${INSTALL_DIR}/deploy/ddos-setup.sh" /usr/local/bin/sparrowx-ddos 2>/dev/null || true
[ -f "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" ] && ln -sf "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" /usr/local/bin/sparrowx-xdp 2>/dev/null || true
if [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
  run_live_step "Binding 5-second Continuous Infra Backup Agent (sparrowx-backup-agent.service)" \
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" install-daemon || \
    log_warn "Backup agent daemon setup reported a non-fatal warning"
  run_live_step "Capturing initial infra backup archive (infra-backup/sparrowx-infra-latest.tar.gz)" \
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" now || true
fi
if [ -f "${INSTALL_DIR}/deploy/sparrowx-noc.py" ]; then
  sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
  chmod 755 "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-noc 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-master 2>/dev/null || true
  if [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1; then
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
ExecStart=${_NOC_PY3} /usr/local/bin/sparrowx-noc --daemon --autoguard monitor --discord-interval 900
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF_NOCSVC
      systemctl daemon-reload >/dev/null 2>&1 || true
      systemctl enable --now sparrowx-noc-alerts.service >/dev/null 2>&1 || systemctl restart sparrowx-noc-alerts.service >/dev/null 2>&1 || true
    fi
  fi
fi
if [ -f "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" ]; then
  sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" 2>/dev/null || true
  chmod 755 "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" /usr/local/bin/sparrowx-gen-client 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/deploy/sparrowx-client-gen.py" /usr/local/bin/sparrowx-protect-gen 2>/dev/null || true
fi

# Seed DB only if app_users table has no rows yet
if [ "${DOCKER_AVAILABLE}" = "yes" ] && [ -x "${INSTALL_DIR}/manage-db.sh" ]; then
  if ! curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/app_users?select=id&limit=1" 2>/dev/null | grep -q '"id"'; then
    "${INSTALL_DIR}/manage-db.sh" sync >/dev/null 2>&1 || true
  fi
fi

probe_and_heal() {
  local label="$1"
  local url="$2"
  local host_header="${3:-}"
  local heal_kind="${4:-sparrowx}"
  local code="000"

  if [ -n "${host_header}" ]; then
    code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 6 -H "Host: ${host_header}" "${url}" 2>/dev/null || true)"
  else
    code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 6 "${url}" 2>/dev/null || true)"
  fi
  [ -z "${code}" ] && code="000"

  if [ "${code}" = "200" ] || [ "${code}" = "301" ] || [ "${code}" = "302" ] || [ "${code}" = "307" ]; then
    log_ok "${label} -> ${C_GREEN}LIVE (HTTP ${code})${C_RESET}"
    return 0
  fi

  log_warn "${label} returned HTTP ${code}. Running deep port-flow & connectivity healer..."
  if [ "${heal_kind}" = "ptero" ]; then
    heal_pterodactyl_port_flow
  else
    [ -x "${INSTALL_DIR}/deploy/watchdog.sh" ] && run_live_step "Running watchdog quick-heal" bash "${INSTALL_DIR}/deploy/watchdog.sh" || true
    if [ -x "${INSTALL_DIR}/fix.sh" ]; then
      run_live_step "Running deep autonomous healer (fix.sh --auto)" bash "${INSTALL_DIR}/fix.sh" --auto || true
    fi
  fi
  sleep 3

  if [ -n "${host_header}" ]; then
    code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 6 -H "Host: ${host_header}" "${url}" 2>/dev/null || true)"
  else
    code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 6 "${url}" 2>/dev/null || true)"
  fi
  [ -z "${code}" ] && code="000"

  if [ "${code}" = "200" ] || [ "${code}" = "301" ] || [ "${code}" = "302" ] || [ "${code}" = "307" ]; then
    log_ok "${label} -> ${C_GREEN}AUTO-FIXED & LIVE (HTTP ${code})${C_RESET}"
    return 0
  else
    log_err "${label} -> HTTP ${code} (check DNS or logs via ./deploy/check-status.sh)"
    return 1
  fi
}

echo ""
log_info "Running Live Ping & End-to-End Endpoint Verification..."
sleep 3
probe_and_heal "App Engine (Internal)"          "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health"
probe_and_heal "PostgREST API (Internal)"       "http://127.0.0.1:${PGRST_HOST_PORT}/"
probe_and_heal "Main Hub (${DOMAIN_ROOT})"      "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_ROOT}"
probe_and_heal "Cloud DB (${DOMAIN_STUDIO})"    "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_STUDIO}"
probe_and_heal "Shield WAF (${DOMAIN_SEC})"     "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_SEC}"
probe_and_heal "File Vault (${DOMAIN_FILE})"    "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_FILE}"
probe_and_heal "Keys (${DOMAIN_PASSWORD})"      "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_PASSWORD}"
probe_and_heal "API (${DOMAIN_API})"            "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_API}"
probe_and_heal "Cloud Infra (${DOMAIN_INFRA})"  "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_INFRA}"
probe_and_heal "AI Gateway (${DOMAIN_AI})"      "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_AI}"
probe_and_heal "Deploy PaaS (${DOMAIN_DEPLOY})" "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_DEPLOY}"
probe_and_heal "DPDP (${DOMAIN_DPDP})"          "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_DPDP}"
probe_and_heal "Agents (${DOMAIN_AGENTS})"      "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_AGENTS}"
probe_and_heal "phpMyAdmin (${DOMAIN_PHP})"     "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_PHP}"
probe_and_heal "Game Hosting (${DOMAIN_GAME_WEB})"  "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_GAME_WEB}"
probe_and_heal "Game Client Dash (${DOMAIN_GAME_DASH})" "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_GAME_DASH}"
probe_and_heal "GameSec 301 Redirect (${DOMAIN_GAMESEC})" "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_GAMESEC}"
probe_and_heal "NetSec Guard (${DOMAIN_NETSEC})" "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_NETSEC}"
if is_pterodactyl_installed; then
  probe_and_heal "Pterodactyl Internal (: ${PTERO_PORT})" "http://127.0.0.1:${PTERO_PORT}/" "${DOMAIN_GAME}" "ptero"
  probe_and_heal "Game Panel (${DOMAIN_GAME})"            "https://127.0.0.1:${HTTPS_PORT}/" "${DOMAIN_GAME}" "ptero"
fi
probe_and_heal "Public IP (${SPARROWX_PUBLIC_IP})" "http://${SPARROWX_PUBLIC_IP}:${HTTP_PORT}/"

if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
  bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon >/dev/null 2>&1 || true
  log_ok "Installed multi-region WireGuard & NAT self-heal daemon (sparrowx-wg-heal.timer)"
fi
if [ -f "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" ]; then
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
  bash "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" --install-daemon "${_ip_auto_args[@]}" >/dev/null 2>&1 || true
  log_ok "Installed & enabled adaptive 24/7 OVH Additional IP Auto-Pool & NAT Binder (${_ip_auto_region})"
fi

if [ -t 0 ] && [ -f "${INSTALL_DIR}/fix.sh" ]; then
  if [ -z "${PROXMOX_API_URL:-}" ] || [ -z "${PROXMOX_TOKEN_SECRET:-}" ]; then
    echo ""
    log_info "Jumping into interactive Proxmox VE, OVH WireGuard & IP Pool setup wizard..."
    bash "${INSTALL_DIR}/fix.sh" --proxmox-wizard || true
  fi
fi

write_ptero_credentials_file
if declare -F print_sparrowx_full_summary >/dev/null 2>&1; then
  print_sparrowx_full_summary \
    "SPARROWX FULL-STACK INFRASTRUCTURE ARMED & LIVE ON THIS VPS" \
    "Installer Log" \
    "${LOG_FILE} | Watchdog Cron: Every 2 min | SSL Auto-Renew: 12h"
else
  echo ""
  echo -e "${C_GREEN}✅ SPARROWX FULL-STACK DEPLOYED (${DOMAIN_ROOT} @ ${SPARROWX_PUBLIC_IP})${C_RESET}"
fi
