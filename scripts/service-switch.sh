#!/usr/bin/env bash
# ==============================================================================
# SparrowX Master Service Switchboard (reads/writes services.config.json)
# ==============================================================================
# Usage when sourced by update.sh / scripts:
#   source scripts/service-switch.sh
#   spx_service_enabled "infra"        # returns 0 if enabled, 1 if disabled/retired
#   spx_service_retired "deploy"       # returns 0 if retired
#   spx_any_service_enabled deploy ai  # returns 0 if ANY listed service is enabled
#   spx_service_status "db"            # prints enabled | disabled | retired
#   spx_print_service_switch_banner
#
# Usage as a CLI:
#   bash scripts/service-switch.sh status
#   bash scripts/service-switch.sh enable <service>
#   bash scripts/service-switch.sh disable <service>
#   bash scripts/service-switch.sh retire <service>
# ==============================================================================

_spx_resolve_switch_config() {
  if [ -n "${SPARROWX_SWITCH_CONFIG:-}" ]; then
    echo "${SPARROWX_SWITCH_CONFIG}"
    return 0
  fi
  if [ -n "${INSTALL_DIR:-}" ] && [ -f "${INSTALL_DIR}/services.config.json" ]; then
    echo "${INSTALL_DIR}/services.config.json"
    return 0
  fi
  local script_src script_dir
  script_src="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
  script_dir="$(cd "$(dirname "${script_src}")" 2>/dev/null && pwd || pwd)"
  if [ -f "${script_dir}/../services.config.json" ]; then
    echo "$(cd "${script_dir}/.." && pwd)/services.config.json"
    return 0
  fi
  echo "$(pwd)/services.config.json"
}

spx_service_status() {
  local key="${1:-}"
  local cfg
  cfg="$(_spx_resolve_switch_config)"
  if [ -z "${key}" ] || [ ! -f "${cfg}" ]; then
    echo "enabled"
    return 0
  fi

  local out=""
  if command -v python3 >/dev/null 2>&1; then
    out="$(python3 -c '
import json, sys
try:
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        data = json.load(f)
    st = str(data.get("services", {}).get(sys.argv[2], {}).get("status", "enabled")).strip().lower()
    print(st if st in ("enabled", "disabled", "retired") else "enabled")
except Exception:
    print("enabled")
' "${cfg}" "${key}" 2>/dev/null || true)"
  elif command -v jq >/dev/null 2>&1; then
    out="$(jq -r --arg k "${key}" '.services[$k].status // "enabled"' "${cfg}" 2>/dev/null | tr '[:upper:]' '[:lower:]' || true)"
  elif command -v node >/dev/null 2>&1; then
    out="$(node -e '
const fs = require("fs");
try {
  const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const st = String(data?.services?.[process.argv[2]]?.status || "enabled").trim().toLowerCase();
  console.log(["enabled","disabled","retired"].includes(st) ? st : "enabled");
} catch { console.log("enabled"); }
' "${cfg}" "${key}" 2>/dev/null || true)"
  else
    out="$(awk -v k="\"${key}\":" '
      $0 ~ "^[[:space:]]*"k"[[:space:]]*\\{" { in_key=1; next }
      in_key && /"status"[[:space:]]*:/ {
        sub(/.*"status"[[:space:]]*:[[:space:]]*"/, "")
        sub(/".*/, "")
        print tolower($0)
        exit
      }
      in_key && /^[[:space:]]*\}/ { in_key=0 }
    ' "${cfg}" 2>/dev/null || true)"
  fi

  case "${out}" in
    disabled|retired) echo "${out}" ;;
    *) echo "enabled" ;;
  esac
}

spx_service_enabled() {
  [ "$(spx_service_status "$1")" = "enabled" ]
}

spx_service_retired() {
  [ "$(spx_service_status "$1")" = "retired" ]
}

spx_any_service_enabled() {
  local key
  for key in "$@"; do
    if spx_service_enabled "${key}"; then
      return 0
    fi
  done
  return 1
}

