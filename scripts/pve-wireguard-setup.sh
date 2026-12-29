#!/usr/bin/env bash
# ==============================================================================
# SparrowX Proxmox VE (PVE) WireGuard Client + Bridge + API Token Setup
# ==============================================================================
# Run this directly on the Proxmox VE host shell (either generated with pre-filled
# keys from scripts/ovh-proxmox-setup.sh OR standalone with prompts / flags).
# Connects Proxmox to the OVH VPS WireGuard Hub so:
#   1. SparrowX on OVH reaches Proxmox API securely at https://<WG_NET>.2:8006
#   2. You can access Proxmox Web UI over the Internet at https://<OVH_IP>:8006
#   3. Client VMs on vmbr1 (<VM_NET>.0/24) route 1:1 NAT traffic via OVH wg0
# ==============================================================================
set -Eeuo pipefail

NON_INTERACTIVE="${NON_INTERACTIVE:-false}"
FORCE_RECONFIG="${FORCE_RECONFIG:-false}"
CREATE_TEMPLATE="${CREATE_TEMPLATE:-false}"
SSH_CLOUDINIT_ONLY="${SSH_CLOUDINIT_ONLY:-false}"
OVH_PUB_IP="${OVH_PUB_IP:-}"
OVH_PUB_KEY="${OVH_PUB_KEY:-}"
PVE_PRIV_KEY="${PVE_PRIV_KEY:-}"
WG_PORT="${WG_PORT:-51820}"
WG_NET="${WG_NET:-10.99.0}"
VM_NET="${VM_NET:-10.10.10}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --non-interactive|-y|--yes) NON_INTERACTIVE="true" ;;
    --force) FORCE_RECONFIG="true" ;;
    --create-template) CREATE_TEMPLATE="true" ;;
    --ssh-cloudinit-only) SSH_CLOUDINIT_ONLY="true" ;;
    --ovh-ip) OVH_PUB_IP="${2:-}"; shift ;;
    --ovh-ip=*) OVH_PUB_IP="${1#*=}" ;;
    --ovh-pubkey) OVH_PUB_KEY="${2:-}"; shift ;;
    --ovh-pubkey=*) OVH_PUB_KEY="${1#*=}" ;;
    --pve-privkey) PVE_PRIV_KEY="${2:-}"; shift ;;
    --pve-privkey=*) PVE_PRIV_KEY="${1#*=}" ;;
    --wg-port) WG_PORT="${2:-51820}"; shift ;;
    --wg-port=*) WG_PORT="${1#*=}" ;;
    --wg-net) WG_NET="${2:-10.99.0}"; shift ;;
    --wg-net=*) WG_NET="${1#*=}" ;;
    --vm-net) VM_NET="${2:-10.10.10}"; shift ;;
    --vm-net=*) VM_NET="${1#*=}" ;;
    --help|-h)
      cat <<'HELP'
SparrowX Proxmox VE WireGuard & Internet Access Setup

Usage:
  bash pve-wireguard-setup.sh [options]

Options:
  --ovh-ip <IP>         OVH VPS public IPv4 endpoint
  --ovh-pubkey <KEY>    OVH WireGuard public key
  --pve-privkey <KEY>   Proxmox WireGuard private key (generated if omitted)
  --wg-port <PORT>      WireGuard UDP port on OVH (default: 51820)
  --wg-net <PREFIX>     WireGuard /24 prefix (default: 10.99.0)
  --vm-net <PREFIX>     Proxmox vmbr1 /24 prefix (default: 10.10.10)
  --create-template     Also download & build Ubuntu 24.04 Cloud-Init template (9017)
  --ssh-cloudinit-only  Install only the secure per-VM SSH Cloud-Init snippet, then exit
  --force               Reconfigure WireGuard even if already healthy
  --non-interactive     Do not prompt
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
  echo "[ERROR] Run as root on the Proxmox VE host." >&2
  exit 1
fi

