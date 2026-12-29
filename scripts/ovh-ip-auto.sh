#!/usr/bin/env bash
# ==============================================================================
# SPARROWX 24/7 OVH ADDITIONAL IP AUTO-DETECTOR, POOL SYNCER & NAT DAEMON
# ==============================================================================
# Runs continuously (sparrowx-ip-auto.service, enabled on boot, 15s loop) to:
#   1. Auto-detect newly purchased OVH Additional IPv4s (via OVHcloud API,
#      secondary NIC addresses, or /etc/sparrowx/ovh-extra-ips.txt).
#   2. Auto-allocate the next free 10.10.10.X (10..250) tunnel IP and register
#      the public IP in PostgreSQL public.infra_ip_pool as 'free'.
#   3. Continuously sync public.infra_ip_pool -> ens3 /32 binding, 1:1 DNAT/SNAT,
#      FORWARD rules, /etc/sparrowx/ip-bindings.db, and drain awaiting_ip VMs
#      within seconds of purchase or VPS deployment.
#
# Usage:
#   sudo bash scripts/ovh-ip-auto.sh --install-daemon [OVH API options]
#   sudo bash scripts/ovh-ip-auto.sh --once
#   sudo bash scripts/ovh-ip-auto.sh add <PUBLIC_IP> [PRIVATE_IP]
#   sudo bash scripts/ovh-ip-auto.sh --status
# ==============================================================================
set -u

ACTION="once"
ADD_PUB_IP=""
ADD_PRIV_IP=""
ARG_OVH_ENDPOINT=""
ARG_OVH_APP_KEY=""
ARG_OVH_APP_SECRET=""
ARG_OVH_CONSUMER_KEY=""
ARG_OVH_SERVICE=""
ARG_REGION=""
ARG_API_BASE=""
ARG_ADMIN_KEY=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --install-daemon|--install) ACTION="install-daemon" ;;
    --daemon) ACTION="daemon" ;;
    --once) ACTION="once" ;;
    --status) ACTION="status" ;;
    list|--list) ACTION="list" ;;
    add)
      ACTION="add"
      shift || true
      ADD_PUB_IP="${1:-}"
      if [ "$#" -gt 1 ] && [[ "${2:-}" != -* ]]; then
        shift || true
        ADD_PRIV_IP="${1:-}"
      fi
      ;;
    --ovh-endpoint) shift || true; ARG_OVH_ENDPOINT="${1:-}" ;;
    --ovh-endpoint=*) ARG_OVH_ENDPOINT="${1#*=}" ;;
    --ovh-app-key) shift || true; ARG_OVH_APP_KEY="${1:-}" ;;
    --ovh-app-key=*) ARG_OVH_APP_KEY="${1#*=}" ;;
    --ovh-app-secret) shift || true; ARG_OVH_APP_SECRET="${1:-}" ;;
    --ovh-app-secret=*) ARG_OVH_APP_SECRET="${1#*=}" ;;
    --ovh-consumer-key) shift || true; ARG_OVH_CONSUMER_KEY="${1:-}" ;;
    --ovh-consumer-key=*) ARG_OVH_CONSUMER_KEY="${1#*=}" ;;
    --ovh-service) shift || true; ARG_OVH_SERVICE="${1:-}" ;;
    --ovh-service=*) ARG_OVH_SERVICE="${1#*=}" ;;
    --region) shift || true; ARG_REGION="${1:-}" ;;
    --region=*) ARG_REGION="${1#*=}" ;;
    --api-base) shift || true; ARG_API_BASE="${1:-}" ;;
    --api-base=*) ARG_API_BASE="${1#*=}" ;;
    --admin-key) shift || true; ARG_ADMIN_KEY="${1:-}" ;;
    --admin-key=*) ARG_ADMIN_KEY="${1#*=}" ;;
    --help|-h)
      cat <<'HELP'
SparrowX 24/7 OVH Additional IP Auto-Detector & Pool Sync Daemon

Usage:
  sparrowx-ip-auto [--once | --daemon | --status | list | --install-daemon [opts]]
  sparrowx-ip-auto add <OVH_PUBLIC_IP> [TUNNEL_PRIVATE_IP]

Options:
  --install-daemon           Install & enable 24/7 boot service (sparrowx-ip-auto.service)
  --ovh-endpoint <eu|ca|us>  Optional OVH API region (default: eu)
  --ovh-app-key <KEY>        Optional OVH Application Key
  --ovh-app-secret <SECRET>  Optional OVH Application Secret
  --ovh-consumer-key <CK>    Optional OVH Consumer Key
  --ovh-service <VPS_NAME>   Optional OVH VPS serviceName (e.g. vps-xxxxxxxx.vps.ovh.net)
  --region <in-mum|sg-sin>   Region for this gateway host (auto-detected if omitted)
  --api-base <URL>           Remote SparrowX API base URL (when Postgres is not local)
  --admin-key <KEY>          SPARROWX_ADMIN_API_KEY for remote /api/infra/ip-pool sync
  --once                     Run a single detection + NAT bind + pool sync pass
  --daemon                   Run continuous 5-second loop (used by systemd)
  --status                   Show daemon status, bindings & infra_ip_pool rows
  list                       Show IPs ready to bind to Proxmox VMs & assigned VMs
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

