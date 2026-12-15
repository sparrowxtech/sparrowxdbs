#!/usr/bin/env bash
# ==============================================================================
# SPARROWX TECHNOLOGIES — SHARED OPS UX, SMART IP, CLOUDFLARE DNS & SUMMARY LIB
# ==============================================================================
# Sourced by setup.sh, update.sh, and fix.sh to guarantee unified:
#   1. Live status / elapsed-time heartbeat + response feedback (never looks stuck)
#   2. Smart multi-provider public IPv4 detection & VPS IP-change auto-healing
#   3. Interactive Cloudflare API token prompt, live verification & auto DNS sync
#   4. Complete final summary box with live HTTP status per domain & ALL logins
# ==============================================================================

# Prevent duplicate sourcing errors
if [ "${SPARROWX_OPS_LIB_LOADED:-0}" = "1" ]; then
  return 0 2>/dev/null || exit 0
fi
SPARROWX_OPS_LIB_LOADED=1

# Ensure color defaults if sourced standalone
: "${C_RESET:=\033[0m}"
: "${C_BOLD:=\033[1m}"
: "${C_DIM:=\033[2m}"
: "${C_GREEN:=\033[1;32m}"
: "${C_CYAN:=\033[1;36m}"
: "${C_YELLOW:=\033[1;33m}"
: "${C_RED:=\033[1;31m}"
: "${C_WHITE:=\033[1;37m}"
: "${C_MAGENTA:=\033[1;35m}"
: "${C_BLUE:=\033[1;34m}"
: "${C_ORANGE:=\033[38;5;208m}"

CF_DNS_SYNC_SUMMARY="${CF_DNS_SYNC_SUMMARY:-Not run yet}"
SECRETS_VAULT_SUMMARY="${SECRETS_VAULT_SUMMARY:-Not configured}"
SPARROWX_VAULT_UPDATED="${SPARROWX_VAULT_UPDATED:-no}"
DETECTED_IP_SOURCE="${DETECTED_IP_SOURCE:-unknown}"

# ==============================================================================
# 1. LIVE STEP RUNNER (HEARTBEAT + REAL COMMAND RESPONSE — NEVER LOOKS STUCK)
# ==============================================================================
_spx_last_clean_line() {
  local logfile="$1"
  [ -s "${logfile}" ] || return 0
  tr '\r' '\n' < "${logfile}" 2>/dev/null \
    | sed -E 's/\x1b\[[0-9;?]*[a-zA-Z]//g; s/^[[:space:]]+//; s/[[:space:]]+$//' \
    | awk 'NF { line=$0 } END { print line }' \
    | cut -c1-72
}

run_live_step() {
  local label="$1"
  shift
  local tmp_log
  tmp_log="$(mktemp /tmp/sparrowx-live.XXXXXX.log 2>/dev/null || echo "/tmp/sparrowx-live.$$.log")"
  : > "${tmp_log}"

  local start_ts="${SECONDS}"
  local is_tty="0"
  if [ -t 1 ] && [ "${TERM:-dumb}" != "dumb" ]; then
    is_tty="1"
  fi

  if [ "${is_tty}" = "1" ]; then
    printf "  ${C_CYAN}[▶ RUN ]${C_RESET} %s..." "${label}"
  else
    echo -e "  ${C_CYAN}[▶ RUN ]${C_RESET} ${label}..."
  fi

  "$@" >"${tmp_log}" 2>&1 &
  local cmd_pid=$!

  local spin_chars='|/-\'
  local spin_idx=0
  local last_printed_sec=0
  local last_printed_line=""

  while kill -0 "${cmd_pid}" 2>/dev/null; do
    local elapsed=$((SECONDS - start_ts))
    local latest=""
    latest="$(_spx_last_clean_line "${tmp_log}")"

    if [ "${is_tty}" = "1" ]; then
      local ch="${spin_chars:${spin_idx}:1}"
      spin_idx=$(( (spin_idx + 1) % 4 ))
      if [ -n "${latest}" ]; then
        printf "\r\033[K  ${C_CYAN}[%s %3ds]${C_RESET} %s ${C_DIM}| %s${C_RESET}" "${ch}" "${elapsed}" "${label}" "${latest}"
      else
        printf "\r\033[K  ${C_CYAN}[%s %3ds]${C_RESET} %s ${C_DIM}(working...)${C_RESET}" "${ch}" "${elapsed}" "${label}"
      fi
      sleep 0.5
    else
      # Non-TTY (e.g., fix.sh tee pipeline or SSH log): emit clean live status ticks every 4s
      if [ $((elapsed - last_printed_sec)) -ge 4 ] || { [ -n "${latest}" ] && [ "${latest}" != "${last_printed_line}" ] && [ $((elapsed - last_printed_sec)) -ge 2 ]; }; then
        if [ -n "${latest}" ]; then
          echo -e "  ${C_DIM}  [⏳ ${elapsed}s]${C_RESET} ${label} ${C_DIM}-> ${latest}${C_RESET}"
        else
          echo -e "  ${C_DIM}  [⏳ ${elapsed}s]${C_RESET} ${label} ${C_DIM}(still running...)${C_RESET}"
        fi
        last_printed_sec="${elapsed}"
        last_printed_line="${latest}"
      fi
      sleep 1
    fi
  done

  wait "${cmd_pid}"
  local rc=$?
  local total_sec=$((SECONDS - start_ts))
  local final_line=""
  final_line="$(_spx_last_clean_line "${tmp_log}")"

  if [ "${is_tty}" = "1" ]; then
    printf "\r\033[K"
  fi

  if [ -n "${LOG_FILE:-}" ] && [ -w "${LOG_FILE}" ] 2>/dev/null; then
    {
      echo "--- [LIVE STEP: ${label}] exit=${rc} duration=${total_sec}s ---"
      tail -n 60 "${tmp_log}" 2>/dev/null || true
    } >> "${LOG_FILE}" 2>/dev/null || true
  fi

  if [ "${rc}" -eq 0 ]; then
    if [ -n "${final_line}" ]; then
      echo -e "  ${C_GREEN}[✓ DONE ${total_sec}s]${C_RESET} ${label} ${C_DIM}-> ${final_line}${C_RESET}"
    else
      echo -e "  ${C_GREEN}[✓ DONE ${total_sec}s]${C_RESET} ${label}"
    fi
  else
    echo -e "  ${C_RED}[✗ FAIL ${total_sec}s]${C_RESET} ${label} ${C_RED}(exit ${rc})${C_RESET}"
    if [ -s "${tmp_log}" ]; then
      echo -e "  ${C_DIM}  ┌─ Last response output:${C_RESET}"
      tail -n 10 "${tmp_log}" 2>/dev/null | sed 's/^/    │ /'
      echo -e "  ${C_DIM}  └───────────────────────${C_RESET}"
    fi
  fi

  rm -f "${tmp_log}" 2>/dev/null || true
  return "${rc}"
}

run_live_shell() {
  local label="$1"
  local cmd_str="$2"
  run_live_step "${label}" bash -c "${cmd_str}"
}