install_ssh_cloudinit_snippet() {
  if ! command -v pvesm >/dev/null 2>&1 || ! command -v pveversion >/dev/null 2>&1; then
    echo "[ERROR] This command must run on a Proxmox VE host." >&2
    return 1
  fi

  mkdir -p /var/lib/vz/snippets
  cat <<'EOF_SNIPPET' > /var/lib/vz/snippets/sparrowx-ssh.yaml
#cloud-config
package_update: true
disable_root: false
ssh_pwauth: true
ssh_deletekeys: true
ssh_genkeytypes:
  - ed25519
  - ecdsa
  - rsa
packages:
  - openssh-server
  - qemu-guest-agent
write_files:
  - path: /etc/ssh/sshd_config.d/00-sparrowx-ssh.conf
    owner: root:root
    permissions: '0644'
    content: |
      PermitRootLogin yes
      PasswordAuthentication yes
      PubkeyAuthentication yes
      KbdInteractiveAuthentication yes
      UseDNS no
  - path: /etc/sysctl.d/99-sparrowx-lowlatency.conf
    owner: root:root
    permissions: '0644'
    content: |
      net.core.default_qdisc = fq
      net.ipv4.tcp_congestion_control = bbr
      net.ipv4.tcp_fastopen = 3
      net.ipv4.tcp_slow_start_after_idle = 0
      net.ipv4.tcp_notsent_lowat = 16384
      net.ipv4.tcp_mtu_probing = 1
      net.core.rmem_max = 16777216
      net.core.wmem_max = 16777216
      net.ipv4.tcp_rmem = 4096 87380 16777216
      net.ipv4.tcp_wmem = 4096 65536 16777216
      vm.swappiness = 10
      vm.dirty_ratio = 10
      vm.dirty_background_ratio = 3
      fs.file-max = 524288
runcmd:
  - [bash, -lc, "for f in /etc/ssh/sshd_config.d/50-cloud-init.conf /etc/ssh/sshd_config.d/60-cloudimg-settings.conf; do [ -f \"$f\" ] && sed -i -E 's/^#?[[:space:]]*PasswordAuthentication[[:space:]]+no/PasswordAuthentication yes/i; s/^#?[[:space:]]*PermitRootLogin[[:space:]]+(no|prohibit-password|without-password)/PermitRootLogin yes/i' \"$f\" 2>/dev/null || true; done"]
  - [bash, -lc, "passwd -u root 2>/dev/null || true; ssh-keygen -A 2>/dev/null || true"]
  - [bash, -lc, "NIC=$(ip -o link show | awk -F': ' '$2 !~ /^(lo|docker|veth|br-|tun|wg)/ {print $2; exit}'); [ -n \"$NIC\" ] && ip link set dev \"$NIC\" mtu 1380 2>/dev/null || true"]
  - [bash, -lc, "if command -v systemctl >/dev/null 2>&1; then if systemctl list-unit-files 2>/dev/null | grep -q '^ssh\\.socket'; then systemctl enable --now ssh.socket 2>/dev/null || true; systemctl restart ssh.socket 2>/dev/null || true; fi; systemctl enable --now ssh 2>/dev/null || systemctl enable --now sshd 2>/dev/null || true; systemctl restart ssh 2>/dev/null || systemctl restart sshd 2>/dev/null || true; systemctl enable --now qemu-guest-agent 2>/dev/null || true; elif command -v rc-service >/dev/null 2>&1; then rc-update add sshd default 2>/dev/null || true; rc-service sshd restart 2>/dev/null || true; else service ssh restart 2>/dev/null || service sshd restart 2>/dev/null || true; fi"]
  - [bash, -lc, "modprobe tcp_bbr 2>/dev/null || true; modprobe sch_fq 2>/dev/null || true; sysctl --system >/dev/null 2>&1 || true"]
EOF_SNIPPET
  chmod 0644 /var/lib/vz/snippets/sparrowx-ssh.yaml
  pvesm set local --content backup,iso,vztmpl,snippets >/dev/null
  echo "[OK] Installed /var/lib/vz/snippets/sparrowx-ssh.yaml. New Cloud-Init clones will regenerate unique SSH host keys and enable SSH."
}

if [ "${SSH_CLOUDINIT_ONLY}" = "true" ]; then
  install_ssh_cloudinit_snippet
  exit $?
fi

