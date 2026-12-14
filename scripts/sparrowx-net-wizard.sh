#!/usr/bin/env bash
# ==============================================================================
# SparrowX Ultra-Max Cloud Network & Proxmox IP-Pool Wizard
# Supports:
#   1) OVH Gateway Setup (WireGuard Hub + Dynamic 1-to-1 IP Pool Router)
#   2) Proxmox Node Setup (WireGuard Spoke + vmbr1 + Policy Routing + API Token)
#   3) Dynamic IP Pool CLI (/usr/local/bin/assign-client-ip.sh)
# ==============================================================================
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${GREEN}[+]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[x]${NC} $1"; exit 1; }

[[ $EUID -ne 0 ]] && err "Run this wizard as root (sudo bash $0)."

clear || true
echo -e "${CYAN}"
echo "=================================================================="
echo "   SPARROWX CLOUD INFRASTRUCTURE WIZARD (OVH <-> PROXMOX IP POOL)  "
echo "=================================================================="
echo -e "${NC}"
echo "Select the role of THIS server:"
echo "  1) OVH VPS Gateway (Public Hub + 1-to-1 Client IP Pool Manager)"
echo "  2) Proxmox Bare-Metal Node (Private Spoke + vmbr1 + API Token)"
echo "  3) Manage OVH Client IP Pool (Bind / Unbind / List Public IPs)"
echo ""
read -rp "Enter choice [1-3]: " ROLE

