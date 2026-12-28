#!/usr/bin/env bash
# ============================================================================
# SPARROWX OVH PERFORMANCE OPTIMIZER & 24/7 AUTONOMOUS MAINTAINER
# ============================================================================
# Usage:
#   sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --low-latency
#   sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --optimize
#   sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --maintain
#   sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --install-daemon
#   sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --all
# ============================================================================

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOG_FILE="/var/log/sparrowx-maintainer.log"
PTERO_DIR="/var/www/pterodactyl"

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

SPARROWX_DOMAIN="${SPARROWX_DOMAIN:-sparrowx.net}"
DOMAIN_GAME="${DOMAIN_GAME:-game.panel.${SPARROWX_DOMAIN}}"
DOMAIN_INFRA="${DOMAIN_INFRA:-infra.${SPARROWX_DOMAIN}}"
DOMAIN_AI="${DOMAIN_AI:-ai.${SPARROWX_DOMAIN}}"
DOMAIN_DEPLOY="${DOMAIN_DEPLOY:-deploy.${SPARROWX_DOMAIN}}"
DOMAIN_DPDP="${DOMAIN_DPDP:-dpdp.${SPARROWX_DOMAIN}}"
DOMAIN_ADMIN="${DOMAIN_ADMIN:-admin.${SPARROWX_DOMAIN}}"
DOMAIN_NETSEC="${DOMAIN_NETSEC:-netsec.${SPARROWX_DOMAIN}}"
HTTP_PORT="${HTTP_PORT:-80}"
HTTPS_PORT="${HTTPS_PORT:-443}"
PTERO_PORT="${PTERO_PORT:-8090}"
DISCORD_WEBHOOK="${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-${DISCORD_ALERT_WEBHOOK:-${SPARROWX_DISCORD_WEBHOOK_URL:-}}}"
DISCORD_STATE_FILE="/tmp/sparrowx-maintainer-discord.state"
DISCORD_COOLDOWN_SEC=1800

log_msg() {
  local level="$1"; shift
  local line="[$(date '+%Y-%m-%d %H:%M:%S')] [${level}] $*"
  echo "${line}"
  mkdir -p "$(dirname "${LOG_FILE}")" 2>/dev/null || true
  echo "${line}" >> "${LOG_FILE}" 2>/dev/null || true
}

