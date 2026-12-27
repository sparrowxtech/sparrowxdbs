#!/usr/bin/env bash
# ==============================================================================
# SparrowX OVH 24/7 WireGuard, Proxmox NAT & Website Self-Heal Watchdog
# ==============================================================================
# Keeps WireGuard wg0, Proxmox :8006 NAT forwarding, Docker iptables chains,
# and SparrowX web containers/services healthy across reboots, UFW reloads,
# Docker restarts, and update.sh / fix.sh runs.
#
# Usage:
#   sudo bash scripts/ovh-wg-heal.sh [--once | --install-daemon | --status]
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
SparrowX OVH 24/7 WireGuard & Website Self-Heal Watchdog

Usage:
  sparrowx-wg-heal [--once | --install-daemon | --status]

Options:
  --once            Run a single diagnostic & self-heal pass (default)
  --install-daemon  Install & enable 60s systemd timer (sparrowx-wg-heal.timer)
  --status          Print WireGuard, NAT, sysctl, Docker iptables & web health
HELP
      exit 0
      ;;
  esac
done

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" 2>/dev/null && pwd || pwd)"
INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." 2>/dev/null && pwd || echo "/opt/sparrowxdbs")"
if [ ! -f "${INSTALL_DIR}/docker-compose.ovh.yml" ] && [ ! -f "${INSTALL_DIR}/package.json" ]; then
  if [ -d "/opt/sparrowxdbs" ]; then
    INSTALL_DIR="/opt/sparrowxdbs"
  elif [ -d "/opt/sparrowx" ]; then
    INSTALL_DIR="/opt/sparrowx"
  fi
fi

LOG_FILE="/var/log/sparrowx-wg-heal.log"
COOLDOWN_FILE="/tmp/sparrowx-wg-restart.ts"
COOLDOWN_SEC=300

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

load_env_file "${INSTALL_DIR}/.env"
load_env_file "/etc/sparrowx/app.env"

detect_wan_if() {
  local iface=""
  iface="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
  if [ -z "${iface}" ] || ! ip link show "${iface}" >/dev/null 2>&1; then
    iface="$(ip -o link show up 2>/dev/null | awk -F': ' '$2 != "lo" && $2 !~ /^(docker|br-|veth|wg)/ {print $2; exit}' || echo "eth0")"
  fi
  echo "${iface:-eth0}"
}

parse_wg_config() {
  WG_CONF="${1:-/etc/wireguard/wg0.conf}"
  WG_IF="$(basename "${WG_CONF}" .conf)"
  [ -z "${WG_IF}" ] && WG_IF="wg0"
  WG_NET="10.99.0"
  WG_PORT="51820"
  if [ "${WG_IF}" = "wg-in" ]; then
    VM_NET="10.10.20"
    WG_NET="10.99.1"
    WG_PORT="51821"
  else
    VM_NET="10.10.10"
  fi
  EXPOSE_PVE_PORT="${EXPOSE_PVE_PORT:-8006}"
  EXPOSE_SSH_PORT="${EXPOSE_SSH_PORT:-}"
  HAS_EXPOSE_PVE="no"
  HAS_EXPOSE_SSH="no"

  [ -f "${WG_CONF}" ] || return 1

  local addr_line lp_line allowed_line
  addr_line="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' "${WG_CONF}" 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "${addr_line}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]]; then
    WG_NET="${BASH_REMATCH[1]}"
  fi

  lp_line="$(awk -F= '/^[[:space:]]*ListenPort[[:space:]]*=/{print $2; exit}' "${WG_CONF}" 2>/dev/null | tr -d '[:space:]' || true)"
  [[ "${lp_line}" =~ ^[0-9]+$ ]] && WG_PORT="${lp_line}"

  allowed_line="$(awk -F= '/^[[:space:]]*AllowedIPs[[:space:]]*=/{print $2; exit}' "${WG_CONF}" 2>/dev/null || true)"
  if [[ "${allowed_line}" =~ ([0-9]+\.[0-9]+\.[0-9]+)\.0/24 ]]; then
    if [ "${BASH_REMATCH[1]}" != "${WG_NET}" ]; then
      VM_NET="${BASH_REMATCH[1]}"
    fi
  fi

  if grep -qE -- "--to-destination[[:space:]]+${WG_NET}\.2:8006" "${WG_CONF}" 2>/dev/null; then
    HAS_EXPOSE_PVE="yes"
    local parsed_pve_port
    parsed_pve_port="$(grep -E -- "--to-destination[[:space:]]+${WG_NET}\.2:8006" "${WG_CONF}" 2>/dev/null | sed -nE 's/.*--dport[[:space:]]+([0-9]+).*/\1/p' | head -n1 || true)"
    [[ "${parsed_pve_port}" =~ ^[0-9]+$ ]] && EXPOSE_PVE_PORT="${parsed_pve_port}"
  elif [ "${WG_IF}" = "wg0" ] && [ -n "${PROXMOX_API_URL:-}" ]; then
    HAS_EXPOSE_PVE="yes"
  fi

  if grep -qE -- "--to-destination[[:space:]]+${WG_NET}\.2:22" "${WG_CONF}" 2>/dev/null; then
    HAS_EXPOSE_SSH="yes"
    local parsed_ssh_port
    parsed_ssh_port="$(grep -E -- "--to-destination[[:space:]]+${WG_NET}\.2:22" "${WG_CONF}" 2>/dev/null | sed -nE 's/.*--dport[[:space:]]+([0-9]+).*/\1/p' | head -n1 || true)"
    [[ "${parsed_ssh_port}" =~ ^[0-9]+$ ]] && EXPOSE_SSH_PORT="${parsed_ssh_port}"
  fi
  return 0
}