# ==============================================================================
# 2. SMART MULTI-PROVIDER PUBLIC IPv4 DETECTION & DRIFT HEALING
# ==============================================================================
is_valid_public_ipv4() {
  local ip="${1:-}"
  if ! echo "${ip}" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}$'; then
    return 1
  fi
  local o1 o2 o3 o4
  IFS='.' read -r o1 o2 o3 o4 <<< "${ip}"
  for oct in "${o1}" "${o2}" "${o3}" "${o4}"; do
    if [ "${oct}" -lt 0 ] || [ "${oct}" -gt 255 ] 2>/dev/null; then
      return 1
    fi
  done
  # Reject loopback, unspecified, RFC1918 private, link-local, CGNAT, multicast
  if [ "${o1}" -eq 0 ] || [ "${o1}" -eq 10 ] || [ "${o1}" -eq 127 ] || [ "${o1}" -ge 224 ]; then
    return 1
  fi
  if [ "${o1}" -eq 169 ] && [ "${o2}" -eq 254 ]; then
    return 1
  fi
  if [ "${o1}" -eq 192 ] && [ "${o2}" -eq 168 ]; then
    return 1
  fi
  if [ "${o1}" -eq 172 ] && [ "${o2}" -ge 16 ] && [ "${o2}" -le 31 ]; then
    return 1
  fi
  if [ "${o1}" -eq 100 ] && [ "${o2}" -ge 64 ] && [ "${o2}" -le 127 ]; then
    return 1
  fi
  return 0
}

detect_public_ipv4_smart() {
  local silent="${1:-no}"
  local cand="" src=""
  local providers=(
    "api.ipify.org|https://api.ipify.org"
    "icanhazip.com|https://ipv4.icanhazip.com"
    "ifconfig.me|https://ifconfig.me/ip"
    "amazonaws.com|https://checkip.amazonaws.com"
  )

  if [ "${silent}" != "yes" ]; then
    echo -e "  ${C_CYAN}[NET ]${C_RESET} Auto-detecting VPS Public IPv4 address..."
  fi

  local entry name url
  for entry in "${providers[@]}"; do
    name="${entry%%|*}"
    url="${entry#*|}"
    cand="$(curl -4 -fsS --max-time 4 "${url}" 2>/dev/null | tr -d '[:space:]' || true)"
    if is_valid_public_ipv4 "${cand}"; then
      src="${name}"
      break
    fi
    cand=""
  done

  # Fallback: host primary routing interface IPv4
  if [ -z "${cand}" ] && command -v ip >/dev/null 2>&1; then
    local route_ip=""
    route_ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
    if is_valid_public_ipv4 "${route_ip}"; then
      cand="${route_ip}"
      src="ip-route"
    fi
  fi

  if [ -z "${cand}" ]; then
    local host_ip=""
    host_ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
    if [ -n "${host_ip}" ]; then
      cand="${host_ip}"
      src="hostname-I"
    else
      cand="127.0.0.1"
      src="fallback"
    fi
  fi

  DETECTED_IP="${cand}"
  DETECTED_PUBLIC_IP="${cand}"
  DETECTED_IP_SOURCE="${src}"

  if [ "${silent}" != "yes" ]; then
    if is_valid_public_ipv4 "${cand}"; then
      echo -e "  ${C_GREEN}[✓ OK]${C_RESET} Public IPv4 detected: ${C_BOLD}${C_WHITE}${cand}${C_RESET} ${C_DIM}(via ${src})${C_RESET}"
    else
      echo -e "  ${C_YELLOW}[WARN]${C_RESET} Detected local/non-public IPv4: ${C_WHITE}${cand}${C_RESET} ${C_DIM}(via ${src})${C_RESET}"
    fi
  fi

  # Auto-heal drifted or missing SPARROWX_PUBLIC_IP
  if is_valid_public_ipv4 "${cand}"; then
    if [ -z "${SPARROWX_PUBLIC_IP:-}" ] || [ "${SPARROWX_PUBLIC_IP}" = "127.0.0.1" ] || ! is_valid_public_ipv4 "${SPARROWX_PUBLIC_IP}"; then
      SPARROWX_PUBLIC_IP="${cand}"
    elif [ "${SPARROWX_PUBLIC_IP}" != "${cand}" ]; then
      echo -e "  ${C_YELLOW}[⚡ HEAL]${C_RESET} VPS Public IP changed (${C_DIM}${SPARROWX_PUBLIC_IP}${C_RESET} -> ${C_BOLD}${C_GREEN}${cand}${C_RESET}) — updating SPARROWX_PUBLIC_IP automatically"
      SPARROWX_PUBLIC_IP="${cand}"
      if declare -F ensure_env_key >/dev/null 2>&1; then
        ensure_env_key "SPARROWX_PUBLIC_IP" "${SPARROWX_PUBLIC_IP}"
      fi
    fi
  else
    SPARROWX_PUBLIC_IP="${SPARROWX_PUBLIC_IP:-${cand}}"
  fi
  export SPARROWX_PUBLIC_IP DETECTED_IP DETECTED_PUBLIC_IP DETECTED_IP_SOURCE
}

# ==============================================================================
# 2B. ENCRYPTED GITHUB SECRETS VAULT AUTO-UNLOCK & SYNC
# ==============================================================================
sync_sparrowx_secrets_vault() {
  local install_dir="${INSTALL_DIR:-/opt/sparrowxdbs}"
  local vault_cli="${install_dir}/deploy/secrets-vault.sh"
  local vault_file="${install_dir}/deploy/secrets.vault.enc"

  if [ "${SKIP_VAULT:-false}" = "true" ]; then
    SECRETS_VAULT_SUMMARY="Skipped (--skip-vault)"
    export SECRETS_VAULT_SUMMARY
    return 0
  fi

  if [ ! -f "${vault_cli}" ] || [ ! -s "${vault_file}" ]; then
    SECRETS_VAULT_SUMMARY="No encrypted vault file (run sparrowx-vault encrypt)"
    export SECRETS_VAULT_SUMMARY
    return 0
  fi

  mkdir -p /etc/sparrowx 2>/dev/null || true
  chmod 700 /etc/sparrowx 2>/dev/null || true
  chmod +x "${vault_cli}" 2>/dev/null || true

  local args=("decrypt" "--vault" "${vault_file}" "--target" "/etc/sparrowx/app.env")
  if [ -n "${VAULT_PASS_ARG:-}" ]; then
    args+=("--pass" "${VAULT_PASS_ARG}")
  fi
  if [ "${AUTO_MODE:-false}" = "true" ]; then
    args+=("--no-prompt")
  fi

  local out="" rc=0
  if [ -z "${VAULT_PASS_ARG:-}" ] && [ -z "${SPARROWX_VAULT_PASS:-}" ] && [ ! -s "/etc/sparrowx/vault.key" ] && _spx_can_prompt_tty; then
    echo ""
    echo -e "  ${C_CYAN}┌────────────────────────────────────────────────────────────────────┐${C_RESET}"
    echo -e "  ${C_CYAN}│${C_RESET} ${C_BOLD}${C_WHITE}SPARROWX ENCRYPTED GITHUB SECRETS VAULT (deploy/secrets.vault.enc)${C_RESET}"
    echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}Enter your Vault Passphrase ONCE to auto-restore GitHub/Google OAuth,${C_RESET}"
    echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}Cloudflare DNS, Proxmox VE, AI/Gemini, Discord NOC, UPI & SMTP keys.${C_RESET}"
    echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}Passphrase is cached root-only at /etc/sparrowx/vault.key (chmod 600).${C_RESET}"
    echo -e "  ${C_CYAN}└────────────────────────────────────────────────────────────────────┘${C_RESET}"
  fi

  local attempt=1
  while [ "${attempt}" -le 2 ]; do
    out="$(INSTALL_DIR="${install_dir}" bash "${vault_cli}" "${args[@]}" 2>&1)"
    rc=$?
    if [ "${rc}" -eq 0 ]; then
      echo "${out}"
      if echo "${out}" | grep -q "(CHANGED;"; then
        SPARROWX_VAULT_UPDATED="yes"
      fi
      local key_cnt
      key_cnt="$(echo "${out}" | sed -nE 's/.*Unlocked ([0-9]+) secret.*/\1/p' | tail -n1)"
      SECRETS_VAULT_SUMMARY="UNLOCKED & SYNCED (${key_cnt:-all} keys -> /etc/sparrowx/app.env)"
      # Export decrypted secrets into the active shell immediately
      set -a
      # shellcheck disable=SC1091
      [ -f "/etc/sparrowx/app.env" ] && source "/etc/sparrowx/app.env" 2>/dev/null || true
      # shellcheck disable=SC1091
      [ -f "/etc/sparrowx/cf.env" ] && source "/etc/sparrowx/cf.env" 2>/dev/null || true
      set +a
      export SECRETS_VAULT_SUMMARY SPARROWX_VAULT_UPDATED
      return 0
    elif [ "${rc}" -eq 3 ]; then
      # Skipped / no passphrase in non-interactive mode
      echo "${out}"
      SECRETS_VAULT_SUMMARY="LOCKED (run sparrowx-vault decrypt once to cache /etc/sparrowx/vault.key)"
      export SECRETS_VAULT_SUMMARY
      return 0
    elif [ "${rc}" -eq 4 ] && [ "${attempt}" -eq 1 ] && [ -z "${VAULT_PASS_ARG:-}" ] && _spx_can_prompt_tty; then
      echo "${out}"
      # If stale host key failed, remove it before interactive retry
      if [ -s "/etc/sparrowx/vault.key" ]; then
        rm -f "/etc/sparrowx/vault.key" 2>/dev/null || true
      fi
      attempt=$((attempt + 1))
      continue
    else
      echo "${out}"
      SECRETS_VAULT_SUMMARY="WARN (unlock failed; run sparrowx-vault decrypt)"
      export SECRETS_VAULT_SUMMARY
      return 0
    fi
  done
}

