import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eraser,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Terminal as TerminalIcon,
} from "lucide-react";
import type { ManagedInfraServer } from "@/services/infra/server/proxmox.server";

interface TerminalEntry {
  id: string;
  kind: "banner" | "cmd" | "notice" | "error";
  prompt?: string | undefined;
  command?: string | undefined;
  stdout?: string | undefined;
  stderr?: string | undefined;
  exitcode?: number | undefined;
  durationMs?: number | undefined;
  text?: string | undefined;
}

interface ConsoleHandshakeResponse {
  ok?: boolean;
  mode?: "live" | "ssh-only" | "offline" | "unconfigured";
  agentOnline?: boolean;
  vmStatus?: string;
  sshCommand?: string;
  hostname?: string;
  user?: string;
  cwd?: string;
  kernel?: string;
  uptime?: string;
  osPretty?: string;
  loadAvg?: string;
  hint?: string;
  error?: string;
}

interface ConsoleExecResponse {
  ok?: boolean;
  agentOnline?: boolean;
  exitcode?: number;
  stdout?: string;
  stderr?: string;
  cwd?: string;
  durationMs?: number;
  timedOut?: boolean;
  error?: string;
}

const QUICK_COMMANDS = [
  "uptime",
  "free -h",
  "df -h",
  "ip -br a",
  "ss -tulpn",
  "ps aux --sort=-%cpu | head -n 12",
  "systemctl --failed",
  "journalctl -n 25 --no-pager",
];

function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r/g, "");
}

function sanitizeClientError(raw: string): string {
  return raw
    .replace(/\bProxmox(?:\s+VE)?\b/gi, "compute node")
    .replace(/\bOVH\b/gi, "SparrowX Cloud")
    .replace(/\bWireGuard\b/gi, "private network")
    .replace(/\bQEMU\s+guest\s+agent\b/gi, "live terminal agent");
}

function formatShortCwd(cwd: string, user: string): string {
  const home = user === "root" ? "/root" : `/home/${user}`;
  if (cwd === home) return "~";
  if (cwd.startsWith(`${home}/`)) return `~${cwd.slice(home.length)}`;
  return cwd || "/";
}

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export interface InfraLiveTerminalProps {
  server: ManagedInfraServer;
  hasAssignedIpv4: boolean;
  onCopy?: ((text: string, key: string) => void) | undefined;
  copiedKey?: string | undefined;
}