ensure_sysctl_shield() {
  local changed="no"
  mkdir -p /etc/sysctl.d 2>/dev/null || true
  if [ ! -f /etc/sysctl.d/99-sparrowx-zz-wireguard.conf ] || ! grep -q "net.ipv4.conf.all.rp_filter=0" /etc/sysctl.d/99-sparrowx-zz-wireguard.conf 2>/dev/null; then
    cat > /etc/sysctl.d/99-sparrowx-zz-wireguard.conf <<'EOF_SYS'
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_SYS
    changed="yes"
  fi

  local cur_fwd cur_all_rp cur_def_rp cur_wg_rp
  cur_fwd="$(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo 0)"
  cur_all_rp="$(sysctl -n net.ipv4.conf.all.rp_filter 2>/dev/null || echo 1)"
  cur_def_rp="$(sysctl -n net.ipv4.conf.default.rp_filter 2>/dev/null || echo 1)"
  cur_wg_rp="$(sysctl -n net.ipv4.conf.wg0.rp_filter 2>/dev/null || echo 0)"

  if [ "${cur_fwd}" != "1" ] || [ "${cur_all_rp}" != "0" ] || [ "${cur_def_rp}" != "0" ] || [ "${cur_wg_rp}" != "0" ] || [ "${changed}" = "yes" ]; then
    sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
    sysctl -w net.ipv4.conf.all.rp_filter=0 >/dev/null 2>&1 || true
    sysctl -w net.ipv4.conf.default.rp_filter=0 >/dev/null 2>&1 || true
    sysctl -w net.ipv4.conf.wg0.rp_filter=0 >/dev/null 2>&1 || true
    log_msg "HEAL" "Restored ip_forward=1 and rp_filter=0 (all/default/wg0) in kernel + 99-sparrowx-zz-wireguard.conf"
  fi
}

ensure_ipt_rule() {
  local table="$1" chain="$2" mode="$3"
  shift 3
  local ipt
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  [ -x "${ipt}" ] || return 0
  if ! "${ipt}" -w -t "${table}" -C "${chain}" "$@" >/dev/null 2>&1; then
    if [ "${mode}" = "INSERT" ]; then
      "${ipt}" -w -t "${table}" -I "${chain}" 1 "$@" >/dev/null 2>&1 || true
    else
      "${ipt}" -w -t "${table}" -A "${chain}" "$@" >/dev/null 2>&1 || true
    fi
    return 0
  fi
  return 1
}

purge_legacy_nat_rules() {
  local ipt
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  [ -x "${ipt}" ] || return 0
  "${ipt}" -w -t nat -D PREROUTING -j SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -t nat -F SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -t nat -X SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -D FORWARD -j SPARROWX_FWD >/dev/null 2>&1 || true
  "${ipt}" -w -F SPARROWX_FWD >/dev/null 2>&1 || true
  "${ipt}" -w -X SPARROWX_FWD >/dev/null 2>&1 || true
  local wan_if="$1" pve_port="$2"
  while "${ipt}" -w -t nat -D PREROUTING -p tcp --dport "${pve_port}" -j DNAT --to-destination 10.200.0.2:8006 >/dev/null 2>&1; do :; done
  while "${ipt}" -w -t nat -D PREROUTING -i "${wan_if}" -p tcp --dport "${pve_port}" -j DNAT --to-destination 10.200.0.2:8006 >/dev/null 2>&1; do :; done
}

