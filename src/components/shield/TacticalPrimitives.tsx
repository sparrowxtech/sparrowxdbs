import React, { useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Highlight, themes, type Language } from "prism-react-renderer";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  Plus,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Terminal,
  WrapText,
  X,
} from "lucide-react";
import { Area, AreaChart } from "recharts";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// =============================================================================
// 1. SPOTLIGHT CARD — Obsidian Carbon Surface + Pointer-Tracking Silver Glow
// =============================================================================
export interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: "silver" | "emerald" | "amber" | "crimson";
}

const SPOTLIGHT_GLOW: Record<NonNullable<SpotlightCardProps["tone"]>, string> = {
  silver: "rgba(226, 232, 240, 0.08)",
  emerald: "rgba(16, 185, 129, 0.13)",
  amber: "rgba(245, 158, 11, 0.13)",
  crimson: "rgba(244, 63, 94, 0.16)",
};

export function SpotlightCard({
  tone = "silver",
  className,
  children,
  onMouseMove,
  onMouseLeave,
  ...rest
}: SpotlightCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setSpot({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        visible: true,
      });
    }
    onMouseMove?.(e);
  };

  const handleLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    setSpot((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    onMouseLeave?.(e);
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      className={cn(
        "spx-shield-card relative overflow-clip rounded-xl bg-[#090D15] border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_14px_36px_-18px_rgba(0,0,0,0.72)] transition-[border-color,background-color] duration-200 hover:border-white/[0.16]",
        className,
      )}
      {...rest}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-200"
        style={{
          opacity: spot.visible ? 1 : 0,
          background: `radial-gradient(280px circle at ${spot.x}px ${spot.y}px, ${SPOTLIGHT_GLOW[tone]}, transparent 70%)`,
        }}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}

// =============================================================================
// 2. KPI TELEMETRY CARD WITH 24-POINT RECHARTS SPARKLINE
// =============================================================================
export interface KpiSparklineCardProps {
  label: string;
  value: string | number;
  sublabel: string;
  badgeText?: string;
  tone?: "silver" | "emerald" | "amber" | "crimson";
  icon: React.ComponentType<{ className?: string }>;
  series: Array<{ t: number; v: number }>;
  pulseDot?: boolean;
}

const SPARKLINE_STROKE: Record<NonNullable<KpiSparklineCardProps["tone"]>, string> = {
  silver: "#CBD5E1",
  emerald: "#10B981",
  amber: "#F59E0B",
  crimson: "#F43F5E",
};

export function KpiSparklineCard({
  label,
  value,
  sublabel,
  badgeText,
  tone = "silver",
  icon: Icon,
  series,
  pulseDot = false,
}: KpiSparklineCardProps) {
  const gradId = useId().replace(/:/g, "");
  const stroke = SPARKLINE_STROKE[tone];
  const isZeroStandby =
    value === 0 ||
    value === "0" ||
    (typeof badgeText === "string" && /standby/i.test(badgeText));
  const numericValues = series.map((pt) => pt.v);
  const minVal = numericValues.length > 0 ? Math.min(...numericValues) : 0;
  const maxVal = numericValues.length > 0 ? Math.max(...numericValues) : 0;
  const isFlatSeries = maxVal - minVal < 0.001 || isZeroStandby;
  const chartData = isFlatSeries
    ? Array.from({ length: 12 }, (_, idx) => ({ t: idx, v: 1 }))
    : series;

  return (
    <SpotlightCard tone={tone} className="p-4 flex flex-col justify-between">
      {/* Tier 1: Label + Concise Status Pill */}
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 min-w-0 text-xs font-medium text-[#9AA5B8]">
          <Icon className="size-3.5 text-[#6E7B91] shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </span>
        {badgeText ? (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums",
              tone === "crimson"
                ? "border-[#F43F5E]/35 bg-[#F43F5E]/10 text-[#FDA4AF]"
                : tone === "amber"
                  ? "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]"
                  : tone === "emerald"
                    ? "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"
                    : "border-white/[0.1] bg-white/[0.04] text-[#CBD5E1]",
            )}
          >
            {pulseDot ? (
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full spx-soc-pulse",
                  tone === "crimson"
                    ? "bg-[#F43F5E]"
                    : tone === "amber"
                      ? "bg-[#F59E0B]"
                      : "bg-[#10B981]",
                )}
              />
            ) : null}
            <span>{badgeText}</span>
          </span>
        ) : null}
      </div>

      {/* Tier 2: Large Tabular Value + Calm Baseline / Micro-Sparkline */}
      <div className="mt-3 flex items-end justify-between gap-3">
        <div
          className={cn(
            "font-mono text-3xl leading-none font-semibold tracking-tight tabular-nums truncate",
            tone === "crimson"
              ? "text-[#F43F5E]"
              : tone === "emerald"
                ? "text-[#10B981]"
                : tone === "amber"
                  ? "text-[#F59E0B]"
                  : "text-[#F3F6FB]",
          )}
        >
          {value}
        </div>

        <div className="w-[88px] h-9 shrink-0 overflow-clip" aria-hidden="true">
          {isFlatSeries ? (
            <svg viewBox="0 0 88 36" className="w-full h-full block">
              {[18, 44, 70].map((x) => (
                <line
                  key={x}
                  x1={x}
                  y1={20}
                  x2={x}
                  y2={28}
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="1"
                />
              ))}
              <line
                x1="2"
                y1="24"
                x2="80"
                y2="24"
                stroke={stroke}
                strokeOpacity="0.45"
                strokeWidth="1.5"
                strokeDasharray={isZeroStandby ? "3 3" : undefined}
              />
              <circle cx="82" cy="24" r="2.75" fill={stroke} fillOpacity="0.85" />
            </svg>
          ) : (
            <AreaChart width={88} height={36} data={chartData} margin={{ top: 4, right: 3, left: 0, bottom: 2 }}>
              <defs>
                <linearGradient id={`kpi-grad-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={stroke} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={stroke} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area
                type="monotone"
                dataKey="v"
                stroke={stroke}
                strokeWidth={1.6}
                fill={`url(#kpi-grad-${gradId})`}
                isAnimationActive={false}
                dot={(props: { cx?: number; cy?: number; index?: number }) => {
                  if (props.index !== chartData.length - 1 || typeof props.cx !== "number" || typeof props.cy !== "number") {
                    return <g key={`empty-${props.index}`} />;
                  }
                  return (
                    <circle
                      key={`end-${props.index}`}
                      cx={props.cx}
                      cy={props.cy}
                      r={2.5}
                      fill={stroke}
                      stroke="#090D15"
                      strokeWidth={1}
                    />
                  );
                }}
              />
            </AreaChart>
          )}
        </div>
      </div>

      {/* Tier 3: Hairline Footer Hint */}
      <p className="mt-3 pt-2.5 border-t border-white/[0.06] text-[11px] text-[#9AA5B8] truncate">
        {sublabel}
      </p>
    </SpotlightCard>
  );
}