export function InfraLiveTerminal({
  server,
  hasAssignedIpv4,
  onCopy,
  copiedKey,
}: InfraLiveTerminalProps) {
  const fallbackHost = server.hostname.split(".")[0] || "server";
  const fallbackUser = server.sshUser || "root";
  const fallbackSsh = `ssh ${fallbackUser}@${hasAssignedIpv4 ? server.ipv4 : server.hostname}${
    server.sshPort !== 22 ? ` -p ${server.sshPort}` : ""
  }`;

  const [sessionMode, setSessionMode] = useState<
    "connecting" | "live" | "ssh-only" | "offline" | "unconfigured"
  >("connecting");
  const [agentOnline, setAgentOnline] = useState(false);
  const [hostLabel, setHostLabel] = useState(fallbackHost);
  const [userLabel, setUserLabel] = useState(fallbackUser);
  const [osPretty, setOsPretty] = useState(server.os || "Linux");
  const [cwd, setCwd] = useState(fallbackUser === "root" ? "/root" : `/home/${fallbackUser}`);
  const [sshCommand, setSshCommand] = useState(fallbackSsh);
  const [fallbackHint, setFallbackHint] = useState("");
  const [entries, setEntries] = useState<TerminalEntry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [localCopied, setLocalCopied] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const draftRef = useRef<string>("");
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const entryCounterRef = useRef(0);

  const nextId = () => {
    entryCounterRef.current += 1;
    return `term-${entryCounterRef.current}`;
  };

  const handleCopy = (text: string, key: string) => {
    if (onCopy) {
      onCopy(text, key);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setLocalCopied(key);
      window.setTimeout(() => setLocalCopied(""), 1600);
    }
  };

  const isCopied = (key: string) => (onCopy ? copiedKey === key : localCopied === key);

  const promptText = `${userLabel}@${hostLabel}:${formatShortCwd(cwd, userLabel)}${
    userLabel === "root" ? "#" : "$"
  }`;

  const connect = useCallback(async () => {
    setSessionMode("connecting");
    setAgentOnline(false);
    setFallbackHint("");
    setEntries([
      {
        id: nextId(),
        kind: "notice",
        text: `Opening live terminal session to ${server.hostname}...`,
      },
    ]);

    try {
      const res = await fetch("/api/infra/servers/console", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverId: server.id }),
      });
      const json = (await res.json()) as ConsoleHandshakeResponse;

      if (json.sshCommand) setSshCommand(json.sshCommand);
      if (json.hostname) setHostLabel(json.hostname);
      if (json.user) setUserLabel(json.user);
      if (json.osPretty) setOsPretty(json.osPretty);
      if (json.cwd && json.cwd.startsWith("/")) setCwd(json.cwd);

      if (json.ok && json.mode === "live" && json.agentOnline) {
        setSessionMode("live");
        setAgentOnline(true);
        const bannerLines = [
          `${json.osPretty || server.os || "Linux"}${json.kernel ? ` (${json.kernel})` : ""}`,
          [
            json.uptime ? `up: ${json.uptime}` : null,
            json.loadAvg ? `load: ${json.loadAvg}` : null,
            hasAssignedIpv4 ? `ipv4: ${server.ipv4}` : null,
          ]
            .filter(Boolean)
            .join("  ·  "),
          "Type a command below, use Up/Down for history, Ctrl+L to clear, or 'help'.",
        ]
          .filter(Boolean)
          .join("\n");
        setEntries([
          {
            id: nextId(),
            kind: "banner",
            text: bannerLines,
          },
        ]);
        window.setTimeout(() => inputRef.current?.focus(), 60);
      } else if (json.ok && json.mode === "offline") {
        setSessionMode("offline");
        setAgentOnline(false);
        const hint = json.hint || "Server is currently stopped. Start the server to open a live terminal.";
        setFallbackHint(hint);
        setEntries([{ id: nextId(), kind: "notice", text: hint }]);
      } else if (json.ok && json.mode === "ssh-only") {
        setSessionMode("ssh-only");
        setAgentOnline(false);
        const hint =
          json.hint ||
          "Live web terminal agent is not responding on this server yet. Connect over direct SSH.";
        setFallbackHint(hint);
        setEntries([
          { id: nextId(), kind: "notice", text: hint },
          {
            id: nextId(),
            kind: "notice",
            text: `Direct SSH: ${json.sshCommand || fallbackSsh}`,
          },
        ]);
      } else {
        setSessionMode("unconfigured");
        setAgentOnline(false);
        const errText = sanitizeClientError(
          json.error || "Live terminal is unavailable right now.",
        );
        setFallbackHint(errText);
        setEntries([
          { id: nextId(), kind: "error", text: errText },
          {
            id: nextId(),
            kind: "notice",
            text: `Direct SSH: ${json.sshCommand || fallbackSsh}`,
          },
        ]);
      }
    } catch {
      setSessionMode("unconfigured");
      setAgentOnline(false);
      const errText = "Could not reach the SparrowX Cloud terminal endpoint.";
      setFallbackHint(errText);
      setEntries([{ id: nextId(), kind: "error", text: errText }]);
    }
  }, [server.id, server.hostname, server.ipv4, server.os, hasAssignedIpv4, fallbackSsh]);

  useEffect(() => {
    setHostLabel(fallbackHost);
    setUserLabel(fallbackUser);
    setOsPretty(server.os || "Linux");
    setCwd(fallbackUser === "root" ? "/root" : `/home/${fallbackUser}`);
    setSshCommand(fallbackSsh);
    setHistory([]);
    setHistoryIdx(-1);
    draftRef.current = "";
    setInput("");
    void connect();
  }, [server.id, fallbackHost, fallbackUser, fallbackSsh, server.os, connect]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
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

    if (cmd === "clear") {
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
            "Built-in shortcuts:",
            "  clear        Clear terminal viewport (also Ctrl+L)",
            "  Up / Down    Browse command history",
            "  Ctrl+C       Cancel current command line",
            "  help         Show this help text",
            "",
            "Notes:",
            "  Working directory persists across commands (e.g. cd /var/www).",
            "  For streaming tools use finite flags (top -bn1, tail -n 50, journalctl -n 25 --no-pager).",
          ].join("\n"),
          exitcode: 0,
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
      const json = (await res.json()) as ConsoleExecResponse;

      if (json.cwd && json.cwd.startsWith("/")) {
        setCwd(json.cwd);
      }

      if (json.agentOnline) {
        setAgentOnline(true);
        setSessionMode("live");
      } else if (json.agentOnline === false) {
        setAgentOnline(false);
        setSessionMode("ssh-only");
        if (json.error) setFallbackHint(sanitizeClientError(json.error));
      }

      if (json.ok) {
        const cleanOut = json.stdout ? stripAnsi(json.stdout) : "";
        const cleanErr = json.stderr ? stripAnsi(json.stderr) : "";
        setEntries((prev) => [
          ...prev,
          {
            id: nextId(),
            kind: "cmd",
            prompt: activePrompt,
            command: cmd,
            ...(cleanOut ? { stdout: cleanOut.replace(/\n$/, "") } : {}),
            ...(cleanErr ? { stderr: cleanErr.replace(/\n$/, "") } : {}),
            ...(json.exitcode !== undefined ? { exitcode: json.exitcode } : {}),
            ...(json.durationMs !== undefined ? { durationMs: json.durationMs } : {}),
          },
        ]);
      } else {
        setEntries((prev) => [
          ...prev,
          {
            id: nextId(),
            kind: "cmd",
            prompt: activePrompt,
            command: cmd,
            stderr: sanitizeClientError(json.error || "Command execution failed."),
            exitcode: json.timedOut ? 124 : 1,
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
          stderr: "Network error reaching SparrowX Cloud terminal API.",
          exitcode: 1,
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
          exitcode: 130,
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
    handleCopy(lines.join("\n"), "terminal-log");
  };

  const statusMeta =
    sessionMode === "live"
      ? { label: "Live Connected", dot: "bg-emerald-400", text: "text-emerald-300" }
      : sessionMode === "connecting"
        ? { label: "Connecting…", dot: "bg-sky-400", text: "text-sky-300" }
        : sessionMode === "offline"
          ? { label: "Server Stopped", dot: "bg-zinc-500", text: "text-zinc-400" }
          : { label: "Direct SSH Fallback", dot: "bg-amber-400", text: "text-amber-300" };

  return (
    <div
      className={
        expanded
          ? "spx-terminal-dark fixed inset-2 sm:inset-4 z-50 flex flex-col rounded-xl border border-white/15 bg-[#05070B] shadow-2xl overflow-hidden"
          : "spx-terminal-dark flex min-w-0 flex-col rounded-xl border border-white/12 bg-[#05070B] overflow-hidden"
      }
    >
      {/* Top Terminal Chrome Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 bg-[#0A0E16] px-3 sm:px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <TerminalIcon className="size-4 text-sky-400" aria-hidden="true" />
            <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusMeta.text}`}>
              <span className={`size-1.5 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
              {statusMeta.label}
            </span>
          </div>
          <span className="hidden sm:inline text-white/15" aria-hidden="true">|</span>
          <span className="font-mono text-xs text-zinc-300 truncate max-w-full">
            {userLabel}@{hostLabel}
            {hasAssignedIpv4 ? ` · ${server.ipv4}` : ""}
            {osPretty ? ` · ${osPretty}` : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void connect()}
            disabled={sessionMode === "connecting" || busy}
            className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-[#0E131D] hover:bg-white/[0.08] px-3 sm:px-2.5 text-xs sm:text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`size-3.5 sm:size-3 ${sessionMode === "connecting" ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Reconnect</span>
          </button>
          <button
            type="button"
            onClick={copyTranscript}
            className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-[#0E131D] hover:bg-white/[0.08] px-3 sm:px-2.5 text-xs sm:text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            {isCopied("terminal-log") ? (
              <Check className="size-3.5 sm:size-3 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5 sm:size-3" aria-hidden="true" />
            )}
            <span>{isCopied("terminal-log") ? "Copied" : "Copy Log"}</span>
          </button>
          <button
            type="button"
            onClick={() => setEntries([])}
            className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-[#0E131D] hover:bg-white/[0.08] px-3 sm:px-2.5 text-xs sm:text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            <Eraser className="size-3.5 sm:size-3" aria-hidden="true" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Exit fullscreen terminal" : "Expand terminal"}
            title={expanded ? "Exit fullscreen (Esc)" : "Expand terminal"}
            className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center gap-1 rounded-md border border-white/12 bg-[#0E131D] hover:bg-white/[0.08] px-2 text-[11px] font-medium text-zinc-200 transition-colors cursor-pointer"
          >
            {expanded ? (
              <Minimize2 className="size-3.5 sm:size-3" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-3.5 sm:size-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Quick Diagnostic Command Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap border-b border-white/[0.07] bg-[#070A10] px-3 sm:px-4 py-2">
        <span className="text-[11px] font-medium text-zinc-500 mr-1 shrink-0">Quick run:</span>
        {QUICK_COMMANDS.map((quick) => (
          <button
            key={quick}
            type="button"
            disabled={busy || sessionMode === "connecting" || !agentOnline}
            onClick={() => void executeCommand(quick)}
            className="min-h-[40px] sm:min-h-[28px] shrink-0 rounded border border-white/10 bg-[#0B0F17] hover:border-sky-400/50 hover:text-white px-2.5 sm:px-2 py-1 sm:py-0.5 font-mono text-[11px] text-zinc-300 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {quick}
          </button>
        ))}
      </div>

      {/* Offline / SSH Fallback Notice */}
      {!agentOnline && sessionMode !== "connecting" && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/25 bg-amber-500/[0.08] px-3 sm:px-4 py-3 text-xs text-amber-100">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="font-medium text-amber-200">
              {fallbackHint || "Live web terminal is not responding on this server."}
            </div>
            <div className="font-mono text-[11px] text-zinc-300 break-all">
              {sshCommand}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleCopy(sshCommand, "terminal-ssh-fallback")}
              className="min-h-[44px] sm:min-h-[32px] flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-black/30 hover:bg-black/50 px-3 text-xs sm:text-[11px] font-medium text-white cursor-pointer"
            >
              {isCopied("terminal-ssh-fallback") ? (
                <Check className="size-3.5 sm:size-3 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5 sm:size-3" aria-hidden="true" />
              )}
              <span>{isCopied("terminal-ssh-fallback") ? "Copied" : "Copy SSH"}</span>
            </button>
            <button
              type="button"
              onClick={() => void connect()}
              className="min-h-[44px] sm:min-h-[32px] flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 rounded-md bg-amber-400 hover:bg-amber-300 px-3 text-xs sm:text-[11px] font-semibold text-black cursor-pointer"
            >
              <RefreshCw className="size-3.5 sm:size-3" aria-hidden="true" />
              <span>Retry Live Connection</span>
            </button>
          </div>
        </div>
      )}

      {/* Interactive Scrollable Terminal Viewport */}
      <div
        ref={viewportRef}
        onClick={() => {
          const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
          if (!sel) inputRef.current?.focus();
        }}
        className={`flex-1 overflow-y-auto overflow-x-auto px-3 sm:px-4 py-3 font-mono text-xs leading-relaxed cursor-text ${
          expanded ? "min-h-0" : "min-h-[260px] sm:min-h-[340px] max-h-[60vh] sm:max-h-[460px]"
        }`}
      >
        <div className="space-y-3">
          {entries.map((entry) => {
            if (entry.kind === "banner") {
              return (
                <pre
                  key={entry.id}
                  className="whitespace-pre-wrap break-words rounded-md border border-emerald-500/20 bg-emerald-500/[0.04] px-3 py-2 text-[11px] text-emerald-300/95"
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

            const failed = entry.exitcode !== undefined && entry.exitcode !== 0;
            return (
              <div key={entry.id} className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="break-all">
                    <span className="text-emerald-400 font-semibold">{entry.prompt}</span>{" "}
                    <span className="text-white">{entry.command}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] tabular-nums shrink-0">
                    {entry.durationMs !== undefined && entry.durationMs > 0 && (
                      <span className="text-zinc-500">{formatDuration(entry.durationMs)}</span>
                    )}
                    {failed && (
                      <span className="rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.2 text-rose-300">
                        exit {entry.exitcode}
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
              <span>running…</span>
            </div>
          )}

          {/* Active Inline Prompt */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeCommand(input);
            }}
            className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 pt-1"
          >
            <label
              htmlFor={`spx-live-term-input-${server.id}`}
              className="text-emerald-400 font-semibold shrink-0 select-none max-w-full truncate"
            >
              {promptText}
            </label>
            <input
              id={`spx-live-term-input-${server.id}`}
              ref={inputRef}
              type="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy || sessionMode === "connecting"}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (historyIdx === -1) draftRef.current = e.target.value;
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                agentOnline
                  ? "Enter command (e.g. ls -la, cd /var/www, docker ps)"
                  : "Retry connection to run live commands"
              }
              className="w-full min-w-[140px] flex-1 min-h-[36px] bg-transparent text-white placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
            />
          </form>
        </div>
      </div>

      {/* Footer Hints */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#070A10] px-4 py-1.5 font-mono text-[10px] text-zinc-500">
        <span className="truncate">cwd: {cwd}</span>
        <span>Enter run · ↑/↓ history · Ctrl+L clear · Esc exit expand</span>
      </div>
    </div>
  );
}