apply_wireguard_nat_and_fw() {
  local wan_if="$1" pub_ip="$2"
  local rule_added=0
  local wg_if="${WG_IF:-wg0}"

  if [ "${wg_if}" = "wg0" ]; then
    purge_legacy_nat_rules "${wan_if}" "${EXPOSE_PVE_PORT}"
  fi

  ensure_ipt_rule filter INPUT INSERT -p udp --dport "${WG_PORT}" -j ACCEPT && rule_added=1
  ensure_ipt_rule filter FORWARD INSERT -i "${wg_if}" -o "${wan_if}" -s "${VM_NET}.0/24" -j ACCEPT && rule_added=1
  ensure_ipt_rule filter FORWARD INSERT -i "${wan_if}" -o "${wg_if}" -d "${VM_NET}.0/24" -j ACCEPT && rule_added=1
  ensure_ipt_rule filter FORWARD INSERT -i "${wg_if}" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT && rule_added=1
  ensure_ipt_rule mangle FORWARD APPEND -o "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu && rule_added=1

  if [ "${HAS_EXPOSE_PVE}" = "yes" ]; then
    ensure_ipt_rule filter INPUT INSERT -p tcp --dport "${EXPOSE_PVE_PORT}" -j ACCEPT && rule_added=1
    ensure_ipt_rule nat PREROUTING INSERT -i "${wan_if}" -p tcp --dport "${EXPOSE_PVE_PORT}" -j DNAT --to-destination "${WG_NET}.2:8006" && rule_added=1
    if [ -n "${pub_ip}" ]; then
      ensure_ipt_rule nat PREROUTING INSERT ! -i "${wg_if}" -d "${pub_ip}" -p tcp --dport "${EXPOSE_PVE_PORT}" -j DNAT --to-destination "${WG_NET}.2:8006" && rule_added=1
    fi
    ensure_ipt_rule nat POSTROUTING APPEND -o "${wg_if}" -d "${WG_NET}.2" -p tcp --dport 8006 -j MASQUERADE && rule_added=1
    ensure_ipt_rule filter FORWARD INSERT -o "${wg_if}" -d "${WG_NET}.2" -p tcp --dport 8006 -j ACCEPT && rule_added=1
    ensure_ipt_rule filter FORWARD INSERT -i "${wg_if}" -s "${WG_NET}.2" -p tcp --sport 8006 -j ACCEPT && rule_added=1
  fi

  if [ "${HAS_EXPOSE_SSH}" = "yes" ] && [ -n "${EXPOSE_SSH_PORT}" ]; then
    ensure_ipt_rule filter INPUT INSERT -p tcp --dport "${EXPOSE_SSH_PORT}" -j ACCEPT && rule_added=1
    ensure_ipt_rule nat PREROUTING INSERT -i "${wan_if}" -p tcp --dport "${EXPOSE_SSH_PORT}" -j DNAT --to-destination "${WG_NET}.2:22" && rule_added=1
    if [ -n "${pub_ip}" ]; then
      ensure_ipt_rule nat PREROUTING INSERT ! -i "${wg_if}" -d "${pub_ip}" -p tcp --dport "${EXPOSE_SSH_PORT}" -j DNAT --to-destination "${WG_NET}.2:22" && rule_added=1
    fi
    ensure_ipt_rule nat POSTROUTING APPEND -o "${wg_if}" -d "${WG_NET}.2" -p tcp --dport 22 -j MASQUERADE && rule_added=1
    ensure_ipt_rule filter FORWARD INSERT -o "${wg_if}" -d "${WG_NET}.2" -p tcp --dport 22 -j ACCEPT && rule_added=1
    ensure_ipt_rule filter FORWARD INSERT -i "${wg_if}" -s "${WG_NET}.2" -p tcp --sport 22 -j ACCEPT && rule_added=1
  fi

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow "${WG_PORT}/udp" >/dev/null 2>&1 || true
    if [ "${HAS_EXPOSE_PVE}" = "yes" ]; then
      ufw allow "${EXPOSE_PVE_PORT}/tcp" >/dev/null 2>&1 || true
      ufw route allow proto tcp to "${WG_NET}.2" port 8006 >/dev/null 2>&1 || true
    fi
    if [ "${HAS_EXPOSE_SSH}" = "yes" ] && [ -n "${EXPOSE_SSH_PORT}" ]; then
      ufw allow "${EXPOSE_SSH_PORT}/tcp" >/dev/null 2>&1 || true
      ufw route allow proto tcp to "${WG_NET}.2" port 22 >/dev/null 2>&1 || true
    fi
  fi

  if [ "${rule_added}" -eq 1 ]; then
    log_msg "HEAL" "Re-applied WireGuard NAT/FORWARD/MSS rules on ${wg_if} (${VM_NET}.0/24, port ${WG_PORT}/udp)"
  fi
}

