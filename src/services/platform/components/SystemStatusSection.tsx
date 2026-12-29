import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Clock,
  Copy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  runSystemHealthProbe,
  type SystemOverallHealth,
  type SubsystemStatus,
} from "@/services/platform/lib/system-health";

interface SystemStatusSectionProps {
  onNavigateToDocs?: (code: string) => void;
  showToast: (msg: string, type?: "success" | "error" | "info" | "cooking") => void;
}

type StatusFilter = "all" | "operational" | "issues";

export function SystemStatusSection({ showToast }: SystemStatusSectionProps) {
  const [healthData, setHealthData] = useState<SystemOverallHealth | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const lastStatusRef = useRef<SubsystemStatus | null>(null);

  const executeProbe = async (manual = false) => {
    setIsProbing(true);
    setProbeError(null);
    try {
      const data = await runSystemHealthProbe();
      const prevStatus = lastStatusRef.current;
      lastStatusRef.current = data.overallStatus;
      setHealthData(data);

      const impacted = data.subsystems
        .filter((s) => s.status !== "operational")
        .map((s) => `${s.name} (${s.status.replace("_", " ")})`);

      const statusWorsened =
        prevStatus !== null &&
        prevStatus === "operational" &&
        data.overallStatus !== "operational";

      if (manual) {
        if (data.overallStatus === "operational") {
          showToast(
            `System health probe passed — all ${data.operationalCount} subsystems operational`,
            "success",
          );
        } else if (data.overallStatus === "degraded") {
          showToast(
            `Degraded subsystems: ${impacted.join(", ") || "elevated latency detected"}`,
            "info",
          );
        } else {
          showToast(
            `Outage detected in: ${impacted.join(", ") || "one or more subsystems"}`,
            "error",
          );
        }
      } else if (statusWorsened) {
        showToast(
          `Health status changed — affected: ${impacted.join(", ") || data.overallStatus}`,
          "info",
        );
      }
    } catch {
      const message = "Health probe execution failed — check network connectivity and retry.";
      setProbeError(message);
      if (manual) {
        showToast("Health probe execution failed — check network connectivity", "error");
      }
    } finally {
      setIsProbing(false);
    }
  };

  useEffect(() => {
    void executeProbe(false);
    const interval = setInterval(() => {
      void executeProbe(false);
    }, 45000);
    return () => clearInterval(interval);
  }, []);

  const filteredSubsystems = useMemo(() => {
    if (!healthData) return [];
    if (statusFilter === "operational") {
      return healthData.subsystems.filter((s) => s.status === "operational");
    }
    if (statusFilter === "issues") {
      return healthData.subsystems.filter((s) => s.status !== "operational");
    }
    return healthData.subsystems;
  }, [healthData, statusFilter]);

  const handleCopySummary = async () => {
    if (!healthData || typeof navigator === "undefined" || !navigator.clipboard) return;
    const summaryLines = [
      `SparrowX System Status — ${healthData.overallStatus.toUpperCase()} (${healthData.lastProbeTime})`,
      `Operational: ${healthData.operationalCount}/${healthData.subsystems.length}`,
      ...healthData.subsystems.map(
        (s) =>
          `- ${s.name}: ${s.status.replace("_", " ")} (${s.latencyMs !== undefined ? `${s.latencyMs}ms` : "N/A"}, ${s.uptimePct}% uptime)`,
      ),
    ];
    try {
      await navigator.clipboard.writeText(summaryLines.join("\n"));
      setCopiedSummary(true);
      showToast("System status summary copied to clipboard", "success");
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      showToast("Unable to access clipboard in this browser context", "info");
    }
  };

  const statusBadges: Record<
    SubsystemStatus,
    { label: string; color: string; icon: React.ReactNode }
  > = {
    operational: {
      label: "Operational",
      color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
      icon: <CheckCircle2 className="size-3.5 text-emerald-400" aria-hidden="true" />,
    },
    degraded: {
      label: "Degraded Performance",
      color: "bg-amber-500/20 text-amber-300 border-amber-500/30",
      icon: <AlertTriangle className="size-3.5 text-amber-400" aria-hidden="true" />,
    },
    partial_outage: {
      label: "Partial Outage",
      color: "bg-orange-500/20 text-orange-300 border-orange-500/30",
      icon: <AlertTriangle className="size-3.5 text-orange-400" aria-hidden="true" />,
    },
    major_outage: {
      label: "Major Outage",
      color: "bg-red-500/20 text-red-300 border-red-500/30",
      icon: <XCircle className="size-3.5 text-red-400" aria-hidden="true" />,
    },
    maintenance: {
      label: "Scheduled Maintenance",
      color: "bg-blue-500/20 text-blue-300 border-blue-500/30",
      icon: <Clock className="size-3.5 text-blue-400" aria-hidden="true" />,
    },
    unknown: {
      label: "Unknown State",
      color: "bg-white/10 text-zinc-300 border-white/10",
      icon: <Activity className="size-3.5 text-zinc-300" aria-hidden="true" />,
    },
  };

  const issueCount = healthData
    ? healthData.subsystems.filter((s) => s.status !== "operational").length
    : 0;

  return (
    <section
      aria-labelledby="system-status-heading"
      className="space-y-6 text-foreground font-sans animate-in fade-in-50 duration-200"
    >
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono">
            <span className="uppercase tracking-[0.16em] font-semibold text-emerald-400">
              Live Telemetry
            </span>
            <span className="text-zinc-500" aria-hidden="true">&middot;</span>
            <span className="text-zinc-400">Independent Probe Mesh</span>
          </div>
          <h2
            id="system-status-heading"
            className="text-xl sm:text-2xl font-extrabold tracking-tight mt-1 text-white"
          >
            System Status &amp; Subsystem Health
          </h2>
          <p className="text-xs sm:text-sm text-zinc-300 mt-0.5">
            Real-time verification of core SparrowX subsystems. Never displays &ldquo;Operational&rdquo;
            unless independent live probes actually pass.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {healthData && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleCopySummary()}
              className="h-9 px-3 text-xs font-semibold gap-1.5"
            >
              {copiedSummary ? (
                <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              <span>{copiedSummary ? "Copied Report" : "Copy Report"}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={isProbing}
            onClick={() => void executeProbe(true)}
            className="h-9 px-3.5 text-xs font-semibold gap-1.5"
          >
            <RefreshCw
              className={`size-3.5 ${isProbing ? "animate-spin text-primary" : ""}`}
              aria-hidden="true"
            />
            <span>{isProbing ? "Probing Mesh..." : "Run Live System Probe"}</span>
          </Button>
        </div>
      </div>

      {/* Initial Loading Skeleton State */}
      {!healthData && isProbing && (
        <div role="status" aria-live="polite" className="space-y-4">
          <span className="sr-only">Running initial system health probes...</span>
          <div className="h-24 rounded-2xl border border-white/10 bg-white/[0.03] animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-32 rounded-2xl border border-white/10 bg-white/[0.02] animate-pulse"
              />
            ))}
          </div>
        </div>
      )}

      {/* Initial Probe Error / Retry State */}
      {!healthData && !isProbing && probeError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-500/35 bg-red-950/20 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <XCircle className="size-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-white">Unable to complete live probe</p>
              <p className="text-xs text-zinc-300 mt-0.5">{probeError}</p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void executeProbe(true)}
            className="h-9 px-4 text-xs font-semibold gap-1.5 shrink-0"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry Probe</span>
          </Button>
        </div>
      )}

      {/* Overall Health Card */}
      {healthData && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-2xl border p-6 backdrop-blur-xl transition-all ${
            healthData.overallStatus === "operational"
              ? "border-emerald-500/30 bg-emerald-950/20"
              : healthData.overallStatus === "degraded"
                ? "border-amber-500/30 bg-amber-950/20"
                : "border-red-500/30 bg-red-950/20"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className={`grid size-10 place-items-center rounded-xl border shrink-0 ${
                  healthData.overallStatus === "operational"
                    ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
                    : healthData.overallStatus === "degraded"
                      ? "bg-amber-500/20 border-amber-500/40 text-amber-400"
                      : "bg-red-500/20 border-red-500/40 text-red-400"
                }`}
              >
                <Activity className="size-5 animate-pulse" aria-hidden="true" />
              </div>
              <div>
                <div className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                  <span>
                    {healthData.overallStatus === "operational"
                      ? "All Core Subsystems Are Fully Operational"
                      : healthData.overallStatus === "degraded"
                        ? "Elevated Latency or Partial Service Degradation"
                        : "Active Service Outage Detected"}
                  </span>
                </div>
                <div className="text-xs text-zinc-300 font-mono mt-0.5 tabular-nums">
                  Last verified at {healthData.lastProbeTime} &bull; {healthData.subsystems.length}/
                  {healthData.subsystems.length} Subsystems Probed
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
              <span className="px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                {healthData.operationalCount} Operational
              </span>
              {healthData.degradedCount > 0 && (
                <span className="px-3 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold">
                  {healthData.degradedCount} Degraded
                </span>
              )}
              {healthData.outageCount > 0 && (
                <span className="px-3 py-1 rounded-lg bg-red-500/20 text-red-300 border border-red-500/30 font-bold">
                  {healthData.outageCount} Outage
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Status Filter Pills */}
      {healthData && (
        <div
          role="group"
          aria-label="Filter subsystems by health status"
          className="flex flex-wrap items-center gap-2 text-xs font-mono"
        >
          {(
            [
              { id: "all", label: `All (${healthData.subsystems.length})` },
              { id: "operational", label: `Operational (${healthData.operationalCount})` },
              { id: "issues", label: `Issues (${issueCount})` },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(tab.id)}
                className={`cursor-pointer rounded-md border px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]/70 ${
                  active
                    ? "border-white/25 bg-white/[0.08] text-white font-semibold"
                    : "border-white/10 bg-[#080A10] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Subsystem Grid */}
      {healthData && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredSubsystems.length > 0 ? (
            filteredSubsystems.map((sub) => {
              const badge = statusBadges[sub.status];
              return (
                <div
                  key={sub.id}
                  className="p-5 rounded-2xl border border-white/10 bg-card/70 backdrop-blur-xl space-y-3 hover:border-white/20 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-white">{sub.name}</div>
                      <div className="text-[10px] text-zinc-400 uppercase tracking-wide font-mono mt-0.5">
                        {sub.category}
                      </div>
                    </div>

                    <div
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold shrink-0 ${badge.color}`}
                    >
                      {badge.icon}
                      <span>{badge.label}</span>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-200 leading-relaxed font-sans">{sub.details}</p>

                  <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
                    <span>
                      Latency:{" "}
                      <strong className="text-white">
                        {sub.latencyMs !== undefined ? `${sub.latencyMs}ms` : "N/A"}
                      </strong>
                    </span>
                    <span>
                      Uptime: <strong className="text-emerald-400">{sub.uptimePct}%</strong>
                    </span>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="md:col-span-2 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-white">
                {statusFilter === "issues"
                  ? "No degraded or offline subsystems right now"
                  : "No subsystems match this filter"}
              </p>
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className="text-xs font-mono text-[#93B4FF] hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Show all subsystems
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