# ==============================================================================
# 3. INTERACTIVE CLOUDFLARE TOKEN PROMPT, LIVE VERIFICATION & AUTO DNS SYNC
# ==============================================================================
_spx_verify_cf_token() {
  local token="$1"
  local domain="$2"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "${token}" "${domain}" <<'PY'
import json, sys, urllib.error, urllib.parse, urllib.request
tok, dom = sys.argv[1], sys.argv[2]
url = f"https://api.cloudflare.com/client/v4/zones?name={urllib.parse.quote(dom)}"
req = urllib.request.Request(url, headers={
    "Authorization": f"Bearer {tok}",
    "Content-Type": "application/json",
    "User-Agent": "SparrowX-DNS-Verify/1.0",
})
try:
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        if data.get("success") and data.get("result"):
            z = data["result"][0]
            print(f"OK|zone={z.get('name')}|id={z.get('id')}|status={z.get('status','active')}")
            sys.exit(0)
        errs = data.get("errors") or []
        msg = errs[0].get("message") if errs else f"Zone '{dom}' not found in this Cloudflare account/token scope"
        print(f"ERR|{msg}")
        sys.exit(1)
except urllib.error.HTTPError as e:
    body = e.read().decode("utf-8", errors="ignore")
    try:
        j = json.loads(body)
        msg = (j.get("errors") or [{}])[0].get("message") or f"HTTP {e.code}"
    except Exception:
        msg = f"HTTP {e.code}"
    print(f"ERR|{msg}")
    sys.exit(1)
except Exception as e:
    print(f"ERR|{e}")
    sys.exit(1)
PY
    return $?
  fi

  # Curl fallback if python3 is unavailable
  local body=""
  body="$(curl -fsS --max-time 10 -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" \
    "https://api.cloudflare.com/client/v4/zones?name=${domain}" 2>/dev/null || true)"
  if echo "${body}" | grep -q '"success"[[:space:]]*:[[:space:]]*true' && echo "${body}" | grep -q "\"name\"[[:space:]]*:[[:space:]]*\"${domain}\""; then
    echo "OK|zone=${domain}|status=active"
    return 0
  fi
  echo "ERR|Cloudflare API rejected token or zone ${domain} not accessible"
  return 1
}

_spx_save_cf_token() {
  local token="$1"
  mkdir -p /etc/sparrowx 2>/dev/null || true
  chmod 700 /etc/sparrowx 2>/dev/null || true
  touch /etc/sparrowx/cf.env 2>/dev/null || true
  if grep -q '^CF_DNS_API_TOKEN=' /etc/sparrowx/cf.env 2>/dev/null; then
    sed -i "s|^CF_DNS_API_TOKEN=.*|CF_DNS_API_TOKEN=${token}|" /etc/sparrowx/cf.env 2>/dev/null || true
  else
    echo "CF_DNS_API_TOKEN=${token}" >> /etc/sparrowx/cf.env 2>/dev/null || true
  fi
  chmod 600 /etc/sparrowx/cf.env 2>/dev/null || true

  local env_file="${INSTALL_DIR:-/opt/sparrowxdbs}/.env"
  if [ -f "${env_file}" ]; then
    if grep -q '^CF_DNS_API_TOKEN=' "${env_file}" 2>/dev/null; then
      sed -i "s|^CF_DNS_API_TOKEN=.*|CF_DNS_API_TOKEN=${token}|" "${env_file}" 2>/dev/null || true
    else
      echo "CF_DNS_API_TOKEN=${token}" >> "${env_file}" 2>/dev/null || true
    fi
    chmod 600 "${env_file}" 2>/dev/null || true
  fi
  export CF_DNS_API_TOKEN="${token}"
}

_spx_can_prompt_tty() {
  [ "${AUTO_MODE:-false}" = "true" ] && return 1
  if [ -t 0 ]; then
    return 0
  fi
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    return 0
  fi
  return 1
}

_spx_read_secret_or_input() {
  local prompt_str="$1"
  local val=""
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    printf "%s" "${prompt_str}" > /dev/tty
    IFS= read -r val < /dev/tty || true
  elif [ -t 0 ]; then
    IFS= read -r -p "${prompt_str}" val || true
  fi
  # Trim spaces/quotes/CR
  printf '%s' "${val}" | tr -d '"\r\n' | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//'
}