if [ "${FORCE_RECONFIG}" != "true" ] && [ -f /etc/wireguard/wg0.conf ] && command -v wg >/dev/null 2>&1 && ip link show wg0 >/dev/null 2>&1 && wg show wg0 >/dev/null 2>&1; then
  _pve_wg_net="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' | sed -E 's/\.[0-9]+(\/[0-9]+)?$//' || true)"
  [ -z "${_pve_wg_net}" ] && _pve_wg_net="10.99.0"
  _pve_wg_hs="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>0) c++} END{print c+0}' || echo 0)"
  if [ "${_pve_wg_hs:-0}" -gt 0 ] && ping -c 1 -W 2 "${_pve_wg_net}.1" >/dev/null 2>&1; then
    echo "[OK] Proxmox WireGuard wg0 is already configured and healthy (live handshake + OVH ${_pve_wg_net}.1 reachable) — skipping WireGuard installation (pass --force to reconfigure)."
    if systemctl list-unit-files 2>/dev/null | grep -q '^sparrowx-pve-wg-heal\.timer'; then
      systemctl enable --now sparrowx-pve-wg-heal.timer >/dev/null 2>&1 || true
    fi
    exit 0
  fi
fi

if [ "${NON_INTERACTIVE}" != "true" ] && [ -t 0 ]; then
  if [ -z "${OVH_PUB_IP}" ]; then
    read -r -p "OVH VPS Public IPv4: " OVH_PUB_IP
  fi
  if [ -z "${OVH_PUB_KEY}" ]; then
    read -r -p "OVH WireGuard Public Key: " OVH_PUB_KEY
  fi
  if [ -z "${PVE_PRIV_KEY}" ]; then
    read -r -p "Proxmox WireGuard Private Key (blank to auto-generate): " PVE_PRIV_KEY
  fi
  read -r -p "WireGuard UDP Port [${WG_PORT}]: " _in_port
  WG_PORT="${_in_port:-${WG_PORT}}"
  read -r -p "WireGuard Tunnel /24 Prefix [${WG_NET}]: " _in_wg_net
  WG_NET="${_in_wg_net:-${WG_NET}}"
  read -r -p "Proxmox vmbr1 /24 Prefix [${VM_NET}]: " _in_vm_net
  VM_NET="${_in_vm_net:-${VM_NET}}"
fi

if [ -z "${OVH_PUB_IP}" ] || [ -z "${OVH_PUB_KEY}" ]; then
  echo "[ERROR] --ovh-ip and --ovh-pubkey are required. Generate this script automatically via scripts/ovh-proxmox-setup.sh on OVH." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
if ! command -v wg >/dev/null 2>&1 || ! command -v wg-quick >/dev/null 2>&1 || ! command -v iptables >/dev/null 2>&1; then
  apt-get update -qq || true
  apt-get install -y --no-install-recommends wireguard-tools curl openssl iptables
fi

modprobe wireguard 2>/dev/null || true

for req_bin in wg wg-quick iptables; do
  if ! command -v "${req_bin}" >/dev/null 2>&1; then
    echo "[ERROR] Required command '${req_bin}' is missing. Install 'wireguard-tools' and 'iptables'." >&2
    exit 1
  fi
done
IPT="$(command -v iptables)"

mkdir -p /etc/wireguard
chmod 700 /etc/wireguard

if [ -z "${PVE_PRIV_KEY}" ]; then
  if [ ! -f /etc/wireguard/pve_private.key ]; then
    wg genkey | tee /etc/wireguard/pve_private.key | wg pubkey > /etc/wireguard/pve_public.key
    chmod 600 /etc/wireguard/pve_private.key
  fi
  PVE_PRIV_KEY="$(cat /etc/wireguard/pve_private.key)"
fi
PVE_PUB_KEY="$(printf '%s' "${PVE_PRIV_KEY}" | wg pubkey 2>/dev/null || cat /etc/wireguard/pve_public.key 2>/dev/null || true)"

cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-sparrowx-pve.conf
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
net.ipv4.conf.wg0.rp_filter=0
EOF_SYSCTL
sysctl --system >/dev/null 2>&1 || sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true

grep -qE '(^|[[:space:]])clientvps$' /etc/iproute2/rt_tables 2>/dev/null || echo "200 clientvps" >> /etc/iproute2/rt_tables

