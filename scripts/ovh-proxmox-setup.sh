#!/usr/bin/env bash
# ==============================================================================
# SparrowX OVH VPS WireGuard Hub + Proxmox Internet Access Setup
# ==============================================================================
# Configures WireGuard wg0 on the OVH VPS, sets up IP forwarding + MASQUERADE
# + DNAT so Proxmox (behind NAT/CGNAT or home/DC firewall) is reachable over
# the Internet via https://<OVH_PUBLIC_IP>:8006 and inside SparrowX at
# https://<WG_NET>.2:8006, installs /usr/local/bin/assign-client-ip.sh,
# updates .env / /etc/sparrowx/app.env, generates /root/pve-wireguard-setup.sh,
# and waits for the pasted Proxmox output block to auto-configure credentials.
# ==============================================================================
set -Eeuo pipefail

NON_INTERACTIVE="false"
FORCE_RECONFIG="false"
OVH_PUB_IP="${OVH_PUB_IP:-}"
WG_PORT="${WG_PORT:-}"
WG_NET="${WG_NET:-}"
VM_NET="${VM_NET:-}"
EXPOSE_PVE="${EXPOSE_PVE:-}"
EXPOSE_PVE_PORT="${EXPOSE_PVE_PORT:-}"
EXPOSE_SSH="${EXPOSE_SSH:-}"
EXPOSE_SSH_PORT="${EXPOSE_SSH_PORT:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --non-interactive|-y|--yes) NON_INTERACTIVE="true" ;;
    --force) FORCE_RECONFIG="true" ;;
    --ovh-ip) OVH_PUB_IP="${2:-}"; shift ;;
    --ovh-ip=*) OVH_PUB_IP="${1#*=}" ;;
    --wg-port) WG_PORT="${2:-}"; shift ;;
    --wg-port=*) WG_PORT="${1#*=}" ;;
    --wg-net) WG_NET="${2:-}"; shift ;;
    --wg-net=*) WG_NET="${1#*=}" ;;
    --vm-net) VM_NET="${2:-}"; shift ;;
    --vm-net=*) VM_NET="${1#*=}" ;;
    --expose-pve-port) EXPOSE_PVE="yes"; EXPOSE_PVE_PORT="${2:-8006}"; shift ;;
    --expose-pve-port=*) EXPOSE_PVE="yes"; EXPOSE_PVE_PORT="${1#*=}" ;;
    --no-expose-pve) EXPOSE_PVE="no" ;;
    --expose-ssh-port) EXPOSE_SSH="yes"; EXPOSE_SSH_PORT="${2:-2222}"; shift ;;
    --expose-ssh-port=*) EXPOSE_SSH="yes"; EXPOSE_SSH_PORT="${1#*=}" ;;
    --help|-h)
      cat <<'HELP'
SparrowX OVH WireGuard & Proxmox Internet Access Setup

Usage:
  sudo bash scripts/ovh-proxmox-setup.sh [options]

Options:
  --non-interactive, -y       Use defaults/flags without interactive prompts
  --force                     Reconfigure WireGuard even if already healthy
  --ovh-ip <IP>               OVH primary public IPv4
  --wg-port <PORT>            WireGuard UDP port (default: 51820)
  --wg-net <PREFIX>           WireGuard /24 prefix (default: 10.99.0)
  --vm-net <PREFIX>           Proxmox vmbr1 /24 prefix (default: 10.10.10)
  --expose-pve-port <PORT>    Expose Proxmox Web UI/API on OVH IP (default: 8006)
  --no-expose-pve             Do not DNAT Proxmox :8006 onto OVH public IP
  --expose-ssh-port <PORT>    Forward OVH public TCP port to Proxmox SSH :22 (default: 2222)
HELP
      exit 0
      ;;
  esac
  shift
done

if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    exec sudo -E bash "$0" "$@"
  fi
  echo "[ERROR] Root privileges required. Re-run with sudo." >&2
  exit 1
fi

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" && pwd)"
INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
if [ ! -f "${INSTALL_DIR}/package.json" ] && [ -d "/opt/sparrowxdbs" ]; then
  INSTALL_DIR="/opt/sparrowxdbs"
fi

if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
  # shellcheck disable=SC1090
  source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" || true
fi

C_CYAN='\033[0;36m'
C_GREEN='\033[0;32m'
C_YELLOW='\033[1;33m'
C_RED='\033[0;31m'
C_BOLD='\033[1m'
C_RESET='\033[0m'

spx_info() { echo -e "${C_CYAN}[INFO]${C_RESET} $*"; }
spx_ok() { echo -e "${C_GREEN}[OK]${C_RESET} $*"; }
spx_warn() { echo -e "${C_YELLOW}[WARN]${C_RESET} $*"; }
spx_err() { echo -e "${C_RED}[ERROR]${C_RESET} $*" >&2; }

