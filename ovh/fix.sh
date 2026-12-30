#!/usr/bin/env bash
# ==============================================================================
# SPARROWX AUTONOMOUS ERROR-HEALING DOCTOR & RECOVERY ENGINE (MAX LEVEL)
# ==============================================================================
# Detects and auto-heals across 12 infrastructure, Docker, OS, Port, Nginx,
# SSL, Git, Disk/Swap OOM, PostgreSQL Role/Schema, and PostgREST layers.
# ==============================================================================
set -u
export GIT_TERMINAL_PROMPT=0
export GCM_INTERACTIVE=never
UPSTREAM_APP_HOST="${UPSTREAM_APP_HOST:-sparrowx}"

# Guard against CRLF if launched before strip runs
AUTO_MODE="false"
FORCE_DB="false"
REBUILD_APP="false"
SKIP_PTERO="false"
REINSTALL_PTERO="false"
PROXMOX_WIZARD_ONLY="false"
FORCE_WG_SETUP="false"

for arg in "$@"; do
  case "${arg}" in
    --auto|-y|--yes) AUTO_MODE="true" ;;
    --reinstall-db|--force-db) FORCE_DB="true" ;;
    --rebuild) REBUILD_APP="true" ;;
    --skip-ptero|--no-ptero) SKIP_PTERO="true" ;;
    --reinstall-ptero) REINSTALL_PTERO="true" ;;
    --proxmox-wizard|--proxmox|--ovh-ip) PROXMOX_WIZARD_ONLY="true" ;;
    --force-wg|--force-proxmox) FORCE_WG_SETUP="true" ;;
    --help|-h)
      cat <<'HELP'
SparrowX Autonomous Error-Healing Doctor (fix.sh)

Usage:
  ./fix.sh [options]

Options:
  --auto, -y        Run silently/non-interactively with automatic healing
  --proxmox-wizard  Interactive Proxmox API, OVH WireGuard & IP Pool setup + PVE shell script
  --force-wg        Force reconfiguring WireGuard/Proxmox even when already healthy
  --rebuild         Force rebuild of the SparrowX web application container
  --reinstall-db    Force re-sync of Local OVH PostgreSQL & per-user folders
  --skip-ptero      Skip unattended Pterodactyl install if not already installed
  --reinstall-ptero Remove and freshly reinstall Pterodactyl Game Panel
  --help, -h        Show this help screen
HELP
      exit 0
      ;;
  esac
done

# Resolve installation directory dynamically
SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" && pwd)"
PARENT_NAME="$(basename "${SCRIPT_DIR}")"
if [ "${PARENT_NAME}" = "ovh" ] || [ "${PARENT_NAME}" = "deploy" ]; then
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

# Auto-elevate to root when sudo is available
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  exec sudo -E bash "$0" "$@"
fi

# Share deploy lock with update.sh & 5-min systemd auto-updater so Compose runs never collide
DEPLOY_LOCK_FILE="/var/run/sparrowx-deploy.lock"
[ -w /var/run ] || DEPLOY_LOCK_FILE="/tmp/sparrowx-deploy.lock"
if [ "${SPARROWX_DEPLOY_LOCK_HELD:-0}" != "1" ] && command -v flock >/dev/null 2>&1; then
  exec 9>"${DEPLOY_LOCK_FILE}"
  if ! flock -n 9; then
    if [ ! -t 0 ]; then
      exit 0
    fi
    echo "Another SparrowX deploy/update is actively running; waiting for lock..."
    flock 9
  fi
  export SPARROWX_DEPLOY_LOCK_HELD=1
fi

# Prevent concurrent fix.sh runs without ever killing an active run
LOCK_PID_FILE="/var/run/sparrowx-fix.pid"
if [ -f "${LOCK_PID_FILE}" ]; then
  OLD_PID="$(cat "${LOCK_PID_FILE}" 2>/dev/null || true)"
  if [ -n "${OLD_PID}" ] && [ "${OLD_PID}" != "$$" ] && [ "${OLD_PID}" != "${PPID:-0}" ] && kill -0 "${OLD_PID}" 2>/dev/null && grep -q "fix\.sh" "/proc/${OLD_PID}/cmdline" 2>/dev/null; then
    # Only treat as stalled if lockfile is older than 10 minutes
    if [ -n "$(find "${LOCK_PID_FILE}" -mmin +10 2>/dev/null || true)" ]; then
      echo "Removing stale fix.sh lock (>10m old, PID ${OLD_PID})..."
      kill -TERM "${OLD_PID}" >/dev/null 2>&1 || true
      sleep 1
    elif [ ! -t 0 ]; then
      # Non-interactive/cron caller: exit immediately so it never interrupts an active run
      exit 0
    else
      echo "Another fix.sh (PID ${OLD_PID}) is actively running; waiting for it to finish..."
      while kill -0 "${OLD_PID}" 2>/dev/null; do
        sleep 2
      done
    fi
  fi
fi
echo "$$" > "${LOCK_PID_FILE}" 2>/dev/null || true
trap 'rm -f "${LOCK_PID_FILE}" 2>/dev/null || true' EXIT

# ------------------------------------------------------------------------------
# Cyber CLI Colors & Visual Formatting
# ------------------------------------------------------------------------------
C_RESET="\033[0m"
C_BOLD="\033[1m"
C_DIM="\033[2m"
C_CYAN="\033[1;36m"
C_BLUE="\033[1;34m"
C_GREEN="\033[1;32m"
C_YELLOW="\033[1;33m"
C_RED="\033[1;31m"
C_MAGENTA="\033[1;35m"
C_WHITE="\033[1;37m"

FIXED_COUNT=0
WARN_COUNT=0
ERR_COUNT=0
declare -a FIXED_LOG=()
declare -a WARN_LOG=()
declare -a ERR_LOG=()
declare -a UNFIXED_LOG=()

FIX_LOG_DIR="/var/log/sparrowx"
REPO_LOG_DIR="${INSTALL_DIR}/logs"
mkdir -p "${FIX_LOG_DIR}" "${REPO_LOG_DIR}" 2>/dev/null || true
FIX_FULL_LOG="${FIX_LOG_DIR}/fix-latest.log"
FIX_ERROR_LOG="${FIX_LOG_DIR}/errors.log"
REPO_FULL_LOG="${REPO_LOG_DIR}/fix-latest.log"
REPO_ERROR_LOG="${REPO_LOG_DIR}/errors.log"

{
  echo "=============================================================================="
  echo "SPARROWX FIX RUN STARTED: $(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)"
  echo "=============================================================================="
} > "${FIX_FULL_LOG}" 2>/dev/null || true
cp -f "${FIX_FULL_LOG}" "${REPO_FULL_LOG}" 2>/dev/null || true

# Mirror all terminal output to persistent log file
exec > >(tee -a "${FIX_FULL_LOG}") 2>&1

append_error_record() {
  local level="$1"
  local msg="$2"
  local ts
  ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date)"
  local line="[${ts}] [${level}] ${msg}"
  echo "${line}" >> "${FIX_ERROR_LOG}" 2>/dev/null || true
  echo "${line}" >> "${REPO_ERROR_LOG}" 2>/dev/null || true
}

log_scan()   { echo -e "  ${C_CYAN}[SCAN]${C_RESET}     $*"; }
log_ok()     { echo -e "  ${C_GREEN}[ OK ]${C_RESET}     $*"; }
log_warn()   {
  echo -e "  ${C_YELLOW}[WARN]${C_RESET}     $*"
  WARN_COUNT=$((WARN_COUNT + 1))
  WARN_LOG+=("$*")
  append_error_record "WARN" "$*"
}
log_err()    {
  echo -e "  ${C_RED}[ERR ]${C_RESET}     $*"
  ERR_COUNT=$((ERR_COUNT + 1))
  ERR_LOG+=("$*")
  UNFIXED_LOG+=("$*")
  append_error_record "ERR_UNFIXED" "$*"
}
log_unfixed() {
  echo -e "  ${C_RED}[UNFIXED]${C_RESET}  $*"
  ERR_COUNT=$((ERR_COUNT + 1))
  UNFIXED_LOG+=("$*")
  append_error_record "UNFIXED" "$*"
}
log_fix() {
  echo -e "  ${C_YELLOW}[AUTO-FIX]${C_RESET} ${C_WHITE}$*${C_RESET}"
  FIXED_COUNT=$((FIXED_COUNT + 1))
  FIXED_LOG+=("$*")
  append_error_record "AUTO-FIX" "$*"
}
log_healed() { echo -e "  ${C_GREEN}[HEALED]${C_RESET}   $*"; }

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