cat <<EOF_WG > /etc/wireguard/wg0.conf
[Interface]
Address = ${WG_NET}.2/24
PrivateKey = ${PVE_PRIV_KEY}
MTU = 1380
Table = off
PostUp = sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true; ip route replace ${WG_NET}.0/24 dev wg0; ip route replace default dev wg0 table clientvps; ip rule del from ${VM_NET}.0/24 table clientvps 2>/dev/null || true; ip rule add from ${VM_NET}.0/24 table clientvps; ${IPT} -C INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || ${IPT} -I INPUT 1 -i wg0 -p tcp --dport 8006 -j ACCEPT; ${IPT} -C INPUT -i wg0 -p tcp --dport 22 -j ACCEPT 2>/dev/null || ${IPT} -I INPUT 1 -i wg0 -p tcp --dport 22 -j ACCEPT; ${IPT} -t mangle -C FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || ${IPT} -t mangle -A FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu; ${IPT} -t mangle -C FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || ${IPT} -t mangle -A FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
PostDown = ip rule del from ${VM_NET}.0/24 table clientvps 2>/dev/null || true; ${IPT} -D INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT 2>/dev/null || true; ${IPT} -D INPUT -i wg0 -p tcp --dport 22 -j ACCEPT 2>/dev/null || true; ${IPT} -t mangle -D FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || true; ${IPT} -t mangle -D FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || true

[Peer]
PublicKey = ${OVH_PUB_KEY}
Endpoint = ${OVH_PUB_IP}:${WG_PORT}
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25
EOF_WG
chmod 600 /etc/wireguard/wg0.conf

if ! grep -q "iface vmbr1" /etc/network/interfaces 2>/dev/null; then
  cat <<EOF_NET >> /etc/network/interfaces

auto vmbr1
iface vmbr1 inet static
    address ${VM_NET}.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
EOF_NET
  ifreload -a >/dev/null 2>&1 || systemctl restart networking >/dev/null 2>&1 || true
fi

for legacy_svc in sparrowx-spa-heal.service sparrowx-tcp-tunnel.service proxmox-public-tunnel.service; do
  if systemctl list-unit-files 2>/dev/null | grep -q "^${legacy_svc}"; then
    systemctl disable --now "${legacy_svc}" >/dev/null 2>&1 || true
  fi
done

wg-quick down wg0 >/dev/null 2>&1 || ip link delete dev wg0 >/dev/null 2>&1 || true
systemctl enable wg-quick@wg0 >/dev/null 2>&1 || true
if ! systemctl restart wg-quick@wg0; then
  journalctl -u wg-quick@wg0 -n 20 --no-pager || true
  wg-quick up wg0 || true
fi

if ! ip link show wg0 >/dev/null 2>&1 || ! wg show wg0 >/dev/null 2>&1; then
  echo "[ERROR] WireGuard wg0 failed to come up on Proxmox host." >&2
  exit 1
fi

if systemctl list-unit-files 2>/dev/null | grep -q '^pveproxy.service'; then
  systemctl enable pveproxy >/dev/null 2>&1 || true
  systemctl restart pveproxy >/dev/null 2>&1 || true
fi

mkdir -p /usr/local/sbin /usr/local/bin /etc/systemd/system 2>/dev/null || true
cat <<'EOF_PVE_HEAL' > /usr/local/sbin/sparrowx-pve-wg-heal.sh
#!/usr/bin/env bash
set -u
LOG_FILE="/var/log/sparrowx-pve-wg-heal.log"
COOLDOWN_FILE="/tmp/sparrowx-pve-wg-restart.ts"
COOLDOWN_SEC=180
log_msg() {
  local line="[$(date '+%Y-%m-%d %H:%M:%S')] [$1] ${*:2}"
  echo "${line}"
  echo "${line}" >> "${LOG_FILE}" 2>/dev/null || true
}
if [ -f "${LOG_FILE}" ] && [ "$(stat -c%s "${LOG_FILE}" 2>/dev/null || echo 0)" -gt 2097152 ]; then
  tail -n 500 "${LOG_FILE}" > "${LOG_FILE}.tmp" 2>/dev/null && mv -f "${LOG_FILE}.tmp" "${LOG_FILE}" 2>/dev/null || true
