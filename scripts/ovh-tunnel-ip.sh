#!/usr/bin/env bash
# ==============================================================================
# SparrowX OVH 1:1 Tunnel IPv4 NAT + IP Pool Auto-Register CLI (sparrowx-ovh-ip)
# Usage:
#   sparrowx-ovh-ip
#   sparrowx-ovh-ip list
#   sparrowx-ovh-ip add <OVH_PUBLIC_IP> <TUNNEL_PRIVATE_IP> [WAN_IFACE] [WG_IFACE] [REGION]
#   sparrowx-ovh-ip remove <OVH_PUBLIC_IP> <TUNNEL_PRIVATE_IP> [WAN_IFACE] [WG_IFACE]
# ==============================================================================
set -Eeuo pipefail

PG_CONTAINER="${SPARROWX_PG_CONTAINER:-sparrowx-postgres}"
PG_USER="${PG_USER:-sparrowx}"
PG_DB="${PG_DB:-sparrowxdb}"

CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

load_env() {
  local f line key val
  for f in /opt/sparrowxdbs/.env /opt/sparrowx/.env /root/sparrowxdbs/.env ./.env; do
    if [[ -f "$f" ]]; then
      while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"
        [[ -z "$line" || "$line" == \#* ]] && continue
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
      break
    fi
  done
  PG_USER="${POSTGRES_USER:-${PG_USER}}"
  PG_DB="${POSTGRES_DB:-${PG_DB}}"
}

is_ipv4() {
  local ip="${1:-}"
  [[ "$ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  local o1 o2 o3 o4
  IFS='.' read -r o1 o2 o3 o4 <<< "$ip"
  for o in "$o1" "$o2" "$o3" "$o4"; do
    [[ "$o" -ge 0 && "$o" -le 255 ]] || return 1
  done
  return 0
}

detect_wan_iface() {
  local def
  def=$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)
  echo "${def:-eth0}"
}

detect_wg_iface() {
  if command -v wg >/dev/null 2>&1; then
    local wg_if
    wg_if=$(wg show interfaces 2>/dev/null | awk '{print $1}' || true)
    if [[ -n "$wg_if" ]]; then
      echo "$wg_if"
      return 0
    fi
  fi
  echo "wg0"
}

enable_ip_forwarding() {
  sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
  if [[ -d /etc/sysctl.d ]]; then
    echo "net.ipv4.ip_forward = 1" > /etc/sysctl.d/99-sparrowx-forward.conf 2>/dev/null || true
    sysctl --system >/dev/null 2>&1 || true
  fi
}

persist_iptables() {
  if command -v netfilter-persistent >/dev/null 2>&1; then
    netfilter-persistent save >/dev/null 2>&1 || true
  elif [[ -d /etc/iptables ]] && command -v iptables-save >/dev/null 2>&1; then
    iptables-save > /etc/iptables/rules.v4 2>/dev/null || true
  fi
}

sql_escape() {
  printf '%s' "$1" | sed "s/'/''/g"
}

resolve_region_network() {
  local raw="${1:-in-mum}"
  case "$(printf '%s' "$raw" | tr '[:upper:]' '[:lower:]')" in
    in-mum|in-mum1|in-bom|in-bom1|india|mumbai|in)
      RESOLVED_REGION="in-mum"
      RESOLVED_BRIDGE="${PROXMOX_INDIA_BRIDGE:-vmbr2}"
      RESOLVED_GW="${PROXMOX_INDIA_GATEWAY:-10.10.20.1}"
      RESOLVED_WG="${PROXMOX_INDIA_WG_IF:-wg-in}"
      ;;
    *)
      RESOLVED_REGION="sg-sin"
      RESOLVED_BRIDGE="${PROXMOX_BRIDGE:-vmbr1}"
      RESOLVED_GW="${PROXMOX_GATEWAY:-10.10.10.1}"
      RESOLVED_WG="${PROXMOX_SG_WG_IF:-wg0}"
      ;;
  esac
}

register_ip_in_pool() {
  local pub_ip="$1"
  local priv_ip="$2"
  local region="$3"
  resolve_region_network "$region"
  local bridge="${RESOLVED_BRIDGE}"
  local gw="${RESOLVED_GW}"
  local prefix="${PROXMOX_TUNNEL_CIDR_PREFIX:-24}"
  region="${RESOLVED_REGION}"

  local esc_pub esc_priv esc_reg esc_br esc_gw
  esc_pub=$(sql_escape "$pub_ip")
  esc_priv=$(sql_escape "$priv_ip")
  esc_reg=$(sql_escape "$region")
  esc_br=$(sql_escape "$bridge")
  esc_gw=$(sql_escape "$gw")

  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 >/dev/null <<SQL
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
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO public.infra_ip_pool (id, public_ipv4, tunnel_private_ip, cidr_prefix, gateway, bridge, region, status, notes, created_at, updated_at)
      VALUES ('ovhip_' || substr(md5('${esc_pub}' || '${esc_priv}'), 1, 12), '${esc_pub}', '${esc_priv}', ${prefix}, '${esc_gw}', '${esc_br}', '${esc_reg}', 'free', 'Added via sparrowx-ovh-ip', NOW(), NOW())
      ON CONFLICT (public_ipv4) DO UPDATE SET
        tunnel_private_ip = EXCLUDED.tunnel_private_ip,
        region = EXCLUDED.region,
        updated_at = NOW();
SQL
    echo -e "${GREEN}[OK]${NC} Saved ${BOLD}${pub_ip} <-> ${priv_ip}${NC} in PostgreSQL IP Pool (${region})."
  fi

  local app_port="${APP_HOST_PORT:-3000}"
  local admin_key="${SPARROWX_ADMIN_API_KEY:-}"
  if command -v curl >/dev/null 2>&1 && [[ -n "$admin_key" ]]; then
    local api_res
    api_res=$(curl -fsS -m 8 -X POST "http://127.0.0.1:${app_port}/api/infra/ip-pool" \
      -H "Content-Type: application/json" \
      -H "x-sparrowx-admin-key: ${admin_key}" \
      -d "{\"action\":\"retry_queued\"}" 2>/dev/null || true)
    if [[ -n "$api_res" ]]; then
      echo -e "${CYAN}[INFO]${NC} Auto-deploy trigger response: ${api_res:0:220}"
    fi
  else
    echo -e "${YELLOW}[TIP]${NC} Open Admin -> Infra Setup or re-trigger orders to drain any queued VMs."
  fi
}

cmd_add() {
  local pub_ip="${1:-}"
  local priv_ip="${2:-}"
  local wan_iface="${3:-$(detect_wan_iface)}"
  local wg_iface="${4:-}"
  local region="${5:-in-mum}"
  resolve_region_network "$region"
  if [[ -z "$wg_iface" ]]; then
    if command -v ip >/dev/null 2>&1 && ip link show "${RESOLVED_WG}" >/dev/null 2>&1; then
      wg_iface="${RESOLVED_WG}"
    else
      wg_iface="$(detect_wg_iface)"
    fi
  fi
  region="${RESOLVED_REGION}"

  if ! is_ipv4 "$pub_ip" || ! is_ipv4 "$priv_ip"; then
    echo -e "${RED}Usage: sparrowx-ovh-ip add <OVH_PUBLIC_IP> <TUNNEL_PRIVATE_IP> [WAN_IFACE] [WG_IFACE] [REGION]${NC}" >&2
    exit 1
  fi

  enable_ip_forwarding

  if ! ip -4 addr show dev "$wan_iface" 2>/dev/null | grep -q " ${pub_ip}/"; then
    ip addr add "${pub_ip}/32" dev "$wan_iface" 2>/dev/null || true
    echo -e "${GREEN}[OK]${NC} Bound ${pub_ip}/32 onto ${wan_iface}"
  fi

  iptables -t nat -C PREROUTING -i "$wan_iface" -d "$pub_ip" -j DNAT --to-destination "$priv_ip" 2>/dev/null || \
    iptables -t nat -A PREROUTING -i "$wan_iface" -d "$pub_ip" -j DNAT --to-destination "$priv_ip"
  iptables -t nat -C POSTROUTING -s "$priv_ip" -o "$wan_iface" -j SNAT --to-source "$pub_ip" 2>/dev/null || \
    iptables -t nat -A POSTROUTING -s "$priv_ip" -o "$wan_iface" -j SNAT --to-source "$pub_ip"
  iptables -C FORWARD -i "$wan_iface" -o "$wg_iface" -d "$priv_ip" -j ACCEPT 2>/dev/null || \
    iptables -A FORWARD -i "$wan_iface" -o "$wg_iface" -d "$priv_ip" -j ACCEPT
  iptables -C FORWARD -i "$wg_iface" -o "$wan_iface" -s "$priv_ip" -j ACCEPT 2>/dev/null || \
    iptables -A FORWARD -i "$wg_iface" -o "$wan_iface" -s "$priv_ip" -j ACCEPT

  if command -v wg >/dev/null 2>&1 && wg show "$wg_iface" >/dev/null 2>&1; then
    local first_peer cur_allowed
    first_peer=$(wg show "$wg_iface" peers 2>/dev/null | head -n 1 || true)
    if [[ -n "$first_peer" ]]; then
      cur_allowed=$(wg show "$wg_iface" allowed-ips 2>/dev/null | awk -v p="$first_peer" '$1==p{$1=""; gsub(/^ +/, ""); gsub(/ /, ","); print}' || true)
      if [[ ",${cur_allowed}," != *",${priv_ip}/32,"* ]]; then
        local new_allowed="${cur_allowed:+${cur_allowed},}${priv_ip}/32"
        wg set "$wg_iface" peer "$first_peer" allowed-ips "$new_allowed" 2>/dev/null || true
        echo -e "${GREEN}[OK]${NC} Added ${priv_ip}/32 to WireGuard (${wg_iface}) AllowedIPs"
      fi
    fi
  fi

  persist_iptables
  echo -e "${GREEN}[OK]${NC} 1:1 NAT rules active: ${BOLD}${pub_ip} <-> ${priv_ip}${NC} (${wan_iface} <-> ${wg_iface})"

  register_ip_in_pool "$pub_ip" "$priv_ip" "$region"
}

cmd_remove() {
  local pub_ip="${1:-}"
  local priv_ip="${2:-}"
  local wan_iface="${3:-$(detect_wan_iface)}"
  local wg_iface="${4:-$(detect_wg_iface)}"

  if ! is_ipv4 "$pub_ip" || ! is_ipv4 "$priv_ip"; then
    echo "Usage: sparrowx-ovh-ip remove <OVH_PUBLIC_IP> <TUNNEL_PRIVATE_IP> [WAN_IFACE] [WG_IFACE]" >&2
    exit 1
  fi

  iptables -t nat -D PREROUTING -i "$wan_iface" -d "$pub_ip" -j DNAT --to-destination "$priv_ip" 2>/dev/null || true
  iptables -t nat -D POSTROUTING -s "$priv_ip" -o "$wan_iface" -j SNAT --to-source "$pub_ip" 2>/dev/null || true
  iptables -D FORWARD -i "$wan_iface" -o "$wg_iface" -d "$priv_ip" -j ACCEPT 2>/dev/null || true
  iptables -D FORWARD -i "$wg_iface" -o "$wan_iface" -s "$priv_ip" -j ACCEPT 2>/dev/null || true
  ip addr del "${pub_ip}/32" dev "$wan_iface" 2>/dev/null || true
  persist_iptables
  echo -e "${YELLOW}[OK]${NC} Removed 1:1 NAT mapping ${pub_ip} <-> ${priv_ip}"
}

cmd_list() {
  echo -e "${CYAN}${BOLD}=== Active 1:1 NAT Rules (PREROUTING / POSTROUTING) ===${NC}"
  iptables -t nat -L PREROUTING -n --line-numbers 2>/dev/null | grep -E "DNAT|num" || true
  iptables -t nat -L POSTROUTING -n --line-numbers 2>/dev/null | grep -E "SNAT|num" || true
  echo ""
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    echo -e "${CYAN}${BOLD}=== PostgreSQL OVH IP Pool (public.infra_ip_pool) ===${NC}"
    docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_DB" -c \
      "SELECT public_ipv4, tunnel_private_ip, region, status, assigned_vmid, assigned_owner_email FROM public.infra_ip_pool ORDER BY status ASC, created_at ASC;" 2>/dev/null || true
  fi
}

interactive_menu() {
  while true; do
    echo ""
    echo -e "${CYAN}${BOLD}=== SparrowX OVH 1:1 Tunnel NAT & IP Pool Manager ===${NC}"
    echo "  1) Add 1:1 OVH Public IPv4 <-> Tunnel IP & auto-deploy queued VMs"
    echo "  2) List active 1:1 NAT rules & IP Pool"
    echo "  3) Remove 1:1 NAT rule"
    echo "  0) Exit"
    read -r -p "Choose [0-3]: " opt
    case "$opt" in
      1)
        read -r -p "OVH Public Failover IPv4: " pub_ip
        read -r -p "Proxmox Tunnel Private IPv4 (e.g. 10.10.10.20): " priv_ip
        read -r -p "Region [sg-sin]: " reg
        cmd_add "$pub_ip" "$priv_ip" "$(detect_wan_iface)" "$(detect_wg_iface)" "${reg:-sg-sin}"
        ;;
      2)
        cmd_list
        ;;
      3)
        read -r -p "OVH Public IPv4 to remove: " pub_ip
        read -r -p "Tunnel Private IPv4 to remove: " priv_ip
        cmd_remove "$pub_ip" "$priv_ip"
        ;;
      0|q|exit)
        exit 0
        ;;
      *)
        echo "Invalid option."
        ;;
    esac
  done
}

load_env
case "${1:-}" in
  ""|menu) interactive_menu ;;
  add) shift; cmd_add "$@" ;;
  remove|del|rm) shift; cmd_remove "$@" ;;
  list|ls|status) cmd_list ;;
  -h|--help|help) sed -n '2,9p' "$0" ;;
  *) echo "Unknown command: $1" >&2; exit 1 ;;
esac