# Pure-bash .env reader: safely handles spaces, <email>, quotes, and special chars without shell eval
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

upsert_env_key() {
  local file="$1" key="$2" val="$3" tmp="" line="" found=0
  [ -f "$file" ] || return 0
  tmp="$(mktemp)"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ "$line" == "${key}="* ]]; then
      if [ "$found" -eq 0 ]; then
        printf '%s="%s"\n' "$key" "$val" >> "$tmp"
        found=1
      fi
    else
      printf '%s\n' "$line" >> "$tmp"
    fi
  done < "$file"
  if [ "$found" -eq 0 ]; then
    printf '%s="%s"\n' "$key" "$val" >> "$tmp"
  fi
  cat "$tmp" > "$file"
  rm -f "$tmp"
}

update_wg_peer_key() {
  local file="$1" new_pub="$2" tmp="" line=""
  [ -f "$file" ] || return 0
  tmp="$(mktemp)"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^PublicKey[[:space:]]*= ]]; then
      printf 'PublicKey = %s\n' "$new_pub" >> "$tmp"
    else
      printf '%s\n' "$line" >> "$tmp"
    fi
  done < "$file"
  cat "$tmp" > "$file"
  chmod 600 "$file"
  rm -f "$tmp"
}

load_env_file "${INSTALL_DIR}/.env"
load_env_file "/etc/sparrowx/app.env"

if [ "${FORCE_RECONFIG}" != "true" ] && [ -f /etc/wireguard/wg0.conf ] && command -v wg >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1 && wg show wg0 >/dev/null 2>&1; then
  _cur_wg_net="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' | sed -E 's/\.[0-9]+(\/[0-9]+)?$//' || true)"
  [ -z "${_cur_wg_net}" ] && _cur_wg_net="10.99.0"
  _cur_wg_hs="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>0) c++} END{print c+0}' || echo 0)"
  if [ "${_cur_wg_hs:-0}" -gt 0 ] && ping -c 1 -W 2 "${_cur_wg_net}.2" >/dev/null 2>&1; then
    spx_ok "WireGuard wg0 is already configured and healthy (live handshake + peer ${_cur_wg_net}.2 reachable) — skipping WireGuard installation (pass --force to reconfigure)."
    if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
      chmod +x "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
      bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon >/dev/null 2>&1 || true
    fi
    if [ -f "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" ]; then
      chmod +x "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" 2>/dev/null || true
      bash "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" --install-daemon >/dev/null 2>&1 || true
    fi
    exit 0
  fi
fi

WAN_IF="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
WAN_IF="${WAN_IF:-eth0}"
if ! ip link show "${WAN_IF}" >/dev/null 2>&1; then
  WAN_IF="$(ip -o link show up 2>/dev/null | awk -F': ' '$2 != "lo" && $2 !~ /^(docker|br-|veth|wg)/ {print $2; exit}' || echo "eth0")"
fi

DEF_PUB="${SPARROWX_PUBLIC_IP:-$(curl -fsS --max-time 4 https://ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)}"

if [ "${NON_INTERACTIVE}" != "true" ] && [ -t 0 ]; then
  echo ""
  echo -e "${C_BOLD}=== SparrowX OVH WireGuard & Proxmox Internet Access Setup ===${C_RESET}"
  if [ -z "${OVH_PUB_IP}" ]; then
    read -r -p "  OVH Primary Public IP [${DEF_PUB}]: " OVH_PUB_IP
  fi
  if [ -z "${WG_PORT}" ]; then
    read -r -p "  WireGuard UDP Port [51820]: " WG_PORT
  fi
  if [ -z "${WG_NET}" ]; then
    read -r -p "  WireGuard Tunnel /24 Prefix [10.99.0]: " WG_NET
  fi
  if [ -z "${VM_NET}" ]; then
    read -r -p "  Proxmox Client VM Bridge /24 Prefix [10.10.10]: " VM_NET
  fi
  if [ -z "${EXPOSE_PVE}" ]; then
    read -r -p "  Expose Proxmox Web UI & API over Internet via OVH? [Y/n]: " _ans_pve_pub
    if [[ "${_ans_pve_pub:-Y}" =~ ^[Yy]$ ]]; then
      EXPOSE_PVE="yes"
      read -r -p "  Public TCP Port on OVH -> Proxmox :8006 [8006]: " EXPOSE_PVE_PORT
    else
      EXPOSE_PVE="no"
    fi
  fi
  if [ -z "${EXPOSE_SSH}" ]; then
    read -r -p "  Also forward an OVH TCP Port to Proxmox SSH :22? [y/N]: " _ans_ssh_pub
    if [[ "${_ans_ssh_pub:-N}" =~ ^[Yy]$ ]]; then
      EXPOSE_SSH="yes"
      read -r -p "  Public TCP Port on OVH -> Proxmox SSH :22 [2222]: " EXPOSE_SSH_PORT
    else
      EXPOSE_SSH="no"
    fi
  fi
