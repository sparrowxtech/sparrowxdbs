#!/usr/bin/env bash
# ==============================================================================
# SparrowX Proxmox VE (spa) Host Setup, Network Tuning & VM/Template Repair
# ==============================================================================
# Run on the Proxmox VE hypervisor node (e.g. 'spa') to make every client VPS/VDS
# boot with working SSH, QEMU Guest Agent online, MTU 1380 (no WireGuard TLS/SSH
# stalls), TCP BBR/FQ low-latency tuning, and healthy Mumbai/SG bridge routing.
#
# Usage:
#   sudo bash scripts/proxmox-host-setup.sh --all
#   sudo bash scripts/proxmox-host-setup.sh --install-snippet
#   sudo bash scripts/proxmox-host-setup.sh --tune-network
#   sudo bash scripts/proxmox-host-setup.sh --bake-templates
#   sudo bash scripts/proxmox-host-setup.sh --fix-existing-vms
# ==============================================================================
set -Eeuo pipefail

DO_SNIPPET="false"
DO_NETWORK="false"
DO_TEMPLATES="false"
DO_FIX_VMS="false"

if [ "$#" -eq 0 ]; then
  DO_SNIPPET="true"
  DO_NETWORK="true"
  DO_FIX_VMS="true"
fi

while [ "$#" -gt 0 ]; do
  case "$1" in
    --all)
      DO_SNIPPET="true"
      DO_NETWORK="true"
      DO_FIX_VMS="true"
      ;;
    --install-snippet) DO_SNIPPET="true" ;;
    --tune-network) DO_NETWORK="true" ;;
    --bake-templates) DO_TEMPLATES="true" ;;
    --fix-existing-vms) DO_FIX_VMS="true" ;;
    --help|-h)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      exit 1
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

if ! command -v qm >/dev/null 2>&1 || ! command -v pvesm >/dev/null 2>&1; then
  echo "[ERROR] qm/pvesm not found. Run this script directly on your Proxmox VE node (spa)." >&2
  exit 1
fi

IPT="$(command -v iptables || echo /usr/sbin/iptables)"
SNIPPET_PATH="/var/lib/vz/snippets/sparrowx-ssh.yaml"
SNIPPET_VOLID="local:snippets/sparrowx-ssh.yaml"

install_snippet() {
  echo "[INFO] Installing upgraded Cloud-Init SSH + Guest Agent vendor snippet at ${SNIPPET_PATH}..."
  mkdir -p /var/lib/vz/snippets
  cat <<'EOF_SNIPPET' > "${SNIPPET_PATH}"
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
  chmod 0644 "${SNIPPET_PATH}"
  pvesm set local --content backup,iso,vztmpl,snippets >/dev/null 2>&1 || true
  echo "[OK] Installed ${SNIPPET_VOLID} and enabled snippets storage on 'local'."
}

