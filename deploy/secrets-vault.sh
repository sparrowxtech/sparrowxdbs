#!/usr/bin/env bash
# ==============================================================================
# SPARROWX ENCRYPTED SECRETS VAULT (AES-256-CBC + PBKDF2-HMAC-SHA256 + SHA256)
# ==============================================================================
# Stores API keys, OAuth secrets, Cloudflare/Proxmox/AI/Discord/UPI tokens in
# an encrypted Git-tracked file (deploy/secrets.vault.enc) so setup.sh &
# update.sh automatically restore all service credentials on any server without
# manually logging into each service or re-entering tokens.
#
# SECURITY MODEL:
#   - Plaintext .env / .env.local / vault.key are NEVER committed to Git.
#   - Only deploy/secrets.vault.enc (AES-256-CBC, PBKDF2 600,000 iters, SHA-256
#     integrity check) is committed to GitHub.
#   - On a VPS, once unlocked once, the vault passphrase is stored root-only at
#     /etc/sparrowx/vault.key (chmod 600) so update.sh & 5-min auto-update run
#     unattended forever.
#
# Usage:
#   sparrowx-vault encrypt [--from FILE ...] [--out FILE] [--pass PASS]
#   sparrowx-vault decrypt [--vault FILE] [--target FILE] [--no-prompt] [--pass PASS]
#   sparrowx-vault set KEY=VALUE [--vault FILE] [--pass PASS]
#   sparrowx-vault export-local [--out .env.local] [--vault FILE] [--pass PASS]
#   sparrowx-vault status [--vault FILE] [--pass PASS]
#   sparrowx-vault lock
# ==============================================================================
set -uo pipefail

SCRIPT_SOURCE="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "${SCRIPT_SOURCE}")" 2>/dev/null && pwd || pwd)"

if [ -n "${INSTALL_DIR:-}" ] && [ -d "${INSTALL_DIR}" ]; then
  REPO_DIR="${INSTALL_DIR}"
elif [ "$(basename "${SCRIPT_DIR}")" = "deploy" ]; then
  REPO_DIR="$(cd "${SCRIPT_DIR}/.." 2>/dev/null && pwd || pwd)"
elif [ -d "/opt/sparrowxdbs" ]; then
  REPO_DIR="/opt/sparrowxdbs"
else
  REPO_DIR="$(pwd)"
fi

DEFAULT_VAULT_FILE="${REPO_DIR}/deploy/secrets.vault.enc"
HOST_KEY_FILE="${SPARROWX_VAULT_KEY_FILE:-/etc/sparrowx/vault.key}"
HOST_APP_ENV="${SPARROWX_APP_ENV_FILE:-/etc/sparrowx/app.env}"
HOST_CF_ENV="${SPARROWX_CF_ENV_FILE:-/etc/sparrowx/cf.env}"
PBKDF2_ITERS=600000
VAULT_MAGIC="# SPARROWX_SECRETS_VAULT_V1"

C_RESET="\033[0m"
C_BOLD="\033[1m"
C_DIM="\033[2m"
C_GREEN="\033[1;32m"
C_CYAN="\033[1;36m"
C_YELLOW="\033[1;33m"
C_RED="\033[1;31m"
C_WHITE="\033[1;37m"

log_v_info() { echo -e "  ${C_CYAN}[VAULT]${C_RESET} $*"; }
log_v_ok()   { echo -e "  ${C_GREEN}[VAULT OK]${C_RESET} $*"; }
log_v_warn() { echo -e "  ${C_YELLOW}[VAULT WARN]${C_RESET} $*"; }
log_v_err()  { echo -e "  ${C_RED}[VAULT ERR]${C_RESET} $*" >&2; }

TMP_FILES=()
cleanup_tmp() {
  local f
  for f in "${TMP_FILES[@]:-}"; do
    [ -n "${f}" ] && [ -e "${f}" ] && rm -f "${f}" 2>/dev/null || true
  done
}
trap cleanup_tmp EXIT INT TERM

