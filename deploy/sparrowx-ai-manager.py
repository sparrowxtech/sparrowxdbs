#!/usr/bin/env python3
"""
==============================================================================
SPARROWX AUTONOMOUS AI OPS MANAGER & SELF-HEALING REGULATOR
==============================================================================
A 24/7 intelligent server regulator powered by the Gemini Interactions API
(gemini-4-neon / gemini-4-hydrogen / gemini-3.5-flash-lite) with a strict
allowlisted remediation engine, circuit-breaker cooldowns, post-fix
verification, and Discord incident reporting.

Security:
  - API keys are NEVER hardcoded in source code.
  - Reads GEMINI_API_KEY (or SPARROWX_AI_KEY) from environment,
    /etc/sparrowx/app.env, <repo>/.env.local, or <repo>/.env.
  - AI can only choose from strictly allowlisted, safe operational actions
    (never arbitrary shell execution).

Commands:
  sparrowx-manager check              Collect telemetry & AI diagnosis (read-only)
  sparrowx-manager fix                Diagnose with AI & auto-fix issues safely
  sparrowx-manager daemon             Run continuous 24/7 regulation loop
  sparrowx-manager install-daemon     Install & start sparrowx-ai-manager.service
  sparrowx-manager status             Show manager status, last diagnosis & history
  sparrowx-manager ask "<question>"   Ask AI Manager about live server health/logs
  sparrowx-manager test-ai            Verify Gemini API connectivity & model chain
==============================================================================
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import platform
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

# Optional fcntl for Linux deploy lock coordination (gracefully skipped on Windows)
try:
    import fcntl  # type: ignore
except ImportError:
    fcntl = None  # type: ignore

# ------------------------------------------------------------------------------
# Constants & Safe Allowlists
# ------------------------------------------------------------------------------
SCRIPT_PATH = Path(__file__).resolve()
REPO_DIR = (
    Path(os.environ["INSTALL_DIR"])
    if os.environ.get("INSTALL_DIR") and Path(os.environ["INSTALL_DIR"]).is_dir()
    else (SCRIPT_PATH.parent.parent if SCRIPT_PATH.parent.name == "deploy" else Path.cwd())
)

DEFAULT_MODEL_CHAIN = [
    "gemini-3.5-flash-lite",
    "gemini-4-neon",
    "gemini-4-hydrogen",
]

ALLOWED_CONTAINERS = {
    "sparrowx-app",
    "sparrowx-nginx",
    "sparrowx-postgres",
    "sparrowx-postgrest",
    "sparrowx-smtp",
    "sparrowx-phpmyadmin",
    "sparrowx-netsec",
    "sparrowx-redis",
}

ALLOWED_SYSTEMD_UNITS = {
    "docker.service",
    "sparrowx-backup-agent.service",
    "sparrowx-noc-alerts.service",
    "sparrowx-autoupdate.timer",
    "sparrowx-ai-manager.service",
    "mariadb.service",
    "redis-server.service",
    "pteroq.service",
    "wings.service",
    "nginx.service",
    "fail2ban.service",
}

ALLOWED_ACTIONS = {
    "noop_healthy",
    "restart_container",
    "compose_reconcile",
    "reload_nginx",
    "prune_docker_cache",
    "remove_conflicting_traefik",
    "restart_docker_daemon",
    "heal_apt_locks",
    "sync_postgres_schema",
    "restart_systemd_unit",
    "sync_secrets_vault",
    "sync_cloudflare_dns",
    "renew_ssl_certs",
    "run_watchdog",
    "run_doctor_fix",
    "trigger_backup",
    "optimize_performance",
    "escalate_alert",
}

ACTION_COOLDOWN_SECONDS: dict[str, int] = {
    "restart_container": 120,
    "compose_reconcile": 180,
    "reload_nginx": 60,
    "prune_docker_cache": 1800,
    "remove_conflicting_traefik": 60,
    "restart_docker_daemon": 600,
    "heal_apt_locks": 300,
    "sync_postgres_schema": 300,
    "restart_systemd_unit": 120,
    "sync_secrets_vault": 180,
    "sync_cloudflare_dns": 600,
    "renew_ssl_certs": 3600,
    "run_watchdog": 180,
    "run_doctor_fix": 900,
    "trigger_backup": 300,
    "optimize_performance": 3600,
    "escalate_alert": 600,
    "noop_healthy": 0,
}

AI_PLAN_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "severity": {
            "type": "string",
            "enum": ["healthy", "warning", "critical"],
            "description": "Overall health severity of the SparrowX server.",
        },
        "root_cause": {
            "type": "string",
            "description": "Concise diagnosis referencing exact failing probes, containers, logs, or resource metrics.",
        },
        "reasoning": {
            "type": "string",
            "description": "Brief technical explanation of why the selected actions safely resolve the issue.",
        },
        "actions": {
            "type": "array",
            "description": "Ordered remediation actions strictly from the allowed action enum. Use empty array or noop_healthy when healthy.",
            "items": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": sorted(ALLOWED_ACTIONS),
                    },
                    "target": {
                        "type": "string",
                        "description": "Container or systemd unit name when required (empty string otherwise).",
                    },
                    "reason": {
                        "type": "string",
                        "description": "Why this specific action is needed.",
                    },
                },
                "required": ["action", "target", "reason"],
            },
        },
        "preventive_advice": {
            "type": "string",
            "description": "One short preventive recommendation for the operator.",
        },
    },
    "required": ["severity", "root_cause", "reasoning", "actions", "preventive_advice"],
}


def utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def resolve_log_path() -> Path:
    if platform.system() != "Windows" and os.access("/var/log", os.W_OK):
        return Path("/var/log/sparrowx-ai-manager.log")
    fallback = REPO_DIR / "logs" / "sparrowx-ai-manager.log"
    fallback.parent.mkdir(parents=True, exist_ok=True)
    return fallback


def resolve_state_path() -> Path:
    state_dir = REPO_DIR / "data"
    try:
        state_dir.mkdir(parents=True, exist_ok=True)
        return state_dir / "ai-manager-state.json"
    except OSError:
        return Path("/tmp/sparrowx-ai-manager-state.json")


LOG_PATH = resolve_log_path()
STATE_PATH = resolve_state_path()


def log_msg(level: str, msg: str) -> None:
    ts = utc_now_iso()
    line = f"[{ts}] [{level}] {msg}"
    print(line, flush=True)
    try:
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > 5 * 1024 * 1024:
            tail = LOG_PATH.read_text(encoding="utf-8", errors="ignore").splitlines()[-500:]
            LOG_PATH.write_text("\n".join(tail) + "\n", encoding="utf-8")
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass


# ------------------------------------------------------------------------------
# Environment & Secret Loading (Never Hardcodes Secrets)
# ------------------------------------------------------------------------------
def parse_env_file(path: Path) -> dict[str, str]:
    data: dict[str, str] = {}
    if not path.is_file():
        return data
    try:
        for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            if "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and ((v[0] == v[-1] == '"') or (v[0] == v[-1] == "'")):
                v = v[1:-1]
            if k:
                data[k] = v
    except OSError:
        pass
    return data


def load_runtime_env() -> dict[str, str]:
    merged: dict[str, str] = {}
    # Lowest -> highest priority
    candidates = [
        REPO_DIR / ".env",
        REPO_DIR / ".env.local",
        Path("/etc/sparrowx/cf.env"),
        Path("/etc/sparrowx/app.env"),
    ]
    for p in candidates:
        merged.update({k: v for k, v in parse_env_file(p).items() if v})
    # Process environment overrides files
    for k, v in os.environ.items():
        if v:
            merged[k] = v
    return merged


def get_gemini_api_key(env: dict[str, str]) -> str:
    for key_name in ("GEMINI_API_KEY", "SPARROWX_AI_KEY", "GOOGLE_API_KEY"):
        val = env.get(key_name, "").strip()
        if val:
            return val
    return ""


def load_state() -> dict[str, Any]:
    if STATE_PATH.is_file():
        try:
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"cooldowns": {}, "history": [], "last_diagnosis": None}


def save_state(state: dict[str, Any]) -> None:
    try:
        STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
        state["history"] = state.get("history", [])[-50:]
        STATE_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")
    except OSError:
        pass


# ------------------------------------------------------------------------------
# Shell & Network Helpers
# ------------------------------------------------------------------------------
def run_cmd(cmd: list[str], timeout: int = 20, cwd: Path | None = None) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd or REPO_DIR),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()
    except FileNotFoundError:
        return 127, "", f"command not found: {cmd[0]}"
    except subprocess.TimeoutExpired:
        return 124, "", f"timeout after {timeout}s"
    except Exception as exc:
        return 1, "", str(exc)


def http_probe(url: str, host_header: str | None = None, timeout: float = 4.0) -> int:
    headers = {"User-Agent": "SparrowX-AI-Manager/1.0"}
    if host_header:
        headers["Host"] = host_header
    req = urllib.request.Request(url, headers=headers, method="GET")
    ctx = ssl._create_unverified_context() if url.startswith("https://") else None
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return int(resp.getcode() or 200)
    except urllib.error.HTTPError as e:
        return int(e.code)
    except Exception:
        return 0


# ------------------------------------------------------------------------------
# Telemetry & Regulation Audit Collector
# ------------------------------------------------------------------------------
def collect_system_telemetry(env: dict[str, str]) -> dict[str, Any]:
    is_linux = platform.system() == "Linux"
    domain = env.get("SPARROWX_DOMAIN", env.get("DOMAIN_ROOT", "sparrowx.net"))
    app_port = env.get("APP_HOST_PORT", "3000")
    pgrst_port = env.get("PGRST_HOST_PORT", "3001")
    https_port = env.get("HTTPS_PORT", "443")

    # 1. Disk usage
    disk_usage = shutil.disk_usage(str(REPO_DIR))
    disk_pct = round((disk_usage.used / disk_usage.total) * 100, 1) if disk_usage.total else 0.0
    disk_free_mb = int(disk_usage.free / (1024 * 1024))

    # 2. Memory & Load (Linux)
    mem_used_pct = None
    load_avg = None
    if is_linux:
        try:
            load_avg = [round(x, 2) for x in os.getloadavg()]
        except OSError:
            pass
        meminfo = Path("/proc/meminfo")
        if meminfo.is_file():
            vals: dict[str, int] = {}
            for line in meminfo.read_text(errors="ignore").splitlines():
                parts = line.split()
                if len(parts) >= 2 and parts[1].isdigit():
                    vals[parts[0].rstrip(":")] = int(parts[1])
            total_kb = vals.get("MemTotal", 0)
            avail_kb = vals.get("MemAvailable", vals.get("MemFree", 0))
            if total_kb > 0:
                mem_used_pct = round(((total_kb - avail_kb) / total_kb) * 100, 1)

    # 3. Docker containers & logs of failing ones
    docker_ok = False
    containers: list[dict[str, Any]] = []
    failing_logs: dict[str, str] = {}
    rogue_traefik = False
    if shutil.which("docker"):
        rc, _, _ = run_cmd(["docker", "info"], timeout=8)
        docker_ok = rc == 0
        if docker_ok:
            rc, out, _ = run_cmd(
                ["docker", "ps", "-a", "--format", "{{.Names}}|{{.Status}}|{{.State}}"],
                timeout=10,
            )
            if rc == 0 and out:
                for line in out.splitlines():
                    parts = line.split("|")
                    if len(parts) < 3:
                        continue
                    cname, cstatus, cstate = parts[0].strip(), parts[1].strip(), parts[2].strip()
                    if cname == "sparrowx-traefik":
                        rogue_traefik = True
                    if cname.startswith("sparrowx"):
                        containers.append({"name": cname, "status": cstatus, "state": cstate})
                        if cstate != "running" or "unhealthy" in cstatus.lower() or "restarting" in cstatus.lower():
                            _, lout, lerr = run_cmd(["docker", "logs", "--tail", "25", cname], timeout=8)
                            failing_logs[cname] = (lout or lerr)[-1600:]

    # 4. PostgreSQL readiness & Nginx config check
    pg_ready = None
    nginx_test_ok = None
    if docker_ok:
        pg_user = env.get("POSTGRES_USER", "sparrowx")
        pg_db = env.get("POSTGRES_DB", "sparrowx_db")
        if any(c["name"] == "sparrowx-postgres" and c["state"] == "running" for c in containers):
            rc, _, _ = run_cmd(
                ["docker", "exec", "sparrowx-postgres", "pg_isready", "-U", pg_user, "-d", pg_db, "-q"],
                timeout=6,
            )
            pg_ready = rc == 0
        if any(c["name"] == "sparrowx-nginx" and c["state"] == "running" for c in containers):
            rc, _, nerr = run_cmd(["docker", "exec", "sparrowx-nginx", "nginx", "-t"], timeout=6)
            nginx_test_ok = rc == 0
            if not nginx_test_ok and nerr:
                failing_logs["sparrowx-nginx-test"] = nerr[-800:]

    # 5. HTTP/HTTPS probes (Linux server context when Docker or app port is expected)
    probes: dict[str, int] = {}
    if is_linux:
        probes["app_health"] = http_probe(f"http://127.0.0.1:{app_port}/api/v1/health")
        probes["postgrest"] = http_probe(f"http://127.0.0.1:{pgrst_port}/")
        for sub in [
            domain,
            f"db.{domain}",
            f"sec.{domain}",
            f"infra.{domain}",
            f"deploy.{domain}",
            f"ai.{domain}",
            f"agents.{domain}",
            f"game.{domain}",
            f"netsec.{domain}",
        ]:
            probes[f"https://{sub}"] = http_probe(f"https://127.0.0.1:{https_port}/", host_header=sub)

    # 6. TLS cert expiry check
    ssl_days_left = None
    cert_path = REPO_DIR / "ovh" / "ssl" / "fullchain.pem"
    if cert_path.is_file() and shutil.which("openssl"):
        rc, out, _ = run_cmd(["openssl", "x509", "-enddate", "-noout", "-in", str(cert_path)], timeout=5)
        if rc == 0 and "=" in out:
            raw_dt = out.split("=", 1)[1].strip()
            try:
                exp = datetime.datetime.strptime(raw_dt, "%b %d %H:%M:%S %Y %Z").replace(
                    tzinfo=datetime.timezone.utc
                )
                ssl_days_left = (exp - datetime.datetime.now(datetime.timezone.utc)).days
            except Exception:
                pass

    # 7. Systemd daemons
    systemd_units: dict[str, str] = {}
    if is_linux and shutil.which("systemctl"):
        for unit in [
            "docker.service",
            "sparrowx-backup-agent.service",
            "sparrowx-autoupdate.timer",
            "sparrowx-noc-alerts.service",
        ]:
            rc, out, _ = run_cmd(["systemctl", "is-active", unit], timeout=4)
            systemd_units[unit] = out or ("active" if rc == 0 else "inactive")

    # 8. Vault & Secrets status
    vault_file = REPO_DIR / "deploy" / "secrets.vault.enc"
    app_env_file = Path("/etc/sparrowx/app.env")
    vault_key_file = Path("/etc/sparrowx/vault.key")

    # 9. Quick deterministic anomaly list
    anomalies: list[str] = []
    if disk_pct >= 85.0 or disk_free_mb < 2048:
        anomalies.append(f"High disk usage: {disk_pct}% used ({disk_free_mb} MB free)")
    if mem_used_pct is not None and mem_used_pct >= 92.0:
        anomalies.append(f"High memory usage: {mem_used_pct}% used")
    if is_linux and shutil.which("docker") and not docker_ok:
        anomalies.append("Docker daemon is unresponsive")
    if rogue_traefik:
        anomalies.append("Conflicting sparrowx-traefik container detected alongside sparrowx-nginx")
    for c in containers:
        if c["state"] != "running" or "unhealthy" in c["status"].lower():
            anomalies.append(f"Container {c['name']} unhealthy/down ({c['status']})")
    if pg_ready is False:
        anomalies.append("PostgreSQL container running but pg_isready failed")
    if nginx_test_ok is False:
        anomalies.append("Nginx configuration test (nginx -t) failed")
    for pname, code in probes.items():
        if code not in (200, 301, 302, 307, 308, 401, 403):
            anomalies.append(f"Probe failed: {pname} returned HTTP {code}")
    if ssl_days_left is not None and ssl_days_left < 14:
        anomalies.append(f"TLS certificate expires soon ({ssl_days_left} days left)")
    for u, st in systemd_units.items():
        if u in ("docker.service", "sparrowx-backup-agent.service") and st != "active":
            anomalies.append(f"Systemd unit {u} is {st}")

    return {
        "timestamp": utc_now_iso(),
        "hostname": socket.gethostname(),
        "os": platform.system(),
        "domain": domain,
        "disk_used_pct": disk_pct,
        "disk_free_mb": disk_free_mb,
        "mem_used_pct": mem_used_pct,
        "load_avg": load_avg,
        "docker_ok": docker_ok,
        "rogue_traefik": rogue_traefik,
        "containers": containers,
        "pg_ready": pg_ready,
        "nginx_test_ok": nginx_test_ok,
        "probes": probes,
        "ssl_days_left": ssl_days_left,
        "systemd_units": systemd_units,
        "vault_present": vault_file.is_file(),
        "vault_key_cached": vault_key_file.is_file(),
        "app_env_present": app_env_file.is_file(),
        "failing_logs": failing_logs,
        "anomalies": anomalies,
    }


# ------------------------------------------------------------------------------
# Gemini Interactions API Client (SDK + Zero-Dep REST Fallback)
# ------------------------------------------------------------------------------
def extract_text_from_rest_interaction(data: dict[str, Any]) -> str:
    if isinstance(data.get("output_text"), str) and data["output_text"].strip():
        return data["output_text"].strip()

    # Interactions API v1 / v1beta response: steps[] or outputs[]
    parts_text: list[str] = []
    for key in ("steps", "outputs"):
        items = data.get(key)
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            # New steps schema: {"type": "model_output", "content": [{"type": "text", "text": "..."}]}
            if isinstance(item.get("text"), str):
                parts_text.append(item["text"])
            content = item.get("content")
            if isinstance(content, list):
                for part in content:
                    if isinstance(part, dict) and isinstance(part.get("text"), str):
                        parts_text.append(part["text"])
            elif isinstance(content, dict) and isinstance(content.get("text"), str):
                parts_text.append(content["text"])
    if parts_text:
        return "\n".join(parts_text).strip()

    # Fallback for generateContent-shaped responses if a gateway wraps it
    candidates = data.get("candidates")
    if isinstance(candidates, list) and candidates:
        c0 = candidates[0]
        if isinstance(c0, dict):
            c_parts = (c0.get("content") or {}).get("parts") or []
            texts = [p.get("text", "") for p in c_parts if isinstance(p, dict) and p.get("text")]
            if texts:
                return "\n".join(texts).strip()
    return ""


def call_gemini_interactions(
    api_key: str,
    system_instruction: str,
    prompt: str,
    json_schema: dict[str, Any] | None = None,
    models: list[str] | None = None,
    timeout: int = 7,
) -> tuple[str | None, str | None, str | None]:
    """
    Calls Gemini Interactions API (current v1 API).
    Returns: (output_text, model_used, last_error)
    """
    model_chain = models or DEFAULT_MODEL_CHAIN
    last_err: str | None = None

    # 1. Try official google-genai SDK (>= 3.x) if installed in Python
    try:
        from google import genai  # type: ignore

        client = genai.Client(api_key=api_key)
        for model in model_chain:
            try:
                kwargs: dict[str, Any] = {
                    "model": model,
                    "system_instruction": system_instruction,
                    "input": prompt,
                    "store": False,
                }
                if json_schema is not None:
                    kwargs["response_format"] = {
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": json_schema,
                    }
                interaction = client.interactions.create(**kwargs)
                text = getattr(interaction, "output_text", None)
                if text and text.strip():
                    return text.strip(), model, None
            except Exception as exc:
                last_err = f"SDK({model}): {exc}"
                continue
    except ImportError:
        pass
    except Exception as exc:
        last_err = f"SDK init: {exc}"

    # 2. Pure Python 3 stdlib REST call to Gemini Interactions API (v1)
    endpoints = [
        "https://generativelanguage.googleapis.com/v1/interactions",
    ]
    for model in model_chain:
        payload: dict[str, Any] = {
            "model": model,
            "system_instruction": system_instruction,
            "input": prompt,
            "store": False,
        }
        if json_schema is not None:
            payload["response_format"] = {
                "type": "text",
                "mime_type": "application/json",
                "schema": json_schema,
            }
        body_bytes = json.dumps(payload).encode("utf-8")

        for ep in endpoints:
            req = urllib.request.Request(
                ep,
                data=body_bytes,
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": api_key,
                    "User-Agent": "SparrowX-AI-Manager/1.0",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    raw = resp.read().decode("utf-8", errors="ignore")
                    data = json.loads(raw)
                    text = extract_text_from_rest_interaction(data)
                    if text:
                        return text, model, None
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="ignore")[:300]
                last_err = f"REST {ep} ({model}) HTTP {e.code}: {err_body}"
                # Try next endpoint/model
                continue
            except Exception as exc:
                last_err = f"REST {ep} ({model}): {exc}"
                continue

    # 3. Vertex AI Express Mode fallback (for AQ.* Google Cloud Express API keys)
    if api_key.startswith("AQ."):
        vertex_models = ["gemini-2.5-flash", "gemini-2.5-pro"] if False else model_chain
        for model in vertex_models:
            ep = (
                f"https://aiplatform.googleapis.com/v1/publishers/google/models/"
                f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            )
            v_payload: dict[str, Any] = {
                "systemInstruction": {"parts": [{"text": system_instruction}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0.1},
            }
            if json_schema is not None:
                v_payload["generationConfig"]["responseMimeType"] = "application/json"
            req = urllib.request.Request(
                ep,
                data=json.dumps(v_payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "User-Agent": "SparrowX-AI-Manager/1.0"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8", errors="ignore"))
                    text = extract_text_from_rest_interaction(data)
                    if text:
                        return text, f"vertex-express:{model}", None
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="ignore")[:300]
                last_err = f"VertexExpress ({model}) HTTP {e.code}: {err_body}"
                continue
            except Exception as exc:
                last_err = f"VertexExpress ({model}): {exc}"
                continue

    return None, None, last_err


# ------------------------------------------------------------------------------
# Deterministic Fallback Regulator (Works Even If Internet/AI Is Down)
# ------------------------------------------------------------------------------
def build_deterministic_plan(telemetry: dict[str, Any]) -> dict[str, Any]:
    anomalies = telemetry.get("anomalies") or []
    if not anomalies:
        return {
            "severity": "healthy",
            "root_cause": "All containers, probes, disk, memory, and daemons passed health checks.",
            "reasoning": "No anomalies detected during local regulation audit.",
            "actions": [{"action": "noop_healthy", "target": "", "reason": "System healthy"}],
            "preventive_advice": "Keep 5-second backup agent and encrypted vault synced.",
        }

    actions: list[dict[str, str]] = []
    if telemetry.get("rogue_traefik"):
        actions.append(
            {
                "action": "remove_conflicting_traefik",
                "target": "sparrowx-traefik",
                "reason": "Remove rogue Traefik competing with sparrowx-nginx on ports 80/443",
            }
        )
    if telemetry.get("os") == "Linux" and not telemetry.get("docker_ok") and shutil.which("docker"):
        actions.append(
            {
                "action": "restart_docker_daemon",
                "target": "docker.service",
                "reason": "Docker daemon unresponsive",
            }
        )
    if telemetry.get("disk_used_pct", 0) >= 85.0 or telemetry.get("disk_free_mb", 99999) < 2048:
        actions.append(
            {
                "action": "prune_docker_cache",
                "target": "",
                "reason": "Reclaim disk space from dangling images, build cache, and journal logs",
            }
        )
    down_ctrs = [
        c["name"]
        for c in telemetry.get("containers", [])
        if c.get("state") != "running" or "unhealthy" in c.get("status", "").lower()
    ]
    for cname in down_ctrs:
        if cname in ALLOWED_CONTAINERS:
            actions.append(
                {
                    "action": "restart_container",
                    "target": cname,
                    "reason": f"Container {cname} is down or unhealthy",
                }
            )
    if telemetry.get("pg_ready") is False:
        actions.append(
            {
                "action": "sync_postgres_schema",
                "target": "sparrowx-postgres",
                "reason": "Verify PostgreSQL roles, schema, and PostgREST connection",
            }
        )
    if telemetry.get("nginx_test_ok") is False:
        actions.append(
            {
                "action": "run_doctor_fix",
                "target": "",
                "reason": "Re-render valid Nginx config and repair edge proxy",
            }
        )
    probes = telemetry.get("probes") or {}
    if probes and probes.get("app_health", 200) not in (200, 301, 302):
        actions.append(
            {
                "action": "compose_reconcile",
                "target": "sparrowx-app",
                "reason": "App health endpoint failed",
            }
        )
    if telemetry.get("ssl_days_left") is not None and telemetry["ssl_days_left"] < 14:
        actions.append(
            {
                "action": "renew_ssl_certs",
                "target": "",
                "reason": "TLS certificate expires within 14 days",
            }
        )
    for unit, st in (telemetry.get("systemd_units") or {}).items():
        if unit in ALLOWED_SYSTEMD_UNITS and st != "active" and unit in ("docker.service", "sparrowx-backup-agent.service"):
            actions.append(
                {
                    "action": "restart_systemd_unit",
                    "target": unit,
                    "reason": f"Critical daemon {unit} is {st}",
                }
            )

    if not actions:
        actions.append(
            {
                "action": "run_watchdog",
                "target": "",
                "reason": "Run standard watchdog quick-heal for detected probe anomalies",
            }
        )

    return {
        "severity": "critical" if len(anomalies) >= 2 or not telemetry.get("docker_ok", True) else "warning",
        "root_cause": "; ".join(anomalies[:4]),
        "reasoning": "Deterministic fallback regulator selected safe targeted recovery actions.",
        "actions": actions[:5],
        "preventive_advice": "Verify GEMINI_API_KEY in /etc/sparrowx/app.env for AI root-cause triage.",
    }


def diagnose_with_ai(telemetry: dict[str, Any], env: dict[str, str], force_ai: bool = False) -> tuple[dict[str, Any], str]:
    anomalies = telemetry.get("anomalies") or []
    if not anomalies and not force_ai:
        return build_deterministic_plan(telemetry), "local-fastpath"

    api_key = get_gemini_api_key(env)
    if not api_key:
        log_msg("WARN", "No GEMINI_API_KEY / SPARROWX_AI_KEY configured — using deterministic regulator.")
        return build_deterministic_plan(telemetry), "deterministic-fallback"

    system_instruction = (
        "You are the SparrowX Autonomous SRE & Infrastructure Regulator. "
        "Analyze the live Linux/Docker/Nginx/PostgreSQL/SSL telemetry JSON and produce a safe, minimal, "
        "surgical remediation plan strictly using the allowed actions enum. "
        "Never recommend destructive database drops or unnecessary full rebuilds when a targeted restart or reload suffices. "
        "Always return strictly valid JSON matching the schema."
    )
    prompt = (
        "Analyze this live SparrowX server telemetry and return a JSON remediation plan:\n"
        + json.dumps(telemetry, indent=2)
    )

    text, model_used, err = call_gemini_interactions(
        api_key=api_key,
        system_instruction=system_instruction,
        prompt=prompt,
        json_schema=AI_PLAN_SCHEMA,
    )
    if text:
        # Strip accidental markdown code fences if Vertex fallback returns them
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.IGNORECASE | re.DOTALL)
        try:
            plan = json.loads(cleaned)
            if isinstance(plan, dict) and "actions" in plan:
                return plan, f"ai:{model_used}"
        except json.JSONDecodeError as exc:
            log_msg("WARN", f"AI returned non-JSON payload ({exc}) — falling back to deterministic plan.")
    else:
        log_msg("WARN", f"Gemini API unreachable ({err}) — falling back to deterministic plan.")

    return build_deterministic_plan(telemetry), "deterministic-fallback"


# ------------------------------------------------------------------------------
# Safe Allowlisted Action Executor (With Cooldowns)
# ------------------------------------------------------------------------------
def execute_action(
    action_item: dict[str, Any],
    env: dict[str, str],
    state: dict[str, Any],
    dry_run: bool = False,
) -> dict[str, Any]:
    action = str(action_item.get("action", "")).strip()
    target = str(action_item.get("target", "")).strip()
    reason = str(action_item.get("reason", "")).strip()

    if action not in ALLOWED_ACTIONS:
        return {"action": action, "target": target, "status": "blocked", "detail": "Action not in safe allowlist"}
    if action == "noop_healthy":
        return {"action": action, "target": "", "status": "ok", "detail": "No remediation needed"}

    cooldown_key = f"{action}:{target}"
    cooldown_sec = ACTION_COOLDOWN_SECONDS.get(action, 120)
    now_ts = int(time.time())
    last_run = int(state.get("cooldowns", {}).get(cooldown_key, 0))
    if not dry_run and cooldown_sec > 0 and (now_ts - last_run) < cooldown_sec:
        rem = cooldown_sec - (now_ts - last_run)
        return {
            "action": action,
            "target": target,
            "status": "cooldown",
            "detail": f"Skipped by circuit breaker ({rem}s remaining)",
        }

    if dry_run:
        return {"action": action, "target": target, "status": "dry-run", "detail": reason}

    if platform.system() != "Linux" and action not in ("escalate_alert", "sync_secrets_vault"):
        return {
            "action": action,
            "target": target,
            "status": "skipped",
            "detail": f"Linux server required for {action} (current OS: {platform.system()})",
        }

    compose_file = REPO_DIR / "docker-compose.ovh.yml"
    rc = 0
    out = ""
    err = ""

    if action == "restart_container":
        if target not in ALLOWED_CONTAINERS:
            return {"action": action, "target": target, "status": "blocked", "detail": "Container not allowlisted"}
        rc, out, err = run_cmd(["docker", "restart", target], timeout=30)
    elif action == "compose_reconcile":
        rc, out, err = run_cmd(
            ["docker", "compose", "-f", str(compose_file), "up", "-d", "--no-build", "--remove-orphans"],
            timeout=90,
        )
    elif action == "reload_nginx":
        rc, out, err = run_cmd(["docker", "exec", "sparrowx-nginx", "nginx", "-t"], timeout=10)
        if rc == 0:
            rc, out, err = run_cmd(["docker", "exec", "sparrowx-nginx", "nginx", "-s", "reload"], timeout=10)
        else:
            rc, out, err = run_cmd(["docker", "restart", "sparrowx-nginx"], timeout=20)
    elif action == "prune_docker_cache":
        run_cmd(["docker", "image", "prune", "-f"], timeout=45)
        rc, out, err = run_cmd(["docker", "builder", "prune", "-f"], timeout=45)
        run_cmd(["journalctl", "--vacuum-size=100M"], timeout=20)
    elif action == "remove_conflicting_traefik":
        rc, out, err = run_cmd(["docker", "rm", "-f", "sparrowx-traefik"], timeout=15)
    elif action == "restart_docker_daemon":
        rc, out, err = run_cmd(["systemctl", "restart", "containerd", "docker"], timeout=45)
    elif action == "heal_apt_locks":
        p_rc, _, _ = run_cmd(["pgrep", "-x", "apt|apt-get|dpkg"], timeout=5)
        if p_rc != 0:
            for lck in ("/var/lib/dpkg/lock-frontend", "/var/lib/dpkg/lock", "/var/lib/apt/lists/lock"):
                try:
                    Path(lck).unlink(missing_ok=True)
                except OSError:
                    pass
            rc, out, err = run_cmd(["dpkg", "--configure", "-a"], timeout=60)
        else:
            out = "Active apt/dpkg process running; lock left intact"
    elif action == "sync_postgres_schema":
        schema_file = REPO_DIR / "ovh" / "schema.sql"
        if schema_file.is_file():
            pg_user = env.get("POSTGRES_USER", "sparrowx")
            pg_db = env.get("POSTGRES_DB", "sparrowx_db")
            cmd_str = f"docker exec -i -u postgres sparrowx-postgres psql -U '{pg_user}' -d '{pg_db}' < '{schema_file}'"
            rc, out, err = run_cmd(["bash", "-c", cmd_str], timeout=30)
            run_cmd(["docker", "restart", "sparrowx-postgrest"], timeout=20)
        else:
            rc, err = 1, "ovh/schema.sql not found"
    elif action == "restart_systemd_unit":
        unit = target if target.endswith((".service", ".timer")) else f"{target}.service"
        if unit not in ALLOWED_SYSTEMD_UNITS:
            return {"action": action, "target": unit, "status": "blocked", "detail": "Systemd unit not allowlisted"}
        rc, out, err = run_cmd(["systemctl", "restart", unit], timeout=25)
    elif action == "sync_secrets_vault":
        script = REPO_DIR / "deploy" / "secrets-vault.sh"
        rc, out, err = run_cmd(["bash", str(script), "decrypt", "--no-prompt"], timeout=25)
    elif action == "sync_cloudflare_dns":
        script = REPO_DIR / "deploy" / "cf-dns-sync.sh"
        rc, out, err = run_cmd(["bash", str(script)], timeout=45)
    elif action == "renew_ssl_certs":
        script = REPO_DIR / "deploy" / "ssl-renew.sh"
        rc, out, err = run_cmd(["bash", str(script)], timeout=120)
    elif action == "run_watchdog":
        script = REPO_DIR / "deploy" / "watchdog.sh"
        rc, out, err = run_cmd(["bash", str(script)], timeout=90)
    elif action == "run_doctor_fix":
        script = REPO_DIR / "fix.sh"
        rc, out, err = run_cmd(["bash", str(script), "--auto"], timeout=300)
    elif action == "trigger_backup":
        script = REPO_DIR / "deploy" / "sparrowx-backup-agent.sh"
        rc, out, err = run_cmd(["bash", str(script), "now"], timeout=90)
    elif action == "optimize_performance":
        script = REPO_DIR / "ovh" / "optimize-and-maintain.sh"
        rc, out, err = run_cmd(["bash", str(script), "--optimize"], timeout=90)
    elif action == "escalate_alert":
        out = f"Escalated to operator: {reason}"

    state.setdefault("cooldowns", {})[cooldown_key] = now_ts
    return {
        "action": action,
        "target": target,
        "status": "ok" if rc == 0 else "failed",
        "exit_code": rc,
        "detail": (out or err or reason)[:300],
    }


def notify_discord(
    env: dict[str, str],
    title: str,
    description: str,
    severity: str = "warning",
    fields: list[dict[str, Any]] | None = None,
    state: dict[str, Any] | None = None,
    dedupe_key: str | None = None,
    cooldown_sec: int = 900,
) -> None:
    webhook = (
        env.get("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL")
        or env.get("SPARROWX_DISCORD_WEBHOOK_URL")
        or ""
    ).strip()
    if not webhook.startswith("https://"):
        return

    if state is not None and dedupe_key:
        now_ts = int(time.time())
        alert_cd = state.setdefault("alert_cooldowns", {})
        last_sent = int(alert_cd.get(dedupe_key, 0))
        if (now_ts - last_sent) < cooldown_sec:
            return
        alert_cd[dedupe_key] = now_ts

    color_map = {"healthy": 0x10B981, "warning": 0xF59E0B, "critical": 0xEF4444}
    embed: dict[str, Any] = {
        "author": {"name": "SparrowX Telemetry · Autonomous AI SRE"},
        "title": title[:250],
        "description": description[:3500],
        "color": color_map.get(severity, 0x38BDF8),
        "footer": {"text": f"Host: {socket.gethostname()} • {utc_now_iso()} • 15m Dedupe Active"},
    }
    if fields:
        embed["fields"] = fields[:20]

    payload = {
        "username": "SparrowX Diagnostic & SOC Pipeline",
        "allowed_mentions": {"parse": []},
        "embeds": [embed],
    }
    req = urllib.request.Request(
        webhook,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "SparrowX-AI-Manager/1.1"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8):
            pass
    except Exception:
        pass


# ------------------------------------------------------------------------------
# Deploy Lock Helper & Systemd Installer
# ------------------------------------------------------------------------------
def acquire_deploy_lock():
    if fcntl is None or platform.system() != "Linux":
        return None
    lock_path = "/var/run/sparrowx-deploy.lock" if os.access("/var/run", os.W_OK) else "/tmp/sparrowx-deploy.lock"
    try:
        fh = open(lock_path, "w")
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return fh
    except OSError:
        return False


def install_systemd_daemon(interval: int) -> int:
    if platform.system() != "Linux":
        log_msg("ERR", "install-daemon is only supported on Linux systemd hosts.")
        return 1
    py_bin = shutil.which("python3") or "/usr/bin/python3"
    svc_path = Path("/etc/systemd/system/sparrowx-ai-manager.service")
    unit_text = f"""[Unit]