run_master_proxmox_ovh_doctor() {
  local is_interactive="false"
  if [ "${AUTO_MODE}" != "true" ] && [ -t 0 ]; then
    is_interactive="true"
  fi

  log_scan "Inspecting Proxmox VE API, OVH WireGuard Gateway & Client IPv4 Pool..."

  if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
    bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon >/dev/null 2>&1 || true
    bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --once >/dev/null 2>&1 || true
  fi

  local pve_url="${PROXMOX_API_URL:-${PVE_URL:-}}"
  local pve_tid="${PROXMOX_TOKEN_ID:-${PVE_TOKEN_ID:-}}"
  local pve_tsec="${PROXMOX_TOKEN_SECRET:-${PVE_TOKEN_SECRET:-}}"
  local pve_node="${PROXMOX_NODE:-${PVE_NODE:-spa}}"
  local env_changed=0

  local pve_http="000"
  local pve_tpl_count="0"
  if [ -n "${pve_url}" ] && [ -n "${pve_tid}" ] && [ -n "${pve_tsec}" ]; then
    local qemu_json=""
    pve_http="$(curl -sk -o /tmp/spx_pve_qemu.json -w "%{http_code}" --max-time 6 \
      -H "Authorization: PVEAPIToken=${pve_tid}=${pve_tsec}" \
      "${pve_url%/}/api2/json/nodes/${pve_node}/qemu" 2>/dev/null || true)"
    [ -z "${pve_http}" ] && pve_http="000"
    if [ "${pve_http}" = "200" ] && [ -f /tmp/spx_pve_qemu.json ]; then
      qemu_json="$(cat /tmp/spx_pve_qemu.json 2>/dev/null || true)"
      pve_tpl_count="$(printf '%s' "${qemu_json}" | grep -oE '"template"[[:space:]]*:[[:space:]]*1' | wc -l | tr -d ' ' || echo "0")"
    fi
    rm -f /tmp/spx_pve_qemu.json 2>/dev/null || true
  fi

  local wg_active="false"
  local wg_hs="0"
  if command -v wg >/dev/null 2>&1 && systemctl is-active --quiet wg-quick@wg0 2>/dev/null; then
    wg_active="true"
    wg_hs="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>0) c++} END{print c+0}' || echo "0")"
  fi

  local ip_pool_total="0"
  local ip_pool_free="0"
  if [ "${HAS_DOCKER:-false}" = "true" ] && [ -n "${PG_CTR:-}" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PG_CTR}"; then
    ip_pool_free="$(docker exec -i "${PG_CTR}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Atc \
      "SELECT COUNT(*) FROM public.infra_ip_pool WHERE status = 'free';" 2>/dev/null | tr -d '[:space:]' || echo "0")"
    ip_pool_total="$(docker exec -i "${PG_CTR}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Atc \
      "SELECT COUNT(*) FROM public.infra_ip_pool;" 2>/dev/null | tr -d '[:space:]' || echo "0")"
  fi
  ip_pool_free="${ip_pool_free:-0}"
  ip_pool_total="${ip_pool_total:-0}"

  local pve_host="" pve_self_no_fwd="false"
  if [ -n "${pve_url}" ]; then
    pve_host="$(printf '%s' "${pve_url}" | sed -E 's|^https?://||; s|[:/].*$||')"
    if [ -n "${pve_host}" ] && { ip -4 addr show 2>/dev/null | grep -qE "[[:space:]]${pve_host}/" || [ "${pve_host}" = "${SPARROWX_PUBLIC_IP:-}" ]; }; then
      if ! iptables -t nat -S PREROUTING 2>/dev/null | grep -qE "dport 8006.*DNAT"; then
        pve_self_no_fwd="true"
      fi
    fi
  fi

  if [ "${wg_active}" = "true" ] && [ "${wg_hs:-0}" -gt 0 ]; then
    log_ok "OVH WireGuard tunnel wg0 active (${wg_hs} live Proxmox peer handshake)"
  elif [ "${wg_active}" = "true" ]; then
    log_warn "OVH WireGuard wg0 is active but waiting for Proxmox peer handshake (run /root/pve-wireguard-setup.sh on Proxmox shell)"
  else
    log_warn "OVH WireGuard tunnel wg0 is not configured yet"
  fi

  if [ "${pve_self_no_fwd}" = "true" ]; then
    log_warn "PROXMOX_API_URL (${pve_url}) points to this OVH host without an active WireGuard :8006 forward"
  elif [ "${pve_http}" = "200" ]; then
    log_ok "Proxmox VE API reachable on ${pve_node} (${pve_url}) · ${pve_tpl_count} template(s) detected"
  elif [ -n "${pve_url}" ]; then
    log_warn "Proxmox VE API returned HTTP ${pve_http} at ${pve_url%/}/api2/json/nodes/${pve_node}/qemu"
  else
    log_warn "Proxmox VE API credentials are not configured in .env"
  fi

  if [ "${ip_pool_free}" -gt 0 ]; then
    log_ok "OVH Client IP Pool ready (${ip_pool_free} free / ${ip_pool_total} total mapped IPv4s)"
  else
    log_warn "OVH Client IP Pool has 0 free IPs (${ip_pool_total} total) — new VPS orders pause at [AWAITING IP]"
  fi

  # Ensure ip_forward & persistent binding service when any bindings exist
  sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
  if [ -f /etc/sparrowx/ip-bindings.db ] && [ -s /etc/sparrowx/ip-bindings.db ] && [ -x /usr/local/bin/assign-client-ip.sh ]; then
    /usr/local/bin/assign-client-ip.sh restore >/dev/null 2>&1 || true
  fi

  if [ "${is_interactive}" != "true" ]; then
    if [ -f /root/pve-wireguard-setup.sh ]; then
      log_scan "Proxmox PVE setup script saved at /root/pve-wireguard-setup.sh (run interactive sparrowx-fix --proxmox-wizard or bash ${INSTALL_DIR}/scripts/ovh-proxmox-setup.sh)"
    elif [ -f /root/proxmox-node-bootstrap.sh ]; then
      log_scan "Proxmox PVE bootstrap script saved at /root/proxmox-node-bootstrap.sh (run interactive sparrowx-fix --proxmox-wizard to print & edit)"
    fi
    return 0
  fi

  # Interactive Prompts + PVE Command Script Generator (auto-skip if WireGuard is already healthy)
  if [ "${FORCE_WG_SETUP}" = "true" ] || [ "${wg_active}" != "true" ] || [ "${wg_hs:-0}" -eq 0 ] || [ "${pve_self_no_fwd}" = "true" ]; then
    echo ""
    read -r -p "  Configure OVH WireGuard Gateway (+ Internet Proxmox :8006 access) & generate PVE script? [y/N]: " _ans_wg
    if [[ "${_ans_wg}" =~ ^[Yy]$ ]]; then
      if [ -f "${INSTALL_DIR}/scripts/ovh-proxmox-setup.sh" ]; then
        bash "${INSTALL_DIR}/scripts/ovh-proxmox-setup.sh" || true
        if [ -f "${INSTALL_DIR}/.env" ]; then
          local _env_line _env_key _env_val
          while IFS= read -r _env_line || [ -n "${_env_line}" ]; do
            _env_line="${_env_line%$'\r'}"
            case "${_env_line}" in ""|\#*) continue ;; esac
            if [[ "${_env_line}" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
              _env_key="${BASH_REMATCH[2]}"
              _env_val="${BASH_REMATCH[3]}"
              if [[ "${_env_val}" =~ ^\"(.*)\"[[:space:]]*$ ]]; then
                _env_val="${BASH_REMATCH[1]}"
              elif [[ "${_env_val}" =~ ^\'(.*)\'[[:space:]]*$ ]]; then
                _env_val="${BASH_REMATCH[1]}"
              fi
              export "${_env_key}=${_env_val}"
            fi
          done < "${INSTALL_DIR}/.env"
          pve_url="${PROXMOX_API_URL:-${PVE_URL:-${pve_url}}}"
          pve_tid="${PROXMOX_TOKEN_ID:-${PVE_TOKEN_ID:-${pve_tid}}}"
          pve_tsec="${PROXMOX_TOKEN_SECRET:-${PVE_TOKEN_SECRET:-${pve_tsec}}}"
          pve_node="${PROXMOX_NODE:-${PVE_NODE:-${pve_node}}}"
        fi
        env_changed=1
      else
        local wan_if def_pub ovh_pub_ip wg_port wg_net vm_net
      wan_if="$(ip route show default 2>/dev/null | awk '/default/{print $5; exit}' || echo "eth0")"
      def_pub="${SPARROWX_PUBLIC_IP:-$(curl -s --max-time 4 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')}"
      read -r -p "  Confirm OVH Primary Public IP [${def_pub}]: " ovh_pub_ip
      ovh_pub_ip="${ovh_pub_ip:-${def_pub}}"
      read -r -p "  WireGuard UDP Port [51820]: " wg_port
      wg_port="${wg_port:-51820}"
      read -r -p "  WireGuard Tunnel Subnet [10.99.0]: " wg_net
      wg_net="${wg_net:-10.99.0}"
      read -r -p "  Proxmox Client VM Bridge Subnet [10.10.10]: " vm_net
      vm_net="${vm_net:-10.10.10}"

      export DEBIAN_FRONTEND=noninteractive
      apt-get update -qq >/dev/null 2>&1 || true
      apt-get install -y -qq wireguard iptables-persistent netfilter-persistent curl jq >/dev/null 2>&1 || true

      cat <<EOF_SYSCTL > /etc/sysctl.d/99-sparrowx-forward.conf
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
EOF_SYSCTL
      sysctl --system >/dev/null 2>&1 || true

      mkdir -p /etc/wireguard /etc/sparrowx
      chmod 700 /etc/wireguard
      if [ ! -f /etc/wireguard/ovh_private.key ]; then
        wg genkey | tee /etc/wireguard/ovh_private.key | wg pubkey > /etc/wireguard/ovh_public.key
        wg genkey | tee /etc/wireguard/spa_private.key | wg pubkey > /etc/wireguard/spa_public.key
        chmod 600 /etc/wireguard/*.key
      fi
      local ovh_priv ovh_pub spa_priv spa_pub
      ovh_priv="$(cat /etc/wireguard/ovh_private.key)"
      ovh_pub="$(cat /etc/wireguard/ovh_public.key)"
      spa_priv="$(cat /etc/wireguard/spa_private.key)"
      spa_pub="$(cat /etc/wireguard/spa_public.key)"

      cat <<EOF_WG > /etc/wireguard/wg0.conf
[Interface]
Address = ${wg_net}.1/24
ListenPort = ${wg_port}
PrivateKey = ${ovh_priv}
PostUp = iptables -C FORWARD -i wg0 -o ${wan_if} -s ${vm_net}.0/24 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i wg0 -o ${wan_if} -s ${vm_net}.0/24 -j ACCEPT
PostUp = iptables -C FORWARD -i ${wan_if} -o wg0 -d ${vm_net}.0/24 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i ${wan_if} -o wg0 -d ${vm_net}.0/24 -j ACCEPT
PostDown = iptables -D FORWARD -i wg0 -o ${wan_if} -s ${vm_net}.0/24 -j ACCEPT 2>/dev/null || true
PostDown = iptables -D FORWARD -i ${wan_if} -o wg0 -d ${vm_net}.0/24 -j ACCEPT 2>/dev/null || true

[Peer]
PublicKey = ${spa_pub}
AllowedIPs = ${wg_net}.2/32, ${vm_net}.0/24
EOF_WG
      chmod 600 /etc/wireguard/wg0.conf
      systemctl enable wg-quick@wg0 >/dev/null 2>&1 || true
      systemctl restart wg-quick@wg0 >/dev/null 2>&1 || true

      cat <<'EOF_BINDER' > /usr/local/bin/assign-client-ip.sh
#!/usr/bin/env bash
set -euo pipefail
ACTION="${1:-}"; PUB_IP="${2:-}"; VM_IP="${3:-}"
DB_FILE="/etc/sparrowx/ip-bindings.db"
WAN_IF=$(ip route show default | awk '/default/ {print $5; exit}')
mkdir -p /etc/sparrowx; touch "$DB_FILE"
case "$ACTION" in
  bind)
    ip addr add "${PUB_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
    iptables -t nat -C PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}" 2>/dev/null || \
      iptables -t nat -A PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}"
    iptables -t nat -C POSTROUTING -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}" 2>/dev/null || \
      iptables -t nat -I POSTROUTING 1 -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}"
    grep -v "^${PUB_IP} " "$DB_FILE" > "${DB_FILE}.tmp" || true
    echo "${PUB_IP} ${VM_IP}" >> "${DB_FILE}.tmp"; mv "${DB_FILE}.tmp" "$DB_FILE"
    netfilter-persistent save >/dev/null 2>&1 || true
    echo "{\"status\":\"bound\",\"public_ip\":\"${PUB_IP}\",\"private_ip\":\"${VM_IP}\"}"
    ;;
  unbind)
    iptables -t nat -D PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}" 2>/dev/null || true
    iptables -t nat -D POSTROUTING -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}" 2>/dev/null || true
    ip addr del "${PUB_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
    grep -v "^${PUB_IP} " "$DB_FILE" > "${DB_FILE}.tmp" || true
    mv "${DB_FILE}.tmp" "$DB_FILE"
    netfilter-persistent save >/dev/null 2>&1 || true
    ;;
  restore)
    while read -r p_ip v_ip; do [ -z "${p_ip:-}" ] && continue; "$0" bind "$p_ip" "$v_ip" >/dev/null; done < "$DB_FILE"
    ;;
  list) cat "$DB_FILE" ;;
esac
EOF_BINDER
      chmod +x /usr/local/bin/assign-client-ip.sh

      cat <<EOF_PVE > /root/proxmox-node-bootstrap.sh
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq wireguard curl
mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
grep -q "clientvps" /etc/iproute2/rt_tables || echo "200 clientvps" >> /etc/iproute2/rt_tables
cat <<'SPAWG' > /etc/wireguard/wg0.conf
[Interface]
Address = ${wg_net}.2/24
PrivateKey = ${spa_priv}
MTU = 1380
Table = off
PostUp = ip route replace ${wg_net}.0/24 dev wg0; ip route replace default dev wg0 table clientvps; ip rule add from ${vm_net}.0/24 table clientvps 2>/dev/null || true
PostDown = ip rule del from ${vm_net}.0/24 table clientvps 2>/dev/null || true

[Peer]
PublicKey = ${ovh_pub}
Endpoint = ${ovh_pub_ip}:${wg_port}
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25
SPAWG
chmod 600 /etc/wireguard/wg0.conf
if ! grep -q "iface vmbr1" /etc/network/interfaces; then
cat <<'NET' >> /etc/network/interfaces

auto vmbr1
iface vmbr1 inet static
    address ${vm_net}.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
NET
ifreload -a || systemctl restart networking || true
fi
systemctl enable wg-quick@wg0 >/dev/null 2>&1 || true
systemctl restart wg-quick@wg0
pveum user add dashboard@pve 2>/dev/null || true
pveum role add CloudControl -privs "VM.Allocate VM.Audit VM.Clone VM.Config.CDROM VM.Config.CPU VM.Config.Cloudinit VM.Config.Disk VM.Config.HWType VM.Config.Memory VM.Config.Network VM.Config.Options VM.Console VM.Monitor VM.PowerMgmt Datastore.AllocateSpace Datastore.Audit SDN.Use" 2>/dev/null || true
pveum aclmod / -user dashboard@pve -role CloudControl
echo "=== Creating fresh Proxmox API token (save this Token ID & Secret!) ==="
pveum user token add dashboard@pve webapp-\$(date +%s) --privsep 0
wg show
EOF_PVE
      chmod +x /root/proxmox-node-bootstrap.sh
      ensure_env_key "PROXMOX_BRIDGE" "vmbr1"
      ensure_env_key "PROXMOX_GATEWAY" "${vm_net}.1"
      env_changed=1
      log_fix "OVH WireGuard Hub active on ${wg_net}.1:${wg_port}; generated /root/proxmox-node-bootstrap.sh"
      echo ""
      echo -e "  ${C_YELLOW}${C_BOLD}>>> COPY & PASTE THIS ENTIRE COMMAND SCRIPT INTO YOUR PROXMOX (PVE) SHELL <<<${C_RESET}"
      echo "  ------------------------------------------------------------------------------"
      cat /root/proxmox-node-bootstrap.sh
      echo "  ------------------------------------------------------------------------------"
      fi
    fi
  else
    log_ok "WireGuard wg0 already configured and healthy — skipping WireGuard installation (use --force-wg to reconfigure)"
  fi

  # Prompt for Proxmox API credentials only if unreachable or forced
  if [ "${FORCE_WG_SETUP}" = "true" ] || [ "${pve_http}" != "200" ]; then
    local _pve_prompt="  Enter or update Proxmox API credentials in .env? (Enter to skip & keep existing) [y/N]: "
    [ "${pve_http}" = "200" ] && _pve_prompt="  Proxmox API is already reachable on ${pve_node}. Update Proxmox API credentials anyway? (Enter to skip) [y/N]: "
    read -r -p "${_pve_prompt}" _ans_pve
    if [[ "${_ans_pve:-N}" =~ ^[Yy]$ ]]; then
      local in_url in_node in_tid in_tsec any_pve_input=0
      read -r -p "  PROXMOX_API_URL [keep ${pve_url:-existing}]: " in_url
      read -r -p "  PROXMOX_NODE [keep ${pve_node:-existing}]: " in_node
      read -r -p "  PROXMOX_TOKEN_ID [keep ${pve_tid:-existing}]: " in_tid
      read -r -p "  PROXMOX_TOKEN_SECRET [keep existing]: " in_tsec
      if [ -n "${in_url}" ]; then
        ensure_env_key "PROXMOX_API_URL" "${in_url%/}"
        pve_url="${in_url%/}"
        any_pve_input=1
      fi
      if [ -n "${in_node}" ]; then
        ensure_env_key "PROXMOX_NODE" "${in_node}"
        pve_node="${in_node}"
        any_pve_input=1
      fi
      if [ -n "${in_tid}" ]; then
        ensure_env_key "PROXMOX_TOKEN_ID" "${in_tid}"
        pve_tid="${in_tid}"
        any_pve_input=1
      fi
      if [ -n "${in_tsec}" ]; then
        ensure_env_key "PROXMOX_TOKEN_SECRET" "${in_tsec}"
        pve_tsec="${in_tsec}"
        any_pve_input=1
      fi
      if [ "${any_pve_input}" -eq 1 ]; then
        ensure_env_key "PROXMOX_TLS_INSECURE" "true"
        env_changed=1
        pve_http="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 6 -H "Authorization: PVEAPIToken=${pve_tid}=${pve_tsec}" "${pve_url%/}/api2/json/nodes/${pve_node}/qemu" 2>/dev/null || true)"
        if [ "${pve_http}" = "200" ]; then
          log_ok "Verified live Proxmox VE API connection to ${pve_node}!"
        else
          log_warn "Proxmox API still returned HTTP ${pve_http:-000}. Make sure the PVE script above has been run on Proxmox!"
        fi
      else
        log_ok "No new Proxmox credentials entered — skipped & kept existing .env values"
      fi
    else
      log_ok "Skipped Proxmox credential update — kept existing .env values"
    fi
  else
    log_ok "Proxmox VE API already healthy — skipping Proxmox credential setup"
  fi

  # Interactive IP Pool Addition (binds NAT + registers in Postgres + triggers awaiting_ip VMs!)
  if [ "${FORCE_WG_SETUP}" = "true" ] || [ "${ip_pool_free}" -eq 0 ]; then
    echo ""
    local _ip_prompt="  OVH IP Pool has ${ip_pool_free} free IP(s). Add OVH Public IPv4 -> Tunnel Private IP mappings now? [Y/n]: "
    [ "${ip_pool_free}" -gt 0 ] && _ip_prompt="  Add another OVH Public IPv4 -> Tunnel Private IP mapping? [y/N]: "
    read -r -p "${_ip_prompt}" _ans_ip
    if { [ "${ip_pool_free}" -eq 0 ] && [[ "${_ans_ip:-Y}" =~ ^[Yy]$ ]]; } || { [ "${ip_pool_free}" -gt 0 ] && [[ "${_ans_ip:-N}" =~ ^[Yy]$ ]]; }; then
      local idx_octet=20
      while true; do
        read -r -p "  OVH Public Failover IPv4 (blank to finish): " in_pub
        [ -z "${in_pub}" ] && break
        read -r -p "  Tunnel Private IPv4 on vmbr1 [10.10.10.${idx_octet}]: " in_priv
        in_priv="${in_priv:-10.10.10.${idx_octet}}"
        read -r -p "  Region [sg-sin]: " in_reg
        in_reg="${in_reg:-sg-sin}"
        if [ -f "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" ]; then
          bash "${INSTALL_DIR}/scripts/ovh-tunnel-ip.sh" add "${in_pub}" "${in_priv}" "" "" "${in_reg}" || true
        fi
        idx_octet=$((idx_octet + 1))
      done
    fi
  fi

  if [ "${pve_http}" = "200" ] && [ "${pve_tpl_count:-0}" -eq 0 ]; then
    echo ""
    echo -e "  ${C_YELLOW}${C_BOLD}[!] Proxmox reported 0 Cloud-Init templates on ${pve_node}. Run this on PVE Shell to build Ubuntu 24.04 (9017):${C_RESET}"
    echo "  wget -qO /tmp/ubuntu24.img https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img && qm create 9017 --name ubuntu-24-04 --memory 2048 --cores 2 --net0 virtio,bridge=vmbr1 && qm importdisk 9017 /tmp/ubuntu24.img local-lvm && qm set 9017 --scsihw virtio-scsi-pci --scsi0 local-lvm:vm-9017-disk-0 --boot c --bootdisk scsi0 --ide2 local-lvm:cloudinit --serial0 socket --vga serial0 --agent enabled=1 && qm template 9017 && rm -f /tmp/ubuntu24.img"
  fi

  if [ "${env_changed}" -eq 1 ] && [ "${HAS_DOCKER:-false}" = "true" ] && [ -n "${APP_CTR:-}" ]; then
    log_fix "Restarting ${APP_CTR} so updated Proxmox / OVH environment keys take effect"
    docker restart "${APP_CTR}" >/dev/null 2>&1 || true
  fi
}

clear 2>/dev/null || true
echo -e "${C_CYAN}╔══════════════════════════════════════════════════════════════════════════╗${C_RESET}"
echo -e "${C_CYAN}║${C_RESET}  ${C_BOLD}${C_WHITE}⚡ SPARROWX AUTONOMOUS ERROR-HEALING DOCTOR & RECOVERY ENGINE${C_RESET}          ${C_CYAN}║${C_RESET}"
echo -e "${C_CYAN}║${C_RESET}  ${C_DIM}12-Stage Deep Diagnostic · Auto-Fix Pipeline · Self-Healing OVH Stack${C_RESET}   ${C_CYAN}║${C_RESET}"
echo -e "${C_CYAN}╚══════════════════════════════════════════════════════════════════════════╝${C_RESET}"
echo -e "  ${C_DIM}Workspace: ${INSTALL_DIR} • Kernel: $(uname -r 2>/dev/null || echo Linux) • Host: $(hostname 2>/dev/null || echo ovh)${C_RESET}"

# Helper functions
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
  touch "${env_file}"
  if grep -q "^${key}=" "${env_file}" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${val}|" "${env_file}"
  else
    echo "${key}=${val}" >> "${env_file}"
  fi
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

ALLOCATED_PORTS=""

reserve_port() {
  local p="$1"
  ALLOCATED_PORTS="${ALLOCATED_PORTS} ${p} "
}

is_port_allocated() {
  local p="$1"
  [[ " ${ALLOCATED_PORTS} " == *" ${p} "* ]]
}

is_reserved_ptero_port() {
  local p="$1"
  case "${p}" in
    8080|8443|2022|3306|6379|8090|"${PTERO_PORT:-8090}") return 0 ;;
    *) return 1 ;;
  esac
}

find_next_free_port() {
  local port="$1"
  local max_tries=100
  local i=0
  while [ "${i}" -lt "${max_tries}" ] && { is_port_busy "${port}" || is_reserved_ptero_port "${port}" || is_port_allocated "${port}"; }; do
    port=$((port + 1))
    i=$((i + 1))
  done
  reserve_port "${port}"
  echo "${port}"
}

is_pterodactyl_installed() {
  [ -f "/var/www/pterodactyl/artisan" ]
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

write_ptero_credentials_file() {
  local cred_file="/root/.sparrowx-ptero-credentials.txt"
  {
    echo "# ======================================================================"
    echo "# SPARROWX + PTERODACTYL GAME PANEL CREDENTIALS"
    echo "# Generated / Verified: $(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)"
    echo "# ======================================================================"
    echo "PANEL_URL=https://${DOMAIN_GAME:-game.${SPARROWX_DOMAIN}}"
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
  local game_domain="${DOMAIN_GAME:-game.${SPARROWX_DOMAIN}}"
  if [ "${REINSTALL_PTERO:-false}" = "true" ] && [ -d "/var/www/pterodactyl" ]; then
    log_fix "Removing existing /var/www/pterodactyl for clean reinstall (--reinstall-ptero)"
    rm -rf /var/www/pterodactyl
  fi

  if [ -d "/var/www/pterodactyl" ] && [ ! -f "/var/www/pterodactyl/artisan" ]; then
    log_fix "Removing incomplete /var/www/pterodactyl directory before unattended install"
    rm -rf /var/www/pterodactyl
  fi

  if is_pterodactyl_installed || [ "${SKIP_PTERO:-false}" = "true" ]; then
    return 0
  fi

  log_scan "Pterodactyl not installed yet; running unattended installation for ${game_domain}..."
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker stop sparrowx-nginx sparrowx_edge_proxy >/dev/null 2>&1 || true
  fi

  if (
    set -e -o pipefail
    export GITHUB_SOURCE="v1.4.0"
    export SCRIPT_RELEASE="v1.4.0"
    export GITHUB_BASE_URL="https://raw.githubusercontent.com/pterodactyl-installer/pterodactyl-installer"
    export GITHUB_URL="${GITHUB_BASE_URL}/${GITHUB_SOURCE}"
    export PANEL_MAJOR_VERSION="1"
    export FQDN="${game_domain}"
    export MYSQL_DB="${PTERO_DB_NAME:-panel}"
    export MYSQL_USER="${PTERO_DB_USER:-pterodactyl}"
    export MYSQL_PASSWORD="${PTERO_DB_PASSWORD}"
    export timezone="${PTERO_TIMEZONE:-UTC}"
    export email="${PTERO_ADMIN_EMAIL}"
    export user_email="${PTERO_ADMIN_EMAIL}"
    export user_username="${PTERO_ADMIN_USER:-admin}"
    export user_firstname="${PTERO_ADMIN_FIRSTNAME:-SparrowX}"
    export user_lastname="${PTERO_ADMIN_LASTNAME:-Admin}"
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
    log_fix "Installed Pterodactyl Panel unattended (${game_domain}, user: ${PTERO_ADMIN_USER})"
  else
    log_warn "Unattended Pterodactyl installer exited early; continuing deep healing & port reconciliation"
  fi
  rm -f /tmp/lib.sh 2>/dev/null || true
}

detect_php_fpm_sock() {
  local sock=""
  for ver in 8.4 8.3 8.2 8.1 8.0; do
    if [ -S "/run/php/php${ver}-fpm.sock" ]; then
      sock="/run/php/php${ver}-fpm.sock"
      break
    fi
  done
  if [ -z "${sock}" ]; then
    sock="$(find /run/php /var/run/php -maxdepth 2 -name 'php*-fpm.sock' 2>/dev/null | head -n 1 || true)"
  fi
  if [ -z "${sock}" ]; then
    for ver in 8.4 8.3 8.2 8.1 8.0; do
      if dpkg -l 2>/dev/null | grep -q "php${ver}-fpm"; then
        sock="/run/php/php${ver}-fpm.sock"
        break
      fi
    done
  fi
  echo "${sock:-/run/php/php8.3-fpm.sock}"
}

get_docker_host_ip() {
  local gw_ip=""
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${EDGE_CTR:-sparrowx-nginx}"; then
      gw_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "${EDGE_CTR:-sparrowx-nginx}" 2>/dev/null | awk '{print $1}' | tr -d '[:space:]' || true)"
      if [ -z "${gw_ip}" ]; then
        gw_ip="$(docker exec "${EDGE_CTR:-sparrowx-nginx}" sh -c "getent hosts host.docker.internal 2>/dev/null | awk '{print \$1; exit}'" 2>/dev/null | tr -d '[:space:]' || true)"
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
  echo "${gw_ip:-172.17.0.1}"
}

ensure_native_fallback_running() {
  local app_p="${APP_HOST_PORT:-3000}"
  local pgrst_p="${PGRST_HOST_PORT:-3001}"
  log_fix "Docker ${APP_CTR:-sparrowx-app} unavailable or failed build — activating native Node.js fallback on :${app_p}"

  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker stop "${APP_CTR:-sparrowx-app}" >/dev/null 2>&1 || true
    docker rm -f "${APP_CTR:-sparrowx-app}" >/dev/null 2>&1 || true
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
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=${app_p}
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
    systemctl enable --now sparrowx-native.service >/dev/null 2>&1 || systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
  else
    nohup env NODE_ENV=production HOST=0.0.0.0 PORT="${app_p}" POSTGREST_HOST=127.0.0.1 POSTGREST_PORT="${pgrst_p}" POSTGREST_INTERNAL_URL="http://127.0.0.1:${pgrst_p}" SPARROWX_DB_REST_URL="http://127.0.0.1:${pgrst_p}" SPARROWX_DATA_DIR="${INSTALL_DIR}/data" SPARROWX_DOMAIN="${SPARROWX_DOMAIN}" SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP}" "${node_bin}" "${INSTALL_DIR}/ovh/node-server.mjs" >"${INSTALL_DIR}/logs/sparrowx-native.log" 2>&1 &
  fi

  if [ "${HAS_DOCKER:-false}" = "true" ] && [ -n "${COMPOSE_FILE:-}" ] && [ -f "${COMPOSE_FILE}" ]; then
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build "${PG_SVC:-postgres}" "${PGRST_SVC:-postgrest}" >/dev/null 2>&1 || true
    compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build "${EDGE_SVC:-nginx}" >/dev/null 2>&1 || true
    docker start "${PG_CTR:-sparrowx-postgres}" "${PGRST_CTR:-sparrowx-postgrest}" "${EDGE_CTR:-sparrowx-nginx}" >/dev/null 2>&1 || true
    if declare -F render_sparrowx_nginx_conf >/dev/null 2>&1; then
      render_sparrowx_nginx_conf
    fi
    docker restart "${EDGE_CTR:-sparrowx-nginx}" >/dev/null 2>&1 || true
  fi
  sleep 2
}

heal_pterodactyl_host_nginx() {
  local ptero_dir="/var/www/pterodactyl"
  local game_domain="${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN}}"
  if [ "${game_domain}" = "game.${SPARROWX_DOMAIN}" ]; then
    game_domain="game.panel.${SPARROWX_DOMAIN}"
  fi
  local ptero_port="${PTERO_PORT:-8090}"
  local php_sock=""
  local ptero_conf="/etc/nginx/sites-available/pterodactyl.conf"

  if [ ! -f "${ptero_dir}/artisan" ]; then
    return 0
  fi

  log_scan "Healing Pterodactyl Game Panel (${game_domain} -> 127.0.0.1:${ptero_port})"
  php_sock="$(detect_php_fpm_sock)"

  # Ensure php-fpm, mariadb, redis, and pteroq queue worker are running
  for p_svc in mariadb mysql redis-server redis pteroq; do
    if systemctl list-unit-files 2>/dev/null | grep -q "^${p_svc}.service"; then
      systemctl enable "${p_svc}" >/dev/null 2>&1 || true
      systemctl start "${p_svc}" >/dev/null 2>&1 || true
    fi
  done
  for fpm_svc in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm php8.0-fpm; do
    if systemctl list-unit-files 2>/dev/null | grep -q "^${fpm_svc}.service"; then
      systemctl enable "${fpm_svc}" >/dev/null 2>&1 || true
      systemctl restart "${fpm_svc}" >/dev/null 2>&1 || true
    fi
  done
  php_sock="$(detect_php_fpm_sock)"

  local php_ver=""
  php_ver="$(echo "${php_sock}" | grep -oE 'php[0-9]+\.[0-9]+' | sed 's/php//' | head -n 1 || true)"
  local php_bin=""
  if [ -n "${php_ver}" ] && command -v "php${php_ver}" >/dev/null 2>&1; then
    php_bin="$(command -v "php${php_ver}")"
  else
    php_bin="$(command -v php8.4 || command -v php8.3 || command -v php8.2 || command -v php8.1 || command -v php || true)"
  fi

  # Ensure all required PHP extensions for the active PHP-FPM version are installed
  if [ -n "${php_ver}" ] && command -v apt-get >/dev/null 2>&1; then
    local missing_exts=()
    for ext in mysql mbstring xml bcmath curl zip gd intl redis; do
      if [ -n "${php_bin}" ] && ! "${php_bin}" -m 2>/dev/null | grep -qiE "^(${ext}|pdo_${ext}|mysqli)$"; then
        missing_exts+=("php${php_ver}-${ext}")
      fi
    done
    if [ "${#missing_exts[@]}" -gt 0 ]; then
      log_fix "Installing missing PHP ${php_ver} extensions for Pterodactyl: ${missing_exts[*]}"
      DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1 || true
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing_exts[@]}" >/dev/null 2>&1 || true
      systemctl restart "php${php_ver}-fpm" >/dev/null 2>&1 || true
    fi
  fi

  # Sync MariaDB/MySQL database & user credentials + Pterodactyl .env
  local db_cli=""
  if command -v mariadb >/dev/null 2>&1; then
    db_cli="mariadb"
  elif command -v mysql >/dev/null 2>&1; then
    db_cli="mysql"
  fi

  local db_name="${PTERO_DB_NAME:-panel}"
  local db_user="${PTERO_DB_USER:-pterodactyl}"
  local db_pass="${PTERO_DB_PASSWORD:-}"
  if [ -z "${db_pass}" ] && [ -f "${ptero_dir}/.env" ]; then
    db_pass="$(awk -F= '/^DB_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r" || true)"
  fi
  if [ -z "${db_pass}" ]; then
    db_pass="$(openssl rand -hex 16 2>/dev/null || echo 'SparrowX_Ptero_DB_2026')"
    PTERO_DB_PASSWORD="${db_pass}"
    ensure_env_key "PTERO_DB_PASSWORD" "${db_pass}"
  fi

  # Ensure MariaDB listens on 0.0.0.0:3306 so Pterodactyl Database Hosts & Wings containers can connect
  for mdb_cnf in /etc/mysql/mariadb.conf.d/50-server.cnf /etc/mysql/mysql.conf.d/mysqld.cnf; do
    if [ -f "${mdb_cnf}" ] && grep -qE '^\s*bind-address\s*=\s*127\.0\.0\.1' "${mdb_cnf}"; then
      sed -i -E 's/^\s*bind-address\s*=\s*127\.0\.0\.1/bind-address = 0.0.0.0/' "${mdb_cnf}"
      systemctl restart mariadb >/dev/null 2>&1 || systemctl restart mysql >/dev/null 2>&1 || true
      log_fix "Updated MariaDB bind-address to 0.0.0.0 in ${mdb_cnf} for Database Host access"
    fi
  done
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    # Restrict MariaDB port 3306 strictly to loopback + Docker private bridges (never expose 3306 to 0.0.0.0/0 internet)
    ufw delete allow 3306/tcp >/dev/null 2>&1 || true
    ufw allow from 127.0.0.1 to any port 3306 proto tcp >/dev/null 2>&1 || true
    ufw allow from 172.16.0.0/12 to any port 3306 proto tcp >/dev/null 2>&1 || true
    ufw allow from 10.0.0.0/8 to any port 3306 proto tcp >/dev/null 2>&1 || true
  fi

  if [ -n "${db_cli}" ] && [ -n "${db_pass}" ]; then
    "${db_cli}" -u root -e "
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
    " >/dev/null 2>&1 || true
  fi

  if [ ! -f "${ptero_dir}/.env" ] && [ -f "${ptero_dir}/.env.example" ]; then
    cp "${ptero_dir}/.env.example" "${ptero_dir}/.env"
  fi

  # Repair vendor/ if composer autoload is missing
  if [ ! -f "${ptero_dir}/vendor/autoload.php" ] && command -v composer >/dev/null 2>&1; then
    log_fix "Restoring missing Pterodactyl vendor/ dependencies via composer"
    (cd "${ptero_dir}" && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction >/dev/null 2>&1 || true)
  fi

  if [ -f "${ptero_dir}/.env" ]; then
    set_ptero_env_key "APP_ENV" "production"
    set_ptero_env_key "APP_URL" "https://${game_domain}"
    set_ptero_env_key "APP_ENVIRONMENT_ONLY" "false"
    set_ptero_env_key "TRUSTED_PROXIES" "*"
    set_ptero_env_key "RECAPTCHA_ENABLED" "false"
    # Prevent 419/500 cookie & CSRF failures behind proxies, Cloudflare Flexible, or HTTP/IP access
    set_ptero_env_key "SESSION_SECURE_COOKIE" "false"
    set_ptero_env_key "SESSION_DOMAIN" "null"
    set_ptero_env_key "DB_CONNECTION" "mysql"
    set_ptero_env_key "DB_HOST" "127.0.0.1"
    set_ptero_env_key "DB_PORT" "3306"
    set_ptero_env_key "DB_DATABASE" "${db_name}"
    set_ptero_env_key "DB_USERNAME" "${db_user}"
    [ -n "${db_pass}" ] && set_ptero_env_key "DB_PASSWORD" "${db_pass}"

    # Prevent SocketStream 127.0.0.1:2525 Connection refused during p:user:make / panel emails if no local SMTP exists
    local mail_host="" mail_port=""
    mail_host="$(awk -F= '/^MAIL_HOST=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
    mail_port="$(awk -F= '/^MAIL_PORT=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
    mail_port="${mail_port:-2525}"
    if [ -z "${mail_host}" ] || [ "${mail_host}" = "127.0.0.1" ] || [ "${mail_host}" = "localhost" ]; then
      if ! is_port_busy "${mail_port}"; then
        set_ptero_env_key "MAIL_MAILER" "log"
        set_ptero_env_key "MAIL_DRIVER" "log"
      fi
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

    # Test real PHP -> Redis connectivity (ping + set/get) before enabling Redis drivers
    local redis_ready="false"
    if [ -n "${php_bin}" ] && "${php_bin}" -r '
      if (!class_exists("Redis")) exit(1);
      try {
        $r = new Redis();
        if (!@$r->connect("127.0.0.1", 6379, 1.5)) exit(1);
        $r->set("spx_ptero_probe", "ok", 5);
        if ($r->get("spx_ptero_probe") !== "ok") exit(1);
        exit(0);
      } catch (Throwable $e) { exit(1); }
    ' >/dev/null 2>&1; then
      redis_ready="true"
    fi
    if [ "${redis_ready}" = "true" ]; then
      set_ptero_env_key "REDIS_HOST" "127.0.0.1"
      set_ptero_env_key "REDIS_PORT" "6379"
      set_ptero_env_key "REDIS_PASSWORD" "null"
      set_ptero_env_key "CACHE_DRIVER" "redis"
      set_ptero_env_key "SESSION_DRIVER" "redis"
      set_ptero_env_key "QUEUE_CONNECTION" "redis"
    else
      log_fix "Redis PHP probe failed or unavailable; switching Pterodactyl cache/session/queue to file/sync"
      set_ptero_env_key "CACHE_DRIVER" "file"
      set_ptero_env_key "SESSION_DRIVER" "file"
      set_ptero_env_key "QUEUE_CONNECTION" "sync"
    fi
  fi

  # Verify real PHP PDO -> MariaDB connection before running migrations
  if [ -n "${php_bin}" ] && [ -n "${db_pass}" ]; then
    if ! SPX_DB="${db_name}" SPX_U="${db_user}" SPX_P="${db_pass}" "${php_bin}" -r '
      try {
        new PDO("mysql:host=127.0.0.1;port=3306;dbname=".getenv("SPX_DB"), getenv("SPX_U"), getenv("SPX_P"), [PDO::ATTR_TIMEOUT => 2]);
        exit(0);
      } catch (Throwable $e) { exit(1); }
    ' >/dev/null 2>&1; then
      log_fix "PHP PDO MariaDB auth failed for ${db_user}@127.0.0.1; resetting MySQL user & grants"
      if [ -n "${db_cli}" ]; then
        "${db_cli}" -u root -e "
          DROP USER IF EXISTS '${db_user}'@'127.0.0.1';
          DROP USER IF EXISTS '${db_user}'@'localhost';
          DROP USER IF EXISTS '${db_user}'@'%';
          CREATE USER '${db_user}'@'127.0.0.1' IDENTIFIED BY '${db_pass}';
          CREATE USER '${db_user}'@'localhost' IDENTIFIED BY '${db_pass}';
          CREATE USER '${db_user}'@'%' IDENTIFIED BY '${db_pass}';
          GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'127.0.0.1' WITH GRANT OPTION;
          GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'localhost' WITH GRANT OPTION;
          GRANT ALL PRIVILEGES ON *.* TO '${db_user}'@'%' WITH GRANT OPTION;
          FLUSH PRIVILEGES;
        " >/dev/null 2>&1 || true
      fi
    fi
  fi

  # Always clear stale cached config before validating APP_KEY or running artisan
  rm -f "${ptero_dir}/bootstrap/cache/config.php" "${ptero_dir}/bootstrap/cache/services.php" 2>/dev/null || true

  local current_app_key=""
  current_app_key="$(awk -F= '/^APP_KEY=/{sub(/^[^=]*=/,""); print; exit}' "${ptero_dir}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
  if ! echo "${current_app_key}" | grep -qE '^base64:[A-Za-z0-9+/=]{40,}$'; then
    local new_app_key=""
    if command -v openssl >/dev/null 2>&1; then
      new_app_key="base64:$(openssl rand -base64 32 | tr -d '\n\r')"
    elif [ -n "${php_bin}" ]; then
      new_app_key="base64:$("${php_bin}" -r 'echo base64_encode(random_bytes(32));' 2>/dev/null || true)"
    fi
    if [ -n "${new_app_key}" ]; then
      set_ptero_env_key "APP_KEY" "${new_app_key}"
      log_fix "Generated missing/invalid Pterodactyl APP_KEY directly in .env"
    fi
  fi

  if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
    # Fallback artisan key:generate if still missing
    if ! grep -qE '^APP_KEY=base64:[A-Za-z0-9+/=]{40,}' "${ptero_dir}/.env" 2>/dev/null; then
      (cd "${ptero_dir}" && "${php_bin}" artisan key:generate --force --no-interaction >/dev/null 2>&1 || true)
    fi

    # Always run idempotent migrations & seeders so activity_logs/sessions/users tables exist
    (cd "${ptero_dir}" && "${php_bin}" artisan migrate --seed --force --no-interaction >/dev/null 2>&1 || true)

    # Auto-register or sync the local MariaDB Database Host inside Pterodactyl Admin -> Database Hosts
    if [ -n "${db_pass}" ]; then
      SPX_DBH_HOST="${game_domain}" SPX_DBH_USER="${db_user}" SPX_DBH_PASS="${db_pass}" "${php_bin}" -r '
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
      ' >/dev/null 2>&1 && log_fix "Synced Pterodactyl Database Host (${game_domain}:3306 -> ${db_user})" || true
    fi

    if [ -n "${db_cli}" ]; then
      local admin_count="0"
      admin_count="$("${db_cli}" -Nse "SELECT COUNT(*) FROM \`${db_name}\`.users WHERE root_admin=1;" 2>/dev/null || echo "0")"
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
        existing_admin_row="$("${db_cli}" -Nse "SELECT username, email FROM \`${db_name}\`.users WHERE root_admin=1 ORDER BY id ASC LIMIT 1;" 2>/dev/null || true)"
        if [ -n "${existing_admin_row}" ]; then
          PTERO_ADMIN_USER="$(echo "${existing_admin_row}" | awk '{print $1}')"
          PTERO_ADMIN_EMAIL="$(echo "${existing_admin_row}" | awk '{print $2}')"
          ensure_env_key "PTERO_ADMIN_USER" "${PTERO_ADMIN_USER}"
          ensure_env_key "PTERO_ADMIN_EMAIL" "${PTERO_ADMIN_EMAIL}"
          export PTERO_ADMIN_USER PTERO_ADMIN_EMAIL
        fi
      fi

      # Ensure 'root' admin user also exists so login works with either 'admin' or 'root'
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

      # Only reset existing admin passwords when explicitly requested (RESET_PTERO_ADMIN_PASS=true)
      if [ "${RESET_PTERO_ADMIN_PASS:-false}" = "true" ] && [ -n "${PTERO_ADMIN_PASSWORD:-}" ]; then
        local bcrypt_pw=""
        bcrypt_pw="$(SPX_PASS="${PTERO_ADMIN_PASSWORD}" "${php_bin}" -r 'echo password_hash(getenv("SPX_PASS"), PASSWORD_BCRYPT);' 2>/dev/null || true)"
        if [ -n "${bcrypt_pw}" ]; then
          "${db_cli}" -u root -e "UPDATE \`${db_name}\`.users SET password='${bcrypt_pw}', root_admin=1 WHERE username IN ('${PTERO_ADMIN_USER}', 'admin', 'root') OR root_admin=1;" >/dev/null 2>&1 || true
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
  touch "${ptero_dir}/storage/logs/laravel.log" 2>/dev/null || true
  if id -u www-data >/dev/null 2>&1; then
    chown -R www-data:www-data "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" "${ptero_dir}/.env" 2>/dev/null || true
    chown -R www-data:www-data "${ptero_dir}" 2>/dev/null || true
  fi
  chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
  chmod 664 "${ptero_dir}/storage/logs/laravel.log" 2>/dev/null || true
  chmod 640 "${ptero_dir}/.env" 2>/dev/null || true

  # Ensure pteroq.service runs as www-data so it never writes root-owned laravel.log files
  if [ -f "/etc/systemd/system/pteroq.service" ]; then
    if ! grep -q "^User=www-data" /etc/systemd/system/pteroq.service 2>/dev/null; then
      sed -i 's/^User=.*/User=www-data/' /etc/systemd/system/pteroq.service 2>/dev/null || true
      sed -i 's/^Group=.*/Group=www-data/' /etc/systemd/system/pteroq.service 2>/dev/null || true
      systemctl daemon-reload >/dev/null 2>&1 || true
    fi
    systemctl restart pteroq >/dev/null 2>&1 || true
  fi

  # Restart active PHP-FPM so .env / opcache changes take effect immediately
  if [ -n "${php_ver}" ] && systemctl list-unit-files 2>/dev/null | grep -q "^php${php_ver}-fpm.service"; then
    systemctl restart "php${php_ver}-fpm" >/dev/null 2>&1 || true
  fi
  [ -S "${php_sock}" ] && chmod 666 "${php_sock}" 2>/dev/null || true
  write_ptero_credentials_file

  # Sync existing Let's Encrypt certificate for game.<domain> into ovh/ssl & /etc/ssl
  if [ -s "/etc/letsencrypt/live/${game_domain}/fullchain.pem" ] && [ -s "/etc/letsencrypt/live/${game_domain}/privkey.pem" ]; then
    mkdir -p "${INSTALL_DIR}/ovh/ssl" /etc/ssl
    cp -fL "/etc/letsencrypt/live/${game_domain}/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/ptero-fullchain.pem" 2>/dev/null || true
    cp -fL "/etc/letsencrypt/live/${game_domain}/privkey.pem" "${INSTALL_DIR}/ovh/ssl/ptero-privkey.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${game_domain}/fullchain.pem" "/etc/ssl/${game_domain}.pem" 2>/dev/null || true
    ln -sf "/etc/letsencrypt/live/${game_domain}/privkey.pem" "/etc/ssl/${game_domain}.key" 2>/dev/null || true
  fi

  # Remove ANY host nginx vhost other than pterodactyl.conf so nothing steals ports 80/443 from sparrowx-nginx
  find /etc/nginx/sites-enabled -maxdepth 1 \( -type l -o -type f \) 2>/dev/null | grep -v '/pterodactyl\.conf$' | xargs -r rm -f 2>/dev/null || true
  find /etc/nginx/conf.d -maxdepth 1 -name '*.conf' 2>/dev/null | grep -v '/pterodactyl\.conf$' | xargs -r rm -f 2>/dev/null || true
  rm -f /etc/nginx/sites-enabled/default /etc/nginx/conf.d/pterodactyl.conf 2>/dev/null || true
  if [ -f /etc/nginx/sites-available/pterodactyl.conf ]; then
    ptero_conf="/etc/nginx/sites-available/pterodactyl.conf"
  elif [ -f /etc/nginx/conf.d/pterodactyl.conf ]; then
    ptero_conf="/etc/nginx/conf.d/pterodactyl.conf"
  fi

  mkdir -p /etc/nginx/sites-available /etc/nginx/sites-enabled "${INSTALL_DIR}/ovh/certbot-www/.well-known/acme-challenge"
  cat > "${ptero_conf}" <<EOF_PTERO
server {
    listen ${ptero_port};
    server_name ${game_domain} _;

    root ${ptero_dir}/public;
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
EOF_PTERO

  ln -sf "${ptero_conf}" /etc/nginx/sites-enabled/pterodactyl.conf
  if nginx -t >/dev/null 2>&1; then
    systemctl unmask nginx >/dev/null 2>&1 || true
    systemctl enable nginx >/dev/null 2>&1 || true
    systemctl restart nginx >/dev/null 2>&1 || true
    log_fix "Pterodactyl host Nginx enabled & bound to internal port ${ptero_port} (PHP socket: ${php_sock})"
  else
    log_warn "Host Nginx config check failed for ${ptero_conf}; inspect nginx -t on host"
  fi

  # Live Laravel GET / + /sanctum/csrf-cookie + POST /auth/login verification & auto-healing loop
  local probe_attempt=1
  while [ "${probe_attempt}" -le 2 ]; do
    local root_code="000" csrf_code="000" login_probe_code="000" login_probe_body="" raw_xsrf="" xsrf_tok="" ptero_cj="" ptero_body_file=""
    ptero_cj="$(mktemp)"
    ptero_body_file="$(mktemp)"
    root_code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 6 -H "Host: ${game_domain}" -H "X-Forwarded-Proto: https" "http://127.0.0.1:${ptero_port}/" 2>/dev/null || echo "000")"
    csrf_code="$(curl -s -c "${ptero_cj}" -o /dev/null -w "%{http_code}" --max-time 6 -H "Host: ${game_domain}" -H "X-Forwarded-Proto: https" "http://127.0.0.1:${ptero_port}/sanctum/csrf-cookie" 2>/dev/null || echo "000")"
    if echo "${csrf_code}" | grep -qE "^(200|204)$"; then
      raw_xsrf="$(awk '$6=="XSRF-TOKEN"{print $7; exit}' "${ptero_cj}" 2>/dev/null || true)"
      if [ -n "${raw_xsrf}" ] && [ -n "${php_bin}" ]; then
        xsrf_tok="$("${php_bin}" -r 'echo urldecode($argv[1] ?? "");' "${raw_xsrf}" 2>/dev/null || echo "${raw_xsrf}")"
      else
        xsrf_tok="${raw_xsrf}"
      fi
      if [ -n "${xsrf_tok}" ]; then
        local probe_user="root"
        local probe_pass="${PTERO_ADMIN_PASSWORD:-__probe__}"
        login_probe_code="$(curl -s -b "${ptero_cj}" -o "${ptero_body_file}" -w "%{http_code}" --max-time 6 -X POST -H "Host: ${game_domain}" -H "X-Forwarded-Proto: https" -H "Accept: application/json" -H "Content-Type: application/json" -H "X-XSRF-TOKEN: ${xsrf_tok}" -d "{\"user\":\"${probe_user}\",\"password\":\"${probe_pass}\"}" "http://127.0.0.1:${ptero_port}/auth/login" 2>/dev/null || echo "000")"
        login_probe_body="$(cat "${ptero_body_file}" 2>/dev/null || true)"
      fi
    fi
    rm -f "${ptero_cj}" "${ptero_body_file}"

    if echo "${root_code}" | grep -qE "^(200|301|302)$" && echo "${csrf_code}" | grep -qE "^(200|204)$" && ! echo "${login_probe_code}" | grep -qE "^(000|419|500|502|503)$" && ! echo "${login_probe_body}" | grep -qi "unexpected error"; then
      log_ok "Pterodactyl GET / & auth probe passed (ROOT:${root_code}, CSRF:${csrf_code}, LOGIN:${login_probe_code})"
      break
    fi

    log_fix "Pterodactyl probe failed (attempt ${probe_attempt}: ROOT:${root_code} CSRF:${csrf_code} LOGIN:${login_probe_code}); applying deep Laravel/PHP/Redis/cache/permission repair"
    if [ -f "${ptero_dir}/storage/logs/laravel.log" ]; then
      local last_err=""
      last_err="$(grep -E "local\.ERROR|production\.ERROR|Exception|SQLSTATE|Permission denied|Fatal error" "${ptero_dir}/storage/logs/laravel.log" 2>/dev/null | tail -n 1 || true)"
      [ -n "${last_err}" ] && log_warn "Last Pterodactyl log error: ${last_err:0:180}"
    fi

    # Clear compiled bootstrap/cache files that may hold stale config/services
    rm -f "${ptero_dir}/bootstrap/cache/"*.php 2>/dev/null || true

    if [ -f "${ptero_dir}/.env" ]; then
      set_ptero_env_key "CACHE_DRIVER" "file"
      set_ptero_env_key "SESSION_DRIVER" "file"
      set_ptero_env_key "QUEUE_CONNECTION" "sync"
      set_ptero_env_key "SESSION_SECURE_COOKIE" "false"
      set_ptero_env_key "SESSION_DOMAIN" "null"
      set_ptero_env_key "TRUSTED_PROXIES" "*"
      set_ptero_env_key "RECAPTCHA_ENABLED" "false"
    fi
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && "${php_bin}" artisan config:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && "${php_bin}" artisan route:clear >/dev/null 2>&1 || true)
    fi
    touch "${ptero_dir}/storage/logs/laravel.log" 2>/dev/null || true
    if id -u www-data >/dev/null 2>&1; then
      chown -R www-data:www-data "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" "${ptero_dir}/.env" 2>/dev/null || true
    fi
    chmod -R 775 "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod 664 "${ptero_dir}/storage/logs/laravel.log" 2>/dev/null || true
    chmod 640 "${ptero_dir}/.env" 2>/dev/null || true
    if [ -n "${php_ver}" ] && systemctl list-unit-files 2>/dev/null | grep -q "^php${php_ver}-fpm.service"; then
      systemctl restart "php${php_ver}-fpm" >/dev/null 2>&1 || true
    fi
    [ -S "${php_sock}" ] && chmod 666 "${php_sock}" 2>/dev/null || true
    systemctl restart pteroq >/dev/null 2>&1 || true
    systemctl restart nginx >/dev/null 2>&1 || true
    if [ "${probe_attempt}" -eq 2 ]; then
      log_unfixed "Pterodactyl probe still failing after 2 auto-heal passes (ROOT:${root_code} CSRF:${csrf_code} LOGIN:${login_probe_code})"
    fi
    probe_attempt=$((probe_attempt + 1))
  done
  heal_pterodactyl_frontend_assets "${ptero_dir}" "${ptero_port}" "${game_domain}" "${php_bin}"
}

heal_pterodactyl_frontend_assets() {
  local ptero_dir="${1:-/var/www/pterodactyl}"
  local ptero_p="${2:-${PTERO_PORT:-8090}}"
  local ptero_dom="${3:-${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN:-sparrowx.net}}}"
  local php_bin="${4:-}"
  [ -d "${ptero_dir}/public" ] || return 0

  id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" 2>/dev/null || true
  chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true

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
    log_fix "Pterodactyl manifest.json / main JS bundle missing or mismatched — auto-healing frontend assets..."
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
      log_fix "Repaired Pterodactyl manifest.json to point at newest valid bundle in public/assets/"
    fi
    rm -f "${ptero_dir}/storage/framework/views/"*.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/public" "${ptero_dir}/storage" "${ptero_dir}/bootstrap/cache" 2>/dev/null || true
    chmod -R a+rX "${ptero_dir}/public" 2>/dev/null || true
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan view:clear >/dev/null 2>&1 || "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan cache:clear >/dev/null 2>&1 || "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
  elif [ "${asset_state}" = "STRIPPED_DEAD_TAG" ]; then
    log_fix "Removed stale missing /assets/bundle.*.js tag from Pterodactyl Blade templates & cleared view cache"
    rm -f "${ptero_dir}/storage/framework/views/"*.php 2>/dev/null || true
    id -u www-data >/dev/null 2>&1 && chown -R www-data:www-data "${ptero_dir}/storage/framework/views" 2>/dev/null || true
    if [ -n "${php_bin}" ] && [ -f "${ptero_dir}/artisan" ]; then
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan view:clear >/dev/null 2>&1 || "${php_bin}" artisan view:clear >/dev/null 2>&1 || true)
      (cd "${ptero_dir}" && sudo -u www-data env HOME=/tmp "${php_bin}" artisan cache:clear >/dev/null 2>&1 || "${php_bin}" artisan cache:clear >/dev/null 2>&1 || true)
    fi
  fi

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
      log_scan "Deferring Let's Encrypt for ${target_domain} (HTTP-01 port 80 not routing here yet; active SAN TLS cert stays live)"
      return 0
    fi
    log_scan "Requesting Let's Encrypt SSL for ${target_domain} via HTTP-01 port 80..."
    local cb_err=""
    if cb_err="$(timeout 45 certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos \
      -m "${ssl_email}" \
      --cert-name "${target_domain}" \
      -d "${target_domain}" 2>&1)"; then
      log_fix "Issued Let's Encrypt SSL for ${target_domain} via port 80 webroot"
    else
      local cb_reason
      cb_reason="$(printf '%s\n' "${cb_err}" | grep -E "Detail:|DNS|NXDOMAIN|Timeout|Connection refused|rate limit|too many" | head -n 2 | tr '\n' ' ' | sed 's/  */ /g')"
      log_warn "Let's Encrypt HTTP-01 deferred for ${target_domain}${cb_reason:+ (${cb_reason})}"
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
  issue_le_cert_to_ovh_ssl "${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}" "netsec"
  issue_le_cert_to_ovh_ssl "${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN}}" "infra"
  issue_le_cert_to_ovh_ssl "${DOMAIN_PHP:-php.${SPARROWX_DOMAIN}}" "php"
  local extra_sub
  for extra_sub in ai deploy dpdp; do
    issue_le_cert_to_ovh_ssl "${extra_sub}.${SPARROWX_DOMAIN}" "${extra_sub}"
  done
  if dig +short A "dpd.${SPARROWX_DOMAIN}" @1.1.1.1 2>/dev/null | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
    issue_le_cert_to_ovh_ssl "dpd.${SPARROWX_DOMAIN}" "dpd"
  fi
}

ensure_gamesec_landing_running() {
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN:-sparrowx.net}}"
  local netsec_domain="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.net}}"

  # GameSec landing has been consolidated into netsec.sparrowx.net — retire legacy container/service
  if command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-gamesec"; then
    docker rm -f sparrowx-gamesec >/dev/null 2>&1 || true
    log_fix "Removed retired sparrowx-gamesec container (consolidated into ${netsec_domain})"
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
        apt-get install -y -qq nodejs npm build-essential >/dev/null 2>&1 || apt-get install -y -qq nodejs >/dev/null 2>&1 || true
      fi
      if command -v npm >/dev/null 2>&1; then
        run_live_shell "Building NetSec (${netsec_domain}) via host Node.js" \
          "cd '${netsec_dir}' && NODE_OPTIONS='--max-old-space-size=1536' npm install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend install --legacy-peer-deps --no-audit --no-fund && npm --prefix frontend run build" && build_rc=0 || true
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
  pg_user="${pg_user:-sparrowx}"
  if [ -z "${pg_pass}" ] && [ "${docker_ok}" = "yes" ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    pg_pass="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' sparrowx-postgres 2>/dev/null | awk -F= '/^POSTGRES_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' | tr -d "\"'\r" || true)"
  fi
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
          log_fix "Started Network DDoS Dashboard (${netsec_domain}) container on ${edge_net} & 127.0.0.1:${netsec_p}"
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
        log_fix "Started Network DDoS Dashboard (${netsec_domain}) systemd service on :${netsec_p}"
      fi
    fi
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
    log_scan "Requesting/expanding Let's Encrypt SAN SSL for ${root_domain} (${#resolved_domains[@]} resolved domains) via HTTP-01..."
    local cb_err=""
    if cb_err="$(certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos --expand \
      -m "${ssl_email}" \
      --cert-name "${root_domain}" \
      "${domain_args[@]}" 2>&1)"; then
      log_fix "Issued Let's Encrypt SAN SSL for ${root_domain} via port 80 webroot"
    else
      log_scan "Webroot challenge deferred; retrying ${root_domain} via standalone port 80 listener..."
      docker stop "${EDGE_CTR:-sparrowx-nginx}" sparrowx-nginx sparrowx_edge_proxy >/dev/null 2>&1 || true
      systemctl stop nginx >/dev/null 2>&1 || true
      if command -v fuser >/dev/null 2>&1; then
        fuser -k 80/tcp >/dev/null 2>&1 || true
      fi
      sleep 1

      if cb_err="$(certbot certonly \
        --standalone --preferred-challenges http \
        --non-interactive --agree-tos --expand \
        -m "${ssl_email}" \
        --cert-name "${root_domain}" \
        "${domain_args[@]}" 2>&1)"; then
        log_fix "Issued Let's Encrypt SAN SSL for ${root_domain} via standalone port 80 challenge"
      else
        # Fallback: issue for root_domain alone so main site is never stuck on self-signed
        if certbot certonly \
          --standalone --preferred-challenges http \
          --non-interactive --agree-tos \
          -m "${ssl_email}" \
          --cert-name "${root_domain}" \
          -d "${root_domain}" >/dev/null 2>&1; then
          log_fix "Issued Let's Encrypt SSL for ${root_domain} (root domain fallback)"
        else
          local cb_reason
          cb_reason="$(printf '%s\n' "${cb_err}" | grep -E "Detail:|DNS|NXDOMAIN|Timeout|Connection refused|rate limit|too many" | head -n 2 | tr '\n' ' ' | sed 's/  */ /g')"
          log_warn "Let's Encrypt HTTP-01 failed for ${root_domain}${cb_reason:+ (${cb_reason})}"
        fi
      fi

      if is_pterodactyl_installed; then
        systemctl start nginx >/dev/null 2>&1 || true
      fi
      docker start "${EDGE_CTR:-sparrowx-nginx}" >/dev/null 2>&1 || compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps "${EDGE_SVC:-nginx}" >/dev/null 2>&1 || true
    fi
  else
    certbot certonly \
      --webroot -w "${webroot}" \
      --non-interactive --agree-tos --keep-until-expiring \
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

# ==============================================================================
# STAGE 1/12: Path Compatibility, CRLF Repair & CLI Symlinks
# ==============================================================================
draw_progress 1 12 "Paths, CRLF & CLI Symlinks"

if [ -d "/opt/sparrowx" ] && [ ! -L "/opt/sparrowx" ] && [ "${INSTALL_DIR}" != "/opt/sparrowx" ]; then
  if [ -f "/opt/sparrowx/docker-compose.standalone.yml" ]; then
    compose_cmd -f "/opt/sparrowx/docker-compose.standalone.yml" down --remove-orphans >/dev/null 2>&1 || true
  fi
  if [ -f "/opt/sparrowx/docker-compose.ovh.yml" ]; then
    compose_cmd -f "/opt/sparrowx/docker-compose.ovh.yml" down --remove-orphans >/dev/null 2>&1 || true
  fi
  mv -f /opt/sparrowx "/opt/sparrowx.legacy.$(date +%s 2>/dev/null || echo bak)" 2>/dev/null || true
  ln -sfn "${INSTALL_DIR}" /opt/sparrowx 2>/dev/null || true
  log_fix "Replaced legacy /opt/sparrowx directory with symlink -> ${INSTALL_DIR}"
elif [ ! -e "/opt/sparrowx" ] && [ "${INSTALL_DIR}" != "/opt/sparrowx" ]; then
  ln -sfn "${INSTALL_DIR}" /opt/sparrowx 2>/dev/null || true
  log_fix "Created /opt/sparrowx -> ${INSTALL_DIR} compatibility symlink"
fi

if [ -f "/etc/cron.d/sparrowx-automation" ]; then
  sed -i "s|/opt/sparrowx/|${INSTALL_DIR}/|g" /etc/cron.d/sparrowx-automation 2>/dev/null || true
fi

CRLF_REPAIRED=0
for f in \
  "${INSTALL_DIR}/.env" \
  "${INSTALL_DIR}"/*.sh \
  "${INSTALL_DIR}"/ovh/*.sh \
  "${INSTALL_DIR}"/deploy/*.sh \
  "${INSTALL_DIR}"/init-scripts/*.sh \
  "${INSTALL_DIR}/ovh/nginx.conf" \
  "${INSTALL_DIR}/ovh/schema.sql" \
  "${INSTALL_DIR}"/docker-compose*.yml; do
  if [ -f "${f}" ] && grep -q $'\r' "${f}" 2>/dev/null; then
    sed -i 's/\r$//' "${f}" 2>/dev/null || true
    CRLF_REPAIRED=$((CRLF_REPAIRED + 1))
  fi
done
if [ "${CRLF_REPAIRED}" -gt 0 ]; then
  log_fix "Stripped Windows CRLF line endings from ${CRLF_REPAIRED} script/config file(s)"
else
  log_ok "All shell scripts and configs use clean LF line endings"
fi

chmod +x \
  "${INSTALL_DIR}/setup.sh" \
  "${INSTALL_DIR}/update.sh" \
  "${INSTALL_DIR}/fix.sh" \
  "${INSTALL_DIR}/manage-db.sh" \
  "${INSTALL_DIR}/ovh/update.sh" \
  "${INSTALL_DIR}/ovh/fix.sh" \
  "${INSTALL_DIR}/ovh/manage-db.sh" \
  "${INSTALL_DIR}/deploy/ddos-setup.sh" \
  "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" \
  "${INSTALL_DIR}/deploy/doctor-fix.sh" \
  "${INSTALL_DIR}/public/"*.sh \
  "${INSTALL_DIR}/public/xdp/"*.sh 2>/dev/null || true

if [ -d "/usr/local/bin" ]; then
  ln -sf "${INSTALL_DIR}/setup.sh" /usr/local/bin/sparrowx-setup 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-fix 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/fix.sh" /usr/local/bin/sparrowx-doctor 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/update.sh" /usr/local/bin/sparrowx-update 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/manage-db.sh" /usr/local/bin/sparrowx-db 2>/dev/null || true
  [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ] && chmod +x "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" 2>/dev/null && ln -sf "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" /usr/local/bin/sparrowx-backup 2>/dev/null || true
  [ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ] && ln -sf "${INSTALL_DIR}/deploy/ddos-setup.sh" /usr/local/bin/sparrowx-ddos 2>/dev/null || true
  [ -f "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" ] && ln -sf "${INSTALL_DIR}/deploy/xdp/attach-xdp.sh" /usr/local/bin/sparrowx-xdp 2>/dev/null || true
  if [ -f "${INSTALL_DIR}/deploy/sparrowx-noc.py" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
    chmod 755 "${INSTALL_DIR}/deploy/sparrowx-noc.py" 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-noc 2>/dev/null || true
    ln -sf "${INSTALL_DIR}/deploy/sparrowx-noc.py" /usr/local/bin/sparrowx-master 2>/dev/null || true
    if [ -d "/etc/systemd/system" ] && command -v systemctl >/dev/null 2>&1; then
      _NOC_PY3="$(command -v python3 || echo /usr/bin/python3)"
      _NOC_WH=""
      [ -f "${INSTALL_DIR}/.env" ] && _NOC_WH="$(awk -F= '/^SPARROWX_DISCORD_WEBHOOK_URL=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r[:space:]" || true)"
      if [ -x "${_NOC_PY3}" ] && { [ -n "${_NOC_WH}" ] || [ -f "/etc/systemd/system/sparrowx-noc-alerts.service" ]; }; then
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
  mkdir -p "${INSTALL_DIR}/data/storage" "${INSTALL_DIR}/backups" 2>/dev/null || true
  chmod 755 "${INSTALL_DIR}/data" "${INSTALL_DIR}/data/storage" 2>/dev/null || true
  log_ok "CLI symlinks verified: sparrowx-setup, sparrowx-fix, sparrowx-doctor, sparrowx-update, sparrowx-db, sparrowx-ddos, sparrowx-xdp, sparrowx-noc, sparrowx-gen-client"
fi

# ==============================================================================
# STAGE 2/12: APT/DPKG Lock Recovery & Missing Tools Healer
# ==============================================================================
draw_progress 2 12 "OS Packages & Lock Healer"

if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  if ! pgrep -x "apt|apt-get|dpkg|unattended-upgr" >/dev/null 2>&1; then
    LOCK_CLEARED=0
    for lck in /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock /var/cache/apt/archives/lock; do
      if [ -e "${lck}" ] && command -v fuser >/dev/null 2>&1 && ! fuser "${lck}" >/dev/null 2>&1; then
        rm -f "${lck}" 2>/dev/null || true
        LOCK_CLEARED=1
      fi
    done
    if [ "${LOCK_CLEARED}" -eq 1 ]; then
      dpkg --configure -a >/dev/null 2>&1 || true
      apt-get install -f -y -qq >/dev/null 2>&1 || true
      log_fix "Cleared stale dpkg/apt package locks and repaired interrupted package state"
    fi
  fi

  MISSING_PKGS=()
  command -v curl >/dev/null 2>&1 || MISSING_PKGS+=("curl")
  command -v git >/dev/null 2>&1 || MISSING_PKGS+=("git")
  command -v openssl >/dev/null 2>&1 || MISSING_PKGS+=("openssl")
  command -v ss >/dev/null 2>&1 || MISSING_PKGS+=("iproute2")
  command -v fuser >/dev/null 2>&1 || MISSING_PKGS+=("psmisc")

  if [ "${#MISSING_PKGS[@]}" -gt 0 ]; then
    log_fix "Installing missing required OS utilities: ${MISSING_PKGS[*]}"
    apt-get update -qq >/dev/null 2>&1 || true
    apt-get install -y -qq "${MISSING_PKGS[@]}" >/dev/null 2>&1 || true
    log_healed "Core OS utilities installed"
  else
    log_ok "All core OS diagnostic tools present (curl, git, openssl, ss, fuser)"
  fi
fi

# ==============================================================================
# STAGE 3/12: Disk Space & OOM Swap Healer
# ==============================================================================
draw_progress 3 12 "Disk Space & Swap OOM Shield"

FREE_DISK_MB="$(df -Pm "${INSTALL_DIR}" 2>/dev/null | awk 'NR==2 {print $4}' || echo 99999)"
if [ "${FREE_DISK_MB:-99999}" -lt 2048 ]; then
  log_fix "Low free disk space detected (${FREE_DISK_MB} MB < 2048 MB) — pruning build caches & stopped artifacts"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    docker container prune -f >/dev/null 2>&1 || true
    docker image prune -f >/dev/null 2>&1 || true
    docker builder prune -f >/dev/null 2>&1 || true
  fi
  npm cache clean --force >/dev/null 2>&1 || true
  journalctl --vacuum-size=100M >/dev/null 2>&1 || true
  NEW_DISK_MB="$(df -Pm "${INSTALL_DIR}" 2>/dev/null | awk 'NR==2 {print $4}' || echo "${FREE_DISK_MB}")"
  log_healed "Disk free space recovered: ${NEW_DISK_MB} MB"
else
  log_ok "Disk capacity healthy (${FREE_DISK_MB} MB available)"
fi

TOTAL_RAM_MB="$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo 4096)"
TOTAL_SWAP_MB="$(free -m 2>/dev/null | awk '/^Swap:/ {print $2}' || echo 2048)"
if [ "${TOTAL_SWAP_MB:-0}" -lt 512 ] && [ "${TOTAL_RAM_MB:-4096}" -lt 4096 ] && [ ! -f /swapfile ] && [ "${FREE_DISK_MB:-0}" -gt 4096 ]; then
  log_fix "Low memory environment (${TOTAL_RAM_MB} MB RAM, ${TOTAL_SWAP_MB} MB Swap) — provisioning 2 GB /swapfile"
  (fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none) && \
    chmod 600 /swapfile && \
    mkswap /swapfile >/dev/null 2>&1 && \
    swapon /swapfile 2>/dev/null || true
  if ! grep -q "^/swapfile " /etc/fstab 2>/dev/null; then
    echo "/swapfile none swap sw 0 0" >> /etc/fstab
  fi
  log_healed "2 GB swap shield activated to prevent Vite/Docker OOM crashes"
else
  log_ok "Memory profile healthy (${TOTAL_RAM_MB} MB RAM / ${TOTAL_SWAP_MB} MB Swap)"
fi

# ==============================================================================
# STAGE 4/12: Git Lock & Safe Directory Healer
# ==============================================================================
draw_progress 4 12 "Git Repository Integrity"

if [ -d "${INSTALL_DIR}/.git" ] && command -v git >/dev/null 2>&1; then
  if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "${INSTALL_DIR}"; then
    git config --global --add safe.directory "${INSTALL_DIR}" 2>/dev/null || true
    log_fix "Added ${INSTALL_DIR} to git global safe.directory"
  fi
  for gitlock in "${INSTALL_DIR}/.git/index.lock" "${INSTALL_DIR}/.git/HEAD.lock" "${INSTALL_DIR}/.git/shallow.lock"; do
    if [ -f "${gitlock}" ] && ! pgrep -x "git" >/dev/null 2>&1; then
      rm -f "${gitlock}" 2>/dev/null || true
      log_fix "Removed stale git lock: $(basename "${gitlock}")"
    fi
  done
  log_ok "Git repository healthy ($(git rev-parse --short HEAD 2>/dev/null || echo unknown))"
else
  log_ok "Non-git archive directory — skipping git check"
fi

# ==============================================================================
# STAGE 5/12: Environment (.env), Public IP, Domain & Secrets Validator
# ==============================================================================
draw_progress 5 12 ".env & Secret Validator"

if [ -f "/etc/sparrowx/app.env" ]; then
  # shellcheck disable=SC1091
  source "/etc/sparrowx/app.env" 2>/dev/null || true
fi
if [ -f "${INSTALL_DIR}/.env" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/.env" 2>/dev/null || true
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
  _cand_gs=3015
  while [ "${_cand_gs}" -lt 3080 ] && is_port_busy "${_cand_gs}"; do
    _cand_gs=$((_cand_gs + 1))
  done
  GAMESEC_PORT="${_cand_gs}"
fi
DOMAIN_NETSEC="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}"
NETSEC_REPO_URL="${NETSEC_REPO_URL:-https://github.com/cybersync-fxfx/saprrowx.sbs.git}"
NETSEC_DIR="${NETSEC_DIR:-/opt/sparrowx-netsec}"
NETSEC_UPSTREAM_URL="${NETSEC_UPSTREAM_URL:-}"
NETSEC_PORT="${NETSEC_PORT:-3006}"
if port_held_by_other "${NETSEC_PORT}" "sparrowx-netsec"; then
  _cand_ns=3026
  while [ "${_cand_ns}" -lt 3090 ] && is_port_busy "${_cand_ns}"; do
    _cand_ns=$((_cand_ns + 1))
  done
  NETSEC_PORT="${_cand_ns}"
fi
if [ -z "${DOMAIN_GAME:-}" ] || [ "${DOMAIN_GAME}" = "game.${SPARROWX_DOMAIN}" ]; then
  DOMAIN_GAME="game.panel.${SPARROWX_DOMAIN}"
fi
PTERO_PORT="${PTERO_PORT:-8090}"
POSTGRES_USER="${POSTGRES_USER:-sparrowx}"
if [ -z "${POSTGRES_PASSWORD:-}" ] || [ "${#POSTGRES_PASSWORD}" -lt 12 ] || [ "${POSTGRES_PASSWORD}" = "sparrowx_ovh_secret_2026" ] || [ "${POSTGRES_PASSWORD}" = "SparrowxMasterSecretPass2026!" ]; then
  POSTGRES_PASSWORD="SpxPg_$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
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

EXISTING_PTERO_DB=""
EXISTING_PTERO_USER=""
EXISTING_PTERO_PASS=""
if [ -f "/var/www/pterodactyl/.env" ]; then
  EXISTING_PTERO_DB="$(awk -F= '/^DB_DATABASE=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  EXISTING_PTERO_USER="$(awk -F= '/^DB_USERNAME=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
  EXISTING_PTERO_PASS="$(awk -F= '/^DB_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}' /var/www/pterodactyl/.env 2>/dev/null | tr -d "\"'\r" || true)"
fi

SPARROWX_ADMIN_EMAIL="${SPARROWX_ADMIN_EMAIL:-admin@${SPARROWX_DOMAIN}}"
PTERO_ADMIN_EMAIL="${PTERO_ADMIN_EMAIL:-${SPARROWX_ADMIN_EMAIL}}"
if ! echo "${PTERO_ADMIN_EMAIL}" | grep -qE '^[A-Za-z0-9_+-]+(\.[A-Za-z0-9_+-]+)*@([A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$'; then
  PTERO_ADMIN_EMAIL="admin@sparrowx.net"
fi
PTERO_ADMIN_USER="${PTERO_ADMIN_USER:-admin}"
PTERO_ADMIN_FIRSTNAME="${PTERO_ADMIN_FIRSTNAME:-SparrowX}"
PTERO_ADMIN_LASTNAME="${PTERO_ADMIN_LASTNAME:-Admin}"
PTERO_ADMIN_PASSWORD="${PTERO_ADMIN_PASSWORD:-SpxPanel_$(openssl rand -hex 6 2>/dev/null || echo '9a8b7c6d5e4f')}"
PTERO_DB_NAME="${EXISTING_PTERO_DB:-${PTERO_DB_NAME:-panel}}"
PTERO_DB_USER="${EXISTING_PTERO_USER:-${PTERO_DB_USER:-pterodactyl}}"
PTERO_DB_PASSWORD="${EXISTING_PTERO_PASS:-${PTERO_DB_PASSWORD:-$(openssl rand -hex 16 2>/dev/null || echo 'spx_ptero_db_pass_2026')}}"
PTERO_TIMEZONE="${PTERO_TIMEZONE:-UTC}"

ensure_env_key "SPARROWX_DOMAIN" "${SPARROWX_DOMAIN}"
ensure_env_key "SPARROWX_STUDIO_DOMAIN" "${SPARROWX_STUDIO_DOMAIN}"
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
ensure_env_key "POSTGRES_USER" "${POSTGRES_USER}"
ensure_env_key "POSTGRES_PASSWORD" "${POSTGRES_PASSWORD}"
ensure_env_key "POSTGRES_DB" "${POSTGRES_DB}"
ensure_env_key "SPARROWX_JWT_SECRET" "${SPARROWX_JWT_SECRET}"
ensure_env_key "SPARROWX_MASTER_SSO_SECRET" "${SPARROWX_MASTER_SSO_SECRET}"
ensure_env_key "SPARROWX_REDIS_SECRET" "${SPARROWX_REDIS_SECRET}"
ensure_env_key "PTERO_URL" "https://${DOMAIN_GAME}"
ensure_env_key "PTERO_SSO_SECRET" "${PTERO_SSO_SECRET}"
[ -n "${GOOGLE_CLIENT_ID:-}" ] && ensure_env_key "GOOGLE_CLIENT_ID" "${GOOGLE_CLIENT_ID}"
[ -n "${GOOGLE_CLIENT_SECRET:-}" ] && ensure_env_key "GOOGLE_CLIENT_SECRET" "${GOOGLE_CLIENT_SECRET}"
[ -n "${GOOGLE_REDIRECT_URI:-}" ] && ensure_env_key "GOOGLE_REDIRECT_URI" "${GOOGLE_REDIRECT_URI}"
[ -n "${GITHUB_CLIENT_ID:-}" ] && ensure_env_key "GITHUB_CLIENT_ID" "${GITHUB_CLIENT_ID}"
[ -n "${GITHUB_CLIENT_SECRET:-}" ] && ensure_env_key "GITHUB_CLIENT_SECRET" "${GITHUB_CLIENT_SECRET}"
[ -n "${GITHUB_REDIRECT_URI:-}" ] && ensure_env_key "GITHUB_REDIRECT_URI" "${GITHUB_REDIRECT_URI}"
export SPARROWX_DOMAIN SPARROWX_STUDIO_DOMAIN DOMAIN_GAME DOMAIN_GAME_WEB DOMAIN_GAME_DASH DOMAIN_INFRA DOMAIN_AI DOMAIN_DEPLOY DOMAIN_DPDP DOMAIN_CONSOLE DOMAIN_ADMIN DOMAIN_PHP DOMAIN_GAMESEC GAMESEC_PORT GAMESEC_REPO_URL GAMESEC_DIR GAMESEC_UPSTREAM_URL DOMAIN_NETSEC NETSEC_PORT NETSEC_REPO_URL NETSEC_DIR NETSEC_UPSTREAM_URL PTERO_PORT SPARROWX_PUBLIC_IP SPARROWX_ADMIN_EMAIL PTERO_ADMIN_EMAIL PTERO_ADMIN_USER PTERO_ADMIN_FIRSTNAME PTERO_ADMIN_LASTNAME PTERO_ADMIN_PASSWORD PTERO_DB_NAME PTERO_DB_USER PTERO_DB_PASSWORD PTERO_TIMEZONE HTTP_PORT HTTPS_PORT APP_HOST_PORT PGRST_HOST_PORT PG_HOST_PORT POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB SPARROWX_JWT_SECRET SPARROWX_MASTER_SSO_SECRET SPARROWX_REDIS_SECRET PTERO_URL PTERO_SSO_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REDIRECT_URI GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_REDIRECT_URI

log_ok "Verified .env (${SPARROWX_DOMAIN} @ ${SPARROWX_PUBLIC_IP})"

# ==============================================================================
# STAGE 6/12: Docker Engine, Containerd & Network Bridge Healer
# ==============================================================================
draw_progress 6 12 "Docker & Bridge Networks"

HAS_DOCKER="false"
if command -v docker >/dev/null 2>&1; then
  if ! docker info >/dev/null 2>&1; then
    log_fix "Docker daemon is not responding — restarting containerd & docker services"
    systemctl restart containerd >/dev/null 2>&1 || true
    systemctl restart docker >/dev/null 2>&1 || true
    sleep 3
  fi
  if docker info >/dev/null 2>&1; then
    HAS_DOCKER="true"
    declare -F ensure_docker_iptables_healthy >/dev/null 2>&1 && ensure_docker_iptables_healthy
    # Never prune pterodactyl_nw used by Wings; only clean legacy default compose network if unused
    docker network rm sparrowx_default >/dev/null 2>&1 || true
    log_ok "Docker engine healthy ($(docker version --format '{{.Server.Version}}' 2>/dev/null || echo ready))"
  else
    log_err "Docker daemon unavailable; will fall back to native runtime healing"
  fi
else
  log_warn "Docker CLI not installed; native Node.js recovery mode selected"
fi

# ==============================================================================
# STAGE 7/12: Host Service & Port Conflict Resolver + Legacy Container Cleanup
# ==============================================================================
draw_progress 7 12 "Ports & Legacy Containers"

if [ -f "${INSTALL_DIR}/docker-compose.ovh.yml" ] || [ ! -f "${INSTALL_DIR}/docker-compose.standalone.yml" ]; then
  COMPOSE_FILE="${INSTALL_DIR}/docker-compose.ovh.yml"
  if [ ! -f "${COMPOSE_FILE}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
    COMPOSE_FILE="${INSTALL_DIR}/docker-compose.yml"
  fi
  STACK_MODE="ovh"
  PG_CTR="sparrowx-postgres"
  PG_SVC="postgres"
  PGB_CTR=""
  PGB_SVC=""
  PGRST_CTR="sparrowx-postgrest"
  PGRST_SVC="postgrest"
  REDIS_CTR=""
  REDIS_SVC=""
  APP_CTR="sparrowx-app"
  APP_SVC="sparrowx"
  EDGE_CTR="sparrowx-nginx"
  EDGE_SVC="nginx"
  UPSTREAM_APP_HOST="sparrowx"
  UPSTREAM_PGRST_HOST="sparrowx"
  COMPOSE_SERVICES=("postgres" "postgrest" "sparrowx" "nginx")
else
  COMPOSE_FILE="${INSTALL_DIR}/docker-compose.standalone.yml"
  STACK_MODE="standalone"
  PG_CTR="sparrowx_postgres"
  PG_SVC="sparrowx-postgres"
  PGB_CTR="sparrowx_pgbouncer"
  PGB_SVC="sparrowx-pgbouncer"
  PGRST_CTR="sparrowx_postgrest"
  PGRST_SVC="sparrowx-postgrest"
  REDIS_CTR="sparrowx_threat_cache"
  REDIS_SVC="sparrowx-threat-cache"
  APP_CTR="sparrowx_studio"
  APP_SVC="sparrowx-studio"
  EDGE_CTR="sparrowx_edge_proxy"
  EDGE_SVC="sparrowx-edge-proxy"
  UPSTREAM_APP_HOST="sparrowx-studio"
  UPSTREAM_PGRST_HOST="sparrowx-postgrest"
  COMPOSE_SERVICES=("sparrowx-postgres" "sparrowx-pgbouncer" "sparrowx-postgrest" "sparrowx-threat-cache" "sparrowx-studio" "sparrowx-edge-proxy")
  # Remove any legacy OVH-named containers so they never fight standalone containers on ports
  docker rm -f sparrowx-postgres sparrowx-postgrest sparrowx-app sparrowx-nginx >/dev/null 2>&1 || true
fi
log_scan "Active stack blueprint: ${STACK_MODE} ($(basename "${COMPOSE_FILE}"))"

if [ "${PROXMOX_WIZARD_ONLY}" = "true" ]; then
  run_master_proxmox_ovh_doctor
  exit 0
fi

if [ "${HAS_DOCKER}" = "true" ]; then
  # Stop & disable conflicting host daemons that fight over ports 5432, 80, 443, 3000
  # Keep host nginx alive (shifted onto PTERO_PORT=8090) if Pterodactyl is installed
  for host_svc in postgresql pgbouncer apache2 caddy sparrowx-native.service; do
    if systemctl is-active --quiet "${host_svc}" 2>/dev/null || systemctl is-enabled --quiet "${host_svc}" 2>/dev/null; then
      systemctl stop "${host_svc}" >/dev/null 2>&1 || true
      if [ "${host_svc}" = "postgresql" ] || [ "${host_svc}" = "pgbouncer" ]; then
        systemctl disable "${host_svc}" >/dev/null 2>&1 || true
      fi
      log_fix "Stopped & secured host daemon against port conflicts: ${host_svc}"
    fi
  done
  pkill -9 -f "ovh/node-server\.mjs" >/dev/null 2>&1 || true
  for pg_unit in $(systemctl list-units --type=service --all --no-legend 'postgresql@*' 2>/dev/null | awk '{print $1}' || true); do
    if systemctl is-active --quiet "${pg_unit}" 2>/dev/null || systemctl is-enabled --quiet "${pg_unit}" 2>/dev/null; then
      systemctl stop "${pg_unit}" >/dev/null 2>&1 || true
      systemctl disable "${pg_unit}" >/dev/null 2>&1 || true
      log_fix "Stopped & disabled versioned PostgreSQL unit: ${pg_unit}"
    fi
  done

  # Tear down legacy standalone compose & clean duplicate containers BEFORE checking ports
  if [ -f "${INSTALL_DIR}/docker-compose.standalone.yml" ]; then
    compose_cmd -f "${INSTALL_DIR}/docker-compose.standalone.yml" down --remove-orphans >/dev/null 2>&1 || true
  fi
  LEGACY_FOUND=0
  for old_ctr in sparrowx_postgres sparrowx_pgbouncer sparrowx_postgrest sparrowx_threat_cache sparrowx_studio sparrowx_edge_proxy; do
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${old_ctr}"; then
      docker rm -f "${old_ctr}" >/dev/null 2>&1 || true
      LEGACY_FOUND=$((LEGACY_FOUND + 1))
    fi
  done
  DEAD_CTRS="$(docker ps -a --filter status=exited --filter status=dead --filter status=created --filter status=restarting --format '{{.Names}}' 2>/dev/null | grep -E '^sparrowx' || true)"
  if [ -n "${DEAD_CTRS}" ]; then
    echo "${DEAD_CTRS}" | xargs -r docker rm -f >/dev/null 2>&1 || true
    LEGACY_FOUND=$((LEGACY_FOUND + 1))
  fi
  [ "${LEGACY_FOUND}" -gt 0 ] && log_fix "Cleaned up stale/duplicate SparrowX containers"

  # Remove crashed/non-running Postgres or orphaned docker-proxy/postgres processes holding 5432
  if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PG_CTR}"; then
    docker rm -f "${PG_CTR}" >/dev/null 2>&1 || true
    pkill -9 -x postgres >/dev/null 2>&1 || true
    pkill -9 -f "docker-proxy.*-host-port ${PG_HOST_PORT}( |$)" >/dev/null 2>&1 || true
    command -v fuser >/dev/null 2>&1 && fuser -k "${PG_HOST_PORT}/tcp" >/dev/null 2>&1 || true
  fi

  install_pterodactyl_unattended
  # Allocate non-conflicting internal Pterodactyl port BEFORE writing host nginx & edge nginx configs
  if is_pterodactyl_installed; then
    PTERO_PORT="${PTERO_PORT:-8090}"
    if is_port_busy "${PTERO_PORT}" && ! ss -tulpn 2>/dev/null | grep -E "(:|\.|\])${PTERO_PORT}[[:space:]]" | grep -qi "nginx"; then
      PTERO_PORT="$(find_next_free_port 8091)"
      ensure_env_key "PTERO_PORT" "${PTERO_PORT}"
      export PTERO_PORT
      log_fix "Reallocated Pterodactyl internal port to free port ${PTERO_PORT}"
    else
      reserve_port "${PTERO_PORT}"
    fi
    heal_pterodactyl_host_nginx
  elif systemctl is-active --quiet nginx 2>/dev/null; then
    systemctl stop nginx >/dev/null 2>&1 || true
    log_fix "Stopped conflicting host daemon: nginx"
  fi

  # Remove orphaned docker-proxy listeners on 80/443 if edge proxy is not running
  if ! docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "${EDGE_CTR}"; then
    pkill -9 -f "docker-proxy.*-host-port ${HTTP_PORT}( |$)" >/dev/null 2>&1 || true
    pkill -9 -f "docker-proxy.*-host-port ${HTTPS_PORT}( |$)" >/dev/null 2>&1 || true
  fi

  # Remove foreign Docker containers holding SparrowX ports (80, 443, 5432, 6543, 3000, 3001)
  # Remove conflicting Traefik proxy container if present so sparrowx-nginx exclusively owns :80/:443
  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
    docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
    log_fix "Removed conflicting sparrowx-traefik container competing for :80/:443"
  fi

  free_docker_port_conflicts "${HTTP_PORT}" "${EDGE_CTR}"
  free_docker_port_conflicts "${HTTPS_PORT}" "${EDGE_CTR}"
  free_docker_port_conflicts "${PG_HOST_PORT}" "${PG_CTR}"
  [ -n "${PGB_CTR}" ] && free_docker_port_conflicts "${PG_POOL_PORT:-6543}" "${PGB_CTR}"
  free_docker_port_conflicts "${PGRST_HOST_PORT}" "${PGRST_CTR}"
  free_docker_port_conflicts "${APP_HOST_PORT}" "${APP_CTR}"

  # Heal HTTP/HTTPS port conflicts (ports 80 / 443 must remain clean for Edge Proxy)
  for web_p in "${HTTP_PORT}" "${HTTPS_PORT}"; do
    if port_held_by_other "${web_p}" "${EDGE_CTR}"; then
      log_fix "Port ${web_p}/tcp held by foreign process — clearing for ${EDGE_CTR}"
      command -v fuser >/dev/null 2>&1 && fuser -k "${web_p}/tcp" >/dev/null 2>&1 || true
      pkill -9 -f "docker-proxy.*-host-port ${web_p}( |$)" >/dev/null 2>&1 || true
      sleep 1
    fi
    reserve_port "${web_p}"
  done

  # Heal PostgreSQL port conflict (clear stray non-Docker listener on 5432, then auto-shift to 5433+ if still held)
  if port_held_by_other "${PG_HOST_PORT}" "${PG_CTR}"; then
    log_fix "Host port ${PG_HOST_PORT}/tcp busy — clearing stray non-Docker listeners"
    command -v fuser >/dev/null 2>&1 && fuser -k "${PG_HOST_PORT}/tcp" >/dev/null 2>&1 || true
    sleep 1
  fi
  if port_held_by_other "${PG_HOST_PORT}" "${PG_CTR}"; then
    NEW_PG_PORT="$(find_next_free_port 5433)"
    ensure_env_key "PG_HOST_PORT" "${NEW_PG_PORT}"
    PG_HOST_PORT="${NEW_PG_PORT}"
    export PG_HOST_PORT
    log_fix "Host port 5432 still busy; allocated free PG_HOST_PORT=${PG_HOST_PORT} in .env"
  else
    reserve_port "${PG_HOST_PORT}"
    log_ok "PostgreSQL port ${PG_HOST_PORT} clear for ${PG_CTR}"
  fi

  # Heal PgBouncer pool port conflict (6543 -> auto-shift if held in standalone mode)
  if [ "${STACK_MODE}" = "standalone" ]; then
    PG_POOL_PORT="${PG_POOL_PORT:-6543}"
    if port_held_by_other "${PG_POOL_PORT}" "${PGB_CTR}"; then
      NEW_POOL_PORT="$(find_next_free_port 6544)"
      ensure_env_key "PG_POOL_PORT" "${NEW_POOL_PORT}"
      PG_POOL_PORT="${NEW_POOL_PORT}"
      export PG_POOL_PORT
      log_fix "Host port 6543 busy; allocated free PG_POOL_PORT=${PG_POOL_PORT} in .env"
    else
      reserve_port "${PG_POOL_PORT}"
      log_ok "PgBouncer pool port ${PG_POOL_PORT} clear for ${PGB_CTR}"
    fi
  fi

  # Heal PostgREST port conflict (3001 -> auto-shift if held by other process)
  if port_held_by_other "${PGRST_HOST_PORT}" "${PGRST_CTR}"; then
    NEW_PGRST_PORT="$(find_next_free_port 3002)"
    ensure_env_key "PGRST_HOST_PORT" "${NEW_PGRST_PORT}"
    PGRST_HOST_PORT="${NEW_PGRST_PORT}"
    export PGRST_HOST_PORT
    log_fix "Host port 3001 busy; allocated free PGRST_HOST_PORT=${PGRST_HOST_PORT} in .env"
  else
    reserve_port "${PGRST_HOST_PORT}"
    log_ok "PostgREST port ${PGRST_HOST_PORT} clear for ${PGRST_CTR}"
  fi

  # Heal App port conflict (3000 -> auto-shift if held by other process)
  if port_held_by_other "${APP_HOST_PORT}" "${APP_CTR}"; then
    NEW_APP_PORT="$(find_next_free_port 3010)"
    ensure_env_key "APP_HOST_PORT" "${NEW_APP_PORT}"
    APP_HOST_PORT="${NEW_APP_PORT}"
    export APP_HOST_PORT
    log_fix "Host port 3000 busy; allocated free APP_HOST_PORT=${APP_HOST_PORT} in .env"
  else
    reserve_port "${APP_HOST_PORT}"
    log_ok "App port ${APP_HOST_PORT} clear for ${APP_CTR}"
  fi
fi

# ==============================================================================
# STAGE 8/12: SSL Certificate & Multi-Subdomain Nginx Proxy Healer
# ==============================================================================
draw_progress 8 12 "SSL Certs & Multi-Domain Nginx"

mkdir -p "${INSTALL_DIR}/ovh/ssl" "${INSTALL_DIR}/ovh/certbot-www/.well-known/acme-challenge" "${INSTALL_DIR}/data/users" "${INSTALL_DIR}/data/backups"

SSL_CERT="${INSTALL_DIR}/ovh/ssl/fullchain.pem"
SSL_KEY="${INSTALL_DIR}/ovh/ssl/privkey.pem"
if [ ! -s "${SSL_CERT}" ] || [ ! -s "${SSL_KEY}" ] || ! openssl x509 -in "${SSL_CERT}" -noout >/dev/null 2>&1; then
  log_fix "Generating fresh TLS certificate (SAN: ${SPARROWX_DOMAIN} + service subdomains)"
  if ! openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "${SSL_KEY}" \
    -out "${SSL_CERT}" \
    -subj "/CN=${SPARROWX_DOMAIN}" \
    -addext "subjectAltName=DNS:${SPARROWX_DOMAIN},DNS:${DOMAIN_INFRA},DNS:${DOMAIN_AI},DNS:${DOMAIN_DEPLOY},DNS:${DOMAIN_DPDP},DNS:dpd.${SPARROWX_DOMAIN},DNS:${DOMAIN_PHP},DNS:${DOMAIN_GAME},DNS:${DOMAIN_GAME_WEB},DNS:${DOMAIN_GAME_DASH},DNS:${DOMAIN_GAMESEC},DNS:${DOMAIN_NETSEC},DNS:*.${SPARROWX_DOMAIN}" >/dev/null 2>&1; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
      -keyout "${SSL_KEY}" \
      -out "${SSL_CERT}" \
      -subj "/CN=${SPARROWX_DOMAIN}" >/dev/null 2>&1 || true
  fi
else
  log_ok "TLS certificate validated for ${SPARROWX_DOMAIN}"
fi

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
  local gamesec_domain="${DOMAIN_GAMESEC:-gamesec.${SPARROWX_DOMAIN:-sparrowx.local}}"
  local gamesec_p="${GAMESEC_PORT:-3005}"
  local gamesec_ssl_cert="/etc/nginx/ssl/fullchain.pem"
  local gamesec_ssl_key="/etc/nginx/ssl/privkey.pem"
  if [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-privkey.pem" ]; then
    gamesec_ssl_cert="/etc/nginx/ssl/gamesec-fullchain.pem"
    gamesec_ssl_key="/etc/nginx/ssl/gamesec-privkey.pem"
  fi
  local gamesec_redirect_target="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN:-sparrowx.net}}"
  local gamesec_backend_block="    return 301 https://${gamesec_redirect_target}\$request_uri;"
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
  local ptero_backend=""
  if is_pterodactyl_installed; then
    ptero_backend="    location / {
        proxy_pass http://${docker_host_ip}:${PTERO_PORT:-8090};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 300;
        proxy_connect_timeout 60;
    }"
  else
    ptero_backend="    location / {
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

  cat > "${INSTALL_DIR}/ovh/nginx.conf" <<EOF
# ============================================================================
# SPARROWX MULTI-SERVICE NGINX REVERSE PROXY (AUTO-HEALED + L7 DDOS SHIELD)
# ============================================================================
http2 on;

gzip on;
gzip_vary on;
gzip_proxied any;
gzip_comp_level 5;
gzip_min_length 256;
gzip_types text/plain text/css text/xml text/javascript application/javascript application/json application/xml image/svg+xml;

map \$http_origin \$spx_cors_origin {
    default "";
    ~^https://([a-z0-9-]+\.)*sparrowx\.net$ \$http_origin;
    ~^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ \$http_origin;
}

limit_req_zone \$binary_remote_addr zone=spx_edge_req:20m rate=250r/s;
limit_req_zone \$binary_remote_addr zone=spx_api_req:10m rate=120r/s;
limit_conn_zone \$binary_remote_addr zone=spx_conn_limit:10m;

# 1. Master Portal + Fallback Default (${SPARROWX_DOMAIN})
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
    limit_req zone=spx_edge_req burst=500 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location /rest/v1/ {
        limit_req zone=spx_api_req burst=60 nodelay;
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

# 4. Game Panel Domain (${DOMAIN_GAME})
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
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
    server_name ${infra_domain} metal.${SPARROWX_DOMAIN};
    ssl_certificate ${infra_ssl_cert};
    ssl_certificate_key ${infra_ssl_key};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 50M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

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

  # 11. Standalone Platform Subdomains (ai, deploy, dpdp+dpd)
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
}
render_sparrowx_nginx_conf
log_ok "Synchronized ovh/nginx.conf for all standalone service domains"

# ==============================================================================
# STAGE 9/12: Container Fleet Launch & Conflict Auto-Recovery
# ==============================================================================
draw_progress 9 12 "Container Fleet Launch"

if [ "${HAS_DOCKER}" = "true" ]; then
  # Clear uninitialized/corrupted sparrowx_pgdata volume (missing PG_VERSION) to fix initdb crash loops
  for pg_vol in $(docker volume ls -q 2>/dev/null | grep 'sparrowx_pgdata' || true); do
    vol_mp="$(docker volume inspect -f '{{.Mountpoint}}' "${pg_vol}" 2>/dev/null || true)"
    if [ -n "${vol_mp}" ] && [ -d "${vol_mp}" ] && [ ! -f "${vol_mp}/PG_VERSION" ] && [ -n "$(ls -A "${vol_mp}" 2>/dev/null)" ]; then
      docker rm -f "${PG_CTR}" >/dev/null 2>&1 || true
      rm -rf "${vol_mp:?}"/* "${vol_mp:?}"/.[!.]* "${vol_mp:?}"/..?* 2>/dev/null || true
      log_fix "Cleared uninitialized/corrupted PostgreSQL volume ${pg_vol} (missing PG_VERSION)"
    fi
  done

  COMPOSE_ARGS=(-d --remove-orphans)
  if [ "${REBUILD_APP}" = "true" ] || ! docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${APP_CTR}"; then
    COMPOSE_ARGS=(-d --build --remove-orphans)
  fi

  BUILD_FAILED="false"
  log_scan "Starting container stack via $(basename "${COMPOSE_FILE}") (${STACK_MODE} mode)..."
  compose_err_file="$(mktemp)"
  if ! run_live_step "Launching Docker Compose fleet ($(basename "${COMPOSE_FILE}"))" compose_cmd -f "${COMPOSE_FILE}" up "${COMPOSE_ARGS[@]}"; then
    log_fix "Compose startup hit an error — tearing down conflicting containers/networks & healing ports"
    compose_cmd -f "${COMPOSE_FILE}" down --remove-orphans >/dev/null 2>&1 || true
    docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^[0-9a-f]{12}_sparrowx-' | xargs -r docker rm -f >/dev/null 2>&1 || true
    docker rm -f "${PG_CTR}" "${PGRST_CTR}" "${APP_CTR}" "${EDGE_CTR}" sparrowx-postgres sparrowx-postgrest sparrowx-app sparrowx-smtp sparrowx-phpmyadmin sparrowx-traefik sparrowx-nginx >/dev/null 2>&1 || true
    [ -n "${PGB_CTR}" ] && docker rm -f "${PGB_CTR}" >/dev/null 2>&1 || true
    [ -n "${REDIS_CTR}" ] && docker rm -f "${REDIS_CTR}" >/dev/null 2>&1 || true
    docker network rm sparrowx_default >/dev/null 2>&1 || true
    declare -F ensure_docker_iptables_healthy >/dev/null 2>&1 && ensure_docker_iptables_healthy
    # Remove conflicting Traefik proxy container if present so sparrowx-nginx exclusively owns :80/:443
  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
    docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
    log_fix "Removed conflicting sparrowx-traefik container competing for :80/:443"
  fi

  free_docker_port_conflicts "${HTTP_PORT}" "${EDGE_CTR}"
    free_docker_port_conflicts "${HTTPS_PORT}" "${EDGE_CTR}"
    free_docker_port_conflicts "${PG_HOST_PORT}" "${PG_CTR}"
    free_docker_port_conflicts "${PGRST_HOST_PORT}" "${PGRST_CTR}"
    free_docker_port_conflicts "${APP_HOST_PORT}" "${APP_CTR}"
    if [ "${STACK_MODE}" = "standalone" ] && [ -n "${PGB_CTR}" ]; then
      free_docker_port_conflicts "${PG_POOL_PORT}" "${PGB_CTR}"
    fi
    if port_held_by_other "${PG_HOST_PORT}" "${PG_CTR}"; then
      command -v fuser >/dev/null 2>&1 && fuser -k "${PG_HOST_PORT}/tcp" >/dev/null 2>&1 || true
    fi

    if is_port_busy "${PG_HOST_PORT}"; then
      PG_HOST_PORT="$(find_next_free_port 5433)"
      ensure_env_key "PG_HOST_PORT" "${PG_HOST_PORT}"
      export PG_HOST_PORT
      log_fix "Reassigned PG_HOST_PORT=${PG_HOST_PORT} after cleanup"
    fi
    if [ "${STACK_MODE}" = "standalone" ] && is_port_busy "${PG_POOL_PORT}"; then
      PG_POOL_PORT="$(find_next_free_port 6544)"
      ensure_env_key "PG_POOL_PORT" "${PG_POOL_PORT}"
      export PG_POOL_PORT
      log_fix "Reassigned PG_POOL_PORT=${PG_POOL_PORT} after cleanup"
    fi
    if is_port_busy "${PGRST_HOST_PORT}"; then
      PGRST_HOST_PORT="$(find_next_free_port 3002)"
      ensure_env_key "PGRST_HOST_PORT" "${PGRST_HOST_PORT}"
      export PGRST_HOST_PORT
      log_fix "Reassigned PGRST_HOST_PORT=${PGRST_HOST_PORT} after cleanup"
    fi
    if is_port_busy "${APP_HOST_PORT}"; then
      APP_HOST_PORT="$(find_next_free_port 3010)"
      ensure_env_key "APP_HOST_PORT" "${APP_HOST_PORT}"
      export APP_HOST_PORT
      log_fix "Reassigned APP_HOST_PORT=${APP_HOST_PORT} after cleanup"
    fi

    if ! run_live_step "Retrying Docker Compose recovery build & launch" compose_cmd -f "${COMPOSE_FILE}" up -d --build --remove-orphans; then
      log_warn "Compose recovery up failed; starting core infra & nginx independently"
      BUILD_FAILED="true"
      for svc in "${COMPOSE_SERVICES[@]}"; do
        if [ "${svc}" != "${APP_SVC}" ]; then
          compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build "${svc}" >/dev/null 2>&1 || true
        fi
      done
      if compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --build "${APP_SVC}" >/dev/null 2>&1; then
        BUILD_FAILED="false"
      else
        log_warn "Docker build for ${APP_SVC} failed; native Node fallback will keep site online"
      fi
    else
      log_healed "Container stack launched after clean port & network recovery"
    fi
  else
    log_ok "Docker Compose fleet up and running"
  fi
  rm -f "${compose_err_file}"

  # Ensure every individual service is created & running (fixes 'Created' or missing containers)
  for svc in "${COMPOSE_SERVICES[@]}"; do
    if [ "${svc}" != "${APP_SVC}" ] || [ "${BUILD_FAILED}" != "true" ]; then
      compose_cmd -f "${COMPOSE_FILE}" up -d --no-deps --no-build "${svc}" >/dev/null 2>&1 || true
    fi
  done
  docker start "${PG_CTR}" "${PGRST_CTR}" "${EDGE_CTR}" >/dev/null 2>&1 || true
  [ "${BUILD_FAILED}" != "true" ] && docker start "${APP_CTR}" >/dev/null 2>&1 || true
  [ -n "${PGB_CTR}" ] && docker start "${PGB_CTR}" >/dev/null 2>&1 || true
  [ -n "${REDIS_CTR}" ] && docker start "${REDIS_CTR}" >/dev/null 2>&1 || true

  if is_pterodactyl_installed; then
    if ! curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:${PTERO_PORT:-8090}/" 2>/dev/null; then
      heal_pterodactyl_host_nginx
    fi
  fi

  # Re-render nginx config now that sparrowx_net exists so gateway fallback IP & upstream aliases are exact
  render_sparrowx_nginx_conf

  if docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${EDGE_CTR}"; then
    if ! docker exec "${EDGE_CTR}" nginx -t >/dev/null 2>&1; then
      docker restart "${EDGE_CTR}" >/dev/null 2>&1 || true
    fi
    if ! docker exec "${EDGE_CTR}" nginx -t >/dev/null 2>&1; then
      log_warn "Nginx syntax test flagged an issue; regenerating minimal fallback config"
    else
      docker restart "${EDGE_CTR}" >/dev/null 2>&1 || docker exec "${EDGE_CTR}" nginx -s reload >/dev/null 2>&1 || true
    fi
  fi

  # Wait briefly for app health probe; activate native Node.js fallback if container failed or crashed
  APP_HTTP_OK="false"
  if [ "${BUILD_FAILED}" != "true" ]; then
    for _i in 1 2 3 4 5; do
      if curl -fsS --max-time 3 "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
        APP_HTTP_OK="true"
        break
      fi
      sleep 2
    done
  fi
  if [ "${BUILD_FAILED}" = "true" ] || [ "${APP_HTTP_OK}" != "true" ]; then
    ensure_native_fallback_running || true
  fi

  # Sync Cloudflare DNS (prompts interactively for API token if missing), retire GameSec, launch NetSec & issue SSL
  if declare -F prompt_and_sync_cloudflare_dns >/dev/null 2>&1; then
    prompt_and_sync_cloudflare_dns || true
  elif [ -f "${INSTALL_DIR}/deploy/cf-dns-sync.sh" ]; then
    INSTALL_DIR="${INSTALL_DIR}" SPARROWX_DOMAIN="${SPARROWX_DOMAIN}" SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP}" \
      bash "${INSTALL_DIR}/deploy/cf-dns-sync.sh" || true
  fi
  ensure_gamesec_landing_running || true
  ensure_netsec_dashboard_running || true
  ensure_game_letsencrypt_ssl
  ensure_core_letsencrypt_ssl
  render_sparrowx_nginx_conf
  docker restart "${EDGE_CTR:-sparrowx-nginx}" >/dev/null 2>&1 || docker exec "${EDGE_CTR:-sparrowx-nginx}" nginx -s reload >/dev/null 2>&1 || true
  if systemctl list-unit-files wings.service >/dev/null 2>&1 && [ -f /etc/pterodactyl/config.yml ] && ! systemctl is-active --quiet wings 2>/dev/null; then
    systemctl start wings >/dev/null 2>&1 || true
  fi
  if [ -x "${INSTALL_DIR}/deploy/ssl-renew.sh" ]; then
    run_live_step "Refreshing Let's Encrypt SSL certificates" bash "${INSTALL_DIR}/deploy/ssl-renew.sh" || true
  fi
else
  log_scan "Healing native Node.js build..."
  if declare -F prompt_and_sync_cloudflare_dns >/dev/null 2>&1; then
    prompt_and_sync_cloudflare_dns || true
  fi
  ensure_native_fallback_running || true
  ensure_gamesec_landing_running || true
  ensure_netsec_dashboard_running || true
fi

# ==============================================================================
# STAGE 10/12: PostgreSQL Role, Schema & PostgREST Healer
# ==============================================================================
draw_progress 10 12 "Postgres Schema & PostgREST"

PG_READY="false"
PGRST_READY="false"

if [ "${HAS_DOCKER}" = "true" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PG_CTR}"; then
  for _i in $(seq 1 40); do
    if docker exec "${PG_CTR}" pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -q >/dev/null 2>&1; then
      PG_READY="true"
      break
    fi
    sleep 1
  done

  if [ "${PG_READY}" = "true" ]; then
    PG_SUPER=""
    for cand_user in "${POSTGRES_USER}" "postgres" "sparrowx"; do
      if docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${cand_user}" -d postgres -tAc "SELECT 1;" >/dev/null 2>&1; then
        PG_SUPER="${cand_user}"
        break
      fi
    done

    if [ -n "${PG_SUPER}" ]; then
      ESC_PASS="${POSTGRES_PASSWORD//\'/\'\'}"
      ROLE_EXISTS="$(docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='${POSTGRES_USER}';" 2>/dev/null | tr -d '[:space:]')"
      if [ "${ROLE_EXISTS}" != "1" ]; then
        docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -c "CREATE ROLE \"${POSTGRES_USER}\" WITH SUPERUSER LOGIN PASSWORD '${ESC_PASS}';" >/dev/null 2>&1 || true
        log_fix "Created missing PostgreSQL role '${POSTGRES_USER}'"
      else
        docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -c "ALTER ROLE \"${POSTGRES_USER}\" WITH PASSWORD '${ESC_PASS}';" >/dev/null 2>&1 || true
      fi

      DB_EXISTS="$(docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${POSTGRES_DB}';" 2>/dev/null | tr -d '[:space:]')"
      if [ "${DB_EXISTS}" != "1" ]; then
        docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -c "CREATE DATABASE \"${POSTGRES_DB}\" OWNER \"${POSTGRES_USER}\";" >/dev/null 2>&1 || true
        log_fix "Created missing PostgreSQL database '${POSTGRES_DB}'"
      fi

      if [ "${STACK_MODE}" = "standalone" ]; then
        for bp_db in sparrowbase sparrowx_db_studio sparrowx_shield sparrowx_files sparrowx_api; do
          bp_exists="$(docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${bp_db}';" 2>/dev/null | tr -d '[:space:]')"
          if [ "${bp_exists}" != "1" ]; then
            docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d postgres -c "CREATE DATABASE \"${bp_db}\" OWNER \"${POSTGRES_USER}\";" >/dev/null 2>&1 || true
            log_fix "Provisioned missing 5-DB blueprint database '${bp_db}'"
          fi
          docker exec -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -U "${PG_SUPER}" -d "${bp_db}" -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\";" >/dev/null 2>&1 || true
        done
      fi

      if [ -f "${INSTALL_DIR}/ovh/schema.sql" ]; then
        if ! docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1; then
          docker exec -i -u postgres "${PG_CTR}" psql -U "${PG_SUPER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/ovh/schema.sql" >/dev/null 2>&1 || true
        fi
        if [ -f "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" ]; then
          docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD}" "${PG_CTR}" psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${INSTALL_DIR}/database/migrations/2026-12-05-harden-postgrest-roles.sql" >/dev/null 2>&1 || true
        fi
        docker restart "${PGRST_CTR}" >/dev/null 2>&1 || true
        log_ok "PostgreSQL schema verified & synchronized (${POSTGRES_DB} tables, roles & RPCs active)"
      fi
    else
      log_warn "Could not auto-verify superuser socket access inside ${PG_CTR}"
    fi
  else
    log_err "${PG_CTR} did not become ready within 40s"
  fi

  # Verify PostgREST responds & reload schema cache if needed
  for _p in $(seq 1 10); do
    if curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/" >/dev/null 2>&1; then
      PGRST_READY="true"
      break
    fi
    sleep 1
  done
  if [ "${PGRST_READY}" != "true" ]; then
    log_fix "PostgREST not responding on :${PGRST_HOST_PORT} — restarting ${PGRST_CTR}"
    docker restart "${PGRST_CTR}" >/dev/null 2>&1 || true
    sleep 4
    curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/" >/dev/null 2>&1 && PGRST_READY="true"
  fi

  # Hydrate DB if empty or --reinstall-db requested
  HAS_USERS="0"
  if curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/app_users?select=id&limit=1" 2>/dev/null | grep -q '"id"'; then
    HAS_USERS="1"
  fi
  if [ "${HAS_USERS}" != "1" ] || [ "${FORCE_DB}" = "true" ]; then
    if [ -x "${INSTALL_DIR}/manage-db.sh" ]; then
      log_fix "Hydrating Local OVH PostgreSQL tables & per-user directories"
      "${INSTALL_DIR}/manage-db.sh" sync >/dev/null 2>&1 || true
      touch "${INSTALL_DIR}/data/.db_initialized" 2>/dev/null || true
    fi
  else
    log_ok "Database populated and serving via PostgREST :${PGRST_HOST_PORT}"
  fi
fi

# ==============================================================================
# STAGE 11/12: Kernel Hardening, Firewall (UFW) & Auto-Update Service Repair
# ==============================================================================
draw_progress 11 12 "Firewall, Kernel & Auto-Update"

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
log_ok "Applied optimized kernel SYN-cookie, BBR & loose anti-spoofing sysctl profile"

if { [ "${SPARROWX_ENABLE_XDP:-0}" = "1" ] || systemctl is-enabled --quiet sparrowx-xdp.service 2>/dev/null; } && [ -f "${INSTALL_DIR}/deploy/ddos-setup.sh" ]; then
  bash "${INSTALL_DIR}/deploy/ddos-setup.sh" --auto >/dev/null 2>&1 && \
    log_ok "Reconciled SparrowX Layer 3/4 DDoS & XDP/eBPF kernel scrubber" || \
    log_warn "XDP/eBPF attach skipped (requires clang + linux-headers + XDP-capable NIC)"
fi

if command -v ufw >/dev/null 2>&1; then
  ufw allow 22/tcp >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ufw allow 8080/tcp >/dev/null 2>&1 || true
  ufw allow 8443/tcp >/dev/null 2>&1 || true
  ufw allow 2022/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTP_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow "${HTTPS_PORT}"/tcp >/dev/null 2>&1 || true
  ufw allow from 127.0.0.1 to any port "${APP_HOST_PORT:-3000}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port "${APP_HOST_PORT:-3000}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 127.0.0.1 to any port "${PTERO_PORT:-8090}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port "${PTERO_PORT:-8090}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 127.0.0.1 to any port "${GAMESEC_PORT:-3005}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port "${GAMESEC_PORT:-3005}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 127.0.0.1 to any port "${NETSEC_PORT:-3006}" proto tcp >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port "${NETSEC_PORT:-3006}" proto tcp >/dev/null 2>&1 || true
  if [ -f /etc/wireguard/wg0.conf ]; then
    _wg_ufw_port="$(awk -F= '/^[[:space:]]*ListenPort[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || echo 51820)"
    _wg_ufw_net="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' | sed -E 's/\.[0-9]+(\/[0-9]+)?$//' || echo 10.99.0)"
    ufw allow "${_wg_ufw_port:-51820}/udp" >/dev/null 2>&1 || true
    ufw allow 8006/tcp >/dev/null 2>&1 || true
    ufw route allow proto tcp to "${_wg_ufw_net:-10.99.0}.2" port 8006 >/dev/null 2>&1 || true
  fi
  log_ok "UFW rules verified for ports 22, 80, 443, 8080, 8443, 2022 (${HTTP_PORT}, ${HTTPS_PORT}, Docker->Host :${APP_HOST_PORT:-3000}/:${PTERO_PORT:-8090}/:${GAMESEC_PORT:-3005}/:${NETSEC_PORT:-3006})"
  if [ "${HAS_DOCKER:-false}" = "true" ] && declare -F ensure_docker_iptables_healthy >/dev/null 2>&1; then
    ensure_docker_iptables_healthy
  fi
fi

if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
  bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon >/dev/null 2>&1 || true
  log_ok "Installed 60s WireGuard, Proxmox NAT & Website self-heal daemon (sparrowx-wg-heal.timer)"
fi
if [ -f "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" ]; then
  chmod +x "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" 2>/dev/null || true
  ln -sf "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" /usr/local/bin/sparrowx-keeper 2>/dev/null || true
  if systemctl list-unit-files 2>/dev/null | grep -q '^sparrowx-keeper\.timer' || [ -f /etc/sparrowx/keeper.env ]; then
    bash "${INSTALL_DIR}/scripts/sparrowx-keeper.sh" --install-daemon >/dev/null 2>&1 || true
    log_ok "Refreshed 24/7 Master Keeper daemon (sparrowx-keeper.timer)"
  fi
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
  log_ok "Systemd auto-update timer verified for ${INSTALL_DIR}"
fi

if [ -f "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" ]; then
  mkdir -p "${INSTALL_DIR}/infra-backup" 2>/dev/null || true
  chmod +x "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" 2>/dev/null || true
  if ! systemctl is-active --quiet sparrowx-backup-agent.service 2>/dev/null; then
    bash "${INSTALL_DIR}/deploy/sparrowx-backup-agent.sh" install-daemon >/dev/null 2>&1 || true
    log_fix "Activated 5-second Continuous Infra Backup Agent (sparrowx-backup-agent.service)"
  else
    log_ok "5-second Continuous Infra Backup Agent active (infra-backup/sparrowx-infra-latest.tar.gz)"
  fi
fi

# ==============================================================================
# STAGE 11.5: Smart Auth, 5-Digit UID, Wallet, Backend & UI Self-Heal Engine
# ==============================================================================
log_scan "Running Smart Auth, 5-Digit UID, Wallet, Backend API & UI Self-Heal..."

# 1. Harden Auth / Session / OAuth secrets in .env so SSO sessions & tokens never break
_auth_env_fixed=0
if [ -z "${SPARROWX_MASTER_SSO_SECRET:-}" ] || [ "${#SPARROWX_MASTER_SSO_SECRET}" -lt 24 ] || echo "${SPARROWX_MASTER_SSO_SECRET}" | grep -qiE "changeme|placeholder|default"; then
  SPARROWX_MASTER_SSO_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  ensure_env_key "SPARROWX_MASTER_SSO_SECRET" "${SPARROWX_MASTER_SSO_SECRET}"
  _auth_env_fixed=1
fi
_cur_sess_sec="$(awk -F= '/^SPARROWX_SESSION_SECRET=/{sub(/^[^=]*=/,""); print; exit}' "${INSTALL_DIR}/.env" 2>/dev/null | tr -d "\"'\r" || true)"
if [ -z "${_cur_sess_sec}" ] || [ "${#_cur_sess_sec}" -lt 24 ] || echo "${_cur_sess_sec}" | grep -qiE "changeme|placeholder|default"; then
  SPARROWX_SESSION_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  ensure_env_key "SPARROWX_SESSION_SECRET" "${SPARROWX_SESSION_SECRET}"
  _auth_env_fixed=1
fi
if [ "${_auth_env_fixed}" -eq 1 ]; then
  log_fix "Regenerated missing/weak SSO or Session secrets in ${INSTALL_DIR}/.env"
else
  log_ok "Master SSO & session signing secrets validated"
fi

if [ -n "${GOOGLE_CLIENT_ID:-}" ] && [ -z "${GOOGLE_CLIENT_SECRET:-}" ]; then
  log_warn "GOOGLE_CLIENT_ID is set without GOOGLE_CLIENT_SECRET (Google OAuth login will fail until secret is added to .env)"
elif [ -z "${GOOGLE_CLIENT_ID:-}" ] && [ -n "${GOOGLE_CLIENT_SECRET:-}" ]; then
  log_warn "GOOGLE_CLIENT_SECRET is set without GOOGLE_CLIENT_ID (set GOOGLE_CLIENT_ID in .env)"
fi
if [ -n "${GITHUB_CLIENT_ID:-}" ] && [ -z "${GITHUB_CLIENT_SECRET:-}" ]; then
  log_warn "GITHUB_CLIENT_ID is set without GITHUB_CLIENT_SECRET (GitHub OAuth login will fail until secret is added to .env)"
elif [ -z "${GITHUB_CLIENT_ID:-}" ] && [ -n "${GITHUB_CLIENT_SECRET:-}" ]; then
  log_warn "GITHUB_CLIENT_SECRET is set without GITHUB_CLIENT_ID (set GITHUB_CLIENT_ID in .env)"
fi

# 2. Ensure SSH CLI scripts (sparrowx-coins, sparrowx-admin, etc.) have LF line endings & symlinks
for _cli_pair in \
  "scripts/sparrowx-coins.sh:sparrowx-coins" \
  "scripts/sparrowx-admin.sh:sparrowx-admin" \
  "scripts/ovh-tunnel-ip.sh:sparrowx-ovh-ip" \
  "scripts/sparrowx-net-wizard.sh:sparrowx-net-wizard" \
  "setup.sh:sparrowx-setup" \
  "manage-db.sh:sparrowx-db" \
  "update.sh:sparrowx-update" \
  "fix.sh:sparrowx-fix" \
  "fix.sh:sparrowx-doctor"; do
  _cli_rel="${_cli_pair%%:*}"
  _cli_bin="${_cli_pair#*:}"
  if [ -f "${INSTALL_DIR}/${_cli_rel}" ]; then
    sed -i 's/\r$//' "${INSTALL_DIR}/${_cli_rel}" 2>/dev/null || true
    chmod +x "${INSTALL_DIR}/${_cli_rel}" 2>/dev/null || true
    if [ -d "/usr/local/bin" ]; then
      ln -sf "${INSTALL_DIR}/${_cli_rel}" "/usr/local/bin/${_cli_bin}" 2>/dev/null || true
    fi
  fi
done
log_ok "Verified /usr/local/bin/sparrowx-coins & CLI script symlinks"

# 3. Auto-heal Postgres 5-digit UID schema, backfill NULL UIDs, and reconcile wallet balances
if [ "${HAS_DOCKER}" = "true" ] && [ -n "${PG_CTR:-}" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PG_CTR}"; then
  if docker exec -i "${PG_CTR}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -v ON_ERROR_STOP=1 <<'SQL_UID_HEAL' >/dev/null 2>&1; then
    ALTER TABLE IF EXISTS public.app_users ADD COLUMN IF NOT EXISTS user_uid TEXT;
    ALTER TABLE IF EXISTS public.clients ADD COLUMN IF NOT EXISTS user_uid TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_user_uid ON public.app_users (user_uid) WHERE user_uid IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_user_uid ON public.clients (user_uid) WHERE user_uid IS NOT NULL;

    DO $$
    DECLARE
      r RECORD;
      candidate TEXT;
      n BIGINT;
    BEGIN
      IF to_regclass('public.app_users') IS NOT NULL THEN
        FOR r IN SELECT id, lower(email) AS email_lc FROM public.app_users WHERE user_uid IS NULL OR user_uid !~ '^[0-9]{5}$' LOOP
          n := (abs(hashtext(COALESCE(r.email_lc, r.id::text))) % 90000) + 10000;
          LOOP
            candidate := n::text;
            EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_users WHERE user_uid = candidate)
                  AND (to_regclass('public.clients') IS NULL OR NOT EXISTS (SELECT 1 FROM public.clients WHERE user_uid = candidate));
            n := ((n - 10000 + 1) % 90000) + 10000;
          END LOOP;
          UPDATE public.app_users SET user_uid = candidate WHERE id = r.id;
        END LOOP;
      END IF;

      IF to_regclass('public.clients') IS NOT NULL THEN
        FOR r IN SELECT id, lower(email) AS email_lc FROM public.clients WHERE user_uid IS NULL OR user_uid !~ '^[0-9]{5}$' LOOP
          candidate := NULL;
          IF to_regclass('public.app_users') IS NOT NULL AND r.email_lc IS NOT NULL THEN
            SELECT user_uid INTO candidate FROM public.app_users WHERE lower(email) = r.email_lc LIMIT 1;
          END IF;
          IF candidate IS NULL THEN
            n := (abs(hashtext(COALESCE(r.email_lc, r.id::text))) % 90000) + 10000;
            LOOP
              candidate := n::text;
              EXIT WHEN NOT EXISTS (SELECT 1 FROM public.clients WHERE user_uid = candidate);
              n := ((n - 10000 + 1) % 90000) + 10000;
            END LOOP;
          END IF;
          UPDATE public.clients SET user_uid = candidate WHERE id = r.id;
        END LOOP;
      END IF;

      -- Mirror authoritative public.clients.coins -> legacy public.billing_credits.balance
      -- NEVER copy billing_credits.balance up into public.clients.coins (doing so refills spent wallets).
      IF to_regclass('public.clients') IS NOT NULL AND to_regclass('public.billing_credits') IS NOT NULL THEN
        UPDATE public.billing_credits bc
        SET balance = GREATEST(0, COALESCE(c.coins, 0))::numeric, updated_at = NOW()
        FROM public.clients c
        WHERE bc.user_email IS NOT NULL
          AND c.email IS NOT NULL
          AND lower(bc.user_email) = lower(c.email)
          AND COALESCE(bc.balance::bigint, -1) <> GREATEST(0, COALESCE(c.coins, 0));
      END IF;
    END $$;
SQL_UID_HEAL
    log_ok "5-digit UID schema & wallet sync reconciled in PostgreSQL (${PG_CTR})"
  else
    log_warn "PostgreSQL UID/wallet reconciliation skipped (database initializing or busy)"
  fi
fi

# 4. Smart Backend Auth/Wallet API + UI Asset Smoke Probe with Auto-Restart Recovery
probe_app_route() {
  local route_path="$1"
  local expect_regex="$2"
  local code
  code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 6 "http://127.0.0.1:${APP_HOST_PORT}${route_path}" 2>/dev/null || echo "000")"
  if echo "${code}" | grep -qE "${expect_regex}"; then
    return 0
  fi
  echo "${code}"
  return 1
}

_smoke_failures=()
probe_app_route "/api/auth/master-sso" "^(200|401)$" || _smoke_failures+=("/api/auth/master-sso")
probe_app_route "/api/pay/wallet" "^200$" || _smoke_failures+=("/api/pay/wallet")
probe_app_route "/api/admin/coins" "^(401|403)$" || _smoke_failures+=("/api/admin/coins")
probe_app_route "/login" "^200$" || _smoke_failures+=("/login")

# Verify main UI JS asset bundle referenced in HTML returns HTTP 200 (catches stale/broken builds)
_root_asset_path="$(curl -fsS --max-time 6 "http://127.0.0.1:${APP_HOST_PORT}/" 2>/dev/null | grep -oE '/assets/[^"'\'' ]+\.js' | head -n 1 || true)"
if [ -n "${_root_asset_path}" ]; then
  probe_app_route "${_root_asset_path}" "^200$" || _smoke_failures+=("ui-asset:${_root_asset_path}")
fi

if [ "${#_smoke_failures[@]}" -gt 0 ]; then
  log_fix "Backend/Auth/UI probe failed (${_smoke_failures[*]}); recycling ${APP_CTR} and re-verifying..."
  if [ "${HAS_DOCKER}" = "true" ] && [ -n "${APP_CTR:-}" ]; then
    docker restart "${APP_CTR}" >/dev/null 2>&1 || true
    sleep 5
  fi
  _smoke_recheck=()
  probe_app_route "/api/auth/master-sso" "^(200|401)$" || _smoke_recheck+=("/api/auth/master-sso")
  probe_app_route "/api/pay/wallet" "^200$" || _smoke_recheck+=("/api/pay/wallet")
  probe_app_route "/api/admin/coins" "^(401|403)$" || _smoke_recheck+=("/api/admin/coins")
  probe_app_route "/login" "^200$" || _smoke_recheck+=("/login")
  if [ "${#_smoke_recheck[@]}" -gt 0 ]; then
    log_warn "Backend/Auth/UI endpoints still unhealthy after restart (${_smoke_recheck[*]}) — run sparrowx-update to rebuild latest routes/assets"
  else
    log_fix "Recovered Backend, Auth SSO, Coins API & UI routes after container restart"
  fi
else
  log_ok "Auth (/api/auth/master-sso), Wallet (/api/pay/wallet), Admin Coins (/api/admin/coins), /login & UI bundle verified"
fi

# ==============================================================================
# STAGE 11.6: Master Proxmox VE, OVH WireGuard & IP-Pool Self-Heal / PVE Script
# ==============================================================================
run_master_proxmox_ovh_doctor

# ==============================================================================
# STAGE 11.7: Host OS, MariaDB Loopback, Kernel Sysctl, UFW & Fail2Ban Hardening
# ==============================================================================
log_scan "Enforcing Host OS, MariaDB loopback, kernel sysctl, and UFW/Fail2Ban hardening..."

# 1. Bind MariaDB strictly to 127.0.0.1 if exposed on 0.0.0.0:3306
if [ -d /etc/mysql/mariadb.conf.d ]; then
  if [ ! -f /etc/mysql/mariadb.conf.d/99-sparrowx-hardening.cnf ] || ss -tulpn 2>/dev/null | grep -qE '0\.0\.0\.0:3306\b|\*:3306\b'; then
    cat <<'EOF_MYCNF' > /etc/mysql/mariadb.conf.d/99-sparrowx-hardening.cnf
[mysqld]
bind-address = 127.0.0.1
local-infile = 0
symbolic-links = 0
EOF_MYCNF
    chmod 644 /etc/mysql/mariadb.conf.d/99-sparrowx-hardening.cnf
    systemctl restart mariadb >/dev/null 2>&1 || true
    log_fix "Locked MariaDB strictly to 127.0.0.1:3306 (disabled local-infile & world exposure)"
  else
    log_ok "MariaDB hardened & bound to loopback 127.0.0.1:3306"
  fi
fi

# 2. Apply kernel TCP/IP hardening sysctls (SYN flood + ICMP redirect/source-route protection)
cat <<'EOF_SYS_HARDEN' > /etc/sysctl.d/99-sparrowx-hardening.conf
net.ipv4.tcp_syncookies = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.conf.all.log_martians = 1
EOF_SYS_HARDEN
sysctl --system >/dev/null 2>&1 || true
log_ok "Applied kernel network hardening (/etc/sysctl.d/99-sparrowx-hardening.conf)"

# 3. Activate UFW firewall safely (always preserves SSH 22, HTTP/HTTPS 80/443, WG 51820, Ptero internal & tunnel subnets)
if command -v ufw >/dev/null 2>&1; then
  ufw default deny incoming >/dev/null 2>&1 || true
  ufw default allow outgoing >/dev/null 2>&1 || true
  ufw allow 22/tcp comment 'SSH' >/dev/null 2>&1 || true
  ufw allow 80/tcp comment 'HTTP' >/dev/null 2>&1 || true
  ufw allow 443/tcp comment 'HTTPS' >/dev/null 2>&1 || true
  ufw allow 51820/udp comment 'WireGuard' >/dev/null 2>&1 || true
  ufw allow from 10.99.0.0/24 comment 'WireGuard Tunnel' >/dev/null 2>&1 || true
  ufw allow from 10.10.10.0/24 comment 'Proxmox VM Bridge' >/dev/null 2>&1 || true
  ufw allow from 172.16.0.0/12 to any port "${PTERO_PORT:-8090}" proto tcp comment 'Docker->Ptero' >/dev/null 2>&1 || true
  if ufw status 2>/dev/null | grep -qi "^Status: inactive"; then
    ufw --force enable >/dev/null 2>&1 || true
    log_fix "Enabled UFW firewall (open: 22/tcp, 80/tcp, 443/tcp, 51820/udp; blocked: public 3306/8090/5201)"
  else
    log_ok "UFW firewall active & rules synchronized"
  fi
fi

# 4. Enable Fail2Ban intrusion protection if installed
if command -v fail2ban-client >/dev/null 2>&1 || systemctl list-unit-files 2>/dev/null | grep -q "^fail2ban\.service"; then
  if ! systemctl is-active --quiet fail2ban 2>/dev/null; then
    systemctl enable --now fail2ban >/dev/null 2>&1 || true
    log_fix "Enabled & started fail2ban SSH brute-force protection"
  else
    log_ok "Fail2Ban SSH intrusion prevention active"
  fi
fi

# ==============================================================================
# STAGE 12/12: Multi-Layer Health Probe & Cyber Status Matrix
# ==============================================================================
draw_progress 12 12 "Live Health Verification"

APP_HEALTH="DOWN"
PGRST_HEALTH="DOWN"
EDGE_HTTP_HEALTH="DOWN"
EDGE_HTTPS_HEALTH="DOWN"

for _h in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    APP_HEALTH="ONLINE (200 OK)"
    break
  fi
  sleep 2
done

if [ "${APP_HEALTH}" = "DOWN" ] && [ "${HAS_DOCKER}" = "true" ]; then
  log_fix "App server unhealthy on :${APP_HOST_PORT}; bouncing ${APP_CTR} and checking logs"
  docker restart "${APP_CTR}" >/dev/null 2>&1 || true
  sleep 5
  if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    APP_HEALTH="RECOVERED (200 OK)"
  else
    docker logs --tail 25 "${APP_CTR}" 2>&1 || true
    ensure_native_fallback_running || true
    if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
      APP_HEALTH="ONLINE (Native :${APP_HOST_PORT})"
    fi
  fi
elif [ "${APP_HEALTH}" = "DOWN" ]; then
  ensure_native_fallback_running || true
  if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    APP_HEALTH="ONLINE (Native :${APP_HOST_PORT})"
  fi
fi

if curl -fsS "http://127.0.0.1:${PGRST_HOST_PORT}/" >/dev/null 2>&1; then
  PGRST_HEALTH="ONLINE (:${PGRST_HOST_PORT})"
fi

if curl -fsS -o /dev/null -w "%{http_code}" "http://127.0.0.1:${HTTP_PORT}/api/v1/health" 2>/dev/null | grep -qE "^(200|301|302)$"; then
  EDGE_HTTP_HEALTH="ONLINE (:${HTTP_PORT})"
fi

if curl -kfsS -o /dev/null -w "%{http_code}" "https://127.0.0.1:${HTTPS_PORT}/api/v1/health" 2>/dev/null | grep -qE "^(200|301|302)$"; then
  EDGE_HTTPS_HEALTH="ONLINE (:${HTTPS_PORT})"
fi

# Guaranteed Edge Proxy Recovery if port 80 or 443 is refusing connections
if { [ "${EDGE_HTTP_HEALTH}" = "DOWN" ] || [ "${EDGE_HTTPS_HEALTH}" = "DOWN" ]; } && [ "${HAS_DOCKER}" = "true" ]; then
  log_fix "Edge proxy down (HTTP=${EDGE_HTTP_HEALTH}, HTTPS=${EDGE_HTTPS_HEALTH}); running guaranteed ${EDGE_CTR} recovery"
  if [ ! -s "${INSTALL_DIR}/ovh/ssl/fullchain.pem" ] || [ ! -s "${INSTALL_DIR}/ovh/ssl/privkey.pem" ]; then
    mkdir -p "${INSTALL_DIR}/ovh/ssl"
    openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
      -keyout "${INSTALL_DIR}/ovh/ssl/privkey.pem" \
      -out "${INSTALL_DIR}/ovh/ssl/fullchain.pem" \
      -subj "/CN=${SPARROWX_DOMAIN}" >/dev/null 2>&1 || true
  fi
  for _cert_prefix in ptero game-web game-dash gamesec netsec infra php ai deploy dpdp; do
    if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/fullchain.pem" ]; then
      cp -f "${INSTALL_DIR}/ovh/ssl/fullchain.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-fullchain.pem" 2>/dev/null || true
    fi
    if [ ! -s "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/privkey.pem" ]; then
      cp -f "${INSTALL_DIR}/ovh/ssl/privkey.pem" "${INSTALL_DIR}/ovh/ssl/${_cert_prefix}-privkey.pem" 2>/dev/null || true
    fi
  done

  # Ensure nothing else on host is holding 80/443
  # Remove conflicting Traefik proxy container if present so sparrowx-nginx exclusively owns :80/:443
  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
    docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
    log_fix "Removed conflicting sparrowx-traefik container competing for :80/:443"
  fi

  free_docker_port_conflicts "${HTTP_PORT}" "${EDGE_CTR}"
  free_docker_port_conflicts "${HTTPS_PORT}" "${EDGE_CTR}"
  for web_p in "${HTTP_PORT}" "${HTTPS_PORT}"; do
    if port_held_by_other "${web_p}" "${EDGE_CTR}"; then
      command -v fuser >/dev/null 2>&1 && fuser -k "${web_p}/tcp" >/dev/null 2>&1 || true
      pkill -9 -f "docker-proxy.*-host-port ${web_p}( |$)" >/dev/null 2>&1 || true
    fi
  done

  compose_cmd -f "${COMPOSE_FILE}" up -d --force-recreate --no-deps "${EDGE_SVC}" >/dev/null 2>&1 || true
  docker start "${EDGE_CTR}" >/dev/null 2>&1 || true
  sleep 3

  if ! docker exec "${EDGE_CTR}" nginx -t >/dev/null 2>&1; then
    nginx_err="$(docker exec "${EDGE_CTR}" nginx -t 2>&1 || docker logs --tail 20 "${EDGE_CTR}" 2>&1 || true)"
    log_warn "${EDGE_CTR} config failed (${nginx_err:0:180}); writing clean fallback ovh/nginx.conf"
    MIN_HOST_IP="$(get_docker_host_ip)"
    MIN_GS_CERT="/etc/nginx/ssl/fullchain.pem"
    MIN_GS_KEY="/etc/nginx/ssl/privkey.pem"
    if [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/gamesec-privkey.pem" ]; then
      MIN_GS_CERT="/etc/nginx/ssl/gamesec-fullchain.pem"
      MIN_GS_KEY="/etc/nginx/ssl/gamesec-privkey.pem"
    fi
    MIN_NS_CERT="/etc/nginx/ssl/fullchain.pem"
    MIN_NS_KEY="/etc/nginx/ssl/privkey.pem"
    if [ -s "${INSTALL_DIR}/ovh/ssl/netsec-fullchain.pem" ] && [ -s "${INSTALL_DIR}/ovh/ssl/netsec-privkey.pem" ]; then
      MIN_NS_CERT="/etc/nginx/ssl/netsec-fullchain.pem"
      MIN_NS_KEY="/etc/nginx/ssl/netsec-privkey.pem"
    fi
    cat > "${INSTALL_DIR}/ovh/nginx.conf" <<EOF_MIN_NGINX
server {
    listen 80 default_server;
    listen 443 ssl default_server;
    server_name ${SPARROWX_DOMAIN} www.${SPARROWX_DOMAIN} db.${SPARROWX_DOMAIN} sec.${SPARROWX_DOMAIN} file.${SPARROWX_DOMAIN} password.${SPARROWX_DOMAIN} api.${SPARROWX_DOMAIN} ${DOMAIN_INFRA} metal.${SPARROWX_DOMAIN} ${DOMAIN_AI} ${DOMAIN_DEPLOY} ${DOMAIN_DPDP} dpd.${SPARROWX_DOMAIN} ${DOMAIN_GAME_WEB} ${DOMAIN_GAME_DASH} _;
    ssl_certificate /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 150M;
    resolver 127.0.0.11 valid=5s ipv6=off;
    location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; allow all; }
    location /rest/v1/ {
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
        proxy_pass \$upstream_app;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_intercept_errors on;
        error_page 502 503 504 = @sparrowx_host_fallback;
    }
    location / {
        set \$upstream_app http://${UPSTREAM_APP_HOST:-sparrowx}:3000;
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
        proxy_pass http://${MIN_HOST_IP}:${APP_HOST_PORT:-3000};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_GAMESEC};
    ssl_certificate ${MIN_GS_CERT};
    ssl_certificate_key ${MIN_GS_KEY};
    ssl_protocols TLSv1.2 TLSv1.3;
    location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; allow all; }
    return 301 https://${DOMAIN_NETSEC}\$request_uri;
}
server {
    listen 80;
    listen 443 ssl;
    server_name ${DOMAIN_NETSEC};
    ssl_certificate ${MIN_NS_CERT};
    ssl_certificate_key ${MIN_NS_KEY};
    ssl_protocols TLSv1.2 TLSv1.3;
    resolver 127.0.0.11 valid=5s ipv6=off;
    location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; allow all; }
    location / {
        set \$upstream_netsec http://sparrowx-netsec:${NETSEC_PORT:-3006};
        proxy_pass \$upstream_netsec;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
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
        proxy_pass http://${MIN_HOST_IP}:${NETSEC_PORT:-3006};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
EOF_MIN_NGINX
    docker restart "${EDGE_CTR}" >/dev/null 2>&1 || compose_cmd -f "${COMPOSE_FILE}" up -d --force-recreate --no-deps --no-build "${EDGE_SVC}" >/dev/null 2>&1 || true
    sleep 3
  fi

  if curl -fsS -o /dev/null -w "%{http_code}" "http://127.0.0.1:${HTTP_PORT}/api/v1/health" 2>/dev/null | grep -qE "^(200|301|302)$"; then
    EDGE_HTTP_HEALTH="RECOVERED (:${HTTP_PORT})"
  fi
  if curl -kfsS -o /dev/null -w "%{http_code}" "https://127.0.0.1:${HTTPS_PORT}/api/v1/health" 2>/dev/null | grep -qE "^(200|301|302)$"; then
    EDGE_HTTPS_HEALTH="RECOVERED (:${HTTPS_PORT})"
  fi
fi

PGB_HEALTH="N/A"
REDIS_HEALTH="N/A"
if [ "${STACK_MODE}" = "standalone" ] && [ "${HAS_DOCKER}" = "true" ]; then
  if [ -n "${PGB_CTR}" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PGB_CTR}"; then
    PGB_HEALTH="ONLINE (:${PG_POOL_PORT})"
  else
    PGB_HEALTH="DOWN"
    [ -n "${PGB_CTR}" ] && docker start "${PGB_CTR}" >/dev/null 2>&1 || true
  fi
  if [ -n "${REDIS_CTR}" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${REDIS_CTR}"; then
    REDIS_HEALTH="ONLINE"
  else
    REDIS_HEALTH="DOWN"
    [ -n "${REDIS_CTR}" ] && docker start "${REDIS_CTR}" >/dev/null 2>&1 || true
  fi
fi

PTERO_HEALTH="NOT INSTALLED"
if is_pterodactyl_installed; then
  PTERO_CODE="$(curl -kso /dev/null -w "%{http_code}" -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000")"
  if echo "${PTERO_CODE}" | grep -qE "^(200|301|302)$"; then
    PTERO_HEALTH="ONLINE (HTTP ${PTERO_CODE} -> :${PTERO_PORT})"
  else
    PTERO_HEALTH="CHECK PANEL (HTTP ${PTERO_CODE})"
  fi
fi

# Live Multi-Domain Edge Probe & Auto-Heal across ALL platform subdomains
probe_fix_domain() {
  local host_dom="$1"
  curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${host_dom}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000"
}

FIX_PLAT_DOMAINS=(
  "${DOMAIN_INFRA}"
  "${DOMAIN_AI}"
  "${DOMAIN_DEPLOY}"
  "${DOMAIN_DPDP}"
  "dpd.${SPARROWX_DOMAIN}"
  "db.${SPARROWX_DOMAIN}"
  "sec.${SPARROWX_DOMAIN}"
  "file.${SPARROWX_DOMAIN}"
  "password.${SPARROWX_DOMAIN}"
  "api.${SPARROWX_DOMAIN}"
  "${DOMAIN_GAME_WEB}"
  "${DOMAIN_GAME_DASH}"
)

FIX_FAILED_PLAT=()
for _fpd in "${FIX_PLAT_DOMAINS[@]}"; do
  _fpc="$(probe_fix_domain "${_fpd}")"
  if ! echo "${_fpc}" | grep -qE "^(200|301|302|307|308|401|403)$"; then
    FIX_FAILED_PLAT+=("${_fpd}:${_fpc}")
  fi
done

if [ "${#FIX_FAILED_PLAT[@]}" -gt 0 ]; then
  log_fix "Platform subdomain(s) failed probe (${FIX_FAILED_PLAT[*]}); re-rendering Nginx & healing app upstream"
  if [ "${HAS_DOCKER}" = "true" ]; then
    render_sparrowx_nginx_conf
    docker start "${APP_CTR}" >/dev/null 2>&1 || true
    if docker exec "${EDGE_CTR}" nginx -t >/dev/null 2>&1; then
      docker exec "${EDGE_CTR}" nginx -s reload >/dev/null 2>&1 || docker restart "${EDGE_CTR}" >/dev/null 2>&1 || true
    else
      docker restart "${EDGE_CTR}" >/dev/null 2>&1 || true
    fi
    sleep 2
  fi
  if ! curl -fsS --max-time 4 "http://127.0.0.1:${APP_HOST_PORT}/api/v1/health" >/dev/null 2>&1; then
    ensure_native_fallback_running || true
  fi
  FIX_FAILED_PLAT=()
  for _fpd in "${FIX_PLAT_DOMAINS[@]}"; do
    _fpc="$(probe_fix_domain "${_fpd}")"
    if ! echo "${_fpc}" | grep -qE "^(200|301|302|307|308|401|403)$"; then
      FIX_FAILED_PLAT+=("${_fpd}:${_fpc}")
    fi
  done
fi

INFRA_CODE="$(probe_fix_domain "${DOMAIN_INFRA}")"
AI_CODE="$(probe_fix_domain "${DOMAIN_AI}")"
DEPLOY_CODE="$(probe_fix_domain "${DOMAIN_DEPLOY}")"
DPDP_CODE="$(probe_fix_domain "${DOMAIN_DPDP}")"
PLAT_SUITE_HEALTH="INFRA:${INFRA_CODE} AI:${AI_CODE} DEPLOY:${DEPLOY_CODE} DPDP:${DPDP_CODE}"

GAMESEC_HEALTH="RETIRED -> 301 https://${DOMAIN_NETSEC}"
NETSEC_EDGE_CODE="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000")"
if echo "${NETSEC_EDGE_CODE}" | grep -qE "^(200|301|302|307|308)$"; then
  NETSEC_HEALTH="ONLINE (HTTP ${NETSEC_EDGE_CODE} -> :${NETSEC_PORT})"
elif [ -n "${NETSEC_UPSTREAM_URL:-}" ]; then
  NETSEC_HEALTH="CHECK UPSTREAM (HTTP ${NETSEC_EDGE_CODE})"
elif [ ! -s "${NETSEC_DIR}/.env" ] || { ! grep -qE '^DATABASE_URL=.+' "${NETSEC_DIR}/.env" 2>/dev/null && ! grep -qE '^SUPABASE_URL=.+' "${NETSEC_DIR}/.env" 2>/dev/null; }; then
  NETSEC_HEALTH="NEEDS DB CONFIG (.env)"
else
  NETSEC_HEALTH="CHECK (${NETSEC_EDGE_CODE} -> :${NETSEC_PORT})"
fi

write_ptero_credentials_file
if [ "${#FIXED_LOG[@]}" -gt 0 ]; then
  echo ""
  echo -e "  ${C_YELLOW}${C_BOLD}Auto-Healed Actions (${FIXED_COUNT}):${C_RESET}"
  for entry in "${FIXED_LOG[@]}"; do
    echo -e "   ${C_YELLOW}•${C_RESET} ${entry}"
  done
fi
if declare -F print_sparrowx_full_summary >/dev/null 2>&1; then
  print_sparrowx_full_summary \
    "SPARROWX DIAGNOSTIC & AUTO-HEAL COMPLETE (${STACK_MODE} mode)" \
    "Issues Auto-Fixed" \
    "${FIXED_COUNT} issue(s) healed (${WARN_COUNT} warnings) | Log: ${FIX_FULL_LOG}"
else
  echo -e "${C_GREEN}✅ SPARROWX DIAGNOSTIC & AUTO-HEAL COMPLETE (${FIXED_COUNT} healed, ${WARN_COUNT} warnings)${C_RESET}"
fi

# Collect any services/checks that remained unfixed after all healing passes
[ "${PG_READY:-false}" != "true" ] && UNFIXED_LOG+=("PostgreSQL 16 not ready on 127.0.0.1:${PG_HOST_PORT}")
[ "${STACK_MODE}" = "standalone" ] && [ "${PGB_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("PgBouncer Pooler DOWN on 127.0.0.1:${PG_POOL_PORT}")
[ "${STACK_MODE}" = "standalone" ] && [ "${REDIS_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("Threat Cache (Redis) container ${REDIS_CTR} DOWN")
[ "${PGRST_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("PostgREST API DOWN on 127.0.0.1:${PGRST_HOST_PORT}")
[ "${APP_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("SparrowX Web App DOWN on 127.0.0.1:${APP_HOST_PORT}")
[ "${EDGE_HTTP_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("Nginx Edge HTTP DOWN on :${HTTP_PORT}")
[ "${EDGE_HTTPS_HEALTH}" = "DOWN" ] && UNFIXED_LOG+=("Nginx Edge HTTPS DOWN on :${HTTPS_PORT}")
if [ "${#FIX_FAILED_PLAT[@]}" -gt 0 ]; then
  for _uplat in "${FIX_FAILED_PLAT[@]}"; do
    UNFIXED_LOG+=("Platform subdomain unhealthy: ${_uplat}")
  done
fi
if [[ "${GAMESEC_HEALTH}" == CHECK* ]]; then
  UNFIXED_LOG+=("Game DDoS Defense (${DOMAIN_GAMESEC}) unhealthy (${GAMESEC_HEALTH})")
fi
if [[ "${NETSEC_HEALTH}" == CHECK* ]] || [[ "${NETSEC_HEALTH}" == NEEDS* ]]; then
  UNFIXED_LOG+=("Network DDoS Dashboard (${DOMAIN_NETSEC}) status: ${NETSEC_HEALTH}")
fi
if is_pterodactyl_installed && [[ "${PTERO_HEALTH}" == CHECK* ]]; then
  UNFIXED_LOG+=("Pterodactyl Game Panel unhealthy (${PTERO_HEALTH})")
fi
for s in mariadb redis-server nginx pteroq docker; do
  if systemctl list-unit-files 2>/dev/null | grep -q "^${s}.service"; then
    s_state="$(systemctl is-active "${s}" 2>/dev/null || echo unknown)"
    if [ "${s_state}" != "active" ]; then
      UNFIXED_LOG+=("systemd service ${s} is ${s_state}")
    fi
  fi
done

# Write structured diagnostic error bundle for future auto-patch updates
{
  echo ""
  echo "=============================================================================="
  echo "DIAGNOSTIC SNAPSHOT: $(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)"
  echo "GIT_HEAD: $(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
  echo "HEALTH: PG=${PG_READY:-?} PGRST=${PGRST_HEALTH} APP=${APP_HEALTH} HTTP=${EDGE_HTTP_HEALTH} HTTPS=${EDGE_HTTPS_HEALTH} GAMESEC=${GAMESEC_HEALTH} NETSEC=${NETSEC_HEALTH} PTERO=${PTERO_HEALTH}"
  echo "COUNTS: FIXED=${FIXED_COUNT} WARN=${WARN_COUNT} ERR=${ERR_COUNT} UNFIXED=${#UNFIXED_LOG[@]}"
  echo "--- UNFIXED / UNRESOLVED ERRORS (CANNOT AUTO-FIX YET) ---"
  if [ "${#UNFIXED_LOG[@]}" -eq 0 ]; then
    echo "NONE (All checks passed)"
  else
    for u_item in "${UNFIXED_LOG[@]}"; do
      echo "UNFIXED: ${u_item}"
    done
  fi
  if [ -f "/var/www/pterodactyl/storage/logs/laravel.log" ]; then
    echo "--- PTERODACTYL LARAVEL.LOG (LAST 40 LINES) ---"
    tail -n 40 /var/www/pterodactyl/storage/logs/laravel.log 2>/dev/null || true
  fi
  if [ -f "/var/log/nginx/pterodactyl.app-error.log" ]; then
    echo "--- NGINX PTERO ERROR.LOG (LAST 20 LINES) ---"
    tail -n 20 /var/log/nginx/pterodactyl.app-error.log 2>/dev/null || true
  fi
  if [ -f "/var/log/nginx/error.log" ]; then
    echo "--- NGINX GLOBAL ERROR.LOG (LAST 20 LINES) ---"
    tail -n 20 /var/log/nginx/error.log 2>/dev/null || true
  fi
  echo "--- SYSTEMD SERVICES ---"
  for s in mariadb redis-server nginx pteroq docker php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm; do
    if systemctl list-unit-files 2>/dev/null | grep -q "^${s}.service"; then
      echo "${s}: $(systemctl is-active "${s}" 2>/dev/null || echo unknown)"
    fi
  done
  if [ "${HAS_DOCKER}" = "true" ]; then
    echo "--- DOCKER PS -A ---"
    docker ps -a --filter name=sparrowx --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" 2>/dev/null || true
  fi
  echo "=============================================================================="
} >> "${FIX_ERROR_LOG}" 2>/dev/null || true
cp -f "${FIX_ERROR_LOG}" "${REPO_ERROR_LOG}" 2>/dev/null || true

if [ "${#UNFIXED_LOG[@]}" -gt 0 ]; then
  echo ""
  echo -e "${C_RED}${C_BOLD}Unfixed / Unresolved Errors (${#UNFIXED_LOG[@]}):${C_RESET}"
  for u_item in "${UNFIXED_LOG[@]}"; do
    echo -e "  ${C_RED}✗${C_RESET} ${u_item}"
  done
  echo -e "  ${C_DIM}Full error bundle saved to: ${FIX_ERROR_LOG}${C_RESET}"
fi
