#!/usr/bin/env bash
# ==============================================================================
# SPARROWX 24/7 MASTER KEEPER — ALL WEBSITES, PTERO, PROXMOX, WIREGUARD & ALERTS
# ==============================================================================
# Runs every 60s via systemd timer (sparrowx-keeper.timer) to keep every layer
# alive, auto-heal failures, repair external 80/443 + WireGuard + Docker NAT,
# and report heals/incidents/recoveries immediately to Discord webhook.
#
# Usage:
#   sudo bash scripts/sparrowx-keeper.sh --install-daemon --webhook "<URL>"
#   sudo bash scripts/sparrowx-keeper.sh --once
#   sudo bash scripts/sparrowx-keeper.sh --status
#   sudo bash scripts/sparrowx-keeper.sh --test-discord
# ==============================================================================
set -u

ACTION="once"
WEBHOOK_ARG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --install-daemon|--install) ACTION="install-daemon" ;;
    --once|--maintain) ACTION="once" ;;
    --status) ACTION="status" ;;
    --test-discord) ACTION="test-discord" ;;
    --webhook)
      shift || true
      WEBHOOK_ARG="${1:-}"
      ;;
    --webhook=*)
      WEBHOOK_ARG="${1#*=}"
      ;;
    --help|-h)
      cat <<'HELP'
SparrowX 24/7 Master Keeper Watchdog

Usage:
  sparrowx-keeper [--once | --install-daemon [--webhook <URL>] | --status | --test-discord]

Options:
  --once             Run a full 6-layer diagnostic & self-heal pass (default)
  --install-daemon   Install & enable 60s systemd timer (sparrowx-keeper.timer)
  --webhook <URL>    Save Discord webhook URL to /etc/sparrowx/keeper.env (chmod 600)
  --status           Show live status across WireGuard, Proxmox, Docker, Ptero & all webs
  --test-discord     Send a test notification to the configured Discord webhook
HELP
      exit 0
      ;;
  esac
  shift || true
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

KEEPER_ENV="/etc/sparrowx/keeper.env"
LOG_FILE="/var/log/sparrowx-keeper.log"
STATE_FILE="/tmp/sparrowx-keeper-discord.state"
LAST_STATUS_FILE="/tmp/sparrowx-keeper-health.state"
ALERT_COOLDOWN_SEC=900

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

# Pure-bash .env reader: safely handles spaces, quotes, and special chars without shell eval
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

upsert_env_kv() {
  local file="$1" key="$2" val="$3" tmp="" line="" found=0
  mkdir -p "$(dirname "${file}")" 2>/dev/null || true
  touch "${file}"
  chmod 600 "${file}" 2>/dev/null || true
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
  chmod 600 "$file" 2>/dev/null || true
  rm -f "$tmp"
}

load_all_envs() {
  load_env_file "${INSTALL_DIR}/.env"
  load_env_file "/etc/sparrowx/app.env"
  load_env_file "${KEEPER_ENV}"
  DISCORD_WEBHOOK="${SPARROWX_KEEPER_DISCORD_WEBHOOK:-${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-${SPARROWX_DISCORD_WEBHOOK_URL:-${DISCORD_ALERT_WEBHOOK:-}}}}"
  SPARROWX_DOMAIN="${SPARROWX_DOMAIN:-sparrowx.net}"
  HTTP_PORT="${HTTP_PORT:-80}"
  HTTPS_PORT="${HTTPS_PORT:-443}"
  PTERO_PORT="${PTERO_PORT:-8090}"
  DOMAIN_GAME="${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN}}"
  DOMAIN_INFRA="${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN}}"
  DOMAIN_AI="${DOMAIN_AI:-ai.${SPARROWX_DOMAIN}}"
  DOMAIN_DEPLOY="${DOMAIN_DEPLOY:-deploy.${SPARROWX_DOMAIN}}"
  DOMAIN_DPDP="${DOMAIN_DPDP:-dpdp.${SPARROWX_DOMAIN}}"
  DOMAIN_AGENTS="${DOMAIN_AGENTS:-agents.${SPARROWX_DOMAIN}}"
  DOMAIN_NETSEC="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}"
  DOMAIN_PHP="${DOMAIN_PHP:-php.${SPARROWX_DOMAIN}}"
}

load_all_envs

detect_wan_if() {
  local iface=""
  iface="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
  if [ -z "${iface}" ] || ! ip link show "${iface}" >/dev/null 2>&1; then
    iface="$(ip -o link show up 2>/dev/null | awk -F': ' '$2 != "lo" && $2 !~ /^(docker|br-|veth|wg)/ {print $2; exit}' || echo "eth0")"
  fi
  echo "${iface:-eth0}"
}

detect_public_ip() {
  local wan_if="$1" ip=""
  ip="${SPARROWX_PUBLIC_IP:-}"
  if [ -z "${ip}" ] || [ "${ip}" = "127.0.0.1" ]; then
    ip="$(ip -4 -o addr show dev "${wan_if}" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)"
  fi
  echo "${ip}"
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s%s", (NR>1?"\\n":""), $0}'
}

format_bullet_list() {
  local raw="${1:-None}"
  if [ -z "${raw}" ] || [ "${raw}" = "None" ]; then
    printf '• None'
    return 0
  fi
  printf '%s' "${raw}" | sed 's/, /\n/g' | awk 'NF {print "• `" $0 "`"}' | head -n 12
}

