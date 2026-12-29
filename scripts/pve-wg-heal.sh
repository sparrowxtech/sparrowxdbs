#!/usr/bin/env bash
# ==============================================================================
# SparrowX Proxmox VE (PVE) 24/7 WireGuard, Routing & PVEProxy Self-Healer
# ==============================================================================
# Keeps WireGuard wg0, clientvps policy routing, vmbr1, sysctl rp_filter=0,
# iptables INPUT rules for wg0 (:8006/:22), and pveproxy/pvedaemon healthy.
#
# Usage:
#   bash scripts/pve-wg-heal.sh [--once | --install-daemon | --status]
# ==============================================================================
set -u

ACTION="once"
for arg in "$@"; do
  case "${arg}" in
    --install-daemon|--install) ACTION="install-daemon" ;;
    --once|--maintain) ACTION="once" ;;
    --status) ACTION="status" ;;
    --help|-h)
      cat <<'HELP'
SparrowX Proxmox VE 24/7 WireGuard & PVEProxy Self-Healer

Usage:
  sparrowx-pve-wg-heal [--once | --install-daemon | --status]

Options:
  --once            Run a single diagnostic & self-heal pass (default)
  --install-daemon  Install & enable 60s systemd timer (sparrowx-pve-wg-heal.timer)
  --status          Show WireGuard, routes, rp_filter & pveproxy health
HELP
      exit 0
      ;;
  esac
done

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
LOG_FILE="/var/log/sparrowx-pve-wg-heal.log"
COOLDOWN_FILE="/tmp/sparrowx-pve-wg-restart.ts"
COOLDOWN_SEC=180

log_msg() {
  local level="$1"; shift
  local line="[$(date '+%Y-%m-%d %H:%M:%S')] [${level}] $*"
  echo "${line}"
  mkdir -p "$(dirname "${LOG_FILE}")" 2>/dev/null || true
  echo "${line}" >> "${LOG_FILE}" 2>/dev/null || true
}

rotate_log() {
  if [ -f "${LOG_FILE}" ]; then
    local sz
    sz="$(stat -c%s "${LOG_FILE}" 2>/dev/null || wc -c < "${LOG_FILE}" 2>/dev/null || echo 0)"
    if [ "${sz:-0}" -gt 2097152 ]; then
      tail -n 500 "${LOG_FILE}" > "${LOG_FILE}.tmp" 2>/dev/null && mv -f "${LOG_FILE}.tmp" "${LOG_FILE}" 2>/dev/null || true
    fi
  fi
}

disable_legacy_units() {
  local legacy_svc
  for legacy_svc in sparrowx-spa-heal.service sparrowx-tcp-tunnel.service proxmox-public-tunnel.service; do
    if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files 2>/dev/null | grep -q "^${legacy_svc}"; then
      systemctl disable --now "${legacy_svc}" >/dev/null 2>&1 || true
    fi
  done
}