// =============================================================================
// 3. LIVING PERIMETER RADAR (60fps SVG Beam + Ripples + Telemetry Readouts)
// =============================================================================
export interface LivingPerimeterRadarProps {
  threatState: "calm" | "elevated" | "critical";
  assetCount: number;
  domainLabel?: string | undefined;
  latencyMs?: number | undefined;
  rulesArmed?: number | undefined;
  simulationActive?: boolean | undefined;
}

export function LivingPerimeterRadar({
  threatState,
  assetCount,
  domainLabel,
  latencyMs = 11,
  rulesArmed = 142,
  simulationActive = false,
}: LivingPerimeterRadarProps) {
  const prefersReducedMotion = useReducedMotion();
  const uid = useId().replace(/:/g, "");
  const [selectedBlipId, setSelectedBlipId] = useState<string>("bom");

  const isCritical = threatState === "critical";
  const isElevated = threatState === "elevated";
  const accentHex = isCritical ? "#F43F5E" : isElevated ? "#F59E0B" : "#10B981";
  const animateRadar = !prefersReducedMotion;

  const blips = [
    {
      id: "bom",
      cx: 152,
      cy: 76,
      label: "BOM-EDGE",
      region: "Mumbai Anycast",
      latency: `${latencyMs}ms`,
      tls: "TLS 1.3",
      alert: isCritical,
    },
    {
      id: "maa",
      cx: 68,
      cy: 138,
      label: "MAA-POP",
      region: "Chennai Edge",
      latency: `${Math.max(6, latencyMs - 2)}ms`,
      tls: "TLS 1.3",
      alert: false,
    },
    {
      id: "sin",
      cx: 158,
      cy: 150,
      label: "SIN-EDGE",
      region: "Singapore Core",
      latency: `${latencyMs + 14}ms`,
      tls: "TLS 1.3",
      alert: isElevated,
    },
    {
      id: "org",
      cx: 88,
      cy: 70,
      label: domainLabel ? domainLabel.slice(0, 12) : "ORIGIN",
      region: domainLabel ? "Protected Origin" : "Origin Standby",
      latency: `${latencyMs + 6}ms`,
      tls: "TLS 1.3",
      alert: isCritical,
    },
  ];

  const visibleBlips = domainLabel
    ? blips
    : blips.slice(0, Math.max(3, Math.min(4, assetCount + 3)));

  const activeBlip = visibleBlips.find((b) => b.id === selectedBlipId) ?? visibleBlips[0]!;

  return (
    <div className="spx-radar-grid spx-cockpit-frame relative w-full min-h-[300px] flex flex-col justify-between rounded-xl border border-white/[0.09] bg-[#060910] p-3.5 sm:p-4 overflow-clip">
      {/* Translucent Top Telemetry HUD + Animated 4-Bar Heartbeat Equalizer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07] font-mono text-[10px]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="inline-flex items-end gap-[2px] h-3 shrink-0"
          >
            {[0, 0.2, 0.4, 0.1].map((delay, i) => (
              <span
                key={i}
                className="spx-eq-bar w-[2px] h-full rounded-full"
                style={{
                  backgroundColor: accentHex,
                  animationDelay: `${delay}s`,
                }}
              />
            ))}
          </span>
          <span className="text-[#F3F6FB] font-semibold tracking-wide truncate">
            {simulationActive ? "SIMULATION DRILL · LIVE RADAR" : "AUTONOMOUS PERIMETER RADAR"}
          </span>
        </div>
        <div className="flex items-center gap-1.5 tabular-nums shrink-0">
          <span className="rounded-md border border-white/[0.09] bg-[#090D15]/90 px-2 py-0.5 text-[#9AA5B8]">
            LATENCY <strong className="text-[#F3F6FB]">{latencyMs}ms</strong>
          </span>
          <span className="hidden sm:inline-block rounded-md border border-white/[0.09] bg-[#090D15]/90 px-2 py-0.5 text-[#9AA5B8]">
            TLS <strong className="text-[#10B981]">1.3</strong>
          </span>
          <span className="hidden sm:inline-block rounded-md border border-white/[0.09] bg-[#090D15]/90 px-2 py-0.5 text-[#9AA5B8]">
            WAF <strong className="text-[#F3F6FB]">{rulesArmed}</strong>
          </span>
        </div>
      </div>

      {/* Main Centered Animated Radar Canvas */}
      <div className="relative mx-auto my-1.5 flex items-center justify-center w-full max-w-[228px] h-[228px]">
        <svg
          viewBox="0 0 240 240"
          role="img"
          aria-label={`Perimeter radar status: ${threatState}, monitoring ${assetCount} assets`}
          className="block w-full h-full select-none"
        >
          <defs>
            <radialGradient id={`radar-bg-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={accentHex} stopOpacity="0.18" />
              <stop offset="62%" stopColor={accentHex} stopOpacity="0.05" />
              <stop offset="100%" stopColor="#05080F" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`radar-beam-${uid}`} x1="50%" y1="50%" x2="100%" y2="20%">
              <stop offset="0%" stopColor={accentHex} stopOpacity="0.52" />
              <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
            </linearGradient>
          </defs>

          <circle cx="120" cy="120" r="102" fill={`url(#radar-bg-${uid})`} />

          {/* Outer Degree Ring Ticks */}
          {Array.from({ length: 24 }, (_, idx) => {
            const angle = (idx * 15 * Math.PI) / 180;
            const rOuter = 104;
            const rInner = idx % 3 === 0 ? 96 : 100;
            const x1 = 120 + Math.cos(angle) * rInner;
            const y1 = 120 + Math.sin(angle) * rInner;
            const x2 = 120 + Math.cos(angle) * rOuter;
            const y2 = 120 + Math.sin(angle) * rOuter;
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={idx % 6 === 0 ? "rgba(226,232,240,0.34)" : "rgba(226,232,240,0.12)"}
                strokeWidth={idx % 6 === 0 ? "1.2" : "0.8"}
              />
            );
          })}

          {/* Degree Labels */}
          <text x="120" y="11" textAnchor="middle" fill="rgba(154,165,184,0.68)" fontSize="7.5" fontFamily="JetBrains Mono, monospace">000°</text>
          <text x="228" y="123" textAnchor="middle" fill="rgba(154,165,184,0.68)" fontSize="7.5" fontFamily="JetBrains Mono, monospace">090°</text>
          <text x="120" y="235" textAnchor="middle" fill="rgba(154,165,184,0.68)" fontSize="7.5" fontFamily="JetBrains Mono, monospace">180°</text>
          <text x="12" y="123" textAnchor="middle" fill="rgba(154,165,184,0.68)" fontSize="7.5" fontFamily="JetBrains Mono, monospace">270°</text>

          {/* Concentric Distance Rings */}
          {[100, 74, 48, 24].map((r) => (
            <circle
              key={r}
              cx="120"
              cy="120"
              r={r}
              fill="none"
              stroke={r === 100 ? "rgba(226,232,240,0.16)" : "rgba(226,232,240,0.09)"}
              strokeWidth="1"
              strokeDasharray={r === 74 ? "2 4" : undefined}
            />
          ))}

          {/* Tactical Crosshairs */}
          <line x1="18" y1="120" x2="222" y2="120" stroke="rgba(226,232,240,0.08)" strokeWidth="1" />
          <line x1="120" y1="18" x2="120" y2="222" stroke="rgba(226,232,240,0.08)" strokeWidth="1" />

          {/* Rotating 60fps Sweep Beam */}
          <motion.g
            style={{ transformOrigin: "120px 120px" }}
            animate={animateRadar ? { rotate: 360 } : { rotate: 35 }}
            transition={
              animateRadar
                ? { repeat: Infinity, duration: isCritical ? 2.6 : 5.5, ease: "linear" }
                : { duration: 0.2 }
            }
          >
            <path
              d="M120,120 L120,20 A100,100 0 0,1 198,58 Z"
              fill={`url(#radar-beam-${uid})`}
            />
            <line
              x1="120"
              y1="120"
              x2="120"
              y2="20"
              stroke={accentHex}
              strokeWidth="1.5"
              strokeOpacity="0.95"
            />
          </motion.g>

          {/* Interactive Edge PoP & Active Domain Ping Blips */}
          {visibleBlips.map((b, idx) => {
            const blipColor = b.alert ? "#F43F5E" : "#10B981";
            const isSelected = activeBlip.id === b.id;
            return (
              <g
                key={b.id}
                transform="translate(10, 10)"
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${b.label} node (${b.region})`}
                onClick={() => setSelectedBlipId(b.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedBlipId(b.id);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                {animateRadar && (
                  <motion.circle
                    cx={b.cx}
                    cy={b.cy}
                    r={4}
                    fill="none"
                    stroke={blipColor}
                    strokeWidth="1"
                    initial={{ r: 3, opacity: 0.85 }}
                    animate={{ r: 14, opacity: 0 }}
                    transition={{
                      repeat: Infinity,
                      duration: b.alert ? 1.4 : 2.8,
                      delay: idx * 0.55,
                      ease: "easeOut",
                    }}
                  />
                )}
                {isSelected ? (
                  <circle
                    cx={b.cx}
                    cy={b.cy}
                    r="8.5"
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="1.25"
                    strokeDasharray="2.5 2"
                  />
                ) : null}
                <circle cx={b.cx} cy={b.cy} r={isSelected ? "4.2" : "3.2"} fill={isSelected ? "#38BDF8" : blipColor} />
                <text
                  x={b.cx + 8}
                  y={b.cy + 2.5}
                  fill={isSelected ? "#BAE6FD" : "rgba(243,246,251,0.82)"}
                  fontSize="7.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {b.label}
                </text>
              </g>
            );
          })}

          {/* Radar Core Anchor */}
          <circle cx="120" cy="120" r="4.2" fill={accentHex} />
          <circle cx="120" cy="120" r="9" fill="none" stroke={accentHex} strokeOpacity="0.48" />
        </svg>
      </div>

      {/* Selected Node Interactive Telemetry Bar */}
      <div
        data-testid="radar-selected-node"
        className="mb-2 rounded-lg border border-white/[0.08] bg-[#090D15]/95 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tabular-nums"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {visibleBlips.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={activeBlip.id === b.id}
              onClick={() => setSelectedBlipId(b.id)}
              className={cn(
                "rounded px-1.5 py-0.5 transition-colors cursor-pointer",
                activeBlip.id === b.id
                  ? "bg-[#38BDF8]/18 text-[#BAE6FD] border border-[#38BDF8]/40 font-semibold"
                  : "text-[#6E7B91] hover:text-[#E6EDF7] border border-transparent",
              )}
            >
              {b.label}
            </button>
          ))}
        </div>
        <span className="text-[#CBD5E1] truncate">
          <strong className="text-[#F3F6FB]">{activeBlip.label}</strong> · {activeBlip.region} ·{" "}
          <span className="text-[#10B981]">{activeBlip.latency}</span> · {activeBlip.tls} · {rulesArmed} WAF Rules
        </span>
      </div>

      {/* Bottom Corner Telemetry Micro-Strip */}
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.07] font-mono text-[10px] tabular-nums">
        <div>
          <span className="text-[#6E7B91] block">EDGE STATE</span>
          <span className="font-semibold" style={{ color: accentHex }}>
            {isCritical ? "MITIGATING" : isElevated ? "ELEVATED" : "ARMED"}
          </span>
        </div>
        <div className="text-center">
          <span className="text-[#6E7B91] block">ASSETS WATCHED</span>
          <span className="text-[#F3F6FB] font-semibold">{Math.max(assetCount, 1)} ACTIVE</span>
        </div>
        <div className="text-right">
          <span className="text-[#6E7B91] block">SSL / EDGE</span>
          <span className="text-[#10B981] font-semibold">TLSv1.3 OK</span>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// 4. KINETIC "SPARROWX SENSE" THREAT ENGINE (Plasma Ring + AI Triage Gauge)
// =============================================================================
export interface SparrowxSenseCoreProps {
  state: "calm" | "elevated" | "critical";
  activeCount: number;
  confidencePct: number;
  statusLabel: string;
  simulationActive?: boolean;
}

export function SparrowxSenseCore({
  state,
  activeCount,
  confidencePct,
  statusLabel,
  simulationActive = false,
}: SparrowxSenseCoreProps) {
  const prefersReducedMotion = useReducedMotion();
  const isCritical = state === "critical";
  const isElevated = state === "elevated";
  const color = isCritical ? "#F43F5E" : isElevated ? "#F59E0B" : "#10B981";
  const clampedConfidence = Math.max(0, Math.min(100, confidencePct));
  const gaugeRadius = 40;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc - (clampedConfidence / 100) * gaugeCirc;

  return (
    <div className="relative overflow-clip rounded-xl border border-white/[0.08] bg-[#060910] p-3.5 space-y-2.5">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          background: `radial-gradient(circle at 50% 42%, ${color}20 0%, transparent 64%)`,
        }}
      />

      <div className="relative flex items-center justify-between text-[11px] font-mono">
        <span className="inline-flex items-center gap-1.5 text-[#F3F6FB] font-semibold">
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full"
            style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
          />
          <span>SparrowX Sense</span>
        </span>
        <span className="text-[10px] text-[#6E7B91] tabular-nums">
          {simulationActive ? "DRILL MODE" : "THREAT ENGINE"}
        </span>
      </div>

      {/* Multi-layered Breathing Plasma Core + Circular AI Readiness Gauge */}
      <div className="relative mx-auto flex size-24 items-center justify-center">
        <svg viewBox="0 0 96 96" className="absolute inset-0 block w-full h-full -rotate-90" aria-hidden="true">
          <circle
            cx="48"
            cy="48"
            r={gaugeRadius}
            fill="none"
            stroke="rgba(226,232,240,0.09)"
            strokeWidth="2.5"
          />
          <motion.circle
            cx="48"
            cy="48"
            r={gaugeRadius}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={gaugeCirc}
            animate={{ strokeDashoffset: gaugeOffset }}
            transition={{ duration: 0.65, ease: "easeOut" }}
          />
        </svg>

        {/* Outer Orbital Plasma Ring */}
        <motion.div
          aria-hidden="true"
          className="absolute size-[70px] rounded-full border"
          style={{ borderColor: `${color}55` }}
          animate={
            prefersReducedMotion
              ? { scale: 1, opacity: 0.5 }
              : {
                  scale: isCritical ? [1, 1.1, 1] : [1, 1.05, 1],
                  opacity: isCritical ? [0.5, 0.95, 0.5] : [0.35, 0.65, 0.35],
                }
          }
          transition={{
            repeat: prefersReducedMotion ? 0 : Infinity,
            duration: isCritical ? 1.3 : 3.2,
            ease: "easeInOut",
          }}
        />

        {/* Specular Obsidian Core Sphere */}
        <motion.div
          aria-hidden="true"
          className="relative size-12 rounded-full border border-white/[0.16] shadow-[inset_-7px_-9px_16px_rgba(0,0,0,0.92),inset_5px_5px_12px_rgba(244,246,250,0.18)]"
          style={{
            background: `radial-gradient(circle at 32% 28%, #64748B 0%, #111622 48%, #05070B 82%, ${color} 100%)`,
          }}
          animate={
            prefersReducedMotion
              ? { scale: 1 }
              : { scale: isCritical ? [0.97, 1.04, 0.97] : [0.99, 1.02, 0.99] }
          }
          transition={{
            repeat: prefersReducedMotion ? 0 : Infinity,
            duration: isCritical ? 1.1 : 3.6,
            ease: "easeInOut",
          }}
        >
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 h-3.5 w-[70px] -translate-x-1/2 -translate-y-1/2 -rotate-12 rounded-[100%] border"
            style={{
              borderColor: `${color}CC`,
              boxShadow: `0 0 12px ${color}80`,
            }}
          />
        </motion.div>
      </div>

      <div className="relative grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.07] text-[11px] font-mono tabular-nums">
        <div>
          <span className="text-[10px] text-[#6E7B91] block">Threat posture</span>
          <span className="font-semibold" style={{ color }}>
            {statusLabel}
          </span>
        </div>
        <div className="text-right">
          <span className="text-[10px] text-[#6E7B91] block">AI readiness</span>
          <span className="text-[#F3F6FB] font-semibold">
            {clampedConfidence}% · {activeCount} active
          </span>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// 5. TACTICAL CODE FRAME (prism-react-renderer + Line Numbers + Wrap + Download)
// =============================================================================
export interface TacticalCodeFrameProps {
  code: string;
  language?: Language;
  filename: string;
  onDownload?: () => void;
  downloadLabel?: string;
  maxHeightClass?: string;
}

export function TacticalCodeFrame({
  code,
  language = "nginx",
  filename,
  onDownload,
  downloadLabel = "Download",
  maxHeightClass = "max-h-72",
}: TacticalCodeFrameProps) {
  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(`${filename} copied to clipboard`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Clipboard unavailable in this browser context.");
    }
  };

  return (
    <div className="spx-shield-card rounded-xl border border-white/[0.09] bg-[#060910] overflow-clip shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      {/* Terminal Frame Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-white/[0.08] bg-[#0D121D]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="size-2 rounded-full bg-white/[0.16]" />
            <span className="size-2 rounded-full bg-white/[0.16]" />
            <span className="size-2 rounded-full bg-white/[0.16]" />
          </div>
          <span
            className="rounded-md border border-white/[0.08] bg-[#060910] px-2 py-0.5 font-mono text-[11px] text-[#E6EDF7] truncate"
            translate="no"
          >
            {filename}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWrapLines((w) => !w)}
            aria-pressed={wrapLines}
            aria-label={wrapLines ? "Disable line wrapping" : "Enable line wrapping"}
            className={cn(
              "inline-flex min-h-[28px] items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-mono transition-colors cursor-pointer",
              wrapLines
                ? "border-white/[0.18] bg-white/[0.08] text-[#F3F6FB]"
                : "border-white/[0.08] bg-transparent text-[#9AA5B8] hover:text-[#F3F6FB]",
            )}
          >
            <WrapText className="size-3" aria-hidden="true" />
            <span className="hidden sm:inline">Wrap</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-2.5 py-1 text-[11px] font-medium text-[#F3F6FB] transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="size-3 text-[#10B981]" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy Config"}</span>
          </button>

          {onDownload ? (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-[#10B981]/35 bg-[#10B981]/12 hover:bg-[#10B981]/20 px-2.5 py-1 text-[11px] font-medium text-[#6EE7B7] transition-colors cursor-pointer"
            >
              <Download className="size-3" aria-hidden="true" />
              <span>{downloadLabel}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Syntax-Highlighted Code Body */}
      <div className={cn("spx-shield-scroll overflow-y-auto overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed", maxHeightClass)}>
        <Highlight theme={themes.nightOwl} code={code.trimEnd()} language={language}>
          {({ tokens, getLineProps, getTokenProps }) => (
            <pre className="m-0 bg-transparent p-0 font-mono text-[11px]">
              {tokens.map((line, i) => (
                <div
                  key={i}
                  {...getLineProps({ line })}
                  className={cn(
                    "flex gap-3.5 px-1 rounded hover:bg-white/[0.03]",
                    wrapLines ? "whitespace-pre-wrap break-all" : "whitespace-pre",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="w-6 shrink-0 select-none text-right text-[#4B5563] tabular-nums"
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    {line.map((token, key) => (
                      <span key={key} {...getTokenProps({ token })} />
                    ))}
                  </span>
                </div>
              ))}
            </pre>
          )}
        </Highlight>
      </div>
    </div>
  );
}

// =============================================================================
// 6. 3-NODE EDGE PROPAGATION FLOW + MASKED EDGE WAF SENSOR KEY STRIP
// =============================================================================
export interface EdgeTrafficFlowDiagramProps {
  domain: string;
  cnameVerified: boolean;
  txtVerified: boolean;
  checking?: boolean;
  onCheckDnsLive?: () => void;
  sensorKey?: string;
}

export function EdgeTrafficFlowDiagram({
  domain,
  cnameVerified,
  txtVerified,
  checking = false,
  onCheckDnsLive,
  sensorKey,
}: EdgeTrafficFlowDiagramProps) {
  const [revealKey, setRevealKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const edgeVerified = cnameVerified || txtVerified;

  const maskedKey = sensorKey
    ? `${sensorKey.slice(0, 10)}${"•".repeat(Math.max(8, sensorKey.length - 14))}${sensorKey.slice(-4)}`
    : "spx_waf_••••••••••••";

  const copySensorKey = async () => {
    if (!sensorKey) return;
    try {
      await navigator.clipboard.writeText(sensorKey);
      setCopiedKey(true);
      toast.success("Edge WAF sensor key copied");
      setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      toast.error("Unable to copy sensor key.");
    }
  };

  return (
    <div className="spx-shield-card rounded-xl border border-white/[0.08] bg-[#060910] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-semibold text-[#F3F6FB] flex flex-wrap items-center gap-2">
            <span>Live Edge Routing &amp; DNS Propagation</span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                edgeVerified
                  ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]"
                  : "border-[#F59E0B]/35 bg-[#F59E0B]/12 text-[#FCD34D] spx-soc-pulse",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  edgeVerified ? "bg-[#10B981]" : "bg-[#F59E0B]",
                )}
              />
              <span>{edgeVerified ? "EDGE VERIFIED" : "PENDING SYNC"}</span>
            </span>
          </div>
          <p className="text-[11px] text-[#9AA5B8]">
            Real-time DoH propagation path from public visitors through SparrowX Edge WAF to your origin.
          </p>
        </div>

        {onCheckDnsLive ? (
          <button
            type="button"
            disabled={checking}
            onClick={onCheckDnsLive}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-55 px-3 py-1.5 text-xs font-medium text-[#F3F6FB] transition-colors cursor-pointer"
          >
            <RefreshCw className={cn("size-3.5 text-[#10B981]", checking && "animate-spin")} aria-hidden="true" />
            <span>{checking ? "Checking Live DNS…" : "Check DNS Live"}</span>
          </button>
        ) : null}
      </div>

      {/* 3-Stage Architectural Flow: Visitor Traffic -> SparrowX Edge WAF -> Origin Server */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2.5">
        {/* Node 1: Visitor Traffic */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0B101B] p-3.5 flex items-center gap-3 min-w-0">
          <div className="size-9 rounded-lg border border-white/[0.1] bg-white/[0.04] grid place-items-center text-[#E6EDF7] shrink-0">
            <Globe className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#F3F6FB] truncate">Visitor Traffic</div>
            <div className="text-[10px] font-mono text-[#6E7B91] truncate">HTTPS · Anycast Edge</div>
          </div>
        </div>

        {/* Glowing Connector Track 1 */}
        <div className="hidden md:flex items-center justify-center w-11" aria-hidden="true">
          <svg viewBox="0 0 44 16" className="w-11 h-4 overflow-visible block">
            <line
              x1="0"
              y1="8"
              x2="44"
              y2="8"
              stroke={edgeVerified ? "rgba(16,185,129,0.22)" : "rgba(245,158,11,0.2)"}
              strokeWidth="4"
              strokeLinecap="round"
            />
            <line
              x1="0"
              y1="8"
              x2="44"
              y2="8"
              stroke={edgeVerified ? "#10B981" : "#F59E0B"}
              strokeWidth="1.5"
              strokeDasharray="4 4"
              className="spx-dash-flow"
            />
            <circle cx="22" cy="8" r="2.5" fill={edgeVerified ? "#10B981" : "#F59E0B"} className="spx-soc-pulse" />
          </svg>
        </div>

        {/* Node 2: SparrowX Edge WAF */}
        <div
          className={cn(
            "rounded-xl border p-3.5 flex items-center gap-3 min-w-0",
            edgeVerified
              ? "border-[#10B981]/35 bg-[#10B981]/[0.07]"
              : "border-[#F59E0B]/30 bg-[#F59E0B]/[0.05]",
          )}
        >
          <div
            className={cn(
              "size-9 rounded-lg border grid place-items-center shrink-0",
              edgeVerified
                ? "border-[#10B981]/40 bg-[#10B981]/15 text-[#6EE7B7]"
                : "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FCD34D]",
            )}
          >
            {edgeVerified ? (
              <ShieldCheck className="size-4" aria-hidden="true" />
            ) : (
              <Shield className="size-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#F3F6FB] truncate">SparrowX Edge WAF</div>
            <div className="text-[10px] font-mono text-[#9AA5B8] truncate">edge.sparrowx.net</div>
          </div>
        </div>

        {/* Glowing Connector Track 2 */}
        <div className="hidden md:flex items-center justify-center w-11" aria-hidden="true">
          <svg viewBox="0 0 44 16" className="w-11 h-4 overflow-visible block">
            <line
              x1="0"
              y1="8"
              x2="44"
              y2="8"
              stroke={cnameVerified ? "rgba(16,185,129,0.22)" : "rgba(110,123,145,0.2)"}
              strokeWidth="4"
              strokeLinecap="round"
            />
            <line
              x1="0"
              y1="8"
              x2="44"
              y2="8"
              stroke={cnameVerified ? "#10B981" : "#6E7B91"}
              strokeWidth="1.5"
              strokeDasharray="4 4"
              className="spx-dash-flow"
            />
            <circle cx="22" cy="8" r="2.5" fill={cnameVerified ? "#10B981" : "#6E7B91"} className="spx-soc-pulse" />
          </svg>
        </div>

        {/* Node 3: Origin Server */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0B101B] p-3.5 flex items-center gap-3 min-w-0">
          <div className="size-9 rounded-lg border border-white/[0.1] bg-white/[0.04] grid place-items-center text-[#E6EDF7] shrink-0">
            <Server className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#F3F6FB] truncate">Origin Server</div>
            <div className="text-[10px] font-mono text-[#6E7B91] truncate" translate="no">
              {domain || "yourdomain.com"}
            </div>
          </div>
        </div>
      </div>

      {/* Record Status Pills */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono">
        <div
          className={cn(
            "rounded-lg border px-3 py-2 flex items-center justify-between gap-2",
            cnameVerified
              ? "border-[#10B981]/30 bg-[#10B981]/[0.07] text-[#6EE7B7]"
              : "border-[#F59E0B]/25 bg-[#F59E0B]/[0.05] text-[#FCD34D]",
          )}
        >
          <span className="truncate">CNAME → edge.sparrowx.net</span>
          <span className={cn("font-semibold shrink-0", !cnameVerified && "spx-soc-pulse")}>
            {cnameVerified ? "VERIFIED" : "PENDING"}
          </span>
        </div>
        <div
          className={cn(
            "rounded-lg border px-3 py-2 flex items-center justify-between gap-2",
            txtVerified
              ? "border-[#10B981]/30 bg-[#10B981]/[0.07] text-[#6EE7B7]"
              : "border-[#F59E0B]/25 bg-[#F59E0B]/[0.05] text-[#FCD34D]",
          )}
        >
          <span className="truncate">TXT _sparrowx-verify</span>
          <span className={cn("font-semibold shrink-0", !txtVerified && "spx-soc-pulse")}>
            {txtVerified ? "VERIFIED" : "PENDING"}
          </span>
        </div>
      </div>

      {/* Masked Edge WAF Sensor Key Strip */}
      {sensorKey ? (
        <div className="rounded-lg border border-white/[0.08] bg-[#0B101B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#6E7B91] block">
              Edge WAF Sensor Key
            </span>
            <code className="font-mono text-xs text-[#F3F6FB] break-all" translate="no">
              {revealKey ? sensorKey : maskedKey}
            </code>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRevealKey((r) => !r)}
              aria-pressed={revealKey}
              aria-label={revealKey ? "Mask Edge WAF sensor key" : "Reveal Edge WAF sensor key"}
              className="inline-flex size-8 items-center justify-center rounded-md border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              {revealKey ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => void copySensorKey()}
              aria-label="Copy Edge WAF sensor key"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] px-2.5 text-xs font-medium text-[#F3F6FB] cursor-pointer"
            >
              {copiedKey ? (
                <Check className="size-3.5 text-[#10B981]" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              <span>{copiedKey ? "Copied" : "Copy Key"}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// =============================================================================
// 7. COLLAPSIBLE LIVE EDGE TELEMETRY TICKER STREAM
// =============================================================================
export interface TelemetryEventEntry {
  id: string;
  timestamp: string;
  badge: "200 OK" | "ARMED" | "VERIFIED" | "BLOCKED" | "DRILL" | "PENDING";
  source: string;
  message: string;
  latencyMs?: number;
}

export function LiveEdgeTelemetryTicker({
  events,
  defaultExpanded = true,
}: {
  events: TelemetryEventEntry[];
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [filter, setFilter] = useState<"ALL" | "BLOCKED" | "VERIFIED" | "DRILL">("ALL");

  const badgeStyles: Record<TelemetryEventEntry["badge"], string> = {
    "200 OK": "border-white/[0.14] bg-white/[0.05] text-[#CBD5E1]",
    ARMED: "border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]",
    VERIFIED: "border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]",
    PENDING: "border-[#F59E0B]/35 bg-[#F59E0B]/12 text-[#FCD34D]",
    BLOCKED: "border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]",
    DRILL: "border-[#F43F5E]/45 bg-[#F43F5E]/15 text-[#FDA4AF]",
  };

  const filteredEvents =
    filter === "ALL"
      ? events
      : filter === "VERIFIED"
        ? events.filter((ev) => ev.badge === "VERIFIED" || ev.badge === "ARMED" || ev.badge === "200 OK")
        : events.filter((ev) => ev.badge === filter);

  return (
    <section
      aria-label="Live Edge Telemetry Ticker"
      className="spx-shield-card rounded-xl border border-white/[0.08] bg-[#060910] overflow-clip shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-white/[0.07] bg-[#0B101B]">
        <div className="flex items-center gap-2.5 min-w-0">
          <Terminal className="size-3.5 text-[#E6EDF7] shrink-0" aria-hidden="true" />
          <span className="font-mono text-xs font-semibold text-[#F3F6FB] truncate">
            Live Edge Telemetry Stream
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[10px] text-[#6EE7B7]">
            <Activity className="size-2.5" aria-hidden="true" />
            <span>STREAMING</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center rounded-md border border-white/[0.09] bg-[#060910] p-0.5 font-mono text-[10px]">
            {(
              [
                { id: "ALL", label: "All" },
                { id: "BLOCKED", label: "Blocked" },
                { id: "VERIFIED", label: "Verified" },
                { id: "DRILL", label: "Drill" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={cn(
                  "rounded px-2 py-0.5 transition-colors cursor-pointer",
                  filter === item.id
                    ? "bg-white/[0.12] text-[#F3F6FB] font-semibold"
                    : "text-[#9AA5B8] hover:text-[#F3F6FB]",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            className="inline-flex min-h-[26px] items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 font-mono text-[10px] text-[#CBD5E1] cursor-pointer"
          >
            {expanded ? <ChevronDown className="size-3" aria-hidden="true" /> : <ChevronUp className="size-3" aria-hidden="true" />}
            <span>{expanded ? "Collapse" : "Expand"}</span>
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="spx-shield-scroll max-h-52 overflow-y-auto overflow-x-auto font-mono text-[11px] tabular-nums">
          <div className="hidden sm:grid grid-cols-[78px_86px_148px_minmax(0,1fr)_64px] gap-3 px-4 py-1.5 border-b border-white/[0.05] bg-[#090D15] text-[10px] text-[#6E7B91]">
            <span>UTC</span>
            <span>STATUS</span>
            <span>SOURCE</span>
            <span>MESSAGE</span>
            <span className="text-right">LATENCY</span>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {filteredEvents.length > 0 ? (
              filteredEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="px-4 py-2 grid grid-cols-1 sm:grid-cols-[78px_86px_148px_minmax(0,1fr)_64px] items-center gap-2 sm:gap-3 hover:bg-white/[0.025]"
                >
                  <span className="text-[#6E7B91] truncate">{ev.timestamp}</span>
                  <span>
                    <span
                      className={cn(
                        "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                        badgeStyles[ev.badge],
                      )}
                    >
                      {ev.badge}
                    </span>
                  </span>
                  <span className="text-[#E6EDF7] truncate" translate="no">
                    {ev.source}
                  </span>
                  <span className="text-[#9AA5B8] min-w-0 truncate">{ev.message}</span>
                  <span className="text-[#6E7B91] sm:text-right">
                    {typeof ev.latencyMs === "number" ? `${ev.latencyMs}ms` : "—"}
                  </span>
                </div>
              ))
            ) : (
              <div className="px-4 py-6 text-center text-[11px] text-[#6E7B91]">
                No telemetry entries match the {filter.toLowerCase()} filter yet.
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

// =============================================================================
// 8. WEB SECURITY POSTURE DECK — Score Ring + 4 Essential Pillars
// =============================================================================
export interface CockpitSubsystemPod {
  id: string;
  label: string;
  metric: string;
  status: "online" | "standby" | "alert";
  targetSectionId: string;
}

export interface CockpitReadinessHudProps {
  title: string;
  subtitle: string;
  activeHostLabel: string;
  readinessScore: number;
  postureLabel: string;
  postureTone: "emerald" | "amber" | "crimson";
  drillActive: boolean;
  subsystems: CockpitSubsystemPod[];
  onStartTour: () => void;
  eventFormOpen: boolean;
  onToggleEventForm: () => void;
  onJumpToSection: (sectionId: string) => void;
}

export function CockpitReadinessHud({
  title,
  subtitle,
  activeHostLabel,
  readinessScore,
  postureLabel,
  postureTone,
  drillActive,
  subsystems,
  onStartTour,
  eventFormOpen,
  onToggleEventForm,
  onJumpToSection,
}: CockpitReadinessHudProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(readinessScore)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const accent =
    postureTone === "crimson" || drillActive
      ? "#F43F5E"
      : postureTone === "amber"
        ? "#F59E0B"
        : "#10B981";

  return (
    <div className="spx-shield-card spx-cockpit-frame rounded-2xl border border-white/[0.1] bg-[#070B13]/95 p-4 sm:p-5">
      <div className="grid grid-cols-1 xl:grid-cols-[auto_minmax(0,1fr)_auto] gap-5 items-center">
        {/* LEFT: Security Score Ring + Posture Status */}
        <div className="flex items-center gap-4 min-w-0">
          <div className="relative size-[86px] shrink-0 grid place-items-center">
            <svg viewBox="0 0 86 86" className="block w-full h-full -rotate-90" aria-hidden="true">
              <circle
                cx="43"
                cy="43"
                r="40"
                fill="none"
                stroke="rgba(226,232,240,0.08)"
                strokeWidth="1"
                strokeDasharray="2 3"
              />
              <circle
                cx="43"
                cy="43"
                r={r}
                fill="none"
                stroke="rgba(226,232,240,0.09)"
                strokeWidth="5"
              />
              <motion.circle
                cx="43"
                cy="43"
                r={r}
                fill="none"
                stroke={accent}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={circ}
                initial={{ strokeDashoffset: circ }}
                animate={{ strokeDashoffset: offset }}
                transition={{ duration: 0.7, ease: "easeOut" }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center font-mono tabular-nums">
              <span className="text-lg font-semibold text-[#F3F6FB] leading-none">
                {clamped}%
              </span>
              <span className="text-[9px] uppercase tracking-wider text-[#6E7B91] mt-1">
                Score
              </span>
            </div>
          </div>

          <div className="min-w-0 space-y-1.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide",
                postureTone === "crimson" || drillActive
                  ? "border-[#F43F5E]/40 bg-[#F43F5E]/12 text-[#FDA4AF]"
                  : postureTone === "amber"
                    ? "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#FCD34D]"
                    : "border-[#10B981]/35 bg-[#10B981]/10 text-[#6EE7B7]",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  postureTone === "crimson" || drillActive
                    ? "bg-[#F43F5E] spx-soc-pulse"
                    : postureTone === "amber"
                      ? "bg-[#F59E0B]"
                      : "bg-[#10B981]",
                )}
              />
              <span>{postureLabel}</span>
            </span>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F3F6FB] leading-tight">
              {title}
            </h1>
            <p className="text-xs text-[#9AA5B8] max-w-md">
              {subtitle}{" "}
              <span className="font-mono text-[#E6EDF7]">{activeHostLabel}</span>.
            </p>
          </div>
        </div>

        {/* CENTER: 4 Essential Web Security Pillars */}
        <div
          aria-label="Essential web security pillars"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2"
        >
          {subsystems.map((pod) => (
            <button
              key={pod.id}
              type="button"
              onClick={() => onJumpToSection(pod.targetSectionId)}
              className="group rounded-xl border border-white/[0.08] bg-[#0B101B]/90 hover:bg-[#101726] hover:border-white/[0.2] px-3 py-2.5 text-left transition-colors cursor-pointer min-w-0"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full shrink-0",
                    pod.status === "alert"
                      ? "bg-[#F43F5E] spx-soc-pulse"
                      : pod.status === "online"
                        ? "bg-[#10B981]"
                        : "bg-[#F59E0B]",
                  )}
                />
                <span className="font-mono text-[9px] uppercase text-[#6E7B91] group-hover:text-[#BAE6FD]">
                  Open →
                </span>
              </div>
              <div className="mt-1.5 text-xs font-semibold text-[#F3F6FB] truncate">
                {pod.label}
              </div>
              <div
                className={cn(
                  "font-mono text-[10px] truncate tabular-nums",
                  pod.status === "alert"
                    ? "text-[#FDA4AF]"
                    : pod.status === "online"
                      ? "text-[#6EE7B7]"
                      : "text-[#FCD34D]",
                )}
              >
                {pod.metric}
              </div>
            </button>
          ))}
        </div>

        {/* RIGHT: Two Focused Controls */}
        <div className="flex flex-wrap xl:flex-col gap-2 shrink-0 xl:min-w-[148px]">
          <button
            type="button"
            onClick={onStartTour}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-[#E0F2FE] to-[#7DD3FC] hover:from-white hover:to-[#BAE6FD] px-3.5 text-xs font-semibold text-[#04131E] shadow-[0_6px_20px_-8px_rgba(56,189,248,0.6)] transition-colors cursor-pointer"
          >
            <Compass className="size-3.5" aria-hidden="true" />
            <span>Quick Tour</span>
          </button>

          <button
            type="button"
            aria-expanded={eventFormOpen}
            onClick={onToggleEventForm}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0B101B] hover:border-white/[0.24] px-3 text-[11px] font-medium text-[#E6EDF7] transition-colors cursor-pointer whitespace-nowrap"
          >
            {eventFormOpen ? (
              <X className="size-3.5 text-[#9AA5B8]" aria-hidden="true" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            <span>{eventFormOpen ? "Close" : "Log Event"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// 9. COCKPIT STATION HEADER — Concise Practical Tip & Tour Focus Beacon
// =============================================================================
export interface CockpitStationHeaderProps {
  stationCode: string;
  category: string;
  title: string;
  summary: string;
  statusBadge?: React.ReactNode;
  guideOpen: boolean;
  onToggleGuide: () => void;
  protects: string;
  nextStep: string;
  isTourSpotlight?: boolean | undefined;
  tourStepLabel?: string | undefined;
}

export function CockpitStationHeader({
  stationCode,
  category,
  title,
  summary,
  statusBadge,
  guideOpen,
  onToggleGuide,
  protects,
  nextStep,
  isTourSpotlight = false,
  tourStepLabel,
}: CockpitStationHeaderProps) {
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#6E7B91]">
              {stationCode} · {category}
            </span>
            {isTourSpotlight && tourStepLabel ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/50 bg-[#38BDF8]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#BAE6FD]">
                <Compass className="size-2.5" aria-hidden="true" />
                <span>{tourStepLabel}</span>
              </span>
            ) : null}
          </div>
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#F3F6FB]">
            {title}
          </h2>
          <p className="text-xs text-[#9AA5B8]">{summary}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {statusBadge}
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={onToggleGuide}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[10px] font-medium transition-colors cursor-pointer",
              guideOpen
                ? "border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#BAE6FD]"
                : "border-white/[0.12] bg-[#090D15] hover:border-white/[0.25] text-[#CBD5E1] hover:text-white",
            )}
          >
            <HelpCircle className="size-3" aria-hidden="true" />
            <span>{guideOpen ? "Hide tip" : "? How it helps"}</span>
          </button>
        </div>
      </div>

      {guideOpen ? (
        <div
          role="region"
          aria-label={`How it helps: ${title}`}
          className="rounded-xl border border-[#38BDF8]/25 bg-[#08101C]/90 p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"
        >
          <div className="space-y-1">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#7DD3FC] block">
              Protects
            </span>
            <p className="text-[11px] leading-relaxed text-[#E6EDF7]">{protects}</p>
          </div>
          <div className="space-y-1 md:border-l md:border-white/[0.08] md:pl-3">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#6EE7B7] block">
              Recommended step
            </span>
            <p className="text-[11px] leading-relaxed text-[#E6EDF7]">{nextStep}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
