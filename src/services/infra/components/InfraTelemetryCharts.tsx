import React, { useCallback, useEffect, useState } from "react";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";
import { Activity, HardDrive, Network, RefreshCw } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  InfraTelemetryPoint,
  InfraTelemetrySnapshot,
  ProvisioningLogEntry,
  ProvisioningState,
} from "@/services/infra/server/proxmox.server";

export type TelemetryTimeframe = "hour" | "day" | "week";

export interface ExtendedTelemetrySnapshot extends InfraTelemetrySnapshot {
  ipv4?: string | undefined;
  provisioningState?: ProvisioningState | undefined;
  provisioningProgressPct?: number | undefined;
  provisioningMessage?: string | undefined;
  provisioningLogs?: ProvisioningLogEntry[] | undefined;
  netInMbps?: number | undefined;
  netOutMbps?: number | undefined;
  diskReadMBps?: number | undefined;
  diskWriteMBps?: number | undefined;
}

interface InfraTelemetryChartsProps {
  serverId: string;
  serverStatus: string;
  ramTotalGb: number;
  onSnapshot?: (snapshot: ExtendedTelemetrySnapshot) => void;
}

const TIMEFRAME_OPTIONS: Array<{ id: TelemetryTimeframe; label: string }> = [
  { id: "hour", label: "1H" },
  { id: "day", label: "24H" },
  { id: "week", label: "7D" },
];

interface TooltipEntry {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
}