heal_wireguard_layer() {
  command -v wg >/dev/null 2>&1 || return 0
  command -v wg-quick >/dev/null 2>&1 || return 0

  local wan_if pub_ip wg_confs=() conf_file wg_if cd_file
  wan_if="$(detect_wan_if)"
  pub_ip="${SPARROWX_PUBLIC_IP:-$(ip -4 -o addr show dev "${wan_if}" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)}"

  for conf_file in /etc/wireguard/wg*.conf; do
    [ -f "${conf_file}" ] && wg_confs+=("${conf_file}")
  done
  if [ "${#wg_confs[@]}" -eq 0 ]; then
    [ -f /etc/wireguard/wg0.conf ] && wg_confs=("/etc/wireguard/wg0.conf") || return 0
  fi

  for conf_file in "${wg_confs[@]}"; do
    parse_wg_config "${conf_file}" || continue
    wg_if="${WG_IF:-wg0}"
    cd_file="/tmp/sparrowx-wg-restart-${wg_if}.ts"

    if ! ip link show "${wg_if}" >/dev/null 2>&1 || ! wg show "${wg_if}" >/dev/null 2>&1; then
      log_msg "HEAL" "WireGuard ${wg_if} interface down/missing — bringing up wg-quick@${wg_if}..."
      systemctl restart "wg-quick@${wg_if}" >/dev/null 2>&1 || wg-quick up "${wg_if}" >/dev/null 2>&1 || true
    fi
    sysctl -w "net.ipv4.conf.${wg_if}.rp_filter=0" >/dev/null 2>&1 || true

    apply_wireguard_nat_and_fw "${wan_if}" "${pub_ip}"

    if [ "${wg_if}" = "wg0" ] && [ -f /etc/sparrowx/ip-bindings.db ] && [ -s /etc/sparrowx/ip-bindings.db ] && [ -x /usr/local/bin/assign-client-ip.sh ]; then
      /usr/local/bin/assign-client-ip.sh restore >/dev/null 2>&1 || true
    fi

    # Live tunnel health check: ping peer + handshake age; bounce only with cooldown
    if ! ping -c 1 -W 2 "${WG_NET}.2" >/dev/null 2>&1; then
      local now_ts latest_hs hs_age last_restart
      now_ts="$(date +%s)"
      latest_hs="$(wg show "${wg_if}" latest-handshakes 2>/dev/null | awk '{if($2>m) m=$2} END{print m+0}' || echo 0)"
      if [ "${latest_hs:-0}" -gt 0 ]; then
        hs_age=$((now_ts - latest_hs))
      else
        hs_age=999999
      fi

      if [ "${hs_age}" -gt 180 ]; then
        last_restart="$(cat "${cd_file}" 2>/dev/null || echo 0)"
        if [ $((now_ts - ${last_restart:-0})) -ge "${COOLDOWN_SEC}" ]; then
          printf '%s\n' "${now_ts}" > "${cd_file}" 2>/dev/null || true
          log_msg "HEAL" "Peer ${WG_NET}.2 unreachable on ${wg_if} & handshake stale (${hs_age}s) — restarting wg-quick@${wg_if}..."
          wg-quick down "${wg_if}" >/dev/null 2>&1 || ip link delete dev "${wg_if}" >/dev/null 2>&1 || true
          systemctl restart "wg-quick@${wg_if}" >/dev/null 2>&1 || wg-quick up "${wg_if}" >/dev/null 2>&1 || true
          sysctl -w "net.ipv4.conf.${wg_if}.rp_filter=0" >/dev/null 2>&1 || true
          apply_wireguard_nat_and_fw "${wan_if}" "${pub_ip}"
        fi
      fi
    fi
  done
}