mk_secure_tmp() {
  local t
  t="$(mktemp /tmp/spx-vault.XXXXXX 2>/dev/null || mktemp "${TMPDIR:-/tmp}/spx-vault.XXXXXX")"
  chmod 600 "${t}" 2>/dev/null || true
  TMP_FILES+=("${t}")
  printf '%s' "${t}"
}

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file}" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file}" | awk '{print $1}'
  else
    openssl dgst -sha256 "${file}" | awk '{print $NF}'
  fi
}

can_prompt_tty() {
  [ "${NO_PROMPT:-false}" = "true" ] && return 1
  [ "${AUTO_MODE:-false}" = "true" ] && return 1
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    return 0
  fi
  [ -t 0 ] && return 0
  return 1
}

read_hidden_pass() {
  local prompt_msg="$1"
  local val=""
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    printf "%b" "${prompt_msg}" > /dev/tty
    IFS= read -rs val < /dev/tty || true
    printf "\n" > /dev/tty
  elif [ -t 0 ]; then
    printf "%b" "${prompt_msg}" >&2
    IFS= read -rs val || true
    printf "\n" >&2
  fi
  printf '%s' "${val}" | tr -d '\r\n'
}

resolve_passphrase() {
  local mode="${1:-decrypt}" # decrypt | encrypt
  if [ -n "${CLI_PASS:-}" ]; then
    printf '%s' "${CLI_PASS}"
    return 0
  fi
  if [ -n "${SPARROWX_VAULT_PASS:-}" ]; then
    printf '%s' "${SPARROWX_VAULT_PASS}"
    return 0
  fi
  if [ -s "${HOST_KEY_FILE}" ] && [ -r "${HOST_KEY_FILE}" ]; then
    tr -d '\r\n' < "${HOST_KEY_FILE}"
    return 0
  fi
  if ! can_prompt_tty; then
    return 1
  fi
  if [ "${mode}" = "encrypt" ]; then
    local p1 p2
    p1="$(read_hidden_pass "  ${C_CYAN}?${C_RESET} Enter SparrowX Vault Passphrase (min 8 chars): ")"
    if [ "${#p1}" -lt 8 ]; then
      log_v_err "Passphrase must be at least 8 characters."
      return 1
    fi
    p2="$(read_hidden_pass "  ${C_CYAN}?${C_RESET} Confirm SparrowX Vault Passphrase: ")"
    if [ "${p1}" != "${p2}" ]; then
      log_v_err "Passphrases do not match."
      return 1
    fi
    printf '%s' "${p1}"
    return 0
  else
    local p
    p="$(read_hidden_pass "  ${C_CYAN}?${C_RESET} Enter SparrowX Vault Passphrase to unlock API keys ${C_DIM}(Enter to skip)${C_RESET}: ")"
    [ -n "${p}" ] || return 1
    printf '%s' "${p}"
    return 0
  fi
}

persist_host_key_if_writable() {
  local pass="$1"
  [ "${NO_SAVE_KEY:-false}" = "true" ] && return 0
  [ -n "${pass}" ] || return 0
  local key_dir
  key_dir="$(dirname "${HOST_KEY_FILE}")"
  if [ ! -d "${key_dir}" ]; then
    mkdir -p "${key_dir}" 2>/dev/null || return 0
    chmod 700 "${key_dir}" 2>/dev/null || true
  fi
  if [ -w "${key_dir}" ]; then
    (umask 077; printf '%s\n' "${pass}" > "${HOST_KEY_FILE}") 2>/dev/null || return 0
    chmod 600 "${HOST_KEY_FILE}" 2>/dev/null || true
  fi
}