fi

OVH_PUB_IP="${OVH_PUB_IP:-${DEF_PUB}}"
WG_PORT="${WG_PORT:-51820}"
WG_NET="${WG_NET:-10.99.0}"
VM_NET="${VM_NET:-10.10.10}"
EXPOSE_PVE="${EXPOSE_PVE:-yes}"
EXPOSE_PVE_PORT="${EXPOSE_PVE_PORT:-8006}"
EXPOSE_SSH="${EXPOSE_SSH:-no}"
EXPOSE_SSH_PORT="${EXPOSE_SSH_PORT:-2222}"

if [ -z "${OVH_PUB_IP}" ]; then
  spx_err "Could not detect OVH public IPv4. Pass --ovh-ip <PUBLIC_IP>."
  exit 1
fi

spx_info "Ensuring WireGuard tools & iptables are installed (WAN interface: ${WAN_IF})..."
export DEBIAN_FRONTEND=noninteractive
if ! command -v wg >/dev/null 2>&1 || ! command -v wg-quick >/dev/null 2>&1 || ! command -v iptables >/dev/null 2>&1; then
  apt-get update -qq || true
  apt-get install -y --no-install-recommends wireguard-tools iptables curl jq
fi

modprobe wireguard 2>/dev/null || true

for req_bin in wg wg-quick iptables; do
  if ! command -v "${req_bin}" >/dev/null 2>&1; then
    spx_err "Required command '${req_bin}' is missing after package install. Install 'wireguard-tools' and 'iptables' and re-run."
    exit 1
  fi
done

IPT="$(command -v iptables)"

cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-sparrowx-forward.conf
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
EOF_SYSCTL
cat <<'EOF_SYSCTL_ZZ' > /etc/sysctl.d/99-sparrowx-zz-wireguard.conf
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_SYSCTL_ZZ
sysctl --system >/dev/null 2>&1 || sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true

mkdir -p /etc/wireguard /etc/sparrowx
chmod 700 /etc/wireguard

if [ ! -f /etc/wireguard/ovh_private.key ]; then
  wg genkey | tee /etc/wireguard/ovh_private.key | wg pubkey > /etc/wireguard/ovh_public.key
fi
if [ ! -f /etc/wireguard/spa_private.key ]; then
  wg genkey | tee /etc/wireguard/spa_private.key | wg pubkey > /etc/wireguard/spa_public.key