parse_pve_wg_config() {
  WG_CONF="/etc/wireguard/wg0.conf"
  WG_NET="10.99.0"
  VM_NET="10.10.10"
  OVH_PUB_KEY=""
  OVH_ENDPOINT=""

  [ -f "${WG_CONF}" ] || return 1

  local addr_line rule_line ep_line pk_line
  addr_line="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' "${WG_CONF}" 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "${addr_line}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]]; then
    WG_NET="${BASH_REMATCH[1]}"
  fi

  rule_line="$(grep -oE 'from[[:space:]]+[0-9]+\.[0-9]+\.[0-9]+\.0/24' "${WG_CONF}" 2>/dev/null | head -n1 || true)"
  if [[ "${rule_line}" =~ ([0-9]+\.[0-9]+\.[0-9]+)\.0/24 ]]; then
    VM_NET="${BASH_REMATCH[1]}"
  elif command -v ip >/dev/null 2>&1; then
    local live_vm
    live_vm="$(ip -4 addr show dev vmbr1 2>/dev/null | awk '/inet /{print $2; exit}' || true)"
    if [[ "${live_vm}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]]; then
      VM_NET="${BASH_REMATCH[1]}"
    fi
  fi

  pk_line="$(awk -F= '/^[[:space:]]*PublicKey[[:space:]]*=/{sub(/^[^=]*=/,""); print; exit}' "${WG_CONF}" 2>/dev/null | tr -d '[:space:]' || true)"
  OVH_PUB_KEY="${pk_line}"
  ep_line="$(awk -F= '/^[[:space:]]*Endpoint[[:space:]]*=/{sub(/^[^=]*=/,""); print; exit}' "${WG_CONF}" 2>/dev/null | tr -d '[:space:]' || true)"
  OVH_ENDPOINT="${ep_line}"
  return 0
}

ensure_pve_sysctl() {
  mkdir -p /etc/sysctl.d 2>/dev/null || true
  if [ ! -f /etc/sysctl.d/99-sparrowx-pve.conf ] || ! grep -q "net.ipv4.conf.wg0.rp_filter=0" /etc/sysctl.d/99-sparrowx-pve.conf 2>/dev/null; then
    cat > /etc/sysctl.d/99-sparrowx-pve.conf <<'EOF_SYSCTL'
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_SYSCTL
  fi
  sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
  sysctl -w net.ipv4.conf.all.rp_filter=0 >/dev/null 2>&1 || true
  sysctl -w net.ipv4.conf.default.rp_filter=0 >/dev/null 2>&1 || true
  sysctl -w net.ipv4.conf.wg0.rp_filter=0 >/dev/null 2>&1 || true
}

ensure_routing_and_fw() {
  grep -qE '(^|[[:space:]])clientvps$' /etc/iproute2/rt_tables 2>/dev/null || echo "200 clientvps" >> /etc/iproute2/rt_tables
  grep -qE '(^|[[:space:]])clientvps_in$' /etc/iproute2/rt_tables 2>/dev/null || echo "201 clientvps_in" >> /etc/iproute2/rt_tables

  if ip link show vmbr1 >/dev/null 2>&1; then
    ip link set dev vmbr1 up >/dev/null 2>&1 || true
  elif grep -q "iface vmbr1" /etc/network/interfaces 2>/dev/null; then
    ifup vmbr1 >/dev/null 2>&1 || ifreload -a >/dev/null 2>&1 || true
  fi

  local ipt
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"

  if ip link show wg0 >/dev/null 2>&1; then
    ip route replace "${WG_NET}.0/24" dev wg0 >/dev/null 2>&1 || true
    ip route replace default dev wg0 table clientvps >/dev/null 2>&1 || true
    if ! ip rule show 2>/dev/null | grep -qE "from ${VM_NET}\.0/24.*lookup clientvps"; then
      ip rule del from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
      ip rule add from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
    fi
    if [ -x "${ipt}" ]; then
      "${ipt}" -w -t mangle -C FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
        "${ipt}" -w -t mangle -A FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
      "${ipt}" -w -t mangle -C FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
        "${ipt}" -w -t mangle -A FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
    fi
  fi

  if [ -x "${ipt}" ]; then
    "${ipt}" -w -C INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || \
      "${ipt}" -w -I INPUT 1 -i wg0 -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || true
    "${ipt}" -w -C INPUT -i wg0 -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || \
      "${ipt}" -w -I INPUT 1 -i wg0 -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || true
  fi

  # Mumbai India (wg-in / vmbr2 / 10.10.20.0/24 / table clientvps_in)
  if [ -f /etc/wireguard/wg-in.conf ]; then
    if ! ip link show wg-in >/dev/null 2>&1 || ! wg show wg-in >/dev/null 2>&1; then
      log_msg "HEAL" "WireGuard wg-in down on Proxmox — bringing up wg-quick@wg-in..."
      systemctl restart wg-quick@wg-in >/dev/null 2>&1 || wg-quick up wg-in >/dev/null 2>&1 || true
    fi
    sysctl -w net.ipv4.conf.wg-in.rp_filter=0 >/dev/null 2>&1 || true
    local in_wg_net="10.99.1" in_vm_net="10.10.20" in_addr
    in_addr="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg-in.conf 2>/dev/null | tr -d '[:space:]' || true)"
    [[ "${in_addr}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]] && in_wg_net="${BASH_REMATCH[1]}"
    if ip link show vmbr2 >/dev/null 2>&1; then
      ip link set dev vmbr2 up >/dev/null 2>&1 || true
      if ! ip -4 addr show dev vmbr2 2>/dev/null | grep -qE "[[:space:]]${in_vm_net}\.1/24"; then
        ip addr replace "${in_vm_net}.1/24" dev vmbr2 >/dev/null 2>&1 || true
      fi
    elif grep -q "iface vmbr2" /etc/network/interfaces 2>/dev/null; then
      ifup vmbr2 >/dev/null 2>&1 || ifreload -a >/dev/null 2>&1 || true
    fi
    if ip link show wg-in >/dev/null 2>&1; then
      ip route replace "${in_wg_net}.0/24" dev wg-in >/dev/null 2>&1 || true
      ip route replace default dev wg-in table clientvps_in >/dev/null 2>&1 || true
      if ! ip rule show 2>/dev/null | grep -qE "from ${in_vm_net}\.0/24.*lookup clientvps_in"; then
        ip rule del from "${in_vm_net}.0/24" table clientvps_in >/dev/null 2>&1 || true
        ip rule add from "${in_vm_net}.0/24" table clientvps_in >/dev/null 2>&1 || true
      fi
      if [ -x "${ipt}" ]; then
        "${ipt}" -w -C INPUT -i wg-in -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || \
          "${ipt}" -w -I INPUT 1 -i wg-in -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || true
        "${ipt}" -w -C INPUT -i wg-in -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || \
          "${ipt}" -w -I INPUT 1 -i wg-in -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || true
        "${ipt}" -w -t mangle -C FORWARD -o wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
          "${ipt}" -w -t mangle -A FORWARD -o wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
        "${ipt}" -w -t mangle -C FORWARD -i wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
          "${ipt}" -w -t mangle -A FORWARD -i wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
      fi
    fi
  fi
}

heal_pve_services() {
  command -v systemctl >/dev/null 2>&1 || return 0
  if systemctl list-unit-files 2>/dev/null | grep -q '^pvedaemon.service'; then
    if ! systemctl is-active --quiet pvedaemon; then
      log_msg "HEAL" "pvedaemon inactive — restarting..."
      systemctl restart pvedaemon >/dev/null 2>&1 || true
    fi
  fi
  if systemctl list-unit-files 2>/dev/null | grep -q '^pveproxy.service'; then
    local proxy_ok="yes"
    if ! systemctl is-active --quiet pveproxy; then
      proxy_ok="no"
    elif command -v curl >/dev/null 2>&1 && ! curl -sk --max-time 4 "https://127.0.0.1:8006/" >/dev/null 2>&1; then
      proxy_ok="no"
    fi
    if [ "${proxy_ok}" != "yes" ]; then
      log_msg "HEAL" "pveproxy unhealthy or unreachable on :8006 — restarting pveproxy..."
      systemctl restart pveproxy >/dev/null 2>&1 || true
    fi
  fi
}

heal_pve_wireguard() {
  parse_pve_wg_config || return 0
  command -v wg >/dev/null 2>&1 || return 0
  command -v wg-quick >/dev/null 2>&1 || return 0

  if ! ip link show wg0 >/dev/null 2>&1 || ! wg show wg0 >/dev/null 2>&1; then
    log_msg "HEAL" "WireGuard wg0 down on Proxmox — bringing up wg-quick@wg0..."
    systemctl restart wg-quick@wg0 >/dev/null 2>&1 || wg-quick up wg0 >/dev/null 2>&1 || true
    ensure_pve_sysctl
    ensure_routing_and_fw
  else
    ensure_routing_and_fw
  fi

  local now_ts latest_hs hs_age need_recover="no"
  now_ts="$(date +%s)"
  latest_hs="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>m) m=$2} END{print m+0}' || echo 0)"
  if [ "${latest_hs:-0}" -gt 0 ]; then
    hs_age=$((now_ts - latest_hs))
  else
    hs_age=999999
  fi

  if ! ping -c 2 -W 2 "${WG_NET}.1" >/dev/null 2>&1 || [ "${hs_age}" -gt 150 ]; then
    need_recover="yes"
  fi

  if [ "${need_recover}" = "yes" ]; then
    if [ -n "${OVH_PUB_KEY}" ] && [ -n "${OVH_ENDPOINT}" ]; then
      wg set wg0 peer "${OVH_PUB_KEY}" endpoint "${OVH_ENDPOINT}" persistent-keepalive 25 >/dev/null 2>&1 || true
      sleep 2
    fi

    if ! ping -c 2 -W 2 "${WG_NET}.1" >/dev/null 2>&1; then
      local last_restart
      last_restart="$(cat "${COOLDOWN_FILE}" 2>/dev/null || echo 0)"
      if [ $((now_ts - ${last_restart:-0})) -ge "${COOLDOWN_SEC}" ]; then
        printf '%s\n' "${now_ts}" > "${COOLDOWN_FILE}" 2>/dev/null || true
        log_msg "HEAL" "OVH peer ${WG_NET}.1 unreachable (handshake age=${hs_age}s) — bouncing wg0..."
        wg-quick down wg0 >/dev/null 2>&1 || ip link delete dev wg0 >/dev/null 2>&1 || true
        systemctl restart wg-quick@wg0 >/dev/null 2>&1 || wg-quick up wg0 >/dev/null 2>&1 || true
        ensure_pve_sysctl
        ensure_routing_and_fw
        if ping -c 1 -W 3 "${WG_NET}.1" >/dev/null 2>&1; then
          log_msg "OK" "Recovered WireGuard tunnel to OVH (${WG_NET}.1)"
        else
          log_msg "WARN" "OVH ${WG_NET}.1 still unreachable after wg0 bounce (check OVH UDP endpoint ${OVH_ENDPOINT})"
        fi
      fi
    fi
  fi
}

show_status() {
  echo "=================================================================="
  echo "  SPARROWX PROXMOX VE WIREGUARD & PVEPROXY STATUS"
  echo "=================================================================="
  echo "  ip_forward    : $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo n/a)"
  echo "  rp_filter.all : $(sysctl -n net.ipv4.conf.all.rp_filter 2>/dev/null || echo n/a)"
  echo "  rp_filter.wg0 : $(sysctl -n net.ipv4.conf.wg0.rp_filter 2>/dev/null || echo n/a)"
  echo "  pveproxy      : $(systemctl is-active pveproxy 2>/dev/null || echo unknown)"
  echo "  pvedaemon     : $(systemctl is-active pvedaemon 2>/dev/null || echo unknown)"
  echo "  Timer active  : $(systemctl is-active sparrowx-pve-wg-heal.timer 2>/dev/null || echo inactive)"
  if command -v wg >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1; then
    echo "--- WireGuard wg0 ---"
    wg show wg0 || true
  else
    echo "  WireGuard wg0 : NOT ACTIVE"
  fi
  echo "--- Policy Routing (clientvps) ---"
  ip rule show 2>/dev/null | grep -E "clientvps|10\.10\.10" || true
  ip route show table clientvps 2>/dev/null || true
}

install_daemon() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "[ERROR] Root privileges required for --install-daemon." >&2
    exit 1
  fi
  mkdir -p /usr/local/sbin /usr/local/bin /etc/systemd/system 2>/dev/null || true
  cp -f "${SCRIPT_SOURCE}" /usr/local/sbin/sparrowx-pve-wg-heal.sh
  sed -i 's/\r$//' /usr/local/sbin/sparrowx-pve-wg-heal.sh 2>/dev/null || true
  chmod +x /usr/local/sbin/sparrowx-pve-wg-heal.sh
  ln -sf /usr/local/sbin/sparrowx-pve-wg-heal.sh /usr/local/bin/sparrowx-pve-wg-heal 2>/dev/null || true

  cat > /etc/systemd/system/sparrowx-pve-wg-heal.service <<'EOF_SVC'
[Unit]
Description=SparrowX Proxmox VE 24/7 WireGuard, Routing & PVEProxy Self-Healer
After=network-online.target wg-quick@wg0.service pveproxy.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash /usr/local/sbin/sparrowx-pve-wg-heal.sh --once
Nice=10
EOF_SVC

  cat > /etc/systemd/system/sparrowx-pve-wg-heal.timer <<'EOF_TMR'
[Unit]
Description=Run SparrowX Proxmox WireGuard & PVEProxy Self-Healer every 60 seconds

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s
Unit=sparrowx-pve-wg-heal.service

[Install]
WantedBy=timers.target
EOF_TMR

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-pve-wg-heal.timer >/dev/null 2>&1 || true
  log_msg "OK" "Installed & activated systemd timer: sparrowx-pve-wg-heal.timer (60s)"
}

case "${ACTION}" in
  status)
    show_status
    exit 0
    ;;
  install-daemon)
    install_daemon
    ;;
esac

if [ "$(id -u)" -ne 0 ]; then
  echo "[ERROR] Root privileges required." >&2
  exit 1
fi

HEAL_LOCK="/var/run/sparrowx-pve-wg-heal.lock"
[ -w /var/run ] || HEAL_LOCK="/tmp/sparrowx-pve-wg-heal.lock"
if command -v flock >/dev/null 2>&1; then
  exec 7>"${HEAL_LOCK}"
  if ! flock -n 7; then
    exit 0
  fi
fi

rotate_log
disable_legacy_units
ensure_pve_sysctl
heal_pve_services
heal_pve_wireguard