send_discord_embed() {
  local title="$1"
  local desc="$2"
  local color="$3"
  local healed_txt="$4"
  local failed_txt="$5"
  local dedupe_key="${6:-}"

  [ -n "${DISCORD_WEBHOOK:-}" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0

  local now_epoch
  now_epoch="$(date +%s)"
  if [ -n "${dedupe_key}" ] && [ -f "${STATE_FILE}" ]; then
    local prev_sig prev_ts
    prev_sig="$(awk -F'|' 'NR==1{print $1}' "${STATE_FILE}" 2>/dev/null || echo "")"
    prev_ts="$(awk -F'|' 'NR==1{print $2}' "${STATE_FILE}" 2>/dev/null || echo 0)"
    if [ "${dedupe_key}" = "${prev_sig}" ] && [ "$((now_epoch - ${prev_ts:-0}))" -lt "${ALERT_COOLDOWN_SEC}" ]; then
      return 0
    fi
  fi
  if [ -n "${dedupe_key}" ]; then
    printf '%s|%s\n' "${dedupe_key}" "${now_epoch}" > "${STATE_FILE}" 2>/dev/null || true
  fi

  local host_name wan_if pub_ip iso_ts logo_url
  host_name="$(hostname 2>/dev/null || echo 'ovh-host')"
  wan_if="$(detect_wan_if)"
  pub_ip="$(detect_public_ip "${wan_if}")"
  iso_ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo '')"
  logo_url="https://${SPARROWX_DOMAIN:-sparrowx.net}/sparrowx-logo.png"

  local healed_bullets failed_bullets
  healed_bullets="$(format_bullet_list "${healed_txt:-None}")"
  failed_bullets="$(format_bullet_list "${failed_txt:-None}")"

  local s_title s_desc s_healed s_failed s_host s_ip
  s_title="$(json_escape "${title:0:180}")"
  s_desc="$(json_escape "${desc:0:1200}")"
  s_healed="$(json_escape "${healed_bullets:0:950}")"
  s_failed="$(json_escape "${failed_bullets:0:950}")"
  s_host="$(json_escape "${host_name}")"
  s_ip="$(json_escape "${pub_ip:-unknown}")"

  local payload
  payload=$(cat <<JSON
{"username":"SparrowX 24/7 Keeper","avatar_url":"${logo_url}","allowed_mentions":{"parse":[]},"embeds":[{"author":{"name":"SparrowX · 24/7 Keeper (${s_host})","icon_url":"${logo_url}"},"title":"${s_title}","description":"Host: \`${s_host}\` (\`${s_ip}\`) · <t:${now_epoch}:R>\n\n${s_desc}","color":${color},"fields":[{"name":"Auto-Healed Actions","value":"${s_healed}","inline":false},{"name":"Active Errors / Down Services","value":"${s_failed}","inline":false},{"name":"Quick CLI Inspect","value":"\`sudo sparrowx-keeper --status\`\n\`tail -n 50 /var/log/sparrowx-keeper.log\`","inline":false}],"footer":{"text":"SparrowX 24/7 Keeper · ${SPARROWX_DOMAIN}"},"timestamp":"${iso_ts}"}]}
JSON
)
  curl -fsS -m 8 -H "Content-Type: application/json" -d "${payload}" "${DISCORD_WEBHOOK}" >/dev/null 2>&1 || true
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

ensure_ipt_rule() {
  local table="$1" chain="$2" mode="$3"
  shift 3
  local ipt
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  [ -x "${ipt}" ] || return 1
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

http_probe() {
  local code
  code="$(curl -sk -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || true)"
  [ -z "${code}" ] && code="000"
  echo "${code}"
}

purge_all_legacy_nat() {
  local ipt wan_if="$1" purged=0
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  [ -x "${ipt}" ] || return 1

  if "${ipt}" -w -t nat -S 2>/dev/null | grep -qE '10\.200\.0\.2|SPARROWX_PRE'; then
    purged=1
  fi
  "${ipt}" -w -t nat -D PREROUTING -j SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -t nat -F SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -t nat -X SPARROWX_PRE >/dev/null 2>&1 || true
  "${ipt}" -w -D FORWARD -j SPARROWX_FWD >/dev/null 2>&1 || true
  "${ipt}" -w -F SPARROWX_FWD >/dev/null 2>&1 || true
  "${ipt}" -w -X SPARROWX_FWD >/dev/null 2>&1 || true

  local rule_spec
  for chain in PREROUTING POSTROUTING; do
    while read -r rule_spec; do
      [ -z "${rule_spec}" ] && continue
      # shellcheck disable=SC2086
      "${ipt}" -w -t nat ${rule_spec} >/dev/null 2>&1 || true
      purged=1
    done < <("${ipt}" -w -t nat -S "${chain}" 2>/dev/null | grep -E '10\.200\.0\.2|10\.200\.0\.0/24' | sed 's/^-A /-D /' || true)
  done

  while read -r rule_spec; do
    [ -z "${rule_spec}" ] && continue
    # shellcheck disable=SC2086
    "${ipt}" -w -t filter ${rule_spec} >/dev/null 2>&1 || true
    purged=1
  done < <("${ipt}" -w -t filter -S FORWARD 2>/dev/null | grep '10\.200\.0\.2' | sed 's/^-A /-D /' || true)

  if [ -f /etc/iptables/rules.v4 ] && grep -qE '10\.200\.0\.2|10\.200\.0\.0/24|SPARROWX_PRE|SPARROWX_FWD' /etc/iptables/rules.v4 2>/dev/null; then
    sed -i '/10\.200\.0\.2/d; /10\.200\.0\.0\/24/d; /SPARROWX_PRE/d; /SPARROWX_FWD/d' /etc/iptables/rules.v4 2>/dev/null || true
    purged=1
  fi
  [ "${purged}" -eq 1 ] && return 0
  return 1
}

purge_stale_docker_nat_rules() {
  local ipt nginx_ip purged=0 rule_spec
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  [ -x "${ipt}" ] || return 1
  command -v docker >/dev/null 2>&1 || return 1

  nginx_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{"\n"}}{{end}}' sparrowx-nginx 2>/dev/null | awk 'NF{print; exit}' || true)"
  [ -n "${nginx_ip}" ] || return 1

  while read -r rule_spec; do
    [ -z "${rule_spec}" ] && continue
    if ! printf '%s' "${rule_spec}" | grep -qF -- "--to-destination ${nginx_ip}:"; then
      # shellcheck disable=SC2086
      "${ipt}" -w -t nat ${rule_spec} >/dev/null 2>&1 || true
      purged=1
    fi
  done < <("${ipt}" -w -t nat -S DOCKER 2>/dev/null | grep -E " --dport (80|443|${HTTP_PORT}|${HTTPS_PORT}) " | sed 's/^-A /-D /' || true)

  while read -r rule_spec; do
    [ -z "${rule_spec}" ] && continue
    if ! printf '%s' "${rule_spec}" | grep -qF -- "-d ${nginx_ip}/32 "; then
      # shellcheck disable=SC2086
      "${ipt}" -w -t filter ${rule_spec} >/dev/null 2>&1 || true
      purged=1
    fi
  done < <("${ipt}" -w -t filter -S DOCKER 2>/dev/null | grep -E " --dport (80|443|${HTTP_PORT}|${HTTPS_PORT}) " | sed 's/^-A /-D /' || true)

  if [ "${purged}" -eq 1 ]; then
    log_msg "HEAL" "Purged stale Docker NAT/filter rules not matching live sparrowx-nginx (${nginx_ip})"
    return 0
  fi
  return 1
}

heal_sysctl_and_legacy_nat() {
  local wan_if="$1"
  mkdir -p /etc/sysctl.d 2>/dev/null || true
  if [ ! -f /etc/sysctl.d/99-sparrowx-zz-wireguard.conf ] || ! grep -q "net.ipv4.conf.wg0.rp_filter=0" /etc/sysctl.d/99-sparrowx-zz-wireguard.conf 2>/dev/null; then
    cat > /etc/sysctl.d/99-sparrowx-zz-wireguard.conf <<'EOF_SYS'
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_SYS
    HEALED+=("sysctl:99-sparrowx-zz-wireguard")
  fi
  local cur_fwd cur_rp
  cur_fwd="$(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo 0)"
  cur_rp="$(sysctl -n net.ipv4.conf.all.rp_filter 2>/dev/null || echo 1)"
  if [ "${cur_fwd}" != "1" ] || [ "${cur_rp}" != "0" ]; then
    sysctl -w net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.conf.wg0.rp_filter=0 >/dev/null 2>&1 || true
    HEALED+=("sysctl:ip_forward+rp_filter=0")
  fi
  if purge_all_legacy_nat "${wan_if}"; then
    log_msg "HEAL" "Purged legacy 10.200.0.2 / SPARROWX_PRE NAT rules"
    HEALED+=("nat:purged-legacy-10.200.0.2")
  fi
}

parse_wg_net() {
  local wg_net="10.99.0"
  if [ -f /etc/wireguard/wg0.conf ]; then
    local addr_line
    addr_line="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "${addr_line}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]]; then
      wg_net="${BASH_REMATCH[1]}"
    fi
  fi
  echo "${wg_net}"
}