tune_network() {
  echo "[INFO] Tuning Proxmox host networking, BBR/FQ, bridges (vmbr1/vmbr2), policy routing & MSS clamp..."
  modprobe tcp_bbr >/dev/null 2>&1 || true
  modprobe sch_fq >/dev/null 2>&1 || true

  cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-sparrowx-pve.conf
net.ipv4.ip_forward = 1
net.ipv4.conf.all.rp_filter = 0
net.ipv4.conf.default.rp_filter = 0
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.tcp_mtu_probing = 1
net.ipv4.tcp_slow_start_after_idle = 0
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
net.ipv4.tcp_rmem = 4096 87380 16777216
net.ipv4.tcp_wmem = 4096 65536 16777216
vm.swappiness = 10
EOF_SYSCTL
  sysctl -p /etc/sysctl.d/99-sparrowx-pve.conf >/dev/null 2>&1 || true

  grep -qE '(^|[[:space:]])clientvps$' /etc/iproute2/rt_tables 2>/dev/null || echo "200 clientvps" >> /etc/iproute2/rt_tables
  grep -qE '(^|[[:space:]])clientvps_in$' /etc/iproute2/rt_tables 2>/dev/null || echo "201 clientvps_in" >> /etc/iproute2/rt_tables

  local iface_changed=0
  if ! grep -q "iface vmbr1" /etc/network/interfaces 2>/dev/null; then
    cat <<'EOF_BR1' >> /etc/network/interfaces

auto vmbr1
iface vmbr1 inet static
    address 10.10.10.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
EOF_BR1
    iface_changed=1
  fi
  if ! grep -q "iface vmbr2" /etc/network/interfaces 2>/dev/null; then
    cat <<'EOF_BR2' >> /etc/network/interfaces

auto vmbr2
iface vmbr2 inet static
    address 10.10.20.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
EOF_BR2
    iface_changed=1
  fi
  if [ "${iface_changed}" -eq 1 ]; then
    ifreload -a >/dev/null 2>&1 || true
  fi

  ip link show vmbr1 >/dev/null 2>&1 && ip link set dev vmbr1 up >/dev/null 2>&1 || true
  ip link show vmbr2 >/dev/null 2>&1 && ip link set dev vmbr2 up >/dev/null 2>&1 || true

  for wg_spec in "wg0:10.99.0:10.10.10:clientvps" "wg-in:10.99.1:10.10.20:clientvps_in"; do
    IFS=':' read -r wg_if wg_net vm_net rt_tbl <<< "${wg_spec}"
    if ip link show "${wg_if}" >/dev/null 2>&1; then
      sysctl -w "net.ipv4.conf.${wg_if}.rp_filter=0" >/dev/null 2>&1 || true
      ip route replace "${wg_net}.0/24" dev "${wg_if}" >/dev/null 2>&1 || true
      ip route replace default dev "${wg_if}" table "${rt_tbl}" >/dev/null 2>&1 || true
      if ! ip rule show 2>/dev/null | grep -qE "from ${vm_net}\.0/24.*lookup ${rt_tbl}"; then
        ip rule del from "${vm_net}.0/24" table "${rt_tbl}" >/dev/null 2>&1 || true
        ip rule add from "${vm_net}.0/24" table "${rt_tbl}" >/dev/null 2>&1 || true
      fi
      "${IPT}" -w -t mangle -C FORWARD -o "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
        "${IPT}" -w -t mangle -A FORWARD -o "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
      "${IPT}" -w -t mangle -C FORWARD -i "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
        "${IPT}" -w -t mangle -A FORWARD -i "${wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
      echo "[OK] Tuned ${wg_if} (${vm_net}.0/24 -> table ${rt_tbl} + bidirectional TCPMSS clamp)."
    fi
  done
  echo "[OK] Proxmox host network tuning complete."
}

bake_templates() {
  echo "[INFO] Baking qemu-guest-agent & openssh-server directly into Cloud-Init templates..."
  if ! command -v virt-customize >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq && apt-get install -y --no-install-recommends libguestfs-tools wget
  fi

  local tmp_img="/tmp/spx-ubuntu-2404-baked.img"
  local storage="${PROXMOX_STORAGE:-local-lvm}"
  if ! qm status 9001 >/dev/null 2>&1; then
    wget -qO "${tmp_img}" https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
    virt-customize -a "${tmp_img}" \
      --install qemu-guest-agent,openssh-server \
      --run-command 'systemctl enable qemu-guest-agent || true' \
      --run-command 'mkdir -p /etc/ssh/sshd_config.d && printf "PermitRootLogin yes\nPasswordAuthentication yes\nPubkeyAuthentication yes\nKbdInteractiveAuthentication yes\nUseDNS no\n" > /etc/ssh/sshd_config.d/00-sparrowx-ssh.conf'
    qm create 9001 --name tpl-ubuntu-2404 --memory 2048 --cores 2 --cpu host --net0 virtio,bridge=vmbr2,mtu=1380,firewall=0
    qm importdisk 9001 "${tmp_img}" "${storage}"
    qm set 9001 --scsihw virtio-scsi-pci --scsi0 "${storage}:vm-9001-disk-0" --boot c --bootdisk scsi0 --ide2 "${storage}:cloudinit" --serial0 socket --vga serial0 --agent enabled=1,fstrim_cloned_disks=1 --cicustom "vendor=${SNIPPET_VOLID}"
    qm template 9001
    rm -f "${tmp_img}"
    echo "[OK] Built baked template #9001 (tpl-ubuntu-2404) with Guest Agent pre-installed."
  else
    echo "[INFO] Template #9001 already exists. Ensuring agent & snippet flags are set..."
    qm set 9001 --agent enabled=1,fstrim_cloned_disks=1 --cicustom "vendor=${SNIPPET_VOLID}" >/dev/null 2>&1 || true
    echo "[OK] Updated template #9001 metadata."
  fi
}