is_deploy_locked() {
  local deploy_lock="/var/run/sparrowx-deploy.lock"
  [ -w /var/run ] || deploy_lock="/tmp/sparrowx-deploy.lock"
  command -v flock >/dev/null 2>&1 || return 1
  if [ -f "${deploy_lock}" ]; then
    if ! flock -n 8 8>"${deploy_lock}" 2>/dev/null; then
      return 0
    fi
    exec 8>&- 2>/dev/null || true
  fi
  return 1
}

heal_docker_and_websites() {
  is_deploy_locked && return 0

  local compose_file="${INSTALL_DIR}/docker-compose.ovh.yml"
  [ ! -f "${compose_file}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ] && compose_file="${INSTALL_DIR}/docker-compose.yml"
  local https_p="${HTTPS_PORT:-443}"
  local domain="${SPARROWX_DOMAIN:-sparrowx.net}"
  local reapplied_nat="no"

  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    local no_ipt="no"
    if [ -f /etc/docker/daemon.json ] && grep -Eq '"iptables"[[:space:]]*:[[:space:]]*false' /etc/docker/daemon.json 2>/dev/null; then
      no_ipt="yes"
    fi
    if [ "${no_ipt}" != "yes" ] && command -v iptables >/dev/null 2>&1; then
      local docker_ver docker_major chains_bad="no"
      docker_ver="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"
      docker_major="${docker_ver%%.*}"
      case "${docker_major}" in ''|*[!0-9]*) docker_major=0 ;; esac
      if ! iptables -w -t filter -nL DOCKER >/dev/null 2>&1 || ! iptables -w -t nat -nL DOCKER >/dev/null 2>&1; then
        chains_bad="yes"
      elif [ "${docker_major}" -ge 28 ] && ! iptables -w -t filter -nL DOCKER-FORWARD >/dev/null 2>&1; then
        chains_bad="yes"
      fi

      if [ "${chains_bad}" = "yes" ]; then
        log_msg "HEAL" "Docker iptables chains missing — restarting docker daemon and restoring containers..."
        systemctl restart docker >/dev/null 2>&1 || service docker restart >/dev/null 2>&1 || true
        for _w in $(seq 1 20); do
          docker info >/dev/null 2>&1 && break
          sleep 1
        done
        reapplied_nat="yes"
      fi
    fi

    # Ensure core SparrowX containers are running
    local ctr state
    for ctr in sparrowx-postgres sparrowx-postgrest sparrowx-redis sparrowx-app sparrowx-nginx sparrowx-phpmyadmin sparrowx-netsec; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${ctr}"; then
        state="$(docker inspect -f '{{.State.Running}}' "${ctr}" 2>/dev/null || echo "false")"
        if [ "${state}" != "true" ]; then
          log_msg "HEAL" "Starting stopped container ${ctr}..."
          docker start "${ctr}" >/dev/null 2>&1 || true
          reapplied_nat="yes"
        fi
      fi
    done

    # Probe main website HTTPS health
    local web_code
    web_code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 6 -H "Host: ${domain}" "https://127.0.0.1:${https_p}/api/v1/health" 2>/dev/null || echo "000")"
    if ! echo "${web_code}" | grep -qE "^(200|301|302)$"; then
      log_msg "HEAL" "Website HTTPS probe returned HTTP ${web_code} — recovering sparrowx-app & sparrowx-nginx..."
      if [ -f "${compose_file}" ]; then
        docker compose -f "${compose_file}" up -d --no-build --remove-orphans >/dev/null 2>&1 || true
      fi
      if systemctl is-active --quiet sparrowx-native.service 2>/dev/null; then
        systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
      else
        docker start sparrowx-app >/dev/null 2>&1 || docker restart sparrowx-app >/dev/null 2>&1 || true
      fi
      sleep 2
      docker start sparrowx-nginx >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
      reapplied_nat="yes"
    fi

    if [ "${reapplied_nat}" = "yes" ] && parse_wg_config; then
      local wan_if pub_ip
      wan_if="$(detect_wan_if)"
      pub_ip="${SPARROWX_PUBLIC_IP:-$(ip -4 -o addr show dev "${wan_if}" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)}"
      apply_wireguard_nat_and_fw "${wan_if}" "${pub_ip}"
    fi
  elif systemctl is-enabled --quiet sparrowx-native.service 2>/dev/null; then
    if ! systemctl is-active --quiet sparrowx-native.service 2>/dev/null; then
      log_msg "HEAL" "Restarting inactive sparrowx-native.service..."
      systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
    fi
  fi
}