# Safe KEY=VALUE upsert using ENVIRON (zero regex/backslash escaping issues)
upsert_kv_safe() {
  local target_file="$1"
  local key="$2"
  local val="$3"
  local target_dir
  target_dir="$(dirname "${target_file}")"
  mkdir -p "${target_dir}" 2>/dev/null || true
  if [ ! -f "${target_file}" ]; then
    (umask 077; : > "${target_file}")
  fi
  local tmp_out
  tmp_out="$(mk_secure_tmp)"
  SPX_K="${key}" SPX_V="${val}" awk '
    BEGIN {
      k = ENVIRON["SPX_K"];
      v = ENVIRON["SPX_V"];
      prefix = k "=";
      plen = length(prefix);
      found = 0;
    }
    substr($0, 1, plen) == prefix {
      if (!found) {
        print k "=" v;
        found = 1;
      }
      next;
    }
    { print }
    END {
      if (!found) print k "=" v;
    }
  ' "${target_file}" > "${tmp_out}"
  cp -f "${tmp_out}" "${target_file}"
  chmod 600 "${target_file}" 2>/dev/null || true
}

# Filter out host-ephemeral keys that belong per-VPS rather than in the shared GitHub vault
is_excluded_shared_key() {
  case "$1" in
    SPARROWX_PUBLIC_IP|HTTP_PORT|HTTPS_PORT|APP_HOST_PORT|PGRST_HOST_PORT|PG_HOST_PORT|PG_POOL_PORT|PTERO_PORT|GAMESEC_PORT|NETSEC_PORT|SPARROWX_VAULT_PASS|SPARROWX_OPENSSL_PASS)
      return 0 ;;
    *)
      return 1 ;;
  esac
}

is_placeholder_value() {
  local v="$1"
  case "${v}" in
    ""|"\"\""|"''"|replace_with_*|your_*|changeme|CHANGEME)
      return 0 ;;
    *)
      return 1 ;;
  esac
}

# Parse one or more env files into deduplicated sorted KEY=VALUE lines (last wins)
collect_env_payload() {
  local out_payload="$1"
  shift
  local raw_merged
  raw_merged="$(mk_secure_tmp)"
  : > "${raw_merged}"

  local src line key val
  for src in "$@"; do
    [ -f "${src}" ] || continue
    while IFS= read -r line || [ -n "${line}" ]; do
      line="${line%$'\r'}"
      # Strip optional leading 'export '
      line="${line#export }"
      case "${line}" in
        ""|\#*) continue ;;
      esac
      case "${line}" in
        *=*)
          key="${line%%=*}"
          val="${line#*=}"
          key="$(printf '%s' "${key}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
          if ! printf '%s' "${key}" | grep -qE '^[A-Za-z_][A-Za-z0-9_]*$'; then
            continue
          fi
          if [ "${ALLOW_HOST_KEYS:-false}" != "true" ] && is_excluded_shared_key "${key}"; then
            continue
          fi
          if is_placeholder_value "${val}"; then
            continue
          fi
          printf '%s=%s\n' "${key}" "${val}" >> "${raw_merged}"
          ;;
      esac
    done < "${src}"
  done

  # Deduplicate (last occurrence wins) and sort by key name
  awk '
    {
      idx = index($0, "=");
      if (idx > 1) {
        k = substr($0, 1, idx - 1);
        v = substr($0, idx + 1);
        if (!(k in seen)) {
          keys[++n] = k;
        }
        seen[k] = v;
      }
    }
    END {
      for (i = 1; i <= n; i++) {
        k = keys[i];
        print k "=" seen[k];
      }
    }
  ' "${raw_merged}" | LC_ALL=C sort -t= -k1,1 > "${out_payload}"
}