AUTO_ENV="/etc/sparrowx/ovh-ip-auto.env"
KEEPER_ENV="/etc/sparrowx/keeper.env"
EXTRA_IPS_FILE="/etc/sparrowx/ovh-extra-ips.txt"
BINDINGS_DB="/etc/sparrowx/ip-bindings.db"
LOG_FILE="/var/log/sparrowx-ip-auto.log"
LAST_OVH_POLL_FILE="/tmp/sparrowx-ovh-api-poll.ts"
OVH_POLL_INTERVAL_SEC=60
LOOP_SLEEP_SEC=5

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
  load_env_file "${AUTO_ENV}"
  PG_CTR="${SPARROWX_PG_CONTAINER:-sparrowx-postgres}"
  PG_USER="${POSTGRES_USER:-${PG_USER:-sparrowx}}"
  PG_DB="${POSTGRES_DB:-${PG_DB:-sparrowx_db}}"
  SPARROWX_API_BASE="${SPARROWX_API_BASE:-http://127.0.0.1:${APP_HOST_PORT:-3000}}"
  SPARROWX_API_BASE="${SPARROWX_API_BASE%/}"
  ADMIN_API_KEY="${SPARROWX_ADMIN_API_KEY:-${SPARROWX_SERVICE_KEY:-}}"
  DISCORD_WEBHOOK="${SPARROWX_KEEPER_DISCORD_WEBHOOK:-${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-${SPARROWX_DISCORD_WEBHOOK_URL:-${DISCORD_ALERT_WEBHOOK:-}}}}"
  LOCAL_REGION="${SPARROWX_IP_AUTO_REGION:-}"
  if [ -z "${LOCAL_REGION}" ]; then
    if command -v ip >/dev/null 2>&1 && ip link show wg-in >/dev/null 2>&1; then
      LOCAL_REGION="in-mum"
    elif [ -n "${PROXMOX_INDIA_GATEWAY:-}" ] && { ! command -v ip >/dev/null 2>&1 || ! ip link show wg0 >/dev/null 2>&1; }; then
      LOCAL_REGION="in-mum"
    elif command -v ip >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1; then
      LOCAL_REGION="sg-sin"
    else
      LOCAL_REGION="in-mum"
    fi
  fi
  case "$(printf '%s' "${LOCAL_REGION}" | tr '[:upper:]' '[:lower:]')" in
    in-mum|in-mum1|in-bom|in-bom1|india|mumbai|in)
      LOCAL_REGION="in-mum"
      VM_PREFIX="${PROXMOX_INDIA_SUBNET_PREFIX:-$(printf '%s' "${PROXMOX_INDIA_GATEWAY:-10.10.20.1}" | sed -E 's/\.[0-9]+$//')}"
      LOCAL_BRIDGE="${PROXMOX_INDIA_BRIDGE:-vmbr2}"
      LOCAL_GATEWAY="${PROXMOX_INDIA_GATEWAY:-10.10.20.1}"
      LOCAL_WG_IF="${PROXMOX_INDIA_WG_IF:-wg-in}"
      REGION_SQL_FILTER="LOWER(region) IN ('in-mum','in-mum1','in-bom','in-bom1','india','mumbai','in')"
      ;;
    *)
      LOCAL_REGION="sg-sin"
      VM_PREFIX="$(printf '%s' "${PROXMOX_GATEWAY:-10.10.10.1}" | sed -E 's/\.[0-9]+$//')"
      LOCAL_BRIDGE="${PROXMOX_BRIDGE:-vmbr1}"
      LOCAL_GATEWAY="${PROXMOX_GATEWAY:-10.10.10.1}"
      LOCAL_WG_IF="${PROXMOX_SG_WG_IF:-wg0}"
      REGION_SQL_FILTER="LOWER(region) IN ('sg-sin','sg-sin1','singapore','sg')"
      ;;
  esac
  [ -z "${VM_PREFIX}" ] && VM_PREFIX="10.10.10"
}

load_all_envs