fi
HEAL_LOCK="/var/run/sparrowx-pve-wg-heal.lock"
[ -w /var/run ] || HEAL_LOCK="/tmp/sparrowx-pve-wg-heal.lock"
if command -v flock >/dev/null 2>&1; then
  exec 7>"${HEAL_LOCK}"
  flock -n 7 || exit 0
fi
for legacy_svc in sparrowx-spa-heal.service sparrowx-tcp-tunnel.service proxmox-public-tunnel.service; do
  systemctl list-unit-files 2>/dev/null | grep -q "^${legacy_svc}" && systemctl disable --now "${legacy_svc}" >/dev/null 2>&1 || true
done
sysctl -w net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.conf.wg0.rp_filter=0 >/dev/null 2>&1 || true
if systemctl list-unit-files 2>/dev/null | grep -q '^pvedaemon.service'; then
  systemctl is-active --quiet pvedaemon || systemctl restart pvedaemon >/dev/null 2>&1 || true
fi
if systemctl list-unit-files 2>/dev/null | grep -q '^pveproxy.service'; then
  if ! systemctl is-active --quiet pveproxy || { command -v curl >/dev/null 2>&1 && ! curl -sk --max-time 4 "https://127.0.0.1:8006/" >/dev/null 2>&1; }; then
    log_msg "HEAL" "Restarting unhealthy pveproxy"
    systemctl restart pveproxy >/dev/null 2>&1 || true
  fi
fi
if [ -d /etc/wireguard ] && ip link show wg-in >/dev/null 2>&1; then
  sysctl -w net.ipv4.conf.wg-in.rp_filter=0 >/dev/null 2>&1 || true
  iptables -w -t mangle -C FORWARD -o wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
    iptables -w -t mangle -A FORWARD -o wg-in -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
  if ip rule show 2>/dev/null | grep -q "from 10\.10\.20\.0/24" && ip link show vmbr2 >/dev/null 2>&1; then
    if ! ip -4 addr show dev vmbr2 2>/dev/null | grep -qE "[[:space:]]10\.10\.20\.1/24"; then
      log_msg "HEAL" "Proxmox vmbr2 missing 10.10.20.1/24 (detected drift) — restoring gateway 10.10.20.1/24"
      ip addr replace 10.10.20.1/24 dev vmbr2 >/dev/null 2>&1 || true
      ip link set dev vmbr2 up >/dev/null 2>&1 || true
    fi
  fi