encrypt_payload_to_vault() {
  local payload_file="$1"
  local vault_file="$2"
  local pass="$3"

  local count
  count="$(wc -l < "${payload_file}" | tr -d '[:space:]')"
  if [ "${count:-0}" -eq 0 ]; then
    log_v_err "No non-empty API keys/secrets found to encrypt."
    return 1
  fi

  local digest
  digest="$(sha256_file "${payload_file}")"

  local envelope
  envelope="$(mk_secure_tmp)"
  {
    printf '%s\n' "${VAULT_MAGIC}"
    printf '# SPARROWX_VAULT_SHA256=%s\n' "${digest}"
    cat "${payload_file}"
  } > "${envelope}"

  local out_tmp
  out_tmp="$(mk_secure_tmp)"
  mkdir -p "$(dirname "${vault_file}")" 2>/dev/null || true

  if ! SPARROWX_OPENSSL_PASS="${pass}" openssl enc -aes-256-cbc -pbkdf2 -iter "${PBKDF2_ITERS}" -salt -md sha256 -base64 \
      -pass env:SPARROWX_OPENSSL_PASS -in "${envelope}" -out "${out_tmp}" 2>/dev/null; then
    log_v_err "OpenSSL encryption failed. Ensure OpenSSL 1.1.1+ / 3.x is installed."
    return 1
  fi

  # Round-trip verification before replacing vault file
  local verify_out
  verify_out="$(mk_secure_tmp)"
  if ! decrypt_vault_to_payload "${out_tmp}" "${verify_out}" "${pass}"; then
    log_v_err "Round-trip verification failed — refusing to write vault."
    return 1
  fi

  mv -f "${out_tmp}" "${vault_file}"
  chmod 644 "${vault_file}" 2>/dev/null || true
  log_v_ok "Encrypted ${count} secret(s) into ${vault_file} (AES-256-CBC + PBKDF2 ${PBKDF2_ITERS} iters + SHA-256 verified)."
  return 0
}

decrypt_vault_to_payload() {
  local vault_file="$1"
  local out_payload="$2"
  local pass="$3"

  [ -s "${vault_file}" ] || return 1

  local dec_tmp
  dec_tmp="$(mk_secure_tmp)"
  if ! SPARROWX_OPENSSL_PASS="${pass}" openssl enc -d -aes-256-cbc -pbkdf2 -iter "${PBKDF2_ITERS}" -md sha256 -base64 \
      -pass env:SPARROWX_OPENSSL_PASS -in "${vault_file}" -out "${dec_tmp}" 2>/dev/null; then
    return 1
  fi

  local first_line second_line expected_sha actual_sha
  first_line="$(head -n 1 "${dec_tmp}" | tr -d '\r')"
  second_line="$(sed -n '2p' "${dec_tmp}" | tr -d '\r')"
  if [ "${first_line}" != "${VAULT_MAGIC}" ]; then
    return 1
  fi
  expected_sha="${second_line#\# SPARROWX_VAULT_SHA256=}"
  tail -n +3 "${dec_tmp}" | tr -d '\r' > "${out_payload}"
  actual_sha="$(sha256_file "${out_payload}")"
  if [ -z "${expected_sha}" ] || [ "${expected_sha}" != "${actual_sha}" ]; then
    : > "${out_payload}"
    return 1
  fi
  return 0
}

# Read existing value for KEY from target env file (returns empty if missing)
get_existing_kv_value() {
  local target_file="$1"
  local key="$2"
  [ -f "${target_file}" ] || return 0
  SPX_K="${key}" awk '
    BEGIN {
      prefix = ENVIRON["SPX_K"] "=";
      plen = length(prefix);
    }
    substr($0, 1, plen) == prefix {
      val = substr($0, plen + 1);
      sub(/\r$/, "", val);
      print val;
      exit;
    }
  ' "${target_file}"
}