heal_wireguard_and_proxmox() {
  [ -f /etc/wireguard/wg0.conf ] || return 0
  local pub_ip="$1" wg_net pve_port="8006"
  wg_net="$(parse_wg_net)"
  local parsed_pve_port
  parsed_pve_port="$(grep -E -- "--to-destination[[:space:]]+${wg_net}\.2:8006" /etc/wireguard/wg0.conf 2>/dev/null | sed -nE 's/.*--dport[[:space:]]+([0-9]+).*/\1/p' | head -n1 || true)"
  [[ "${parsed_pve_port}" =~ ^[0-9]+$ ]] && pve_port="${parsed_pve_port}"

  if [ -x /usr/local/sbin/sparrowx-wg-heal.sh ]; then
    bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
  elif [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
    bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --once >/dev/null 2>&1 || true
  fi

  if ! ip link show wg0 >/dev/null 2>&1 || ! wg show wg0 >/dev/null 2>&1; then
    FAILED+=("wireguard:wg0-down")
    return 1
  fi

  if ! ping -c 1 -W 2 "${wg_net}.2" >/dev/null 2>&1; then
    FAILED+=("proxmox-tunnel:${wg_net}.2-unreachable")
    return 1
  fi

  local pve_local_code
  pve_local_code="$(http_probe --max-time 5 "https://${wg_net}.2:8006/")"
  if ! echo "${pve_local_code}" | grep -qE '^(200|301|302|401)$'; then
    FAILED+=("proxmox-ui-tunnel:${wg_net}.2:8006=${pve_local_code}")
  fi

  if grep -qE -- "--to-destination[[:space:]]+${wg_net}\.2:8006" /etc/wireguard/wg0.conf 2>/dev/null; then
    if ! iptables -w -t nat -S PREROUTING 2>/dev/null | grep -qE -- "--dport ${pve_port}.*--to-destination ${wg_net}\.2:8006"; then
      if [ -x /usr/local/sbin/sparrowx-wg-heal.sh ]; then
        bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
      fi
      if iptables -w -t nat -S PREROUTING 2>/dev/null | grep -qE -- "--dport ${pve_port}.*--to-destination ${wg_net}\.2:8006"; then
        HEALED+=("proxmox-nat:${pve_port}->${wg_net}.2:8006")
      else
        FAILED+=("proxmox-nat-missing:${pve_port}->${wg_net}.2:8006")
      fi
    fi
  fi
}

ensure_firewall_web_ports() {
  local ipt changed=0
  ipt="$(command -v iptables || echo /usr/sbin/iptables)"
  if [ -x "${ipt}" ]; then
    # Append ACCEPT rules instead of inserting at position 1 so Fail2Ban / DDoS DROP chains stay enforced first
    ensure_ipt_rule filter INPUT APPEND -p tcp --dport "${HTTP_PORT}" -j ACCEPT && changed=1
    ensure_ipt_rule filter INPUT APPEND -p tcp --dport "${HTTPS_PORT}" -j ACCEPT && changed=1
    ensure_ipt_rule filter INPUT APPEND -p tcp --dport 22 -j ACCEPT && changed=1
    # Remove any non-DOCKER PREROUTING hijack on 80/443
    local bad_nat
    while read -r bad_nat; do
      [ -z "${bad_nat}" ] && continue
      # shellcheck disable=SC2086
      "${ipt}" -w -t nat ${bad_nat} >/dev/null 2>&1 || true
      changed=1
    done < <("${ipt}" -w -t nat -S PREROUTING 2>/dev/null | grep -E "(--dport (80|443|${HTTP_PORT}|${HTTPS_PORT}) )" | grep -v -- '-j DOCKER' | sed 's/^-A /-D /' || true)
  fi
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow 22/tcp >/dev/null 2>&1 || true
    ufw allow "${HTTP_PORT}/tcp" >/dev/null 2>&1 || true
    ufw allow "${HTTPS_PORT}/tcp" >/dev/null 2>&1 || true
    if [ -f /etc/wireguard/wg0.conf ]; then
      ufw allow 51820/udp >/dev/null 2>&1 || true
      # Security: keep Proxmox port 8006 accessible over WireGuard rather than forcing 0.0.0.0/0 UFW allow
    fi
  fi
  [ "${changed}" -eq 1 ] && HEALED+=("fw:opened-web-ports")
}

heal_docker_and_external_web() {
  is_deploy_locked && return 0

  local wan_if="$1" pub_ip="$2"
  local compose_file="${INSTALL_DIR}/docker-compose.ovh.yml"
  [ ! -f "${compose_file}" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ] && compose_file="${INSTALL_DIR}/docker-compose.yml"

  if ! command -v docker >/dev/null 2>&1; then
    return 0
  fi
  if ! docker info >/dev/null 2>&1; then
    log_msg "HEAL" "Docker daemon unresponsive — restarting docker..."
    systemctl restart containerd docker >/dev/null 2>&1 || systemctl restart docker >/dev/null 2>&1 || true
    sleep 3
    HEALED+=("docker:daemon-restart")
  fi
  if ! docker info >/dev/null 2>&1; then
    FAILED+=("docker:daemon-down")
    return 1
  fi

  # Check DOCKER / DOCKER-FORWARD chains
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
    log_msg "HEAL" "Docker iptables chains missing — restarting docker to restore bridge NAT..."
    systemctl restart docker >/dev/null 2>&1 || true
    for _w in $(seq 1 20); do docker info >/dev/null 2>&1 && break; sleep 1; done
    HEALED+=("docker:iptables-chains")
  fi

  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
    docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
    HEALED+=("docker:removed-sparrowx-traefik")
  fi

  local missing_any="no" ctr state
  for ctr in sparrowx-postgres sparrowx-postgrest sparrowx-redis sparrowx-smtp sparrowx-phpmyadmin sparrowx-app sparrowx-nginx; do
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${ctr}"; then
      state="$(docker inspect -f '{{.State.Running}}' "${ctr}" 2>/dev/null || echo "false")"
      if [ "${state}" != "true" ]; then
        log_msg "HEAL" "Container ${ctr} stopped — starting..."
        docker start "${ctr}" >/dev/null 2>&1 || missing_any="yes"
        HEALED+=("container:${ctr}")
      fi
    else
      missing_any="yes"
      HEALED+=("recreate:${ctr}")
    fi
  done

  if [ "${missing_any}" = "yes" ] && [ -f "${compose_file}" ]; then
    docker compose -f "${compose_file}" up -d --no-build --remove-orphans >/dev/null 2>&1 || true
  fi

  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
    if [ "$(docker inspect -f '{{.State.Running}}' sparrowx-netsec 2>/dev/null || echo "false")" != "true" ]; then
      docker start sparrowx-netsec >/dev/null 2>&1 || true
      HEALED+=("container:sparrowx-netsec")
    fi
  fi

  ensure_firewall_web_ports
  if purge_stale_docker_nat_rules; then
    HEALED+=("docker:purged-stale-80-443-nat")
  fi

  # Check local AND external HTTPS (catches ERR_CONNECTION_REFUSED on public IP)
  local local_code ext_code
  local_code="$(http_probe --max-time 5 -H "Host: ${SPARROWX_DOMAIN}" "https://127.0.0.1:${HTTPS_PORT}/api/v1/health")"
  if ! echo "${local_code}" | grep -qE '^(200|301|302)$'; then
    log_msg "HEAL" "Local HTTPS probe returned ${local_code} — restarting sparrowx-app & sparrowx-nginx..."
    docker restart sparrowx-app >/dev/null 2>&1 || true
    sleep 2
    docker restart sparrowx-nginx >/dev/null 2>&1 || true
    purge_stale_docker_nat_rules || true
    HEALED+=("web:local-https-recover")
  fi

  if [ -n "${pub_ip}" ] && [ "${pub_ip}" != "127.0.0.1" ]; then
    ext_code="$(http_probe --max-time 6 -H "Host: ${SPARROWX_DOMAIN}" "https://${pub_ip}:${HTTPS_PORT}/api/v1/health")"
    if ! echo "${ext_code}" | grep -qE '^(200|301|302)$'; then
      log_msg "HEAL" "External HTTPS ${pub_ip}:${HTTPS_PORT} failed (${ext_code}) while local=${local_code} — repairing firewall, Docker NAT & sparrowx-nginx..."
      ensure_firewall_web_ports
      purge_stale_docker_nat_rules || true
      if ! iptables -w -t nat -S PREROUTING 2>/dev/null | grep -q -- '-j DOCKER'; then
        systemctl restart docker >/dev/null 2>&1 || true
        for _w in $(seq 1 20); do docker info >/dev/null 2>&1 && break; sleep 1; done
      fi
      if [ -f "${compose_file}" ]; then
        docker compose -f "${compose_file}" up -d --force-recreate --no-deps --no-build nginx >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
      else
        docker restart sparrowx-nginx >/dev/null 2>&1 || true
      fi
      purge_stale_docker_nat_rules || true
      [ -x /usr/local/sbin/sparrowx-wg-heal.sh ] && bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
      sleep 2
      ext_code="$(http_probe --max-time 6 -H "Host: ${SPARROWX_DOMAIN}" "https://${pub_ip}:${HTTPS_PORT}/api/v1/health")"
      if echo "${ext_code}" | grep -qE '^(200|301|302)$'; then
        HEALED+=("external-https:${pub_ip}:${HTTPS_PORT}")
      else
        local fw_hint
        fw_hint="$(iptables -S INPUT 2>/dev/null | tr '\n' ';' | cut -c1-180)"
        FAILED+=("external-https:${pub_ip}:${HTTPS_PORT}=${ext_code} (check host/OVH edge firewall; INPUT=${fw_hint})")
      fi
    fi
  fi
}

heal_ptero_and_host_services() {
  local svc fpm
  for svc in mariadb redis-server nginx pteroq wings sparrowx-ip-auto; do
    [ "${svc}" = "wings" ] && [ ! -f "/etc/pterodactyl/config.yml" ] && continue
    [ "${svc}" = "nginx" ] && [ ! -d "/var/www/pterodactyl" ] && continue
    if systemctl is-enabled --quiet "${svc}.service" 2>/dev/null; then
      if ! systemctl is-active --quiet "${svc}"; then
        log_msg "HEAL" "Host service ${svc} inactive — restarting..."
        systemctl restart "${svc}" >/dev/null 2>&1 || true
        HEALED+=("systemd:${svc}")
      fi
    fi
  done

  for fpm in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm; do
    if systemctl is-enabled --quiet "${fpm}.service" 2>/dev/null; then
      if ! systemctl is-active --quiet "${fpm}"; then
        systemctl restart "${fpm}" >/dev/null 2>&1 || true
        HEALED+=("systemd:${fpm}")
      fi
    fi
  done

  if [ -d "/var/www/pterodactyl" ]; then
    local ptero_code
    ptero_code="$(http_probe --max-time 6 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/auth/login")"
    if ! echo "${ptero_code}" | grep -qE '^(200|301|302)$'; then
      log_msg "HEAL" "Pterodactyl panel probe returned ${ptero_code} — restarting PHP-FPM, host nginx & edge nginx..."
      for fpm in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm; do
        systemctl is-enabled --quiet "${fpm}" 2>/dev/null && systemctl restart "${fpm}" >/dev/null 2>&1 || true
      done
      systemctl restart nginx >/dev/null 2>&1 || true
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
      sleep 2
      ptero_code="$(http_probe --max-time 6 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/auth/login")"
      if echo "${ptero_code}" | grep -qE '^(200|301|302)$'; then
        HEALED+=("ptero:${DOMAIN_GAME}")
      else
        FAILED+=("ptero:${DOMAIN_GAME}=${ptero_code}")
      fi
    fi
  fi
}

