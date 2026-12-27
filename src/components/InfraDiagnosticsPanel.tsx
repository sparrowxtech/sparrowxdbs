import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  Monitor,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Wifi,
  Wrench,
} from "lucide-react";
import { RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import type { ManagedInfraServer } from "@/lib/server/proxmox.server";
import type {
  InfraAutoFixResult,
  InfraAutoFixStepResult,
  InfraDiagnosticReport,
  InfraFixAction,
  InfraWorkloadMode,
} from "@/lib/server/infra-autofix.server";

const WORKLOAD_LABELS: Record<InfraWorkloadMode, string> = {
  windows_rdp: "Windows RDP",
  linux_rdp: "Linux Desktop RDP",
  linux_vps_vds: "Linux VPS / VDS",
};

interface InfraDiagnosticsPanelProps {
  server: ManagedInfraServer;
  onServerRecovered?: () => Promise<void> | void;
}

export function InfraDiagnosticsPanel({
  server,
  onServerRecovered,
}: InfraDiagnosticsPanelProps) {
  const isLikelyRdp = /windows|win|rdp|desktop/i.test(server.os);
  const [includeRdpCheck, setIncludeRdpCheck] = useState<boolean>(isLikelyRdp);
  const [scanning, setScanning] = useState(false);
  const [fixingAction, setFixingAction] = useState<InfraFixAction | null>(null);
  const [report, setReport] = useState<InfraDiagnosticReport | null>(null);
  const [fixSteps, setFixSteps] = useState<InfraAutoFixStepResult[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setIncludeRdpCheck(/windows|win|rdp|desktop/i.test(server.os));
    setReport(null);
    setFixSteps([]);
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [server.id, server.os]);

  const runScan = async () => {
    setScanning(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setFixSteps([]);
    try {
      const res = await fetch("/api/infra/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "diagnose",
          serverId: server.id,
          includeRdpCheck,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | InfraDiagnosticReport
        | { ok?: false; error?: string }
        | null;
      if (!res.ok || !json || !json.ok) {
        setErrorMsg((json && "error" in json && json.error) || `Scan failed (HTTP ${res.status})`);
        return;
      }
      setReport(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error running diagnostic scan.");
    } finally {
      setScanning(false);
    }
  };

  const runAutoFix = async (fixAction: InfraFixAction) => {
    setFixingAction(fixAction);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/infra/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "autofix",
          serverId: server.id,
          fixAction,
          includeRdpCheck,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | InfraAutoFixResult
        | { ok?: false; error?: string }
        | null;
      if (!res.ok || !json) {
        setErrorMsg((json && "error" in json && json.error) || `Auto-fix failed (HTTP ${res.status})`);
        return;
      }
      if ("steps" in json && Array.isArray(json.steps)) {
        setFixSteps(json.steps);
        const fixedCount = json.steps.filter((s) => s.status === "fixed").length;
        if (fixedCount > 0) {
          setSuccessMsg(
            `Auto-fix completed: ${fixedCount} remediation step${fixedCount === 1 ? "" : "s"} applied.`,
          );
        }
      }
      if ("report" in json && json.report) {
        setReport(json.report);
      }
      if (onServerRecovered) await onServerRecovered();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error executing auto-fix.");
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
    <div className="min-w-0 space-y-5">
      {/* Header Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4 min-w-0">
          <div className="hidden sm:block shrink-0 -my-2">
            <RowieMascot3D pose={rowiePose} size="md" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <h2 className="text-lg font-bold text-white">
              Server Diagnostics &amp; Auto-Fix
            </h2>
            <p className="text-xs text-zinc-400 max-w-2xl break-words">
              Probes live compute state, stuck locks, CPU/RAM/disk pressure, SSH ({server.sshPort || 22}), RDP (3389), DNS/network stack, and Guest Agent for <strong className="text-zinc-200">{server.name}</strong> ({server.ipv4}) — and auto-repairs failures in one click.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 shrink-0">
          <label className="inline-flex min-h-[44px] items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={includeRdpCheck}
              onChange={(e) => setIncludeRdpCheck(e.target.checked)}
              className="size-4 rounded border-white/20 bg-black accent-sky-400"
            />
            <span>Check RDP (3389)</span>
          </label>
          <button
            type="button"
            disabled={scanning || Boolean(fixingAction)}
            onClick={() => void runAutoFix("optimize_low_latency")}
            className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-2 rounded-lg border border-emerald-400/35 bg-emerald-500/12 hover:bg-emerald-500/22 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-emerald-200 cursor-pointer transition-colors"
          >
            {fixingAction === "optimize_low_latency" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Wrench className="size-3.5" />
            )}
            <span>
              {fixingAction === "optimize_low_latency"
                ? "Tuning…"
                : "Optimize Low-Latency"}
            </span>
          </button>
          <button
            type="button"
            disabled={scanning || Boolean(fixingAction)}
            onClick={() => void runScan()}
            className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-2 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 px-4 py-2 text-xs font-bold text-black cursor-pointer transition-colors"
          >
            {scanning ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Activity className="size-3.5" />
            )}
            <span>{scanning ? "Scanning Instance…" : "Run Deep Diagnostic"}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="size-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && !errorMsg && (
        <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-emerald-200 flex items-start gap-2.5">
          <CheckCircle2 className="size-4 shrink-0 mt-0.5 text-emerald-400" />
          <span>{successMsg}</span>
        </div>
      )}

      {report && !report.configured && (
        <div
          role="status"
          className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3 text-xs text-zinc-300"
        >
          Live hardware diagnostics are currently unavailable for this node. Contact{" "}
          <a href="mailto:support@sparrowx.net" className="text-white underline underline-offset-2">
            support@sparrowx.net
          </a>{" "}
          if you need assistance.
        </div>
      )}

      {!report && !scanning && (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#050505] p-8 text-center space-y-2">
          <Wrench className="size-7 text-sky-400 mx-auto" />
          <div className="text-sm font-semibold text-white">
            Ready to inspect {server.name} ({server.category.toUpperCase()})
          </div>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            Click &ldquo;Run Deep Diagnostic&rdquo; to detect power freezes, SSH/RDP port lockouts, full disks, OOM crashes, broken DNS, or stuck locks and apply instant automated fixes.
          </p>
        </div>
      )}

      {report && (
        <div className="space-y-5">
          {/* Live Probe Grid */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#050505] p-3.5">
              <div className="text-[10px] font-mono uppercase text-zinc-400">Health Score</div>
              <div
                className={`mt-1 text-2xl font-bold tabular-nums ${
                  report.healthScore >= 85
                    ? "text-emerald-400"
                    : report.healthScore >= 50
                      ? "text-amber-300"
                      : "text-red-400"
                }`}
              >
                {report.healthScore} / 100
              </div>
              <div className="text-[11px] text-zinc-500 truncate">{WORKLOAD_LABELS[report.workloadMode]}</div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#050505] p-3.5">
              <div className="text-[10px] font-mono uppercase text-zinc-400">Power &amp; Lock</div>
              <div className="mt-1 text-sm font-bold uppercase text-white truncate">
                {report.probes.powerState}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {report.probes.lockState ? `Locked: ${report.probes.lockState}` : "No stale locks"}
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#050505] p-3.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-zinc-400">
                <span>SSH :{report.probes.sshPort}</span>
                <Terminal className="size-3 text-sky-400 shrink-0" />
              </div>
              <div
                className={`mt-1 text-sm font-bold ${
                  report.probes.sshReachable === true
                    ? "text-emerald-400"
                    : report.probes.sshReachable === false
                      ? "text-red-400"
                      : "text-zinc-400"
                }`}
              >
                {report.probes.sshReachable === true
                  ? "REACHABLE"
                  : report.probes.sshReachable === false
                    ? "UNREACHABLE"
                    : "SKIPPED"}
              </div>
              <div className="text-[11px] text-zinc-500">Live TCP probe</div>
            </div>

            <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#050505] p-3.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-zinc-400">
                <span>RDP :3389</span>
                <Monitor className="size-3 text-violet-400 shrink-0" />
              </div>
              <div
                className={`mt-1 text-sm font-bold ${
                  report.probes.rdpReachable === true
                    ? "text-emerald-400"
                    : report.probes.rdpReachable === false
                      ? "text-red-400"
                      : "text-zinc-400"
                }`}
              >
                {report.probes.rdpReachable === true
                  ? "REACHABLE"
                  : report.probes.rdpReachable === false
                    ? "UNREACHABLE"
                    : "NOT CHECKED"}
              </div>
              <div className="text-[11px] text-zinc-500">Windows / XRDP</div>
            </div>

            <div className="min-w-0 min-[360px]:col-span-2 lg:col-span-1 rounded-xl border border-white/[0.08] bg-[#050505] p-3.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-zinc-400">
                <span>Guest Agent</span>
                <Wifi className="size-3 text-emerald-400 shrink-0" />
              </div>
              <div
                className={`mt-1 text-sm font-bold ${
                  report.probes.guestAgentOnline ? "text-emerald-400" : "text-amber-300"
                }`}
              >
                {report.probes.guestAgentOnline ? "ONLINE" : "OFFLINE"}
              </div>
              <div className="text-[11px] text-zinc-500 break-words">
                CPU {report.telemetry.cpuPct}% · RAM {report.telemetry.ramPct}% · Disk {report.telemetry.diskPct}%
              </div>
            </div>
          </div>

          {/* Resource Mini Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-zinc-400">
                <Cpu className="size-3.5 text-sky-400 shrink-0" /> CPU Load
              </span>
              <span className="text-white font-semibold">{report.telemetry.cpuPct}%</span>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-400">Memory</span>
              <span className="text-white font-semibold">
                {report.telemetry.ramUsedGb} / {report.telemetry.ramTotalGb} GB ({report.telemetry.ramPct}%)
              </span>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-zinc-400">
                <HardDrive className="size-3.5 text-amber-300 shrink-0" /> Root Disk
              </span>
              <span className="text-white font-semibold">{report.telemetry.diskPct}% used</span>
            </div>
          </div>

          {report.probes.lowLatency && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-white/[0.08] border border-white/[0.08] rounded-lg overflow-hidden text-xs font-mono tabular-nums">
              <div className="bg-[#0A0A0A] px-3.5 py-2.5 min-w-0">
                <div className="text-[10px] text-zinc-400 uppercase truncate">TCP Congestion</div>
                <div
                  className={`mt-0.5 font-semibold truncate ${
                    report.probes.lowLatency.congestionControl === "bbr"
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  {report.probes.lowLatency.congestionControl || "unknown"}
                </div>
              </div>
              <div className="bg-[#0A0A0A] px-3.5 py-2.5 min-w-0">
                <div className="text-[10px] text-zinc-400 uppercase truncate">Queue Disc</div>
                <div
                  className={`mt-0.5 font-semibold truncate ${
                    report.probes.lowLatency.qdisc === "fq"
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  {report.probes.lowLatency.qdisc || "unknown"}
                </div>
              </div>
              <div className="bg-[#0A0A0A] px-3.5 py-2.5 min-w-0">
                <div className="text-[10px] text-zinc-400 uppercase truncate">Idle Cwnd Keep</div>
                <div
                  className={`mt-0.5 font-semibold truncate ${
                    report.probes.lowLatency.slowStartAfterIdle === false
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  {report.probes.lowLatency.slowStartAfterIdle === false ? "on" : "off"}
                </div>
              </div>
              <div className="bg-[#0A0A0A] px-3.5 py-2.5 min-w-0">
                <div className="text-[10px] text-zinc-400 uppercase truncate">6h Auto-Maintain</div>
                <div
                  className={`mt-0.5 font-semibold truncate ${
                    report.probes.lowLatency.maintenanceTimerActive
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  {report.probes.lowLatency.maintenanceTimerActive ? "active" : "inactive"}
                </div>
              </div>
            </div>
          )}

          {/* Healthy vs Auto-Fix Prompt */}
          {report.issues.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <CheckCircle2 className="size-5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">
                    Instance Healthy — All VPS / VDS / RDP Checks Passed
                  </div>
                  <p className="text-xs text-emerald-200/80">
                    Power, locks, network reachability, and OS resource pressure are all operating normally.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void runScan()}
                className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3.5 py-2 text-xs text-white cursor-pointer shrink-0"
              >
                <RefreshCw className="size-3.5" /> Re-Scan
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {report.autoFixableCount > 0 && (
                <div className="rounded-xl border border-sky-400/35 bg-sky-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-sm font-bold text-white">
                      {report.issues.length} Issue(s) Detected — Ready to Auto-Fix ({report.autoFixableCount} automatic)
                    </div>
                    <p className="text-xs text-sky-100/80">
                      Would you like SparrowX Infra Auto-Heal to clear locks, recover services (SSH/RDP/DNS), free disk/RAM pressure, and bring your instance back online automatically?
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(fixingAction) || scanning}
                    onClick={() => void runAutoFix("fix_all")}
                    className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 px-4 py-2 text-xs font-bold text-black cursor-pointer shrink-0"
                  >
                    {fixingAction === "fix_all" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Wrench className="size-3.5" />
                    )}
                    <span>
                      {fixingAction === "fix_all"
                        ? "Running Auto-Fix…"
                        : "Yes, Auto-Fix All & Recover"}
                    </span>
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                {report.issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                      issue.severity === "critical"
                        ? "border-red-500/35 bg-red-500/[0.06]"
                        : issue.severity === "warning"
                          ? "border-amber-500/35 bg-amber-500/[0.06]"
                          : "border-sky-400/30 bg-sky-500/[0.05]"
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldAlert
                          className={`size-4 shrink-0 ${
                            issue.severity === "critical"
                              ? "text-red-400"
                              : issue.severity === "warning"
                                ? "text-amber-300"
                                : "text-sky-300"
                          }`}
                        />
                        <span className="text-sm font-semibold text-white break-words">{issue.title}</span>
                        <span className="rounded-full border border-white/15 bg-black/40 px-2 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                          {issue.code}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed break-words">{issue.detail}</p>
                      {issue.evidence && (
                        <code className="inline-block max-w-full break-all rounded bg-black/50 border border-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                          {issue.evidence}
                        </code>
                      )}
                    </div>

                    {issue.autoFixable && issue.fixAction && (
                      <button
                        type="button"
                        disabled={Boolean(fixingAction) || scanning}
                        onClick={() => void runAutoFix(issue.fixAction!)}
                        className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-emerald-200 cursor-pointer shrink-0"
                      >
                        {fixingAction === issue.fixAction ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Wrench className="size-3.5" />
                        )}
                        <span>{issue.fixLabel || "Auto-Fix"}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Auto-Fix Execution Audit Log */}
          {fixSteps.length > 0 && (
            <div className="rounded-xl border border-white/[0.08] bg-black p-4 space-y-2">
              <div className="text-xs font-mono font-semibold uppercase tracking-wider text-emerald-300">
                SparrowX Infra Auto-Fix Execution Log
              </div>
              <div className="space-y-1.5 text-xs font-mono">
                {fixSteps.map((step, idx) => (
                  <div
                    key={`${step.action}-${idx}`}
                    className="flex flex-wrap sm:flex-nowrap items-start gap-2 rounded-lg border border-white/[0.05] bg-[#0A0A0A] px-3 py-2"
                  >
                    <span
                      className={`shrink-0 uppercase font-bold ${
                        step.status === "fixed"
                          ? "text-emerald-400"
                          : step.status === "skipped"
                            ? "text-amber-300"
                            : "text-red-400"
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
        </div>
      )}
    </div>
  );
}
