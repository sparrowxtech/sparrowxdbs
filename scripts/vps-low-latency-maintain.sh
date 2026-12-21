#!/usr/bin/env bash
# ==============================================================================
# SparrowX Low-Latency VPS Optimization & 6-Hour Auto-Maintenance Installer
# ==============================================================================
# Safe, idempotent script for Ubuntu/Debian client VPS instances.
#   1. Enables TCP BBR congestion control + FQ packet pacing + Fast Open
#   2. Disables tcp_slow_start_after_idle for snappy burst/interactive RTT
#   3. Applies tuned TCP/UDP buffers, VM dirty ratios, and open file limits
#   4. Caps systemd-journald disk usage and enables fstrim.timer + NTP sync
#   5. Installs a lightweight 6-hour systemd maintenance timer (Nice=15)
# ==============================================================================
set -u

apply_vps_low_latency() {
  modprobe tcp_bbr >/dev/null 2>&1 || true
  modprobe sch_fq >/dev/null 2>&1 || true

  cat > /etc/sysctl.d/99-sparrowx-lowlatency.conf <<'EOF'
# SparrowX Low-Latency VPS Kernel Profile
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.tcp_fastopen = 3
net.ipv4.tcp_slow_start_after_idle = 0
net.ipv4.tcp_notsent_lowat = 16384
net.ipv4.tcp_mtu_probing = 1
net.ipv4.tcp_sack = 1
net.ipv4.tcp_timestamps = 1
net.ipv4.tcp_window_scaling = 1
net.core.somaxconn = 8192
net.core.netdev_max_backlog = 16384
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15
net.ipv4.tcp_keepalive_time = 60
net.ipv4.tcp_keepalive_intvl = 10
net.ipv4.tcp_keepalive_probes = 6
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
net.ipv4.tcp_rmem = 4096 87380 16777216
net.ipv4.tcp_wmem = 4096 65536 16777216
net.ipv4.udp_rmem_min = 16384
net.ipv4.udp_wmem_min = 16384
fs.file-max = 524288
vm.swappiness = 10
vm.dirty_ratio = 10
vm.dirty_background_ratio = 3
EOF

  sysctl -p /etc/sysctl.d/99-sparrowx-lowlatency.conf >/dev/null 2>&1 || true

  if command -v tc >/dev/null 2>&1; then
    local wan_if
    wan_if="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
    if [ -n "${wan_if}" ] && ip link show "${wan_if}" >/dev/null 2>&1; then
      tc qdisc replace dev "${wan_if}" root fq >/dev/null 2>&1 || true
    fi
  fi

  # Cap journald disk overhead
  mkdir -p /etc/systemd/journald.conf.d 2>/dev/null || true
  cat > /etc/systemd/journald.conf.d/99-sparrowx-vps.conf <<'EOF'
[Journal]
SystemMaxUse=150M
RuntimeMaxUse=48M
RateLimitIntervalSec=30s
RateLimitBurst=1000
EOF
  systemctl restart systemd-journald >/dev/null 2>&1 || true

  # Enable SSD trim and clock sync
  systemctl enable --now fstrim.timer >/dev/null 2>&1 || true
  systemctl enable --now systemd-timesyncd >/dev/null 2>&1 || systemctl enable --now chrony >/dev/null 2>&1 || true

  # Safe cleanup of stale /tmp files & package caches
  find /tmp -xdev -type f -atime +7 -delete >/dev/null 2>&1 || true
  if command -v apt-get >/dev/null 2>&1; then
    apt-get clean >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf clean all >/dev/null 2>&1 || true
  fi
}

install_vps_maintenance_timer() {
  mkdir -p /usr/local/sbin
  cat > /usr/local/sbin/sparrowx-vps-maintain.sh <<'EOF_MAINT'
#!/usr/bin/env bash
set -u

# Enforce low-latency kernel parameters if drifted
CUR_CC="$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo '')"
CUR_QD="$(sysctl -n net.core.default_qdisc 2>/dev/null || echo '')"
CUR_IDLE="$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo '')"
if [ "${CUR_CC}" != "bbr" ] || [ "${CUR_QD}" != "fq" ] || [ "${CUR_IDLE}" != "0" ]; then
  modprobe tcp_bbr >/dev/null 2>&1 || true
  modprobe sch_fq >/dev/null 2>&1 || true
  [ -f /etc/sysctl.d/99-sparrowx-lowlatency.conf ] && sysctl -p /etc/sysctl.d/99-sparrowx-lowlatency.conf >/dev/null 2>&1 || true
  if command -v tc >/dev/null 2>&1; then
    WAN_IF="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
    [ -n "${WAN_IF}" ] && tc qdisc replace dev "${WAN_IF}" root fq >/dev/null 2>&1 || true
  fi
fi

# Keep essential management agents alive
for svc in qemu-guest-agent ssh sshd; do
  if systemctl is-enabled --quiet "${svc}.service" 2>/dev/null && ! systemctl is-active --quiet "${svc}"; then
    systemctl restart "${svc}" >/dev/null 2>&1 || true
  fi
done

# Disk pressure cleanup above 85%
DISK_PCT="$(df / --output=pcent 2>/dev/null | tail -n 1 | tr -dc '0-9' || echo 0)"
if [ "${DISK_PCT:-0}" -ge 85 ]; then
  journalctl --vacuum-time=3d >/dev/null 2>&1 || true
  command -v apt-get >/dev/null 2>&1 && apt-get clean >/dev/null 2>&1 || true
  command -v dnf >/dev/null 2>&1 && dnf clean all >/dev/null 2>&1 || true
  find /tmp -xdev -type f -mtime +2 -delete >/dev/null 2>&1 || true
fi
EOF_MAINT
  chmod 755 /usr/local/sbin/sparrowx-vps-maintain.sh

  cat > /etc/systemd/system/sparrowx-vps-maintain.service <<'EOF_SVC'
[Unit]
Description=SparrowX Low-Latency VPS Auto-Maintenance
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/sparrowx-vps-maintain.sh
Nice=15
IOSchedulingClass=idle
EOF_SVC

  cat > /etc/systemd/system/sparrowx-vps-maintain.timer <<'EOF_TMR'
[Unit]
Description=Run SparrowX Low-Latency VPS Auto-Maintenance every 6 hours

[Timer]
OnBootSec=5min
OnUnitActiveSec=6h
Persistent=true
Unit=sparrowx-vps-maintain.service

[Install]
WantedBy=timers.target
EOF_TMR

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-vps-maintain.timer >/dev/null 2>&1 || true
}

apply_vps_low_latency
install_vps_maintenance_timer

BBR_VAL="$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo unknown)"
QDISC_VAL="$(sysctl -n net.core.default_qdisc 2>/dev/null || echo unknown)"
IDLE_VAL="$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo unknown)"
TIMER_VAL="$(systemctl is-active sparrowx-vps-maintain.timer 2>/dev/null || echo inactive)"
echo "BBR=${BBR_VAL} QDISC=${QDISC_VAL} IDLE=${IDLE_VAL} TIMER=${TIMER_VAL}"