is_valid_public_ipv4() {
  local ip="${1:-}"
  [[ "${ip}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  local o1 o2 o3 o4 oct
  IFS='.' read -r o1 o2 o3 o4 <<< "${ip}"
  for oct in "${o1}" "${o2}" "${o3}" "${o4}"; do
    [ "${oct}" -ge 0 ] && [ "${oct}" -le 255 ] 2>/dev/null || return 1
  done
  if [ "${o1}" -eq 0 ] || [ "${o1}" -eq 10 ] || [ "${o1}" -eq 127 ] || [ "${o1}" -ge 224 ]; then
    return 1
  fi
  if [ "${o1}" -eq 169 ] && [ "${o2}" -eq 254 ]; then return 1; fi
  if [ "${o1}" -eq 192 ] && [ "${o2}" -eq 168 ]; then return 1; fi
  if [ "${o1}" -eq 172 ] && [ "${o2}" -ge 16 ] && [ "${o2}" -le 31 ]; then return 1; fi
  if [ "${o1}" -eq 100 ] && [ "${o2}" -ge 64 ] && [ "${o2}" -le 127 ]; then return 1; fi
  return 0
}

is_valid_ipv4() {
  local ip="${1:-}"
  [[ "${ip}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  local o1 o2 o3 o4 oct
  IFS='.' read -r o1 o2 o3 o4 <<< "${ip}"
  for oct in "${o1}" "${o2}" "${o3}" "${o4}"; do
    [ "${oct}" -ge 0 ] && [ "${oct}" -le 255 ] 2>/dev/null || return 1
  done
  return 0
}

detect_wan_if() {
  local iface=""
  iface="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
  if [ -z "${iface}" ] || ! ip link show "${iface}" >/dev/null 2>&1; then
    iface="$(ip -o link show up 2>/dev/null | awk -F': ' '$2 != "lo" && $2 !~ /^(docker|br-|veth|wg)/ {print $2; exit}' || echo "eth0")"
  fi
  echo "${iface:-eth0}"
}

detect_wg_if() {
  if [ -n "${LOCAL_WG_IF:-}" ] && command -v ip >/dev/null 2>&1 && ip link show "${LOCAL_WG_IF}" >/dev/null 2>&1; then
    echo "${LOCAL_WG_IF}"
    return 0
  fi
  if command -v wg >/dev/null 2>&1; then
    local w
    w="$(wg show interfaces 2>/dev/null | awk '{print $1}' || true)"
    [ -n "${w}" ] && echo "${w}" && return 0
  fi
  echo "${LOCAL_WG_IF:-wg0}"
}

detect_primary_ip() {
  local wan_if="$1" p=""
  p="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
  if [ -z "${p}" ]; then
    p="${SPARROWX_PUBLIC_IP:-}"
  fi
  if [ -z "${p}" ]; then
    p="$(ip -4 -o addr show dev "${wan_if}" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)"
  fi
  echo "${p}"
}

remote_api_ready() {
  [ -n "${SPARROWX_API_BASE:-}" ] && [ -n "${ADMIN_API_KEY:-}" ] && command -v curl >/dev/null 2>&1
}

remote_mark_nat_bound() {
  local pub_ip="$1"
  remote_api_ready || return 0
  curl -fsS -m 8 -X POST "${SPARROWX_API_BASE}/api/infra/ip-pool" \
    -H "Content-Type: application/json" \
    -H "x-sparrowx-admin-key: ${ADMIN_API_KEY}" \
    -d "{\"action\":\"mark_nat_bound\",\"publicIpv4\":\"${pub_ip}\"}" >/dev/null 2>&1 || true
}

remote_register_ip() {
  local pub_ip="$1" priv_ip="${2:-}" source_label="${3:-auto}"
  remote_api_ready || return 1
  local payload res
  if [ -n "${priv_ip}" ]; then
    payload="{\"publicIpv4\":\"${pub_ip}\",\"tunnelPrivateIp\":\"${priv_ip}\",\"region\":\"${LOCAL_REGION}\",\"gateway\":\"${LOCAL_GATEWAY}\",\"bridge\":\"${LOCAL_BRIDGE}\",\"notes\":\"Auto-detected (${source_label})\"}"
  else
    payload="{\"publicIpv4\":\"${pub_ip}\",\"region\":\"${LOCAL_REGION}\",\"gateway\":\"${LOCAL_GATEWAY}\",\"bridge\":\"${LOCAL_BRIDGE}\",\"notes\":\"Auto-detected (${source_label})\"}"
  fi
  res="$(curl -sS -m 10 -X POST "${SPARROWX_API_BASE}/api/infra/ip-pool" \
    -H "Content-Type: application/json" \
    -H "x-sparrowx-admin-key: ${ADMIN_API_KEY}" \
    -d "${payload}" 2>/dev/null || true)"
  [ -n "${res}" ] || return 1
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
try:
    d = json.loads(sys.stdin.read())
except Exception:
    sys.exit(1)
if d.get("ok") and d.get("entry", {}).get("tunnelPrivateIp"):
    print(d["entry"]["tunnelPrivateIp"])
    sys.exit(0)
for e in d.get("entries") or []:
    if e.get("publicIpv4") == sys.argv[1] and e.get("tunnelPrivateIp"):
        print(e["tunnelPrivateIp"])
        sys.exit(0)
sys.exit(1)
' "${pub_ip}" <<< "${res}" 2>/dev/null
    return $?
  fi
  return 1
}

remote_list_region_ips() {
  remote_api_ready || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  local res
  res="$(curl -fsS -m 10 "${SPARROWX_API_BASE}/api/infra/ip-pool" \
    -H "x-sparrowx-admin-key: ${ADMIN_API_KEY}" 2>/dev/null || true)"
  [ -n "${res}" ] || return 0
  python3 -c '
import json, sys
target = sys.argv[1].lower()
aliases = {"in-mum","in-mum1","in-bom","in-bom1","india","mumbai","in"} if target == "in-mum" else {"sg-sin","sg-sin1","singapore","sg"}
try:
    d = json.loads(sys.stdin.read())
except Exception:
    sys.exit(0)
for e in d.get("entries") or []:
    reg = str(e.get("region") or "").strip().lower()
    pub = str(e.get("publicIpv4") or "").strip()
    priv = str(e.get("tunnelPrivateIp") or "").strip()
    if reg in aliases and pub and priv:
        print(f"{pub}|{priv}")
' "${LOCAL_REGION}" <<< "${res}" 2>/dev/null || true
}

pg_ready() {
  command -v docker >/dev/null 2>&1 && \
    docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "${PG_CTR}" && \
    docker exec "${PG_CTR}" pg_isready -U "${PG_USER}" -d "${PG_DB}" -q >/dev/null 2>&1
}

ensure_ip_pool_table() {
  pg_ready || return 1
  docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
CREATE TABLE IF NOT EXISTS public.infra_ip_pool (
  id TEXT PRIMARY KEY,
  public_ipv4 TEXT NOT NULL UNIQUE,
  tunnel_private_ip TEXT NOT NULL UNIQUE,
  cidr_prefix INTEGER NOT NULL DEFAULT 24,
  gateway TEXT NOT NULL DEFAULT '10.10.10.1',
  bridge TEXT NOT NULL DEFAULT 'vmbr1',
  region TEXT NOT NULL DEFAULT 'sg-sin',
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'assigned', 'reserved')),
  assigned_server_id TEXT,
  assigned_vmid INTEGER,
  assigned_owner_email TEXT,
  notes TEXT,
  nat_bound BOOLEAN NOT NULL DEFAULT FALSE,
  nat_bound_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound_at TIMESTAMPTZ;
SQL
}

sql_escape() {
  printf '%s' "$1" | sed "s/'/''/g"
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s%s", (NR>1?"\\n":""), $0}'
}

send_discord_ip_notice() {
  local pub_ip="$1" priv_ip="$2" source_label="$3"
  [ -n "${DISCORD_WEBHOOK:-}" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0
  local host_name iso_ts now_epoch logo_url s_host s_pub s_priv s_src payload
  host_name="$(hostname 2>/dev/null || echo 'ovh-host')"
  iso_ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo '')"
  now_epoch="$(date +%s)"
  logo_url="https://${SPARROWX_DOMAIN:-sparrowx.net}/sparrowx-logo.png"
  s_host="$(json_escape "${host_name}")"
  s_pub="$(json_escape "${pub_ip}")"
  s_priv="$(json_escape "${priv_ip}")"
  s_src="$(json_escape "${source_label}")"
  payload=$(cat <<JSON
{"username":"SparrowX IP Auto-Pool","avatar_url":"${logo_url}","allowed_mentions":{"parse":[]},"embeds":[{"author":{"name":"SparrowX · OVH IP Auto-Pool (${s_host})","icon_url":"${logo_url}"},"title":"🌐 New OVH Additional IP Auto-Added to Pool","description":"Host: \`${s_host}\` · <t:${now_epoch}:R>\n\nDetected a new public IPv4, bound 1:1 NAT automatically, and registered it in \`infra_ip_pool\` as \`free\`.","color":3066993,"fields":[{"name":"Allocation Details","value":"• **Public IPv4:** \`${s_pub}\`\n• **Tunnel Private IP:** \`${s_priv}\`\n• **Source:** \`${s_src}\`","inline":false}],"footer":{"text":"Ready for instant VPS deploy · infra.${SPARROWX_DOMAIN:-sparrowx.net}"},"timestamp":"${iso_ts}"}]}
JSON
)
  curl -fsS -m 8 -H "Content-Type: application/json" -d "${payload}" "${DISCORD_WEBHOOK}" >/dev/null 2>&1 || true
}

ensure_forwarding_baseline() {
  local wan_if="$1" wg_if="$2"
  sysctl -w net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 >/dev/null 2>&1 || true
  if ip link show "${wg_if}" >/dev/null 2>&1; then
    sysctl -w "net.ipv4.conf.${wg_if}.rp_filter=0" >/dev/null 2>&1 || true
    ip route replace "${VM_PREFIX}.0/24" dev "${wg_if}" >/dev/null 2>&1 || true
  fi
  if command -v iptables >/dev/null 2>&1; then
    iptables -w -C FORWARD -i "${wg_if}" -o "${wan_if}" -s "${VM_PREFIX}.0/24" -j ACCEPT >/dev/null 2>&1 || \
      iptables -w -I FORWARD 1 -i "${wg_if}" -o "${wan_if}" -s "${VM_PREFIX}.0/24" -j ACCEPT >/dev/null 2>&1 || true
    iptables -w -C FORWARD -i "${wan_if}" -o "${wg_if}" -d "${VM_PREFIX}.0/24" -j ACCEPT >/dev/null 2>&1 || \
      iptables -w -I FORWARD 1 -i "${wan_if}" -o "${wg_if}" -d "${VM_PREFIX}.0/24" -j ACCEPT >/dev/null 2>&1 || true
    iptables -w -t mangle -C FORWARD -o "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
      iptables -w -t mangle -A FORWARD -o "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
    iptables -w -t mangle -C FORWARD -i "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
      iptables -w -t mangle -A FORWARD -i "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
  fi
}

bind_1to1_nat() {
  local pub_ip="$1" priv_ip="$2" wan_if="$3" wg_if="$4"
  is_valid_public_ipv4 "${pub_ip}" || return 1
  is_valid_ipv4 "${priv_ip}" || return 1
  mkdir -p /etc/sparrowx
  touch "${BINDINGS_DB}"

  local changed=0
  if ! ip -4 addr show dev "${wan_if}" 2>/dev/null | grep -qE "[[:space:]]${pub_ip}/"; then
    ip addr add "${pub_ip}/32" dev "${wan_if}" 2>/dev/null || true
    changed=1
  fi

  if command -v iptables >/dev/null 2>&1; then
    if ! iptables -w -t nat -C PREROUTING -d "${pub_ip}" -j DNAT --to-destination "${priv_ip}" >/dev/null 2>&1; then
      iptables -w -t nat -A PREROUTING -d "${pub_ip}" -j DNAT --to-destination "${priv_ip}" >/dev/null 2>&1 || true
      changed=1
    fi
    if ! iptables -w -t nat -C POSTROUTING -s "${priv_ip}" -o "${wan_if}" -j SNAT --to-source "${pub_ip}" >/dev/null 2>&1; then
      iptables -w -t nat -I POSTROUTING 1 -s "${priv_ip}" -o "${wan_if}" -j SNAT --to-source "${pub_ip}" >/dev/null 2>&1 || true
      changed=1
    fi
    if ! iptables -w -C FORWARD -i "${wan_if}" -o "${wg_if}" -d "${priv_ip}" -j ACCEPT >/dev/null 2>&1; then
      iptables -w -I FORWARD 1 -i "${wan_if}" -o "${wg_if}" -d "${priv_ip}" -j ACCEPT >/dev/null 2>&1 || true
      changed=1
    fi
    if ! iptables -w -C FORWARD -i "${wg_if}" -o "${wan_if}" -s "${priv_ip}" -j ACCEPT >/dev/null 2>&1; then
      iptables -w -I FORWARD 1 -i "${wg_if}" -o "${wan_if}" -s "${priv_ip}" -j ACCEPT >/dev/null 2>&1 || true
      changed=1
    fi
  fi

  if command -v wg >/dev/null 2>&1 && wg show "${wg_if}" >/dev/null 2>&1; then
    local first_peer cur_allowed
    first_peer="$(wg show "${wg_if}" peers 2>/dev/null | head -n1 || true)"
    if [ -n "${first_peer}" ]; then
      cur_allowed="$(wg show "${wg_if}" allowed-ips 2>/dev/null | awk -v p="${first_peer}" '$1==p{$1=""; gsub(/^ +/, ""); gsub(/ /, ","); print}' || true)"
      if [[ ",${cur_allowed}," != *",${VM_PREFIX}.0/24,"* ]] && [[ ",${cur_allowed}," != *",${priv_ip}/32,"* ]]; then
        wg set "${wg_if}" peer "${first_peer}" allowed-ips "${cur_allowed:+${cur_allowed},}${priv_ip}/32" >/dev/null 2>&1 || true
        changed=1
      fi
    fi
  fi

  if ! grep -qxF "${pub_ip} ${priv_ip}" "${BINDINGS_DB}" 2>/dev/null; then
    grep -v "^${pub_ip} " "${BINDINGS_DB}" > "${BINDINGS_DB}.tmp" 2>/dev/null || true
    echo "${pub_ip} ${priv_ip}" >> "${BINDINGS_DB}.tmp"
    mv -f "${BINDINGS_DB}.tmp" "${BINDINGS_DB}"
    changed=1
  fi

  if [ "${changed}" -eq 1 ]; then
    command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true
    log_msg "BIND" "1:1 NAT live & persisted: ${pub_ip} <-> ${priv_ip} (${wan_if} <-> ${wg_if})"
  fi

  if pg_ready; then
    local esc_pub
    esc_pub="$(sql_escape "${pub_ip}")"
    docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<SQL || true
UPDATE public.infra_ip_pool
SET nat_bound = TRUE,
    nat_bound_at = COALESCE(nat_bound_at, NOW()),
    updated_at = NOW()
WHERE public_ipv4 = '${esc_pub}' AND (nat_bound IS NOT TRUE);
SQL
  elif remote_api_ready; then
    remote_mark_nat_bound "${pub_ip}"
  fi
  return 0
}

allocate_next_private_ip() {
  local used_list=""
  if [ -f "${BINDINGS_DB}" ]; then
    used_list="$(awk '{print $2}' "${BINDINGS_DB}" 2>/dev/null || true)"
  fi
  if pg_ready; then
    local db_privs
    db_privs="$(docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -Atc "SELECT tunnel_private_ip FROM public.infra_ip_pool;" 2>/dev/null || true)"
    used_list="${used_list}"$'\n'"${db_privs}"
  fi
  local host_oct cand
  for host_oct in $(seq 10 250); do
    cand="${VM_PREFIX}.${host_oct}"
    if ! printf '%s\n' "${used_list}" | grep -Fxq "${cand}"; then
      echo "${cand}"
      return 0
    fi
  done
  return 1
}

fetch_ovh_api_ips() {
  [ -n "${OVH_APP_KEY:-}" ] && [ -n "${OVH_APP_SECRET:-}" ] && [ -n "${OVH_CONSUMER_KEY:-}" ] || return 0
  command -v python3 >/dev/null 2>&1 || return 0

  local now_ts last_poll=0
  now_ts="$(date +%s)"
  last_poll="$(cat "${LAST_OVH_POLL_FILE}" 2>/dev/null || echo 0)"
  if [ "${ACTION}" = "daemon" ] && [ $((now_ts - ${last_poll:-0})) -lt "${OVH_POLL_INTERVAL_SEC}" ]; then
    return 0
  fi
  printf '%s\n' "${now_ts}" > "${LAST_OVH_POLL_FILE}" 2>/dev/null || true

  python3 - "${OVH_ENDPOINT:-}" "${OVH_APP_KEY}" "${OVH_APP_SECRET}" "${OVH_CONSUMER_KEY}" "${OVH_SERVICE_NAME:-}" <<'PY' 2>/dev/null || true
import hashlib, ipaddress, json, sys, time, urllib.parse, urllib.request

ep_key, ak, ack_sec, ck, svc = sys.argv[1:6]
bases = {
    "eu": "https://eu.api.ovh.com/1.0",
    "ca": "https://ca.api.ovh.com/1.0",
    "ap": "https://ca.api.ovh.com/1.0",
    "in": "https://ca.api.ovh.com/1.0",
    "us": "https://api.us.ovhcloud.com/1.0",
}

def expand_entry(raw):
    clean = str(raw or "").strip()
    if not clean:
        return []
    if "/" not in clean:
        try:
            addr = ipaddress.IPv4Address(clean)
            return [str(addr)] if addr.is_global else []
        except Exception:
            return []
    try:
        net = ipaddress.IPv4Network(clean, strict=False)
        if net.prefixlen == 32:
            return [str(net.network_address)] if net.network_address.is_global else []
        if net.prefixlen < 28:
            return []
        out = []
        for idx, addr in enumerate(net):
            if idx >= 16:
                break
            if addr.is_global:
                out.append(str(addr))
        return out
    except Exception:
        return []

def raw_get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read().decode("utf-8"))

order = []
ek = (ep_key or "").strip().lower()
if ek in ("ap", "in"):
    ek = "ca"
if ek in bases:
    order.append(ek)
for cand in ("ca", "eu", "us"):
    if cand not in order:
        order.append(cand)

ips = set()
for candidate_ep in order:
    base = bases[candidate_ep]
    try:
        ovh_time = int(raw_get(base + "/auth/time"))
        delta = ovh_time - int(time.time())
    except Exception:
        delta = 0

    def ovh_get(path):
        ts = str(int(time.time()) + delta)
        url = base + path
        sig_raw = "+".join([ack_sec, ck, "GET", url, "", ts])
        sig = "$1$" + hashlib.sha1(sig_raw.encode("utf-8")).hexdigest()
        headers = {
            "X-Ovh-Application": ak,
            "X-Ovh-Timestamp": ts,
            "X-Ovh-Signature": sig,
            "X-Ovh-Consumer": ck,
        }
        return raw_get(url, headers)

    ep_ok = False
    services = set([svc]) if svc else set()
    try:
        for s in (ovh_get("/vps") or []):
            if s:
                services.add(s)
        ep_ok = True
    except Exception:
        pass

    for s in list(services)[:12]:
        try:
            for entry in (ovh_get(f"/vps/{urllib.parse.quote(s)}/ips") or []):
                for ip in expand_entry(entry):
                    ips.add(ip)
            ep_ok = True
        except Exception:
            pass

    try:
        for s in (ovh_get("/dedicated/server") or [])[:12]:
            try:
                for entry in (ovh_get(f"/dedicated/server/{urllib.parse.quote(s)}/ips") or []):
                    for ip in expand_entry(entry):
                        ips.add(ip)
                ep_ok = True
            except Exception:
                pass
    except Exception:
        pass

    try:
        for entry in (ovh_get("/ip") or []):
            for ip in expand_entry(entry):
                ips.add(ip)
        ep_ok = True
    except Exception:
        pass

    if ep_ok:
        break

for ip in sorted(ips):
    print(ip)
PY
}

register_new_ip_to_pool() {
  local pub_ip="$1" priv_ip="${2:-}" source_label="${3:-auto}"
  local wan_if wg_if
  wan_if="$(detect_wan_if)"
  wg_if="$(detect_wg_if)"

  if ! pg_ready; then
    if remote_api_ready; then
      local remote_priv
      remote_priv="$(remote_register_ip "${pub_ip}" "${priv_ip}" "${source_label}" || true)"
      if [ -n "${remote_priv}" ]; then
        priv_ip="${remote_priv}"
        log_msg "ADD" "Synced ${pub_ip} <-> ${priv_ip} to remote API ${SPARROWX_API_BASE} (source: ${source_label})"
        bind_1to1_nat "${pub_ip}" "${priv_ip}" "${wan_if}" "${wg_if}" || true
        remote_mark_nat_bound "${pub_ip}"
        NEW_IPS_ADDED=1
        return 0
      fi
    fi
    return 1
  fi
  ensure_ip_pool_table || return 1

  local existing_priv
  existing_priv="$(docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -Atc \
    "SELECT tunnel_private_ip FROM public.infra_ip_pool WHERE public_ipv4 = '$(sql_escape "${pub_ip}")' LIMIT 1;" 2>/dev/null | tr -d '[:space:]' || true)"

  if [ -n "${existing_priv}" ]; then
    bind_1to1_nat "${pub_ip}" "${existing_priv}" "${wan_if}" "${wg_if}" || true
    return 0
  fi

  if [ -z "${priv_ip}" ] && [ -f "${BINDINGS_DB}" ]; then
    priv_ip="$(awk -v p="${pub_ip}" '$1==p{print $2; exit}' "${BINDINGS_DB}" 2>/dev/null || true)"
  fi
  if [ -z "${priv_ip}" ]; then
    priv_ip="$(allocate_next_private_ip)" || {
      log_msg "WARN" "No free ${VM_PREFIX}.10..250 addresses left for ${pub_ip}"
      return 1
    }
  fi

  local region="${LOCAL_REGION:-${SPARROWX_REGION:-sg-sin}}"
  local gw="${LOCAL_GATEWAY:-${VM_PREFIX}.1}"
  local bridge="${LOCAL_BRIDGE:-vmbr1}"
  local prefix="${PROXMOX_TUNNEL_CIDR_PREFIX:-24}"
  local esc_pub esc_priv esc_reg esc_gw esc_br esc_src
  esc_pub="$(sql_escape "${pub_ip}")"
  esc_priv="$(sql_escape "${priv_ip}")"
  esc_reg="$(sql_escape "${region}")"
  esc_gw="$(sql_escape "${gw}")"
  esc_br="$(sql_escape "${bridge}")"
  esc_src="$(sql_escape "Auto-detected (${source_label})")"

  if docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<SQL
INSERT INTO public.infra_ip_pool (id, public_ipv4, tunnel_private_ip, cidr_prefix, gateway, bridge, region, status, notes, created_at, updated_at)
VALUES ('ovhip_' || substr(md5('${esc_pub}' || '${esc_priv}'), 1, 12), '${esc_pub}', '${esc_priv}', ${prefix}, '${esc_gw}', '${esc_br}', '${esc_reg}', 'free', '${esc_src}', NOW(), NOW())
ON CONFLICT (public_ipv4) DO NOTHING;
SQL
  then
    log_msg "ADD" "Auto-added ${pub_ip} <-> ${priv_ip} into public.infra_ip_pool (source: ${source_label})"
    bind_1to1_nat "${pub_ip}" "${priv_ip}" "${wan_if}" "${wg_if}" || true
    send_discord_ip_notice "${pub_ip}" "${priv_ip}" "${source_label}"
    NEW_IPS_ADDED=1
  fi
}

drain_awaiting_vps_orders() {
  pg_ready || return 0
  local app_port="${APP_HOST_PORT:-3000}"
  local admin_key="${SPARROWX_ADMIN_API_KEY:-${SPARROWX_SERVICE_KEY:-}}"
  # Infra orders live in the app's persistent infra-servers.json registry, not
  # in a PostgreSQL infra_servers table. Ask the app to drain its own queue;
  # the endpoint checks the IP pool and only starts orders waiting for an IP.
  # Avoid retrying failed deployments on this 15-second loop; admins can retry
  # those explicitly from the dashboard.
  if [ -n "${admin_key}" ] && command -v curl >/dev/null 2>&1; then
    local res http_code
    res="$(curl -sS -m 8 -w $'\n%{http_code}' -X POST "http://127.0.0.1:${app_port}/api/infra/ip-pool" \
      -H "Content-Type: application/json" \
      -H "x-sparrowx-admin-key: ${admin_key}" \
      -d "{\"action\":\"retry_queued\",\"region\":\"${LOCAL_REGION:-sg-sin}\"}" 2>/dev/null || true)"
    http_code="${res##*$'\n'}"
    res="${res%$'\n'*}"
    if [ "${http_code}" = "200" ]; then
      case "${res}" in
        *'"autoDeployTriggered":0'*) ;;
        *) log_msg "DRAIN" "Infra IP queue check: ${res:0:180}" ;;
      esac
    elif [ -n "${res}" ]; then
      log_msg "WARN" "Infra IP queue check returned HTTP ${http_code}: ${res:0:180}"
    fi
  fi
}