probe_all_websites_and_dashboards() {
  # Active production hosts only. Retired hosts (ai, dpdp, agents, sec, password)
  # intentionally return HTTP 410 Gone per src/lib/seo-profiles.ts (RETIRED_SEO_HOSTS).
  local hosts=(
    "${SPARROWX_DOMAIN}"
    "${DOMAIN_INFRA}"
    "${DOMAIN_DEPLOY}"
    "db.${SPARROWX_DOMAIN}"
    "file.${SPARROWX_DOMAIN}"
    "api.${SPARROWX_DOMAIN}"
    "game.${SPARROWX_DOMAIN}"
  )
  local bad_hosts=() h code
  for h in "${hosts[@]}"; do
    code="$(http_probe --max-time 5 -H "Host: ${h}" "https://127.0.0.1:${HTTPS_PORT}/")"
    if ! echo "${code}" | grep -qE '^(200|301|302|307|308|401|403)$'; then
      bad_hosts+=("${h}:${code}")
    fi
  done

  if [ "${#bad_hosts[@]}" -gt 0 ]; then
    log_msg "HEAL" "Subdomain probe failed (${bad_hosts[*]}) — recycling sparrowx-app & sparrowx-nginx..."
    docker restart sparrowx-app >/dev/null 2>&1 || true
    sleep 3
    if docker exec sparrowx-nginx nginx -t >/dev/null 2>&1; then
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    else
      docker restart sparrowx-nginx >/dev/null 2>&1 || true
    fi
    sleep 2
    local still_bad=()
    for h in "${hosts[@]}"; do
      code="$(http_probe --max-time 5 -H "Host: ${h}" "https://127.0.0.1:${HTTPS_PORT}/")"
      if ! echo "${code}" | grep -qE '^(200|301|302|307|308|401|403)$'; then
        still_bad+=("${h}:${code}")
      fi
    done
    if [ "${#still_bad[@]}" -gt 0 ]; then
      FAILED+=("${still_bad[*]}")
    else
      HEALED+=("websites:all-recovered")
    fi
  fi

  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
    code="$(http_probe --max-time 5 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/")"
    if ! echo "${code}" | grep -qE '^(200|301|302|307|308)$'; then
      docker restart sparrowx-netsec >/dev/null 2>&1 || true
      sleep 2
      code="$(http_probe --max-time 5 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/")"
      if echo "${code}" | grep -qE '^(200|301|302|307|308)$'; then
        HEALED+=("netsec:${DOMAIN_NETSEC}")
      else
        FAILED+=("netsec:${DOMAIN_NETSEC}=${code}")
      fi
    fi
  fi

  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-phpmyadmin"; then
    code="$(http_probe --max-time 5 -H "Host: ${DOMAIN_PHP}" "https://127.0.0.1:${HTTPS_PORT}/")"
    if ! echo "${code}" | grep -qE '^(200|301|302|401|403)$'; then
      docker restart sparrowx-phpmyadmin >/dev/null 2>&1 || true
      HEALED+=("phpmyadmin:${DOMAIN_PHP}")
    fi
  fi
}