spx_list_services() {
  local cfg
  cfg="$(_spx_resolve_switch_config)"
  [ -f "${cfg}" ] || return 0
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as f:
    data = json.load(f)
print(" ".join(data.get("services", {}).keys()))
' "${cfg}" 2>/dev/null || true
  elif command -v jq >/dev/null 2>&1; then
    jq -r '.services | keys | join(" ")' "${cfg}" 2>/dev/null || true
  elif command -v node >/dev/null 2>&1; then
    node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
console.log(Object.keys(d.services || {}).join(" "));
' "${cfg}" 2>/dev/null || true
  else
    echo "db deploy gateway infra game security drop ai billing phpmyadmin smtp"
  fi
}

spx_list_services_by_status() {
  local want="${1:-enabled}"
  local out=()
  local key
  for key in $(spx_list_services); do
    if [ "$(spx_service_status "${key}")" = "${want}" ]; then
      out+=("${key}")
    fi
  done
  echo "${out[*]}"
}

spx_print_service_switch_banner() {
  local enabled disabled retired
  enabled="$(spx_list_services_by_status enabled)"
  disabled="$(spx_list_services_by_status disabled)"
  retired="$(spx_list_services_by_status retired)"
  echo "  [INFO]     Service switchboard ($(basename "$(_spx_resolve_switch_config)")):"
  echo "               enabled : ${enabled:-none}"
  echo "               disabled: ${disabled:-none}"
  echo "               retired : ${retired:-none}"
}

_spx_set_service_status() {
  local key="${1:-}"
  local target_status="${2:-}"
  local cfg
  cfg="$(_spx_resolve_switch_config)"
  if [ -z "${key}" ] || [ ! -f "${cfg}" ]; then
    echo "ERROR: Missing service key or config file (${cfg})" >&2
    return 1
  fi
  case "${target_status}" in
    enabled|disabled|retired) ;;
    *)
      echo "ERROR: Invalid status '${target_status}' (must be enabled, disabled, or retired)" >&2
      return 1
      ;;
  esac

  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
cfg, key, status = sys.argv[1], sys.argv[2], sys.argv[3]
with open(cfg, "r", encoding="utf-8") as f:
    data = json.load(f)
services = data.get("services", {})
if key not in services:
    sys.stderr.write(f"ERROR: Unknown service key: {key}\nAvailable: {\", \".join(services.keys())}\n")
    sys.exit(1)
services[key]["status"] = status
with open(cfg, "w", encoding="utf-8", newline="\n") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
' "${cfg}" "${key}" "${target_status}"
  elif command -v node >/dev/null 2>&1; then
    node -e '
const fs = require("fs");
const [cfg, key, status] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(cfg, "utf8"));
if (!data.services || !data.services[key]) {
  console.error(`ERROR: Unknown service key: ${key}\nAvailable: ${Object.keys(data.services || {}).join(", ")}`);
  process.exit(1);
}
data.services[key].status = status;
fs.writeFileSync(cfg, JSON.stringify(data, null, 2) + "\n", "utf8");
' "${cfg}" "${key}" "${target_status}"
  else
    echo "ERROR: python3 or node is required to update ${cfg}" >&2
    return 1
  fi

  echo "Updated '${key}' -> '${target_status}' in ${cfg}"
  echo "Run 'bash update.sh --non-interactive' to apply build, worker, container & probe changes."
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  _cmd="${1:-status}"
  _arg="${2:-}"
  case "${_cmd}" in
    status|list)
      _cfg="$(_spx_resolve_switch_config)"
      echo "SparrowX Service Switchboard (${_cfg})"
      printf "  %-14s %-10s\n" "SERVICE" "STATUS"
      printf "  %-14s %-10s\n" "--------------" "----------"
      for _k in $(spx_list_services); do
        printf "  %-14s %-10s\n" "${_k}" "$(spx_service_status "${_k}")"
      done
      ;;
    enable)  _spx_set_service_status "${_arg}" "enabled" ;;
    disable) _spx_set_service_status "${_arg}" "disabled" ;;
    retire)  _spx_set_service_status "${_arg}" "retired" ;;
    *)
      echo "Usage: bash scripts/service-switch.sh {status|enable|disable|retire} [service]" >&2
      exit 1
      ;;
  esac
fi