apply_payload_to_target() {
  local payload_file="$1"
  local target_env="$2"
  local sync_cf="${3:-true}"

  local before_sha="" after_sha=""
  [ -f "${target_env}" ] && before_sha="$(sha256_file "${target_env}")"

  local applied=0 preserved=0 line key val existing_val repo_env_val
  local repo_env_file="${REPO_DIR}/.env"
  while IFS= read -r line || [ -n "${line}" ]; do
    [ -n "${line}" ] || continue
    key="${line%%=*}"
    val="${line#*=}"
    if [ "${OVERWRITE_EXISTING:-false}" != "true" ]; then
      if [ -f "${target_env}" ]; then
        existing_val="$(get_existing_kv_value "${target_env}" "${key}")"
        if ! is_placeholder_value "${existing_val}"; then
          preserved=$((preserved + 1))
          continue
        fi
      fi
      # Also skip writing vault defaults into /etc/sparrowx/app.env if the operator already set
      # this key in ${REPO_DIR}/.env (otherwise app.env would shadow .env in Docker Compose).
      if [ "${sync_cf}" = "true" ] && [ -f "${repo_env_file}" ] && [ "${repo_env_file}" != "${target_env}" ]; then
        repo_env_val="$(get_existing_kv_value "${repo_env_file}" "${key}")"
        if ! is_placeholder_value "${repo_env_val}"; then
          preserved=$((preserved + 1))
          continue
        fi
      fi
    fi
    upsert_kv_safe "${target_env}" "${key}" "${val}"
    if [ "${sync_cf}" = "true" ] && [ "${key}" = "CF_DNS_API_TOKEN" ]; then
      upsert_kv_safe "${HOST_CF_ENV}" "CF_DNS_API_TOKEN" "${val}"
    fi
    applied=$((applied + 1))
  done < "${payload_file}"

  [ -f "${target_env}" ] && after_sha="$(sha256_file "${target_env}")"
  if [ "${before_sha}" != "${after_sha}" ]; then
    printf 'CHANGED|%s|%s\n' "${applied}" "${preserved}"
  else
    printf 'UNCHANGED|%s|%s\n' "${applied}" "${preserved}"
  fi
}

usage() {
  cat <<'HELP'
SparrowX Encrypted Secrets Vault (sparrowx-vault)

Store API keys & service tokens encrypted in GitHub (deploy/secrets.vault.enc)
so setup.sh and update.sh unlock and apply them automatically on any server.

Commands:
  encrypt [--from FILE ...] [--out FILE] [--pass PASS]
      Encrypt API keys from .env.local and/or /etc/sparrowx/app.env + cf.env
      into deploy/secrets.vault.enc (safe to commit to GitHub).

  decrypt [--vault FILE] [--target FILE] [--overwrite] [--no-prompt] [--no-save-key] [--pass PASS]
      Decrypt deploy/secrets.vault.enc and merge missing keys into /etc/sparrowx/app.env
      (plus CF_DNS_API_TOKEN into /etc/sparrowx/cf.env). Preserves existing non-empty
      operator-managed values unless --overwrite is passed. Caches passphrase on VPS
      at /etc/sparrowx/vault.key (chmod 600) so future updates are 100% unattended.

  set KEY=VALUE [--vault FILE] [--pass PASS]
      Add or update a single secret inside deploy/secrets.vault.enc and re-encrypt.

  export-local [--out .env.local] [--vault FILE] [--pass PASS]
      Decrypt deploy/secrets.vault.enc into local .env.local for development.

  status [--vault FILE] [--pass PASS]
      Show vault status and masked key names (never prints secret values).

  lock
      Remove cached /etc/sparrowx/vault.key from this host.
HELP
}

CMD="${1:-help}"
shift || true

VAULT_FILE="${DEFAULT_VAULT_FILE}"
TARGET_ENV="${HOST_APP_ENV}"
LOCAL_OUT="${REPO_DIR}/.env.local"
CLI_PASS=""
NO_PROMPT="false"
NO_SAVE_KEY="false"
ALLOW_HOST_KEYS="false"
OVERWRITE_EXISTING="false"
FROM_FILES=()
SET_PAIRS=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --vault) shift || true; VAULT_FILE="${1:-${DEFAULT_VAULT_FILE}}" ;;
    --vault=*) VAULT_FILE="${1#--vault=}" ;;
    --out) shift || true; VAULT_FILE="${1:-${DEFAULT_VAULT_FILE}}"; LOCAL_OUT="${1:-${REPO_DIR}/.env.local}" ;;
    --out=*) VAULT_FILE="${1#--out=}"; LOCAL_OUT="${1#--out=}" ;;
    --target|--target-env) shift || true; TARGET_ENV="${1:-${HOST_APP_ENV}}" ;;
    --target=*|--target-env=*) TARGET_ENV="${1#*=}" ;;
    --from) shift || true; [ -n "${1:-}" ] && FROM_FILES+=("$1") ;;
    --from=*) FROM_FILES+=("${1#--from=}") ;;
    --pass|--vault-pass) shift || true; CLI_PASS="${1:-}" ;;
    --pass=*|--vault-pass=*) CLI_PASS="${1#*=}" ;;
    --no-prompt) NO_PROMPT="true" ;;
    --no-save-key) NO_SAVE_KEY="true" ;;
    --overwrite|--force-overwrite) OVERWRITE_EXISTING="true" ;;
    --include-host-keys) ALLOW_HOST_KEYS="true" ;;
    --help|-h) usage; exit 0 ;;
    *)
      if [ "${CMD}" = "set" ]; then
        SET_PAIRS+=("$1")
      elif [ "${CMD}" = "encrypt" ] && [ -f "$1" ]; then
        FROM_FILES+=("$1")
      fi
      ;;
  esac
  shift || true