check_disk_pressure() {
  local disk_pct
  disk_pct="$(df / --output=pcent 2>/dev/null | tail -n1 | tr -dc '0-9' || echo 0)"
  if [ "${disk_pct:-0}" -ge 85 ]; then
    log_msg "CLEAN" "Disk usage ${disk_pct}% >= 85% — pruning journald & dangling Docker images..."
    journalctl --vacuum-time=3d >/dev/null 2>&1 || true
    command -v docker >/dev/null 2>&1 && docker image prune -f >/dev/null 2>&1 || true
    command -v docker >/dev/null 2>&1 && docker builder prune -f --filter "until=48h" >/dev/null 2>&1 || true
    HEALED+=("disk-cleanup:${disk_pct}%")
  fi
}

self_secure_files_and_host() {
  local target="" mode="" fixed=0

  # Lock sensitive directories to 700
  for target in /etc/sparrowx "${INSTALL_DIR}/data"; do
    if [ -d "${target}" ]; then
      mode="$(stat -c '%a' "${target}" 2>/dev/null || echo "")"
      if [ -n "${mode}" ] && [ "${mode}" != "700" ]; then
        chmod 700 "${target}" 2>/dev/null || true
        log_msg "SECURE" "Tightened directory permissions ${target} (${mode} -> 700)"
        fixed=1
      fi
    fi
  done

  # Lock sensitive secret/env/ledger files to 600
  for target in \
    /etc/sparrowx/*.env \
    "${INSTALL_DIR}/.env" \
    "${INSTALL_DIR}/.env.production" \
    "${INSTALL_DIR}/deploy/secrets.vault.enc" \
    /var/www/pterodactyl/.env \
    "${INSTALL_DIR}/data"/*.json; do
    if [ -f "${target}" ]; then
      mode="$(stat -c '%a' "${target}" 2>/dev/null || echo "")"
      if [ -n "${mode}" ] && [ "${mode}" != "600" ]; then
        chmod 600 "${target}" 2>/dev/null || true
        log_msg "SECURE" "Tightened file permissions ${target} (${mode} -> 600)"
        fixed=1
      fi
    fi
  done

  # Strip world-writable bits from executable ops scripts
  for target in \
    /usr/local/sbin/sparrowx-keeper.sh \
    "${INSTALL_DIR}/scripts"/*.sh \
    "${INSTALL_DIR}/deploy"/*.sh \
    "${INSTALL_DIR}/update.sh" \
    "${INSTALL_DIR}/fix.sh"; do
    if [ -f "${target}" ]; then
      mode="$(stat -c '%a' "${target}" 2>/dev/null || echo "")"
      if [ -n "${mode}" ] && [ $((8#${mode} & 002)) -ne 0 ]; then
        chmod o-w "${target}" 2>/dev/null || true
        log_msg "SECURE" "Removed world-writable bit from ${target}"
        fixed=1
      fi
    fi
  done

  [ "${fixed}" -eq 1 ] && HEALED+=("self-secure:permissions")

  # Keep fail2ban alive if enabled on the host
  if command -v systemctl >/dev/null 2>&1 && systemctl is-enabled --quiet fail2ban.service 2>/dev/null; then
    if ! systemctl is-active --quiet fail2ban.service 2>/dev/null; then
      log_msg "SECURE" "fail2ban inactive — restarting..."
      systemctl restart fail2ban >/dev/null 2>&1 || true
      HEALED+=("self-secure:fail2ban")
    fi
  fi

  # Auto-renew Let's Encrypt certs when < 14 days (1209600s) remain
  if command -v openssl >/dev/null 2>&1 && [ -d /etc/letsencrypt/live ]; then
    local cert="" needs_renew=0
    for cert in /etc/letsencrypt/live/*/fullchain.pem; do
      [ -f "${cert}" ] || continue
      if ! openssl x509 -checkend 1209600 -noout -in "${cert}" >/dev/null 2>&1; then
        needs_renew=1
        break
      fi
    done
    if [ "${needs_renew}" -eq 1 ]; then
      log_msg "SECURE" "TLS certificate expires within 14 days — attempting renewal..."
      if [ -x "${INSTALL_DIR}/deploy/ssl-renew.sh" ]; then
        bash "${INSTALL_DIR}/deploy/ssl-renew.sh" >/dev/null 2>&1 || true
      elif command -v certbot >/dev/null 2>&1; then
        certbot renew --quiet >/dev/null 2>&1 || true
      fi
      if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-nginx"; then
        docker exec sparrowx-nginx nginx -t >/dev/null 2>&1 && docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
      fi
      HEALED+=("self-secure:tls-renew")
    fi
  fi
}

