import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Cpu,
  CreditCard,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Network,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  Shield,
  Square,
  Terminal,
  Trash2,
  Wifi,
  Wrench,
  X,
} from "lucide-react";
import { INFRA_OS_IMAGES } from "@/services/infra/lib/infra-plans";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import { UpiAutoPayModal, type UpiCheckoutOrder } from "@/services/billing/components/UpiAutoPayModal";
import { ServiceDemoGate } from "@/services/support/components/ServiceDemoGate";
import {
  PaymenterSidebarBillingLinks,
  ServiceBillingDrawer,
  type BillingDrawerMode,
} from "@/services/billing/components/ServiceBillingDrawer";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { OAuthSignInButtons } from "@/services/auth/components/GoogleSignInButton";
import { DashboardSubscriptionLock } from "@/services/billing/components/DashboardSubscriptionLock";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminQuickClientInspector } from "@/services/support/components/AdminQuickClientInspector";
import { InfraDiagnosticsPanel } from "@/services/infra/components/InfraDiagnosticsPanel";
import { ServiceConfigGuard } from "@/components/ui/NotConfiguredNotice";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  clearMasterSsoSession,
  fetchMasterSsoUser,
  type HydratedMasterSsoUser,
} from "@/services/gateway/lib/developer-connection";
import { clearSessionToken, issueSignedSessionToken } from "@/services/platform/lib/advanced-features";
import type {
  InfraTelemetrySnapshot,
  ManagedInfraServer,
  ProxmoxConfigStatus,
} from "@/services/infra/server/proxmox.server";
import { OvhIpPoolManager } from "@/services/infra/components/OvhIpPoolManager";
import { InfraQuickDeployModal } from "@/services/infra/components/InfraQuickDeployModal";
import {
  InfraTelemetryCharts,
  type ExtendedTelemetrySnapshot,
} from "@/services/infra/components/InfraTelemetryCharts";
import { SparrowxWalletPill } from "@/services/billing/components/SparrowxWalletPill";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";

function isIpv4Address(ip?: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test((ip || "").trim());
}

function isPrivateIpv4Address(ip?: string): boolean {
  const v = (ip || "").trim();
  if (!isIpv4Address(v)) return false;
  return (
    /^10\./.test(v) ||
    /^127\./.test(v) ||
    /^169\.254\./.test(v) ||
    /^192\.168\./.test(v) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(v) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(v)
  );
}

function sanitizeInfraBrandText(value: string): string {
  return value
    .replace(/OVH\s+Tunnel\s+1:1\s+NAT/gi, "SparrowX Cloud")
    .replace(/OVH\s+Tunnel/gi, "SparrowX Cloud")
    .replace(/\bOVH\b/gi, "SparrowX Cloud")
    .replace(/Cloning\s+.*?\s+template\s+onto\s+[^.]*\.\.\./gi, "Installing your high-performance server...")
    .replace(/\bProxmox\s+(?:VE|Cloud-Init|API)?/gi, "Cloud Platform")
    .replace(/\bWireGuard\b/gi, "Private Cloud")
    .replace(/\bvmbr\d+\b/gi, "private-vlan")
    .replace(/\bQEMU\b/gi, "Compute")
    .replace(/\bcloning\b/gi, "deploying")
    .replace(/\bclone\b/gi, "deployment")
    .replace(/\blocal-lvm\b/gi, "NVMe Gen4")
    .replace(/\btunnel\b/gi, "private network");
}

type PanelSection =
  | "overview"
  | "diagnostics"
  | "ssh"
  | "network"
  | "os"
  | "snapshots"
  | "billing"
  | "proxmox";

const SIDEBAR_ITEMS: Array<{
  id: PanelSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "diagnostics", label: "Diagnostics & Auto-Fix", icon: Wrench },
  { id: "ssh", label: "SSH & Web Terminal", icon: Terminal },
  { id: "network", label: "IP & Networking", icon: Network },
  { id: "os", label: "OS & Reinstall", icon: Layers },
  { id: "snapshots", label: "Snapshots & Backups", icon: Camera },
  { id: "billing", label: "UPI Billing & Wallet", icon: CreditCard },
  { id: "proxmox", label: "Infra Setup (Admin)", icon: Settings, adminOnly: true },
];

type ResetPasswordCredentials = {
  username: string;
  password: string;
  ipv4: string;
  privateIp: string | null;
  hostname: string;
  sshPort: number;
  sshCommand: string;
  rdpCommand?: string | null;
  appliedVia: "guest_agent_and_cloud_init" | "cloud_init";
  appliedUsers?: string[];
  requiresReboot: boolean;
  guestAgentOnline?: boolean;
  rebootTriggered?: boolean;
  resetAt: string;
};

type ConsoleProbeState = {
  mode: "connecting" | "live" | "ssh-only" | "offline" | "unconfigured";
  vmStatus: string;
  guestAgentOnline: boolean;
  canResetPasswordLive: boolean;
  isWindows: boolean;
  sshCommand?: string;
  rdpCommand?: string | null;
  hint?: string;
};

interface ShellEntry {
  id: string;
  kind: "banner" | "cmd" | "notice" | "error";
  prompt?: string;
  command?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  timedOut?: boolean;
  durationMs?: number;
  text?: string;
}

const LINUX_QUICK_COMMANDS = [
  "uptime",
  "df -h",
  "free -m",
  "ip a",
  "systemctl --failed",
  "ss -tulpn",
  "ps aux --sort=-%cpu | head -n 10",
];

const WINDOWS_QUICK_COMMANDS = [
  "hostname",
  "ipconfig",
  "whoami",
  "tasklist",
];

function stripTerminalAnsi(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r/g, "");
}

function formatTerminalCwd(cwd: string, user: string): string {
  const home = user === "root" ? "/root" : `/home/${user}`;
  if (cwd === home) return "~";
  if (cwd.startsWith(`${home}/`)) return `~${cwd.slice(home.length)}`;
  return cwd || "/";
}

function formatExecDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function InfraWebShellConsole({
  server,
  hasAssignedIpv4,
  onCopy,
  copiedKey,
  onStartServer,
  startBusy,
  onProbeChange,
}: {
  server: ManagedInfraServer;
  hasAssignedIpv4: boolean;
  onCopy: (text: string, key: string) => void;
  copiedKey: string;
  onStartServer: () => void;
  startBusy: boolean;
  onProbeChange?: (probe: ConsoleProbeState) => void;
}) {
  const isWindowsGuess = server.os.toLowerCase().includes("windows");
  const fallbackHost = server.hostname.split(".")[0] || "server";
  const fallbackUser = server.sshUser || (isWindowsGuess ? "Administrator" : "root");
  const fallbackTarget = hasAssignedIpv4 ? server.ipv4 : server.hostname;
  const fallbackSsh = `ssh ${fallbackUser}@${fallbackTarget}${server.sshPort !== 22 ? ` -p ${server.sshPort}` : ""}`;
  const fallbackRdp = `mstsc /v:${fallbackTarget}`;

  const [mode, setMode] = useState<ConsoleProbeState["mode"]>("connecting");
  const [vmStatus, setVmStatus] = useState<string>(server.status || "unknown");
  const [agentOnline, setAgentOnline] = useState<boolean>(false);
  const [isWindows, setIsWindows] = useState<boolean>(isWindowsGuess);
  const [hostLabel, setHostLabel] = useState<string>(fallbackHost);
  const [userLabel, setUserLabel] = useState<string>(fallbackUser);
  const [osPretty, setOsPretty] = useState<string>(server.os || "Linux");
  const [cwd, setCwd] = useState<string>(fallbackUser === "root" ? "/root" : `/home/${fallbackUser}`);
  const [connectCmd, setConnectCmd] = useState<string>(isWindowsGuess ? fallbackRdp : fallbackSsh);
  const [statusHint, setStatusHint] = useState<string>("");
  const [entries, setEntries] = useState<ShellEntry[]>([]);
  const [input, setInput] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);

  const draftRef = React.useRef<string>("");
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const counterRef = React.useRef<number>(0);
  const connectSeqRef = React.useRef<number>(0);
  const onProbeChangeRef = React.useRef(onProbeChange);
  const serverRef = React.useRef(server);
  const hasAssignedIpv4Ref = React.useRef(hasAssignedIpv4);
  onProbeChangeRef.current = onProbeChange;
  serverRef.current = server;
  hasAssignedIpv4Ref.current = hasAssignedIpv4;

  const nextId = () => {
    counterRef.current += 1;
    return `spx-sh-${counterRef.current}`;
  };

  const promptText = isWindows
    ? `PS ${cwd || "C:\\"}>`
    : `${userLabel}@${hostLabel}:${formatTerminalCwd(cwd, userLabel)}${userLabel === "root" ? "#" : "$"}`;

  const connect = useCallback(async () => {
    const srv = serverRef.current;
    const assignedIp = hasAssignedIpv4Ref.current;
    const winGuess = srv.os.toLowerCase().includes("windows");
    const fbUser = srv.sshUser || (winGuess ? "Administrator" : "root");
    const fbTarget = assignedIp ? srv.ipv4 : srv.hostname;
    const fbSsh = `ssh ${fbUser}@${fbTarget}${srv.sshPort !== 22 ? ` -p ${srv.sshPort}` : ""}`;
    const fbRdp = `mstsc /v:${fbTarget}`;
    const reqSeq = ++connectSeqRef.current;

    setMode("connecting");
    setAgentOnline(false);
    setStatusHint("");
    setEntries([
      {
        id: nextId(),
        kind: "notice",
        text: `Connecting to SparrowX Web Shell on ${srv.hostname}…`,
      },
    ]);

    try {
      const res = await fetch("/api/infra/servers/console", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverId: srv.id }),
      });
      if (reqSeq !== connectSeqRef.current) return;
      const json = (await res.json()) as {
        ok?: boolean;
        mode?: "live" | "ssh-only" | "offline" | "unconfigured";
        vmStatus?: string;
        agentOnline?: boolean;
        guestAgentOnline?: boolean;
        canResetPasswordLive?: boolean;
        isWindows?: boolean;
        sshCommand?: string;
        rdpCommand?: string | null;
        hostname?: string;
        user?: string;
        cwd?: string;
        kernel?: string;
        uptime?: string;
        osPretty?: string;
        loadAvg?: string;
        hint?: string;
        code?: string;
        error?: string;
      };
      if (reqSeq !== connectSeqRef.current) return;

      const resolvedWindows = Boolean(json.isWindows ?? winGuess);
      const resolvedAgent = Boolean(json.guestAgentOnline ?? json.agentOnline);
      const resolvedVmStatus = json.vmStatus || (json.mode === "offline" ? "stopped" : srv.status || "unknown");
      const resolvedMode: ConsoleProbeState["mode"] = json.ok && json.mode
        ? json.mode
        : json.code === "VM_STOPPED"
          ? "offline"
          : json.code === "GUEST_AGENT_OFFLINE"
            ? "ssh-only"
            : "unconfigured";
      const resolvedCmd = resolvedWindows
        ? json.rdpCommand || fbRdp
        : json.sshCommand || fbSsh;

      setIsWindows(resolvedWindows);
      setVmStatus(resolvedVmStatus);
      setAgentOnline(resolvedAgent);
      setMode(resolvedMode);
      setConnectCmd(resolvedCmd);
      if (json.hostname) setHostLabel(json.hostname);
      if (json.user) setUserLabel(json.user);
      if (json.osPretty) setOsPretty(json.osPretty);
      if (json.cwd && json.cwd.trim()) setCwd(json.cwd.trim());

      onProbeChangeRef.current?.({
        mode: resolvedMode,
        vmStatus: resolvedVmStatus,
        guestAgentOnline: resolvedAgent,
        canResetPasswordLive: Boolean(json.canResetPasswordLive ?? resolvedAgent),
        isWindows: resolvedWindows,
        ...(json.sshCommand ? { sshCommand: json.sshCommand } : {}),
        ...(json.rdpCommand !== undefined ? { rdpCommand: json.rdpCommand } : {}),
        ...(json.hint ? { hint: json.hint } : {}),
      });

      if (resolvedMode === "live" && resolvedAgent) {
        const bannerLines = [
          `${json.osPretty || srv.os || "Linux"}${json.kernel ? ` (${json.kernel})` : ""}`,
          [
            json.uptime ? `uptime: ${json.uptime}` : null,
            json.loadAvg ? `load: ${json.loadAvg}` : null,
            assignedIp ? `ipv4: ${srv.ipv4}` : null,
          ]
            .filter(Boolean)
            .join("  ·  "),
          "Web Shell ready. Use ↑/↓ for history, Ctrl+L to clear, or click a quick command above.",
        ]
          .filter(Boolean)
          .join("\n");
        setEntries([{ id: nextId(), kind: "banner", text: bannerLines }]);
        window.setTimeout(() => inputRef.current?.focus(), 60);
      } else if (resolvedMode === "offline") {
        const msg =
          json.hint ||
          json.error ||
          "Server is currently stopped. Start the server to activate the live Web Shell.";
        setStatusHint(msg);
        setEntries([{ id: nextId(), kind: "notice", text: msg }]);
      } else if (resolvedMode === "ssh-only") {
        const msg =
          json.hint ||
          json.error ||
          "Guest Agent is currently offline. Connect using direct SSH/RDP or retry once the OS finishes booting.";
        setStatusHint(msg);
        setEntries([
          { id: nextId(), kind: "notice", text: msg },
          { id: nextId(), kind: "notice", text: `Direct access: ${resolvedCmd}` },
        ]);
      } else {
        const errText = sanitizeInfraBrandText(
          json.error || json.hint || "Live Web Shell is unavailable right now.",
        );
        setStatusHint(errText);
        setEntries([
          { id: nextId(), kind: "error", text: errText },
          { id: nextId(), kind: "notice", text: `Direct access: ${resolvedCmd}` },
        ]);
      }
    } catch {
      if (reqSeq !== connectSeqRef.current) return;
      const errText = "Unable to reach /api/infra/servers/console. Check your network and retry.";
      setMode("unconfigured");
      setAgentOnline(false);
      setStatusHint(errText);
      setEntries([{ id: nextId(), kind: "error", text: errText }]);
    }
  }, [server.id]);

  useEffect(() => {
    const srv = serverRef.current;
    const winGuess = srv.os.toLowerCase().includes("windows");
    const fbHost = srv.hostname.split(".")[0] || "server";
    const fbUser = srv.sshUser || (winGuess ? "Administrator" : "root");
    const fbTarget = hasAssignedIpv4Ref.current ? srv.ipv4 : srv.hostname;
    const fbSsh = `ssh ${fbUser}@${fbTarget}${srv.sshPort !== 22 ? ` -p ${srv.sshPort}` : ""}`;
    const fbRdp = `mstsc /v:${fbTarget}`;

    setHostLabel(fbHost);
    setUserLabel(fbUser);
    setOsPretty(srv.os || "Linux");
    setIsWindows(winGuess);
    setCwd(fbUser === "root" ? "/root" : `/home/${fbUser}`);
    setConnectCmd(winGuess ? fbRdp : fbSsh);
    setHistory([]);
    setHistoryIdx(-1);
    draftRef.current = "";
    setInput("");
    void connect();
  }, [server.id, connect]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, busy]);

  useEffect(() => {
    if (!expanded) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [expanded]);

  const executeCommand = async (rawCommand: string) => {
    const cmd = rawCommand.trim();
    if (!cmd || busy) return;

    setHistory((prev) => (prev[prev.length - 1] === cmd ? prev : [...prev.slice(-99), cmd]));
    setHistoryIdx(-1);
    draftRef.current = "";
    setInput("");

    if (cmd === "clear" || cmd === "cls") {
      setEntries([]);
      return;
    }

    if (cmd === "help") {
      setEntries((prev) => [
        ...prev,
        {
          id: nextId(),
          kind: "cmd",
          prompt: promptText,
          command: cmd,
          stdout: [
            "Web Shell shortcuts:",
            "  clear        Clear output viewport (Ctrl+L)",
            "  Up / Down    Navigate command history",
            "  Ctrl+C       Cancel current input line",
            "  help         Show this reference",
            "",
            "Tip: Working directory persists across commands. Use finite flags for streaming tools (e.g. top -bn1, journalctl -n 25 --no-pager).",
          ].join("\n"),
          exitCode: 0,
          durationMs: 0,
        },
      ]);
      return;
    }

    const activePrompt = promptText;
    setBusy(true);
    try {
      const res = await fetch("/api/infra/servers/console", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverId: server.id, command: cmd, cwd }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        vmStatus?: string;
        agentOnline?: boolean;
        guestAgentOnline?: boolean;
        exitcode?: number;
        exitCode?: number;
        stdout?: string;
        stderr?: string;
        cwd?: string;
        durationMs?: number;
        timedOut?: boolean;
        code?: string;
        error?: string;
      };

      if (json.vmStatus) setVmStatus(json.vmStatus);
      if (json.cwd && json.cwd.trim()) setCwd(json.cwd.trim());

      const resolvedAgent = json.guestAgentOnline ?? json.agentOnline;
      if (resolvedAgent === true) {
        setAgentOnline(true);
        setMode("live");
      } else if (resolvedAgent === false) {
        setAgentOnline(false);
        const nextMode = json.code === "VM_STOPPED" ? "offline" : "ssh-only";
        setMode(nextMode);
        if (json.error) setStatusHint(sanitizeInfraBrandText(json.error));
      }

      const resolvedExit = json.exitCode ?? json.exitcode;
      if (json.ok) {
        const cleanOut = json.stdout ? stripTerminalAnsi(json.stdout).replace(/\n$/, "") : "";
        const cleanErr = json.stderr ? stripTerminalAnsi(json.stderr).replace(/\n$/, "") : "";
        setEntries((prev) => [
          ...prev,
          {
            id: nextId(),
            kind: "cmd",
            prompt: activePrompt,
            command: cmd,
            ...(cleanOut ? { stdout: cleanOut } : {}),
            ...(cleanErr ? { stderr: cleanErr } : {}),
            ...(resolvedExit !== undefined ? { exitCode: resolvedExit } : {}),
            ...(json.timedOut ? { timedOut: true } : {}),
            ...(json.durationMs !== undefined ? { durationMs: json.durationMs } : {}),
          },
        ]);
      } else {
        const errText =
          json.code === "VM_STOPPED"
            ? "VM is stopped. Start the server before running shell commands."
            : json.code === "GUEST_AGENT_OFFLINE"
              ? "Guest Agent is offline. Use direct SSH/RDP or reconnect once the agent is running."
              : json.code === "RATE_LIMITED"
                ? json.error || "Rate limit exceeded. Wait a moment and retry."
                : sanitizeInfraBrandText(json.error || "Command execution failed.");
        setEntries((prev) => [
          ...prev,
          {
            id: nextId(),
            kind: "cmd",
            prompt: activePrompt,
            command: cmd,
            stderr: errText,
            exitCode: json.timedOut ? 124 : (resolvedExit ?? 1),
            ...(json.timedOut ? { timedOut: true } : {}),
            ...(json.durationMs !== undefined ? { durationMs: json.durationMs } : {}),
          },
        ]);
      }
    } catch {
      setEntries((prev) => [
        ...prev,
        {
          id: nextId(),
          kind: "cmd",
          prompt: activePrompt,
          command: cmd,
          stderr: "Network error communicating with SparrowX Web Shell API.",
          exitCode: 1,
        },
      ]);
    } finally {
      setBusy(false);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      setEntries([]);
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      const canceled = input;
      setInput("");
      setHistoryIdx(-1);
      draftRef.current = "";
      setEntries((prev) => [
        ...prev,
        {
          id: nextId(),
          kind: "cmd",
          prompt: promptText,
          command: `${canceled}^C`,
          exitCode: 130,
        },
      ]);
      return;
    }
    if (e.key === "ArrowUp") {
      if (history.length === 0) return;
      e.preventDefault();
      if (historyIdx === -1) {
        draftRef.current = input;
        const nextIdx = history.length - 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx] ?? "");
      } else if (historyIdx > 0) {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx] ?? "");
      }
      return;
    }
    if (e.key === "ArrowDown") {
      if (historyIdx === -1) return;
      e.preventDefault();
      if (historyIdx < history.length - 1) {
        const nextIdx = historyIdx + 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx] ?? "");
      } else {
        setHistoryIdx(-1);
        setInput(draftRef.current);
      }
    }
  };

  const copyTranscript = () => {
    const lines: string[] = [];
    for (const entry of entries) {
      if (entry.kind === "cmd") {
        lines.push(`${entry.prompt ?? promptText} ${entry.command ?? ""}`);
        if (entry.stdout) lines.push(entry.stdout);
        if (entry.stderr) lines.push(entry.stderr);
      } else if (entry.text) {
        lines.push(entry.text);
      }
    }
    onCopy(lines.join("\n"), "terminal-log");
  };

  const vmRunning = vmStatus === "running" || mode === "live";
  const vmStopped = vmStatus === "stopped" || mode === "offline";
  const quickCommands = isWindows ? WINDOWS_QUICK_COMMANDS : LINUX_QUICK_COMMANDS;

  return (
    <div
      className={
        expanded
          ? "spx-terminal-dark fixed inset-4 z-50 flex flex-col rounded-2xl border border-white/15 bg-black shadow-2xl overflow-hidden"
          : "spx-terminal-dark flex flex-col rounded-xl border border-white/[0.08] bg-black overflow-hidden"
      }
    >
      {/* Jet-Black Terminal Chrome Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#050505] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Terminal className="size-4 text-sky-400" aria-hidden="true" />
            <span className="font-mono text-xs font-semibold text-white truncate">
              {userLabel}@{hostLabel}
            </span>
          </div>

          {/* Live VM Status Indicator */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${
              mode === "connecting"
                ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                : vmRunning
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                mode === "connecting"
                  ? "bg-sky-400 animate-pulse"
                  : vmRunning
                    ? "bg-emerald-400"
                    : "bg-rose-400"
              }`}
              aria-hidden="true"
            />
            {mode === "connecting" ? "Probing VM…" : vmRunning ? "VM Running" : "VM Stopped"}
          </span>

          {/* Live Guest Agent Indicator */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${
              mode === "connecting"
                ? "border-white/10 bg-[#0A0A0A] text-zinc-400"
                : agentOnline
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                mode === "connecting"
                  ? "bg-zinc-500"
                  : agentOnline
                    ? "bg-emerald-400"
                    : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
            {mode === "connecting"
              ? "Checking Agent…"
              : agentOnline
                ? "Guest Agent Online"
                : "Guest Agent Offline"}
          </span>

          <span className="hidden md:inline font-mono text-[11px] text-zinc-500 truncate">
            {hasAssignedIpv4
              ? isPrivateIpv4Address(server.ipv4)
                ? `${server.ipv4} (LAN)`
                : server.ipv4
              : isIpv4Address(server.tunnelPrivateIp)
                ? `${server.tunnelPrivateIp} (Tunnel)`
                : "Pending IP"}{" "}
            · {osPretty}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void connect()}
            disabled={mode === "connecting" || busy}
            className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0A0A0A] hover:border-white/20 px-2.5 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`size-3 ${mode === "connecting" ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Reconnect</span>
          </button>
          <button
            type="button"
            onClick={copyTranscript}
            className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0A0A0A] hover:border-white/20 px-2.5 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            {copiedKey === "terminal-log" ? (
              <Check className="size-3 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            <span>{copiedKey === "terminal-log" ? "Copied" : "Copy Log"}</span>
          </button>
          <button
            type="button"
            onClick={() => setEntries([])}
            className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0A0A0A] hover:border-white/20 px-2.5 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            <Eraser className="size-3" aria-hidden="true" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Exit fullscreen console" : "Expand console"}
            title={expanded ? "Exit fullscreen (Esc)" : "Expand console"}
            className="h-7 inline-flex items-center justify-center rounded-md border border-white/[0.08] bg-[#0A0A0A] hover:border-white/20 px-2 text-zinc-200 transition-colors cursor-pointer"
          >
            {expanded ? (
              <Minimize2 className="size-3" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Quick Command Chips */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] bg-[#050505] px-4 py-2">
        <span className="text-[11px] font-mono text-zinc-500 mr-1">Quick:</span>
        {quickCommands.map((quick) => (
          <button
            key={quick}
            type="button"
            disabled={busy || mode === "connecting" || !agentOnline}
            onClick={() => void executeCommand(quick)}
            className="rounded-md border border-white/[0.08] bg-[#0A0A0A] hover:border-sky-400/50 hover:text-white px-2.5 py-0.5 font-mono text-[11px] text-zinc-300 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {quick}
          </button>
        ))}
      </div>

      {/* Honest Offline / Agent-Unavailable Banner */}
      {!agentOnline && mode !== "connecting" && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 text-xs ${
            vmStopped
              ? "border-rose-500/25 bg-rose-500/[0.07] text-rose-100"
              : "border-amber-500/25 bg-amber-500/[0.07] text-amber-100"
          }`}
        >
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold">
              {vmStopped
                ? "Server is stopped — Web Shell offline"
                : "Guest Agent offline — Direct SSH/RDP available"}
            </div>
            <p className="text-[11px] text-zinc-300">
              {statusHint ||
                (vmStopped
                  ? "Start your server to open an interactive Web Shell session."
                  : "Live browser shell requires the Guest Agent. Connect via direct SSH/RDP below or retry.")}
            </p>
            <div className="font-mono text-[11px] text-emerald-300 break-all pt-0.5">
              {connectCmd}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {vmStopped && (
              <button
                type="button"
                disabled={startBusy}
                onClick={onStartServer}
                className="h-7 inline-flex items-center gap-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 px-3 text-[11px] font-semibold text-black cursor-pointer disabled:opacity-50"
              >
                {startBusy ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="size-3" aria-hidden="true" />
                )}
                <span>{startBusy ? "Starting…" : "Start Server"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onCopy(connectCmd, "terminal-ssh-fallback")}
              className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#0A0A0A] hover:border-white/30 px-2.5 text-[11px] font-medium text-white cursor-pointer"
            >
              {copiedKey === "terminal-ssh-fallback" ? (
                <Check className="size-3 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
              <span>{copiedKey === "terminal-ssh-fallback" ? "Copied" : isWindows ? "Copy RDP" : "Copy SSH"}</span>
            </button>
            <button
              type="button"
              onClick={() => void connect()}
              className="h-7 inline-flex items-center gap-1.5 rounded-md bg-white hover:bg-zinc-200 px-2.5 text-[11px] font-semibold text-black cursor-pointer"
            >
              <RefreshCw className="size-3" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Interactive Jet-Black Viewport */}
      <div
        ref={viewportRef}
        onClick={() => {
          const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
          if (!sel) inputRef.current?.focus();
        }}
        className={`flex-1 overflow-y-auto bg-black px-4 py-3.5 font-mono text-xs leading-relaxed cursor-text ${
          expanded ? "min-h-0" : "min-h-[340px] max-h-[480px]"
        }`}
      >
        <div className="space-y-3">
          {entries.map((entry) => {
            if (entry.kind === "banner") {
              return (
                <pre
                  key={entry.id}
                  className="whitespace-pre-wrap break-words rounded-lg border border-emerald-500/20 bg-[#050505] px-3 py-2 text-[11px] text-emerald-300/95"
                >
                  {entry.text}
                </pre>
              );
            }
            if (entry.kind === "notice") {
              return (
                <div key={entry.id} className="whitespace-pre-wrap break-words text-zinc-400">
                  {entry.text}
                </div>
              );
            }
            if (entry.kind === "error") {
              return (
                <div key={entry.id} className="whitespace-pre-wrap break-words text-rose-300">
                  {entry.text}
                </div>
              );
            }

            const failed = entry.exitCode !== undefined && entry.exitCode !== 0;
            return (
              <div key={entry.id} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="break-all">
                    <span className="text-emerald-400 font-semibold">{entry.prompt}</span>{" "}
                    <span className="text-white">{entry.command}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] tabular-nums shrink-0">
                    {entry.durationMs !== undefined && entry.durationMs > 0 && (
                      <span className="text-zinc-500">{formatExecDuration(entry.durationMs)}</span>
                    )}
                    {entry.timedOut && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.2 text-amber-300">
                        TIMEOUT
                      </span>
                    )}
                    {failed && (
                      <span className="rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.2 text-rose-300">
                        exit {entry.exitCode}
                      </span>
                    )}
                  </div>
                </div>
                {entry.stdout && (
                  <pre className="whitespace-pre-wrap break-words text-zinc-200">{entry.stdout}</pre>
                )}
                {entry.stderr && (
                  <pre className="whitespace-pre-wrap break-words text-amber-300">{entry.stderr}</pre>
                )}
                {!entry.stdout && !entry.stderr && !failed && (
                  <div className="text-zinc-600 text-[11px]">(no output)</div>
                )}
              </div>
            );
          })}

          {busy && (
            <div className="inline-flex items-center gap-2 text-sky-300">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              <span>executing…</span>
            </div>
          )}

          {/* Active Prompt Line */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeCommand(input);
            }}
            className="flex items-center gap-2 pt-1"
          >
            <label
              htmlFor={`spx-web-shell-input-${server.id}`}
              className="text-emerald-400 font-semibold shrink-0 select-none"
            >
              {promptText}
            </label>
            <input
              id={`spx-web-shell-input-${server.id}`}
              ref={inputRef}
              type="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy || mode === "connecting" || !agentOnline}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (historyIdx === -1) draftRef.current = e.target.value;
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                agentOnline
                  ? "Type a command (e.g. uptime, df -h, docker ps)…"
                  : vmStopped
                    ? "Start the server to run commands"
                    : "Guest Agent offline — retry or use direct SSH"
              }
              className="w-full min-w-0 bg-transparent text-white placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
            />
          </form>
        </div>
      </div>

      {/* Footer Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#050505] px-4 py-1.5 font-mono text-[10px] text-zinc-500">
        <span className="truncate">cwd: {cwd}</span>
        <span>Enter run · ↑/↓ history · Ctrl+L clear · Ctrl+C cancel · Esc exit expand</span>
      </div>
    </div>
  );
}

function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return "Offline";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function SparrowxInfraDashboard() {
  const [servers, setServers] = useState<ManagedInfraServer[]>([]);
  const [proxmox, setProxmox] = useState<ProxmoxConfigStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [section, setSection] = useState<PanelSection>("overview");
  const [loading, setLoading] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<string>("");
  const [deletingSnapshotId, setDeletingSnapshotId] = useState<string>("");
  const [refreshingMetrics, setRefreshingMetrics] = useState<boolean>(false);
  const [metricsRefreshTick, setMetricsRefreshTick] = useState<number>(0);
  const [liveTelemetry, setLiveTelemetry] = useState<Record<string, ExtendedTelemetrySnapshot>>({});
  const handleTelemetrySnapshot = useCallback(
    (serverId: string, snapshot: ExtendedTelemetrySnapshot) => {
      setLiveTelemetry((prev) => ({ ...prev, [serverId]: snapshot }));
      setServers((prev) =>
        prev.map((s) => {
          if (s.id !== serverId) return s;
          const nextStatus =
            snapshot.status === "running" ||
            snapshot.status === "stopped" ||
            snapshot.status === "rebooting" ||
            snapshot.status === "provisioning"
              ? snapshot.status
              : s.status;
          return {
            ...s,
            status: nextStatus,
            telemetryLive: snapshot.telemetryLive,
            cpuUsagePct: snapshot.cpuPct,
            ramUsedGb: snapshot.ramUsedGb,
            ...(snapshot.diskUsedGb > 0 ? { diskUsedGb: snapshot.diskUsedGb } : {}),
            ...(snapshot.uptimeSeconds > 0 ? { uptimeSeconds: snapshot.uptimeSeconds } : {}),
            ...(snapshot.ipv4 && snapshot.ipv4 !== "Unassigned" ? { ipv4: snapshot.ipv4 } : {}),
            ...(snapshot.provisioningState ? { provisioningState: snapshot.provisioningState } : {}),
            ...(snapshot.provisioningProgressPct !== undefined
              ? { provisioningProgressPct: snapshot.provisioningProgressPct }
              : {}),
            ...(snapshot.provisioningMessage ? { provisioningMessage: snapshot.provisioningMessage } : {}),
            ...(snapshot.provisioningLogs ? { provisioningLogs: snapshot.provisioningLogs } : {}),
          };
        }),
      );
      setConsoleProbe((prev) =>
        prev && prev.guestAgentOnline !== snapshot.agentOnline
          ? { ...prev, guestAgentOnline: snapshot.agentOnline, canResetPasswordLive: snapshot.agentOnline }
          : prev,
      );
    },
    [],
  );
  const [quickDeployOpen, setQuickDeployOpen] = useState(false);
  const [serverSearch, setServerSearch] = useState("");
  const [serverFilter, setServerFilter] = useState<"all" | "vps" | "vds" | "online">("all");
  const [networkTuneBusy, setNetworkTuneBusy] = useState(false);
  const [networkTuneResult, setNetworkTuneResult] = useState<{
    ok: boolean;
    ovhSync?: {
      ok: boolean;
      discoveredCount: number;
      addedCount: number;
      updatedCount: number;
      geoAdaptedCount: number;
      endpointUsed?: string;
      error?: string;
    };
    tuneResult?: {
      total: number;
      tuned: number;
      failed: number;
      results: Array<{
        serverId: string;
        vmid: number;
        hostname: string;
        ok: boolean;
        detail: string;
      }>;
    };
    autoDeployTriggered?: number;
    error?: string;
  } | null>(null);
  const [fixSshAgentBusy, setFixSshAgentBusy] = useState(false);
  const [terminateTarget, setTerminateTarget] = useState<ManagedInfraServer | null>(null);
  const [forceTerminate, setForceTerminate] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [rebuildConfirmOpen, setRebuildConfirmOpen] = useState(false);
  const [pveVerifyBusy, setPveVerifyBusy] = useState(false);
  const [pveVerifyResult, setPveVerifyResult] = useState<{ ok: boolean; error?: string } | null>(null);
  const [fleetTuneBusy, setFleetTuneBusy] = useState(false);
  const [fleetTuneResult, setFleetTuneResult] = useState<{
    ok: boolean;
    total: number;
    tuned: number;
    skipped: number;
    failed: number;
    results: Array<{
      serverId: string;
      name: string;
      hostname: string;
      status: "tuned" | "skipped" | "failed";
      detail: string;
    }>;
    error?: string;
  } | null>(null);
  const [pveVerifyFields, setPveVerifyFields] = useState({
    apiUrl: "",
    node: "spa",
    tokenId: "",
    tokenSecret: "",
    tlsFingerprint: "",
  });
  const [toastMsg, setToastMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>("");
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);

  // SSH / Console state
  const [sshKeyLabel, setSshKeyLabel] = useState("");
  const [sshKeyPub, setSshKeyPub] = useState("");
  const [rotatedPass, setRotatedPass] = useState("");
  const [resetCredentials, setResetCredentials] = useState<ResetPasswordCredentials | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(true);
  const [resetError, setResetError] = useState("");
  const [resetResult, setResetResult] = useState<{
    appliedLive?: boolean | undefined;
    rebootRequired?: boolean | undefined;
    appliedVia?: "guest_agent_and_cloud_init" | "cloud_init" | undefined;
    message: string;
  } | null>(null);
  const [customResetPass, setCustomResetPass] = useState("");
  const [showCustomResetPass, setShowCustomResetPass] = useState(false);
  const [rebootToApply, setRebootToApply] = useState(false);
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const [consoleProbe, setConsoleProbe] = useState<ConsoleProbeState | null>(null);

  // Network / OS / Snapshot form state
  const [rdnsInput, setRdnsInput] = useState("");
  const [selectedOs, setSelectedOs] = useState(INFRA_OS_IMAGES[0]!.label);
  const [snapName, setSnapName] = useState("");

  // Billing & UPI state
  const [recentOrders, setRecentOrders] = useState<UpiCheckoutOrder[]>([]);
  const [upiModalOpen, setUpiModalOpen] = useState(false);
  const [billingDrawer, setBillingDrawer] = useState<BillingDrawerMode>({ open: false });
  const [topupAmount, setTopupAmount] = useState(849);
  const [ssoUser, setSsoUser] = useState<HydratedMasterSsoUser | null>(null);
  const [viewerRole, setViewerRole] = useState<"admin" | "client">("client");
  const [fleetScope, setFleetScope] = useState<"mine" | "fleet">("mine");
  const [ownedCount, setOwnedCount] = useState<number>(0);
  const [fleetCount, setFleetCount] = useState<number>(0);
  const isAdmin = viewerRole === "admin" || ssoUser?.role === "admin";
  const proxmoxAuthFailed = Boolean(proxmox?.lastError?.includes("HTTP 401"));
  const visibleSidebarItems = useMemo(
    () => SIDEBAR_ITEMS.filter((item) => !item.adminOnly || isAdmin),
    [isAdmin],
  );

  useEffect(() => {
    let active = true;
    void fetchMasterSsoUser().then((u) => {
      if (!active || !u) return;
      setSsoUser(u);
      issueSignedSessionToken({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        tenantId: u.tenantId,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const notify = (tone: "ok" | "err", text: string) => {
    setToastMsg({ tone, text });
    window.setTimeout(() => setToastMsg(null), 4500);
  };

  const verifyProxmoxSetup = async (save = false) => {
    setPveVerifyBusy(true);
    setPveVerifyResult(null);
    try {
      const res = await fetch("/api/infra/proxmox/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...pveVerifyFields, save }),
      });
      const result = (await res.json()) as { ok?: boolean; saved?: boolean; error?: string };
      setPveVerifyResult({
        ok: Boolean(result.ok),
        ...(result.error ? { error: result.error } : {}),
      });
      if (result.ok && save && result.saved) {
        notify("ok", "Proxmox credentials verified and saved encrypted. Refreshing live telemetry…");
        await fetchServers();
      }
    } catch {
      setPveVerifyResult({ ok: false, error: "Could not reach the verification endpoint." });
    } finally {
      setPveVerifyBusy(false);
    }
  };

  const runFleetLowLatency = async () => {
    setFleetTuneBusy(true);
    setFleetTuneResult(null);
    try {
      const res = await fetch("/api/infra/diagnostics", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "optimize_fleet" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        total?: number;
        tuned?: number;
        skipped?: number;
        failed?: number;
        results?: Array<{
          serverId: string;
          name: string;
          hostname: string;
          status: "tuned" | "skipped" | "failed";
          detail: string;
        }>;
        error?: string;
      };
      setFleetTuneResult({
        ok: Boolean(json.ok),
        total: json.total ?? 0,
        tuned: json.tuned ?? 0,
        skipped: json.skipped ?? 0,
        failed: json.failed ?? 0,
        results: Array.isArray(json.results) ? json.results : [],
        ...(json.error ? { error: json.error } : {}),
      });
      if (res.ok && json.ok) {
        notify("ok", `Low-latency tuning applied to ${json.tuned ?? 0} running VPS instance(s).`);
      } else {
        notify("err", json.error || `Fleet tuning completed with ${json.failed ?? 0} failure(s).`);
      }
    } catch {
      setFleetTuneResult({
        ok: false,
        total: 0,
        tuned: 0,
        skipped: 0,
        failed: 0,
        results: [],
        error: "Could not reach /api/infra/diagnostics.",
      });
      notify("err", "Network error running fleet low-latency maintenance.");
    } finally {
      setFleetTuneBusy(false);
    }
  };

  const fetchServers = useCallback(async (overrideScope?: "mine" | "fleet", reconcileIpAssignments = false, fresh = false) => {
    try {
      const targetScope = overrideScope ?? fleetScope;
      const reconcileQuery = reconcileIpAssignments ? "&reconcile=ip" : "";
      const freshQuery = fresh ? "&fresh=1" : "";
      const res = await fetch(`/api/infra/servers?scope=${encodeURIComponent(targetScope)}${reconcileQuery}${freshQuery}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        viewerRole?: "admin" | "client";
        scope?: "mine" | "fleet";
        ownedCount?: number;
        fleetCount?: number;
        proxmox?: ProxmoxConfigStatus;
        servers?: ManagedInfraServer[];
      };
      if (json.ok && Array.isArray(json.servers)) {
        const resolvedRole = json.viewerRole === "admin" ? "admin" : "client";
        setViewerRole(resolvedRole);
        setOwnedCount(typeof json.ownedCount === "number" ? json.ownedCount : json.servers.length);
        setFleetCount(typeof json.fleetCount === "number" ? json.fleetCount : json.servers.length);
        if (resolvedRole !== "admin" && section === "proxmox") {
          setSection("overview");
        }
        setServers(json.servers);
        if (json.proxmox) setProxmox(json.proxmox);
        setSelectedId((prev) =>
          prev && json.servers!.some((s) => s.id === prev)
            ? prev
            : (json.servers![0]?.id ?? ""),
        );
      }
      return json;
    } catch {
      notify("err", "Unable to reach /api/infra/servers");
      return null;
    } finally {
      setLoading(false);
    }
  }, [fleetScope, section]);

  const fetchUpiOrders = useCallback(async () => {
    try {
      const res = await fetch("/api/pay/order?mine=1", { credentials: "include" });
      if (!res.ok) return;
      const json = (await res.json()) as { ok?: boolean; orders?: UpiCheckoutOrder[] };
      if (json.ok && Array.isArray(json.orders)) {
        setRecentOrders(json.orders);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchServers();
    void fetchUpiOrders();
  }, [fetchServers, fetchUpiOrders]);

  const hasActiveInstall = useMemo(
    () =>
      servers.some(
        (s) =>
          s.provisioningState === "cloning" ||
          s.provisioningState === "configuring" ||
          (s.status === "provisioning" && s.provisioningState !== "awaiting_ip"),
      ),
    [servers],
  );

  useEffect(() => {
    if (!hasActiveInstall) return;
    const timer = window.setInterval(() => {
      void fetchServers();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveInstall, fetchServers]);

  useEffect(() => {
    if (section !== "overview" || hasActiveInstall || servers.length === 0) return;
    const timer = window.setInterval(() => {
      void fetchServers();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [section, hasActiveInstall, servers.length, fetchServers]);

  const filteredServers = useMemo(() => {
    const q = serverSearch.trim().toLowerCase();
    return servers.filter((srv) => {
      if (serverFilter === "vps" && srv.category !== "vps") return false;
      if (serverFilter === "vds" && srv.category !== "vds" && srv.category !== "dedicated" && srv.category !== "bare-metal") return false;
      if (serverFilter === "online" && srv.status !== "running") return false;
      if (!q) return true;
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.hostname.toLowerCase().includes(q) ||
        srv.ipv4.toLowerCase().includes(q) ||
        srv.region.toLowerCase().includes(q) ||
        String(srv.vmid).includes(q)
      );
    });
  }, [servers, serverSearch, serverFilter]);

  const runNetworkTuneAll = async () => {
    setNetworkTuneBusy(true);
    setNetworkTuneResult(null);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tune_network" }),
      });
      const json = (await res.json().catch(() => null)) as typeof networkTuneResult;
      if (!res.ok || !json?.ok) {
        const errText = json?.error || `Network tune failed (HTTP ${res.status}).`;
        setNetworkTuneResult({ ok: false, error: errText });
        notify("err", errText);
        return;
      }
      setNetworkTuneResult(json);
      notify(
        "ok",
        `Tuned ${json.tuneResult?.tuned ?? 0}/${json.tuneResult?.total ?? 0} VM(s) · OVH IPs discovered: ${json.ovhSync?.discoveredCount ?? 0}.`,
      );
      void fetchServers(undefined, false, true);
    } catch {
      setNetworkTuneResult({ ok: false, error: "Network error calling /api/infra/ip-pool." });
      notify("err", "Network error tuning Proxmox & OVH network.");
    } finally {
      setNetworkTuneBusy(false);
    }
  };

  const runOneClickFixSshAgent = async () => {
    if (!activeServer) return;
    setFixSshAgentBusy(true);
    try {
      const res = await fetch("/api/infra/diagnostics", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "autofix",
          serverId: activeServer.id,
          fixAction: "tune_vm_network",
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        steps?: Array<{ status: string; detail: string }>;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        notify("err", json?.error || "SSH & Agent repair failed.");
        return;
      }
      const msg = json.steps?.[0]?.detail || "Applied SSH, Guest Agent, MTU=1380 & BBR repair.";
      notify("ok", msg);
      void fetchServers(undefined, false, true);
    } catch {
      notify("err", "Network error calling auto-fix diagnostics.");
    } finally {
      setFixSshAgentBusy(false);
    }
  };

  const activeServer = useMemo(
    () => servers.find((s) => s.id === selectedId) ?? servers[0] ?? null,
    [servers, selectedId],
  );

  useEffect(() => {
    if (activeServer) {
      setRdnsInput(activeServer.rdns);
      setSelectedOs(activeServer.os);
      setRotatedPass("");
      setResetCredentials(null);
      setResetModalOpen(false);
      setResetConfirmOpen(false);
      setRebuildConfirmOpen(false);
      setResetError("");
      setResetResult(null);
      setCustomResetPass("");
      setRebootToApply(false);
      setShowInitialPassword(false);
      setConsoleProbe(null);
    }
  }, [activeServer?.id]);

  // Lightweight console/agent health probe for Overview & Password Reset UX
  useEffect(() => {
    if (!activeServer) return;
    let active = true;
    void fetch(`/api/infra/servers/console?serverId=${encodeURIComponent(activeServer.id)}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then((res) => res.json())
      .then((json: {
        ok?: boolean;
        mode?: "live" | "ssh-only" | "offline" | "unconfigured";
        vmStatus?: string;
        agentOnline?: boolean;
        guestAgentOnline?: boolean;
        canResetPasswordLive?: boolean;
        isWindows?: boolean;
        sshCommand?: string;
        rdpCommand?: string | null;
        hint?: string;
      }) => {
        if (!active || !json) return;
        const guestOnline = Boolean(json.guestAgentOnline ?? json.agentOnline);
        setConsoleProbe({
          mode: json.mode ?? (guestOnline ? "live" : "ssh-only"),
          vmStatus: json.vmStatus || activeServer.status || "unknown",
          guestAgentOnline: guestOnline,
          canResetPasswordLive: Boolean(json.canResetPasswordLive ?? guestOnline),
          isWindows: Boolean(json.isWindows ?? activeServer.os.toLowerCase().includes("windows")),
          ...(json.sshCommand ? { sshCommand: json.sshCommand } : {}),
          ...(json.rdpCommand !== undefined ? { rdpCommand: json.rdpCommand } : {}),
          ...(json.hint ? { hint: json.hint } : {}),
        });
      })
      .catch(() => {
        // non-blocking probe
      });
    return () => {
      active = false;
    };
  }, [activeServer?.id, activeServer?.status]);

  const copyText = (text: string, key: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(""), 1600);
    }
  };

  const handleRefreshMetrics = useCallback(async () => {
    setRefreshingMetrics(true);
    try {
      await fetchServers();
      setMetricsRefreshTick((t) => t + 1);
      notify("ok", "Live server status and telemetry refreshed.");
    } finally {
      setRefreshingMetrics(false);
    }
  }, [fetchServers]);

  const runAction = async (
    action:
      | "start"
      | "stop"
      | "shutdown"
      | "reboot"
      | "rebuild"
      | "snapshot"
      | "delete-snapshot"
      | "add-ssh-key"
      | "set-rdns"
      | "toggle-wireguard"
      | "reset_password"
      | "reset-password"
      | "dismiss-initial-password"
      | "terminate",
    extra?: Record<string, unknown>,
  ): Promise<boolean> => {
    const { serverIdOverride, ...bodyExtra } = extra ?? {};
    const targetServerId =
      typeof serverIdOverride === "string" && serverIdOverride.trim()
        ? serverIdOverride.trim()
        : activeServer?.id;
    if (!targetServerId) return false;
    const isPasswordReset = action === "reset_password" || action === "reset-password";
    const normalizedAction = isPasswordReset ? "reset-password" : action;
    if (isPasswordReset) {
      setResetError("");
      const candidate = typeof bodyExtra.customPassword === "string" ? bodyExtra.customPassword.trim() : "";
      if (candidate.length > 0 && (candidate.length < 10 || candidate.length > 72)) {
        const lenErr = "Custom password must be between 10 and 72 characters.";
        setResetError(lenErr);
        notify("err", lenErr);
        return false;
      }
    }
    if (action === "delete-snapshot" && typeof bodyExtra.snapshotId === "string") {
      setDeletingSnapshotId(bodyExtra.snapshotId);
    }
    setActionBusy(normalizedAction);
    try {
      const res = await fetch("/api/infra/servers/action", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: targetServerId,
          action: normalizedAction,
          ...bodyExtra,
        }),
      });
      const rawText = await res.text();
      type ActionResponse = {
        ok?: boolean;
        message?: string;
        error?: string;
        server?: ManagedInfraServer;
        credentials?: ResetPasswordCredentials;
        generatedPassword?: string;
        sshUser?: string;
        appliedLive?: boolean;
        rebootRequired?: boolean;
        appliedVia?: "guest_agent_and_cloud_init" | "cloud_init";
        appliedUsers?: string[];
        requiresReboot?: boolean;
        guestAgentOnline?: boolean;
        rebootTriggered?: boolean;
      };
      let json: ActionResponse | null = null;
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            json = parsed as ActionResponse;
          }
        } catch {
          json = null;
        }
      }
      if (!json) {
        const nonJsonFallback =
          res.status === 504
            ? "The server action timed out while waiting for the compute platform. Refreshing server status."
            : res.status === 502 || res.status === 503
              ? "The compute control plane is temporarily unavailable. Please try again in a moment."
              : "Server action failed. Please try again.";
        const trimmedRaw = rawText.trim();
        const isHtmlResponse = /^<!doctype\s+html\b|^<html\b|<\/(?:html|body|head|title)>/i.test(trimmedRaw);
        const errText =
          !trimmedRaw || isHtmlResponse || trimmedRaw.length > 240
            ? nonJsonFallback
            : sanitizePublicUiError(trimmedRaw, nonJsonFallback);
        if (res.status === 504) {
          void fetchServers();
        }
        if (isPasswordReset) {
          setResetError(errText);
          setResetResult({
            appliedLive: false,
            rebootRequired: false,
            message: errText,
          });
        }
        notify("err", errText);
        return false;
      }
      if (res.ok && json.ok && action === "terminate") {
        const removedId = targetServerId;
        setServers((prev) => {
          const remaining = prev.filter((s) => s.id !== removedId);
          setSelectedId((curr) => (curr === removedId ? (remaining[0]?.id ?? "") : curr));
          return remaining;
        });
        setLiveTelemetry((prev) => {
          if (!(removedId in prev)) return prev;
          const next = { ...prev };
          delete next[removedId];
          return next;
        });
        if (activeServer?.id === removedId) {
          setConsoleProbe(null);
        }
        setTerminateTarget(null);
        setForceTerminate(false);
        notify("ok", json.message || "Server permanently deleted.");
        void fetchServers(undefined, false, true);
        return true;
      } else if (res.ok && json.ok && (json.server || isPasswordReset)) {
        const updatedServer = json.server ?? activeServer;
        if (!updatedServer) return true;
        if (json.server) {
          setServers((prev) =>
            prev.map((s) => (s.id === updatedServer.id ? updatedServer : s)),
          );
        }
        if (isPasswordReset) {
          const resolvedPassword =
            json.credentials?.password ||
            json.generatedPassword ||
            updatedServer.initialRootPassword ||
            "";
          const isWinOs = updatedServer.os.toLowerCase().includes("windows");
          const resolvedUsername =
            json.credentials?.username ||
            json.sshUser ||
            updatedServer.sshUser ||
            (isWinOs ? "Administrator" : "root");
          const resolvedIpv4 = json.credentials?.ipv4 || updatedServer.ipv4;
          const resolvedPort = json.credentials?.sshPort ?? updatedServer.sshPort ?? 22;
          const resolvedHostname = json.credentials?.hostname || updatedServer.hostname;
          const resolvedSshCommand =
            json.credentials?.sshCommand ||
            `ssh ${resolvedUsername}@${resolvedIpv4}${resolvedPort !== 22 ? ` -p ${resolvedPort}` : ""}`;
          const resolvedRdpCommand =
            json.credentials?.rdpCommand ?? (isWinOs ? `mstsc /v:${resolvedIpv4}` : null);
          const appliedLiveResolved =
            typeof json.appliedLive === "boolean"
              ? json.appliedLive
              : json.credentials?.appliedVia === "guest_agent_and_cloud_init" ||
                json.appliedVia === "guest_agent_and_cloud_init";
          const requiresReboot = Boolean(
            json.credentials?.requiresReboot ??
              json.requiresReboot ??
              json.rebootRequired ??
              !appliedLiveResolved,
          );
          const appliedVia =
            json.credentials?.appliedVia ||
            json.appliedVia ||
            (appliedLiveResolved && !requiresReboot ? "guest_agent_and_cloud_init" : "cloud_init");
          const appliedUsers =
            json.credentials?.appliedUsers ||
            json.appliedUsers ||
            [resolvedUsername];
          const guestAgentOnline = Boolean(
            json.credentials?.guestAgentOnline ??
              json.guestAgentOnline ??
              appliedLiveResolved,
          );
          const rebootTriggered = Boolean(
            json.credentials?.rebootTriggered ?? json.rebootTriggered,
          );

          if (resolvedPassword) {
            setRotatedPass(resolvedPassword);
            setCustomResetPass("");
            setResetCredentials({
              username: resolvedUsername,
              password: resolvedPassword,
              ipv4: resolvedIpv4,
              privateIp: json.credentials?.privateIp ?? updatedServer.tunnelPrivateIp ?? null,
              hostname: resolvedHostname,
              sshPort: resolvedPort,
              sshCommand: resolvedSshCommand,
              rdpCommand: resolvedRdpCommand,
              appliedVia,
              appliedUsers,
              requiresReboot,
              guestAgentOnline,
              rebootTriggered,
              resetAt: json.credentials?.resetAt || new Date().toISOString(),
            });
            setShowResetPassword(true);
            setResetConfirmOpen(false);
            setResetModalOpen(true);
          }
          setResetResult({
            appliedLive: appliedLiveResolved,
            rebootRequired: requiresReboot,
            appliedVia,
            message: json.message || "Server password updated.",
          });
        } else if (json.generatedPassword) {
          setRotatedPass(json.generatedPassword);
          setCustomResetPass("");
        }
        if (action === "start" || action === "stop" || action === "shutdown" || action === "reboot") {
          const optimisticStatus =
            action === "start"
              ? "running"
              : action === "reboot"
                ? "rebooting"
                : "stopped";
          setServers((prev) =>
            prev.map((s) =>
              s.id === updatedServer.id ? { ...s, status: optimisticStatus } : s,
            ),
          );
          window.setTimeout(() => {
            void fetchServers(undefined, false, true);
          }, 1200);
        }
        notify("ok", json.message || "Action executed.");
        return true;
      } else {
        const errText = sanitizePublicUiError(
          json.error || json.message || "",
          "Server action failed. Please try again.",
        );
        if (isPasswordReset) {
          setResetError(errText);
          setResetResult({
            appliedLive: false,
            rebootRequired: false,
            message: errText,
          });
        }
        notify("err", errText);
        return false;
      }
    } catch (err) {
      const netErr = sanitizePublicUiError(
        err,
        "Unable to reach SparrowX Infra control plane. Please check your connection and try again.",
      );
      if (isPasswordReset) {
        setResetError(netErr);
      }
      notify("err", netErr);
      return false;
    } finally {
      setActionBusy("");
      setDeletingSnapshotId("");
    }
  };

  const handleRetryQueuedDeploy = async () => {
    setActionBusy("retry_queued");
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "retry_queued", includeFailed: true, force: true }),
      });
      const rawText = await res.text();
      type RetryQueuedResponse = {
        ok?: boolean;
        error?: string;
        autoDeployTriggered?: number;
        actions?: string[];
        reason?: string;
      };
      let json: RetryQueuedResponse | null = null;
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            json = parsed as RetryQueuedResponse;
          }
        } catch {
          json = null;
        }
      }
      if (!res.ok || !json?.ok) {
        const trimmedRaw = rawText.trim();
        const isHtmlResponse = /^<!doctype\s+html\b|^<html\b|<\/(?:html|body|head|title)>/i.test(trimmedRaw);
        const rawErr = json?.error || (isHtmlResponse || trimmedRaw.length > 240 ? "" : trimmedRaw);
        notify(
          "err",
          sanitizePublicUiError(rawErr, "Failed to assign IP and start deployment."),
        );
        return;
      }
      if (json.autoDeployTriggered && json.autoDeployTriggered > 0) {
        const detail =
          Array.isArray(json.actions) && json.actions.length > 0
            ? ` (${json.actions[0]})`
            : "";
        notify(
          "ok",
          `Assigned IP & started Proxmox deployment for ${json.autoDeployTriggered} server(s)${detail}`,
        );
        void fetchServers();
        window.setTimeout(() => {
          void fetchServers();
        }, 3000);
      } else {
        notify("err", sanitizePublicUiError(json.reason, "No queued server could be deployed right now."));
      }
    } catch (err) {
      notify(
        "err",
        sanitizePublicUiError(
          err,
          "Unable to reach SparrowX Infra control plane. Please check your connection and try again.",
        ),
      );
    } finally {
      setActionBusy("");
    }
  };

  const activeSnap = activeServer ? liveTelemetry[activeServer.id] : undefined;
  const telemetryLive = activeSnap
    ? activeSnap.telemetryLive
    : Boolean(activeServer?.telemetryLive);
  const displayCpuPct = activeSnap?.telemetryLive
    ? activeSnap.cpuPct
    : (activeServer?.cpuUsagePct ?? 0);
  const displayRamUsedGb = activeSnap?.telemetryLive
    ? activeSnap.ramUsedGb
    : (activeServer?.ramUsedGb ?? 0);
  const displayRamTotalGb = activeSnap?.telemetryLive && activeSnap.ramTotalGb > 0
    ? activeSnap.ramTotalGb
    : (activeServer?.ramTotalGb ?? 0);
  const displayDiskUsedGb = activeSnap?.telemetryLive
    ? activeSnap.diskUsedGb
    : (activeServer?.diskUsedGb ?? 0);
  const displayDiskTotalGb = activeSnap?.telemetryLive && activeSnap.diskTotalGb > 0
    ? activeSnap.diskTotalGb
    : (activeServer?.diskTotalGb ?? 0);
  const displayBandwidthUsedTb = activeSnap?.telemetryLive
    ? Math.max(
        activeServer?.bandwidthUsedTb ?? 0,
        Number(((activeSnap.netInTotalGb + activeSnap.netOutTotalGb) / 1024).toFixed(3)),
      )
    : (activeServer?.bandwidthUsedTb ?? 0);
  const displayUptimeSeconds = activeSnap?.telemetryLive && activeSnap.uptimeSeconds > 0
    ? activeSnap.uptimeSeconds
    : (activeServer?.uptimeSeconds ?? 0);
  const ramPct = displayRamTotalGb > 0
    ? Math.min(100, Math.round((displayRamUsedGb / displayRamTotalGb) * 100))
    : 0;
  const diskPct = displayDiskTotalGb > 0
    ? Math.min(100, Math.round((displayDiskUsedGb / displayDiskTotalGb) * 100))
    : 0;
  const bandwidthPct =
    activeServer && activeServer.bandwidthQuotaTb > 0
      ? Math.min(100, Math.round((displayBandwidthUsedTb / activeServer.bandwidthQuotaTb) * 100))
      : 0;
  const hasAssignedIpv4 = Boolean(
    activeServer && /^\d{1,3}(\.\d{1,3}){3}$/.test(activeServer.ipv4.trim()),
  );
  const sshNotVerified = Boolean(
    activeServer?.provisioningState === "failed" && hasAssignedIpv4 && activeServer.initialRootPassword,
  );
  const isProvisioningPending = Boolean(
    activeServer &&
      activeServer.provisioningState &&
      activeServer.provisioningState !== "ready",
  );
  const isNodeOffline = Boolean(activeServer && activeServer.telemetryLive === false);
  const isEffectivelyRunning = Boolean(
    activeServer &&
      !isNodeOffline &&
      activeServer.status === "running" &&
      (hasAssignedIpv4 || activeServer.provisioningState !== "awaiting_ip"),
  );

  return (
    <div
      className="spx-dash-root min-h-screen overflow-x-clip bg-[#04060A] text-[#F1F5F9] flex flex-col selection:bg-sky-400 selection:text-black"
      data-dash-theme={dashTheme}
    >
      {/* Obsidian Telemetry Control Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#04060A]/90 backdrop-blur-xl">
        <div className="max-w-[1440px] mx-auto min-h-14 px-3 sm:px-6 py-1.5 sm:py-0 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
            <a
              href="/infra"
              className="flex items-center gap-2 shrink-0 group min-h-[44px]"
            >
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Cloud Panel"
                width={28}
                height={28}
                className="size-7 object-contain shrink-0"
              />
              <span className="text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap">
                SparrowX <span className="text-sky-400">Infra</span>
              </span>
            </a>

            <span className="hidden sm:inline-block h-4 w-px bg-white/12" aria-hidden="true" />

            <nav aria-label="Breadcrumb navigation" className="hidden sm:flex items-center gap-4 text-xs">
              <a
                href="/infra"
                className="inline-flex items-center gap-1.5 font-medium text-zinc-400 hover:text-white transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                <span>Order New Server</span>
              </a>
              <a
                href={buildMasterHref("/")}
                className="hidden lg:inline-flex items-center font-medium text-zinc-400 hover:text-white transition-colors"
              >
                Portal
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {isAdmin && proxmox?.configured && (
              <button
                type="button"
                onClick={() => setSection("proxmox")}
                className={`hidden md:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  proxmox.nodeOnline
                    ? "border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-300 hover:bg-emerald-500/15"
                    : proxmoxAuthFailed
                      ? "border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    proxmox.nodeOnline
                      ? "bg-emerald-400"
                      : proxmoxAuthFailed
                        ? "bg-rose-400"
                        : "bg-amber-400"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {proxmox.nodeOnline
                    ? `Admin Node Live (${proxmox.node})`
                    : proxmoxAuthFailed
                      ? `Proxmox Token Rejected (${proxmox.node})`
                      : `Admin Node Unreachable (${proxmox.node})`}
                </span>
              </button>
            )}

            <div className="hidden sm:inline-flex">
              <SparrowxWalletPill compact hideUid customerEmail={ssoUser?.email || ""} />
            </div>
            <DashboardThemeToggle compact />

            {ssoUser ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#050505] px-2.5 py-1.5 text-xs">
                <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span className="rounded bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#C7D2FE]">
                  UID #{normalizeFiveDigitUid(ssoUser.uid) ?? deriveFiveDigitUid(ssoUser.email)}
                </span>
                <span className="hidden md:inline text-zinc-200 max-w-[160px] truncate">{ssoUser.email}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                    isAdmin
                      ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      : "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                  }`}
                >
                  {isAdmin ? "Admin" : "Client"}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    clearSessionToken();
                    await clearMasterSsoSession();
                    setSsoUser(null);
                    setViewerRole("client");
                  }}
                  className="text-[11px] text-zinc-400 hover:text-white pl-1 border-l border-white/10 transition-colors cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <OAuthSignInButtons
                nextPath="/infra/dashboard"
                layout="row"
                compact
                googleLabel="Google"
                githubLabel="GitHub"
              />
            )}
          </div>
        </div>
      </header>

      {/* Feedback Toast */}
      {toastMsg && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-3 text-sm font-medium shadow-2xl backdrop-blur-md ${
            toastMsg.tone === "ok"
              ? "border-emerald-500/40 bg-[#0A1713]/95 text-emerald-200"
              : "border-red-500/40 bg-[#1B0C10]/95 text-red-200"
          }`}
        >
          {toastMsg.text}
        </div>
      )}

      {/* Main Two-Column Cloud Control Plane */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-6 sm:py-9 grid grid-cols-1 lg:grid-cols-[288px_1fr] gap-6 sm:gap-8 items-start">
        {/* Left Sidebar: Interactive Instance List + Navigation */}
        <aside className="min-w-0 space-y-5 lg:sticky lg:top-20">
          {/* Fleet / Instance Switcher Card */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0E16] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-xs font-medium text-zinc-400">
                {isAdmin && fleetScope === "fleet"
                  ? `Admin Fleet (${servers.length})`
                  : `My servers (${servers.length})`}
              </span>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => setQuickDeployOpen(true)}
                  className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Deploy</span>
                </button>
              ) : (
                <a
                  href="/infra#catalog"
                  className="text-xs font-medium text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 transition-colors"
                >
                  <Plus className="size-3" aria-hidden="true" />
                  <span>Deploy</span>
                </a>
              )}
            </div>

            {servers.length > 0 && (
              <div className="space-y-2">
                <input
                  type="search"
                  value={serverSearch}
                  onChange={(e) => setServerSearch(e.target.value)}
                  placeholder="Search name, IP, VMID…"
                  aria-label="Filter compute instances"
                  className="w-full h-8 rounded-lg border border-white/[0.08] bg-[#04060A] px-2.5 text-[11px] font-mono text-white placeholder:text-zinc-500 focus:border-sky-400/60 focus:outline-none"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 text-[10px] font-mono">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "vps", label: "VPS" },
                      { id: "vds", label: "VDS" },
                      { id: "online", label: "Live" },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setServerFilter(pill.id)}
                      className={`rounded-md py-1 font-medium transition-colors cursor-pointer ${
                        serverFilter === pill.id
                          ? "bg-sky-400/15 text-sky-300 border border-sky-400/35"
                          : "bg-[#04060A] text-zinc-400 border border-white/[0.06] hover:text-white"
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isAdmin && (
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setFleetScope("mine");
                    void fetchServers("mine");
                  }}
                  className={`rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                    fleetScope === "mine"
                      ? "bg-sky-500/15 text-sky-200 border border-sky-400/30"
                      : "text-zinc-400 hover:text-white border border-transparent"
                  }`}
                >
                  My Servers ({ownedCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFleetScope("fleet");
                    void fetchServers("fleet");
                  }}
                  className={`rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                    fleetScope === "fleet"
                      ? "bg-amber-500/15 text-amber-200 border border-amber-400/30"
                      : "text-zinc-400 hover:text-white border border-transparent"
                  }`}
                >
                  All Fleet ({fleetCount})
                </button>
              </div>
            )}

            {filteredServers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 bg-[#04060A] px-3 py-4 text-center space-y-2">
                <p className="text-xs font-medium text-zinc-300">
                  {servers.length === 0 ? "No servers deployed yet" : "No servers match your filter"}
                </p>
                {servers.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setServerSearch("");
                      setServerFilter("all");
                    }}
                    className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] px-3 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.1] hover:text-white transition-colors cursor-pointer"
                  >
                    Reset filter
                  </button>
                ) : (
                  <a
                    href="/infra#catalog"
                    className="inline-flex min-h-[34px] items-center justify-center rounded-lg bg-white text-black px-3 py-1 text-[11px] font-semibold hover:bg-zinc-200 transition-colors"
                  >
                    Deploy a server
                  </a>
                )}
              </div>
            ) : (
              <div
                id="spx-server-switcher"
                role="listbox"
                aria-label="Compute instances"
                className="space-y-2.5 max-h-60 overflow-y-auto pr-0.5"
              >
                {filteredServers.map((srv) => {
                  const isSelected = activeServer?.id === srv.id;
                  const srvHasIp = isIpv4Address(srv.ipv4);
                  const srvIsPrivateIp = srvHasIp && isPrivateIpv4Address(srv.ipv4);
                  const srvTunnelIp = isIpv4Address(srv.tunnelPrivateIp) ? srv.tunnelPrivateIp!.trim() : "";
                  const srvNodeOffline = srv.telemetryLive === false;
                  const srvPending = Boolean(srv.provisioningState && srv.provisioningState !== "ready");
                  const srvEffectivelyRunning =
                    !srvNodeOffline &&
                    srv.status === "running" &&
                    (srvHasIp || srv.provisioningState !== "awaiting_ip");
                  const dotColor =
                    srvEffectivelyRunning
                      ? "bg-emerald-400"
                      : srvPending || srvNodeOffline
                        ? "bg-amber-400"
                        : "bg-rose-400";
                  const isVdsTier = srv.category === "vds" || srv.category === "dedicated" || srv.category === "bare-metal";
                  return (
                    <div
                      key={srv.id}
                      role="option"
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={() => setSelectedId(srv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedId(srv.id);
                        }
                      }}
                      className={`group w-full text-left rounded-xl border px-3.5 py-3 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 ${
                        isSelected
                          ? "border-sky-400/45 bg-sky-400/[0.09] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)]"
                          : "border-white/[0.06] bg-[#04060A] hover:border-white/15 hover:bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className={`size-2 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                          <span className="truncate text-xs font-semibold text-white">
                            {srv.name}
                          </span>
                        </span>
                        <span className="shrink-0 flex items-center gap-1">
                          <span
                            className={`rounded px-1 py-0.2 font-mono text-[9px] font-semibold uppercase ${
                              isVdsTier
                                ? "bg-violet-500/15 text-violet-300 border border-violet-500/30"
                                : "bg-sky-500/10 text-sky-300 border border-sky-500/25"
                            }`}
                          >
                            {isVdsTier ? "VDS" : "VPS"}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                            #{srv.vmid}
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={Boolean(actionBusy)}
                              title={`Delete ${srv.name}`}
                              aria-label={`Delete ${srv.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setTerminateTarget(srv);
                                setForceTerminate(false);
                              }}
                              className="ml-0.5 size-5 rounded-md border border-transparent hover:border-rose-500/40 hover:bg-rose-950/70 text-zinc-500 hover:text-rose-300 opacity-75 group-hover:opacity-100 focus-visible:opacity-100 grid place-items-center transition-colors cursor-pointer disabled:opacity-30"
                            >
                              <Trash2 className="size-3" aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 pl-4 text-[11px] tabular-nums">
                        <span className="text-zinc-400 truncate">
                          {srv.region}
                          {srvEffectivelyRunning && srv.cpuUsagePct > 0 ? ` · ${srv.cpuUsagePct}%` : ""}
                        </span>
                        <span
                          className={
                            srv.ipConflict
                              ? "font-mono text-rose-300"
                              : srvHasIp && !srvIsPrivateIp
                                ? "font-mono text-zinc-300"
                                : srvHasIp || srvTunnelIp
                                  ? "font-mono text-sky-300"
                                  : "font-mono text-amber-300"
                          }
                        >
                          {srvHasIp
                            ? srvIsPrivateIp
                              ? `${srv.ipv4} · LAN`
                              : srv.ipv4
                            : srvTunnelIp
                              ? `${srvTunnelIp} · Tunnel`
                              : "Pending IP"}
                          {srv.ipConflict ? " · IP conflict" : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Control Plane Navigation */}
          <nav
            aria-label="Server management sections"
            className="rounded-2xl border border-white/[0.08] bg-[#050505] p-2 flex lg:flex-col gap-1 lg:gap-0 lg:space-y-0.5 overflow-x-auto lg:overflow-x-visible"
          >
            {visibleSidebarItems.map((item) => {
              const Icon = item.icon;
              const isActive = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`min-h-[44px] shrink-0 lg:w-full flex items-center gap-2 lg:gap-3 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors cursor-pointer border-b-2 lg:border-b-0 lg:border-l-2 ${
                    isActive
                      ? "border-sky-400 bg-sky-400/[0.09] text-white"
                      : "border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                  }`}
                >
                  <Icon
                    className={`size-4 shrink-0 ${isActive ? "text-sky-400" : "text-zinc-400"}`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Paymenter Account, Billing & Support Links */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-2">
            <PaymenterSidebarBillingLinks
              isAdmin={isAdmin}
              onOpen={(target) => setBillingDrawer({ open: true, ...target })}
            />
          </div>
          <ServiceBillingDrawer
            state={billingDrawer}
            onClose={() => setBillingDrawer({ open: false })}
            serviceFilter="infra"
            customerEmail={ssoUser?.email}
          />
        </aside>

        {/* Right Workspace Content */}
        <main className="min-w-0 space-y-7">
          <ServiceDemoGate
            service="infra"
            serviceName="SparrowX Cloud Infra"
            embedded
            description="Launch dedicated Core & Performance KVM VPS/VDS nodes in Mumbai, India (in-mum). Contact our team on Discord or WhatsApp for a live demo and instant activation."
          >
          <ServiceConfigGuard required={["proxmox", "upiBridge"]} compact />
          {loading ? (
            <div
              role="status"
              aria-live="polite"
              aria-label="Loading cloud infrastructure fleet…"
              className="space-y-5"
            >
              <span className="sr-only">Checking your SparrowX Cloud Infrastructure fleet…</span>
              <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 space-y-5">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="space-y-2.5 flex-1">
                    <div className="flex items-center gap-2.5">
                      <Skeleton className="h-6 w-48 max-w-full" />
                      <Skeleton className="h-5 w-20 rounded-full" />
                    </div>
                    <Skeleton className="h-3.5 w-80 max-w-full" />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Skeleton className="h-9 w-24 rounded-lg" />
                    <Skeleton className="h-9 w-24 rounded-lg" />
                    <Skeleton className="h-9 w-28 rounded-lg" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {[0, 1, 2, 3].map((n) => (
                    <div key={n} className="rounded-xl border border-white/[0.07] bg-[#0A0A0A] p-4 space-y-2.5">
                      <Skeleton className="h-3 w-20" />
                      <Skeleton className="h-6 w-24" />
                      <Skeleton className="h-2 w-full rounded-full" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : !activeServer && section !== "billing" && !(isAdmin && section === "proxmox") ? (
            <DashboardSubscriptionLock
              serviceName="SparrowX Cloud Infra"
              mode="panel"
              locked={true}
              plansHref="/infra#catalog"
              secondaryActionLabel="Open UPI Billing"
              onSecondaryAction={() => setSection("billing")}
            />
          ) : (
            <>
              {/* Architectural Instance Header + Quick Actions + Connection Summary Bar */}
              {activeServer && (() => {
                const isWindowsHeader = activeServer.os.toLowerCase().includes("windows");
                const headerUser = activeServer.sshUser || (isWindowsHeader ? "Administrator" : "root");
                const headerConnectCmd = hasAssignedIpv4
                  ? isWindowsHeader
                    ? `mstsc /v:${activeServer.ipv4}`
                    : `ssh ${headerUser}@${activeServer.ipv4}${activeServer.sshPort !== 22 ? ` -p ${activeServer.sshPort}` : ""}`
                  : "";
                return (
              <div className="rounded-2xl border border-white/[0.08] bg-[#050505] overflow-hidden">
                <div className="p-5 sm:p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                        {activeServer.name}
                      </h1>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
                          isEffectivelyRunning
                            ? "bg-emerald-500/12 text-emerald-300 border-emerald-500/30"
                            : isProvisioningPending || isNodeOffline
                              ? "bg-amber-500/12 text-amber-300 border-amber-500/30"
                              : "bg-rose-500/12 text-rose-300 border-rose-500/30"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            isEffectivelyRunning
                              ? "bg-emerald-400"
                              : isProvisioningPending || isNodeOffline
                                ? "bg-amber-400"
                                : "bg-rose-400"
                          }`}
                          aria-hidden="true"
                        />
                        {isNodeOffline
                          ? "Node Unreachable"
                          : isEffectivelyRunning
                            ? "Running"
                            : activeServer.provisioningState === "awaiting_ip"
                              ? "Awaiting IP"
                              : isProvisioningPending
                                ? "Provisioning"
                                : "Stopped"}
                      </span>
                      {consoleProbe && (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${
                            consoleProbe.guestAgentOnline
                              ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300"
                              : "border-white/10 bg-[#0A0A0A] text-zinc-400"
                          }`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              consoleProbe.guestAgentOnline ? "bg-emerald-400" : "bg-amber-400"
                            }`}
                            aria-hidden="true"
                          />
                          {consoleProbe.guestAgentOnline ? "Guest Agent Online" : "Guest Agent Offline"}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-zinc-400 truncate">
                      {activeServer.hostname}
                    </p>
                  </div>

                  {/* Practical Quick Actions Bar */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    {!isEffectivelyRunning ? (
                      <button
                        type="button"
                        disabled={Boolean(actionBusy) || activeServer.ipConflict === true}
                        onClick={() => void runAction("start")}
                        title={
                          activeServer.ipConflict
                            ? "Resolve the duplicate public IP in Infra Setup before starting this server."
                            : undefined
                        }
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3.5 text-xs font-semibold text-black transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === "start" ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Play className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{actionBusy === "start" ? "Starting…" : "Start"}</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(actionBusy)}
                          onClick={() => void runAction("reboot")}
                          className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0A0A0A] hover:bg-white/[0.06] px-3 text-xs font-medium text-zinc-100 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {actionBusy === "reboot" ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{actionBusy === "reboot" ? "Rebooting…" : "Reboot"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(actionBusy)}
                          onClick={() => void runAction("shutdown")}
                          title="Graceful ACPI shutdown"
                          className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 text-xs font-medium text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {actionBusy === "shutdown" ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Power className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{actionBusy === "shutdown" ? "Stopping…" : "Shutdown"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(actionBusy)}
                          onClick={() => void runAction("stop")}
                          title="Immediate hard power-off (use if OS is unresponsive)"
                          className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0A0A0A] hover:border-rose-500/40 hover:text-rose-200 px-3 text-xs font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {actionBusy === "stop" ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Square className="size-3" aria-hidden="true" />
                          )}
                          <span>{actionBusy === "stop" ? "Halting…" : "Force Stop"}</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setSection("ssh")}
                      className={`h-9 inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                        isEffectivelyRunning
                          ? "bg-sky-400 hover:bg-sky-300 text-black"
                          : "border border-white/12 bg-[#0A0A0A] hover:bg-white/[0.06] text-zinc-100"
                      }`}
                    >
                      <Terminal className="size-3.5" aria-hidden="true" />
                      <span>Console</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => {
                        setResetError("");
                        setResetConfirmOpen(true);
                      }}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0A0A0A] hover:bg-white/[0.06] px-3 text-xs font-medium text-zinc-100 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {actionBusy === "reset-password" ? (
                        <Loader2 className="size-3.5 animate-spin text-sky-400" aria-hidden="true" />
                      ) : (
                        <KeyRound className="size-3.5 text-sky-400" aria-hidden="true" />
                      )}
                      <span>
                        {actionBusy === "reset-password" ? "Resetting…" : "Reset Password"}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={refreshingMetrics}
                      onClick={() => void handleRefreshMetrics()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0A0A0A] hover:bg-white/[0.06] px-3 text-xs font-medium text-zinc-100 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`size-3.5 text-emerald-400 ${refreshingMetrics ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      <span>{refreshingMetrics ? "Refreshing…" : "Refresh Metrics"}</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => {
                        setTerminateTarget(activeServer);
                        setForceTerminate(false);
                      }}
                      title={
                        isAdmin
                          ? "Permanently delete this VPS/VDS from Proxmox and dashboard"
                          : "Terminate subscription and permanently delete server"
                      }
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/40 hover:bg-rose-900/60 px-3 text-xs font-medium text-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>{isAdmin ? "Delete Server" : "Terminate"}</span>
                    </button>
                  </div>
                </div>

                {/* Quick-Copy SSH / RDP Connection Bar */}
                <div className="border-t border-white/[0.08] bg-black px-5 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 shrink-0">
                      {isWindowsHeader ? "Quick RDP" : "Quick SSH"}
                    </span>
                    {headerConnectCmd ? (
                      <code className="font-mono text-xs text-emerald-300 truncate select-all">
                        {headerConnectCmd}
                      </code>
                    ) : isIpv4Address(activeServer.tunnelPrivateIp) ? (
                      <span className="font-mono text-xs text-sky-300">
                        {activeServer.tunnelPrivateIp} (Tunnel / Private IP — assign public NAT IP for external SSH)
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-amber-300">
                        Pending IPv4 allocation
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {headerConnectCmd && (
                      <button
                        type="button"
                        onClick={() => copyText(headerConnectCmd, "header-ssh-cmd")}
                        className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-[#0A0A0A] hover:border-sky-400/50 hover:text-white px-2.5 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
                      >
                        {copiedKey === "header-ssh-cmd" ? (
                          <Check className="size-3 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3" aria-hidden="true" />
                        )}
                        <span>{copiedKey === "header-ssh-cmd" ? "Copied" : isWindowsHeader ? "Copy RDP" : "Copy SSH"}</span>
                      </button>
                    )}
                    {hasAssignedIpv4 && (
                      <button
                        type="button"
                        onClick={() => copyText(activeServer.ipv4, "header-ipv4")}
                        className="h-7 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#0A0A0A] hover:border-white/25 px-2.5 text-[11px] font-mono text-zinc-300 hover:text-white transition-colors cursor-pointer"
                      >
                        {copiedKey === "header-ipv4" ? (
                          <Check className="size-3 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3" aria-hidden="true" />
                        )}
                        <span>{copiedKey === "header-ipv4" ? "IP Copied" : activeServer.ipv4}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Integrated Hairline Spec Strip */}
                <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-white/[0.08] bg-[#0A0A0A] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] text-xs">
                  <div className="px-4 sm:px-5 py-3.5">
                    <dt className="text-[11px] text-zinc-400">Plan</dt>
                    <dd className="font-medium text-zinc-100 truncate mt-0.5">{activeServer.planName}</dd>
                  </div>
                  <div className="px-4 sm:px-5 py-3.5">
                    <dt className="text-[11px] text-zinc-400">Operating System</dt>
                    <dd className="font-medium text-zinc-100 truncate mt-0.5">{activeServer.os}</dd>
                  </div>
                  <div className="px-4 sm:px-5 py-3.5">
                    <dt className="text-[11px] text-zinc-400">Primary IPv4</dt>
                    <dd className={`font-mono font-medium truncate mt-0.5 ${hasAssignedIpv4 ? "text-zinc-100" : "text-amber-300"}`}>
                      {hasAssignedIpv4 ? activeServer.ipv4 : "Pending allocation"}
                    </dd>
                  </div>
                  <div className="px-4 sm:px-5 py-3.5">
                    <dt className="text-[11px] text-zinc-400">
                      {isAdmin ? "Region & VMID" : "Region & Instance"}
                    </dt>
                    <dd className="font-mono font-medium text-zinc-100 truncate mt-0.5 tabular-nums">
                      {isAdmin
                        ? `${activeServer.region} · VMID ${activeServer.vmid}`
                        : `${activeServer.region} · Cloud VPS`}
                    </dd>
                  </div>
                  <div className="px-4 sm:px-5 py-3.5 col-span-2 sm:col-span-1">
                    <dt className="text-[11px] text-zinc-400">Uptime</dt>
                    <dd className="font-medium text-zinc-100 truncate mt-0.5 tabular-nums">
                      {displayUptimeSeconds <= 0 && !telemetryLive
                        ? "—"
                        : formatUptime(displayUptimeSeconds)}
                    </dd>
                  </div>
                </dl>
              </div>
                );
              })()}

              {activeServer?.ipConflict && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/35 bg-rose-950/35 px-4 py-3 text-sm text-rose-100"
                >
                  <strong>Duplicate public IP detected:</strong> {activeServer.ipv4} is listed on more than one active server. Starting this server is blocked. Use the admin reconciliation tool to repair it from a unique VMID-to-IP pool mapping.
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setSection("proxmox")}
                      className="ml-3 underline decoration-rose-300/50 underline-offset-2"
                    >
                      Open IP Auto-Fix
                    </button>
                  )}
                </div>
              )}

              {/* SECTION: ULTRA-SMART DIAGNOSTICS & AUTO-FIX (VPS / VDS / RDP) */}
              {activeServer && section === "diagnostics" && (
                <InfraDiagnosticsPanel
                  server={activeServer}
                  onServerRecovered={() => void fetchServers()}
                />
              )}

              {/* SECTION: OVERVIEW */}
              {activeServer && section === "overview" && (
                <div className="space-y-5">
                  {(activeServer.provisioningState === "cloning" ||
                    activeServer.provisioningState === "configuring") ? (
                    (() => {
                      const installPct = Math.min(
                        99,
                        Math.max(
                          8,
                          activeServer.provisioningProgressPct ??
                            (activeServer.provisioningState === "configuring" ? 78 : 32),
                        ),
                      );
                      const stages = [
                        {
                          label: "Network & IPv4",
                          detail: `${hasAssignedIpv4 ? activeServer.ipv4 : "Assigning Public IPv4"} · DDoS Shield Active`,
                          done: installPct >= 14,
                          active: installPct < 14,
                        },
                        {
                          label: "OS Deployment",
                          detail: `Installing ${activeServer.os}`,
                          done: activeServer.provisioningState === "configuring" || installPct >= 73,
                          active: activeServer.provisioningState === "cloning" && installPct >= 14 && installPct < 73,
                        },
                        {
                          label: "Hardware & Security",
                          detail: `${activeServer.cpuCores} vCPU · ${activeServer.ramTotalGb} GB ECC · ${activeServer.diskTotalGb} GB NVMe`,
                          done: installPct >= 90,
                          active: activeServer.provisioningState === "configuring" && installPct < 90,
                        },
                        {
                          label: "Finalizing & Boot",
                          detail: "Starting Server & SSH Access",
                          done: installPct >= 100,
                          active: activeServer.provisioningState === "configuring" && installPct >= 90,
                        },
                      ];
                      const logs =
                        activeServer.provisioningLogs && activeServer.provisioningLogs.length > 0
                          ? activeServer.provisioningLogs
                          : [
                              {
                                ts: activeServer.provisioningStartedAt || new Date().toISOString(),
                                stage:
                                  activeServer.provisioningState === "configuring"
                                    ? ("configure" as const)
                                    : ("clone" as const),
                                message:
                                  activeServer.provisioningMessage ||
                                  `Installing ${activeServer.os} on your high-performance server...`,
                              },
                            ];
                      const securityTips = [
                        {
                          title: "Switch to SSH Keys (Ed25519)",
                          detail:
                            "Upload your public key in SSH & Web Terminal and disable password login once connected.",
                        },
                        {
                          title: "Enable Host Firewall (UFW)",
                          detail:
                            "Allow only required ports (ufw allow 22,80,443/tcp && ufw enable) to shrink your attack surface.",
                        },
                        {
                          title: "Auto-Patch & Brute-Force Protection",
                          detail:
                            "Run apt update && apt upgrade -y and install fail2ban to block automated SSH scanners.",
                        },
                        {
                          title: "Use a Non-Root Sudo User",
                          detail:
                            "Create a dedicated deploy user for running production apps instead of running services as root.",
                        },
                      ];
                      return (
                        <div className="rounded-2xl border border-white/10 bg-[#050505] overflow-hidden">
                          {/* Top Header & Progress Bar */}
                          <div className="p-5 space-y-4 border-b border-white/[0.08] bg-[#050505]">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2.5">
                                  <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
                                    <span className="relative inline-flex rounded-full size-2.5 bg-sky-400" />
                                  </span>
                                  <h2 className="text-sm sm:text-base font-bold tracking-tight text-white">
                                    Installing Your High Performance Server
                                  </h2>
                                  <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-mono font-semibold text-sky-300 tabular-nums">
                                    {installPct}%
                                  </span>
                                </div>
                                <p className="text-xs text-zinc-300 truncate">
                                  {sanitizeInfraBrandText(
                                    activeServer.provisioningMessage ||
                                      `Installing ${activeServer.os} on your high-performance server...`,
                                  )}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void fetchServers()}
                                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#050505] hover:bg-white/10 px-3 text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
                                >
                                  <RefreshCw className="size-3.5 text-sky-400" aria-hidden="true" />
                                  <span>Refresh Now</span>
                                </button>
                              </div>
                            </div>

                            <div className="h-2 w-full rounded-full bg-white/[0.07] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-500"
                                style={{ width: `${installPct}%` }}
                              />
                            </div>

                            {/* 4-Stage Pipeline */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                              {stages.map((st, idx) => (
                                <div
                                  key={st.label}
                                  className={`rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                                    st.done
                                      ? "border-emerald-500/30 bg-emerald-500/[0.07]"
                                      : st.active
                                        ? "border-sky-400/45 bg-sky-500/[0.1]"
                                        : "border-white/[0.07] bg-[#050505]/60 opacity-75"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-white">
                                      {idx + 1}. {st.label}
                                    </span>
                                    {st.done ? (
                                      <Check className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                                    ) : st.active ? (
                                      <span className="size-2 rounded-full bg-sky-400 animate-pulse shrink-0" aria-hidden="true" />
                                    ) : (
                                      <span className="size-2 rounded-full bg-zinc-600 shrink-0" aria-hidden="true" />
                                    )}
                                  </div>
                                  <div className="mt-1 font-mono text-[11px] text-zinc-400 truncate">
                                    {st.detail}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Real-Time Installation Status & Server Hardening Tips */}
                          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08] bg-black">
                            <div className="flex flex-col min-w-0">
                              <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2 text-[11px] font-mono">
                                <div className="flex items-center gap-2 text-zinc-200 font-semibold">
                                  <Activity className="size-3.5 text-sky-400" aria-hidden="true" />
                                  <span>Real-Time Installation Status</span>
                                </div>
                                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                                  <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
                                  Live Sync 2.5s
                                </span>
                              </div>

                              <div className="p-3.5 max-h-56 overflow-y-auto space-y-2 font-mono text-[11px] leading-relaxed">
                                {logs.map((entry, idx) => {
                                  const timeStr = (() => {
                                    const d = new Date(entry.ts);
                                    return Number.isNaN(d.getTime())
                                      ? "--:--:--"
                                      : d.toLocaleTimeString([], {
                                          hour12: false,
                                          hour: "2-digit",
                                          minute: "2-digit",
                                          second: "2-digit",
                                        });
                                  })();
                                  const stageLabel =
                                    entry.stage === "allocate"
                                      ? "NET"
                                      : entry.stage === "clone"
                                        ? "OS"
                                        : entry.stage === "configure"
                                          ? "SETUP"
                                          : entry.stage.toUpperCase();
                                  const badgeClass =
                                    entry.stage === "error"
                                      ? "bg-rose-500/20 text-rose-300 border-rose-500/30"
                                      : entry.stage === "ready"
                                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                                        : entry.stage === "boot"
                                          ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/30"
                                          : entry.stage === "configure"
                                            ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
                                            : "bg-sky-500/20 text-sky-300 border-sky-500/30";
                                  return (
                                    <div key={`${entry.ts}-${idx}`} className="flex items-start gap-2.5 text-zinc-300">
                                      <span className="text-zinc-500 shrink-0 tabular-nums">{timeStr}</span>
                                      <span className={`shrink-0 rounded border px-1.5 py-0.2 text-[10px] uppercase ${badgeClass}`}>
                                        {stageLabel}
                                      </span>
                                      <span className="break-words text-zinc-200">
                                        {sanitizeInfraBrandText(entry.message)}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="flex flex-col min-w-0">
                              <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center gap-2 text-[11px] font-semibold text-emerald-300">
                                <Shield className="size-3.5 text-emerald-400" aria-hidden="true" />
                                <span>Quick Security Tips While Your Server Installs</span>
                              </div>
                              <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                {securityTips.map((tip) => (
                                  <div
                                    key={tip.title}
                                    className="rounded-xl border border-white/[0.07] bg-[#050505]/80 p-3 space-y-1"
                                  >
                                    <div className="font-semibold text-white text-[11px]">{tip.title}</div>
                                    <p className="text-[11px] text-zinc-400 leading-relaxed">{tip.detail}</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    activeServer.provisioningState &&
                    activeServer.provisioningState !== "ready" &&
                    activeServer.provisioningMessage && (
                      <div
                        className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          activeServer.provisioningState === "failed"
                            ? "border-rose-500/35 bg-rose-500/[0.08] text-rose-100"
                            : activeServer.provisioningState === "awaiting_ip"
                              ? "border-amber-500/35 bg-amber-500/[0.08] text-amber-100"
                              : "border-sky-500/35 bg-sky-500/[0.08] text-sky-100"
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <AlertTriangle
                            className={`size-4 shrink-0 mt-0.5 ${
                              activeServer.provisioningState === "failed"
                                ? "text-rose-400"
                                : activeServer.provisioningState === "awaiting_ip"
                                  ? "text-amber-400"
                                  : "text-sky-400"
                            }`}
                            aria-hidden="true"
                          />
                          <div className="space-y-1 text-xs min-w-0">
                            <div className="font-semibold">
                              {activeServer.provisioningState === "awaiting_ip"
                                ? "Waiting for SparrowX Cloud IPv4 Allocation"
                                : activeServer.provisioningState === "failed"
                                  ? sshNotVerified
                                    ? "VM Deployed — SSH Setup Needs Attention"
                                    : "Provisioning Attention Required"
                                  : "Provisioning In Progress"}
                            </div>
                            <p className="text-zinc-300 leading-relaxed">
                              {sanitizeInfraBrandText(activeServer.provisioningMessage)}
                            </p>
                            {activeServer.provisioningState === "failed" &&
                              activeServer.provisioningLogs &&
                              activeServer.provisioningLogs.length > 0 && (
                                <div className="mt-2 rounded-lg border border-rose-500/20 bg-black/80 p-2 font-mono text-[11px] text-zinc-300 space-y-0.5">
                                  {activeServer.provisioningLogs.slice(-3).map((entry, idx) => (
                                    <div key={`${entry.ts}-${idx}`} className="truncate">
                                      [{entry.stage.toUpperCase()}] {sanitizeInfraBrandText(entry.message)}
                                    </div>
                                  ))}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {isAdmin &&
                            (activeServer.provisioningState === "awaiting_ip" ||
                              (activeServer.provisioningState === "failed" && !hasAssignedIpv4)) && (
                              <button
                                type="button"
                                disabled={Boolean(actionBusy)}
                                onClick={handleRetryQueuedDeploy}
                                className="h-8 rounded-lg bg-amber-400 hover:bg-amber-300 px-3 text-xs font-semibold text-black transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {actionBusy === "retry_queued"
                                  ? "Assigning IP..."
                                  : "Assign IP & Deploy Now"}
                              </button>
                            )}
                          {activeServer.provisioningState === "failed" && hasAssignedIpv4 && (
                            <button
                              type="button"
                              disabled={fixSshAgentBusy}
                              onClick={() => void runOneClickFixSshAgent()}
                              className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 px-3 text-xs font-semibold text-black transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {fixSshAgentBusy && (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                              )}
                              <span>{fixSshAgentBusy ? "Fixing…" : "Fix SSH & Agent"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setSection(
                                activeServer.provisioningState === "awaiting_ip" && isAdmin
                                  ? "proxmox"
                                  : "diagnostics",
                              )
                            }
                            className="h-8 rounded-lg border border-white/15 bg-[#0A0E16] hover:bg-white/10 px-3 text-xs font-semibold text-white transition-colors cursor-pointer"
                          >
                            {activeServer.provisioningState === "awaiting_ip" && isAdmin
                              ? "Configure IP Pool"
                              : "Run Diagnostics"}
                          </button>
                        </div>
                      </div>
                    )
                  )}

                  {isNodeOffline && (
                    <div className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-100">
                      <div className="flex items-start gap-3 min-w-0">
                        <AlertTriangle className="size-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="space-y-0.5 text-xs">
                          <div className="font-semibold">Live Telemetry &amp; SSH Unreachable</div>
                          <p className="text-zinc-300 leading-relaxed">
                            Cannot reach this server&apos;s compute node right now. Live CPU/RAM/Uptime metrics and SSH access will resume automatically once the node link is restored.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void fetchServers()}
                          className="h-8 rounded-lg bg-amber-400 hover:bg-amber-300 px-3 text-xs font-semibold text-black transition-colors cursor-pointer"
                        >
                          Retry Check
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setSection("proxmox")}
                            className="h-8 rounded-lg border border-white/15 bg-[#0A0A0A] hover:bg-white/10 px-3 text-xs font-semibold text-white transition-colors cursor-pointer"
                          >
                            Open Infra Setup
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {hasAssignedIpv4 &&
                    activeServer.initialRootPassword &&
                    (!activeServer.provisioningState ||
                      activeServer.provisioningState === "ready" ||
                      sshNotVerified) && (
                      <div
                        className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${
                          isNodeOffline
                            ? "border-amber-500/35 bg-amber-500/[0.06]"
                            : "border-emerald-500/35 bg-emerald-500/[0.06]"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-2.5">
                            <KeyRound
                              className={`size-4 shrink-0 mt-0.5 ${
                                isNodeOffline ? "text-amber-400" : "text-emerald-400"
                              }`}
                              aria-hidden="true"
                            />
                            <div>
                              <h2 className="text-sm font-bold text-white">
                                {isNodeOffline
                                  ? "Saved SSH Credentials — Node Unreachable"
                                  : sshNotVerified
                                    ? "VM Deployed — SSH Not Verified"
                                  : "Server Ready — First-Login SSH & Root Credentials"}
                              </h2>
                              <p className="text-xs text-zinc-300 mt-0.5">
                                {isNodeOffline
                                  ? "These credentials were saved during provisioning. The compute node is currently unreachable, so SSH access may not work until the node connection is restored."
                                  : sshNotVerified
                                    ? "The VM is running, but its SSH service did not complete a protocol handshake during provisioning. Check the server console and diagnostics before connecting."
                                  : "Auto-configured on first boot. Save this password or clear it from your dashboard after your first SSH login."}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(actionBusy)}
                            onClick={() => runAction("dismiss-initial-password")}
                            className="shrink-0 h-8 rounded-lg border border-white/15 bg-[#0A0A0A] hover:bg-white/10 px-3 text-xs font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            Clear Saved Password
                          </button>
                        </div>

                        <p className="text-[11px] leading-relaxed text-amber-100/90">
                          After a rebuild or IP reassignment, your SSH client may report that the host key changed. First confirm this server’s ID and IP in your Infra dashboard. If they match, compare the SSH fingerprint from the VM console, then remove the old client-side entry with{" "}
                          <code className="font-mono text-amber-200">ssh-keygen -R {activeServer.ipv4}</code> and reconnect. Never bypass an unverified host-key warning.
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] text-zinc-400">SSH Command</div>
                              <div className="font-mono text-emerald-300 truncate mt-0.5">
                                {`ssh ${activeServer.sshUser}@${activeServer.ipv4}${activeServer.sshPort !== 22 ? ` -p ${activeServer.sshPort}` : ""}`}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  `ssh ${activeServer.sshUser}@${activeServer.ipv4}${activeServer.sshPort !== 22 ? ` -p ${activeServer.sshPort}` : ""}`,
                                  "cred-ssh",
                                )
                              }
                              className="shrink-0 h-7 rounded-md border border-white/12 bg-white/[0.04] hover:bg-white/[0.08] px-2.5 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === "cred-ssh" ? (
                                <Check className="size-3 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="size-3" aria-hidden="true" />
                              )}
                              <span>{copiedKey === "cred-ssh" ? "Copied" : "Copy"}</span>
                            </button>
                          </div>

                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] text-zinc-400">Auto-Generated Root Password</div>
                              <div className="font-mono text-white truncate mt-0.5 select-all">
                                {showInitialPassword
                                  ? activeServer.initialRootPassword
                                  : "••••••••••••••••"}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setShowInitialPassword((v) => !v)}
                                className="h-7 rounded-md border border-white/12 bg-white/[0.04] hover:bg-white/[0.08] px-2 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                {showInitialPassword ? (
                                  <EyeOff className="size-3" aria-hidden="true" />
                                ) : (
                                  <Eye className="size-3" aria-hidden="true" />
                                )}
                                <span>{showInitialPassword ? "Hide" : "Show"}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(activeServer.initialRootPassword || "", "cred-pass")
                                }
                                className="h-7 rounded-md border border-emerald-500/30 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 text-[11px] font-medium text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === "cred-pass" ? (
                                  <Check className="size-3 text-emerald-300" aria-hidden="true" />
                                ) : (
                                  <Copy className="size-3" aria-hidden="true" />
                                )}
                                <span>{copiedKey === "cred-pass" ? "Copied" : "Copy Password"}</span>
                              </button>
                            </div>
                          </div>

                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] text-zinc-400">Public IPv4</div>
                              <div className="font-mono text-zinc-100 truncate mt-0.5 tabular-nums">
                                {activeServer.ipv4}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => copyText(activeServer.ipv4, "cred-ip")}
                              className="shrink-0 h-7 rounded-md border border-white/12 bg-white/[0.04] hover:bg-white/[0.08] px-2.5 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === "cred-ip" ? (
                                <Check className="size-3 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="size-3" aria-hidden="true" />
                              )}
                              <span>{copiedKey === "cred-ip" ? "Copied" : "Copy"}</span>
                            </button>
                          </div>

                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[11px] text-zinc-400">Username / SSH Port / Region</div>
                              <div className="font-mono text-zinc-100 truncate mt-0.5 tabular-nums">
                                {activeServer.sshUser} · Port {activeServer.sshPort} · {activeServer.region}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                  {/* Unified 4-Column Live Resource Telemetry Strip */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#050505] overflow-hidden">
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
                      <div className="p-5 space-y-3 tabular-nums">
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>CPU</span>
                          <Cpu className="size-4 text-sky-400" aria-hidden="true" />
                        </div>
                        <div className="text-2xl font-bold tracking-tight text-white">
                          {!telemetryLive && activeServer.status === "running" && displayCpuPct === 0
                            ? "—"
                            : `${displayCpuPct}%`}
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-sky-400 rounded-full transition-all"
                            style={{ width: `${Math.min(100, Math.max(0, displayCpuPct))}%` }}
                          />
                        </div>
                        <div className="text-xs text-zinc-400">{activeServer.cpuCores} vCPU</div>
                      </div>

                      <div className="p-5 space-y-3 tabular-nums">
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>RAM</span>
                          <Server className="size-4 text-emerald-400" aria-hidden="true" />
                        </div>
                        <div className="text-2xl font-bold tracking-tight text-white">
                          {!telemetryLive && activeServer.status === "running" && displayRamUsedGb === 0
                            ? `— / ${displayRamTotalGb} GB`
                            : `${displayRamUsedGb} / ${displayRamTotalGb} GB`}
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 rounded-full transition-all"
                            style={{ width: `${ramPct}%` }}
                          />
                        </div>
                        <div className="text-xs text-zinc-400">
                          {!telemetryLive && activeServer.status === "running" && displayRamUsedGb === 0
                            ? "Awaiting live sample"
                            : `${ramPct}% used`}
                        </div>
                      </div>

                      <div className="p-5 space-y-3 tabular-nums">
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>NVMe Disk</span>
                          <HardDrive className="size-4 text-violet-400" aria-hidden="true" />
                        </div>
                        <div className="text-2xl font-bold tracking-tight text-white">
                          {displayDiskUsedGb === 0 && activeServer.status === "running"
                            ? `— / ${displayDiskTotalGb} GB`
                            : `${displayDiskUsedGb} / ${displayDiskTotalGb} GB`}
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-violet-400 rounded-full transition-all"
                            style={{ width: `${diskPct}%` }}
                          />
                        </div>
                        <div className="text-xs text-zinc-400">
                          {displayDiskUsedGb === 0 && telemetryLive
                            ? "Guest agent offline"
                            : displayDiskUsedGb === 0 && activeServer.status === "running"
                              ? "Awaiting live sample"
                              : `${diskPct}% used`}
                        </div>
                      </div>

                      <div className="p-5 space-y-3 tabular-nums">
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>Bandwidth</span>
                          <Globe className="size-4 text-amber-400" aria-hidden="true" />
                        </div>
                        <div className="text-2xl font-bold tracking-tight text-white">
                          {displayBandwidthUsedTb} TB
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full bg-amber-400 rounded-full transition-all"
                            style={{ width: `${bandwidthPct}%` }}
                          />
                        </div>
                        <div className="text-xs text-zinc-400">
                          {activeServer.bandwidthQuotaTb} TB quota · {bandwidthPct}% used
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Live Hardware Telemetry Graphs (CPU, RAM, Network, Disk I/O) */}
                  <InfraTelemetryCharts
                    key={`${activeServer.id}-${metricsRefreshTick}`}
                    serverId={activeServer.id}
                    serverStatus={activeServer.status}
                    ramTotalGb={displayRamTotalGb || activeServer.ramTotalGb}
                    onSnapshot={(snapshot) => handleTelemetrySnapshot(activeServer.id, snapshot)}
                  />

                  {/* Connection & Protection Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-semibold text-white">
                            {activeServer.os.toLowerCase().includes("windows")
                              ? "RDP & Web Shell access"
                              : "SSH & Web Shell access"}
                          </h2>
                          {consoleProbe && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                                consoleProbe.guestAgentOnline
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                              }`}
                            >
                              <span
                                className={`size-1.5 rounded-full ${
                                  consoleProbe.guestAgentOnline ? "bg-emerald-400" : "bg-amber-400"
                                }`}
                                aria-hidden="true"
                              />
                              {consoleProbe.guestAgentOnline ? "Agent Online" : "Agent Offline"}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setSection("ssh")}
                            className="text-xs font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
                          >
                            Open Web Shell
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(actionBusy)}
                            onClick={() => {
                              setResetError("");
                              setResetConfirmOpen(true);
                            }}
                            className="text-xs font-medium text-zinc-300 hover:text-white cursor-pointer disabled:opacity-50"
                          >
                            {actionBusy === "reset-password" ? "Resetting…" : "Reset Password"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSection("network")}
                            className="text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                          >
                            Networking
                          </button>
                        </div>
                      </div>

                      <div className="space-y-3 text-xs">
                        {hasAssignedIpv4 ? (() => {
                          const isWinOv = activeServer.os.toLowerCase().includes("windows");
                          const ovCmd = isWinOv
                            ? `mstsc /v:${activeServer.ipv4}`
                            : `ssh ${activeServer.sshUser}@${activeServer.ipv4}${activeServer.sshPort !== 22 ? ` -p ${activeServer.sshPort}` : ""}`;
                          return (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-3">
                              <div className="min-w-0">
                                <span className="text-zinc-400 block mb-0.5">
                                  {isWinOv ? "RDP command" : "SSH command"}
                                </span>
                                <code className="text-emerald-300 font-semibold text-sm break-all">
                                  {ovCmd}
                                </code>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(ovCmd, "ssh-ov")}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
                              >
                                {copiedKey === "ssh-ov" ? (
                                  <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                                ) : (
                                  <Copy className="size-3.5" aria-hidden="true" />
                                )}
                                <span>{copiedKey === "ssh-ov" ? "Copied" : "Copy"}</span>
                              </button>
                            </div>
                          );
                        })() : (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-[#0A0A0A] px-3.5 py-3">
                            <div className="min-w-0">
                              <span className="text-zinc-400 block mb-0.5">SSH command</span>
                              <span className="text-amber-300 font-medium">
                                Pending IPv4 allocation before SSH is reachable
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSection(isAdmin ? "proxmox" : "network")}
                              className="rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition-colors cursor-pointer shrink-0"
                            >
                              {isAdmin ? "Assign IP Pool" : "IP Details"}
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-3 tabular-nums">
                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                            <span className="text-zinc-400 block">Primary IPv4</span>
                            <span
                              className={`mt-1 block font-mono font-semibold ${
                                hasAssignedIpv4
                                  ? isPrivateIpv4Address(activeServer.ipv4)
                                    ? "text-sky-300"
                                    : "text-white"
                                  : isIpv4Address(activeServer.tunnelPrivateIp)
                                    ? "text-sky-300"
                                    : "text-amber-300"
                              }`}
                            >
                              {hasAssignedIpv4
                                ? isPrivateIpv4Address(activeServer.ipv4)
                                  ? `${activeServer.ipv4} (LAN)`
                                  : activeServer.ipv4
                                : isIpv4Address(activeServer.tunnelPrivateIp)
                                  ? `${activeServer.tunnelPrivateIp} (Tunnel)`
                                  : "Allocating IP..."}
                            </span>
                          </div>
                          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                            <span className="text-zinc-400 block">Private Cloud Network</span>
                            <span className="mt-1 block font-mono font-semibold text-sky-400">
                              {activeServer.wireguardEnabled ? "Private VLAN Active" : "Disabled"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-white">
                          Security &amp; billing status
                        </h2>
                        <button
                          type="button"
                          onClick={() => setSection("billing")}
                          className="text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          Manage Billing
                        </button>
                      </div>
                      <dl className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                          <dt className="text-zinc-400">DDoS Shield</dt>
                          <dd className="text-emerald-300 font-semibold mt-1">
                            {activeServer.ddosMode}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                          <dt className="text-zinc-400">Reverse DNS (PTR)</dt>
                          <dd className="text-white font-mono font-semibold mt-1 truncate">
                            {activeServer.rdns}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                          <dt className="text-zinc-400">Monthly Plan</dt>
                          <dd className="text-white font-semibold mt-1">
                            ₹{activeServer.monthlyPriceInr.toLocaleString("en-IN")}/mo
                          </dd>
                        </div>
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
                          <dt className="text-zinc-400">Next Renewal</dt>
                          <dd className="text-white font-mono font-semibold mt-1">
                            {activeServer.nextDueDate}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION: SSH & WEB TERMINAL */}
              {activeServer && section === "ssh" && (() => {
                const isWindowsOs = Boolean(
                  consoleProbe?.isWindows ?? activeServer.os.toLowerCase().includes("windows"),
                );
                const credUsername =
                  resetCredentials?.username ||
                  activeServer.sshUser ||
                  (isWindowsOs ? "Administrator" : "root");
                const credPassword =
                  resetCredentials?.password ||
                  activeServer.initialRootPassword ||
                  rotatedPass ||
                  "";
                const credIpv4 = resetCredentials?.ipv4 || activeServer.ipv4;
                const credPrivateIp =
                  resetCredentials?.privateIp ?? activeServer.tunnelPrivateIp ?? null;
                const credPort = isWindowsOs
                  ? 3389
                  : (resetCredentials?.sshPort ?? activeServer.sshPort ?? 22);
                const credHostname = resetCredentials?.hostname || activeServer.hostname;
                const credConnectCmd = isWindowsOs
                  ? resetCredentials?.rdpCommand ||
                    consoleProbe?.rdpCommand ||
                    `mstsc /v:${hasAssignedIpv4 ? credIpv4 : credHostname}`
                  : resetCredentials?.sshCommand ||
                    consoleProbe?.sshCommand ||
                    `ssh ${credUsername}@${hasAssignedIpv4 ? credIpv4 : credHostname}${credPort !== 22 ? ` -p ${credPort}` : ""}`;
                const needsReboot = Boolean(
                  resetCredentials?.requiresReboot ?? resetResult?.rebootRequired,
                );
                const rebootWasTriggered = Boolean(resetCredentials?.rebootTriggered);
                const appliedUsers =
                  resetCredentials?.appliedUsers && resetCredentials.appliedUsers.length > 0
                    ? resetCredentials.appliedUsers
                    : null;
                const trimmedCustomPw = customResetPass.trim();
                const customPwInvalid =
                  trimmedCustomPw.length > 0 &&
                  (trimmedCustomPw.length < 10 || trimmedCustomPw.length > 72);
                const agentOnlineNow = Boolean(consoleProbe?.guestAgentOnline);

                return (
                <div className="space-y-5">
                  {/* Direct SSH / RDP Connection Card + Password Reset Controls */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                    {/* Direct Connection Card */}
                    <div className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                            {isWindowsOs ? "Direct Windows RDP" : "Direct SSH Access"}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2">
                            <h2 className="text-base font-semibold text-white">
                              Connection &amp; Synced Credentials
                            </h2>
                            {resetCredentials && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                                  rebootWasTriggered
                                    ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                                    : needsReboot
                                      ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                }`}
                              >
                                {rebootWasTriggered
                                  ? "Cloud-Init Updated · Auto-Rebooting"
                                  : needsReboot
                                    ? "Requires Reboot (Cloud-Init)"
                                    : "Applied Live via Guest Agent"}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {resetCredentials && (
                            <button
                              type="button"
                              onClick={() => setResetModalOpen(true)}
                              className="h-8 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 px-3 text-xs font-medium text-zinc-200 cursor-pointer"
                            >
                              Full Modal
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                [
                                  `Hostname: ${credHostname}`,
                                  `Public IPv4: ${hasAssignedIpv4 ? credIpv4 : "Pending"}`,
                                  ...(credPrivateIp ? [`Private IP: ${credPrivateIp}`] : []),
                                  `${isWindowsOs ? "RDP Port" : "SSH Port"}: ${credPort}`,
                                  `Username: ${credUsername}`,
                                  ...(credPassword ? [`Password: ${credPassword}`] : []),
                                  `Connect: ${credConnectCmd}`,
                                ].join("\n"),
                                "ssh-all-creds",
                              )
                            }
                            className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 px-3 text-xs font-medium text-zinc-200 cursor-pointer"
                          >
                            {copiedKey === "ssh-all-creds" ? (
                              <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="size-3.5" aria-hidden="true" />
                            )}
                            <span>{copiedKey === "ssh-all-creds" ? "Copied All" : "Copy All"}</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        {/* IPv4 */}
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] text-zinc-400">Public IPv4</div>
                            <div className="font-mono font-semibold text-white truncate mt-0.5 tabular-nums">
                              {hasAssignedIpv4 ? credIpv4 : "Pending allocation"}
                            </div>
                            {credPrivateIp && (
                              <div className="font-mono text-[10px] text-zinc-500 mt-0.5">
                                Private: {credPrivateIp}
                              </div>
                            )}
                          </div>
                          {hasAssignedIpv4 && (
                            <button
                              type="button"
                              onClick={() => copyText(credIpv4, "ssh-cred-ip")}
                              className="shrink-0 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                            >
                              {copiedKey === "ssh-cred-ip" ? "Copied" : "Copy"}
                            </button>
                          )}
                        </div>

                        {/* Port */}
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] text-zinc-400">
                              {isWindowsOs ? "RDP Port" : "SSH Port"}
                            </div>
                            <div className="font-mono font-semibold text-white truncate mt-0.5 tabular-nums">
                              {credPort}
                            </div>
                            <div className="font-mono text-[10px] text-zinc-500 truncate mt-0.5">
                              {credHostname}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(String(credPort), "ssh-cred-port")}
                            className="shrink-0 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                          >
                            {copiedKey === "ssh-cred-port" ? "Copied" : "Copy"}
                          </button>
                        </div>

                        {/* Username */}
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] text-zinc-400">Username</div>
                            <div className="font-mono font-semibold text-white truncate mt-0.5">
                              {credUsername}
                            </div>
                            {appliedUsers && (
                              <div className="font-mono text-[10px] text-emerald-400/90 truncate mt-0.5">
                                Synced: {appliedUsers.join(", ")}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(credUsername, "ssh-cred-user")}
                            className="shrink-0 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                          >
                            {copiedKey === "ssh-cred-user" ? "Copied" : "Copy"}
                          </button>
                        </div>

                        {/* Password */}
                        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] text-zinc-400">Password</div>
                            {credPassword ? (
                              <div className="font-mono font-semibold text-white truncate mt-0.5 select-all">
                                {showResetPassword ? credPassword : "••••••••••••••••"}
                              </div>
                            ) : (
                              <div className="text-[11px] text-zinc-500 mt-0.5">
                                Reset to view or rotate
                              </div>
                            )}
                          </div>
                          {credPassword ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => setShowResetPassword((v) => !v)}
                                className="rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                              >
                                {showResetPassword ? "Hide" : "Show"}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(credPassword, "root-pw")}
                                className="rounded-md bg-white hover:bg-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-black cursor-pointer"
                              >
                                {copiedKey === "root-pw" ? "Copied" : "Copy"}
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {/* Full SSH / RDP Command */}
                        <div className="sm:col-span-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] text-zinc-400">
                              {isWindowsOs ? "Full Windows RDP Command" : "Full SSH Command"}
                            </div>
                            <code className="block font-mono text-emerald-300 truncate mt-0.5">
                              {credConnectCmd}
                            </code>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(credConnectCmd, "ssh-cred-cmd")}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                          >
                            {copiedKey === "ssh-cred-cmd" ? (
                              <Check className="size-3 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="size-3" aria-hidden="true" />
                            )}
                            <span>{copiedKey === "ssh-cred-cmd" ? "Copied" : "Copy"}</span>
                          </button>
                        </div>
                      </div>

                      {needsReboot && !rebootWasTriggered && (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-amber-200">
                            Password staged in Cloud-Init — reboot once to activate.
                          </span>
                          <button
                            type="button"
                            onClick={() => void runAction("reboot")}
                            disabled={Boolean(actionBusy)}
                            className="rounded-md bg-amber-400 hover:bg-amber-300 px-3 py-1 text-xs font-semibold text-black cursor-pointer disabled:opacity-50"
                          >
                            {actionBusy === "reboot" ? "Rebooting…" : "Reboot Server Now"}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Password Reset Control Card */}
                    <div className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[#050505] p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400">
                              Credential Rotation
                            </p>
                            <h2 className="text-base font-semibold text-white mt-0.5">
                              Reset Server Password
                            </h2>
                          </div>
                          <span
                            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                              agentOnlineNow
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                            }`}
                          >
                            {agentOnlineNow ? "Live Agent" : "Cloud-Init"}
                          </span>
                        </div>

                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Auto-generate a strong password in 1 click or enter your own (10–72 chars).
                          {isWindowsOs
                            ? " Resets Administrator via Guest Agent and Cloud-Init."
                            : " Syncs root and your SSH user via Guest Agent and Cloud-Init."}
                        </p>

                        <div className="space-y-1.5">
                          <label htmlFor="spx-custom-root-pw" className="text-[11px] font-medium text-zinc-300 block">
                            Custom password (optional, 10–72 chars)
                          </label>
                          <div className="relative flex items-center">
                            <input
                              id="spx-custom-root-pw"
                              type={showCustomResetPass ? "text" : "password"}
                              autoComplete="new-password"
                              value={customResetPass}
                              onChange={(e) => {
                                setCustomResetPass(e.target.value);
                                if (resetError) setResetError("");
                              }}
                              placeholder="Leave blank to auto-generate strong password"
                              className="w-full rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 pr-9 font-mono text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                            />
                            <button
                              type="button"
                              aria-label={showCustomResetPass ? "Hide custom password" : "Show custom password"}
                              onClick={() => setShowCustomResetPass((v) => !v)}
                              className="absolute right-2.5 text-zinc-400 hover:text-white cursor-pointer"
                            >
                              {showCustomResetPass ? (
                                <EyeOff className="size-3.5" aria-hidden="true" />
                              ) : (
                                <Eye className="size-3.5" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                          {customPwInvalid && (
                            <p className="text-[11px] text-rose-300">
                              Password must be 10–72 characters ({trimmedCustomPw.length} entered).
                            </p>
                          )}
                        </div>

                        <label className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 text-xs cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={rebootToApply}
                            onChange={(e) => setRebootToApply(e.target.checked)}
                            className="mt-0.5 rounded border-white/20 bg-black accent-sky-400"
                          />
                          <span className="space-y-0.5">
                            <span className="block font-medium text-zinc-200">
                              Reboot automatically if Guest Agent is offline
                            </span>
                            <span className="block text-[11px] text-zinc-400">
                              {agentOnlineNow
                                ? "Guest Agent is online — password will apply live without reboot."
                                : "Guest Agent is offline — enabling this auto-reboots so Cloud-Init applies immediately."}
                            </span>
                          </span>
                        </label>

                        {resetError && (
                          <div
                            role="alert"
                            className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200"
                          >
                            <AlertTriangle className="size-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{resetError}</span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setResetError("");
                          setResetConfirmOpen(true);
                        }}
                        disabled={Boolean(actionBusy) || customPwInvalid}
                        className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-white hover:bg-zinc-200 px-4 text-xs font-semibold text-black transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === "reset-password" ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <KeyRound className="size-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {actionBusy === "reset-password"
                            ? "Resetting Password…"
                            : trimmedCustomPw
                              ? "Apply Custom Password"
                              : "Auto-Generate & Reset Password"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Jet-Black Interactive Web Shell Console */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-white">
                          Interactive Web Shell Console
                        </h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Live browser terminal for {activeServer.hostname} with command history, quick diagnostics, and persistent working directory.
                        </p>
                      </div>
                    </div>

                    <InfraWebShellConsole
                      server={activeServer}
                      hasAssignedIpv4={hasAssignedIpv4}
                      onCopy={copyText}
                      copiedKey={copiedKey}
                      onStartServer={() => void runAction("start")}
                      startBusy={actionBusy === "start"}
                      onProbeChange={setConsoleProbe}
                    />
                  </div>

                  {/* Cloud-Init SSH Key Manager */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
                    <h3 className="text-base font-semibold text-white">
                      Authorized SSH Public Keys
                    </h3>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction("add-ssh-key", {
                          sshKeyLabel,
                          sshPublicKey: sshKeyPub,
                        }).then((ok) => {
                          if (ok) {
                            setSshKeyLabel("");
                            setSshKeyPub("");
                          }
                        });
                      }}
                      className="grid grid-cols-1 md:grid-cols-[200px_1fr_auto] gap-2.5"
                    >
                      <input
                        type="text"
                        value={sshKeyLabel}
                        onChange={(e) => setSshKeyLabel(e.target.value)}
                        placeholder="Key label (e.g. laptop)"
                        className="rounded-lg border border-white/15 bg-[#0A0A0A] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                      />
                      <input
                        type="text"
                        required
                        value={sshKeyPub}
                        onChange={(e) => setSshKeyPub(e.target.value)}
                        placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
                        className="rounded-lg border border-white/15 bg-[#0A0A0A] px-3 py-2 font-mono text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                      />
                      <button
                        type="submit"
                        disabled={Boolean(actionBusy)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 py-2 text-xs font-semibold text-black cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === "add-ssh-key" && (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>{actionBusy === "add-ssh-key" ? "Injecting…" : "Inject SSH Key"}</span>
                      </button>
                    </form>

                    <div className="space-y-2">
                      {activeServer.sshKeys.length === 0 ? (
                        <p className="text-xs text-zinc-400">
                          No SSH keys injected yet. Add an Ed25519 public key above for passwordless root access.
                        </p>
                      ) : (
                        activeServer.sshKeys.map((k) => (
                          <div
                            key={k.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0A0A0A] px-3.5 py-2.5 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <KeyRound className="size-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                              <span className="font-semibold text-white">{k.label}</span>
                              <code className="text-zinc-400 truncate">{k.fingerprint}</code>
                            </div>
                            <span className="text-zinc-500">{k.addedAt.slice(0, 10)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
                );
              })()}

              {/* SECTION: IP & NETWORKING */}
              {activeServer && section === "network" && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-4">
                    <h2 className="text-base font-semibold text-white">
                      IPv4, IPv6 &amp; Reverse DNS (PTR)
                    </h2>
                    <div className="space-y-2.5 text-xs tabular-nums">
                      <div className="rounded-lg border border-white/10 bg-[#0A0A0A] p-3.5 flex items-center justify-between">
                        <div>
                          <span className="text-zinc-400 block">Primary IPv4</span>
                          <span className="text-sm font-semibold text-white">
                            {hasAssignedIpv4
                              ? isPrivateIpv4Address(activeServer.ipv4)
                                ? `${activeServer.ipv4} (Private / LAN)`
                                : activeServer.ipv4
                              : isIpv4Address(activeServer.tunnelPrivateIp)
                                ? `${activeServer.tunnelPrivateIp} (Tunnel)`
                                : "Allocating IP..."}
                          </span>
                        </div>
                        {hasAssignedIpv4 && (
                          <button
                            type="button"
                            onClick={() => copyText(activeServer.ipv4, "ip4")}
                            className="text-sky-400 hover:text-sky-300 cursor-pointer"
                          >
                            {copiedKey === "ip4" ? "Copied" : "Copy"}
                          </button>
                        )}
                      </div>

                      <div className="rounded-lg border border-white/10 bg-[#0A0A0A] p-3.5 flex items-center justify-between">
                        <div className="min-w-0">
                          <span className="text-zinc-400 block">Routed /64 IPv6 Subnet</span>
                          <span className="text-sm font-semibold text-white break-all">
                            {activeServer.ipv6}
                          </span>
                        </div>
                      </div>

                      {activeServer.extraIpv4s.length > 0 && (
                        <div className="rounded-lg border border-white/10 bg-[#0A0A0A] p-3.5">
                          <span className="text-zinc-400 block mb-1">Additional Failover IPv4s</span>
                          <div className="flex flex-wrap gap-2">
                            {activeServer.extraIpv4s.map((ip) => (
                              <code
                                key={ip}
                                className="rounded bg-white/10 px-2 py-0.5 text-sky-300"
                              >
                                {ip}
                              </code>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction("set-rdns", { rdns: rdnsInput });
                      }}
                      className="space-y-2 pt-2 border-t border-white/10"
                    >
                      <label htmlFor="spx-rdns" className="text-xs font-medium text-zinc-300 block">
                        Reverse DNS (PTR record)
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="spx-rdns"
                          type="text"
                          value={rdnsInput}
                          onChange={(e) => setRdnsInput(e.target.value)}
                          className="flex-1 rounded-lg border border-white/15 bg-[#0A0A0A] px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400"
                        />
                        <button
                          type="submit"
                          disabled={Boolean(actionBusy)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-black cursor-pointer disabled:opacity-50"
                        >
                          {actionBusy === "set-rdns" && (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          )}
                          <span>{actionBusy === "set-rdns" ? "Saving…" : "Save PTR"}</span>
                        </button>
                      </div>
                    </form>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-4">
                    <h2 className="text-base font-semibold text-white">
                      Private Cloud Networking &amp; DDoS Shield
                    </h2>

                    <div className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4 flex items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-white flex items-center gap-2">
                          <Wifi className="size-4 text-sky-400" aria-hidden="true" />
                          <span>Isolated Private Cloud Network</span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          Zero-egress encrypted private VLAN linking this server to your SparrowX Cloud databases and security services.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => void runAction("toggle-wireguard")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50 ${
                          activeServer.wireguardEnabled
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : "bg-white/10 text-zinc-300 border border-white/15"
                        }`}
                      >
                        {actionBusy === "toggle-wireguard" && (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>{activeServer.wireguardEnabled ? "Enabled" : "Paused"}</span>
                      </button>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4 space-y-1.5">
                      <div className="text-sm font-semibold text-white flex items-center gap-2">
                        <Shield className="size-4 text-emerald-400" aria-hidden="true" />
                        <span>Active Scrubbing Profile: {activeServer.ddosMode}</span>
                      </div>
                      <p className="text-xs text-zinc-400">
                        Always-on L3/L4 SYN, UDP, and volumetric flood mitigation active on NIC edge.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION: OS & REINSTALL */}
              {activeServer && section === "os" && (
                <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-5">
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      1-Click OS Reinstall
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Re-image {activeServer.name} directly from your SparrowX Infra OS image catalog. Your IPv4, IPv6, and SSH keys are preserved automatically.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {INFRA_OS_IMAGES.map((img) => {
                      const chosen = selectedOs === img.label;
                      return (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setSelectedOs(img.label)}
                          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                            chosen
                              ? "border-sky-400 bg-sky-400/10"
                              : "border-white/10 bg-[#0A0A0A] hover:border-white/25"
                          }`}
                        >
                          <div className="font-semibold text-sm text-white">{img.label}</div>
                          <div className="text-xs text-zinc-400 mt-1">
                            {img.family} ·{" "}
                            {img.monthlyAddonUsd > 0
                              ? `+$${img.monthlyAddonUsd}/mo license`
                              : "Included"}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => setRebuildConfirmOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-sky-400 hover:bg-sky-300 px-5 py-2.5 text-sm font-semibold text-black cursor-pointer disabled:opacity-50"
                  >
                    {actionBusy === "rebuild" ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-4" aria-hidden="true" />
                    )}
                    <span>
                      {actionBusy === "rebuild"
                        ? `Reinstalling ${selectedOs}…`
                        : `Reinstall with ${selectedOs}`}
                    </span>
                  </button>
                </div>
              )}

              {/* SECTION: SNAPSHOTS & SPARROWX BACKUP SYSTEM */}
              {activeServer && section === "snapshots" && (
                <div className="space-y-5">
                  {/* SPARROWX BACKUP SYSTEM — MASTER PORTABLE SH RESTORE */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-400 mb-1">
                          SparrowX Backup System
                        </p>
                        <h2 className="text-base font-bold text-white tracking-tight">
                          Autonomous Portable .sh Backup Bundle
                        </h2>
                        <p className="text-xs text-zinc-400 mt-0.5 max-w-2xl leading-relaxed">
                          Export your entire VPS state into a portable backup folder with a master <code className="text-orange-400">sparrowx-restore.sh</code> script. Copy this folder to any fresh VPS and run the script — it automatically installs dependencies, configures Nginx, repairs missing SSL certs, configures private networking, enforces firewall rules, and self-heals the node.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/api/infra/servers/backup?serverId=${encodeURIComponent(activeServer.id)}&download=script`}
                          download={`sparrowx-restore-${activeServer.hostname.split(".")[0]}.sh`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFA14A] hover:bg-[#FF8F26] px-3.5 py-2 text-xs font-bold text-black transition-colors cursor-pointer"
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          <span>Download sparrowx-restore.sh</span>
                        </a>
                      </div>
                    </div>

                    {/* Quick One-Line Command Box */}
                    <div className="space-y-1.5 pt-2 border-t border-white/10">
                      <span className="text-[11px] font-medium text-zinc-400 block">
                        One-Line Instant Deploy &amp; Restore Command for New VPS:
                      </span>
                      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0A0A0A] border border-white/10 font-mono text-xs text-zinc-300">
                        <span className="truncate text-orange-300">
                          curl -sSL "https://infra.sparrowx.net/api/infra/servers/backup?serverId={activeServer.id}&amp;download=script" | sudo bash
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            copyText(
                              `curl -sSL "https://infra.sparrowx.net/api/infra/servers/backup?serverId=${activeServer.id}&download=script" | sudo bash`,
                              "backup-cmd",
                            );
                            notify("ok", "Restore command copied to clipboard!");
                          }}
                          className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px] shrink-0 font-sans font-medium cursor-pointer"
                        >
                          {copiedKey === "backup-cmd" ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>

                    {/* Features Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-zinc-400">
                      <div className="p-2.5 rounded-lg bg-[#0A0A0A]/70 border border-white/5 space-y-1">
                        <strong className="text-zinc-200 block">Nginx Auto-Fix &amp; Syntax</strong>
                        <span>Auto-links sites, restores upstream proxies, and auto-generates fallback certs if missing.</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#0A0A0A]/70 border border-white/5 space-y-1">
                        <strong className="text-zinc-200 block">Private Cloud Networking</strong>
                        <span>Pre-wires secure private networking to db.sparrowx.net and Anycast scrubbing relays.</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#0A0A0A]/70 border border-white/5 space-y-1">
                        <strong className="text-zinc-200 block">Self-Healing Diagnostic</strong>
                        <span>Tests localhost HTTP, enforces UFW ports (22, 80, 443, 51820), and reports live status.</span>
                      </div>
                    </div>
                  </div>

                  {/* PROXMOX VE LIVE SNAPSHOTS */}
                  <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-white">
                          SparrowX Infra Live Snapshots
                        </h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Capture point-in-time NVMe state before kernel or database upgrades.
                        </p>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runAction("snapshot", { snapshotName: snapName.trim() }).then((ok) => {
                          if (ok) setSnapName("");
                        });
                      }}
                      className="flex flex-col sm:flex-row gap-2.5"
                    >
                      <input
                        type="text"
                        value={snapName}
                        onChange={(e) => setSnapName(e.target.value)}
                        placeholder="Snapshot name (e.g. before-postgres-17)"
                        className="flex-1 rounded-lg border border-white/15 bg-[#0A0A0A] px-3.5 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                      />
                      <button
                        type="submit"
                        disabled={Boolean(actionBusy)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 py-2 text-xs font-semibold text-black cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === "snapshot" && (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>{actionBusy === "snapshot" ? "Creating Snapshot…" : "Take Snapshot"}</span>
                      </button>
                    </form>

                    <div className="space-y-2.5">
                      {activeServer.snapshots.length === 0 ? (
                        <p className="text-xs text-zinc-400">
                          No snapshots captured for this server yet.
                        </p>
                      ) : (
                        activeServer.snapshots.map((snap) => (
                          <div
                            key={snap.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0A0A0A] px-4 py-3 text-xs tabular-nums"
                          >
                            <div>
                              <div className="font-semibold text-white">{snap.name}</div>
                              <div className="text-zinc-400 mt-0.5">
                                {snap.createdAt.slice(0, 19).replace("T", " ")} UTC · {snap.sizeGb} GB
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(actionBusy)}
                              onClick={() =>
                                void runAction("delete-snapshot", { snapshotId: snap.id })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-300 hover:bg-red-500/20 cursor-pointer disabled:opacity-50"
                            >
                              {deletingSnapshotId === snap.id ? (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              )}
                              <span>{deletingSnapshotId === snap.id ? "Deleting…" : "Delete"}</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION: SPARROW CREDITS & PAY BILLING */}
              {section === "billing" && (
                <div className="space-y-5">
                  <div className="rounded-xl border border-white/[0.08] bg-[#050505] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                        <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                        <span>Universal SparrowX Coins · 1 Coin = ₹1 INR</span>
                      </div>
                      <h2 className="text-base font-semibold text-white">
                        Sparrow Credits &amp; Pay Billing
                      </h2>
                      <p className="text-xs text-zinc-400 max-w-xl">
                        Pay invoices or deploy new KVM servers using Pay or Sparrow Credits (1 Credit = ₹1). Servers renew and boot automatically on confirmation.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setTopupAmount(activeServer?.monthlyPriceInr ?? 849);
                        setUpiModalOpen(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-lg bg-white hover:bg-zinc-200 px-4 py-2.5 text-sm font-semibold text-black transition-colors cursor-pointer shrink-0"
                    >
                      <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                      <span>
                        Add ₹{(activeServer?.monthlyPriceInr ?? 849).toLocaleString("en-IN")} Sparrow Credits
                      </span>
                    </button>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-white">Recent Infra Orders</h3>
                    {recentOrders.length === 0 ? (
                      <p className="text-xs text-zinc-400">
                        No transactions recorded in this session yet. Click the button above to top up or renew.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {recentOrders.map((ord) => (
                          <div
                            key={ord.orderId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0A0A0A] px-4 py-3 text-xs tabular-nums"
                          >
                            <div>
                              <span className="font-semibold text-white">{ord.planName}</span>
                              <span className="text-zinc-400 ml-2 font-mono">{ord.orderId}</span>
                              {ord.utr && (
                                <span className="text-zinc-400 ml-2">UTR: {ord.utr}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-bold text-white">₹{ord.exactAmountInr}</span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 font-semibold ${
                                  ord.status === "PAID"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-amber-500/15 text-amber-200"
                                }`}
                              >
                                {ord.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SECTION: SPARROWX INFRA & PAY CONFIGURATION (ADMIN ONLY) */}
              {isAdmin && section === "proxmox" && (
                <div className="rounded-xl border border-white/10 bg-[#050505] p-5 space-y-5">
                  <div className="rounded-xl border border-sky-500/25 bg-sky-500/[0.06] p-4 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Step 1 · Verify Proxmox credentials</h3>
                      <p className="text-xs text-zinc-400 mt-1">Credentials are verified live against the selected online node and VM list. Click <strong>Verify &amp; Save Live Connection</strong> to persist them encrypted at rest (survives all future <code>update.sh</code> runs without overwriting).</p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input aria-label="Proxmox API URL" value={pveVerifyFields.apiUrl} onChange={(e) => { setPveVerifyFields((v) => ({ ...v, apiUrl: e.target.value })); setPveVerifyResult(null); }} placeholder="https://your-proxmox-host:8006" className="rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-xs text-white placeholder:text-zinc-500" />
                      <input aria-label="Proxmox node" value={pveVerifyFields.node} onChange={(e) => { setPveVerifyFields((v) => ({ ...v, node: e.target.value })); setPveVerifyResult(null); }} placeholder="Node name (for example spa)" className="rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-xs text-white placeholder:text-zinc-500" />
                      <input aria-label="Proxmox token ID" value={pveVerifyFields.tokenId} onChange={(e) => { setPveVerifyFields((v) => ({ ...v, tokenId: e.target.value })); setPveVerifyResult(null); }} placeholder="user@realm!complete-token-name" className="rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500" />
                      <input aria-label="Proxmox token secret" type="password" autoComplete="new-password" value={pveVerifyFields.tokenSecret} onChange={(e) => { setPveVerifyFields((v) => ({ ...v, tokenSecret: e.target.value })); setPveVerifyResult(null); }} placeholder="Proxmox token secret" className="rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-xs text-white placeholder:text-zinc-500" />
                      <input aria-label="Optional Proxmox TLS fingerprint" value={pveVerifyFields.tlsFingerprint} onChange={(e) => { setPveVerifyFields((v) => ({ ...v, tlsFingerprint: e.target.value })); setPveVerifyResult(null); }} placeholder="SHA-256 TLS fingerprint (required for self-signed Proxmox certificates)" className="rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 md:col-span-2" />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" onClick={() => void verifyProxmoxSetup(false)} disabled={pveVerifyBusy} className="rounded-lg border border-sky-400/30 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 disabled:opacity-50 cursor-pointer">
                        {pveVerifyBusy ? "Testing token…" : "Test token & node"}
                      </button>
                      <button type="button" onClick={() => void verifyProxmoxSetup(true)} disabled={pveVerifyBusy} className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 px-3.5 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50 cursor-pointer">
                        {pveVerifyBusy ? "Saving…" : "Verify & Save Live Connection"}
                      </button>
                      {pveVerifyResult && (
                        <span role="status" className={`text-xs flex-1 basis-full break-words ${pveVerifyResult.ok ? "text-emerald-300" : "text-rose-300"}`}>
                          {pveVerifyResult.ok ? "Verified: node is online and VM list access works." : pveVerifyResult.error}
                        </span>
                      )}
                    </div>
                    {pveVerifyResult?.ok && (
                      <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-100">
                        Step 2 · Add these verified values to <code>/etc/sparrowx/app.env</code>, restart SparrowX, then use “Test Live Connection” below. The test verifies authentication and VM.Audit access; Proxmox may still require additional role permissions for VM changes.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        SparrowX Infra Compute Node Status &amp; Production Setup
                      </h2>
                      <p className="text-xs text-zinc-400 mt-1">
                        Live server-side verification against your configured hypervisor node and automated SparrowX Pay bridge. IP auto-fix only updates a duplicate record when its live VMID has exactly one assigned pool entry; ambiguous conflicts remain blocked.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setActionBusy("ip-reconcile");
                          const result = await fetchServers("fleet", true);
                          const remaining = result?.servers?.filter((server) => server.ipConflict).length ?? 0;
                          if (result?.proxmox?.nodeOnline) {
                            notify(
                              remaining === 0 ? "ok" : "err",
                              remaining === 0
                                ? "IP reconciliation complete. No duplicate public IPs remain."
                                : `${remaining} conflicting server record(s) remain. They need unique assigned VMID-to-IP pool mappings; ambiguous records were left unchanged.`,
                            );
                          } else {
                            notify("err", result?.proxmox?.lastError || "IP reconciliation needs a verified live Proxmox connection first.");
                          }
                          setActionBusy("");
                        }}
                        disabled={Boolean(actionBusy) || loading}
                        className="px-3.5 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-200 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {actionBusy === "ip-reconcile" ? "Reconciling…" : "Auto-Fix IP assignments"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void fetchServers()}
                        disabled={loading}
                        className="px-3.5 py-2 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-200 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {loading ? "Checking..." : "Test Live Connection"}
                      </button>
                    </div>
                  </div>

                  {/* Live Hypervisor Health Telemetry Card */}
                  <div className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="text-[11px] font-mono text-zinc-500 uppercase">Connection</div>
                      <div className="flex items-center gap-2 font-semibold">
                        <span
                          className={`size-2 rounded-full ${
                            proxmox?.nodeOnline
                              ? "bg-emerald-400"
                              : proxmox?.configured
                                ? "bg-amber-400"
                                : "bg-zinc-500"
                          }`}
                        />
                        <span
                          className={
                            proxmox?.nodeOnline
                              ? "text-emerald-300"
                              : proxmoxAuthFailed
                                ? "text-rose-300"
                              : proxmox?.configured
                                ? "text-amber-300"
                                : "text-zinc-400"
                          }
                        >
                          {proxmox?.nodeOnline
                            ? "Live & Online"
                            : proxmox?.configured
                              ? proxmoxAuthFailed
                                ? "Token Rejected (HTTP 401)"
                                : "Configured (Unreachable)"
                              : "Not Configured"}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[11px] font-mono text-zinc-500 uppercase">Node &amp; TLS</div>
                      <div className="font-mono text-zinc-100">
                        {proxmox?.node || "—"}
                        {proxmox?.tlsPinned ? (
                          <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            TLS Pinned
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[11px] font-mono text-zinc-500 uppercase">Host Capacity</div>
                      <div className="font-mono text-zinc-100">
                        {proxmox?.nodeCpuCores
                          ? `${proxmox.nodeCpuCores} vCPU · ${proxmox.nodeRamUsedGb ?? 0}/${proxmox.nodeRamTotalGb ?? 0} GB RAM`
                          : "Awaiting live node probe"}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[11px] font-mono text-zinc-500 uppercase">API Token</div>
                      <div className="font-mono text-zinc-300 truncate">
                        {proxmox?.tokenIdMasked || "Not configured"}
                      </div>
                    </div>

                    {proxmox?.lastError ? (
                      <div className="col-span-full rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200 font-mono text-[11px]">
                        Last error: {proxmox.lastError}
                      </div>
                    ) : null}
                  </div>

                  {/* Live SparrowX Cloud IP Pool & Auto-Deploy Templates Manager */}
                  <OvhIpPoolManager
                    initialTemplates={proxmox?.templates}
                    servers={servers}
                    onIpSwapped={() => void fetchServers(undefined, false, true)}
                  />

                  {/* Proxmox (spa) & OVH India Network Tuning Command Center */}
                  <div className="rounded-2xl border border-sky-500/25 bg-[#0A0E16] shadow-[inset_0_1px_0_rgba(56,189,248,0.12)] p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-semibold text-white">
                          Proxmox (spa) &amp; OVH India Network Tuning Command Center
                        </h3>
                        <p className="text-xs text-zinc-400 max-w-2xl">
                          Syncs OVHcloud API IPs (Mumbai India &amp; Singapore), applies <code className="text-sky-300">agent=enabled=1,fstrim_cloned_disks=1</code>, <code className="text-sky-300">mtu=1380</code>, <code className="text-sky-300">firewall=0</code>, repairs SSH (<code className="text-sky-300">00-sparrowx-ssh.conf</code>), and tunes BBR/FQ across all VMs.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={networkTuneBusy}
                        onClick={() => void runNetworkTuneAll()}
                        className="rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 px-4 py-2 text-xs font-bold text-black cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                      >
                        {networkTuneBusy && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                        <span>
                          {networkTuneBusy
                            ? "Tuning Network & VMs…"
                            : "Auto-Tune Network & All VMs (OVH + Proxmox API)"}
                        </span>
                      </button>
                    </div>

                    {networkTuneResult && (
                      <div className="rounded-xl border border-white/[0.08] bg-[#04060A] p-3 space-y-2 text-xs font-mono">
                        {networkTuneResult.error ? (
                          <div className="text-rose-300">{networkTuneResult.error}</div>
                        ) : (
                          <>
                            <div className="text-zinc-300 tabular-nums">
                              OVH Sync: {networkTuneResult.ovhSync?.discoveredCount ?? 0} discovered · {networkTuneResult.ovhSync?.addedCount ?? 0} added · VMs Tuned:{" "}
                              <span className="text-emerald-400">{networkTuneResult.tuneResult?.tuned ?? 0}</span>/{networkTuneResult.tuneResult?.total ?? 0}
                              {(networkTuneResult.autoDeployTriggered ?? 0) > 0 && (
                                <span className="text-sky-300"> · {networkTuneResult.autoDeployTriggered} queued VM(s) deploying</span>
                              )}
                            </div>
                            {networkTuneResult.tuneResult && networkTuneResult.tuneResult.results.length > 0 && (
                              <div className="divide-y divide-white/[0.06] max-h-40 overflow-y-auto">
                                {networkTuneResult.tuneResult.results.map((r) => (
                                  <div key={r.serverId} className="py-1.5 flex flex-wrap justify-between gap-2 text-[11px]">
                                    <span className="text-white font-semibold">
                                      #{r.vmid} {r.hostname}
                                    </span>
                                    <span className={r.ok ? "text-emerald-300" : "text-rose-300"}>
                                      {r.detail}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    <div className="space-y-2 text-[11px] font-mono">
                      {[
                        {
                          key: "cmd-pve-all",
                          label: "Proxmox Host (spa) — Snippet + vmbr1/vmbr2 + MSS Clamp + Fix Existing VMs",
                          cmd: "sudo bash /opt/sparrowxdbs/scripts/proxmox-host-setup.sh --all",
                        },
                        {
                          key: "cmd-pve-bake",
                          label: "Proxmox Host (spa) — Bake qemu-guest-agent & SSH into Templates",
                          cmd: "sudo bash /opt/sparrowxdbs/scripts/proxmox-host-setup.sh --bake-templates",
                        },
                        {
                          key: "cmd-ovh-in",
                          label: "OVH India Gateway — 24/7 Auto-Bind IP Pool Daemon (in-mum)",
                          cmd: "sudo bash /opt/sparrowxdbs/scripts/ovh-ip-auto.sh --install-daemon --region in-mum",
                        },
                      ].map((row) => (
                        <div
                          key={row.key}
                          className="rounded-xl border border-white/[0.08] bg-[#04060A] p-3 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-sans text-[11px] text-zinc-400 mb-0.5">{row.label}</div>
                            <code className="text-sky-300 break-all">{row.cmd}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(row.cmd, row.key)}
                            className="rounded-md border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 py-1 text-zinc-200 cursor-pointer shrink-0"
                          >
                            {copiedKey === row.key ? "Copied" : "Copy"}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Fleet Low-Latency System Maintenance */}
                  <div className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-semibold text-white">
                          Fleet Low-Latency System Maintenance
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Push TCP BBR, FQ pacing, idle-cwnd preservation, journald caps, and a 6-hour auto-maintenance timer to all running Linux VPS instances.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={fleetTuneBusy}
                        onClick={() => void runFleetLowLatency()}
                        className="rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-black cursor-pointer shrink-0"
                      >
                        {fleetTuneBusy ? "Optimizing Fleet…" : "Optimize All Running VPS"}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 text-[11px] font-mono">
                      <code className="text-sky-300 break-all">
                        sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --all
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            "sudo bash /opt/sparrowxdbs/ovh/optimize-and-maintain.sh --all",
                            "in-host-ll-cmd",
                          )
                        }
                        className="rounded border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1 text-zinc-200 cursor-pointer shrink-0"
                      >
                        {copiedKey === "in-host-ll-cmd" ? "Copied" : "Copy Host Cmd"}
                      </button>
                    </div>

                    {fleetTuneResult && (
                      <div className="space-y-2 text-xs font-mono">
                        <div className="text-zinc-300 tabular-nums">
                          Total: {fleetTuneResult.total} · Tuned:{" "}
                          <span className="text-emerald-400">{fleetTuneResult.tuned}</span> · Skipped:{" "}
                          <span className="text-amber-300">{fleetTuneResult.skipped}</span> · Failed:{" "}
                          <span className="text-rose-400">{fleetTuneResult.failed}</span>
                        </div>
                        {fleetTuneResult.error && (
                          <div className="text-rose-300">{fleetTuneResult.error}</div>
                        )}
                        {fleetTuneResult.results.length > 0 && (
                          <div className="divide-y divide-white/[0.06] rounded-lg border border-white/10 bg-[#0A0A0A] max-h-48 overflow-y-auto">
                            {fleetTuneResult.results.map((item) => (
                              <div
                                key={item.serverId}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                              >
                                <span className="text-zinc-200 font-semibold">
                                  {item.name} ({item.hostname})
                                </span>
                                <span
                                  className={
                                    item.status === "tuned"
                                      ? "text-emerald-400"
                                      : item.status === "skipped"
                                        ? "text-amber-300"
                                        : "text-rose-400"
                                  }
                                >
                                  [{item.status}] {item.detail}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="text-xs text-zinc-400">
                      Add these keys to <code className="text-zinc-200">/etc/sparrowx/app.env</code> (production) or <code className="text-zinc-200">.env.local</code> (local dev) to activate live SparrowX Infra provisioning, SparrowX Cloud IP assignment, and automated SparrowX Pay verification. Use the complete token ID shown by Proxmox, including the token name after <code className="text-zinc-200">!</code>. This page only checks the running server configuration; it does not save environment values. Restart the app after changing production settings, then run the connection test.
                    </p>
                  </div>

                  <pre className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 text-xs font-mono text-sky-300 overflow-x-auto leading-relaxed">
{`# SparrowX Infra Compute Node Credentials
PROXMOX_API_URL="https://<your-pve-host>:8006"
PROXMOX_NODE="spa"
PROXMOX_TOKEN_ID="dashboard@pve!<exact-token-name>"
PROXMOX_TOKEN_SECRET="your-compute-api-token-secret"
PROXMOX_TLS_FINGERPRINT="your-pve-node-sha256-cert-fingerprint"
PROXMOX_BRIDGE="vmbr1"
PROXMOX_GATEWAY="10.10.10.1"
PROXMOX_STORAGE="local-lvm"
# Optional: seed SparrowX Cloud Public IPv4 <-> Internal IP (10.10.10.x) pairs automatically
SPARROWX_CLOUD_IP_POOL="51.79.10.11=10.10.10.11,51.79.10.12=10.10.10.12"

# Unified SparrowX Pay — Payment Gateway Checkout & Webhooks (All Services)
SPARROWX_PAY_KEY_ID="live_key_id..."
SPARROWX_PAY_KEY_SECRET="your-payment-key-secret"
SPARROWX_PAY_WEBHOOK_SECRET="your-webhook-signing-secret"`}
                  </pre>

                  <div className="text-xs text-zinc-400 space-y-1">
                    <div>
                      Webhook receiver URL:{" "}
                      <code className="text-emerald-300">
                        https://sparrowx.net/api/public/pay/webhook
                      </code>
                    </div>
                    <div>
                      Configure the <code className="text-zinc-200">payment.captured</code> webhook event with your HMAC signing secret.
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          </ServiceDemoGate>
        </main>
      </div>

      {/* Reset Root Password Confirmation Modal */}
      {resetConfirmOpen && activeServer && (() => {
        const isWinConfirm = activeServer.os.toLowerCase().includes("windows");
        const targetUser = activeServer.sshUser || (isWinConfirm ? "Administrator" : "root");
        const trimmedPw = customResetPass.trim();
        const customInvalid =
          trimmedPw.length > 0 && (trimmedPw.length < 10 || trimmedPw.length > 72);
        const agentOnlineNow = Boolean(consoleProbe?.guestAgentOnline);
        const isResetting = actionBusy === "reset-password";

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="spx-reset-confirm-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#050505] overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="grid size-8 place-items-center rounded-lg border border-sky-400/30 bg-sky-500/10 text-sky-400 shrink-0">
                    <KeyRound className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 id="spx-reset-confirm-title" className="text-sm sm:text-base font-bold text-white truncate">
                      Confirm Root Password Reset
                    </h2>
                    <p className="font-mono text-[11px] text-zinc-400 truncate">
                      {activeServer.name} · {targetUser}@{hasAssignedIpv4 ? activeServer.ipv4 : activeServer.hostname}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isResetting}
                  aria-label="Cancel password reset"
                  onClick={() => setResetConfirmOpen(false)}
                  className="size-8 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 grid place-items-center text-zinc-400 hover:text-white cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div
                  className={`rounded-xl border px-3.5 py-3 flex items-start gap-2.5 ${
                    agentOnlineNow
                      ? "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-100"
                      : "border-amber-500/30 bg-amber-500/[0.07] text-amber-100"
                  }`}
                >
                  <span
                    className={`mt-1 size-2 rounded-full shrink-0 ${
                      agentOnlineNow ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <div className="font-semibold">
                      {agentOnlineNow
                        ? "Guest Agent Online — Applies Live Without Reboot"
                        : "Guest Agent Offline — Cloud-Init Fallback (Reboot Required)"}
                    </div>
                    <p className="text-[11px] text-zinc-300">
                      {agentOnlineNow
                        ? `Updates ${targetUser} immediately on the running VM and syncs Cloud-Init.`
                        : "Updates Cloud-Init credentials on your cloud server. Reboot once (or check auto-reboot below) for the OS to apply it."}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="spx-modal-custom-pw" className="text-[11px] font-medium text-zinc-300 block">
                    Custom password (optional — leave blank to auto-generate)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="spx-modal-custom-pw"
                      type={showCustomResetPass ? "text" : "password"}
                      autoComplete="new-password"
                      disabled={isResetting}
                      value={customResetPass}
                      onChange={(e) => {
                        setCustomResetPass(e.target.value);
                        if (resetError) setResetError("");
                      }}
                      placeholder="Auto-generate cryptographically strong password"
                      className="w-full rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 pr-9 font-mono text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      aria-label={showCustomResetPass ? "Hide custom password" : "Show custom password"}
                      onClick={() => setShowCustomResetPass((v) => !v)}
                      className="absolute right-2.5 text-zinc-400 hover:text-white cursor-pointer"
                    >
                      {showCustomResetPass ? (
                        <EyeOff className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="size-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {customInvalid && (
                    <p className="text-[11px] text-rose-300">
                      Custom password must be between 10 and 72 characters ({trimmedPw.length} entered).
                    </p>
                  )}
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isResetting}
                    checked={rebootToApply}
                    onChange={(e) => setRebootToApply(e.target.checked)}
                    className="mt-0.5 rounded border-white/20 bg-black accent-sky-400"
                  />
                  <span className="space-y-0.5">
                    <span className="block font-medium text-zinc-200">
                      Auto-reboot if Guest Agent is offline
                    </span>
                    <span className="block text-[11px] text-zinc-400">
                      Ensures Cloud-Init applies the new password immediately if live Guest Agent is unavailable.
                    </span>
                  </span>
                </label>

                {resetError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200"
                  >
                    <AlertTriangle className="size-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{resetError}</span>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0A0A0A] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isResetting}
                  onClick={() => setResetConfirmOpen(false)}
                  className="rounded-lg border border-white/10 bg-[#050505] hover:border-white/25 px-3.5 py-2 text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isResetting || customInvalid}
                  onClick={() =>
                    void runAction("reset-password", {
                      ...(trimmedPw ? { customPassword: trimmedPw } : {}),
                      rebootToApply,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-black cursor-pointer disabled:opacity-50"
                >
                  {isResetting ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {isResetting
                      ? "Resetting Password…"
                      : trimmedPw
                        ? "Confirm & Apply Password"
                        : "Confirm & Generate Password"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Server Credentials & Connection Modal (shown after password reset) */}
      {resetModalOpen && resetCredentials && activeServer && (() => {
        const isWindowsOs = activeServer.os.toLowerCase().includes("windows");
        const connectCommand = isWindowsOs
          ? resetCredentials.rdpCommand || `mstsc /v:${resetCredentials.ipv4}`
          : resetCredentials.sshCommand;
        const resolvedPort = isWindowsOs ? 3389 : resetCredentials.sshPort;
        const appliedUsersList =
          resetCredentials.appliedUsers && resetCredentials.appliedUsers.length > 0
            ? resetCredentials.appliedUsers
            : [resetCredentials.username];
        const copyBundle = [
          `Server: ${activeServer.name} (${resetCredentials.hostname})`,
          `Public IPv4: ${resetCredentials.ipv4}`,
          ...(resetCredentials.privateIp ? [`Private IP: ${resetCredentials.privateIp}`] : []),
          `${isWindowsOs ? "RDP Port" : "SSH Port"}: ${resolvedPort}`,
          `Username: ${resetCredentials.username}`,
          `Applied Users: ${appliedUsersList.join(", ")}`,
          `Password: ${resetCredentials.password}`,
          `Connect: ${connectCommand}`,
        ].join("\n");

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="spx-reset-creds-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#050505] overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="grid size-8 place-items-center rounded-lg border border-white/[0.08] bg-[#0A0A0A] text-emerald-400 shrink-0">
                    <KeyRound className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 id="spx-reset-creds-title" className="text-sm sm:text-base font-bold text-white truncate">
                      Server Credentials &amp; Connection Details
                    </h2>
                    <p className="font-mono text-[11px] text-zinc-400 truncate">
                      {resetCredentials.hostname}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close credentials modal"
                  onClick={() => setResetModalOpen(false)}
                  className="size-8 rounded-lg border border-white/10 bg-[#0A0A0A] hover:border-white/25 grid place-items-center text-zinc-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                {/* Apply Status Banner */}
                <div
                  className={`rounded-xl border px-3.5 py-3 flex flex-wrap items-center justify-between gap-3 ${
                    resetCredentials.rebootTriggered
                      ? "border-sky-500/30 bg-sky-500/[0.07] text-sky-100"
                      : resetCredentials.requiresReboot
                        ? "border-amber-500/30 bg-amber-500/[0.07] text-amber-100"
                        : "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-100"
                  }`}
                >
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>
                        {resetCredentials.rebootTriggered
                          ? "Cloud-Init Updated — Auto-Reboot Triggered"
                          : resetCredentials.requiresReboot
                            ? "Saved to Cloud-Init — Reboot Required"
                            : "Applied Live via Guest Agent & Cloud-Init"}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          resetCredentials.guestAgentOnline
                            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {resetCredentials.guestAgentOnline ? "Guest Agent Online" : "Guest Agent Offline"}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-300">
                      {resetCredentials.rebootTriggered
                        ? "Your server is rebooting now so Cloud-Init applies the new password automatically."
                        : resetCredentials.requiresReboot
                          ? "Reboot the server so Cloud-Init applies the new password on boot."
                          : "Your new password is active immediately. You can connect right now without rebooting."}
                    </p>
                  </div>
                  {resetCredentials.requiresReboot && !resetCredentials.rebootTriggered && (
                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => void runAction("reboot")}
                      className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-semibold text-black cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {actionBusy === "reboot" ? "Rebooting…" : "Reboot Now"}
                    </button>
                  )}
                </div>

                {/* Structured Credentials Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">Public IPv4 &amp; Port</div>
                      <div className="font-mono font-semibold text-white truncate mt-0.5 tabular-nums">
                        {resetCredentials.ipv4}:{resolvedPort}
                      </div>
                      {resetCredentials.privateIp && (
                        <div className="font-mono text-[10px] text-zinc-500 mt-0.5">
                          Private: {resetCredentials.privateIp}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(resetCredentials.ipv4, "modal-ip")}
                      className="shrink-0 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1.5 text-[11px] text-zinc-200 cursor-pointer"
                    >
                      {copiedKey === "modal-ip" ? "Copied" : "Copy"}
                    </button>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">Username &amp; Synced Users</div>
                      <div className="font-mono font-semibold text-white truncate mt-0.5">
                        {resetCredentials.username}
                      </div>
                      <div className="font-mono text-[10px] text-emerald-400/90 truncate mt-0.5">
                        Applied: {appliedUsersList.join(", ")}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(resetCredentials.username, "modal-user")}
                      className="shrink-0 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1.5 text-[11px] text-zinc-200 cursor-pointer"
                    >
                      {copiedKey === "modal-user" ? "Copied" : "Copy"}
                    </button>
                  </div>

                  <div className="sm:col-span-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">New Password</div>
                      <div className="font-mono text-sm font-bold text-white truncate mt-0.5 select-all">
                        {showResetPassword ? resetCredentials.password : "••••••••••••••••"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowResetPassword((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1.5 text-[11px] text-zinc-200 cursor-pointer"
                      >
                        {showResetPassword ? (
                          <EyeOff className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{showResetPassword ? "Hide" : "Show"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(resetCredentials.password, "modal-pass")}
                        className="inline-flex items-center gap-1 rounded-md bg-white hover:bg-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-black cursor-pointer"
                      >
                        {copiedKey === "modal-pass" ? (
                          <Check className="size-3.5 text-emerald-700" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedKey === "modal-pass" ? "Copied" : "Copy Password"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="sm:col-span-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-zinc-400">
                        {isWindowsOs ? "Windows RDP Command" : "Full SSH Command"}
                      </div>
                      <code className="block font-mono text-emerald-300 truncate mt-0.5">
                        {connectCommand}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(connectCommand, "modal-ssh")}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#050505] hover:border-white/25 px-2.5 py-1.5 text-[11px] text-zinc-200 cursor-pointer"
                    >
                      {copiedKey === "modal-ssh" ? (
                        <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedKey === "modal-ssh" ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0A0A0A] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => copyText(copyBundle, "modal-all")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#050505] hover:border-white/25 px-3.5 py-2 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  {copiedKey === "modal-all" ? (
                    <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedKey === "modal-all" ? "All Details Copied" : "Copy All Credentials"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResetModalOpen(false)}
                  className="rounded-lg bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-black cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Unified Sparrow Credits Top-Up Modal */}
      <UpiAutoPayModal
        open={upiModalOpen}
        onClose={() => setUpiModalOpen(false)}
        service="wallet"
        planId={`coins-${topupAmount}`}
        planName={`${topupAmount.toLocaleString("en-IN")} Sparrow Credits`}
        amountInr={topupAmount}
        customerEmail={ssoUser?.email || ""}
        onPaymentConfirmed={() => {
          void fetchServers();
          void fetchUpiOrders();
        }}
      />

      <ConfirmDialog
        open={rebuildConfirmOpen && Boolean(activeServer)}
        title={`Reinstall ${activeServer?.name ?? "server"} with ${selectedOs}?`}
        description={
          <>
            This will wipe the OS disk on <strong className="text-white">{activeServer?.name}</strong>{" "}
            and deploy a fresh <strong className="text-sky-300">{selectedOs}</strong> image. Your IPv4, IPv6, and SSH keys are preserved.
          </>
        }
        confirmLabel={`Reinstall with ${selectedOs}`}
        tone="warning"
        busy={actionBusy === "rebuild"}
        onCancel={() => {
          if (actionBusy !== "rebuild") setRebuildConfirmOpen(false);
        }}
        onConfirm={async () => {
          const ok = await runAction("rebuild", { os: selectedOs });
          if (ok) setRebuildConfirmOpen(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(terminateTarget)}
        title={
          isAdmin && terminateTarget
            ? `Permanently delete ${terminateTarget.category === "vds" || terminateTarget.category === "dedicated" || terminateTarget.category === "bare-metal" ? "VDS" : "VPS"} "${terminateTarget.name}"?`
            : "Terminate subscription & delete server?"
        }
        description={
          terminateTarget ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-rose-500/35 bg-rose-950/35 px-3 py-2.5 text-xs text-rose-100 leading-relaxed">
                <strong className="text-rose-200 font-semibold">Irreversible Action:</strong>{" "}
                This will stop and purge the Proxmox VM, destroy all NVMe disks and snapshots, and permanently remove this server from the dashboard.
              </div>
              <dl className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#050505] p-3 text-[11px] tabular-nums">
                <div className="min-w-0">
                  <dt className="text-zinc-500">Instance</dt>
                  <dd className="font-mono font-semibold text-white truncate">
                    {terminateTarget.name}{" "}
                    <span className="text-zinc-400 font-normal">
                      ({terminateTarget.category === "vds" || terminateTarget.category === "dedicated" || terminateTarget.category === "bare-metal" ? "VDS" : "VPS"} #{terminateTarget.vmid})
                    </span>
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-zinc-500">Region</dt>
                  <dd className="font-mono text-zinc-200 truncate">{terminateTarget.region}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-zinc-500">IPv4</dt>
                  <dd className="font-mono text-zinc-200 truncate">
                    {isIpv4Address(terminateTarget.ipv4) ? (
                      <>
                        {terminateTarget.ipv4}
                        <span className="block text-[10px] text-emerald-400">
                          Released back to IP Pool
                        </span>
                      </>
                    ) : (
                      <span className="text-zinc-400">Unassigned</span>
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-zinc-500">{isAdmin && terminateTarget.ownerEmail ? "Hostname / Owner" : "Hostname"}</dt>
                  <dd className="font-mono text-zinc-200 truncate">
                    {terminateTarget.hostname}
                    {isAdmin && terminateTarget.ownerEmail && (
                      <span className="block text-[10px] text-zinc-400 truncate">
                        {terminateTarget.ownerEmail}
                      </span>
                    )}
                  </dd>
                </div>
              </dl>
              {isAdmin && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={forceTerminate}
                    onChange={(e) => setForceTerminate(e.target.checked)}
                    className="mt-0.5 size-4 rounded border-amber-400/50 bg-[#04060A] accent-amber-400 shrink-0"
                  />
                  <span>Force delete from dashboard &amp; release IP even if Proxmox is unreachable or times out</span>
                </label>
              )}
            </div>
          ) : null
        }
        confirmLabel="Permanently Delete Server"
        tone="danger"
        requireConfirmText={terminateTarget?.name}
        busy={actionBusy === "terminate"}
        onCancel={() => {
          if (actionBusy !== "terminate") {
            setTerminateTarget(null);
            setForceTerminate(false);
          }
        }}
        onConfirm={async () => {
          if (!terminateTarget) return;
          const ok = await runAction("terminate", {
            serverIdOverride: terminateTarget.id,
            ...(isAdmin && forceTerminate ? { force: true } : {}),
          });
          if (ok) {
            setTerminateTarget(null);
            setForceTerminate(false);
          }
        }}
      />

      {/* Admin Quick Deploy VPS / VDS Modal */}
      {isAdmin && (
        <InfraQuickDeployModal
          open={quickDeployOpen}
          onClose={() => setQuickDeployOpen(false)}
          ownerEmail={ssoUser?.email}
          onDeployed={(srv) => {
            setServers((prev) => [srv, ...prev.filter((s) => s.id !== srv.id)]);
            setSelectedId(srv.id);
            setSection("overview");
            notify("ok", `Deployment started for ${srv.hostname}. Streaming live install progress…`);
            void fetchServers(undefined, false, true);
          }}
        />
      )}

      <AdminQuickClientInspector isAdmin={isAdmin} />
      <SparrowxFooter service="infra" inPageAnchors={false} />
    </div>
  );
}