prompt_and_sync_cloudflare_dns() {
  local domain="${SPARROWX_DOMAIN:-${DOMAIN_ROOT:-sparrowx.net}}"
  local target_ip="${SPARROWX_PUBLIC_IP:-${DETECTED_IP:-}}"
  local install_dir="${INSTALL_DIR:-/opt/sparrowxdbs}"
  local sync_script="${install_dir}/deploy/cf-dns-sync.sh"

  if [ -z "${domain}" ] || [[ "${domain}" == *.local ]] || [ "${domain}" = "localhost" ]; then
    CF_DNS_SYNC_SUMMARY="Skipped (local domain ${domain})"
    return 0
  fi

  if ! is_valid_public_ipv4 "${target_ip}"; then
    detect_public_ipv4_smart "yes"
    target_ip="${SPARROWX_PUBLIC_IP:-${DETECTED_IP:-}}"
  fi

  # Load saved Cloudflare token from /etc/sparrowx/cf.env (persistent across git resets), then .env
  local cf_tok="${CF_DNS_API_TOKEN:-}"
  if [ -z "${cf_tok}" ] && [ -f "/etc/sparrowx/cf.env" ]; then
    cf_tok="$(grep -E '^CF_DNS_API_TOKEN=' /etc/sparrowx/cf.env 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d "\"'\r\n" || true)"
  fi
  if [ -z "${cf_tok}" ] && [ -f "${install_dir}/.env" ]; then
    cf_tok="$(grep -E '^CF_DNS_API_TOKEN=' "${install_dir}/.env" 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d "\"'\r\n" || true)"
  fi

  # Validate existing token if present
  local token_valid="no"
  if [ -n "${cf_tok}" ]; then
    echo -e "  ${C_CYAN}[CF-DNS]${C_RESET} Found saved Cloudflare API token — verifying live against ${C_BOLD}${domain}${C_RESET}..."
    local vres=""
    if vres="$(_spx_verify_cf_token "${cf_tok}" "${domain}")"; then
      token_valid="yes"
      echo -e "  ${C_GREEN}[✓ OK]${C_RESET} Cloudflare API response: ${C_WHITE}${vres#OK|}${C_RESET}"
    else
      echo -e "  ${C_YELLOW}[WARN]${C_RESET} Saved Cloudflare token check failed: ${C_RED}${vres#ERR|}${C_RESET}"
      cf_tok=""
    fi
  fi

  # If token missing/invalid and we have an interactive terminal, ask the user!
  if [ "${token_valid}" != "yes" ]; then
    if _spx_can_prompt_tty; then
      echo ""
      echo -e "  ${C_CYAN}┌────────────────────────────────────────────────────────────────────┐${C_RESET}"
      echo -e "  ${C_CYAN}│${C_RESET} ${C_BOLD}${C_WHITE}CLOUDFLARE AUTOMATIC DNS SYNC (${domain} -> ${target_ip})${C_RESET}"
      echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}Auto-creates/updates all SparrowX A records (root, db, sec, file,${C_RESET}"
      echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}password, api, infra, ai, deploy, dpdp, agents, netsec, game,${C_RESET}"
      echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}game.dash, game.panel, php) & removes stale records (gamesec).${C_RESET}"
      echo -e "  ${C_CYAN}│${C_RESET} ${C_DIM}Token Scope: Cloudflare -> My Profile -> API Tokens -> Edit zone DNS${C_RESET}"
      echo -e "  ${C_CYAN}└────────────────────────────────────────────────────────────────────┘${C_RESET}"

      local attempt=1
      while [ "${attempt}" -le 2 ]; do
        local entered=""
        entered="$(_spx_read_secret_or_input "$(echo -e "  ${C_CYAN}?${C_RESET} Paste Cloudflare API Token ${C_DIM}(or press Enter to skip DNS auto-sync)${C_RESET}: ")")"
        if [ -z "${entered}" ]; then
          echo -e "  ${C_YELLOW}[INFO]${C_RESET} Skipped Cloudflare DNS sync (you can add CF_DNS_API_TOKEN to /etc/sparrowx/cf.env anytime)."
          CF_DNS_SYNC_SUMMARY="Skipped by user (no token)"
          return 0
        fi
        echo -e "  ${C_CYAN}[CF-DNS]${C_RESET} Verifying Cloudflare API token live for zone ${C_BOLD}${domain}${C_RESET}..."
        local vres=""
        if vres="$(_spx_verify_cf_token "${entered}" "${domain}")"; then
          echo -e "  ${C_GREEN}[✓ OK]${C_RESET} Cloudflare API verified: ${C_WHITE}${vres#OK|}${C_RESET}"
          _spx_save_cf_token "${entered}"
          cf_tok="${entered}"
          token_valid="yes"
          echo -e "  ${C_GREEN}[✓ OK]${C_RESET} Token securely persisted to /etc/sparrowx/cf.env (chmod 600)"
          break
        else
          echo -e "  ${C_RED}[✗ ERR]${C_RESET} Cloudflare rejected token: ${C_YELLOW}${vres#ERR|}${C_RESET}"
          if [ "${attempt}" -eq 1 ]; then
            echo -e "  ${C_DIM}        Check Zone:DNS:Edit permission for ${domain} and try again (or press Enter to skip).${C_RESET}"
          fi
        fi
        attempt=$((attempt + 1))
      done

      if [ "${token_valid}" != "yes" ]; then
        CF_DNS_SYNC_SUMMARY="Skipped (token rejected by Cloudflare API)"
        return 0
      fi
    else
      echo -e "  ${C_YELLOW}[CF-DNS]${C_RESET} No CF_DNS_API_TOKEN configured (auto/non-interactive mode) — skipping DNS sync."
      CF_DNS_SYNC_SUMMARY="Not configured (run interactively or set /etc/sparrowx/cf.env)"
      return 0
    fi
  fi

  # Execute live Cloudflare DNS sync (streaming EVERY API response directly to user!)
  if [ -f "${sync_script}" ]; then
    echo -e "  ${C_CYAN}[CF-DNS]${C_RESET} Syncing Cloudflare DNS records for ${C_BOLD}${domain}${C_RESET} -> ${C_BOLD}${target_ip}${C_RESET} (live API output)..."
    local cf_out_file
    cf_out_file="$(mktemp /tmp/sparrowx-cfdns.XXXXXX.log 2>/dev/null || echo "/tmp/sparrowx-cfdns.$$.log")"
    CF_DNS_API_TOKEN="${cf_tok}" INSTALL_DIR="${install_dir}" SPARROWX_DOMAIN="${domain}" SPARROWX_PUBLIC_IP="${target_ip}" \
      bash "${sync_script}" 2>&1 | tee "${cf_out_file}"
    local sync_rc="${PIPESTATUS[0]:-0}"
    local done_line=""
    done_line="$(grep -E 'Done:' "${cf_out_file}" 2>/dev/null | tail -n1 | sed -E 's/^[[:space:]]*\[CF-DNS\][[:space:]]*//' || true)"
    rm -f "${cf_out_file}" 2>/dev/null || true
    if [ "${sync_rc}" -eq 0 ] && [ -n "${done_line}" ]; then
      CF_DNS_SYNC_SUMMARY="SYNCED -> ${target_ip} (${done_line})"
    elif [ "${sync_rc}" -eq 0 ]; then
      CF_DNS_SYNC_SUMMARY="SYNCED -> ${target_ip}"
    else
      CF_DNS_SYNC_SUMMARY="WARN (sync exited ${sync_rc}; check token permissions)"
    fi
  else
    CF_DNS_SYNC_SUMMARY="Skipped (deploy/cf-dns-sync.sh not present yet)"
  fi
  export CF_DNS_SYNC_SUMMARY
}