_validate_json_file() {
  local jf="$1"
  [ -s "${jf}" ] || return 1
  if command -v python3 >/dev/null 2>&1; then
    python3 -m json.tool "${jf}" >/dev/null 2>&1
    return $?
  elif command -v node >/dev/null 2>&1; then
    node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "${jf}" >/dev/null 2>&1
    return $?
  fi
  return 0
}

self_care_files_and_runtime() {
  local f="" base="" ts="" logf="" sz=0

  # 1. JSON ledger integrity check, quarantine + restore from .bak, and 6h rolling backup
  if [ -d "${INSTALL_DIR}/data" ]; then
    for f in "${INSTALL_DIR}/data"/*.json; do
      [ -f "${f}" ] || continue
      base="$(basename "${f}")"
      if ! _validate_json_file "${f}"; then
        ts="$(date +%s)"
        mv -f "${f}" "${f}.corrupt.${ts}" 2>/dev/null || true
        chmod 600 "${f}.corrupt.${ts}" 2>/dev/null || true
        if [ -f "${f}.bak" ] && _validate_json_file "${f}.bak"; then
          cp -f "${f}.bak" "${f}.tmp" 2>/dev/null && chmod 600 "${f}.tmp" 2>/dev/null && mv -f "${f}.tmp" "${f}" 2>/dev/null || true
          log_msg "HEAL" "Restored corrupt JSON ledger ${base} from rolling backup"
          HEALED+=("self-care:json-restored:${base}")
        else
          log_msg "ERR" "Corrupt JSON ledger ${base} quarantined with no valid .bak"
          FAILED+=("self-care:corrupt-json:${base}")
        fi
      else
        if [ ! -f "${f}.bak" ] || [ -n "$(find "${f}.bak" -mmin +360 2>/dev/null)" ]; then
          cp -f "${f}" "${f}.bak.tmp" 2>/dev/null && chmod 600 "${f}.bak.tmp" 2>/dev/null && mv -f "${f}.bak.tmp" "${f}.bak" 2>/dev/null || true
        fi
      fi
    done

    # Clean stale data temp files older than 60 minutes
    find "${INSTALL_DIR}/data" -maxdepth 1 -type f -name '*.tmp*' -mmin +60 -delete 2>/dev/null || true
  fi

  # 2. Rotate oversized /var/log/sparrowx-*.log (> 10MB -> keep last 1000 lines atomically)
  for logf in /var/log/sparrowx-*.log; do
    [ -f "${logf}" ] || continue
    sz="$(stat -c%s "${logf}" 2>/dev/null || wc -c < "${logf}" 2>/dev/null || echo 0)"
    if [ "${sz:-0}" -gt 10485760 ]; then
      tail -n 1000 "${logf}" > "${logf}.tmp" 2>/dev/null && mv -f "${logf}.tmp" "${logf}" 2>/dev/null || true
      log_msg "CLEAN" "Rotated oversized log ${logf} (${sz} bytes)"
    fi
  done

  # 3. Clean stale /tmp/sparrowx-*.tmp files older than 24h
  find /tmp -maxdepth 1 -type f -name 'sparrowx-*.tmp*' -mmin +1440 -delete 2>/dev/null || true

  # 4. Maintain executable bits on critical ops scripts
  for f in \
    "${INSTALL_DIR}/scripts"/*.sh \
    "${INSTALL_DIR}/deploy"/*.sh \
    "${INSTALL_DIR}/deploy/sparrowx-noc.py" \
    "${INSTALL_DIR}/update.sh" \
    "${INSTALL_DIR}/fix.sh"; do
    if [ -f "${f}" ] && [ ! -x "${f}" ]; then
      chmod +x "${f}" 2>/dev/null || true
    fi
  done
}

show_status() {
  local wan_if pub_ip wg_net
  wan_if="$(detect_wan_if)"
  pub_ip="$(detect_public_ip "${wan_if}")"
  wg_net="$(parse_wg_net)"
  echo "=================================================================="
  echo "  SPARROWX 24/7 KEEPER — LIVE STACK STATUS"
  echo "=================================================================="
  echo "  WAN / Public IP : ${wan_if} / ${pub_ip:-unknown}"
  echo "  ip_forward/rp   : $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo n/a) / $(sysctl -n net.ipv4.conf.all.rp_filter 2>/dev/null || echo n/a)"
  echo "  WireGuard wg0   : $(ip link show wg0 >/dev/null 2>&1 && echo UP || echo DOWN) (Peer ${wg_net}.2: $(ping -c 1 -W 1 "${wg_net}.2" >/dev/null 2>&1 && echo REACHABLE || echo UNREACHABLE))"
  local pve_nat_state="MISSING"
  iptables -w -t nat -S PREROUTING 2>/dev/null | grep -qE -- "--dport 8006.*--to-destination ${wg_net}\.2:8006" && pve_nat_state="DNAT->${wg_net}.2:8006"
  echo "  Proxmox :8006   : Tunnel=$(http_probe --max-time 3 "https://${wg_net}.2:8006/") | NAT=${pve_nat_state}"
  echo "  Web HTTPS       : Local=$(http_probe --max-time 3 -H "Host: ${SPARROWX_DOMAIN}" "https://127.0.0.1:${HTTPS_PORT}/api/v1/health") | External=$(http_probe --max-time 4 -H "Host: ${SPARROWX_DOMAIN}" "https://${pub_ip}:${HTTPS_PORT}/api/v1/health")"
  if [ -d /var/www/pterodactyl ]; then
    echo "  Pterodactyl     : $(http_probe --max-time 3 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/auth/login")"
  fi
  echo "  Keeper Timer    : $(systemctl is-active sparrowx-keeper.timer 2>/dev/null || echo inactive)"
  echo "  Discord Webhook : $([ -n "${DISCORD_WEBHOOK:-}" ] && echo CONFIGURED || echo NOT_SET)"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "--- Docker Fleet ---"
    docker ps -a --filter name=sparrowx --format "  {{.Names}}\t{{.Status}}" 2>/dev/null || true
  fi
}

install_daemon() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "[ERROR] Root privileges required for --install-daemon." >&2
    exit 1
  fi
  mkdir -p /etc/sparrowx /usr/local/sbin /usr/local/bin /etc/systemd/system 2>/dev/null || true
  chmod 700 /etc/sparrowx 2>/dev/null || true

  if [ -n "${WEBHOOK_ARG}" ]; then
    upsert_env_kv "${KEEPER_ENV}" "SPARROWX_KEEPER_DISCORD_WEBHOOK" "${WEBHOOK_ARG}"
    load_all_envs
    log_msg "OK" "Saved Discord webhook URL to ${KEEPER_ENV} (chmod 600)"
  fi

  cp -f "${SCRIPT_SOURCE}" /usr/local/sbin/sparrowx-keeper.sh
  sed -i 's/\r$//' /usr/local/sbin/sparrowx-keeper.sh 2>/dev/null || true
  chmod +x /usr/local/sbin/sparrowx-keeper.sh
  ln -sf /usr/local/sbin/sparrowx-keeper.sh /usr/local/bin/sparrowx-keeper 2>/dev/null || true

  cat > /etc/systemd/system/sparrowx-keeper.service <<'EOF_SVC'
[Unit]
Description=SparrowX 24/7 Master Keeper (Websites, Pterodactyl, Proxmox, WireGuard & Discord Alerts)
After=network-online.target docker.service wg-quick@wg0.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash /usr/local/sbin/sparrowx-keeper.sh --once
Nice=10
EOF_SVC

  cat > /etc/systemd/system/sparrowx-keeper.timer <<'EOF_TMR'
[Unit]
Description=Run SparrowX 24/7 Master Keeper every 60 seconds

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s
Unit=sparrowx-keeper.service

[Install]
WantedBy=timers.target
EOF_TMR

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-keeper.timer >/dev/null 2>&1 || true
  log_msg "OK" "Installed & activated systemd timer: sparrowx-keeper.timer (60s)"
}

case "${ACTION}" in
  status)
    show_status
    exit 0
    ;;
  test-discord)
    if [ -z "${DISCORD_WEBHOOK:-}" ]; then
      echo "[ERROR] No Discord webhook configured. Pass --install-daemon --webhook <URL>." >&2
      exit 1
    fi
    send_discord_embed \
      "✅ SparrowX 24/7 Keeper — Webhook Test" \
      "Discord webhook alerting is connected and active on this host." \
      3066993 \
      "Test Alert Triggered" \
      "None" \
      ""
    echo "Sent test Discord webhook."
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

KEEPER_LOCK="/var/run/sparrowx-keeper.lock"
[ -w /var/run ] || KEEPER_LOCK="/tmp/sparrowx-keeper.lock"
if command -v flock >/dev/null 2>&1; then
  exec 6>"${KEEPER_LOCK}"
  if ! flock -n 6; then
    exit 0
  fi
fi

rotate_log

HEALED=()
FAILED=()
WAN_IF="$(detect_wan_if)"
PUB_IP="$(detect_public_ip "${WAN_IF}")"

heal_sysctl_and_legacy_nat "${WAN_IF}"
heal_wireguard_and_proxmox "${PUB_IP}"
heal_docker_and_external_web "${WAN_IF}" "${PUB_IP}"
heal_ptero_and_host_services
probe_all_websites_and_dashboards
check_disk_pressure
self_secure_files_and_host
self_care_files_and_runtime

HEALED_STR="None"
FAILED_STR="None"
[ "${#HEALED[@]}" -gt 0 ] && HEALED_STR="$(IFS=', '; echo "${HEALED[*]}")"
[ "${#FAILED[@]}" -gt 0 ] && FAILED_STR="$(IFS=', '; echo "${FAILED[*]}")"

PREV_STATUS="$(cat "${LAST_STATUS_FILE}" 2>/dev/null || echo "OK")"

if [ "${#FAILED[@]}" -gt 0 ]; then
  printf 'FAIL\n' > "${LAST_STATUS_FILE}" 2>/dev/null || true
  SIG="$(printf '%s' "${FAILED_STR}" | tr -dc 'a-zA-Z0-9:._-')"
  log_msg "ERR" "Keeper detected unresolved failure(s): ${FAILED_STR} (healed: ${HEALED_STR})"
  send_discord_embed \
    "🚨 CRITICAL — SparrowX Service / Connection Down" \
    "The 24/7 Keeper detected an outage that could not be fully cleared automatically. Immediate inspection recommended." \
    15158332 \
    "${HEALED_STR}" \
    "${FAILED_STR}" \
    "FAIL:${SIG}"
elif [ "${#HEALED[@]}" -gt 0 ]; then
  printf 'OK\n' > "${LAST_STATUS_FILE}" 2>/dev/null || true
  SIG="$(printf '%s' "${HEALED_STR}" | tr -dc 'a-zA-Z0-9:._-')"
  log_msg "HEAL" "Keeper auto-healed: ${HEALED_STR}"
  send_discord_embed \
    "⚙️ AUTO-HEALED — SparrowX Services Restored Online" \
    "The 24/7 Keeper detected degraded component(s) and automatically recovered them back online." \
    15105570 \
    "${HEALED_STR}" \
    "None" \
    "HEAL:${SIG}"
elif [ "${PREV_STATUS}" != "OK" ] || [ "${ACTION}" = "install-daemon" ]; then
  printf 'OK\n' > "${LAST_STATUS_FILE}" 2>/dev/null || true
  rm -f "${STATE_FILE}" 2>/dev/null || true
  log_msg "OK" "All websites, dashboards, Pterodactyl, Proxmox & WireGuard verified ONLINE"
  send_discord_embed \
    "✅ RECOVERED & ONLINE — All SparrowX Systems Healthy" \
    "All websites, dashboards, Pterodactyl, Proxmox :8006, and WireGuard wg0 are live and verified healthy." \
    3066993 \
    "All checks passed" \
    "None" \
    ""
fi
