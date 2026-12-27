import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Cpu,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import type { ServerView } from "@/lib/portal-types";
import type {
  GameAutoFixResult,
  GameAutoFixStepResult,
  GameDiagnosticReport,
  GameEggFamily,
  GameFixAction,
} from "@/lib/server/game-autofix.server";

const EGG_FAMILY_LABELS: Record<GameEggFamily, string> = {
  minecraft_java: "Minecraft Java",
  minecraft_bedrock: "Minecraft Bedrock",
  fivem_redm: "FiveM / RedM",
  samp_omp: "SA-MP / open.mp",
  steamcmd_game: "SteamCMD Game",
  nodejs: "Node.js Runtime",
  python: "Python Runtime",
  java_generic: "Java Runtime",
  database_service: "Database Engine",
  generic: "Universal Egg Runtime",
};

interface GameDiagnosticsPanelProps {
  servers: ServerView[];
  initialServerIdentifier?: string | null;
  onRefreshServers?: () => Promise<void> | void;
}

function formatDiagnosticError(status: number, code?: string, rawErr?: string): string {
  const c = (code || "").toUpperCase();
  if (status === 429 || c === "RATE_LIMITED") {
    return "Too many diagnostic or auto-fix requests. Please wait a minute before trying again.";
  }
  if (c === "ACCOUNT_BANNED") {
    return "Your account is currently restricted from running server diagnostics or repairs.";
  }
  if (c === "SERVER_SUSPENDED") {
    return "This server is suspended. Renew or unsuspend it before running automated repairs.";
  }
  if (c === "PANEL_ACCOUNT_NOT_LINKED") {
    return "Your Game Panel account is not linked yet. Open Panel Credentials to sync your account first.";
  }
  if (status === 403 || c === "SERVER_FORBIDDEN") {
    return "You do not have permission to access diagnostics for this server.";
  }
  if (status === 401 || c === "UNAUTHENTICATED") {
    return "Your session expired. Sign in again to run server diagnostics.";
  }
  if (c === "INVALID_FIX_ACTION" || c === "INVALID_REQUEST") {
    return "Invalid diagnostic request. Refresh the page and try again.";
  }
  const clean = (rawErr || "")
    .replace(/^[A-Z0-9_]+:\s*/i, "")
    .replace(/https?:\/\/\S+/gi, "[panel]")
    .trim();
  if (!clean || /pterodactyl|http\s*401|unauthenticated|sudo\s+/i.test(clean)) {
    return "Service status syncing — please refresh shortly.";
  }
  return clean;
}