fix_existing_vms() {
  echo "[INFO] Inspecting and repairing existing non-template VMs..."
  local vmid line net0 new_net0 status
  while read -r vmid; do
    [ -z "${vmid}" ] && continue
    # Skip templates
    if qm config "${vmid}" 2>/dev/null | grep -q '^template:[[:space:]]*1'; then
      continue
    fi
    line="$(qm config "${vmid}" 2>/dev/null || true)"
    [ -z "${line}" ] && continue

    qm set "${vmid}" --agent enabled=1,fstrim_cloned_disks=1 >/dev/null 2>&1 || true
    if [ -f "${SNIPPET_PATH}" ]; then
      qm set "${vmid}" --cicustom "vendor=${SNIPPET_VOLID}" >/dev/null 2>&1 || true
    fi

    net0="$(printf '%s\n' "${line}" | awk -F': ' '/^net0:/{print $2; exit}')"
    if [ -n "${net0}" ]; then
      new_net0="${net0}"
      if [[ "${new_net0}" != *"mtu="* ]]; then
        new_net0="${new_net0},mtu=1380"
      fi
      new_net0="$(printf '%s' "${new_net0}" | sed 's/firewall=1/firewall=0/g')"
      if [ "${new_net0}" != "${net0}" ]; then
        qm set "${vmid}" --net0 "${new_net0}" >/dev/null 2>&1 || true
      fi
    fi

    status="$(qm status "${vmid}" 2>/dev/null | awk '{print $2}')"
    if [ "${status}" = "running" ]; then
      if qm agent "${vmid}" ping >/dev/null 2>&1; then
        qm guest exec "${vmid}" -- sh -c 'mkdir -p /etc/ssh/sshd_config.d; printf "PermitRootLogin yes\nPasswordAuthentication yes\nPubkeyAuthentication yes\nKbdInteractiveAuthentication yes\nUseDNS no\n" > /etc/ssh/sshd_config.d/00-sparrowx-ssh.conf; for f in /etc/ssh/sshd_config.d/50-cloud-init.conf /etc/ssh/sshd_config.d/60-cloudimg-settings.conf; do [ -f "$f" ] && sed -i -E "s/^#?[[:space:]]*PasswordAuthentication[[:space:]]+no/PasswordAuthentication yes/i; s/^#?[[:space:]]*PermitRootLogin[[:space:]]+(no|prohibit-password|without-password)/PermitRootLogin yes/i" "$f" 2>/dev/null || true; done; passwd -u root 2>/dev/null || true; NIC=$(ip -o link show | awk -F": " "$2 !~ /^(lo|docker|veth|br-|tun|wg)/ {print $2; exit}"); [ -n "$NIC" ] && ip link set dev "$NIC" mtu 1380 2>/dev/null || true; (systemctl enable --now ssh.socket 2>/dev/null || true); (systemctl restart ssh.socket 2>/dev/null || true); (systemctl enable --now ssh 2>/dev/null || systemctl enable --now sshd 2>/dev/null || true); (systemctl restart ssh 2>/dev/null || systemctl restart sshd 2>/dev/null || true); modprobe tcp_bbr 2>/dev/null || true; sysctl -w net.core.default_qdisc=fq net.ipv4.tcp_congestion_control=bbr net.ipv4.tcp_mtu_probing=1 net.ipv4.tcp_slow_start_after_idle=0 2>/dev/null || true' >/dev/null 2>&1 || true
        echo "[OK] VM ${vmid}: config tuned + live SSH/MTU/BBR healed via Guest Agent."
      else
        echo "[WARN] VM ${vmid}: config tuned (agent/mtu/snippet); Guest Agent currently offline inside OS."
      fi
    else
      echo "[OK] VM ${vmid}: config tuned (stopped)."
    fi
  done < <(qm list 2>/dev/null | awk 'NR>1{print $1}')
}

[ "${DO_SNIPPET}" = "true" ] && install_snippet
[ "${DO_NETWORK}" = "true" ] && tune_network
[ "${DO_TEMPLATES}" = "true" ] && bake_templates
[ "${DO_FIX_VMS}" = "true" ] && fix_existing_vms
echo "[DONE] SparrowX Proxmox host setup finished."