fi
[ -f /etc/wireguard/wg0.conf ] || exit 0
WG_NET="10.99.0"
VM_NET="10.10.10"
addr_line="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || true)"
[[ "${addr_line}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]] && WG_NET="${BASH_REMATCH[1]}"
rule_line="$(grep -oE 'from[[:space:]]+[0-9]+\.[0-9]+\.[0-9]+\.0/24' /etc/wireguard/wg0.conf 2>/dev/null | head -n1 || true)"
[[ "${rule_line}" =~ ([0-9]+\.[0-9]+\.[0-9]+)\.0/24 ]] && VM_NET="${BASH_REMATCH[1]}"
OVH_PUB_KEY="$(awk -F= '/^[[:space:]]*PublicKey[[:space:]]*=/{sub(/^[^=]*=/,""); print; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || true)"
OVH_ENDPOINT="$(awk -F= '/^[[:space:]]*Endpoint[[:space:]]*=/{sub(/^[^=]*=/,""); print; exit}' /etc/wireguard/wg0.conf 2>/dev/null | tr -d '[:space:]' || true)"
if ! ip link show wg0 >/dev/null 2>&1 || ! wg show wg0 >/dev/null 2>&1; then
  log_msg "HEAL" "WireGuard wg0 down — bringing up wg-quick@wg0"
  systemctl restart wg-quick@wg0 >/dev/null 2>&1 || wg-quick up wg0 >/dev/null 2>&1 || true
fi
ip link show vmbr1 >/dev/null 2>&1 && ip link set dev vmbr1 up >/dev/null 2>&1 || true
ip route replace "${WG_NET}.0/24" dev wg0 >/dev/null 2>&1 || true
ip route replace default dev wg0 table clientvps >/dev/null 2>&1 || true
if ! ip rule show 2>/dev/null | grep -qE "from ${VM_NET}\.0/24.*lookup clientvps"; then
  ip rule del from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
  ip rule add from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
fi
iptables -w -C INPUT -i wg0 -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || iptables -w -I INPUT 1 -i wg0 -p tcp --dport 8006 -j ACCEPT >/dev/null 2>&1 || true
iptables -w -C INPUT -i wg0 -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || iptables -w -I INPUT 1 -i wg0 -p tcp --dport 22 -j ACCEPT >/dev/null 2>&1 || true
now_ts="$(date +%s)"
latest_hs="$(wg show wg0 latest-handshakes 2>/dev/null | awk '{if($2>m) m=$2} END{print m+0}' || echo 0)"
hs_age=$(( latest_hs > 0 ? now_ts - latest_hs : 999999 ))
if ! ping -c 2 -W 2 "${WG_NET}.1" >/dev/null 2>&1 || [ "${hs_age}" -gt 150 ]; then
  if [ -n "${OVH_PUB_KEY}" ] && [ -n "${OVH_ENDPOINT}" ]; then
    wg set wg0 peer "${OVH_PUB_KEY}" endpoint "${OVH_ENDPOINT}" persistent-keepalive 25 >/dev/null 2>&1 || true
    sleep 2
  fi
  if ! ping -c 2 -W 2 "${WG_NET}.1" >/dev/null 2>&1; then
    last_restart="$(cat "${COOLDOWN_FILE}" 2>/dev/null || echo 0)"
    if [ $((now_ts - ${last_restart:-0})) -ge "${COOLDOWN_SEC}" ]; then
      printf '%s\n' "${now_ts}" > "${COOLDOWN_FILE}" 2>/dev/null || true
      log_msg "HEAL" "OVH peer ${WG_NET}.1 unreachable (hs_age=${hs_age}s) — restarting wg-quick@wg0"
      wg-quick down wg0 >/dev/null 2>&1 || ip link delete dev wg0 >/dev/null 2>&1 || true
      systemctl restart wg-quick@wg0 >/dev/null 2>&1 || wg-quick up wg0 >/dev/null 2>&1 || true
      ip route replace "${WG_NET}.0/24" dev wg0 >/dev/null 2>&1 || true
      ip route replace default dev wg0 table clientvps >/dev/null 2>&1 || true
      ip rule del from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
      ip rule add from "${VM_NET}.0/24" table clientvps >/dev/null 2>&1 || true
    fi
  fi
fi
EOF_PVE_HEAL
chmod +x /usr/local/sbin/sparrowx-pve-wg-heal.sh
ln -sf /usr/local/sbin/sparrowx-pve-wg-heal.sh /usr/local/bin/sparrowx-pve-wg-heal 2>/dev/null || true
cat <<'EOF_PVE_SVC' > /etc/systemd/system/sparrowx-pve-wg-heal.service
[Unit]
Description=SparrowX Proxmox VE 24/7 WireGuard, Routing & PVEProxy Self-Healer
After=network-online.target wg-quick@wg0.service pveproxy.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash /usr/local/sbin/sparrowx-pve-wg-heal.sh
Nice=10
EOF_PVE_SVC
cat <<'EOF_PVE_TMR' > /etc/systemd/system/sparrowx-pve-wg-heal.timer
[Unit]
Description=Run SparrowX Proxmox WireGuard & PVEProxy Self-Healer every 60 seconds

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s
Unit=sparrowx-pve-wg-heal.service

[Install]
WantedBy=timers.target
EOF_PVE_TMR
systemctl daemon-reload >/dev/null 2>&1 || true
systemctl enable --now sparrowx-pve-wg-heal.timer >/dev/null 2>&1 || true

TOKEN_ID="dashboard@pve!webapp-$(date +%s)"
TOKEN_SECRET=""
if command -v pveum >/dev/null 2>&1; then
  PVE_CLOUD_PRIVS="Sys.Audit Sys.Console Sys.Modify VM.Allocate VM.Audit VM.Backup VM.Clone VM.Config.CDROM VM.Config.CPU VM.Config.Cloudinit VM.Config.Disk VM.Config.HWType VM.Config.Memory VM.Config.Network VM.Config.Options VM.Console VM.Monitor VM.PowerMgmt VM.Snapshot VM.Snapshot.Rollback Datastore.Allocate Datastore.AllocateSpace Datastore.AllocateTemplate Datastore.Audit SDN.Use"
  pveum user add dashboard@pve >/dev/null 2>&1 || true
  pveum role modify CloudControl -privs "${PVE_CLOUD_PRIVS}" >/dev/null 2>&1 || pveum role add CloudControl -privs "${PVE_CLOUD_PRIVS}" >/dev/null 2>&1 || true
  pveum aclmod / -user dashboard@pve -role CloudControl >/dev/null 2>&1 || true
  pveum aclmod / -user dashboard@pve -role PVEVMAdmin >/dev/null 2>&1 || true
  pveum aclmod / -user dashboard@pve -role PVEDatastoreAdmin >/dev/null 2>&1 || true
  pveum aclmod / -user dashboard@pve -role PVEAuditor >/dev/null 2>&1 || true
  TOKEN_OUT="$(pveum user token add dashboard@pve "${TOKEN_ID##*!}" --privsep 0 --output-format json 2>/dev/null || pveum user token add dashboard@pve "${TOKEN_ID##*!}" --privsep 0 2>/dev/null || true)"
  TOKEN_SECRET="$(printf '%s' "${TOKEN_OUT}" | grep -oE '"value"[[:space:]]*:[[:space:]]*"[^"]+"' | sed -E 's/.*"value"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/' || true)"
  if [ -z "${TOKEN_SECRET}" ]; then
    TOKEN_SECRET="$(printf '%s' "${TOKEN_OUT}" | awk '/value/{print $NF}' | tr -d '|│ ' || true)"
  fi
fi

TLS_FP="$(echo | openssl s_client -connect 127.0.0.1:8006 2>/dev/null | openssl x509 -noout -fingerprint -sha256 2>/dev/null | sed 's/^.*=//' || true)"

install_ssh_cloudinit_snippet

if [ "${CREATE_TEMPLATE}" = "true" ] && command -v qm >/dev/null 2>&1; then
  if ! qm status 9001 >/dev/null 2>&1; then
    wget -qO /tmp/ubuntu24.img https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
    qm create 9001 --name ubuntu-24-04 --memory 2048 --cores 2 --net0 virtio,bridge=vmbr1
    qm importdisk 9001 /tmp/ubuntu24.img local-lvm
    qm set 9001 --scsihw virtio-scsi-pci --scsi0 local-lvm:vm-9001-disk-0 --boot c --bootdisk scsi0 --ide2 local-lvm:cloudinit --serial0 socket --vga serial0 --agent enabled=1 --cicustom "vendor=local:snippets/sparrowx-ssh.yaml"
    qm template 9001
    rm -f /tmp/ubuntu24.img
  fi
fi

echo ""
echo "============================================================================"
echo " SparrowX Proxmox VE WireGuard & Internet Access Ready"
echo "============================================================================"
echo " Proxmox Node Name       : $(hostname -s 2>/dev/null || echo spa)"
echo " Proxmox WG Public Key   : ${PVE_PUB_KEY}"
echo " Internet Web UI / API   : https://${OVH_PUB_IP}:8006"
echo " Tunnel API (for OVH)    : https://${WG_NET}.2:8006"
echo " PVE 24/7 Watchdog Timer : $(systemctl is-active sparrowx-pve-wg-heal.timer 2>/dev/null || echo enabled)"
echo " PROXMOX_TLS_FINGERPRINT : ${TLS_FP:-unavailable}"
echo " PROXMOX_TOKEN_ID        : ${TOKEN_ID}"
if [ -n "${TOKEN_SECRET}" ]; then
  echo " PROXMOX_TOKEN_SECRET    : ${TOKEN_SECRET}"
else
  echo " PROXMOX_TOKEN_SECRET    : (run: pveum user token add dashboard@pve webapp --privsep 0)"
fi
echo "============================================================================"
wg show || true