export function GameDiagnosticsPanel({
  servers,
  initialServerIdentifier,
  onRefreshServers,
}: GameDiagnosticsPanelProps) {
  const [selectedIdentifier, setSelectedIdentifier] = useState<string>(
    initialServerIdentifier || servers[0]?.identifier || "",
  );
  const [scanning, setScanning] = useState(false);
  const [fixingAction, setFixingAction] = useState<GameFixAction | null>(null);
  const [report, setReport] = useState<GameDiagnosticReport | null>(null);
  const [fixSteps, setFixSteps] = useState<GameAutoFixStepResult[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    if (initialServerIdentifier && servers.some((s) => s.identifier === initialServerIdentifier)) {
      setSelectedIdentifier(initialServerIdentifier);
      return;
    }
    if (!selectedIdentifier && servers[0]?.identifier) {
      setSelectedIdentifier(servers[0].identifier);
    }
  }, [initialServerIdentifier, servers, selectedIdentifier]);

  const activeServer =
    servers.find((s) => s.identifier === selectedIdentifier) ?? servers[0] ?? null;

  const runDiagnosis = async (target: ServerView | null = activeServer) => {
    if (!target) return;
    setScanning(true);
    setErrorMsg(null);
    setFixSteps([]);
    try {
      const res = await fetch("/api/game/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "diagnose",
          serverId: target.id,
          identifier: target.identifier,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | GameDiagnosticReport
        | { ok?: false; error?: string; code?: string }
        | null;
      if (!res.ok || !json || !json.ok) {
        const msg = formatDiagnosticError(
          res.status,
          json && "code" in json ? json.code : undefined,
          json && "error" in json ? json.error : undefined,
        );
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }
      setReport(json);
      if (json.issues.length === 0) {
        toast.success(`${target.name} passed all SparrowX Game health checks!`);
      } else {
        toast.info(
          `Found ${json.issues.length} issue(s) on ${target.name} (${json.autoFixableCount} auto-fixable).`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error running diagnostic scan.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setScanning(false);
    }
  };

  const runAutoFix = async (fixAction: GameFixAction) => {
    if (!activeServer) return;
    setFixingAction(fixAction);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/game/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "autofix",
          serverId: activeServer.id,
          identifier: activeServer.identifier,
          fixAction,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | GameAutoFixResult
        | { ok?: false; error?: string; code?: string }
        | null;
      if (!res.ok || !json) {
        const msg = formatDiagnosticError(
          res.status,
          json && "code" in json ? json.code : undefined,
          json && "error" in json ? json.error : undefined,
        );
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }
      if ("steps" in json && Array.isArray(json.steps)) {
        setFixSteps(json.steps);
      }
      if ("report" in json && json.report) {
        setReport(json.report);
      }
      if (json.ok) {
        toast.success("SparrowX Auto-Fix completed!", {
          description: "Applied automated repairs and re-scanned your game server.",
        });
      } else {
        toast.warning("Auto-Fix finished with partial steps — review the repair log below.");
      }
      if (onRefreshServers) await onRefreshServers();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error executing auto-fix.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setFixingAction(null);
    }
  };

  const rowiePose: RowiePose = fixingAction
    ? "building"
    : scanning
      ? "analyzing"
      : report
        ? report.issues.length === 0
          ? "victory"
          : "error"
        : "analyzing";

  return (
    <section
      id="game-diagnostics-panel"
      aria-label="SparrowX Game Diagnostics and Auto-Fix"
      className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-6 space-y-5 sm:space-y-6 min-w-0"
    >
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-4 min-w-0">
          <div className="hidden sm:block shrink-0 -my-2">
            <RowieMascot3D pose={rowiePose} size="md" />
          </div>
          <div className="space-y-1 min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-400">
              Game Auto-Heal · All 321+ Eggs
            </p>
            <h2 className="font-display text-lg sm:text-xl font-bold text-foreground">
              Diagnostics &amp; Master Auto-Fix
            </h2>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Detects why any game or app egg fails to start — missing JARs or dependencies, EULA, wrong Java version, port conflicts, OOM, full disk, or corrupt runtimes — and automatically imports missing upstream files &amp; repairs your server in one click.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center w-full lg:w-auto">
          {servers.length > 0 && (
            <select
              aria-label="Select game server to diagnose"
              value={activeServer?.identifier ?? ""}
              onChange={(e) => {
                setSelectedIdentifier(e.target.value);
                setReport(null);
                setFixSteps([]);
                setErrorMsg(null);
              }}
              className="h-11 sm:h-9 w-full sm:w-auto sm:max-w-xs min-w-0 rounded-xl border border-white/[0.1] bg-[#0A0A0A] px-3 text-xs font-medium text-white focus:outline-none focus:border-white/30"
            >
              {servers.map((srv) => (
                <option key={srv.identifier} value={srv.identifier}>
                  {srv.name} ({srv.eggName || srv.service || "Server"})
                </option>
              ))}
            </select>
          )}
          <Button
            type="button"
            variant="ivory"
            size="sm"
            disabled={!activeServer || scanning || Boolean(fixingAction)}
            onClick={() => void runDiagnosis()}
            className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-xl"
          >
            {scanning ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Activity className="size-3.5" />
            )}
            <span>{scanning ? "Scanning Server…" : "Run Diagnostic Scan"}</span>
          </Button>
        </div>
      </div>

      {servers.length === 0 && (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#0A0A0A] p-6 text-center text-xs text-zinc-400">
          Deploy a game server first to run live diagnostics and one-click auto-repair across all 321+ eggs.
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/35 bg-[#0A0505] p-4 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="size-4 shrink-0 mt-0.5 text-rose-400" />
          <span className="break-words">{errorMsg}</span>
        </div>
      )}

      {report && !report.clientApiConfigured && (
        <div
          role="status"
          className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3 text-xs text-zinc-300"
        >
          Live log inspection and automated file repair are temporarily unavailable.
        </div>
      )}

      {report && (
        <div className="space-y-5 min-w-0">
          {/* Health Score + Live Resource Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
            <div className="col-span-2 lg:col-span-1 min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 sm:p-3.5">
              <div className="text-[10px] font-mono uppercase text-zinc-500">Health Score</div>
              <div
                className={`mt-1 font-display text-2xl font-bold tabular-nums ${
                  report.healthScore >= 85
                    ? "text-emerald-300"
                    : report.healthScore >= 50
                      ? "text-amber-300"
                      : "text-rose-300"
                }`}
              >
                {report.healthScore} / 100
              </div>
              <div className="text-[11px] font-mono text-zinc-400 truncate">
                {EGG_FAMILY_LABELS[report.eggFamily]}
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 sm:p-3.5">
              <div className="text-[10px] font-mono uppercase text-zinc-500">Runtime Status</div>
              <div className="mt-1 text-sm font-bold uppercase text-white truncate">{report.status}</div>
              <div className="text-[11px] font-mono text-zinc-400 truncate">
                {report.eggName}
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 sm:p-3.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-zinc-500">
                <span>CPU</span>
                <Cpu className="size-3 text-zinc-400" />
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold text-white tabular-nums truncate">
                {report.telemetry.cpuPct !== null
                  ? `${report.telemetry.cpuPct}% / ${report.telemetry.cpuLimit}%`
                  : `— / ${report.telemetry.cpuLimit}%`}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">Live container CPU</div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 sm:p-3.5">
              <div className="text-[10px] font-mono uppercase text-zinc-500">Memory</div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold text-white tabular-nums truncate">
                {report.telemetry.ramUsedMb !== null
                  ? `${report.telemetry.ramUsedMb} / ${report.telemetry.ramLimitMb} MB`
                  : `— / ${report.telemetry.ramLimitMb} MB`}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">Heap &amp; process RAM</div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 sm:p-3.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-zinc-500">
                <span>Disk</span>
                <HardDrive className="size-3 text-zinc-400" />
              </div>
              <div className="mt-1 font-mono text-xs sm:text-sm font-bold text-white tabular-nums truncate">
                {report.telemetry.diskUsedMb !== null
                  ? `${report.telemetry.diskUsedMb} / ${report.telemetry.diskLimitMb} MB`
                  : `— / ${report.telemetry.diskLimitMb} MB`}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">NVMe volume usage</div>
            </div>
          </div>

          {/* Master Auto-Fix Banner when issues exist */}
          {report.issues.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/30 bg-[#050A07] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <CheckCircle2 className="size-5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">
                    All Checks Passed — No Errors Detected
                  </div>
                  <p className="text-xs text-emerald-200/80">
                    {report.serverName} ({report.eggName}) is healthy with clean startup variables, storage, and runtime files.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void runDiagnosis()}
                className="min-h-[44px] sm:min-h-0 w-full sm:w-auto shrink-0 rounded-xl"
              >
                <RefreshCw className="size-3.5" /> Re-Scan
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {report.autoFixableCount > 0 && (
                <div className="rounded-xl border border-white/[0.12] bg-[#0A0A0A] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-sm font-bold text-white">
                      {report.issues.length} Issue(s) Detected — Auto-Fix Ready ({report.autoFixableCount} automatic)
                    </div>
                    <p className="text-xs text-zinc-400">
                      Would you like SparrowX to automatically fix all detected errors, import any missing upstream runtime files from the internet, and start your server?
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ivory"
                    size="sm"
                    disabled={Boolean(fixingAction) || scanning}
                    onClick={() => void runAutoFix("fix_all")}
                    className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-xl shrink-0"
                  >
                    {fixingAction === "fix_all" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Wrench className="size-3.5" />
                    )}
                    <span>
                      {fixingAction === "fix_all"
                        ? "Running Master Auto-Fix…"
                        : "Yes, Auto-Fix All & Boot Server"}
                    </span>
                  </Button>
                </div>
              )}

              {/* Detected Issues List */}
              <div className="space-y-2.5">
                {report.issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0 ${
                      issue.severity === "critical"
                        ? "border-rose-500/35 bg-rose-500/[0.06]"
                        : issue.severity === "warning"
                          ? "border-amber-500/35 bg-amber-500/[0.06]"
                          : "border-sky-500/30 bg-sky-500/[0.05]"
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldAlert
                          className={`size-4 shrink-0 ${
                            issue.severity === "critical"
                              ? "text-rose-400"
                              : issue.severity === "warning"
                                ? "text-amber-300"
                                : "text-sky-300"
                          }`}
                        />
                        <span className="text-sm font-semibold text-white">{issue.title}</span>
                        <span className="rounded-md border border-white/[0.1] bg-black px-2 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                          {issue.code}
                        </span>
                        {issue.importsFromInternet && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                            <CloudDownload className="size-2.5" />
                            Auto-Import from Internet
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed break-words">{issue.detail}</p>
                      {issue.evidence && (
                        <code className="block max-w-full overflow-x-auto break-all whitespace-pre-wrap rounded bg-black/50 border border-white/10 px-2 py-1 font-mono text-[11px] text-zinc-400">
                          {issue.evidence}
                        </code>
                      )}
                    </div>

                    {issue.autoFixable && issue.fixAction && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(fixingAction) || scanning}
                        onClick={() => void runAutoFix(issue.fixAction!)}
                        className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-xl shrink-0 border border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                      >
                        {fixingAction === issue.fixAction ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Wrench className="size-3.5" />
                        )}
                        <span>{issue.fixLabel || "Auto-Fix"}</span>
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Auto-Fix Execution Audit Log */}
          {fixSteps.length > 0 && (
            <div className="spx-terminal-dark rounded-xl border border-white/[0.08] bg-[#000000] p-4 space-y-2 min-w-0">
              <div className="text-xs font-mono font-semibold uppercase tracking-wider text-emerald-300">
                SparrowX Auto-Fix Execution Log
              </div>
              <div className="space-y-1.5 text-xs font-mono">
                {fixSteps.map((step, idx) => (
                  <div
                    key={`${step.action}-${idx}`}
                    className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-2 rounded-lg bg-[#0A0A0A] px-3 py-2 min-w-0"
                  >
                    <span
                      className={`shrink-0 uppercase font-bold ${
                        step.status === "fixed"
                          ? "text-emerald-400"
                          : step.status === "skipped"
                            ? "text-amber-300"
                            : "text-rose-400"
                      }`}
                    >
                      [{step.status}]
                    </span>
                    <span className="text-zinc-200 break-words min-w-0">{step.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional Live Latest Log Viewer */}
          {report.logExcerpt && (
            <div className="rounded-xl border border-white/[0.08] bg-[#000000] overflow-hidden min-w-0">
              <button
                type="button"
                onClick={() => setShowLog((s) => !s)}
                className="min-h-[44px] w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-mono text-zinc-300 hover:bg-white/[0.03] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Terminal className="size-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">Live Server Crash / Console Log Excerpt</span>
                </span>
                <span className="shrink-0 text-zinc-500">{showLog ? "Hide" : "Inspect"}</span>
              </button>
              {showLog && (
                <pre className="spx-terminal-dark max-w-full border-t border-white/[0.08] bg-[#000000] p-3 sm:p-4 text-[11px] font-mono text-zinc-300 overflow-x-auto whitespace-pre-wrap break-words sm:whitespace-pre max-h-64 leading-relaxed">
                  {report.logExcerpt}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