done

if ! command -v openssl >/dev/null 2>&1; then
  log_v_err "openssl is required but not found in PATH."
  exit 1
fi

case "${CMD}" in
  encrypt)
    if [ "${#FROM_FILES[@]}" -eq 0 ]; then
      [ -f "${REPO_DIR}/.env.local" ] && FROM_FILES+=("${REPO_DIR}/.env.local")
      [ -f "${HOST_APP_ENV}" ] && FROM_FILES+=("${HOST_APP_ENV}")
      [ -f "${HOST_CF_ENV}" ] && FROM_FILES+=("${HOST_CF_ENV}")
    fi
    if [ "${#FROM_FILES[@]}" -eq 0 ]; then
      log_v_err "No source env files found (.env.local, /etc/sparrowx/app.env, /etc/sparrowx/cf.env)."
      exit 1
    fi
    PASS="$(resolve_passphrase encrypt)" || exit 1
    PAYLOAD="$(mk_secure_tmp)"
    collect_env_payload "${PAYLOAD}" "${FROM_FILES[@]}"
    encrypt_payload_to_vault "${PAYLOAD}" "${VAULT_FILE}" "${PASS}" || exit 1
    persist_host_key_if_writable "${PASS}"
    ;;

  decrypt)
    if [ ! -s "${VAULT_FILE}" ]; then
      log_v_warn "Encrypted vault not found at ${VAULT_FILE} — skipping."
      exit 2
    fi
    PASS="$(resolve_passphrase decrypt)" || {
      log_v_warn "Vault locked (no passphrase supplied / cached at ${HOST_KEY_FILE})."
      exit 3
    }
    PAYLOAD="$(mk_secure_tmp)"
    if ! decrypt_vault_to_payload "${VAULT_FILE}" "${PAYLOAD}" "${PASS}"; then
      log_v_err "Failed to decrypt ${VAULT_FILE} — wrong passphrase or corrupted vault."
      exit 4
    fi
    persist_host_key_if_writable "${PASS}"
    RES="$(apply_payload_to_target "${PAYLOAD}" "${TARGET_ENV}" "true")"
    IFS='|' read -r STATE COUNT PRESERVED <<< "${RES}"
    log_v_ok "Unlocked ${COUNT} secret(s), preserved ${PRESERVED:-0} existing -> ${TARGET_ENV} (${STATE}; chmod 600)."
    ;;

  export-local)
    if [ ! -s "${VAULT_FILE}" ]; then
      log_v_err "Encrypted vault not found at ${VAULT_FILE}."
      exit 1
    fi
    PASS="$(resolve_passphrase decrypt)" || exit 1
    PAYLOAD="$(mk_secure_tmp)"
    if ! decrypt_vault_to_payload "${VAULT_FILE}" "${PAYLOAD}" "${PASS}"; then
      log_v_err "Wrong passphrase or corrupted vault."
      exit 1
    fi
    RES="$(apply_payload_to_target "${PAYLOAD}" "${LOCAL_OUT}" "false")"
    COUNT="${RES#*|}"
    log_v_ok "Exported ${COUNT} secret(s) to ${LOCAL_OUT} (chmod 600)."
    ;;

  set)
    if [ "${#SET_PAIRS[@]}" -eq 0 ]; then
      log_v_err "Usage: sparrowx-vault set KEY=VALUE [KEY2=VALUE2 ...]"
      exit 1
    fi
    PASS="$(resolve_passphrase "$([ -s "${VAULT_FILE}" ] && echo decrypt || echo encrypt)")" || exit 1
    PAYLOAD="$(mk_secure_tmp)"
    : > "${PAYLOAD}"
    if [ -s "${VAULT_FILE}" ]; then
      if ! decrypt_vault_to_payload "${VAULT_FILE}" "${PAYLOAD}" "${PASS}"; then
        log_v_err "Wrong passphrase for existing vault ${VAULT_FILE}."
        exit 1
      fi
    fi
    for pair in "${SET_PAIRS[@]}"; do
      case "${pair}" in
        *=*)
          k="${pair%%=*}"
          v="${pair#*=}"
          upsert_kv_safe "${PAYLOAD}" "${k}" "${v}"
          if [ -w "$(dirname "${HOST_APP_ENV}")" ] 2>/dev/null; then
            upsert_kv_safe "${HOST_APP_ENV}" "${k}" "${v}"
            [ "${k}" = "CF_DNS_API_TOKEN" ] && upsert_kv_safe "${HOST_CF_ENV}" "CF_DNS_API_TOKEN" "${v}"
          fi
          ;;
        *)
          log_v_err "Invalid argument '${pair}'. Expected KEY=VALUE."
          exit 1
          ;;
      esac
    done
    SORTED="$(mk_secure_tmp)"
    ALLOW_HOST_KEYS="true" collect_env_payload "${SORTED}" "${PAYLOAD}"
    encrypt_payload_to_vault "${SORTED}" "${VAULT_FILE}" "${PASS}" || exit 1
    persist_host_key_if_writable "${PASS}"
    ;;

  status)
    echo -e "  ${C_BOLD}${C_WHITE}SparrowX Encrypted Secrets Vault Status${C_RESET}"
    echo -e "    Vault File   : ${VAULT_FILE} ($([ -s "${VAULT_FILE}" ] && echo "PRESENT" || echo "MISSING"))"
    echo -e "    Host Key     : ${HOST_KEY_FILE} ($([ -s "${HOST_KEY_FILE}" ] && echo "CACHED (unattended)" || echo "NOT CACHED"))"
    echo -e "    App Env File : ${HOST_APP_ENV} ($([ -s "${HOST_APP_ENV}" ] && echo "PRESENT" || echo "MISSING"))"
    if [ -s "${VAULT_FILE}" ]; then
      NO_PROMPT="true"
      if PASS="$(resolve_passphrase decrypt)"; then
        PAYLOAD="$(mk_secure_tmp)"
        if decrypt_vault_to_payload "${VAULT_FILE}" "${PAYLOAD}" "${PASS}"; then
          COUNT="$(wc -l < "${PAYLOAD}" | tr -d '[:space:]')"
          echo -e "    Vault State  : ${C_GREEN}UNLOCKABLE (${COUNT} keys)${C_RESET}"
          while IFS= read -r line || [ -n "${line}" ]; do
            [ -n "${line}" ] || continue
            k="${line%%=*}"
            v="${line#*=}"
            printf "      • %-40s (%d chars)\n" "${k}" "${#v}"
          done < "${PAYLOAD}"
        else
          echo -e "    Vault State  : ${C_RED}KEY MISMATCH${C_RESET}"
        fi
      else
        echo -e "    Vault State  : ${C_YELLOW}LOCKED (run with --pass or SPARROWX_VAULT_PASS)${C_RESET}"
      fi
    fi
    ;;

  lock)
    if [ -f "${HOST_KEY_FILE}" ]; then
      rm -f "${HOST_KEY_FILE}"
      log_v_ok "Removed cached vault passphrase (${HOST_KEY_FILE})."
    else
      log_v_info "No cached vault passphrase found at ${HOST_KEY_FILE}."
    fi
    ;;

  help|-h|--help)
    usage
    ;;

  *)
    log_v_err "Unknown command: ${CMD}"
    usage
    exit 1
    ;;
esac