notify_discord() {
  local title="$1"
  local healed_summary="$2"
  local color="${3:-15105570}"
  [ -z "${DISCORD_WEBHOOK}" ] && return 0
  command -v curl >/dev/null 2>&1 || return 0

  # 30-minute cooldown for identical heal signatures to prevent 2-minute watchdog spam loops
  local now_epoch sig prev_sig prev_ts
  now_epoch="$(date +%s)"
  sig="$(printf '%s' "${healed_summary}" | tr -dc 'a-zA-Z0-9:_-')"
  if [ -f "${DISCORD_STATE_FILE}" ]; then
    prev_sig="$(awk -F'|' 'NR==1{print $1}' "${DISCORD_STATE_FILE}" 2>/dev/null || echo "")"
    prev_ts="$(awk -F'|' 'NR==1{print $2}' "${DISCORD_STATE_FILE}" 2>/dev/null || echo 0)"
    if [ "${sig}" = "${prev_sig}" ] && [ "$((now_epoch - ${prev_ts:-0}))" -lt "${DISCORD_COOLDOWN_SEC}" ]; then
      log_msg "SKIP" "Suppressed duplicate Discord alert within 30m cooldown (${healed_summary})"
      return 0
    fi
  fi
  printf '%s|%s\n' "${sig}" "${now_epoch}" > "${DISCORD_STATE_FILE}" 2>/dev/null || true

  local safe_title safe_summary host_name iso_ts logo_url payload bullets
  host_name="$(hostname 2>/dev/null || echo 'ovh-host')"
  iso_ts="$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo '')"
  logo_url="https://${SPARROWX_DOMAIN:-sparrowx.net}/sparrowx-logo.png"
  bullets="$(printf '%s' "${healed_summary}" | sed 's/, /\n/g' | awk 'NF {print "• `" $0 "`"}' | head -n 12)"
  safe_title="$(printf '%s' "${title}" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\r\n' ' ')"
  safe_summary="$(printf '%s' "${bullets:-• \`${healed_summary}\`}" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s%s", (NR>1?"\\n":""), $0}')"
  payload=$(cat <<JSON
{"username":"SparrowX Operations & SOC","avatar_url":"${logo_url}","allowed_mentions":{"parse":[]},"embeds":[{"author":{"name":"SparrowX · System Self-Healer","icon_url":"${logo_url}"},"title":"${safe_title}","description":"Host: \`${host_name}\` · <t:${now_epoch}:R>\n\nAutonomous 2-minute maintainer detected and recovered degraded service component(s).","color":${color},"fields":[{"name":"Recovered Components","value":"${safe_summary:0:950}","inline":false},{"name":"📍 Diagnosis","value":"**Where:** Host \`${host_name}\` · \`ovh/optimize-and-maintain.sh\`\n**Why:** An enabled container, systemd unit, or HTTP probe failed its health check.\n**Impact:** Affected component was restarted automatically. Duplicate alerts are suppressed for 30m.","inline":false},{"name":"🛠️ Recommended Action","value":"If this repeats after 30m, SSH into \`${host_name}\` and run \`tail -n 60 /var/log/sparrowx-maintainer.log\` or \`sudo sparrowx-doctor\`.","inline":false}],"footer":{"text":"OVH Self-Healer · ${SPARROWX_DOMAIN} · 30m Dedupe Active"},"timestamp":"${iso_ts}"}]}
JSON
)
  curl -fsS -m 6 -H "Content-Type: application/json" -d "${payload}" "${DISCORD_WEBHOOK}" >/dev/null 2>&1 || true
}

# ============================================================================
# 1A. ADVANCED LOW-LATENCY KERNEL, NIC & STORAGE TUNING (--low-latency)
# ============================================================================
apply_low_latency_qdisc() {
  if ! command -v tc >/dev/null 2>&1; then
    return 0
  fi
  local wan_if=""
  wan_if="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
  if [ -n "${wan_if}" ] && ip link show "${wan_if}" >/dev/null 2>&1; then
    tc qdisc replace dev "${wan_if}" root fq >/dev/null 2>&1 || true
  fi
  if ip link show wg0 >/dev/null 2>&1; then
    tc qdisc replace dev wg0 root fq >/dev/null 2>&1 || true
  fi
}

run_low_latency() {
  log_msg "OPT" "Applying advanced low-latency SG edge kernel, NIC & I/O tuning..."

  modprobe tcp_bbr >/dev/null 2>&1 || true
  modprobe sch_fq >/dev/null 2>&1 || true

  cat > /etc/sysctl.d/99-sparrowx-perf.conf <<'EOF'
# SparrowX Advanced Low-Latency BBR & High-Concurrency SG Edge Tuning
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.tcp_fastopen = 3
net.ipv4.tcp_slow_start_after_idle = 0
net.ipv4.tcp_notsent_lowat = 16384
net.ipv4.tcp_mtu_probing = 1
net.ipv4.tcp_sack = 1
net.ipv4.tcp_timestamps = 1
net.ipv4.tcp_window_scaling = 1
net.ipv4.tcp_ecn = 1
net.core.busy_read = 50
net.core.busy_poll = 50
net.core.netdev_budget = 600
net.core.netdev_budget_usecs = 8000
net.core.somaxconn = 16384
net.core.netdev_max_backlog = 32768
net.ipv4.tcp_max_syn_backlog = 16384
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 12
net.ipv4.tcp_keepalive_time = 60
net.ipv4.tcp_keepalive_intvl = 10
net.ipv4.tcp_keepalive_probes = 6
net.core.rmem_default = 262144
net.core.wmem_default = 262144
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
net.ipv4.tcp_rmem = 4096 131072 16777216
net.ipv4.tcp_wmem = 4096 65536 16777216
net.ipv4.udp_rmem_min = 16384
net.ipv4.udp_wmem_min = 16384
net.ipv4.ip_forward = 1
fs.file-max = 1048576
vm.swappiness = 1
vm.dirty_ratio = 10
vm.dirty_background_ratio = 3
vm.vfs_cache_pressure = 50
kernel.sched_autogroup_enabled = 0
EOF
  sysctl -p /etc/sysctl.d/99-sparrowx-perf.conf >/dev/null 2>&1 || true

  if [ -e /proc/sys/net/netfilter/nf_conntrack_max ]; then
    sysctl -w net.netfilter.nf_conntrack_max=262144 >/dev/null 2>&1 || true
  fi

  apply_low_latency_qdisc

  # Clamp TCP MSS to PMTU over wg0 so tunneled packets never fragment
  if ip link show wg0 >/dev/null 2>&1 && command -v iptables >/dev/null 2>&1; then
    iptables -t mangle -C FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
      iptables -t mangle -A FORWARD -o wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
    iptables -t mangle -C FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
      iptables -t mangle -A FORWARD -i wg0 -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
  fi

  # CPU scaling governor -> performance (when exposed)
  for gov in /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor; do
    [ -w "${gov}" ] && echo performance > "${gov}" 2>/dev/null || true
  done

  # NVMe / virtio block I/O scheduler -> none + 256 KB read-ahead
  for dev_dir in /sys/block/nvme* /sys/block/vd*; do
    [ -d "${dev_dir}/queue" ] || continue
    [ -w "${dev_dir}/queue/scheduler" ] && echo none > "${dev_dir}/queue/scheduler" 2>/dev/null || true
    [ -w "${dev_dir}/queue/read_ahead_kb" ] && echo 256 > "${dev_dir}/queue/read_ahead_kb" 2>/dev/null || true
  done

  # Enable clock sync & periodic SSD TRIM
  systemctl enable --now systemd-timesyncd >/dev/null 2>&1 || systemctl enable --now chrony >/dev/null 2>&1 || true
  systemctl enable --now fstrim.timer >/dev/null 2>&1 || true

  # Cap journald disk/I/O overhead
  mkdir -p /etc/systemd/journald.conf.d 2>/dev/null || true
  cat > /etc/systemd/journald.conf.d/99-sparrowx-lowlat.conf <<'EOF'
[Journal]
SystemMaxUse=200M
RuntimeMaxUse=64M
RateLimitIntervalSec=30s
RateLimitBurst=1000
EOF
  systemctl restart systemd-journald >/dev/null 2>&1 || true

  local cc_now qdisc_now idle_now
  cc_now="$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo unknown)"
  qdisc_now="$(sysctl -n net.core.default_qdisc 2>/dev/null || echo unknown)"
  idle_now="$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo unknown)"
  log_msg "OK" "Low-latency profile active (cc=${cc_now}, qdisc=${qdisc_now}, slow_start_after_idle=${idle_now}, ip_forward=1)."
}

# ============================================================================
# 1. DEEP SYSTEM & STACK OPTIMIZATION (--optimize)
# ============================================================================
run_optimize() {
  log_msg "OPT" "Starting SparrowX full-stack performance optimization..."

  # 1A. Advanced Low-Latency Linux Kernel TCP BBR, FQ & I/O Tuning
  run_low_latency

  # 1B. PHP-FPM High-Concurrency Pool & OPcache Tuning (Eliminates Pterodactyl Network Errors)
  local php_ver=""
  for v in 8.4 8.3 8.2 8.1; do
    if [ -d "/etc/php/${v}/fpm" ]; then
      php_ver="${v}"
      break
    fi
  done

  if [ -n "${php_ver}" ]; then
    local pool_conf="/etc/php/${php_ver}/fpm/pool.d/www.conf"
    if [ -f "${pool_conf}" ]; then
      sed -i -E 's/^pm\s*=.*/pm = dynamic/' "${pool_conf}"
      sed -i -E 's/^pm\.max_children\s*=.*/pm.max_children = 64/' "${pool_conf}"
      sed -i -E 's/^pm\.start_servers\s*=.*/pm.start_servers = 12/' "${pool_conf}"
      sed -i -E 's/^pm\.min_spare_servers\s*=.*/pm.min_spare_servers = 8/' "${pool_conf}"
      sed -i -E 's/^pm\.max_spare_servers\s*=.*/pm.max_spare_servers = 24/' "${pool_conf}"
      sed -i -E 's/^;?pm\.max_requests\s*=.*/pm.max_requests = 1000/' "${pool_conf}"
      sed -i -E 's/^;?request_terminate_timeout\s*=.*/request_terminate_timeout = 120s/' "${pool_conf}"
      sed -i -E 's/^;?listen\.backlog\s*=.*/listen.backlog = 4096/' "${pool_conf}"
    fi

    cat > "/etc/php/${php_ver}/fpm/conf.d/99-sparrowx-opcache.ini" <<'EOF'
; SparrowX PHP OPcache & Execution Speedup
opcache.enable=1
opcache.enable_cli=1
opcache.memory_consumption=256
opcache.interned_strings_buffer=32
opcache.max_accelerated_files=20000
opcache.revalidate_freq=2
opcache.fast_shutdown=1
opcache.validate_timestamps=1
realpath_cache_size=4096K
realpath_cache_ttl=600
memory_limit=512M
max_execution_time=120
EOF
    systemctl restart "php${php_ver}-fpm" >/dev/null 2>&1 || true
    log_msg "OK" "PHP ${php_ver}-FPM tuned (max_children=64, OPcache=256MB)."
  fi

  # 1C. MariaDB InnoDB Buffer Pool & Connection Tuning
  if [ -d "/etc/mysql/mariadb.conf.d" ]; then
    cat > /etc/mysql/mariadb.conf.d/99-sparrowx-perf.cnf <<'EOF'
[mysqld]
innodb_buffer_pool_size = 2G
innodb_log_file_size = 256M
innodb_flush_log_at_trx_commit = 2
innodb_flush_method = O_DIRECT
max_connections = 300
thread_cache_size = 32
table_open_cache = 4096
tmp_table_size = 64M
max_heap_table_size = 64M
skip-name-resolve
EOF
    systemctl reload-or-restart mariadb >/dev/null 2>&1 || true
    log_msg "OK" "MariaDB tuned (2GB InnoDB buffer pool, skip-name-resolve, 300 max_connections)."
  fi

  # 1D. Redis Memory Cap & LRU Eviction (Prevents Session/Cache OOM)
  if command -v redis-cli >/dev/null 2>&1 && redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -qi "PONG"; then
    redis-cli -h 127.0.0.1 -p 6379 CONFIG SET maxmemory 1gb >/dev/null 2>&1 || true
    redis-cli -h 127.0.0.1 -p 6379 CONFIG SET maxmemory-policy allkeys-lru >/dev/null 2>&1 || true
    log_msg "OK" "Redis tuned (1GB maxmemory, allkeys-lru)."
  fi

  # 1E. Host Nginx (Pterodactyl Upstream) Buffer & Compression Tuning
  if [ -f "/etc/nginx/sites-available/pterodactyl.conf" ]; then
    sed -i 's/sendfile off;/sendfile on;\n    tcp_nopush on;\n    tcp_nodelay on;\n    keepalive_timeout 65;/' /etc/nginx/sites-available/pterodactyl.conf 2>/dev/null || true
    sed -i 's/fastcgi_buffer_size 16k;/fastcgi_buffer_size 64k;/' /etc/nginx/sites-available/pterodactyl.conf 2>/dev/null || true
    sed -i 's/fastcgi_buffers 4 16k;/fastcgi_buffers 16 32k;\n        fastcgi_busy_buffers_size 64k;/' /etc/nginx/sites-available/pterodactyl.conf 2>/dev/null || true
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx >/dev/null 2>&1 || systemctl restart nginx >/dev/null 2>&1 || true
      log_msg "OK" "Host Pterodactyl Nginx buffers & sendfile tuned."
    fi
  fi

  # 1F. Warm Pterodactyl Laravel Caches (Eliminates Per-Request Config/Route Parsing)
  if [ -d "${PTERO_DIR}" ] && [ -f "${PTERO_DIR}/artisan" ]; then
    local php_bin
    php_bin="$(command -v php8.4 || command -v php8.3 || command -v php8.2 || command -v php || true)"
    if [ -n "${php_bin}" ]; then
      (
        cd "${PTERO_DIR}" && \
        sudo -u www-data "${php_bin}" artisan config:cache >/dev/null 2>&1 || true && \
        sudo -u www-data "${php_bin}" artisan route:cache >/dev/null 2>&1 || true && \
        sudo -u www-data "${php_bin}" artisan view:cache >/dev/null 2>&1 || true
      )
      log_msg "OK" "Pterodactyl Laravel config/route/view caches warmed."
    fi
  fi

  log_msg "OPT" "Full-stack optimization complete!"
}

# ============================================================================
# 2. AUTONOMOUS SELF-HEALING WATCHDOG (--maintain)
# ============================================================================
run_maintain() {
  # Skip maintenance tick if update.sh / fix.sh is actively deploying
  local deploy_lock="/var/run/sparrowx-deploy.lock"
  [ -w /var/run ] || deploy_lock="/tmp/sparrowx-deploy.lock"
  if command -v flock >/dev/null 2>&1; then
    exec 9>"${deploy_lock}"
    if ! flock -n 9; then
      return 0
    fi
  fi

  local healed=()

  if [ -f "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" ]; then
    # shellcheck disable=SC1090
    source "${INSTALL_DIR}/deploy/sparrowx-ops-lib.sh" >/dev/null 2>&1 || true
    if declare -F ensure_docker_iptables_healthy >/dev/null 2>&1; then
      ensure_docker_iptables_healthy >/dev/null 2>&1 || true
    fi
  fi

  # Multi-region WireGuard self-heal (wg0, wg-in, or any future wg*.conf)
  if ls /etc/wireguard/wg*.conf >/dev/null 2>&1; then
    if [ -x /usr/local/sbin/sparrowx-wg-heal.sh ]; then
      bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
    elif [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
      bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --once >/dev/null 2>&1 || true
    fi
  fi

  # Adaptive 24/7 OVH Additional IP Auto-Pool & NAT Binder daemon guard
  if [ -f /usr/local/sbin/sparrowx-ip-auto.sh ] || [ -f "${INSTALL_DIR}/scripts/ovh-ip-auto.sh" ]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files 2>/dev/null | grep -q '^sparrowx-ip-auto\.service'; then
      if ! systemctl is-active --quiet sparrowx-ip-auto.service 2>/dev/null; then
        log_msg "HEAL" "sparrowx-ip-auto.service was inactive — restarting..."
        systemctl restart sparrowx-ip-auto.service >/dev/null 2>&1 || true
        healed+=("sparrowx-ip-auto")
      fi
    fi
  fi

  # 2-LL1. Low-Latency Sysctl & Qdisc Drift Auto-Heal
  local _cur_cc _cur_qd _cur_idle
  _cur_cc="$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo '')"
  _cur_qd="$(sysctl -n net.core.default_qdisc 2>/dev/null || echo '')"
  _cur_idle="$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo '')"
  if [ "${_cur_cc}" != "bbr" ] || [ "${_cur_qd}" != "fq" ] || [ "${_cur_idle}" != "0" ]; then
    log_msg "HEAL" "Low-latency sysctl drift detected (cc=${_cur_cc}, qdisc=${_cur_qd}, idle=${_cur_idle}) — re-applying..."
    modprobe tcp_bbr >/dev/null 2>&1 || true
    modprobe sch_fq >/dev/null 2>&1 || true
    if [ -f /etc/sysctl.d/99-sparrowx-perf.conf ]; then
      sysctl -p /etc/sysctl.d/99-sparrowx-perf.conf >/dev/null 2>&1 || true
    else
      run_low_latency >/dev/null 2>&1 || true
    fi
    apply_low_latency_qdisc
    healed+=("low-latency-sysctl")
  fi

  # 2-LL2. Memory & Conntrack Pressure Guard
  local _mem_total _mem_avail _mem_cached _avail_pct
  _mem_total="$(awk '/^MemTotal:/{print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  _mem_avail="$(awk '/^MemAvailable:/{print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  _mem_cached="$(awk '/^Cached:/{print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  if [ "${_mem_total:-0}" -gt 0 ]; then
    _avail_pct=$(( _mem_avail * 100 / _mem_total ))
    if [ "${_avail_pct}" -lt 10 ] && [ "${_mem_cached:-0}" -gt 524288 ]; then
      log_msg "CLEAN" "Available RAM low (${_avail_pct}%, cached=${_mem_cached}kB) — releasing clean page cache..."
      sync >/dev/null 2>&1 || true
      echo 1 > /proc/sys/vm/drop_caches 2>/dev/null || true
      healed+=("mem-cache-trim:${_avail_pct}%")
    fi
  fi
  if [ -r /proc/sys/net/netfilter/nf_conntrack_count ] && [ -r /proc/sys/net/netfilter/nf_conntrack_max ]; then
    local _ct_cnt _ct_max _ct_pct
    _ct_cnt="$(cat /proc/sys/net/netfilter/nf_conntrack_count 2>/dev/null || echo 0)"
    _ct_max="$(cat /proc/sys/net/netfilter/nf_conntrack_max 2>/dev/null || echo 0)"
    if [ "${_ct_max:-0}" -gt 0 ]; then
      _ct_pct=$(( _ct_cnt * 100 / _ct_max ))
      if [ "${_ct_pct}" -ge 80 ]; then
        log_msg "WARN" "Conntrack table at ${_ct_pct}% (${_ct_cnt}/${_ct_max}) — consider raising nf_conntrack_max."
      fi
    fi
  fi

  # 2-LL3. Multi-Region WireGuard RTT, rp_filter & MSS Health Guard (wg0, wg-in, ...)
  for _wg_conf in /etc/wireguard/wg*.conf; do
    [ -f "${_wg_conf}" ] || continue
    local _wg_if _wg_addr _wg_net
    _wg_if="$(basename "${_wg_conf}" .conf)"
    _wg_addr="$(awk -F= '/^[[:space:]]*Address[[:space:]]*=/{print $2; exit}' "${_wg_conf}" 2>/dev/null | tr -d '[:space:]' || true)"
    _wg_net="10.99.0"
    if [[ "${_wg_addr}" =~ ^([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+ ]]; then
      _wg_net="${BASH_REMATCH[1]}"
    elif [ "${_wg_if}" = "wg-in" ]; then
      _wg_net="10.99.1"
    fi
    if ip link show "${_wg_if}" >/dev/null 2>&1; then
      sysctl -w "net.ipv4.conf.${_wg_if}.rp_filter=0" >/dev/null 2>&1 || true
      iptables -w -t mangle -C FORWARD -o "${_wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || \
        iptables -w -t mangle -A FORWARD -o "${_wg_if}" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu >/dev/null 2>&1 || true
      if ! ping -c 2 -W 2 "${_wg_net}.2" >/dev/null 2>&1; then
        log_msg "HEAL" "WireGuard peer ${_wg_net}.2 unreachable over ${_wg_if} — invoking tunnel self-heal..."
        if [ -x /usr/local/sbin/sparrowx-wg-heal.sh ]; then
          bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
        elif [ -f "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" ]; then
          bash "${INSTALL_DIR}/scripts/ovh-wg-heal.sh" --once >/dev/null 2>&1 || true
        fi
        healed+=("wg-rtt-heal:${_wg_if}")
      fi
    fi
  done

  # 2A. Kill rogue sparrowx-traefik if it tries to compete with sparrowx-nginx on :80/:443, then verify core containers
  if command -v docker >/dev/null 2>&1; then
    if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-traefik"; then
      log_msg "HEAL" "Removing conflicting sparrowx-traefik container competing with sparrowx-nginx..."
      docker rm -f sparrowx-traefik >/dev/null 2>&1 || true
      healed+=("removed:sparrowx-traefik")
    fi
    local missing_any="no"
    for cname in sparrowx-postgres sparrowx-postgrest sparrowx-phpmyadmin sparrowx-app sparrowx-nginx; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "${cname}"; then
        local state
        state="$(docker inspect -f '{{.State.Running}}' "${cname}" 2>/dev/null || echo "false")"
        if [ "${state}" != "true" ]; then
          log_msg "HEAL" "Container ${cname} was stopped — restarting..."
          docker start "${cname}" >/dev/null 2>&1 || missing_any="yes"
          healed+=("docker:${cname}")
        fi
      else
        log_msg "HEAL" "Container ${cname} was missing — recreating via docker-compose.ovh.yml..."
        missing_any="yes"
        healed+=("recreate:${cname}")
      fi
    done
    if [ "${missing_any}" = "yes" ] && [ -f "${INSTALL_DIR}/docker-compose.ovh.yml" ]; then
      docker compose -f "${INSTALL_DIR}/docker-compose.ovh.yml" up -d --no-build --remove-orphans >/dev/null 2>&1 || true
    fi
    # Ensure active NetSec DDoS portal container stays running if provisioned (sparrowx-gamesec was retired into netsec)
    for aux_ctr in sparrowx-netsec; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "${aux_ctr}"; then
        local aux_state
        aux_state="$(docker inspect -f '{{.State.Running}}' "${aux_ctr}" 2>/dev/null || echo "false")"
        if [ "${aux_state}" != "true" ]; then
          log_msg "HEAL" "Auxiliary container ${aux_ctr} was stopped — restarting..."
          docker start "${aux_ctr}" >/dev/null 2>&1 || true
          healed+=("docker:${aux_ctr}")
        fi
      fi
    done
  fi

  # 2B. Check Enabled Host Services (only restart units that are enabled & configured on this host)
  for svc in mariadb redis-server nginx pteroq wings; do
    if [ "${svc}" = "wings" ] && [ ! -f "/etc/pterodactyl/config.yml" ]; then
      continue
    fi
    if [ "${svc}" = "nginx" ] && [ ! -d "${PTERO_DIR}" ]; then
      continue
    fi
    if systemctl is-enabled --quiet "${svc}.service" 2>/dev/null; then
      if ! systemctl is-active --quiet "${svc}"; then
        log_msg "HEAL" "Enabled service ${svc} was inactive — restarting..."
        systemctl restart "${svc}" >/dev/null 2>&1 || true
        healed+=("systemd:${svc}")
      fi
    fi
  done

  for fpm in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm; do
    if systemctl is-enabled --quiet "${fpm}.service" 2>/dev/null; then
      if ! systemctl is-active --quiet "${fpm}"; then
        log_msg "HEAL" "PHP-FPM ${fpm} was inactive — restarting..."
        systemctl restart "${fpm}" >/dev/null 2>&1 || true
        healed+=("systemd:${fpm}")
      fi
    fi
  done

  # 2C. Live HTTP Probe: Main Website (sparrowx.net)
  local web_code
  web_code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 6 -H "Host: ${SPARROWX_DOMAIN}" "https://127.0.0.1:${HTTPS_PORT}/api/v1/health" 2>/dev/null || echo "000")"
  if ! echo "${web_code}" | grep -qE "^(200|301|302)$"; then
    log_msg "HEAL" "Main site probe returned HTTP ${web_code} — checking app & edge nginx..."
    if systemctl is-active --quiet sparrowx-native.service 2>/dev/null; then
      systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
    else
      docker restart sparrowx-app >/dev/null 2>&1 || true
    fi
    sleep 3
    if docker exec sparrowx-nginx nginx -t >/dev/null 2>&1; then
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || true
    else
      docker restart sparrowx-nginx >/dev/null 2>&1 || true
    fi
    healed+=("web-probe:${web_code}")
  fi

  # 2C-2. Live HTTPS Probe: All Platform Subdomains (infra, ai, deploy, dpdp, admin, db, sec, gamesec, netsec)
  local plat_failed=()
  local _sub_host _sub_code
  for _sub_host in \
    "${DOMAIN_INFRA}" \
    "${DOMAIN_AI}" \
    "${DOMAIN_DEPLOY}" \
    "${DOMAIN_DPDP}" \
    "${DOMAIN_ADMIN}" \
    "db.${SPARROWX_DOMAIN}" \
    "sec.${SPARROWX_DOMAIN}"; do
    _sub_code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 -H "Host: ${_sub_host}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000")"
    if ! echo "${_sub_code}" | grep -qE "^(200|301|302|307|308|401|403)$"; then
      plat_failed+=("${_sub_host}:${_sub_code}")
    fi
  done
  if [ "${#plat_failed[@]}" -gt 0 ]; then
    log_msg "HEAL" "Platform subdomain probe failed (${plat_failed[*]}) — restarting app/edge and validating nginx..."
    if systemctl is-active --quiet sparrowx-native.service 2>/dev/null; then
      systemctl restart sparrowx-native.service >/dev/null 2>&1 || true
    else
      docker restart sparrowx-app >/dev/null 2>&1 || true
    fi
    sleep 3
    if docker exec sparrowx-nginx nginx -t >/dev/null 2>&1; then
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
    else
      docker restart sparrowx-nginx >/dev/null 2>&1 || true
    fi
    healed+=("subdomains:${plat_failed[*]}")
  fi

  if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "sparrowx-netsec"; then
    local ns_code
    ns_code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 -H "Host: ${DOMAIN_NETSEC}" "https://127.0.0.1:${HTTPS_PORT}/" 2>/dev/null || echo "000")"
    if ! echo "${ns_code}" | grep -qE "^(200|301|302|307|308)$"; then
      log_msg "HEAL" "NetSec (${DOMAIN_NETSEC}) probe returned HTTP ${ns_code} — restarting sparrowx-netsec..."
      docker restart sparrowx-netsec >/dev/null 2>&1 || true
      healed+=("netsec-probe:${ns_code}")
    fi
  fi

  # 2D. Live HTTP Probe: Pterodactyl Panel (game.panel.sparrowx.net)
  if [ -d "${PTERO_DIR}" ]; then
    local ptero_code
    ptero_code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 6 -H "Host: ${DOMAIN_GAME}" "https://127.0.0.1:${HTTPS_PORT}/auth/login" 2>/dev/null || echo "000")"
    if ! echo "${ptero_code}" | grep -qE "^(200|301|302)$"; then
      log_msg "HEAL" "Pterodactyl panel probe returned HTTP ${ptero_code} — restarting php-fpm, host nginx, and reloading edge nginx..."
      for fpm in php8.4-fpm php8.3-fpm php8.2-fpm php8.1-fpm; do
        systemctl is-enabled "${fpm}" >/dev/null 2>&1 && systemctl restart "${fpm}" >/dev/null 2>&1 || true
      done
      systemctl restart nginx >/dev/null 2>&1 || true
      docker exec sparrowx-nginx nginx -s reload >/dev/null 2>&1 || docker restart sparrowx-nginx >/dev/null 2>&1 || true
      healed+=("ptero-probe:${ptero_code}")
    fi
  fi

  # 2E. Disk Pressure Auto-Cleanup (>85% used)
  local disk_pct
  disk_pct="$(df / --output=pcent 2>/dev/null | tail -n 1 | tr -dc '0-9' || echo 0)"
  if [ "${disk_pct:-0}" -ge 85 ]; then
    log_msg "CLEAN" "Disk usage at ${disk_pct}% — pruning old journal logs & dangling Docker images..."
    journalctl --vacuum-time=3d >/dev/null 2>&1 || true
    docker image prune -f >/dev/null 2>&1 || true
    docker builder prune -f --filter "until=48h" >/dev/null 2>&1 || true
    healed+=("disk-cleanup:${disk_pct}%")
  fi

  # 2E-2. Periodic Game Server Auto-Stop (12h no-login) & Empty Auto-Hibernate Sweep
  if [ -n "${SPARROWX_ADMIN_API_KEY:-}" ] && command -v curl >/dev/null 2>&1; then
    local _app_port="${APP_HOST_PORT:-3000}"
    local _sweep_stamp="/tmp/sparrowx-free-sweep.ts"
    local _now_ep _last_ep=0
    _now_ep="$(date +%s)"
    _last_ep="$(cat "${_sweep_stamp}" 2>/dev/null || echo 0)"
    if [ $((_now_ep - ${_last_ep:-0})) -ge 300 ]; then
      printf '%s\n' "${_now_ep}" > "${_sweep_stamp}" 2>/dev/null || true
      curl -fsS -m 20 -X POST "http://127.0.0.1:${_app_port}/api/admin/free-hosting" \
        -H "Content-Type: application/json" \
        -H "x-sparrowx-admin-key: ${SPARROWX_ADMIN_API_KEY}" \
        -d '{"action":"run_cleanup"}' >/dev/null 2>&1 || true
    fi
  fi

  # 2F. Rotate maintainer log if > 5MB
  if [ -f "${LOG_FILE}" ] && [ "$(stat -c%s "${LOG_FILE}" 2>/dev/null || echo 0)" -gt 5242880 ]; then
    tail -n 500 "${LOG_FILE}" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "${LOG_FILE}"
  fi

  # Alert Discord only when a real self-heal action was triggered (deduped for 30m per signature)
  if [ "${#healed[@]}" -gt 0 ]; then
    local joined
    joined="$(IFS=', '; echo "${healed[*]}")"
    log_msg "ALERT" "Auto-healed components: ${joined}"
    notify_discord "⚙️ INFRASTRUCTURE HEALTH — OVH Auto-Healer Recovery" "${joined}" 15105570
  fi
}

# ============================================================================
# 3. INSTALL 2-MINUTE SYSTEMD WATCHDOG DAEMON (--install-daemon)
# ============================================================================
install_daemon() {
  chmod +x "${SCRIPT_DIR}/optimize-and-maintain.sh" 2>/dev/null || true

  cat > /etc/systemd/system/sparrowx-maintainer.service <<EOF
[Unit]
Description=SparrowX OVH Autonomous Self-Healing Maintainer
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash ${SCRIPT_DIR}/optimize-and-maintain.sh --maintain
Nice=10
EOF

  cat > /etc/systemd/system/sparrowx-maintainer.timer <<'EOF'
[Unit]
Description=Run SparrowX OVH Maintainer every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
Unit=sparrowx-maintainer.service

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable --now sparrowx-maintainer.timer >/dev/null 2>&1 || true
  log_msg "OK" "Installed & activated systemd timer: sparrowx-maintainer.timer (runs every 2 minutes)."
}

case "${1:---all}" in
  --low-latency)    run_low_latency ;;
  --optimize)       run_optimize ;;
  --maintain)       run_maintain ;;
  --install-daemon) install_daemon ;;
  --all)            run_optimize; install_daemon; run_maintain ;;
  *)
    echo "Usage: $0 [--low-latency | --optimize | --maintain | --install-daemon | --all]"
    exit 1
    ;;
esac