run_sync_pass() {
  load_all_envs
  local wan_if wg_if primary_ip
  wan_if="$(detect_wan_if)"
  wg_if="$(detect_wg_if)"
  primary_ip="$(detect_primary_ip "${wan_if}")"

  ensure_forwarding_baseline "${wan_if}" "${wg_if}"
  NEW_IPS_ADDED=0

  # 1. Restore any existing persisted bindings immediately (boot / container-restart safe)
  if [ -f "${BINDINGS_DB}" ] && [ -s "${BINDINGS_DB}" ]; then
    local bp bv
    while read -r bp bv; do
      [ -z "${bp:-}" ] && continue
      [ "${bp}" = "${primary_ip}" ] && continue
      bind_1to1_nat "${bp}" "${bv}" "${wan_if}" "${wg_if}" || true
    done < "${BINDINGS_DB}"
  fi

  # 2. Catch any secondary public IPv4s already attached on WAN NIC (ens3)
  local nic_ip
  while read -r nic_ip; do
    [ -z "${nic_ip}" ] && continue
    [ "${nic_ip}" = "${primary_ip}" ] && continue
    [ -n "${SPARROWX_PUBLIC_IP:-}" ] && [ "${nic_ip}" = "${SPARROWX_PUBLIC_IP}" ] && continue
    is_valid_public_ipv4 "${nic_ip}" || continue
    register_new_ip_to_pool "${nic_ip}" "" "nic:${wan_if}" || true
  done < <(ip -4 -o addr show dev "${wan_if}" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 || true)

  # 3. Catch any IPs listed in /etc/sparrowx/ovh-extra-ips.txt
  if [ -f "${EXTRA_IPS_FILE}" ]; then
    local raw_line line_clean
    while IFS= read -r raw_line || [ -n "${raw_line}" ]; do
      line_clean="$(printf '%s' "${raw_line%%#*}" | tr -d ' \r\n\t')"
      [ -z "${line_clean}" ] && continue
      [ "${line_clean}" = "${primary_ip}" ] && continue
      is_valid_public_ipv4 "${line_clean}" || continue
      register_new_ip_to_pool "${line_clean}" "" "watchlist" || true
    done < "${EXTRA_IPS_FILE}"
  fi

  # 4. Catch newly purchased Additional IPs via OVHcloud API (if configured in ovh-ip-auto.env)
  local api_ip
  while read -r api_ip; do
    [ -z "${api_ip}" ] && continue
    [ "${api_ip}" = "${primary_ip}" ] && continue
    [ -n "${SPARROWX_PUBLIC_IP:-}" ] && [ "${api_ip}" = "${SPARROWX_PUBLIC_IP}" ] && continue
    is_valid_public_ipv4 "${api_ip}" || continue
    register_new_ip_to_pool "${api_ip}" "" "ovh-api" || true
  done < <(fetch_ovh_api_ips || true)

  # 5. Sync IPs for this host's region in PostgreSQL infra_ip_pool -> live WAN NIC + 1:1 NAT
  if pg_ready; then
    local db_row db_pub db_priv
    while IFS='|' read -r db_pub db_priv; do
      [ -z "${db_pub:-}" ] || [ -z "${db_priv:-}" ] && continue
      [ "${db_pub}" = "${primary_ip}" ] && continue
      bind_1to1_nat "${db_pub}" "${db_priv}" "${wan_if}" "${wg_if}" || true
    done < <(docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -Atc \
      "SELECT public_ipv4 || '|' || tunnel_private_ip FROM public.infra_ip_pool WHERE ${REGION_SQL_FILTER} ORDER BY created_at ASC;" 2>/dev/null || true)
  elif remote_api_ready; then
    local rm_pub rm_priv
    while IFS='|' read -r rm_pub rm_priv; do
      [ -z "${rm_pub:-}" ] || [ -z "${rm_priv:-}" ] && continue
      [ "${rm_pub}" = "${primary_ip}" ] && continue
      bind_1to1_nat "${rm_pub}" "${rm_priv}" "${wan_if}" "${wg_if}" || true
    done < <(remote_list_region_ips || true)
  fi

  # 6. Auto-drain any awaiting_ip VPS orders
  drain_awaiting_vps_orders
}

show_status() {
  local wan_if primary_ip
  wan_if="$(detect_wan_if)"
  primary_ip="$(detect_primary_ip "${wan_if}")"
  echo "=================================================================="
  echo "  SPARROWX 24/7 OVH ADDITIONAL IP AUTO-DETECTOR STATUS"
  echo "=================================================================="
  echo "  Service State   : $(systemctl is-active sparrowx-ip-auto.service 2>/dev/null || echo inactive)"
  echo "  Boot Enabled    : $(systemctl is-enabled sparrowx-ip-auto.service 2>/dev/null || echo disabled)"
  echo "  WAN / Primary   : ${wan_if} / ${primary_ip:-unknown}"
  echo "  OVH API Sync    : $([ -n "${OVH_APP_KEY:-}" ] && [ -n "${OVH_CONSUMER_KEY:-}" ] && echo "CONFIGURED (${OVH_ENDPOINT:-eu})" || echo "NOT_SET (NIC + watchlist + DB sync active)")"
  echo "  Watchlist File  : ${EXTRA_IPS_FILE}"
  echo "--- Bound 1:1 NAT IPs (${BINDINGS_DB}) ---"
  if [ -s "${BINDINGS_DB}" ]; then
    cat "${BINDINGS_DB}"
  else
    echo "  (none yet)"
  fi
  if pg_ready; then
    ensure_ip_pool_table || true
    echo "--- PostgreSQL infra_ip_pool ---"
    docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -c \
      "SELECT public_ipv4, tunnel_private_ip, status, nat_bound, assigned_vmid, notes FROM public.infra_ip_pool ORDER BY created_at DESC LIMIT 20;" 2>/dev/null || true
  fi
}

show_ready_list() {
  echo "=================================================================="
  echo "  SPARROWX OVH <-> PROXMOX READY-TO-BIND IP LIST"
  echo "=================================================================="
  if pg_ready; then
    ensure_ip_pool_table || true
    echo "--- READY TO BIND TO PROXMOX VM (FREE) ---"
    docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -c \
      "SELECT public_ipv4 AS ovh_public_ip, tunnel_private_ip AS vm_tunnel_ip, bridge, gateway, nat_bound AS ovh_nat_ready, region FROM public.infra_ip_pool WHERE status = 'free' ORDER BY nat_bound DESC, created_at ASC;" 2>/dev/null || true
    echo "--- ASSIGNED TO PROXMOX VMs ---"
    docker exec -i "${PG_CTR}" psql -U "${PG_USER}" -d "${PG_DB}" -c \
      "SELECT public_ipv4 AS ovh_public_ip, tunnel_private_ip AS vm_tunnel_ip, assigned_vmid AS vmid, assigned_owner_email AS owner, nat_bound AS ovh_nat_ready FROM public.infra_ip_pool WHERE status = 'assigned' ORDER BY updated_at DESC;" 2>/dev/null || true
  else
    echo "--- Local 1:1 NAT Bindings (${BINDINGS_DB}) ---"
    [ -s "${BINDINGS_DB}" ] && cat "${BINDINGS_DB}" || echo "  (none yet)"
  fi
}

install_daemon() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "[ERROR] Root privileges required for --install-daemon." >&2
    exit 1
  fi
  mkdir -p /etc/sparrowx /usr/local/sbin /usr/local/bin /etc/systemd/system 2>/dev/null || true
  chmod 700 /etc/sparrowx 2>/dev/null || true
  touch "${EXTRA_IPS_FILE}" "${BINDINGS_DB}"
  chmod 600 "${EXTRA_IPS_FILE}" "${BINDINGS_DB}" 2>/dev/null || true

  [ -n "${ARG_OVH_ENDPOINT}" ] && upsert_env_kv "${AUTO_ENV}" "OVH_ENDPOINT" "${ARG_OVH_ENDPOINT}"
  [ -n "${ARG_OVH_APP_KEY}" ] && upsert_env_kv "${AUTO_ENV}" "OVH_APP_KEY" "${ARG_OVH_APP_KEY}"
  [ -n "${ARG_OVH_APP_SECRET}" ] && upsert_env_kv "${AUTO_ENV}" "OVH_APP_SECRET" "${ARG_OVH_APP_SECRET}"
  [ -n "${ARG_OVH_CONSUMER_KEY}" ] && upsert_env_kv "${AUTO_ENV}" "OVH_CONSUMER_KEY" "${ARG_OVH_CONSUMER_KEY}"
  [ -n "${ARG_OVH_SERVICE}" ] && upsert_env_kv "${AUTO_ENV}" "OVH_SERVICE_NAME" "${ARG_OVH_SERVICE}"
  [ -n "${ARG_REGION}" ] && upsert_env_kv "${AUTO_ENV}" "SPARROWX_IP_AUTO_REGION" "${ARG_REGION}"
  [ -n "${ARG_API_BASE}" ] && upsert_env_kv "${AUTO_ENV}" "SPARROWX_API_BASE" "${ARG_API_BASE}"
  [ -n "${ARG_ADMIN_KEY}" ] && upsert_env_kv "${AUTO_ENV}" "SPARROWX_ADMIN_API_KEY" "${ARG_ADMIN_KEY}"

  cp -f "${SCRIPT_SOURCE}" /usr/local/sbin/sparrowx-ip-auto.sh
  sed -i 's/\r$//' /usr/local/sbin/sparrowx-ip-auto.sh 2>/dev/null || true
  chmod +x /usr/local/sbin/sparrowx-ip-auto.sh
  ln -sf /usr/local/sbin/sparrowx-ip-auto.sh /usr/local/bin/sparrowx-ip-auto 2>/dev/null || true

  cat > /etc/systemd/system/sparrowx-ip-auto.service <<'EOF_SVC'
[Unit]
Description=SparrowX 24/7 OVH Additional IP Auto-Detector, Pool Syncer & Fast NAT Daemon
After=network-online.target docker.service wg-quick@wg0.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/env bash /usr/local/sbin/sparrowx-ip-auto.sh --daemon
Restart=always
RestartSec=5
Nice=10

[Install]
WantedBy=multi-user.target
EOF_SVC

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-ip-auto.service >/dev/null 2>&1 || systemctl restart sparrowx-ip-auto.service >/dev/null 2>&1 || true
  log_msg "OK" "Installed & activated 24/7 boot service: sparrowx-ip-auto.service (5s loop)"
}