# ==============================================================================
# 4. COMPLETE FINAL SUMMARY DASHBOARD (LIVE HTTP PROBES + ALL LOGINS & CREDS)
# ==============================================================================
_spx_probe_http_badge() {
  local host_dom="$1"
  local path="${2:-/}"
  local https_p="${HTTPS_PORT:-443}"
  local expect_redirect="${3:-no}"
  local code="000"
  code="$(curl -sk -o /dev/null -w "%{http_code}" --max-time 4 -H "Host: ${host_dom}" "https://127.0.0.1:${https_p}${path}" 2>/dev/null || echo "000")"
  if [ "${expect_redirect}" = "yes" ] && { [ "${code}" = "301" ] || [ "${code}" = "302" ]; }; then
    echo -e "${C_CYAN}HTTP ${code} -> netsec${C_RESET}|HTTP ${code} -> netsec"
  elif echo "${code}" | grep -qE "^(200|301|302|307|308)$"; then
    echo -e "${C_GREEN}LIVE (HTTP ${code})${C_RESET}|LIVE (HTTP ${code})"
  elif echo "${code}" | grep -qE "^(401|403)$"; then
    echo -e "${C_GREEN}AUTH (HTTP ${code})${C_RESET}|AUTH (HTTP ${code})"
  else
    echo -e "${C_YELLOW}CHECK (HTTP ${code})${C_RESET}|CHECK (HTTP ${code})"
  fi
}