show_status() {
  echo "=================================================================="
  echo "  SPARROWX OVH WIREGUARD & WEBSITE SELF-HEAL STATUS"
  echo "=================================================================="
  echo "  ip_forward    : $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo n/a)"
  echo "  rp_filter.all : $(sysctl -n net.ipv4.conf.all.rp_filter 2>/dev/null || echo n/a)"
  echo "  rp_filter.wg0 : $(sysctl -n net.ipv4.conf.wg0.rp_filter 2>/dev/null || echo n/a)"
  if command -v wg >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1; then
    echo "--- WireGuard wg0 ---"
    wg show wg0 || true
  else
    echo "  WireGuard wg0 : NOT ACTIVE"
  fi
  if command -v iptables >/dev/null 2>&1; then
    echo "--- PREROUTING NAT (8006/22) ---"
    iptables -w -t nat -S PREROUTING 2>/dev/null | grep -E "8006|DNAT" || true
    echo "--- Docker Chains ---"
    iptables -w -t filter -nL DOCKER >/dev/null 2>&1 && echo "  DOCKER chain: OK" || echo "  DOCKER chain: MISSING"
    iptables -w -t filter -nL DOCKER-FORWARD >/dev/null 2>&1 && echo "  DOCKER-FORWARD chain: OK" || echo "  DOCKER-FORWARD chain: N/A or MISSING"
  fi
  local https_p="${HTTPS_PORT:-443}" domain="${SPARROWX_DOMAIN:-sparrowx.net}"
  echo "  Web HTTPS     : $(curl -sk -o /dev/null -w '%{http_code}' --max-time 4 -H "Host: ${domain}" "https://127.0.0.1:${https_p}/api/v1/health" 2>/dev/null || echo 000)"
  if command -v systemctl >/dev/null 2>&1; then
    echo "  Timer active  : $(systemctl is-active sparrowx-wg-heal.timer 2>/dev/null || echo inactive)"
  fi
}

install_daemon() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "[ERROR] Root privileges required for --install-daemon." >&2
    exit 1
  fi
  mkdir -p /usr/local/sbin /usr/local/bin /etc/systemd/system 2>/dev/null || true
  cp -f "${SCRIPT_SOURCE}" /usr/local/sbin/sparrowx-wg-heal.sh
  sed -i 's/\r$//' /usr/local/sbin/sparrowx-wg-heal.sh 2>/dev/null || true
  chmod +x /usr/local/sbin/sparrowx-wg-heal.sh
  ln -sf /usr/local/sbin/sparrowx-wg-heal.sh /usr/local/bin/sparrowx-wg-heal 2>/dev/null || true

  cat > /etc/systemd/system/sparrowx-wg-heal.service <<'EOF_SVC'
[Unit]
Description=SparrowX OVH 24/7 WireGuard, Proxmox NAT & Website Self-Healer
After=network-online.target docker.service wg-quick@wg0.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash /usr/local/sbin/sparrowx-wg-heal.sh --once
Nice=10
EOF_SVC

  cat > /etc/systemd/system/sparrowx-wg-heal.timer <<'EOF_TMR'
[Unit]
Description=Run SparrowX OVH WireGuard & Website Self-Healer every 60 seconds

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s
Unit=sparrowx-wg-heal.service

[Install]
WantedBy=timers.target
EOF_TMR

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-wg-heal.timer >/dev/null 2>&1 || true
  log_msg "OK" "Installed & activated systemd timer: sparrowx-wg-heal.timer (60s)"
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

HEAL_LOCK="/var/run/sparrowx-wg-heal.lock"
[ -w /var/run ] || HEAL_LOCK="/tmp/sparrowx-wg-heal.lock"
if command -v flock >/dev/null 2>&1; then
  exec 7>"${HEAL_LOCK}"
  if ! flock -n 7; then
    exit 0
  fi
fi

rotate_log
ensure_sysctl_shield
heal_wireguard_layer
heal_docker_and_websites