Description=SparrowX Autonomous AI Ops Manager & Self-Healing Regulator
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory={REPO_DIR}
EnvironmentFile=-{REPO_DIR}/.env
EnvironmentFile=-/etc/sparrowx/app.env
EnvironmentFile=-/etc/sparrowx/cf.env
ExecStart={py_bin} {REPO_DIR}/deploy/sparrowx-ai-manager.py daemon --interval {interval}
Restart=always
RestartSec=15

[Install]
WantedBy=multi-user.target
"""
    svc_path.write_text(unit_text, encoding="utf-8")
    run_cmd(["systemctl", "daemon-reload"], timeout=15)
    rc, _, err = run_cmd(["systemctl", "enable", "--now", "sparrowx-ai-manager.service"], timeout=20)
    if rc == 0:
        log_msg("OK", f"Installed & started sparrowx-ai-manager.service (interval={interval}s).")
        return 0
    log_msg("ERR", f"Failed to enable sparrowx-ai-manager.service: {err}")
    return rc


# ------------------------------------------------------------------------------
# Commands
# ------------------------------------------------------------------------------
def run_cycle(apply_fixes: bool, force_ai: bool = False) -> int:
    env = load_runtime_env()
    state = load_state()

    lock_handle = acquire_deploy_lock() if apply_fixes else None
    if lock_handle is False:
        log_msg("INFO", "Another SparrowX deploy/update is holding deploy lock — skipping cycle cleanly.")
        return 0

    try:
        telemetry = collect_system_telemetry(env)
        plan, engine = diagnose_with_ai(telemetry, env, force_ai=force_ai)

        severity = plan.get("severity", "healthy")
        root_cause = plan.get("root_cause", "")
        actions = plan.get("actions") or []
        advice = plan.get("preventive_advice", "")

        log_msg("INFO", f"Audit complete via {engine} | severity={severity.upper()} | anomalies={len(telemetry['anomalies'])}")
        log_msg("INFO", f"Diagnosis : {root_cause}")
        if advice:
            log_msg("INFO", f"Advice    : {advice}")

        results: list[dict[str, Any]] = []
        for act in actions:
            res = execute_action(act, env, state, dry_run=not apply_fixes)
            results.append(res)
            log_msg(
                "OK" if res["status"] in ("ok", "dry-run") else "WARN",
                f"Action {res['action']}({res.get('target', '')}) -> {res['status']}: {res.get('detail', '')}",
            )

        # Post-fix verification if any real fix ran
        did_fix = any(r["status"] == "ok" and r["action"] != "noop_healthy" for r in results)
        post_anomalies = telemetry["anomalies"]
        if apply_fixes and did_fix:
            time.sleep(3)
            post_tel = collect_system_telemetry(env)
            post_anomalies = post_tel["anomalies"]
            resolved = len(post_anomalies) < len(telemetry["anomalies"])
            log_msg(
                "OK" if not post_anomalies else "WARN",
                f"Post-fix verification: {len(telemetry['anomalies'])} -> {len(post_anomalies)} anomaly(ies).",
            )
            actions_summary = ", ".join(f"`{r['action']}` ({r['status']})" for r in results)
            diag_fields = [
                {
                    "name": "📍 Where It Happened",
                    "value": f"Host `{socket.gethostname()}` · `deploy/sparrowx-ai-manager.py` (Engine: `{engine}`)",
                    "inline": False,
                },
                {
                    "name": "❓ Why You Are Seeing This",
                    "value": (root_cause or "Telemetry anomaly detected during 60s autonomous SRE audit.")[:900],
                    "inline": False,
                },
                {
                    "name": "📖 What It Means",
                    "value": (
                        f"Executed {actions_summary}. Post-fix status: "
                        + ("**ALL CLEAR** (0 anomalies remaining)." if not post_anomalies else f"**{len(post_anomalies)} anomaly(ies) still active**.")
                    )[:900],
                    "inline": False,
                },
                {
                    "name": "🛠️ How To Fix",
                    "value": (
                        advice
                        or ("No manual action needed — auto-remediation succeeded." if not post_anomalies else "Run `sudo sparrowx-manager status` and `sudo sparrowx-doctor` on the server to inspect remaining anomalies.")
                    )[:900],
                    "inline": False,
                },
            ]
            notify_discord(
                env,
                f"⚙️ INFRASTRUCTURE HEALTH — AI SRE {'Auto-Fixed' if resolved else 'Triage Report'} ({severity.upper()})",
                f"Autonomous regulation cycle completed (`{len(telemetry['anomalies'])}` -> `{len(post_anomalies)}` anomalies).",
                severity="healthy" if not post_anomalies else severity,
                fields=diag_fields,
                state=state,
                dedupe_key=f"ai-fix:{root_cause[:120]}:{len(post_anomalies)}",
                cooldown_sec=900,
            )

        record = {
            "timestamp": utc_now_iso(),
            "engine": engine,
            "severity": severity,
            "root_cause": root_cause,
            "anomalies_before": len(telemetry["anomalies"]),
            "anomalies_after": len(post_anomalies),
            "actions": results,
            "advice": advice,
        }
        state["last_diagnosis"] = record
        if telemetry["anomalies"] or did_fix:
            state.setdefault("history", []).append(record)
        save_state(state)
        return 0
    finally:
        if lock_handle and lock_handle is not False:
            try:
                lock_handle.close()
            except Exception:
                pass


def cmd_test_ai() -> int:
    env = load_runtime_env()
    api_key = get_gemini_api_key(env)
    if not api_key:
        log_msg("ERR", "No GEMINI_API_KEY or SPARROWX_AI_KEY found in environment, /etc/sparrowx/app.env, or .env.local.")
        return 1
    masked = f"{api_key[:6]}...{api_key[-4:]}" if len(api_key) > 12 else "***"
    log_msg("INFO", f"Testing Gemini AI Manager connectivity (key={masked})...")
    text, model_used, err = call_gemini_interactions(
        api_key=api_key,
        system_instruction="You are the SparrowX AI Ops Manager. Reply in one short sentence confirming readiness.",
        prompt="Respond with a 1-sentence readiness confirmation for SparrowX autonomous infrastructure monitoring.",
        timeout=20,
    )
    if text:
        log_msg("OK", f"Connected to {model_used} -> {text}")
        return 0
    log_msg("ERR", f"Gemini API test failed: {err}")
    return 1


def cmd_ask(question: str) -> int:
    env = load_runtime_env()
    api_key = get_gemini_api_key(env)
    if not api_key:
        log_msg("ERR", "No GEMINI_API_KEY / SPARROWX_AI_KEY configured.")
        return 1
    telemetry = collect_system_telemetry(env)
    text, model_used, err = call_gemini_interactions(
        api_key=api_key,
        system_instruction=(
            "You are the SparrowX AI Ops Manager. Answer the operator's question concisely using the live server telemetry."
        ),
        prompt=f"Live telemetry:\n{json.dumps(telemetry, indent=2)}\n\nOperator question: {question}",
        timeout=30,
    )
    if text:
        print(f"\n[{model_used}]\n{text}\n")
        return 0
    log_msg("ERR", f"Gemini API request failed: {err}")
    return 1


def cmd_status() -> int:
    env = load_runtime_env()
    state = load_state()
    api_key = get_gemini_api_key(env)
    print("SparrowX Autonomous AI Ops Manager Status")
    print(f"  Repo Dir      : {REPO_DIR}")
    print(f"  Gemini Key    : {'CONFIGURED (' + str(len(api_key)) + ' chars)' if api_key else 'MISSING'}")
    print(f"  Log File      : {LOG_PATH}")
    print(f"  State File    : {STATE_PATH}")
    if platform.system() == "Linux" and shutil.which("systemctl"):
        _, st, _ = run_cmd(["systemctl", "is-active", "sparrowx-ai-manager.service"], timeout=4)
        print(f"  Daemon State  : {st or 'inactive'}")
    last = state.get("last_diagnosis")
    if last:
        print(f"  Last Audit    : {last.get('timestamp')} ({last.get('engine')}) -> {str(last.get('severity', '')).upper()}")
        print(f"  Root Cause    : {last.get('root_cause')}")
    else:
        print("  Last Audit    : None yet (run `sparrowx-manager check`)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="sparrowx-manager",
        description="SparrowX Autonomous AI Ops Manager & Self-Healing Regulator",
    )
    sub = parser.add_subparsers(dest="command")

    p_check = sub.add_parser("check", help="Run read-only telemetry audit + AI diagnosis")
    p_check.add_argument("--force-ai", action="store_true", help="Always ask Gemini even when no anomalies are detected")

    p_fix = sub.add_parser("fix", help="Diagnose with Gemini AI and execute safe autonomous fixes")
    p_fix.add_argument("--force-ai", action="store_true", help="Always consult Gemini even if healthy")

    p_daemon = sub.add_parser("daemon", help="Run continuous 24/7 autonomous regulation loop")
    p_daemon.add_argument("--interval", type=int, default=60, help="Seconds between regulation cycles (default: 60)")

    p_inst = sub.add_parser("install-daemon", help="Install & start systemd sparrowx-ai-manager.service")
    p_inst.add_argument("--interval", type=int, default=60, help="Seconds between regulation cycles (default: 60)")

    sub.add_parser("status", help="Show AI Ops Manager status and last diagnosis")
    sub.add_parser("test-ai", help="Verify Gemini API key & model chain connectivity")

    p_ask = sub.add_parser("ask", help="Ask the AI Manager about your live server telemetry")
    p_ask.add_argument("question", nargs="+", help="Question to ask")

    args = parser.parse_args()
    cmd = args.command or "status"

    if cmd == "check":
        return run_cycle(apply_fixes=False, force_ai=getattr(args, "force_ai", False))
    if cmd == "fix":
        return run_cycle(apply_fixes=True, force_ai=getattr(args, "force_ai", False))
    if cmd == "daemon":
        interval = max(15, int(getattr(args, "interval", 60)))
        log_msg("INFO", f"Starting SparrowX Autonomous AI Ops Manager daemon (interval={interval}s)...")
        while True:
            try:
                run_cycle(apply_fixes=True, force_ai=False)
            except Exception as exc:
                log_msg("ERR", f"Unhandled cycle exception: {exc}")
            time.sleep(interval)
    if cmd == "install-daemon":
        return install_systemd_daemon(max(15, int(getattr(args, "interval", 60))))
    if cmd == "status":
        return cmd_status()
    if cmd == "test-ai":
        return cmd_test_ai()
    if cmd == "ask":
        return cmd_ask(" ".join(args.question))
    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