function TelemetryTooltip({
  active,
  payload,
  label,
  unit,
  ramTotalGb,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string;
  unit: string;
  ramTotalGb?: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-white/15 bg-[#0A0E17] px-3 py-2 text-xs shadow-xl tabular-nums">
      <div className="mb-1.5 font-mono text-[10px] text-zinc-400">{label}</div>
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const val = Number(entry.value ?? 0);
          const extraRam =
            entry.dataKey === "ramPct" && ramTotalGb
              ? ` (${((val / 100) * ramTotalGb).toFixed(1)} GB)`
              : "";
          return (
            <div key={idx} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <span
                  className="size-2 rounded-sm"
                  style={{ backgroundColor: entry.color || "#38BDF8" }}
                  aria-hidden="true"
                />
                <span>{entry.name}</span>
              </span>
              <span className="font-mono font-semibold text-white">
                {val.toFixed(unit === "%" ? 1 : 2)} {unit}
                {extraRam}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function InfraTelemetryCharts({
  serverId,
  serverStatus,
  ramTotalGb,
  onSnapshot,
}: InfraTelemetryChartsProps) {
  const [timeframe, setTimeframe] = useState<TelemetryTimeframe>("hour");
  const [points, setPoints] = useState<InfraTelemetryPoint[]>([]);
  const [current, setCurrent] = useState<ExtendedTelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [streamActive, setStreamActive] = useState<boolean>(false);

  const loadMetrics = useCallback(
    async (tf: TelemetryTimeframe, silent = false) => {
      if (!serverId) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await fetch(
          `/api/infra/servers/metrics?serverId=${encodeURIComponent(serverId)}&timeframe=${encodeURIComponent(tf)}`,
          { credentials: "include", cache: "no-store" },
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
          setErrorMsg(errJson?.error || `Telemetry unavailable (HTTP ${res.status}).`);
          return;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          current?: ExtendedTelemetrySnapshot | null;
          points?: InfraTelemetryPoint[];
        };
        if (json?.ok && Array.isArray(json.points)) {
          setErrorMsg(null);
          setPoints(json.points);
          if (json.current) {
            setCurrent(json.current);
            onSnapshot?.(json.current);
          }
        } else {
          setErrorMsg(json?.error || "Live metrics unavailable.");
        }
      } catch {
        setErrorMsg("Unable to reach telemetry endpoint.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [serverId, onSnapshot],
  );

  // Use real-time SSE stream for 1H timeframe; graceful fallback to polling on errors or 24H/7D
  useEffect(() => {
    if (!serverId) return;
    const canSse = timeframe === "hour" && typeof EventSource !== "undefined";
    if (!canSse) {
      setStreamActive(false);
      void loadMetrics(timeframe, false);
      return;
    }

    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;
    let failCount = 0;

    const connect = () => {
      if (closed) return;
      const url = `/api/infra/servers/metrics?serverId=${encodeURIComponent(serverId)}&timeframe=hour&stream=1`;
      es = new EventSource(url, { withCredentials: true });

      es.addEventListener("init", (ev) => {
        if (closed) return;
        try {
          const payload = JSON.parse((ev as MessageEvent<string>).data) as {
            ok?: boolean;
            points?: InfraTelemetryPoint[];
            current?: ExtendedTelemetrySnapshot | null;
          };
          failCount = 0;
          setStreamActive(true);
          setErrorMsg(null);
          setLoading(false);
          if (Array.isArray(payload.points)) setPoints(payload.points);
          if (payload.current) {
            setCurrent(payload.current);
            onSnapshot?.(payload.current);
          }
        } catch {
          // ignore malformed init frame
        }
      });

      es.addEventListener("tick", (ev) => {
        if (closed) return;
        try {
          const sample = JSON.parse((ev as MessageEvent<string>).data) as {
            ok?: boolean;
            ts: number;
            label: string;
            status: string;
            cpuPct: number;
            ramUsedGb: number;
            ramTotalGb: number;
            ramPct: number;
            diskUsedGb: number;
            diskTotalGb: number;
            diskPct: number;
            netInMbps: number;
            netOutMbps: number;
            netInTotalGb: number;
            netOutTotalGb: number;
            diskReadMBps: number;
            diskWriteMBps: number;
            uptimeSeconds: number;
            agentOnline: boolean;
            telemetryLive: boolean;
            ipv4?: string;
            provisioningState?: ProvisioningState;
            provisioningProgressPct?: number;
            provisioningMessage?: string;
            provisioningLogs?: ProvisioningLogEntry[];
            sampledAt: string;
          };
          if (!sample?.ok) return;
          setStreamActive(true);
          setErrorMsg(null);
          const nextSnap: ExtendedTelemetrySnapshot = {
            status: sample.status,
            cpuPct: sample.cpuPct,
            ramUsedGb: sample.ramUsedGb,
            ramTotalGb: sample.ramTotalGb,
            ramPct: sample.ramPct,
            diskUsedGb: sample.diskUsedGb,
            diskTotalGb: sample.diskTotalGb,
            diskPct: sample.diskPct,
            netInTotalGb: sample.netInTotalGb,
            netOutTotalGb: sample.netOutTotalGb,
            uptimeSeconds: sample.uptimeSeconds,
            agentOnline: sample.agentOnline,
            telemetryLive: sample.telemetryLive,
            sampledAt: sample.sampledAt,
            ipv4: sample.ipv4,
            provisioningState: sample.provisioningState,
            provisioningProgressPct: sample.provisioningProgressPct,
            provisioningMessage: sample.provisioningMessage,
            provisioningLogs: sample.provisioningLogs,
            netInMbps: sample.netInMbps,
            netOutMbps: sample.netOutMbps,
            diskReadMBps: sample.diskReadMBps,
            diskWriteMBps: sample.diskWriteMBps,
          };
          setCurrent(nextSnap);
          onSnapshot?.(nextSnap);
          setPoints((prev) => {
            const pt: InfraTelemetryPoint = {
              ts: sample.ts,
              label: sample.label,
              cpuPct: sample.cpuPct,
              ramUsedGb: sample.ramUsedGb,
              ramPct: sample.ramPct,
              netInMbps: sample.netInMbps,
              netOutMbps: sample.netOutMbps,
              diskReadMBps: sample.diskReadMBps,
              diskWriteMBps: sample.diskWriteMBps,
            };
            const merged = [...prev, pt];
            return merged.length > 120 ? merged.slice(merged.length - 120) : merged;
          });
        } catch {
          // ignore malformed tick frame
        }
      });

      es.addEventListener("reconnect", () => {
        es?.close();
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 250);
        }
      });

      es.onerror = () => {
        es?.close();
        if (closed) return;
        setStreamActive(false);
        failCount += 1;
        if (failCount <= 2) {
          reconnectTimer = window.setTimeout(connect, 2_000);
        } else {
          void loadMetrics("hour", true);
        }
      };
    };

    setLoading(true);
    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      es?.close();
      setStreamActive(false);
    };
  }, [serverId, timeframe, loadMetrics, onSnapshot]);

  useVisibilityAwareInterval(
    () => {
      void loadMetrics(timeframe, true);
    },
    timeframe === "hour" ? 6_000 : 15_000,
    { enabled: Boolean(serverId) && !(timeframe === "hour" && streamActive) },
  );

  const isLive = current?.telemetryLive ?? serverStatus === "running";
  const agentOnline = current?.agentOnline ?? false;
  const lastUpdated = current?.sampledAt
    ? new Date(current.sampledAt).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : null;

  return (
    <section
      aria-label="Live Hardware Telemetry"
      className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#0A0E16] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] overflow-hidden"
    >
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#070A10]/80 px-4 sm:px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span>Live Hardware Telemetry</span>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
              isLive
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-white/10 bg-white/[0.04] text-zinc-400"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${isLive ? (streamActive ? "bg-emerald-400 animate-pulse" : "bg-emerald-400") : "bg-zinc-500"}`}
              aria-hidden="true"
            />
            {isLive ? (streamActive ? "Live · 2.5s" : "Live") : "Offline"}
          </span>
          <span
            className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${
              agentOnline
                ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                : "border-amber-500/25 bg-amber-500/10 text-amber-300"
            }`}
          >
            {agentOnline ? "Guest Agent Online" : "Guest Agent Offline"}
          </span>
          {lastUpdated ? (
            <span className="hidden sm:inline font-mono text-[10px] text-zinc-500 tabular-nums">
              Updated {lastUpdated}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
          <div
            role="tablist"
            aria-label="Telemetry timeframe"
            className="inline-flex flex-1 sm:flex-initial rounded-lg border border-white/10 bg-[#070A10] p-0.5"
          >
            {TIMEFRAME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={timeframe === opt.id}
                onClick={() => setTimeframe(opt.id)}
                className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[34px] rounded-md px-3 py-1 font-mono text-xs sm:text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  timeframe === opt.id
                    ? "bg-white/12 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadMetrics(timeframe, true)}
            aria-label="Refresh telemetry graphs"
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#070A10] text-zinc-400 hover:text-white hover:border-white/20 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`size-4 sm:size-3.5 ${refreshing ? "animate-spin text-sky-400" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Charts Body */}
      {loading && points.length === 0 ? (
        <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="lg:col-span-2 h-56 rounded-lg bg-white/[0.03] animate-pulse" />
          <div className="h-44 rounded-lg bg-white/[0.03] animate-pulse" />
          <div className="h-44 rounded-lg bg-white/[0.03] animate-pulse" />
        </div>
      ) : points.length === 0 ? (
        <div className="px-4 sm:px-6 py-10 sm:py-12 text-center space-y-3">
          <div className="text-sm font-medium text-zinc-300">
            {errorMsg ? "Live telemetry unavailable" : "No telemetry samples yet"}
          </div>
          {errorMsg ? (
            <>
              <p className="text-xs text-rose-300 max-w-md mx-auto">{errorMsg}</p>
              <button
                type="button"
                onClick={() => void loadMetrics(timeframe, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-3 py-1.5 text-xs font-medium text-white cursor-pointer transition-colors"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </>
          ) : null}
        </div>
      ) : (
        <div className="p-3.5 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Primary Chart: CPU & Memory Utilization */}
          <div className="min-w-0 lg:col-span-2 rounded-lg border border-white/[0.06] bg-[#070A10] p-3.5 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-zinc-200">
                CPU &amp; Memory Utilization (%)
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-sky-300">
                  <span className="size-2 rounded-sm bg-sky-400" aria-hidden="true" />
                  CPU {current ? `${current.cpuPct.toFixed(1)}%` : "—"}
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <span className="size-2 rounded-sm bg-emerald-400" aria-hidden="true" />
                  RAM {current ? `${current.ramUsedGb} / ${current.ramTotalGb} GB (${current.ramPct}%)` : "—"}
                </span>
              </div>
            </div>
            <div className="h-52 sm:h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="spxCpuGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="spxRamGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} minTickGap={28} />
                  <YAxis width={36} domain={[0, 100]} stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<TelemetryTooltip unit="%" ramTotalGb={ramTotalGb} />} />
                  <Area
                    type="monotone"
                    dataKey="cpuPct"
                    name="CPU"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    fill="url(#spxCpuGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="ramPct"
                    name="Memory"
                    stroke="#10B981"
                    strokeWidth={2}
                    fill="url(#spxRamGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Network Throughput */}
          <div className="min-w-0 rounded-lg border border-white/[0.06] bg-[#070A10] p-3.5 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Network className="size-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                <span>Network Throughput (Mbps)</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10px] tabular-nums">
                <span className="text-cyan-300">
                  Rx {current ? `${current.netInTotalGb} GB` : "—"}
                </span>
                <span className="text-indigo-300">
                  Tx {current ? `${current.netOutTotalGb} GB` : "—"}
                </span>
              </div>
            </div>
            <div className="h-44 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="spxNetInGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22D3EE" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="#22D3EE" stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="spxNetOutGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#818CF8" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#818CF8" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} minTickGap={30} />
                  <YAxis width={36} stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} />
                  <Tooltip content={<TelemetryTooltip unit="Mbps" />} />
                  <Area
                    type="monotone"
                    dataKey="netInMbps"
                    name="Inbound"
                    stroke="#22D3EE"
                    strokeWidth={1.8}
                    fill="url(#spxNetInGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="netOutMbps"
                    name="Outbound"
                    stroke="#818CF8"
                    strokeWidth={1.8}
                    fill="url(#spxNetOutGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Disk I/O */}
          <div className="min-w-0 rounded-lg border border-white/[0.06] bg-[#070A10] p-3.5 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <HardDrive className="size-3.5 text-violet-400 shrink-0" aria-hidden="true" />
                <span>NVMe Disk I/O (MB/s)</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10px] tabular-nums">
                <span className="text-violet-300">Read</span>
                <span className="text-amber-300">Write</span>
              </div>
            </div>
            <div className="h-44 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="spxDiskReadGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#A78BFA" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="#A78BFA" stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="spxDiskWriteGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} minTickGap={30} />
                  <YAxis width={36} stroke="#71717A" fontSize={10} tickLine={false} axisLine={false} />
                  <Tooltip content={<TelemetryTooltip unit="MB/s" />} />
                  <Area
                    type="monotone"
                    dataKey="diskReadMBps"
                    name="Read"
                    stroke="#A78BFA"
                    strokeWidth={1.8}
                    fill="url(#spxDiskReadGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="diskWriteMBps"
                    name="Write"
                    stroke="#F59E0B"
                    strokeWidth={1.8}
                    fill="url(#spxDiskWriteGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