# ==============================================================================
# ROLE 1: OVH VPS GATEWAY SETUP
# ==============================================================================
setup_ovh_gateway() {
    WAN_IF=$(ip route show default | awk '/default/ {print $5; exit}')
    DEFAULT_PUB_IP=$(curl -s --max-time 5 ifconfig.me || hostname -I | awk '{print $1}')

    echo ""
    log "Detected Primary WAN Interface: ${WAN_IF}"
    read -rp "Confirm OVH Primary Public IP [${DEFAULT_PUB_IP}]: " OVH_PUB_IP
    OVH_PUB_IP=${OVH_PUB_IP:-$DEFAULT_PUB_IP}

    read -rp "WireGuard UDP Port [51820]: " WG_PORT
    WG_PORT=${WG_PORT:-51820}

    read -rp "WireGuard Tunnel Subnet [10.99.0]: " WG_NET
    WG_NET=${WG_NET:-10.99.0}

    read -rp "Proxmox Client VM Bridge Subnet [10.10.10]: " VM_NET
    VM_NET=${VM_NET:-10.10.10}

    read -rp "Optional: First Additional Public IP to pre-register (or press Enter to skip): " INITIAL_POOL_IP

    log "Installing WireGuard and persistent firewall packages..."
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq wireguard iptables-persistent netfilter-persistent curl jq

    log "Enabling kernel IPv4 packet forwarding..."
    cat <<EOF > /etc/sysctl.d/99-sparrowx-forward.conf
net.ipv4.ip_forward=1
net.ipv4.conf.all.rp_filter=0
net.ipv4.conf.default.rp_filter=0
EOF
    sysctl --system >/dev/null

    mkdir -p /etc/wireguard /etc/sparrowx
    chmod 700 /etc/wireguard

    if [[ ! -f /etc/wireguard/ovh_private.key ]]; then
        log "Generating new WireGuard keypairs for OVH and Proxmox..."
        wg genkey | tee /etc/wireguard/ovh_private.key | wg pubkey > /etc/wireguard/ovh_public.key
        wg genkey | tee /etc/wireguard/spa_private.key | wg pubkey > /etc/wireguard/spa_public.key
        chmod 600 /etc/wireguard/*.key
    else
        warn "Existing WireGuard keys found in /etc/wireguard — reusing them."
    fi

    OVH_PRIV=$(cat /etc/wireguard/ovh_private.key)
    OVH_PUB=$(cat /etc/wireguard/ovh_public.key)
    SPA_PRIV=$(cat /etc/wireguard/spa_private.key)
    SPA_PUB=$(cat /etc/wireguard/spa_public.key)

    log "Writing /etc/wireguard/wg0.conf..."
    cat <<EOF > /etc/wireguard/wg0.conf
[Interface]
Address = ${WG_NET}.1/24
ListenPort = ${WG_PORT}
PrivateKey = ${OVH_PRIV}

PostUp = iptables -C FORWARD -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT
PostUp = iptables -C FORWARD -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || iptables -A FORWARD -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT
PostDown = iptables -D FORWARD -i wg0 -o ${WAN_IF} -s ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || true
PostDown = iptables -D FORWARD -i ${WAN_IF} -o wg0 -d ${VM_NET}.0/24 -j ACCEPT 2>/dev/null || true

[Peer]
PublicKey = ${SPA_PUB}
AllowedIPs = ${WG_NET}.2/32, ${VM_NET}.0/24
EOF
    chmod 600 /etc/wireguard/wg0.conf

    log "Installing /usr/local/bin/assign-client-ip.sh for your dashboard backend..."
    touch /etc/sparrowx/ip-bindings.db
    cat <<'EOF' > /usr/local/bin/assign-client-ip.sh
#!/usr/bin/env bash
# Dynamic 1-to-1 Public IPv4 Binder for Client VPS VMs
# Usage:
#   assign-client-ip.sh bind <PUBLIC_IP> <VM_PRIVATE_IP>
#   assign-client-ip.sh unbind <PUBLIC_IP> <VM_PRIVATE_IP>
#   assign-client-ip.sh restore
#   assign-client-ip.sh list
set -euo pipefail

ACTION="${1:-}"
PUB_IP="${2:-}"
VM_IP="${3:-}"
DB_FILE="/etc/sparrowx/ip-bindings.db"
WAN_IF=$(ip route show default | awk '/default/ {print $5; exit}')

mkdir -p /etc/sparrowx
touch "$DB_FILE"

case "$ACTION" in
  bind)
    [[ -z "$PUB_IP" || -z "$VM_IP" ]] && { echo "Error: bind requires <PUBLIC_IP> <VM_PRIVATE_IP>"; exit 1; }
    ip addr add "${PUB_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
    iptables -t nat -C PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}" 2>/dev/null || \
      iptables -t nat -A PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}"
    iptables -t nat -C POSTROUTING -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}" 2>/dev/null || \
      iptables -t nat -I POSTROUTING 1 -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}"
    grep -v "^${PUB_IP} " "$DB_FILE" > "${DB_FILE}.tmp" || true
    echo "${PUB_IP} ${VM_IP}" >> "${DB_FILE}.tmp"
    mv "${DB_FILE}.tmp" "$DB_FILE"
    netfilter-persistent save >/dev/null 2>&1 || true
    echo "{\"status\":\"bound\",\"public_ip\":\"${PUB_IP}\",\"private_ip\":\"${VM_IP}\"}"
    ;;
  unbind)
    [[ -z "$PUB_IP" || -z "$VM_IP" ]] && { echo "Error: unbind requires <PUBLIC_IP> <VM_PRIVATE_IP>"; exit 1; }
    iptables -t nat -D PREROUTING -d "${PUB_IP}" -j DNAT --to-destination "${VM_IP}" 2>/dev/null || true
    iptables -t nat -D POSTROUTING -s "${VM_IP}" -o "${WAN_IF}" -j SNAT --to-source "${PUB_IP}" 2>/dev/null || true
    ip addr del "${PUB_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
    grep -v "^${PUB_IP} " "$DB_FILE" > "${DB_FILE}.tmp" || true
    mv "${DB_FILE}.tmp" "$DB_FILE"
    netfilter-persistent save >/dev/null 2>&1 || true
    echo "{\"status\":\"unbound\",\"public_ip\":\"${PUB_IP}\",\"private_ip\":\"${VM_IP}\"}"
    ;;
  restore)
    while read -r p_ip v_ip; do
      [[ -z "${p_ip:-}" || -z "${v_ip:-}" ]] && continue
      "$0" bind "$p_ip" "$v_ip" >/dev/null
    done < "$DB_FILE"
    echo "Restored all IP bindings."
    ;;
  list)
    cat "$DB_FILE"
    ;;
  *)
    echo "Usage: $0 {bind|unbind|restore|list} [PUBLIC_IP] [VM_PRIVATE_IP]"
    exit 1
    ;;
esac
EOF
    chmod +x /usr/local/bin/assign-client-ip.sh

    # Ensure Additional IPs re-attach cleanly after an OVH VPS reboot
    cat <<'EOF' > /etc/systemd/system/sparrowx-ip-restore.service
[Unit]
Description=Restore SparrowX Additional Public IP Bindings
After=network-online.target wg-quick@wg0.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/assign-client-ip.sh restore
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable sparrowx-ip-restore.service >/dev/null

    if [[ -n "$INITIAL_POOL_IP" ]]; then
        ip addr add "${INITIAL_POOL_IP}/32" dev "${WAN_IF}" 2>/dev/null || true
        log "Attached ${INITIAL_POOL_IP}/32 to ${WAN_IF} (ready for dashboard assignment)."
    fi

    systemctl enable wg-quick@wg0 >/dev/null
    systemctl restart wg-quick@wg0

    # Generate self-contained Proxmox Node bootstrap script with keys & policy routing pre-injected
    cat <<EOF > /root/proxmox-node-bootstrap.sh
#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq wireguard curl

mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
grep -q "clientvps" /etc/iproute2/rt_tables || echo "200 clientvps" >> /etc/iproute2/rt_tables

cat <<'SPAWG' > /etc/wireguard/wg0.conf
[Interface]
Address = ${WG_NET}.2/24
PrivateKey = ${SPA_PRIV}
MTU = 1380
# Keep Proxmox host default route untouched while routing client VM traffic via table clientvps
Table = off
PostUp = ip route replace ${WG_NET}.0/24 dev wg0; ip route replace default dev wg0 table clientvps; ip rule add from ${VM_NET}.0/24 table clientvps 2>/dev/null || true
PostDown = ip rule del from ${VM_NET}.0/24 table clientvps 2>/dev/null || true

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
ifreload -a
fi

systemctl enable wg-quick@wg0 >/dev/null
systemctl restart wg-quick@wg0
echo "[+] WireGuard & vmbr1 configured! Checking handshake..."
wg show
EOF
    chmod +x /root/proxmox-node-bootstrap.sh

    echo ""
    echo -e "${GREEN}=================================================================="
    echo " OVH GATEWAY SETUP COMPLETE!"
    echo "==================================================================${NC}"
    echo "1. Proxmox Private API Endpoint (for your backend): https://${WG_NET}.2:8006/api2/json"
    echo "2. Dynamic IP Pool Command: /usr/local/bin/assign-client-ip.sh bind <PUB_IP> <VM_IP>"
    echo ""
    echo -e "${YELLOW}>>> COPY & PASTE THIS ENTIRE BLOCK INTO YOUR PROXMOX SHELL <<<${NC}"
    echo "------------------------------------------------------------------"
    cat /root/proxmox-node-bootstrap.sh
    echo "------------------------------------------------------------------"
}

# ==============================================================================
# ROLE 2: PROXMOX NODE SETUP (API TOKEN + CLOUD-INIT TEMPLATE)
# ==============================================================================
setup_proxmox_node() {
    command -v pveum >/dev/null 2>&1 || err "pveum not found — run Option 2 directly on your Proxmox host."

    echo ""
    read -rp "Create least-privilege Proxmox API user & token (dashboard@pve)? [Y/n]: " MAKE_TOKEN
    MAKE_TOKEN=${MAKE_TOKEN:-Y}

    if [[ "$MAKE_TOKEN" =~ ^[Yy]$ ]]; then
        log "Creating dashboard@pve role and API token..."
        pveum user add dashboard@pve 2>/dev/null || warn "User dashboard@pve already exists."
        pveum role add CloudControl -privs "VM.Allocate VM.Audit VM.Clone VM.Config.CDROM VM.Config.CPU VM.Config.Cloudinit VM.Config.Disk VM.Config.HWType VM.Config.Memory VM.Config.Network VM.Config.Options VM.Console VM.Monitor VM.PowerMgmt Datastore.AllocateSpace Datastore.Audit SDN.Use" 2>/dev/null || true
        pveum aclmod / -user dashboard@pve -role CloudControl
        TOKEN_NAME="backend-$(date +%s)"
        echo -e "${YELLOW}SAVE THIS API TOKEN SECRET NOW (shown only once):${NC}"
        pveum user token add dashboard@pve "$TOKEN_NAME" --privsep 0
    fi

    echo ""
    read -rp "Build Ubuntu 24.04 Cloud-Init template (VM ID 9000) on vmbr1? [Y/n]: " MAKE_TPL
    MAKE_TPL=${MAKE_TPL:-Y}

    if [[ "$MAKE_TPL" =~ ^[Yy]$ ]]; then
        read -rp "Target Proxmox Storage Pool [local-lvm]: " STORAGE_POOL
        STORAGE_POOL=${STORAGE_POOL:-local-lvm}

        if qm status 9000 >/dev/null 2>&1; then
            warn "VM 9000 already exists — skipping template creation."
        else
            log "Downloading Ubuntu 24.04 Cloud Image..."
            wget -q --show-progress -O /tmp/noble-cloudimg.img https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
            log "Building Cloud-Init Template 9000 on ${STORAGE_POOL} + vmbr1..."
            qm create 9000 --name "ubuntu-2404-cloudinit" --memory 2048 --cores 2 --net0 virtio,bridge=vmbr1
            qm importdisk 9000 /tmp/noble-cloudimg.img "$STORAGE_POOL"
            qm set 9000 --scsihw virtio-scsi-pci --scsi0 "${STORAGE_POOL}:vm-9000-disk-0"
            qm set 9000 --boot c --bootdisk scsi0
            qm set 9000 --ide2 "${STORAGE_POOL}:cloudinit"
            qm set 9000 --serial0 socket --vga serial0
            qm set 9000 --agent enabled=1
            qm template 9000
            rm -f /tmp/noble-cloudimg.img
            log "Template 9000 ready for instant cloning!"
        fi
    fi
}

# ==============================================================================
# ROLE 3: INTERACTIVE OVH IP POOL MANAGER
# ==============================================================================
manage_ip_pool() {
    [[ ! -x /usr/local/bin/assign-client-ip.sh ]] && err "Run Option 1 first to install the OVH gateway."
    echo ""
    echo "Current Active Public IP <-> Client VM Bindings:"
    /usr/local/bin/assign-client-ip.sh list || echo "(None)"
    echo ""
    echo "  1) Bind Public IP to Client VM"
    echo "  2) Unbind Public IP from Client VM"
    read -rp "Choice [1-2]: " POOL_ACT
    read -rp "Public IPv4 (e.g. 51.79.190.179): " P_IP
    read -rp "Client VM Private IP (e.g. 10.10.10.101): " V_IP
    if [[ "$POOL_ACT" == "1" ]]; then
        /usr/local/bin/assign-client-ip.sh bind "$P_IP" "$V_IP"
    else
        /usr/local/bin/assign-client-ip.sh unbind "$P_IP" "$V_IP"
    fi
}

case "$ROLE" in
    1) setup_ovh_gateway ;;
    2) setup_proxmox_node ;;
    3) manage_ip_pool ;;
    *) err "Invalid selection." ;;
esac