print_sparrowx_full_summary() {
  local mode_title="${1:-SPARROWX FULL-STACK DEPLOYMENT COMPLETE}"
  local extra_stat_label="${2:-Auto-Healed Fixes}"
  local extra_stat_val="${3:-0 issue(s)}"
  local install_dir="${INSTALL_DIR:-/opt/sparrowxdbs}"
  local domain="${SPARROWX_DOMAIN:-${DOMAIN_ROOT:-sparrowx.net}}"
  local pub_ip="${SPARROWX_PUBLIC_IP:-${DETECTED_IP:-127.0.0.1}}"
  local http_p="${HTTP_PORT:-80}"
  local https_p="${HTTPS_PORT:-443}"
  local app_p="${APP_HOST_PORT:-3000}"
  local pgrst_p="${PGRST_HOST_PORT:-3001}"
  local pg_p="${PG_HOST_PORT:-5432}"
  local netsec_p="${NETSEC_PORT:-3006}"
  local ptero_p="${PTERO_PORT:-8090}"

  local http_sfx="" https_sfx=""
  [ "${http_p}" != "80" ] && http_sfx=":${http_p}"
  [ "${https_p}" != "443" ] && https_sfx=":${https_p}"

  local d_studio="${DOMAIN_STUDIO:-db.${domain}}"
  local d_sec="${DOMAIN_SEC:-sec.${domain}}"
  local d_file="${DOMAIN_FILE:-file.${domain}}"
  local d_pass="${DOMAIN_PASSWORD:-password.${domain}}"
  local d_api="${DOMAIN_API:-api.${domain}}"
  local d_infra="${DOMAIN_INFRA:-infra.${domain}}"
  local d_ai="${DOMAIN_AI:-ai.${domain}}"
  local d_deploy="${DOMAIN_DEPLOY:-deploy.${domain}}"
  local d_dpdp="${DOMAIN_DPDP:-dpdp.${domain}}"
  local d_agents="${DOMAIN_AGENTS:-agents.${domain}}"
  local d_netsec="${DOMAIN_NETSEC:-netsec.${domain}}"
  local d_gamesec="${DOMAIN_GAMESEC:-gamesec.${domain}}"
  local d_game_web="${DOMAIN_GAME_WEB:-game.${domain}}"
  local d_game_dash="${DOMAIN_GAME_DASH:-game.dash.${domain}}"
  local d_game_panel="${DOMAIN_GAME:-game.panel.${domain}}"
  local d_php="${DOMAIN_PHP:-php.${domain}}"

  # Live internal service checks
  local app_code pgrst_code netsec_db_status pg_status git_rev ctr_running ctr_total
  app_code="$(curl -fsS -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:${app_p}/api/v1/health" 2>/dev/null || echo "000")"
  pgrst_code="$(curl -fsS -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:${pgrst_p}/" 2>/dev/null || echo "000")"
  git_rev="$(git -C "${install_dir}" rev-parse --short HEAD 2>/dev/null || echo "local")"

  pg_status="CHECK"
  if command -v docker >/dev/null 2>&1 && docker exec sparrowx-postgres pg_isready -U "${POSTGRES_USER:-sparrowx}" -d "${POSTGRES_DB:-sparrowx_db}" -q >/dev/null 2>&1; then
    pg_status="ONLINE (127.0.0.1:${pg_p})"
  fi

  netsec_db_status="CHECK"
  if command -v docker >/dev/null 2>&1 && docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-netsec"; then
    if docker exec sparrowx-netsec node -e "const {Client}=require('pg');const c=new Client({host:process.env.POSTGRES_HOST,port:Number(process.env.POSTGRES_PORT||5432),user:process.env.POSTGRES_USER,password:process.env.POSTGRES_PASSWORD,database:process.env.POSTGRES_DB,connectionTimeoutMillis:3000});c.connect().then(()=>c.query('SELECT 1')).then(()=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1));" 2>/dev/null; then
      netsec_db_status="PG AUTH VERIFIED (sparrowx-netsec -> postgres)"
    else
      netsec_db_status="CONTAINER UP (CHECK PG AUTH)"
    fi
  elif systemctl is-active --quiet sparrowx-netsec.service 2>/dev/null; then
    netsec_db_status="SYSTEMD ACTIVE (:${netsec_p})"
  fi

  ctr_running=0; ctr_total=0
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    ctr_running="$(docker ps --filter name=sparrowx --format '{{.Names}}' 2>/dev/null | wc -l | tr -d '[:space:]')"
    ctr_total="$(docker ps -a --filter name=sparrowx --format '{{.Names}}' 2>/dev/null | wc -l | tr -d '[:space:]')"
  fi

  # Query registered Master Portal admins (if any exist in Postgres)
  local registered_admins=""
  if command -v docker >/dev/null 2>&1 && docker ps --filter status=running --format '{{.Names}}' 2>/dev/null | grep -Fxq "sparrowx-postgres"; then
    registered_admins="$(docker exec -e PGPASSWORD="${POSTGRES_PASSWORD:-}" sparrowx-postgres \
      psql -h 127.0.0.1 -U "${POSTGRES_USER:-sparrowx}" -d "${POSTGRES_DB:-sparrowx_db}" -tAc \
      "SELECT email FROM public.app_users WHERE role IN ('admin','superadmin','owner','developer') ORDER BY created_at ASC LIMIT 3;" 2>/dev/null \
      | tr '\n' ',' | sed 's/,$//; s/,/, /g' || true)"
  fi

  # Check optional integrations status
  local st_cf st_google st_github st_pve st_upi st_discord st_ai
  if [ -s "/etc/sparrowx/cf.env" ] && grep -qE '^CF_DNS_API_TOKEN=.+' /etc/sparrowx/cf.env 2>/dev/null; then
    st_cf="CONFIGURED (/etc/sparrowx/cf.env)"
  elif [ -n "${CF_DNS_API_TOKEN:-}" ]; then
    st_cf="CONFIGURED (.env)"
  else
    st_cf="NOT CONFIGURED (re-run interactively to set)"
  fi
  st_google="$( [ -n "${GOOGLE_CLIENT_ID:-}" ] && echo "CONFIGURED" || echo "NOT CONFIGURED (optional)" )"
  st_github="$( [ -n "${GITHUB_CLIENT_ID:-}" ] && echo "CONFIGURED" || echo "NOT CONFIGURED (optional)" )"
  st_pve="$( { [ -n "${PROXMOX_API_URL:-}" ] || [ -n "${PVE_API_URL:-}" ]; } && echo "CONFIGURED" || echo "NOT CONFIGURED (optional — Proxmox KVM VMs)" )"
  st_upi="$( [ -n "${SPARROWX_UPI_BRIDGE_SECRET:-}" ] && echo "CONFIGURED" || echo "NOT CONFIGURED (optional — UPI auto-verify)" )"
  st_discord="$( { [ -n "${SPARROWX_DISCORD_WEBHOOK_URL:-}" ] || [ -n "${SPARROWX_DISCORD_SECURITY_WEBHOOK_URL:-}" ]; } && echo "CONFIGURED" || echo "NOT CONFIGURED (optional — NOC alerts)" )"
  st_ai="$( { [ -n "${SPARROWX_AI_KEY:-}" ] || [ -n "${GEMINI_API_KEY:-}" ]; } && echo "CONFIGURED" || echo "NOT CONFIGURED (optional — AI Carbon)" )"

  local has_ptero="no"
  if [ -d "/var/www/pterodactyl" ] && [ -f "/var/www/pterodactyl/artisan" ]; then
    has_ptero="yes"
  fi

  local ai_mgr_svc="NOT INSTALLED"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet sparrowx-ai-manager.service 2>/dev/null; then
    ai_mgr_svc="ACTIVE (autonomous 60s regulator)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl is-enabled --quiet sparrowx-ai-manager.service 2>/dev/null; then
    ai_mgr_svc="ENABLED (starting)"
  fi

  local bak_svc="NOT INSTALLED" bak_arc="${install_dir}/infra-backup/sparrowx-infra-latest.tar.gz" bak_sz="pending"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet sparrowx-backup-agent.service 2>/dev/null; then
    bak_svc="ACTIVE (every ${SPARROWX_BACKUP_INTERVAL:-5}s)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl is-enabled --quiet sparrowx-backup-agent.service 2>/dev/null; then
    bak_svc="ENABLED (starting)"
  fi
  if [ -f "${bak_arc}" ]; then
    bak_sz="$(du -sh "${bak_arc}" 2>/dev/null | awk '{print $1}' || echo '?')"
  fi

  local summary_file="/root/.sparrowx-credentials-summary.txt"
  local tmp_plain
  tmp_plain="$(mktemp /tmp/sparrowx-summary.XXXXXX.txt 2>/dev/null || echo "/tmp/sparrowx-summary.$$.txt")"

  {
    echo "=============================================================================="
    echo "SPARROWX MASTER DEPLOYMENT & CREDENTIALS SUMMARY"
    echo "Generated: $(date -u '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || date)"
    echo "=============================================================================="
    echo "Mode             : ${mode_title}"
    echo "Git Commit       : ${git_rev} (origin/main)"
    echo "Server Public IP : ${pub_ip} (source: ${DETECTED_IP_SOURCE})"
    echo "Primary Domain   : ${domain}"
    echo "Cloudflare DNS   : ${CF_DNS_SYNC_SUMMARY}"
    echo "Docker Fleet     : ${ctr_running}/${ctr_total} sparrowx containers running"
    echo "${extra_stat_label} : ${extra_stat_val}"
    echo ""
    echo "--- LIVE SERVICE URLS ---"
  } > "${tmp_plain}"

  echo ""
  echo -e "${C_GREEN}╔════════════════════════════════════════════════════════════════════════════╗${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}✅ ${mode_title}${C_RESET}"
  echo -e "${C_GREEN}╠════════════════════════════════════════════════════════════════════════════╣${C_RESET}"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_WHITE}%s${C_RESET}\n" "Server Public IPv4" "${pub_ip} (${DETECTED_IP_SOURCE})"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_CYAN}%s${C_RESET}\n" "Cloudflare DNS Sync" "${CF_DNS_SYNC_SUMMARY}"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_WHITE}%s${C_RESET}\n" "Git Commit / Fleet" "${git_rev} (origin/main) | ${ctr_running}/${ctr_total} containers running"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_WHITE}%s${C_RESET}\n" "${extra_stat_label}" "${extra_stat_val}"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_WHITE}%s${C_RESET}\n" "Core Health" "App:HTTP ${app_code} | PostgREST:HTTP ${pgrst_code} | PG:${pg_status}"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_WHITE}%s${C_RESET}\n" "NetSec Guard DB" "${netsec_db_status}"
  printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_GREEN}%s${C_RESET} ${C_DIM}| Archive: %s (%s)${C_RESET}\n" "5s Infra Backup Agent" "${bak_svc}" "${bak_arc}" "${bak_sz}"
  if [ -n "${RESTORE_APPLIED_SUMMARY:-}" ]; then
    printf "${C_GREEN}║${C_RESET}  ${C_BOLD}%-22s${C_RESET} : ${C_CYAN}%s${C_RESET}\n" "Migration Auto-Restore" "${RESTORE_APPLIED_SUMMARY}"
  fi
  echo -e "${C_GREEN}╠════════════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}LIVE SERVICE ENDPOINTS (REAL-TIME HTTPS PROBE RESULTS):${C_RESET}"

  local -a endpoint_rows=(
    "Master Portal|${domain}|/|no"
    "Cloud DB Studio|${d_studio}|/|no"
    "Shield WAF / SOC|${d_sec}|/|no"
    "File Drop / Vault|${d_file}|/|no"
    "Offline Keys|${d_pass}|/|no"
    "REST API Gateway|${d_api}|/|no"
    "Cloud Infra|${d_infra}|/|no"
    "AI Gateway|${d_ai}|/|no"
    "Deploy PaaS|${d_deploy}|/|no"
    "DPDP Compliance|${d_dpdp}|/|no"
    "Agents Runtime|${d_agents}|/|no"
    "NetSec Guard|${d_netsec}|/|no"
    "NetSec Login|${d_netsec}|/login|no"
    "GameSec (Retired)|${d_gamesec}|/|yes"
    "Game Hosting|${d_game_web}|/|no"
    "Game Client Dash|${d_game_dash}|/|no"
    "phpMyAdmin|${d_php}|/|no"
  )
  if [ "${has_ptero}" = "yes" ]; then
    endpoint_rows+=("Pterodactyl Panel|${d_game_panel}|/|no")
  fi

  local row lbl dom pth redir probe_res col_badge plain_badge url_disp
  for row in "${endpoint_rows[@]}"; do
    IFS='|' read -r lbl dom pth redir <<< "${row}"
    probe_res="$(_spx_probe_http_badge "${dom}" "${pth}" "${redir}")"
    col_badge="${probe_res%%|*}"
    plain_badge="${probe_res#*|}"
    url_disp="https://${dom}${https_sfx}${pth%/}"
    printf "${C_GREEN}║${C_RESET}   • ${C_BOLD}%-18s${C_RESET} %-36s %b\n" "${lbl}" "${url_disp}" "${col_badge}"
    printf "  %-20s : %-38s [%s]\n" "${lbl}" "${url_disp}" "${plain_badge}" >> "${tmp_plain}"
  done
  if [ "${has_ptero}" != "yes" ]; then
    printf "${C_GREEN}║${C_RESET}   • ${C_DIM}%-18s %-36s (run ./setup.sh --ptero to install)${C_RESET}\n" "Pterodactyl Panel" "https://${d_game_panel}${https_sfx}"
  fi
  printf "${C_GREEN}║${C_RESET}   • ${C_BOLD}%-18s${C_RESET} http://%s%s\n" "Direct Server IP" "${pub_ip}" "${http_sfx}"

  echo -e "${C_GREEN}╠════════════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_YELLOW}ALL LOGINS, CREDENTIALS & DATABASE INFO:${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   ${C_CYAN}[Master Portal & NetSec SSO]${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • Master Login URL  : ${C_WHITE}https://${domain}${https_sfx}/login${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • NetSec Login URL  : ${C_WHITE}https://${d_netsec}${https_sfx}/login${C_RESET} ${C_DIM}(Master SSO + Local Auth)${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • Admin Email       : ${C_CYAN}${SPARROWX_ADMIN_EMAIL:-admin@${domain}}${C_RESET}"
  if [ -n "${registered_admins}" ]; then
    echo -e "${C_GREEN}║${C_RESET}    • Active DB Admins  : ${C_GREEN}${registered_admins}${C_RESET}"
  else
    echo -e "${C_GREEN}║${C_RESET}    • First Admin Setup : ${C_DIM}Sign up / sign in at https://${domain}${https_sfx}/login${C_RESET}"
  fi
  echo -e "${C_GREEN}║${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   ${C_MAGENTA}[Sovereign PostgreSQL 16 & PostgREST API]${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • PostgreSQL Host   : ${C_WHITE}127.0.0.1:${pg_p}${C_RESET} ${C_DIM}(Docker: sparrowx-postgres:5432)${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • Database / User   : ${C_WHITE}${POSTGRES_DB:-sparrowx_db} / ${POSTGRES_USER:-sparrowx}${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • Postgres Password : ${C_YELLOW}${POSTGRES_PASSWORD:-<check .env>}${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}    • PostgREST API     : ${C_WHITE}http://127.0.0.1:${pgrst_p}${C_RESET} ${C_DIM}| https://${domain}${https_sfx}/rest/v1/${C_RESET}"
  if [ "${has_ptero}" = "yes" ]; then
    echo -e "${C_GREEN}║${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}   ${C_GREEN}[Pterodactyl Game Panel & MariaDB / phpMyAdmin]${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • Panel Login URL   : ${C_WHITE}https://${d_game_panel}${https_sfx}${C_RESET} ${C_DIM}(Internal :${ptero_p})${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • Panel Admin Email : ${C_CYAN}${PTERO_ADMIN_EMAIL:-admin@${domain}}${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • Panel Admin User  : ${C_CYAN}${PTERO_ADMIN_USER:-admin}${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • Panel Admin Pass  : ${C_YELLOW}${PTERO_ADMIN_PASSWORD:-(run ./fix.sh to sync/reset)}${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • phpMyAdmin URL    : ${C_WHITE}https://${d_php}${https_sfx}${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • MariaDB Host / DB : ${C_WHITE}127.0.0.1:3306 / ${PTERO_DB_NAME:-panel}${C_RESET}"
    echo -e "${C_GREEN}║${C_RESET}    • MariaDB User/Pass : ${C_WHITE}${PTERO_DB_USER:-pterodactyl}${C_RESET} / ${C_YELLOW}${PTERO_DB_PASSWORD:-(check /var/www/pterodactyl/.env)}${C_RESET}"
  fi
  echo -e "${C_GREEN}╠════════════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}INTEGRATIONS & OPTIONAL FEATURES STATUS:${C_RESET}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Encrypted Vault" "${SECRETS_VAULT_SUMMARY}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Cloudflare Auto-DNS" "${st_cf}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Google / GitHub OAuth" "${st_google} / ${st_github}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Proxmox VE KVM API" "${st_pve}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "SparrowX AI / Gemini" "${st_ai}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "AI Ops Manager" "${ai_mgr_svc}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Direct UPI Bridge" "${st_upi}"
  printf "${C_GREEN}║${C_RESET}   • %-22s : %s\n" "Discord NOC Alerts" "${st_discord}"
  echo -e "${C_GREEN}╠════════════════════════════════════════════════════════════════════════════╣${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}  ${C_BOLD}${C_WHITE}SAVED FILES & SINGLE-COMMAND OPERATIONS:${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • All Credentials   : ${C_WHITE}${summary_file}${C_RESET} ${C_DIM}(chmod 600)${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • Live Infra Backup : ${C_WHITE}${bak_arc}${C_RESET} ${C_DIM}(${bak_sz} | every 5s)${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • Shift to New VPS  : ${C_DIM}Download archive -> put in /opt/sparrowxdbs/infra-backup/ -> run setup.sh${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • Env / Vault / CF  : ${C_WHITE}${install_dir}/.env${C_RESET} ${C_DIM}| /etc/sparrowx/app.env | /etc/sparrowx/cf.env${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • 1-Command Deploy  : ${C_CYAN}curl -sSL https://raw.githubusercontent.com/sparrowxtech/sparrowxdbs/main/setup.sh | sudo bash${C_RESET}"
  echo -e "${C_GREEN}║${C_RESET}   • CLI Operations    : ${C_BOLD}sparrowx-update${C_RESET} | ${C_BOLD}sparrowx-manager status${C_RESET} | ${C_BOLD}sparrowx-vault status${C_RESET} | ${C_BOLD}sparrowx-fix${C_RESET} | ${C_BOLD}sparrowx-backup status${C_RESET}"
  echo -e "${C_GREEN}╚════════════════════════════════════════════════════════════════════════════╝${C_RESET}"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo ""
    echo -e "  ${C_BOLD}${C_WHITE}Live Docker Container Fleet:${C_RESET}"
    docker ps -a --filter name=sparrowx --format "  {{.Names}}\t{{.Status}}\t{{.Ports}}" 2>/dev/null || true
  fi

  # Save plain-text credentials summary securely to /root/.sparrowx-credentials-summary.txt
  {
    echo ""
    echo "--- CREDENTIALS & LOGINS ---"
    echo "Master Login URL  : https://${domain}${https_sfx}/login"
    echo "NetSec Login URL  : https://${d_netsec}${https_sfx}/login"
    echo "Admin Email       : ${SPARROWX_ADMIN_EMAIL:-admin@${domain}}"
    [ -n "${registered_admins}" ] && echo "Active DB Admins  : ${registered_admins}"
    echo ""
    echo "PostgreSQL Host   : 127.0.0.1:${pg_p}"
    echo "PostgreSQL DB     : ${POSTGRES_DB:-sparrowx_db}"
    echo "PostgreSQL User   : ${POSTGRES_USER:-sparrowx}"
    echo "PostgreSQL Pass   : ${POSTGRES_PASSWORD:-}"
    echo "PostgreSQL URI    : postgresql://${POSTGRES_USER:-sparrowx}:${POSTGRES_PASSWORD:-}@127.0.0.1:${pg_p}/${POSTGRES_DB:-sparrowx_db}"
    echo "PostgREST URL     : http://127.0.0.1:${pgrst_p}"
    echo "JWT Secret        : ${SPARROWX_JWT_SECRET:-}"
    echo "Master SSO Secret : ${SPARROWX_MASTER_SSO_SECRET:-}"
    if [ "${has_ptero}" = "yes" ]; then
      echo ""
      echo "Pterodactyl URL   : https://${d_game_panel}${https_sfx}"
      echo "Pterodactyl Email : ${PTERO_ADMIN_EMAIL:-admin@${domain}}"
      echo "Pterodactyl User  : ${PTERO_ADMIN_USER:-admin}"
      echo "Pterodactyl Pass  : ${PTERO_ADMIN_PASSWORD:-}"
      echo "phpMyAdmin URL    : https://${d_php}${https_sfx}"
      echo "MariaDB Host/DB   : 127.0.0.1:3306 / ${PTERO_DB_NAME:-panel}"
      echo "MariaDB User      : ${PTERO_DB_USER:-pterodactyl}"
      echo "MariaDB Pass      : ${PTERO_DB_PASSWORD:-}"
    fi
    echo ""
    echo "--- INTEGRATIONS ---"
    echo "Encrypted Vault   : ${SECRETS_VAULT_SUMMARY}"
    echo "Cloudflare DNS    : ${st_cf}"
    echo "Google OAuth      : ${st_google}"
    echo "GitHub OAuth      : ${st_github}"
    echo "Proxmox VE API    : ${st_pve}"
    echo "SparrowX AI/Gemini: ${st_ai}"
    echo "Direct UPI Bridge : ${st_upi}"
    echo "Discord NOC       : ${st_discord}"
    echo ""
    echo "--- 5-SECOND INFRA BACKUP AGENT ---"
    echo "Daemon Status     : ${bak_svc}"
    echo "Backup Archive    : ${bak_arc} (${bak_sz})"
    [ -n "${RESTORE_APPLIED_SUMMARY:-}" ] && echo "Migration Restore : ${RESTORE_APPLIED_SUMMARY}"
    echo "Download Command  : scp root@${pub_ip}:${bak_arc} ."
  } >> "${tmp_plain}"

  if cp -f "${tmp_plain}" "${summary_file}" 2>/dev/null; then
    chmod 600 "${summary_file}" 2>/dev/null || true
  fi
  rm -f "${tmp_plain}" 2>/dev/null || true
}