case "${ACTION}" in
  status)
    show_status
    exit 0
    ;;
  list)
    show_ready_list
    exit 0
    ;;
  add)
    if [ "$(id -u)" -ne 0 ]; then
      echo "[ERROR] Root privileges required." >&2
      exit 1
    fi
    if ! is_valid_public_ipv4 "${ADD_PUB_IP}"; then
      echo "[ERROR] Invalid public IPv4: ${ADD_PUB_IP}" >&2
      exit 1
    fi
    mkdir -p /etc/sparrowx
    touch "${EXTRA_IPS_FILE}"
    grep -qxF "${ADD_PUB_IP}" "${EXTRA_IPS_FILE}" 2>/dev/null || echo "${ADD_PUB_IP}" >> "${EXTRA_IPS_FILE}"
    if [ -n "${ADD_PRIV_IP}" ]; then
      register_new_ip_to_pool "${ADD_PUB_IP}" "${ADD_PRIV_IP}" "cli-add"
    else
      run_sync_pass
    fi
    exit 0
    ;;
  install-daemon)
    install_daemon
    run_sync_pass
    exit 0
    ;;
  daemon)
    if [ "$(id -u)" -ne 0 ]; then
      echo "[ERROR] Root privileges required." >&2
      exit 1
    fi
    log_msg "START" "SparrowX 24/7 OVH IP Auto-Pool Daemon started (poll=${LOOP_SLEEP_SEC}s)"
    while true; do
      rotate_log
      run_sync_pass || true
      sleep "${LOOP_SLEEP_SEC}"
    done
    ;;
  once|*)
    if [ "$(id -u)" -ne 0 ]; then
      echo "[ERROR] Root privileges required." >&2
      exit 1
    fi
    LOCK_F="/var/run/sparrowx-ip-auto-once.lock"
    [ -w /var/run ] || LOCK_F="/tmp/sparrowx-ip-auto-once.lock"
    if command -v flock >/dev/null 2>&1; then
      exec 5>"${LOCK_F}"
      flock -n 5 || exit 0
    fi
    rotate_log
    run_sync_pass
    ;;
esac