fi
chmod 600 /etc/wireguard/*.key

OVH_PRIV="$(cat /etc/wireguard/ovh_private.key)"
OVH_PUB="$(cat /etc/wireguard/ovh_public.key)"
SPA_PRIV="$(cat /etc/wireguard/spa_private.key)"
SPA_PUB="$(cat /etc/wireguard/spa_public.key)"

POST_UP_LINES=(
  "sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true"
  "${IPT} -C INPUT -p udp --dport ${WG_PORT} -j ACCEPT 2>/dev/null || ${IPT} -I INPUT 1 -p udp --dport ${WG_PORT} -j ACCEPT"
  "${IPT} -C FORWARD -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT"
  "${IPT} -C FORWARD -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT"
  "${IPT} -C FORWARD -i wg0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -i wg0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT"
)
POST_DOWN_LINES=(
  "${IPT} -D INPUT -p udp --dport ${WG_PORT} -j ACCEPT 2>/dev/null || true"
  "${IPT} -D FORWARD -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || true"
  "${IPT} -D FORWARD -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || true"
  "${IPT} -D FORWARD -i wg0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true"
)

if [ "${EXPOSE_PVE}" = "yes" ]; then
  POST_UP_LINES+=(
    "${IPT} -C INPUT -p tcp --dport ${EXPOSE_PVE_PORT} -j ACCEPT 2>/dev/null || ${IPT} -I INPUT 1 -p tcp --dport ${EXPOSE_PVE_PORT} -j ACCEPT"
    "${IPT} -t nat -C PREROUTING -i ${WAN_IF} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006 2>/dev/null || ${IPT} -t nat -I PREROUTING 1 -i ${WAN_IF} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006"
    "${IPT} -t nat -C PREROUTING ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006 2>/dev/null || ${IPT} -t nat -I PREROUTING 1 ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006"
    "${IPT} -t nat -C POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j MASQUERADE 2>/dev/null || ${IPT} -t nat -A POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j MASQUERADE"
    "${IPT} -C FORWARD -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j ACCEPT"
    "${IPT} -C FORWARD -i wg0 -s ${WG_NET}.2 -p tcp --sport 8006 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -i wg0 -s ${WG_NET}.2 -p tcp --sport 8006 -j ACCEPT"
  )
  POST_DOWN_LINES+=(
    "${IPT} -D INPUT -p tcp --dport ${EXPOSE_PVE_PORT} -j ACCEPT 2>/dev/null || true"
    "${IPT} -t nat -D PREROUTING -i ${WAN_IF} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006 2>/dev/null || true"
    "${IPT} -t nat -D PREROUTING ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_PVE_PORT} -j DNAT --to-destination ${WG_NET}.2:8006 2>/dev/null || true"
    "${IPT} -t nat -D POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j MASQUERADE 2>/dev/null || true"
    "${IPT} -D FORWARD -o wg0 -d ${WG_NET}.2 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || true"
    "${IPT} -D FORWARD -i wg0 -s ${WG_NET}.2 -p tcp --sport 8006 -j ACCEPT 2>/dev/null || true"
  )
fi

if [ "${EXPOSE_SSH}" = "yes" ]; then
  POST_UP_LINES+=(
    "${IPT} -C INPUT -p tcp --dport ${EXPOSE_SSH_PORT} -j ACCEPT 2>/dev/null || ${IPT} -I INPUT 1 -p tcp --dport ${EXPOSE_SSH_PORT} -j ACCEPT"
    "${IPT} -t nat -C PREROUTING -i ${WAN_IF} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22 2>/dev/null || ${IPT} -t nat -I PREROUTING 1 -i ${WAN_IF} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22"
    "${IPT} -t nat -C PREROUTING ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22 2>/dev/null || ${IPT} -t nat -I PREROUTING 1 ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22"
    "${IPT} -t nat -C POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j MASQUERADE 2>/dev/null || ${IPT} -t nat -A POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j MASQUERADE"
    "${IPT} -C FORWARD -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j ACCEPT"
    "${IPT} -C FORWARD -i wg0 -s ${WG_NET}.2 -p tcp --sport 22 -j ACCEPT 2>/dev/null || ${IPT} -I FORWARD 1 -i wg0 -s ${WG_NET}.2 -p tcp --sport 22 -j ACCEPT"
  )
  POST_DOWN_LINES+=(
    "${IPT} -D INPUT -p tcp --dport ${EXPOSE_SSH_PORT} -j ACCEPT 2>/dev/null || true"
    "${IPT} -t nat -D PREROUTING -i ${WAN_IF} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22 2>/dev/null || true"
    "${IPT} -t nat -D PREROUTING ! -i wg0 -d ${OVH_PUB_IP} -p tcp --dport ${EXPOSE_SSH_PORT} -j DNAT --to-destination ${WG_NET}.2:22 2>/dev/null || true"
    "${IPT} -t nat -D POSTROUTING -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j MASQUERADE 2>/dev/null || true"
    "${IPT} -D FORWARD -o wg0 -d ${WG_NET}.2 -p tcp --dport 22 -j ACCEPT 2>/dev/null || true"
    "${IPT} -D FORWARD -i wg0 -s ${WG_NET}.2 -p tcp --sport 22 -j ACCEPT 2>/dev/null || true"
  )
fi

{
  echo "[Interface]"
  echo "Address = ${WG_NET}.1/24"
  echo "ListenPort = ${WG_PORT}"
  echo "PrivateKey = ${OVH_PRIV}"
  for line in "${POST_UP_LINES[@]}"; do
    echo "PostUp = ${line}"
  done
  for line in "${POST_DOWN_LINES[@]}"; do
    echo "PostDown = ${line}"
  done
  echo ""
  echo "[Peer]"
  echo "PublicKey = ${SPA_PUB}"
  echo "AllowedIPs = ${WG_NET}.2/32, ${VM_NET}.0/24"
} > /etc/wireguard/wg0.conf
chmod 600 /etc/wireguard/wg0.conf

if command -v ufw >/dev/null 2>&1; then
  ufw allow "${WG_PORT}/udp" >/dev/null 2>&1 || true
  if [ "${EXPOSE_PVE}" = "yes" ]; then
    ufw allow "${EXPOSE_PVE_PORT}/tcp" >/dev/null 2>&1 || true
    ufw route allow proto tcp to "${WG_NET}.2" port 8006 >/dev/null 2>&1 || true
  fi
  if [ "${EXPOSE_SSH}" = "yes" ]; then
    ufw allow "${EXPOSE_SSH_PORT}/tcp" >/dev/null 2>&1 || true
    ufw route allow proto tcp to "${WG_NET}.2" port 22 >/dev/null 2>&1 || true
  fi
fi

# Disable, stop, kill, and archive conflicting legacy OVH tunnel/firewall daemons and remove stale 10.200.0.2 NAT rules
mkdir -p /root/legacy-ovh-backup
for legacy_svc in sparrowx-ovh-heal.service sparrowx-ovh-fw.service; do
  systemctl disable --now "${legacy_svc}" >/dev/null 2>&1 || true
  if [ -f "/etc/systemd/system/${legacy_svc}" ]; then
    mv -f "/etc/systemd/system/${legacy_svc}" /root/legacy-ovh-backup/ 2>/dev/null || true
  fi
done
pkill -9 -f 'sparrowx-ovh-heal' >/dev/null 2>&1 || true
pkill -9 -f 'ovh-apply-fw' >/dev/null 2>&1 || true
for legacy_bin in /usr/local/sbin/sparrowx-ovh-heal.sh /usr/local/bin/ovh-apply-fw /usr/local/bin/ovh-tun-setup /usr/local/bin/ovh-link /usr/local/bin/spa-wg-routing; do
  if [ -f "${legacy_bin}" ]; then
    mv -f "${legacy_bin}" /root/legacy-ovh-backup/ 2>/dev/null || true
  fi
done
systemctl daemon-reload >/dev/null 2>&1 || true

"${IPT}" -t nat -D PREROUTING -j SPARROWX_PRE 2>/dev/null || true
"${IPT}" -t nat -F SPARROWX_PRE 2>/dev/null || true
"${IPT}" -t nat -X SPARROWX_PRE 2>/dev/null || true
"${IPT}" -D FORWARD -j SPARROWX_FWD 2>/dev/null || true
"${IPT}" -F SPARROWX_FWD 2>/dev/null || true
"${IPT}" -X SPARROWX_FWD 2>/dev/null || true
while "${IPT}" -t nat -D PREROUTING -p tcp --dport "${EXPOSE_PVE_PORT}" -j DNAT --to-destination 10.200.0.2:8006 2>/dev/null; do :; done
while "${IPT}" -t nat -D PREROUTING -i "${WAN_IF}" -p tcp --dport "${EXPOSE_PVE_PORT}" -j DNAT --to-destination 10.200.0.2:8006 2>/dev/null; do :; done
if [ -f /etc/iptables/rules.v4 ]; then
  sed -i '/10\.200\.0\.2:8006/d; /SPARROWX_PRE/d; /SPARROWX_FWD/d' /etc/iptables/rules.v4 2>/dev/null || true
fi

# Clean up any half-configured wg0 interface before bringing up wg-quick@wg0
wg-quick down wg0 >/dev/null 2>&1 || ip link delete dev wg0 >/dev/null 2>&1 || true

systemctl enable wg-quick@wg0 >/dev/null 2>&1 || true
if ! systemctl restart wg-quick@wg0; then
  spx_warn "systemctl restart wg-quick@wg0 failed — printing journalctl & attempting direct wg-quick up wg0:"
  journalctl -u wg-quick@wg0 -n 25 --no-pager || true
  wg-quick up wg0 || true
fi

if ! ip link show wg0 >/dev/null 2>&1 || ! wg show wg0 >/dev/null 2>&1; then
  spx_err "WireGuard interface 'wg0' did NOT come up on this kernel/host. Check 'modprobe wireguard' and 'journalctl -u wg-quick@wg0 -n 40'."
  exit 1
fi

# Guard Docker iptables chains after UFW/netfilter updates
if declare -F ensure_docker_iptables_healthy >/dev/null 2>&1; then
  ensure_docker_iptables_healthy || true
fi

# Install 60s 24/7 OVH WireGuard, Proxmox NAT & Website self-heal watchdog
if [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
  sed -i 's/\r$//' "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
  chmod +x "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" 2>/dev/null || true
  bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --install-daemon >/dev/null 2>&1 || true
fi

cat <<'EOF_BINDER' > /usr/local/bin/assign-client-ip.sh
#!/usr/bin/env bash
set -euo pipefail
ACTION="${1:-}"; PUB_IP="${2:-}"; VM_IP="${3:-}"
DB_FILE="/etc/sparrowx/ip-bindings.db"
WAN_IF=$(ip route show default | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')
WAN_IF="${WAN_IF:-eth0}"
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
    command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true
    echo "{\"status\":\"bound\",\"public_ip\":\"${PUB_IP}\",\"private_ip\":\"${VM_IP}\"}"
    ;;
  unbind)
    iptables -t nat -D PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}" 2>/dev/null || true
    iptables -t nat -D POSTROUTING -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}" 2>/dev/null || true
    ip addr del "${PUB_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
    grep -v "^${PUB_IP} " "$DB_FILE" > "${DB_FILE}.tmp" || true
    mv "${DB_FILE}.tmp" "$DB_FILE"
    command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true
    ;;
  restore)
    while read -r p_ip v_ip; do [ -z "${p_ip:-}" ] && continue; "$0" bind "$p_ip" "$v_ip" >/dev/null; done < "$DB_FILE"
    ;;
  list) cat "$DB_FILE" ;;
esac
EOF_BINDER
chmod +x /usr/local/bin/assign-client-ip.sh

for envf in "${INSTALL_DIR}/.env" "/etc/sparrowx/app.env"; do
  if [ -f "${envf}" ]; then
    upsert_env_key "${envf}" "PROXMOX_API_URL" "https://${WG_NET}.2:8006"
    upsert_env_key "${envf}" "PROXMOX_BRIDGE" "vmbr1"
    upsert_env_key "${envf}" "PROXMOX_GATEWAY" "${VM_NET}.1"
  fi
done

if [ -f "${INSTALL_DIR}/scripts/pve-wireguard-setup.sh" ]; then
  cat <<EOF_PVE > /root/pve-wireguard-setup.sh
#!/usr/bin/env bash
# Pre-configured by SparrowX OVH Setup (${OVH_PUB_IP}:${WG_PORT})
set -euo pipefail
NON_INTERACTIVE="true"
OVH_PUB_IP="${OVH_PUB_IP}"
OVH_PUB_KEY="${OVH_PUB}"
PVE_PRIV_KEY="${SPA_PRIV}"
WG_PORT="${WG_PORT}"
WG_NET="${WG_NET}"
VM_NET="${VM_NET}"
EOF_PVE
  tail -n +2 "${INSTALL_DIR}/scripts/pve-wireguard-setup.sh" >> /root/pve-wireguard-setup.sh
else
  cat <<EOF_PVE > /root/pve-wireguard-setup.sh
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y --no-install-recommends wireguard-tools curl openssl iptables
modprobe wireguard 2>/dev/null || true
mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
cat <<'SYSCTL_PVE' > /etc/sysctl.d/99-sparrowx-pve.conf
net.ipv4.ip_forward=1
SYSCTL_PVE
sysctl --system >/dev/null 2>&1 || true
grep -qE '(^|[[:space:]])clientvps$' /etc/iproute2/rt_tables 2>/dev/null || echo "200 clientvps" >> /etc/iproute2/rt_tables
cat <<'SPAWG' > /etc/wireguard/wg0.conf
[Interface]
Address = ${WG_NET}.2/24
PrivateKey = ${SPA_PRIV}
MTU = 1380
Table = off
PostUp = ip route replace ${WG_NET}.0/24 dev wg0; ip route replace default dev wg0 table clientvps; ip rule del from ${VM_NET}.0/24 table clientvps 2>/dev/null || true; ip rule add from ${VM_NET}.0/24 table clientvps; iptables -C INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -i wg0 -p tcp --dport 8006 -j ACCEPT
PostDown = ip rule del from ${VM_NET}.0/24 table clientvps 2>/dev/null || true; iptables -D INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || true

[Peer]
PublicKey = ${OVH_PUB}
Endpoint = ${OVH_PUB_IP}:${WG_PORT}
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25
SPAWG
chmod 600 /etc/wireguard/wg0.conf
if ! grep -q "iface vmbr1" /etc/network/interfaces; then
cat <<'NET' >> /etc/network/interfaces

auto vmbr1
iface vmbr1 inet static
    address ${VM_NET}.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
NET
ifreload -a || systemctl restart networking || true
fi
wg-quick down wg0 >/dev/null 2>&1 || ip link delete dev wg0 >/dev/null 2>&1 || true
systemctl enable wg-quick@wg0 >/dev/null 2>&1 || true
systemctl restart wg-quick@wg0
systemctl restart pveproxy >/dev/null 2>&1 || true
pveum user add dashboard@pve 2>/dev/null || true
pveum role add CloudControl -privs "VM.Allocate VM.Audit VM.Clone VM.Config.CDROM VM.Config.CPU VM.Config.Cloudinit VM.Config.Disk VM.Config.HWType VM.Config.Memory VM.Config.Network VM.Config.Options VM.Console VM.Monitor VM.PowerMgmt Datastore.AllocateSpace Datastore.Audit SDN.Use" 2>/dev/null || true
pveum aclmod / -user dashboard@pve -role CloudControl
echo "=== Creating fresh Proxmox API token (save this Token ID & Secret!) ==="
pveum user token add dashboard@pve webapp-\$(date +%s) --privsep 0
wg show
EOF_PVE
fi

cp -f /root/pve-wireguard-setup.sh /root/proxmox-node-bootstrap.sh
chmod +x /root/pve-wireguard-setup.sh /root/proxmox-node-bootstrap.sh

spx_ok "OVH WireGuard Hub active on ${WG_NET}.1:${WG_PORT} (Peer: ${WG_NET}.2)"
if [ "${EXPOSE_PVE}" = "yes" ]; then
  spx_ok "Internet Proxmox Web UI & API forward active: https://${OVH_PUB_IP}:${EXPOSE_PVE_PORT} -> ${WG_NET}.2:8006"
fi
if [ "${EXPOSE_SSH}" = "yes" ]; then
  spx_ok "Internet Proxmox SSH forward active: ssh -p ${EXPOSE_SSH_PORT} root@${OVH_PUB_IP} -> ${WG_NET}.2:22"
fi
spx_ok "Saved pre-filled Proxmox setup script to /root/pve-wireguard-setup.sh"

echo ""
echo -e "${C_YELLOW}${C_BOLD}>>> RUN THIS ON YOUR PROXMOX (PVE) SHELL TO CONNECT VIA WIREGUARD + INTERNET <<<${C_RESET}"
echo "--------------------------------------------------------------------------------"
cat <<EOF_CMD
bash <(cat <<'SPX_PVE_EOF'
$(cat /root/pve-wireguard-setup.sh)
SPX_PVE_EOF
)
EOF_CMD
echo "--------------------------------------------------------------------------------"

if [ "${NON_INTERACTIVE}" != "true" ] && [ -t 0 ]; then
  echo ""
  echo -e "${C_CYAN}${C_BOLD}>>> STEP 2: PASTE THE PROXMOX OUTPUT BLOCK BELOW TO AUTO-CONFIGURE OVH <<<${C_RESET}"
  echo "  1) Copy & run the command block above in your Proxmox (PVE) shell."
  echo "  2) Paste the 'SparrowX Proxmox VE WireGuard & Internet Access Ready' output here."
  echo "  3) Auto-finishes right after the closing '========' line (or type DONE / Ctrl+D, or SKIP to finish without configuring)."
  echo ""

  PARSED_NODE=""
  PARSED_PVE_PUBKEY=""
  PARSED_API_URL=""
  PARSED_TLS_FP=""
  PARSED_TOKEN_ID=""
  PARSED_TOKEN_SECRET=""
  _seen_token_field="false"
  _skip_paste="false"

  while IFS= read -r _raw_line || [ -n "${_raw_line:-}" ]; do
    _line="${_raw_line%$'\r'}"
    _trim="$(printf '%s' "${_line}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"

    case "${_trim}" in
      SKIP|skip)
        _skip_paste="true"
        break
        ;;
      DONE|done|END|end)
        break
        ;;
    esac

    if [[ "${_trim}" =~ ^=+$ ]] && [ "${_seen_token_field}" = "true" ]; then
      break
    fi

    if [[ "${_line}" == *:* ]]; then
      _k="$(printf '%s' "${_line%%:*}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
      _v="$(printf '%s' "${_line#*:}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
      case "${_k}" in
        "Proxmox Node Name")
          [ -n "${_v}" ] && PARSED_NODE="${_v}"
          ;;
        "Proxmox WG Public Key")
          [ -n "${_v}" ] && PARSED_PVE_PUBKEY="${_v}"
          ;;
        "Tunnel API (for OVH)")
          [ -n "${_v}" ] && PARSED_API_URL="${_v}"
          ;;
        "PROXMOX_TLS_FINGERPRINT")
          if [ -n "${_v}" ] && [ "${_v}" != "unavailable" ]; then
            PARSED_TLS_FP="${_v}"
          fi
          ;;
        "PROXMOX_TOKEN_ID")
          if [ -n "${_v}" ]; then
            PARSED_TOKEN_ID="${_v}"
            _seen_token_field="true"
          fi
          ;;
        "PROXMOX_TOKEN_SECRET")
          if [ -n "${_v}" ] && [[ "${_v}" != \(* ]]; then
            PARSED_TOKEN_SECRET="${_v}"
          fi
          _seen_token_field="true"
          ;;
      esac
    fi
  done

  if [ "${_skip_paste}" = "true" ]; then
    spx_warn "Skipped Proxmox output paste. Run 'sudo ./fix.sh --proxmox-wizard' later to finish linking credentials."
    exit 0
  fi

  if [ -n "${PARSED_NODE}" ] || [ -n "${PARSED_TOKEN_ID}" ] || [ -n "${PARSED_TOKEN_SECRET}" ] || [ -n "${PARSED_TLS_FP}" ] || [ -n "${PARSED_API_URL}" ] || [ -n "${PARSED_PVE_PUBKEY}" ]; then
    echo ""
    spx_info "Parsed Proxmox configuration — applying automatically..."

    if [ -n "${PARSED_PVE_PUBKEY}" ] && [ "${PARSED_PVE_PUBKEY}" != "${SPA_PUB}" ]; then
      update_wg_peer_key /etc/wireguard/wg0.conf "${PARSED_PVE_PUBKEY}"
      systemctl restart wg-quick@wg0 >/dev/null 2>&1 || true
      spx_ok "Updated wg0 peer PublicKey to match Proxmox (${PARSED_PVE_PUBKEY})"
    fi

    FINAL_API_URL="${PARSED_API_URL:-https://${WG_NET}.2:8006}"
    FINAL_NODE="${PARSED_NODE:-${PROXMOX_NODE:-spa}}"

    for envf in "${INSTALL_DIR}/.env" "/etc/sparrowx/app.env"; do
      if [ -f "${envf}" ]; then
        # Strip stale legacy PVE_* aliases so mismatched tokens cannot shadow PROXMOX_* values
        sed -i '/^PVE_TOKEN_ID=/d; /^PVE_TOKEN_SECRET=/d; /^PVE_URL=/d' "${envf}" 2>/dev/null || true
        upsert_env_key "${envf}" "PROXMOX_API_URL" "${FINAL_API_URL}"
        upsert_env_key "${envf}" "PROXMOX_NODE" "${FINAL_NODE}"
        [ -n "${PARSED_TOKEN_ID}" ] && upsert_env_key "${envf}" "PROXMOX_TOKEN_ID" "${PARSED_TOKEN_ID}"
        [ -n "${PARSED_TOKEN_SECRET}" ] && upsert_env_key "${envf}" "PROXMOX_TOKEN_SECRET" "${PARSED_TOKEN_SECRET}"
        if [ -n "${PARSED_TLS_FP}" ]; then
          upsert_env_key "${envf}" "PROXMOX_TLS_FINGERPRINT" "${PARSED_TLS_FP}"
          upsert_env_key "${envf}" "PROXMOX_TLS_INSECURE" "false"
        else
          upsert_env_key "${envf}" "PROXMOX_TLS_INSECURE" "true"
        fi
        upsert_env_key "${envf}" "PROXMOX_BRIDGE" "vmbr1"
        upsert_env_key "${envf}" "PROXMOX_GATEWAY" "${VM_NET}.1"
        spx_ok "Updated Proxmox credentials in ${envf}"
      fi
    done

    COMPOSE_FILE="${INSTALL_DIR}/docker-compose.ovh.yml"
    if [ ! -f "${COMPOSE_FILE}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
      COMPOSE_FILE="${INSTALL_DIR}/docker-compose.yml"
    fi
    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && [ -f "${COMPOSE_FILE}" ]; then
      spx_info "Recreating sparrowx-app container so new Proxmox credentials take effect..."
      docker compose -f "${COMPOSE_FILE}" up -d --no-deps --no-build --force-recreate sparrowx >/dev/null 2>&1 || \
        docker restart sparrowx-app >/dev/null 2>&1 || true
      spx_ok "sparrowx-app container refreshed"
    fi

    echo ""
    spx_info "Verifying WireGuard tunnel & live Proxmox VE API..."
    wg show wg0 || true

    if [ -n "${PARSED_TOKEN_ID}" ] && [ -n "${PARSED_TOKEN_SECRET}" ]; then
      _pve_code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 8 \
        -H "Authorization: PVEAPIToken=${PARSED_TOKEN_ID}=${PARSED_TOKEN_SECRET}" \
        "${FINAL_API_URL%/}/api2/json/nodes/${FINAL_NODE}/status" 2>/dev/null || echo "000")"
      if [ "${_pve_code}" = "200" ]; then
        spx_ok "Live Proxmox API verified (HTTP 200 at ${FINAL_API_URL%/}/api2/json/nodes/${FINAL_NODE}/status)!"
      else
        spx_warn "Proxmox API check returned HTTP ${_pve_code} — verify Proxmox wg0 is up ('wg show' on PVE) and UDP ${WG_PORT} is open."
      fi
    fi
  else
    spx_warn "No Proxmox output fields detected. Run 'sudo ./fix.sh --proxmox-wizard' when ready."
  fi
fi