_spx_purge_stale_docker_web_nat() {
  local nginx_ip="" rule_spec=""
  nginx_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{"\n"}}{{end}}' sparrowx-nginx 2>/dev/null | awk 'NF{print; exit}' || true)"
  [ -n "${nginx_ip}" ] || return 0
  while read -r rule_spec; do
    [ -z "${rule_spec}" ] && continue
    if ! printf '%s' "${rule_spec}" | grep -qF -- "--to-destination ${nginx_ip}:"; then
      # shellcheck disable=SC2086
      iptables -w -t nat ${rule_spec} >/dev/null 2>&1 || true
    fi
  done < <(iptables -w -t nat -S DOCKER 2>/dev/null | grep -E " --dport (80|443|${HTTP_PORT:-80}|${HTTPS_PORT:-443}) " | sed 's/^-A /-D /' || true)
  while read -r rule_spec; do
    [ -z "${rule_spec}" ] && continue
    if ! printf '%s' "${rule_spec}" | grep -qF -- "-d ${nginx_ip}/32 "; then
      # shellcheck disable=SC2086
      iptables -w -t filter ${rule_spec} >/dev/null 2>&1 || true
    fi
  done < <(iptables -w -t filter -S DOCKER 2>/dev/null | grep -E " --dport (80|443|${HTTP_PORT:-80}|${HTTPS_PORT:-443}) " | sed 's/^-A /-D /' || true)
}

# Self-heal Docker iptables chains (DOCKER / DOCKER-FORWARD) if wiped by UFW/nftables reload or OS updates
ensure_docker_iptables_healthy() {
  local force_heal="${1:-}"
  command -v docker >/dev/null 2>&1 || return 0
  command -v iptables >/dev/null 2>&1 || return 0
  docker info >/dev/null 2>&1 || return 0

  if [ -f /etc/docker/daemon.json ] && grep -Eq '"iptables"[[:space:]]*:[[:space:]]*false' /etc/docker/daemon.json 2>/dev/null; then
    return 0
  fi

  local needs_heal="no"
  local docker_ver="" docker_major="0"
  docker_ver="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"
  docker_major="${docker_ver%%.*}"
  case "${docker_major}" in
    ''|*[!0-9]*) docker_major=0 ;;
  esac

  if [ "${force_heal}" = "--force" ]; then
    needs_heal="yes"
  elif ! iptables -w -t filter -nL DOCKER >/dev/null 2>&1 || ! iptables -w -t nat -nL DOCKER >/dev/null 2>&1; then
    needs_heal="yes"
  elif [ "${docker_major}" -ge 28 ] && ! iptables -w -t filter -nL DOCKER-FORWARD >/dev/null 2>&1; then
    needs_heal="yes"
  elif command -v journalctl >/dev/null 2>&1 && journalctl -u docker --since "2 minutes ago" 2>/dev/null | grep -qE "No chain/target/match by that name|DOCKER-FORWARD|Failed to Setup IP tables"; then
    needs_heal="yes"
  fi

  _spx_purge_stale_docker_web_nat

  [ "${needs_heal}" = "yes" ] || return 0

  if declare -F log_fix >/dev/null 2>&1; then
    log_fix "Docker iptables chains (DOCKER / DOCKER-FORWARD) missing — restarting docker daemon to restore bridge networking"
  elif declare -F log_warn >/dev/null 2>&1; then
    log_warn "Docker iptables chains (DOCKER / DOCKER-FORWARD) missing — restarting docker daemon to restore bridge networking"
  else
    echo "Docker iptables chains (DOCKER / DOCKER-FORWARD) missing — restarting docker daemon to restore bridge networking"
  fi

  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart docker >/dev/null 2>&1 || service docker restart >/dev/null 2>&1 || true
  else
    service docker restart >/dev/null 2>&1 || true
  fi

  local _i
  for _i in $(seq 1 20); do
    if docker info >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done

  if iptables -w -t filter -nL DOCKER >/dev/null 2>&1 && { [ "${docker_major}" -lt 28 ] || iptables -w -t filter -nL DOCKER-FORWARD >/dev/null 2>&1; }; then
    local _ctr
    for _ctr in sparrowx-postgres sparrowx-postgrest sparrowx-redis sparrowx-app sparrowx-nginx sparrowx-phpmyadmin sparrowx-netsec; do
      if docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "${_ctr}"; then
        if [ "$(docker inspect -f '{{.State.Running}}' "${_ctr}" 2>/dev/null || echo "false")" != "true" ]; then
          docker start "${_ctr}" >/dev/null 2>&1 || true
        fi
      fi
    done
    if [ -x /usr/local/sbin/sparrowx-wg-heal.sh ]; then
      bash /usr/local/sbin/sparrowx-wg-heal.sh --once >/dev/null 2>&1 || true
    fi
    _spx_purge_stale_docker_web_nat
    if declare -F log_ok >/dev/null 2>&1; then
      log_ok "Docker iptables bridge chains restored cleanly"
    else
      echo "Docker iptables bridge chains restored cleanly"
    fi
    return 0
  fi

  if declare -F log_warn >/dev/null 2>&1; then
    log_warn "Docker restarted, but iptables chains still need attention — check 'iptables -t filter -nL DOCKER-FORWARD' & 'journalctl -u docker'"
  else
    echo "Docker restarted, but iptables chains still need attention — check 'iptables -t filter -nL DOCKER-FORWARD' & 'journalctl -u docker'"
  fi
  return 1
}
