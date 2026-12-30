import React, { memo, useCallback, useEffect, useId, useMemo, useState } from "react";
import { estimateFiberLatency, measureLiveHttpPing } from "@/services/infra/lib/latency-probe";

// =============================================================================
// SPARROWX DOT-MATRIX & HALFTONE VISUAL PRIMITIVES
// Pure deterministic SVG art — SSR-safe, zero hydration mismatch, zero WebGL
// overhead, crisp at any DPR, and isolated with CSS layout/paint containment.
// =============================================================================

export type DotAccentTone = "blue" | "violet" | "emerald" | "amber" | "rose" | "indigo";

const TONE_RGB: Record<DotAccentTone, { primary: string; secondary: string; soft: string }> = {
  blue: {
    primary: "#5B87FF",
    secondary: "#93B4FF",
    soft: "rgba(91, 135, 255, 0.22)",
  },
  violet: {
    primary: "#8B5CF6",
    secondary: "#C4B5FD",
    soft: "rgba(139, 92, 246, 0.22)",
  },
  emerald: {
    primary: "#10B981",
    secondary: "#6EE7B7",
    soft: "rgba(16, 185, 129, 0.22)",
  },
  amber: {
    primary: "#F59E0B",
    secondary: "#FCD34D",
    soft: "rgba(245, 158, 11, 0.22)",
  },
  rose: {
    primary: "#F43F5E",
    secondary: "#FDA4AF",
    soft: "rgba(244, 63, 94, 0.22)",
  },
  indigo: {
    primary: "#818CF8",
    secondary: "#C7D2FE",
    soft: "rgba(129, 140, 248, 0.22)",
  },
};

/**
 * Compact 3x3 colored dot-matrix icon used in footer headers, bento legends,
 * and telemetry badges to establish the signature SparrowX matrix motif.
 */
export function DotGridMiniIcon({
  tone = "blue",
  className = "size-2.5",
}: {
  tone?: DotAccentTone;
  className?: string;
}) {
  const { primary, secondary } = TONE_RGB[tone];
  return (
    <svg
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx="2" cy="2" r="1.1" fill={primary} fillOpacity="0.45" />
      <circle cx="6" cy="2" r="1.1" fill={secondary} fillOpacity="0.9" />
      <circle cx="10" cy="2" r="1.1" fill={primary} fillOpacity="0.45" />
      <circle cx="2" cy="6" r="1.1" fill={secondary} fillOpacity="0.85" />
      <circle cx="6" cy="6" r="1.2" fill={primary} />
      <circle cx="10" cy="6" r="1.1" fill={secondary} fillOpacity="0.85" />
      <circle cx="2" cy="10" r="1.1" fill={primary} fillOpacity="0.45" />
      <circle cx="6" cy="10" r="1.1" fill={secondary} fillOpacity="0.9" />
      <circle cx="10" cy="10" r="1.1" fill={primary} fillOpacity="0.45" />
    </svg>
  );
}

/**
 * Glowing halftone planetary horizon arc for Hero & Closing CTA.
 * Uses layered SVG dot patterns masked by radial luminance curves — crisp on
 * every display with zero blur-filter GPU spikes.
 */
export function HalftoneHorizonArc({
  className = "",
  compact = false,
  warm = false,
}: {
  className?: string;
  compact?: boolean;
  warm?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const h = compact ? 150 : 210;
  const cy = compact ? 520 : 590;
  const rx = 560;
  const ry = compact ? 430 : 480;

  return (
    <div
      aria-hidden="true"
      className={`spx-dot-canvas pointer-events-none select-none overflow-hidden ${className}`}
    >
      <svg
        viewBox={`0 0 1200 ${h}`}
        preserveAspectRatio="xMidYMax slice"
        className="block w-full h-full"
      >
        <defs>
          {/* Fine halftone dot grid */}
          <pattern
            id={`horizon-dots-${uid}`}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2.5" cy="2.5" r="1.15" fill={warm ? "#82A8FF" : "#6D97FF"} />
          </pattern>

          {/* Secondary denser specular dots along the bright rim */}
          <pattern
            id={`horizon-rim-dots-${uid}`}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2" cy="2" r="0.95" fill={warm ? "#FDE68A" : "#BFD4FF"} />
          </pattern>

          {/* Soft atmospheric glow gradient */}
          <radialGradient
            id={`horizon-glow-${uid}`}
            cx="50%"
            cy="108%"
            r="62%"
            fx="50%"
            fy="100%"
          >
            <stop offset="0%" stopColor={warm ? "#F59E0B" : "#5B87FF"} stopOpacity={warm ? "0.48" : "0.58"} />
            <stop offset="32%" stopColor="#5B87FF" stopOpacity="0.34" />
            <stop offset="68%" stopColor="#1D368F" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#06070A" stopOpacity="0" />
          </radialGradient>

          {/* Horizontal vignette mask so left/right edges fade cleanly */}
          <linearGradient id={`horizon-fade-x-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="black" />
            <stop offset="14%" stopColor="white" />
            <stop offset="50%" stopColor="white" />
            <stop offset="86%" stopColor="white" />
            <stop offset="100%" stopColor="black" />
          </linearGradient>

          {/* Band mask shaping the curved planetary dot-matrix horizon */}
          <mask id={`horizon-band-mask-${uid}`}>
            <rect width="1200" height={h} fill="black" />
            <ellipse cx="600" cy={cy} rx={rx} ry={ry} fill="white" fillOpacity="0.92" />
            <ellipse
              cx="600"
              cy={cy + 34}
              rx={rx - 32}
              ry={ry - 32}
              fill="black"
              fillOpacity="0.62"
            />
            <ellipse
              cx="600"
              cy={cy + 74}
              rx={rx - 68}
              ry={ry - 72}
              fill="black"
              fillOpacity="0.95"
            />
          </mask>

          {/* Tight bright rim mask */}
          <mask id={`horizon-rim-mask-${uid}`}>
            <rect width="1200" height={h} fill="black" />
            <ellipse
              cx="600"
              cy={cy}
              rx={rx}
              ry={ry}
              fill="none"
              stroke="white"
              strokeWidth="16"
            />
          </mask>

          <mask id={`horizon-vignette-${uid}`}>
            <rect width="1200" height={h} fill={`url(#horizon-fade-x-${uid})`} />
          </mask>
        </defs>

        <g mask={`url(#horizon-vignette-${uid})`}>
          {/* Deep blue radial atmosphere */}
          <rect width="1200" height={h} fill={`url(#horizon-glow-${uid})`} />

          {/* Main curved dot-matrix horizon band */}
          <rect
            width="1200"
            height={h}
            fill={`url(#horizon-dots-${uid})`}
            mask={`url(#horizon-band-mask-${uid})`}
            opacity="0.86"
          />

          {/* Bright specular rim dots */}
          <rect
            width="1200"
            height={h}
            fill={`url(#horizon-rim-dots-${uid})`}
            mask={`url(#horizon-rim-mask-${uid})`}
            opacity="0.9"
          />

          {/* Subtle curved inner horizon core hairline */}
          <ellipse
            cx="600"
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="#8CB2FF"
            strokeOpacity="0.35"
            strokeWidth="1.2"
          />

          {/* Slow orbital edge signal pulse gliding along the planetary horizon rim */}
          <ellipse
            cx="600"
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="#C7DBFF"
            strokeOpacity="0.82"
            strokeWidth="2.1"
            strokeDasharray="130 3200"
            strokeLinecap="round"
            className="spx-horizon-orbit"
          />
        </g>
      </svg>
    </div>
  );
}

// Official SparrowX logo (`public/sparrowx-logo.png`) sampled at 45x54 preserving
// its exact aspect ratio, split wing feathers, beak, and forked tail.
// Levels: '.' empty, '1'..'4' quantized pixel luminance/alpha tiers.
const SPARROWX_LOGO_PIXEL_GRID: readonly string[] = [
  ".............................................",
  ".21..........................................",
  ".241.........................................",
  "..342........................................",
  "..14441......................................",
  "...34442.....................................",
  "...1444431...................................",
  "....2444442.................................1",
  ".....4444443..............................13.",
  ".....144444441...........................142.",
  "...2...34444442.........................244..",
  "...242..134443431......................2442..",
  "....2442..24443441....................3443...",
  ".....34441..2433442.................14444....",
  ".....1444431.12334431..............1444311...",
  "......14444421.1334441............24443.22...",
  ".......14444442..134442..........24442.24....",
  "........134444431..244431.......14432.242....",
  "..........12344332..24444.......3431.244.....",
  ".......1321..123332..34442.....1431.3441.....",
  "........244421..1232.144441....431.3442......",
  ".........24444321.11..24444...231.3433.......",
  "..........2444444311...34442..2..44332.......",
  "...........13444443321.144441...44321........",
  "..............112333331.24443..431..221......",
  "............1111....111..34442.1.13444442....",
  ".............3444332111..144441.2443211241...",
  "..............2444444332..24443.21.1.....22..",
  "...............2444433332..34442.13443211442.",
  "................2444433331.1344414444443221..",
  ".................144333333...24433444431.....",
  "..................13433332..23444444441......",
  "....................24332..24444444441.......",
  ".....................231..34444444443........",
  "...................1..1.1344444444441........",
  ".................122...1443444444443.........",
  "...............1243...24434432244441.........",
  ".............124441..2433321.143343..........",
  "............244442..34321...2444431..........",
  "..........2444443.13321....244421............",
  "........24433444.131......24421..............",
  "......244211344122.......2421................",
  "....2331..1444223.......22...................",
  "..121....24443331............................",
  ".11.....24442331.............................",
  ".......14442242..............................",
  ".......4441143...............................",
  "......3431.431...............................",
  ".....2431.431................................",
  "....142..22..................................",
  "....42..11...................................",
  "...21........................................",
  "..11.........................................",
  ".............................................",
];

const SPARROWX_PIXEL_CELL = 6;
const SPARROWX_PIXEL_COLS = SPARROWX_LOGO_PIXEL_GRID[0]!.length;
const SPARROWX_PIXEL_ROWS = SPARROWX_LOGO_PIXEL_GRID.length;
const SPARROWX_PIXEL_ORIGIN_X = (640 - SPARROWX_PIXEL_COLS * SPARROWX_PIXEL_CELL) / 2;
const SPARROWX_PIXEL_ORIGIN_Y = (360 - SPARROWX_PIXEL_ROWS * SPARROWX_PIXEL_CELL) / 2;

const SPARROWX_PIXEL_BUCKETS: ReadonlyArray<{
  tier: "1" | "2" | "3" | "4";
  fill: string;
  opacity: number;
  rects: ReadonlyArray<{ x: number; y: number }>;
}> = (
  [
    { tier: "1", fill: "#5B87FF", opacity: 0.24 },
    { tier: "2", fill: "#6E98FF", opacity: 0.38 },
    { tier: "3", fill: "#93B4FF", opacity: 0.56 },
    { tier: "4", fill: "#C7DBFF", opacity: 0.78 },
  ] as const
).map((cfg) => {
  const rects: Array<{ x: number; y: number }> = [];
  for (let row = 0; row < SPARROWX_PIXEL_ROWS; row++) {
    const line = SPARROWX_LOGO_PIXEL_GRID[row]!;
    for (let col = 0; col < SPARROWX_PIXEL_COLS; col++) {
      if (line[col] === cfg.tier) {
        rects.push({
          x: SPARROWX_PIXEL_ORIGIN_X + col * SPARROWX_PIXEL_CELL + 1,
          y: SPARROWX_PIXEL_ORIGIN_Y + row * SPARROWX_PIXEL_CELL + 1,
        });
      }
    }
  }
  return { ...cfg, rects };
});

/**
 * Official SparrowX logo rendered as a crisp, deterministic pixel-matrix
 * watermark behind the Hero heading (sampled directly from `sparrowx-logo.png`).
 */
export function DotMatrixSparrowBackdrop({ className = "" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  return (
    <div
      aria-hidden="true"
      className={`spx-dot-canvas pointer-events-none select-none ${className}`}
    >
      <svg
        viewBox="0 0 640 360"
        fill="none"
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <pattern
            id={`sparrow-pixel-grid-${uid}`}
            width={SPARROWX_PIXEL_CELL}
            height={SPARROWX_PIXEL_CELL}
            patternUnits="userSpaceOnUse"
          >
            <rect x="1" y="1" width="3.5" height="3.5" rx="0.5" fill="#5B87FF" />
          </pattern>

          <radialGradient id={`sparrow-grid-vignette-${uid}`} cx="50%" cy="50%" r="52%">
            <stop offset="0%" stopColor="white" stopOpacity="1" />
            <stop offset="62%" stopColor="white" stopOpacity="0.45" />
            <stop offset="100%" stopColor="black" stopOpacity="0" />
          </radialGradient>

          <mask id={`sparrow-grid-mask-${uid}`}>
            <rect width="640" height="360" fill={`url(#sparrow-grid-vignette-${uid})`} />
          </mask>

          <radialGradient id={`sparrow-aura-${uid}`} cx="50%" cy="48%" r="34%">
            <stop offset="0%" stopColor="#5B87FF" stopOpacity="0.16" />
            <stop offset="65%" stopColor="#5B87FF" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#5B87FF" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Soft radial aura behind the pixel emblem */}
        <rect width="640" height="360" fill={`url(#sparrow-aura-${uid})`} />

        {/* Ambient pixel-grid bed with smooth radial edge fade (no hard box edges) */}
        <rect
          width="640"
          height="360"
          fill={`url(#sparrow-pixel-grid-${uid})`}
          mask={`url(#sparrow-grid-mask-${uid})`}
          opacity="0.09"
        />

        {/* Official SparrowX logo rendered as crisp tonal pixel blocks */}
        <g className="spx-sparrow-glow" opacity="0.68">
          {SPARROWX_PIXEL_BUCKETS.map((bucket) => (
            <g key={bucket.tier} fill={bucket.fill} fillOpacity={bucket.opacity}>
              {bucket.rects.map((pt, idx) => (
                <rect
                  key={idx}
                  x={pt.x}
                  y={pt.y}
                  width="4.1"
                  height="4.1"
                  rx="0.55"
                />
              ))}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}

/**
 * Reusable architectural halftone dot-matrix wash for chapter panels and bento cells.
 */
export function DotMatrixWash({
  tone: _tone = "blue",
  variant: _variant = "radial",
  className: _className = "",
}: {
  tone?: DotAccentTone;
  variant?: "radial" | "streaks" | "orbit" | "diagonal";
  className?: string;
}) {
  return null;
}

/**
 * Chapter 1 Visual: Interactive Hard-Ceiling Telemetry Lanes + Oversold VPS vs.
 * SparrowX comparison with a live cgroup v2 kernel inspector footer.
 */
export function IsolationSchematicArt() {
  const uid = useId().replace(/:/g, "");
  const [selectedIdx, setSelectedIdx] = useState<number>(1);
  const [burstSimulated, setBurstSimulated] = useState<boolean>(true);
  const [isolationMode, setIsolationMode] = useState<"sparrowx" | "oversold">("sparrowx");

  const isSparrowX = isolationMode === "sparrowx";
  const isBurst = burstSimulated;
  const isOversoldBurst = !isSparrowX && isBurst;

  const ceilingPct = 74;

  const nodes = [
    {
      name: "pg-bom-01",
      role: "PostgreSQL 16",
      isNoisy: false,
      state: !isBurst
        ? "nominal · 0% steal"
        : isSparrowX
          ? "isolated · 0% steal"
          : "starved · +34% steal",
      tone: isOversoldBurst ? "rose" : "emerald",
      // Percentage of the track width (where ceilingPct = 74% is 100% quota)
      barPct: isOversoldBurst ? 19 : 18,
      quotaLabel: isOversoldBurst ? "24% req · delayed" : "24% of 200%",
      p99: isOversoldBurst ? "142ms" : "1.8ms",
      iops: isOversoldBurst ? "6.2k" : "18.4k",
      steal: isOversoldBurst ? "34.2%" : "0.0%",
      barColor: isOversoldBurst ? "bg-rose-500/80" : "bg-sky-400/90",
      // Deterministic waveform paths (viewBox 0 0 400 32, y=28 is 0%, y=4 is max)
      wavePath: isOversoldBurst
        ? "M0,22 L28,22 L52,18 L76,25 L96,9 L118,23 L142,11 L168,24 L194,7 L218,21 L246,10 L272,22 L296,8 L322,20 L348,12 L374,23 L400,15"
        : "M0,23 L40,22 L80,23 L120,22 L160,23 L200,22 L240,23 L280,22 L320,23 L360,22 L400,23",
      waveStroke: isOversoldBurst ? "#FB7185" : "#34D399",
      waveFill: isOversoldBurst ? "rgba(244,63,94,0.14)" : "rgba(52,211,153,0.10)",
      cgroup: {
        cpuMax: isSparrowX ? "200000 100000" : "max (shared)",
        memoryMax: isSparrowX ? "16 GiB (hard)" : "max (balloon)",
        ioMax: isSparrowX ? "rbps=420M wbps=280M" : "max (unfair)",
        fourthLabel: isSparrowX ? "nr_throttled" : "cpu.steal",
        fourthValue: isSparrowX ? "0" : "34.2%",
      },
      oversoldLeak: isOversoldBurst ? { start: 19, width: 22 } : null,
    },
    {
      name: "compute-node-04",
      role: "High-Freq KVM",
      isNoisy: true,
      state: !isBurst
        ? "nominal"
        : isSparrowX
          ? "clamped at quota"
          : "unbounded burst",
      tone: !isBurst ? "emerald" : isSparrowX ? "fuchsia" : "rose",
      barPct: !isBurst ? 28 : isSparrowX ? ceilingPct : 96,
      quotaLabel: !isBurst
        ? "148% of 400%"
        : isSparrowX
          ? "400% of 400% (cap)"
          : "612% · spilling",
      p99: !isBurst ? "2.4ms" : isSparrowX ? "11.4ms" : "48.6ms",
      iops: !isBurst ? "22.1k" : isSparrowX ? "64.0k cap" : "118.4k",
      steal: "0.0%",
      barColor: !isBurst
        ? "bg-emerald-400/90"
        : isSparrowX
          ? "bg-gradient-to-r from-violet-500 via-fuchsia-400 to-fuchsia-500"
          : "bg-gradient-to-r from-amber-500 via-rose-500 to-rose-400",
      // In SparrowX burst: rises sharply, hits y=8 (ceiling) and flattens cleanly!
      // In Oversold burst: breaches past ceiling (y=2) and stays erratic.
      wavePath: !isBurst
        ? "M0,21 L38,20 L78,22 L120,19 L164,21 L208,19 L252,20 L296,18 L340,20 L376,19 L400,20"
        : isSparrowX
          ? "M0,21 L44,20 L84,18 L112,9 L144,9 L188,9 L232,9 L276,9 L296,9 L336,9 L368,9 L400,9"
          : "M0,21 L40,20 L76,17 L106,5 L138,3 L172,7 L204,2 L238,5 L270,3 L302,2 L334,4 L368,2 L400,3",
      waveStroke: !isBurst ? "#34D399" : isSparrowX ? "#E879F9" : "#FB7185",
      waveFill: !isBurst
        ? "rgba(52,211,153,0.10)"
        : isSparrowX
          ? "rgba(217,70,239,0.16)"
          : "rgba(244,63,94,0.20)",
      cgroup: {
        cpuMax: isSparrowX ? "400000 100000" : "max (shared)",
        memoryMax: isSparrowX ? "32 GiB (hard)" : "max (balloon)",
        ioMax: isSparrowX ? "riops=64k wiops=64k" : "max (unfair)",
        fourthLabel: isSparrowX ? "nr_throttled" : "cpu.steal",
        fourthValue: !isBurst ? "0" : isSparrowX ? "1,482" : "0.0% (hog)",
      },
      // Hatched demand region shown past the 74% ceiling when clamped
      throttledZone: isBurst && isSparrowX ? { start: ceilingPct, width: 22 } : null,
      oversoldLeak: null,
    },
    {
      name: "deploy-maa-02",
      role: "Docker OCI",
      isNoisy: false,
      state: !isBurst
        ? "nominal · 0% steal"
        : isSparrowX
          ? "isolated · 0% steal"
          : "degraded · +30% steal",
      tone: isOversoldBurst ? "amber" : "emerald",
      barPct: isOversoldBurst ? 14 : 13,
      quotaLabel: isOversoldBurst ? "18% req · stalled" : "18% of 100%",
      p99: isOversoldBurst ? "198ms" : "4.1ms",
      iops: isOversoldBurst ? "3.9k" : "11.2k",
      steal: isOversoldBurst ? "29.8%" : "0.0%",
      barColor: isOversoldBurst ? "bg-amber-500/80" : "bg-sky-400/90",
      wavePath: isOversoldBurst
        ? "M0,25 L34,24 L62,15 L90,26 L124,11 L156,24 L188,13 L216,25 L252,9 L282,22 L314,14 L346,24 L376,12 L400,20"
        : "M0,25 L48,25 L96,24 L144,25 L192,25 L240,24 L288,25 L336,24 L372,25 L400,25",
      waveStroke: isOversoldBurst ? "#FBBF24" : "#38BDF8",
      waveFill: isOversoldBurst ? "rgba(245,158,11,0.14)" : "rgba(56,189,248,0.10)",
      cgroup: {
        cpuMax: isSparrowX ? "100000 100000" : "max (shared)",
        memoryMax: isSparrowX ? "8 GiB (hard)" : "max (balloon)",
        ioMax: isSparrowX ? "rbps=260M wbps=180M" : "max (unfair)",
        fourthLabel: isSparrowX ? "nr_throttled" : "cpu.steal",
        fourthValue: isSparrowX ? "0" : "29.8%",
      },
      oversoldLeak: isOversoldBurst ? { start: 14, width: 18 } : null,
    },
  ];

  const activeNode = nodes[selectedIdx] ?? nodes[1]!;

  return (
    <div className="spx-dot-canvas flex flex-col h-full justify-between bg-[#07080D] min-w-0 overflow-hidden">
      {/* Top Interactive Comparison & Stress-Test Control Bar */}
      <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#06070B]/95 flex flex-wrap items-center justify-between gap-2.5 font-mono text-[11px]">
        <div
          role="group"
          aria-label="Isolation comparison mode"
          className="inline-flex items-center rounded-md border border-white/[0.1] bg-[#0A0B12] p-0.5"
        >
          <button
            type="button"
            aria-pressed={isSparrowX}
            onClick={() => setIsolationMode("sparrowx")}
            className={`px-2.5 py-1 rounded-[5px] text-[10px] font-semibold transition-colors cursor-pointer ${
              isSparrowX
                ? "bg-violet-500/20 text-violet-100 border border-violet-400/40"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            SparrowX cgroups v2
          </button>
          <button
            type="button"
            aria-pressed={!isSparrowX}
            onClick={() => setIsolationMode("oversold")}
            className={`px-2.5 py-1 rounded-[5px] text-[10px] font-semibold transition-colors cursor-pointer ${
              !isSparrowX
                ? "bg-rose-500/20 text-rose-100 border border-rose-400/40"
                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
            }`}
          >
            Oversold VPS
          </button>
        </div>

        <button
          type="button"
          onClick={() => setBurstSimulated((prev) => !prev)}
          className={`px-2.5 py-1 rounded-md border text-[10px] font-semibold transition-all cursor-pointer ${
            burstSimulated
              ? isSparrowX
                ? "border-fuchsia-400/45 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25"
                : "border-rose-400/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              : "border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
          }`}
        >
          {burstSimulated ? "Release Stress Test" : "Simulate Tenant Burst"}
        </button>
      </div>

      {/* Main Stage: 3 Hard-Ceiling Telemetry Lanes */}
      <div
        className="relative flex-1 flex flex-col justify-center p-4 sm:p-6 gap-3 min-h-[290px] sm:min-h-[330px]"
        style={{
          backgroundImage:
            "radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        {/* Subtle ceiling caption row aligned to track column */}
        <div className="hidden lg:grid lg:grid-cols-[1fr_148px] gap-4 items-center px-3.5 text-[9.5px] font-mono tracking-wider uppercase">
          <div className="relative h-4">
            <span className="text-zinc-500">0%</span>
            <span
              className={`absolute top-0 -translate-x-1/2 whitespace-nowrap font-semibold ${
                isSparrowX ? "text-fuchsia-300/90" : "text-rose-300/90"
              }`}
              style={{ left: `${ceilingPct}%` }}
            >
              {isSparrowX ? "cgroups v2 ceiling" : "shared pool · no hard cap"}
            </span>
            <span className="absolute right-0 top-0 text-zinc-500">
              {isSparrowX ? "throttled" : "spillover"}
            </span>
          </div>
          <div className="flex items-center justify-between text-zinc-500 tabular-nums">
            <span>p99</span>
            <span>iops</span>
            <span>steal</span>
          </div>
        </div>

        {/* Stacked Lane Container with Continuous Vertical Ceiling Line */}
        <div className="relative flex flex-col gap-2.5">
          {/* Shared continuous vertical ceiling guide across all 3 lanes (desktop track column) */}
          <div
            aria-hidden="true"
            className="hidden lg:grid lg:grid-cols-[1fr_148px] gap-4 pointer-events-none absolute inset-0 z-10 px-3.5"
          >
            <div className="relative h-full">
              <div
                className={`absolute top-0 bottom-0 w-px border-l border-dashed ${
                  isSparrowX
                    ? "border-fuchsia-400/75 shadow-[0_0_10px_rgba(232,121,249,0.5)]"
                    : "border-rose-400/70"
                }`}
                style={{ left: `${ceilingPct}%` }}
              />
            </div>
            <div />
          </div>

          {nodes.map((node, nodeIdx) => {
            const isSelected = selectedIdx === nodeIdx;
            const statusClass =
              node.tone === "fuchsia"
                ? "text-fuchsia-300 border-fuchsia-400/35 bg-fuchsia-500/10"
                : node.tone === "rose"
                  ? "text-rose-300 border-rose-400/35 bg-rose-500/10"
                  : node.tone === "amber"
                    ? "text-amber-300 border-amber-400/35 bg-amber-500/10"
                    : "text-emerald-300 border-emerald-400/30 bg-emerald-500/10";

            return (
              <button
                key={node.name}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedIdx(nodeIdx)}
                className={`group relative z-0 w-full text-left rounded-lg border px-3.5 py-3 transition-colors cursor-pointer ${
                  isSelected
                    ? isOversoldBurst && !node.isNoisy
                      ? "border-rose-400/40 bg-[#120A0E]/90"
                      : node.isNoisy && isBurst
                        ? isSparrowX
                          ? "border-fuchsia-400/45 bg-[#120B18]/90"
                          : "border-rose-400/45 bg-[#160B10]/90"
                        : "border-sky-400/40 bg-[#0C121D]/90"
                    : "border-white/[0.08] bg-[#0A0C13]/85 hover:border-white/[0.16] hover:bg-[#0D1019]/90"
                }`}
              >
                {/* Header row: full node name, role, status */}
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full shrink-0 ${
                        node.tone === "fuchsia"
                          ? "bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.9)]"
                          : node.tone === "rose"
                            ? "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]"
                            : node.tone === "amber"
                              ? "bg-amber-400"
                              : "bg-emerald-400"
                      }`}
                    />
                    <span className="text-[12px] font-semibold text-white whitespace-nowrap">
                      {node.name}
                    </span>
                    <span className="text-[10.5px] text-zinc-500 whitespace-nowrap">
                      {node.role}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="hidden sm:inline text-[10px] text-zinc-500 tabular-nums whitespace-nowrap">
                      {node.quotaLabel}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${statusClass}`}
                    >
                      {node.state}
                    </span>
                  </div>
                </div>

                {/* Telemetry Track + Right-side Metrics */}
                <div className="grid grid-cols-1 lg:grid-cols-[1fr_148px] gap-3 lg:gap-4 items-center">
                  {/* Track container */}
                  <div className="space-y-1.5 min-w-0">
                    {/* Deterministic Waveform */}
                    <div className="relative h-8 w-full rounded bg-[#05060A] border border-white/[0.06] overflow-hidden">
                      {/* Per-lane mobile ceiling marker */}
                      <span
                        aria-hidden="true"
                        className={`lg:hidden absolute top-0 bottom-0 w-px border-l border-dashed z-10 ${
                          isSparrowX ? "border-fuchsia-400/70" : "border-rose-400/70"
                        }`}
                        style={{ left: `${ceilingPct}%` }}
                      />
                      {/* Hatched throttled region when clamped in SparrowX */}
                      {node.throttledZone && (
                        <div
                          aria-hidden="true"
                          className="absolute top-0 bottom-0 border-l border-fuchsia-400/40"
                          style={{
                            left: `${node.throttledZone.start}%`,
                            width: `${node.throttledZone.width}%`,
                            backgroundImage:
                              "repeating-linear-gradient(-45deg, rgba(217,70,239,0.16) 0px, rgba(217,70,239,0.16) 3px, transparent 3px, transparent 7px)",
                          }}
                        />
                      )}
                      {/* Oversold contention bleed overlay on affected neighbours */}
                      {node.oversoldLeak && (
                        <div
                          aria-hidden="true"
                          className="absolute top-0 bottom-0 opacity-70"
                          style={{
                            left: `${node.oversoldLeak.start}%`,
                            width: `${node.oversoldLeak.width}%`,
                            background:
                              "linear-gradient(90deg, rgba(244,63,94,0.24), rgba(244,63,94,0))",
                          }}
                        />
                      )}

                      <svg
                        viewBox="0 0 400 32"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full"
                      >
                        <defs>
                          <linearGradient
                            id={`iso-wave-fill-${uid}-${nodeIdx}`}
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop offset="0%" stopColor={node.waveFill} stopOpacity="1" />
                            <stop offset="100%" stopColor={node.waveFill} stopOpacity="0" />
                          </linearGradient>
                        </defs>
                        {/* Horizontal quota cap guideline inside waveform for the bursting node */}
                        {isSparrowX && node.isNoisy && isBurst && (
                          <line
                            x1="0"
                            y1="9"
                            x2="400"
                            y2="9"
                            stroke="#E879F9"
                            strokeOpacity="0.45"
                            strokeDasharray="4 4"
                            strokeWidth="1"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                        <path
                          d={`${node.wavePath} L400,32 L0,32 Z`}
                          fill={`url(#iso-wave-fill-${uid}-${nodeIdx})`}
                        />
                        <path
                          d={node.wavePath}
                          fill="none"
                          stroke={node.waveStroke}
                          strokeWidth="1.6"
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </div>

                    {/* Horizontal Utilization Bar against the 74% ceiling wall */}
                    <div className="relative h-2 w-full rounded-sm bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${node.barColor}`}
                        style={{ width: `${Math.min(node.barPct, 100)}%` }}
                      />
                      {node.throttledZone && (
                        <div
                          aria-hidden="true"
                          className="absolute top-0 bottom-0"
                          style={{
                            left: `${node.throttledZone.start}%`,
                            width: `${node.throttledZone.width}%`,
                            backgroundImage:
                              "repeating-linear-gradient(-45deg, rgba(232,121,249,0.5) 0px, rgba(232,121,249,0.5) 3px, rgba(168,85,247,0.12) 3px, rgba(168,85,247,0.12) 6px)",
                          }}
                        />
                      )}
                      {/* Mobile ceiling notch */}
                      <span
                        aria-hidden="true"
                        className={`lg:hidden absolute top-0 bottom-0 w-px ${
                          isSparrowX ? "bg-fuchsia-400" : "bg-rose-400"
                        }`}
                        style={{ left: `${ceilingPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Right-side live metrics */}
                  <div className="grid grid-cols-3 gap-2 font-mono text-[10.5px] tabular-nums lg:text-right">
                    <div>
                      <span className="lg:hidden block text-[9px] uppercase text-zinc-500">p99</span>
                      <span
                        className={
                          isOversoldBurst && !node.isNoisy
                            ? "text-rose-300 font-semibold"
                            : "text-zinc-200"
                        }
                      >
                        {node.p99}
                      </span>
                    </div>
                    <div>
                      <span className="lg:hidden block text-[9px] uppercase text-zinc-500">iops</span>
                      <span className="text-zinc-300 whitespace-nowrap">{node.iops}</span>
                    </div>
                    <div>
                      <span className="lg:hidden block text-[9px] uppercase text-zinc-500">steal</span>
                      <span
                        className={
                          node.steal !== "0.0%"
                            ? "text-rose-400 font-semibold"
                            : "text-emerald-400"
                        }
                      >
                        {node.steal}
                      </span>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Concise caption explaining what happened */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10.5px] font-mono text-zinc-400">
          <span>
            {!isBurst
              ? "All 3 tenants operating below allocated limits. Trigger burst to test isolation."
              : isSparrowX
                ? "Burst is capped cleanly at compute-node-04's wall — neighbour p99 stays locked."
                : "No hard cap: compute-node-04 starves shared cores and spikes neighbour latency."}
          </span>
          <span className="text-zinc-500">Click any lane to inspect limits</span>
        </div>
      </div>

      {/* Bottom Live cgroup v2 Kernel Inspector Strip */}
      <div className="border-t border-white/[0.08] bg-[#06070B] font-mono">
        <div className="px-4 py-2 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
          <span className="text-zinc-400 break-all">
            {isSparrowX
              ? `/sys/fs/cgroup/sparrowx/${activeNode.name}/`
              : "/proc/schedstat · shared-host-pool (unisolated)"}
          </span>
          <span
            className={`text-[10px] font-semibold ${
              isSparrowX ? "text-violet-300" : "text-rose-300"
            }`}
          >
            {isSparrowX ? "ENFORCED BY KERNEL" : "CONTENTION DETECTED"}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-white/[0.06] text-[10.5px] tabular-nums">
          <div className="px-3.5 py-2.5">
            <div className="text-[9.5px] text-zinc-500 mb-0.5">cpu.max</div>
            <div className="text-zinc-200 font-medium">{activeNode.cgroup.cpuMax}</div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[9.5px] text-zinc-500 mb-0.5">memory.max</div>
            <div className="text-zinc-200 font-medium">{activeNode.cgroup.memoryMax}</div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[9.5px] text-zinc-500 mb-0.5">io.max</div>
            <div className="text-zinc-200 font-medium">{activeNode.cgroup.ioMax}</div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="text-[9.5px] text-zinc-500 mb-0.5">{activeNode.cgroup.fourthLabel}</div>
            <div
              className={`font-semibold ${
                isOversoldBurst
                  ? "text-rose-300"
                  : activeNode.cgroup.fourthValue === "0"
                    ? "text-emerald-300"
                    : "text-fuchsia-300"
              }`}
            >
              {activeNode.cgroup.fourthValue}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// JUMBO DOT-MATRIX LED COUNTER + STEPPED QUANTIZED SPECTRUM HORIZON GRAPH
// Authentic 5x7 dot-matrix LED glyph renderer paired with an orthogonal
// logic-analyzer staircase & quantized LED brick horizon + regional PoP meters
// =============================================================================

const LED_GLYPHS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ",": ["00", "00", "00", "00", "00", "01", "10"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
};

type TelemetryWindowKey = "all" | "30d" | "24h";

interface TelemetryBucket {
  period: string;
  totalCells: number; // 1..16 vertical quantized LED cells
  scrubCells: number; // 0..totalCells emerald scrubbed band
  requestsText: string;
  scrubbedText: string;
  latencyMs: number;
  burstTag?: string;
}

interface TelemetryWindowDataset {
  label: string;
  totalValue: string;
  primaryCount: string;
  secondaryCount: string;
  passRate: string;
  yAxisTicks: [string, string, string, string];
  xAxisLabels: string[];
  buckets: TelemetryBucket[];
  pops: Array<{
    code: string;
    city: string;
    share: string;
    latency: string;
    reqBlocks: number;
    scrubBlocks: number;
  }>;
}

const BOM_CORRIDOR = estimateFiberLatency({ lat: 19.076, lon: 72.8777 }, "in-mum");
const BLR_CORRIDOR = estimateFiberLatency({ lat: 12.9716, lon: 77.5946 }, "in-mum");
const DEL_CORRIDOR = estimateFiberLatency({ lat: 28.6139, lon: 77.209 }, "in-mum");

const HONEST_CORRIDOR_POPS: TelemetryWindowDataset["pops"] = [
  {
    code: "BOM",
    city: "Mumbai",
    share: "Metro Core",
    latency: `~${BOM_CORRIDOR.typicalMs}ms est.`,
    reqBlocks: 9,
    scrubBlocks: 4,
  },
  {
    code: "BLR",
    city: "Bengaluru",
    share: `${BLR_CORRIDOR.distanceKm} km`,
    latency: `~${BLR_CORRIDOR.typicalMs}ms est.`,
    reqBlocks: 6,
    scrubBlocks: 3,
  },
  {
    code: "DEL",
    city: "New Delhi",
    share: `${DEL_CORRIDOR.distanceKm} km`,
    latency: `~${DEL_CORRIDOR.typicalMs}ms est.`,
    reqBlocks: 5,
    scrubBlocks: 3,
  },
];

const TELEMETRY_WINDOWS: Record<TelemetryWindowKey, TelemetryWindowDataset> = {
  all: {
    label: "All-Time",
    totalValue: "14,820,490",
    primaryCount: "9,412,840",
    secondaryCount: "5,407,650",
    passRate: "99.98%",
    yAxisTicks: ["800k", "600k", "400k", "200k"],
    xAxisLabels: ["2024 Q1", "2024 Q3", "2025 Q1", "2025 Q3", "2026 Q1", "2026 Q3", "LIVE"],
    buckets: [
      { period: "2024 Q1 · W1", totalCells: 2, scrubCells: 1, requestsText: "84,120", scrubbedText: "29,400", latencyMs: 16 },
      { period: "2024 Q1 · W6", totalCells: 3, scrubCells: 1, requestsText: "112,600", scrubbedText: "38,150", latencyMs: 15 },
      { period: "2024 Q2 · W2", totalCells: 3, scrubCells: 1, requestsText: "128,940", scrubbedText: "44,820", latencyMs: 15 },
      { period: "2024 Q2 · W8", totalCells: 4, scrubCells: 2, requestsText: "156,300", scrubbedText: "61,200", latencyMs: 15 },
      { period: "2024 Q3 · W1", totalCells: 4, scrubCells: 1, requestsText: "164,880", scrubbedText: "52,910", latencyMs: 14 },
      { period: "2024 Q3 · W7", totalCells: 5, scrubCells: 2, requestsText: "198,410", scrubbedText: "74,600", latencyMs: 14 },
      { period: "2024 Q4 · W2", totalCells: 6, scrubCells: 2, requestsText: "234,700", scrubbedText: "83,120", latencyMs: 14 },
      { period: "2024 Q4 · W8", totalCells: 5, scrubCells: 2, requestsText: "212,050", scrubbedText: "79,400", latencyMs: 14 },
      { period: "2025 Q1 · W2", totalCells: 7, scrubCells: 3, requestsText: "276,900", scrubbedText: "108,300", latencyMs: 13 },
      { period: "2025 Q1 · W7", totalCells: 6, scrubCells: 2, requestsText: "251,440", scrubbedText: "92,180", latencyMs: 13 },
      { period: "2025 Q2 · W1", totalCells: 8, scrubCells: 3, requestsText: "318,620", scrubbedText: "121,500", latencyMs: 13 },
      { period: "2025 Q2 · W6", totalCells: 9, scrubCells: 4, requestsText: "362,190", scrubbedText: "154,880", latencyMs: 13 },
      { period: "2025 Q3 · W1", totalCells: 8, scrubCells: 3, requestsText: "339,800", scrubbedText: "132,400", latencyMs: 12 },
      { period: "2025 Q3 · W5", totalCells: 11, scrubCells: 6, requestsText: "448,920", scrubbedText: "236,100", latencyMs: 12, burstTag: "SYN + HTTP/2 Burst Scrubbed" },
      { period: "2025 Q3 · W9", totalCells: 9, scrubCells: 4, requestsText: "374,500", scrubbedText: "158,900", latencyMs: 12 },
      { period: "2025 Q4 · W3", totalCells: 10, scrubCells: 4, requestsText: "409,120", scrubbedText: "169,300", latencyMs: 12 },
      { period: "2025 Q4 · W8", totalCells: 11, scrubCells: 4, requestsText: "441,600", scrubbedText: "178,420", latencyMs: 12 },
      { period: "2026 Q1 · W2", totalCells: 10, scrubCells: 4, requestsText: "418,330", scrubbedText: "171,900", latencyMs: 11 },
      { period: "2026 Q1 · W6", totalCells: 12, scrubCells: 5, requestsText: "492,700", scrubbedText: "206,450", latencyMs: 11 },
      { period: "2026 Q1 · W10", totalCells: 11, scrubCells: 5, requestsText: "466,180", scrubbedText: "198,120", latencyMs: 11 },
      { period: "2026 Q2 · W3", totalCells: 13, scrubCells: 5, requestsText: "531,840", scrubbedText: "214,600", latencyMs: 11 },
      { period: "2026 Q2 · W7", totalCells: 12, scrubCells: 5, requestsText: "508,900", scrubbedText: "209,300", latencyMs: 11 },
      { period: "2026 Q2 · W11", totalCells: 14, scrubCells: 6, requestsText: "578,420", scrubbedText: "249,800", latencyMs: 11 },
      { period: "2026 Q3 · W2", totalCells: 13, scrubCells: 5, requestsText: "549,100", scrubbedText: "221,740", latencyMs: 11 },
      { period: "2026 Q3 · W6", totalCells: 15, scrubCells: 7, requestsText: "629,340", scrubbedText: "294,100", latencyMs: 10, burstTag: "Botnet L7 Sweep Blocked" },
      { period: "2026 Q3 · W10", totalCells: 14, scrubCells: 6, requestsText: "591,200", scrubbedText: "256,400", latencyMs: 10 },
      { period: "2026 Q4 · W2", totalCells: 15, scrubCells: 6, requestsText: "638,910", scrubbedText: "268,500", latencyMs: 10 },
      { period: "2026 Q4 · LIVE", totalCells: 16, scrubCells: 7, requestsText: "684,520", scrubbedText: "301,840", latencyMs: 10 },
    ],
    pops: HONEST_CORRIDOR_POPS,
  },
  "30d": {
    label: "30d Window",
    totalValue: "1,948,320",
    primaryCount: "1,284,110",
    secondaryCount: "664,210",
    passRate: "99.99%",
    yAxisTicks: ["96k", "72k", "48k", "24k"],
    xAxisLabels: ["Day 01", "Day 06", "Day 11", "Day 16", "Day 21", "Day 26", "LIVE"],
    buckets: [
      { period: "Nov 02", totalCells: 9, scrubCells: 3, requestsText: "52,400", scrubbedText: "18,900", latencyMs: 11 },
      { period: "Nov 03", totalCells: 10, scrubCells: 4, requestsText: "58,120", scrubbedText: "22,400", latencyMs: 11 },
      { period: "Nov 04", totalCells: 8, scrubCells: 3, requestsText: "47,800", scrubbedText: "17,200", latencyMs: 11 },
      { period: "Nov 05", totalCells: 11, scrubCells: 4, requestsText: "64,900", scrubbedText: "24,100", latencyMs: 10 },
      { period: "Nov 06", totalCells: 10, scrubCells: 3, requestsText: "59,300", scrubbedText: "19,800", latencyMs: 10 },
      { period: "Nov 07", totalCells: 12, scrubCells: 5, requestsText: "71,200", scrubbedText: "29,600", latencyMs: 11 },
      { period: "Nov 08", totalCells: 14, scrubCells: 7, requestsText: "83,450", scrubbedText: "41,200", latencyMs: 11, burstTag: "UDP + WAF Spike Scrubbed" },
      { period: "Nov 09", totalCells: 11, scrubCells: 4, requestsText: "66,100", scrubbedText: "23,700", latencyMs: 10 },
      { period: "Nov 10", totalCells: 10, scrubCells: 4, requestsText: "60,840", scrubbedText: "21,900", latencyMs: 10 },
      { period: "Nov 11", totalCells: 12, scrubCells: 4, requestsText: "70,400", scrubbedText: "24,500", latencyMs: 10 },
      { period: "Nov 12", totalCells: 11, scrubCells: 4, requestsText: "65,920", scrubbedText: "22,800", latencyMs: 10 },
      { period: "Nov 13", totalCells: 13, scrubCells: 5, requestsText: "76,300", scrubbedText: "28,900", latencyMs: 10 },
      { period: "Nov 14", totalCells: 12, scrubCells: 5, requestsText: "72,180", scrubbedText: "27,400", latencyMs: 10 },
      { period: "Nov 15", totalCells: 10, scrubCells: 3, requestsText: "59,600", scrubbedText: "18,600", latencyMs: 10 },
      { period: "Nov 16", totalCells: 11, scrubCells: 4, requestsText: "64,750", scrubbedText: "22,100", latencyMs: 10 },
      { period: "Nov 17", totalCells: 13, scrubCells: 5, requestsText: "77,900", scrubbedText: "30,200", latencyMs: 10 },
      { period: "Nov 18", totalCells: 15, scrubCells: 7, requestsText: "89,120", scrubbedText: "42,800", latencyMs: 11, burstTag: "Credential Stuffing Blocked" },
      { period: "Nov 19", totalCells: 12, scrubCells: 4, requestsText: "71,600", scrubbedText: "24,900", latencyMs: 10 },
      { period: "Nov 20", totalCells: 13, scrubCells: 5, requestsText: "76,840", scrubbedText: "28,300", latencyMs: 10 },
      { period: "Nov 21", totalCells: 12, scrubCells: 4, requestsText: "70,910", scrubbedText: "24,100", latencyMs: 10 },
      { period: "Nov 22", totalCells: 14, scrubCells: 5, requestsText: "82,400", scrubbedText: "30,700", latencyMs: 10 },
      { period: "Nov 23", totalCells: 13, scrubCells: 5, requestsText: "78,150", scrubbedText: "29,100", latencyMs: 10 },
      { period: "Nov 24", totalCells: 14, scrubCells: 6, requestsText: "84,300", scrubbedText: "34,600", latencyMs: 10 },
      { period: "Nov 25", totalCells: 13, scrubCells: 5, requestsText: "79,220", scrubbedText: "28,800", latencyMs: 10 },
      { period: "Nov 26", totalCells: 15, scrubCells: 6, requestsText: "88,700", scrubbedText: "35,900", latencyMs: 10 },
      { period: "Nov 28", totalCells: 14, scrubCells: 5, requestsText: "83,910", scrubbedText: "31,200", latencyMs: 10 },
      { period: "Nov 30", totalCells: 15, scrubCells: 6, requestsText: "90,480", scrubbedText: "36,400", latencyMs: 10 },
      { period: "Dec 01 · LIVE", totalCells: 16, scrubCells: 6, requestsText: "94,620", scrubbedText: "38,150", latencyMs: 9 },
    ],
    pops: HONEST_CORRIDOR_POPS,
  },
  "24h": {
    label: "24h Live",
    totalValue: "84,610",
    primaryCount: "58,940",
    secondaryCount: "25,670",
    passRate: "99.99%",
    yAxisTicks: ["4.8k", "3.6k", "2.4k", "1.2k"],
    xAxisLabels: ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00", "LIVE"],
    buckets: [
      { period: "00:00 UTC", totalCells: 7, scrubCells: 2, requestsText: "2,110", scrubbedText: "620", latencyMs: 9 },
      { period: "00:50 UTC", totalCells: 6, scrubCells: 2, requestsText: "1,890", scrubbedText: "580", latencyMs: 9 },
      { period: "01:40 UTC", totalCells: 6, scrubCells: 2, requestsText: "1,840", scrubbedText: "540", latencyMs: 9 },
      { period: "02:30 UTC", totalCells: 7, scrubCells: 3, requestsText: "2,180", scrubbedText: "890", latencyMs: 9 },
      { period: "03:20 UTC", totalCells: 8, scrubCells: 3, requestsText: "2,460", scrubbedText: "920", latencyMs: 9 },
      { period: "04:10 UTC", totalCells: 9, scrubCells: 3, requestsText: "2,790", scrubbedText: "960", latencyMs: 9 },
      { period: "05:00 UTC", totalCells: 10, scrubCells: 4, requestsText: "3,120", scrubbedText: "1,180", latencyMs: 10 },
      { period: "05:50 UTC", totalCells: 11, scrubCells: 4, requestsText: "3,410", scrubbedText: "1,240", latencyMs: 10 },
      { period: "06:40 UTC", totalCells: 12, scrubCells: 5, requestsText: "3,760", scrubbedText: "1,510", latencyMs: 10 },
      { period: "07:30 UTC", totalCells: 11, scrubCells: 4, requestsText: "3,480", scrubbedText: "1,210", latencyMs: 10 },
      { period: "08:20 UTC", totalCells: 13, scrubCells: 5, requestsText: "4,020", scrubbedText: "1,560", latencyMs: 10 },
      { period: "09:10 UTC", totalCells: 14, scrubCells: 7, requestsText: "4,390", scrubbedText: "2,140", latencyMs: 11, burstTag: "Automated Recon Scrubbed" },
      { period: "10:00 UTC", totalCells: 12, scrubCells: 4, requestsText: "3,710", scrubbedText: "1,280", latencyMs: 10 },
      { period: "10:50 UTC", totalCells: 13, scrubCells: 5, requestsText: "3,980", scrubbedText: "1,490", latencyMs: 10 },
      { period: "11:40 UTC", totalCells: 12, scrubCells: 4, requestsText: "3,690", scrubbedText: "1,230", latencyMs: 10 },
      { period: "12:30 UTC", totalCells: 14, scrubCells: 5, requestsText: "4,280", scrubbedText: "1,590", latencyMs: 10 },
      { period: "13:20 UTC", totalCells: 13, scrubCells: 5, requestsText: "4,050", scrubbedText: "1,520", latencyMs: 10 },
      { period: "14:10 UTC", totalCells: 15, scrubCells: 6, requestsText: "4,560", scrubbedText: "1,840", latencyMs: 10 },
      { period: "15:00 UTC", totalCells: 14, scrubCells: 5, requestsText: "4,310", scrubbedText: "1,610", latencyMs: 10 },
      { period: "15:50 UTC", totalCells: 13, scrubCells: 4, requestsText: "3,990", scrubbedText: "1,290", latencyMs: 9 },
      { period: "16:40 UTC", totalCells: 14, scrubCells: 5, requestsText: "4,290", scrubbedText: "1,580", latencyMs: 9 },
      { period: "17:30 UTC", totalCells: 15, scrubCells: 6, requestsText: "4,610", scrubbedText: "1,870", latencyMs: 10 },
      { period: "18:20 UTC", totalCells: 16, scrubCells: 7, requestsText: "4,890", scrubbedText: "2,190", latencyMs: 10, burstTag: "AI Scraper Wave Mitigated" },
      { period: "19:10 UTC", totalCells: 14, scrubCells: 5, requestsText: "4,340", scrubbedText: "1,620", latencyMs: 9 },
      { period: "20:00 UTC", totalCells: 15, scrubCells: 6, requestsText: "4,580", scrubbedText: "1,810", latencyMs: 9 },
      { period: "21:20 UTC", totalCells: 14, scrubCells: 5, requestsText: "4,320", scrubbedText: "1,590", latencyMs: 9 },
      { period: "22:40 UTC", totalCells: 15, scrubCells: 5, requestsText: "4,620", scrubbedText: "1,690", latencyMs: 9 },
      { period: "LIVE · NOW", totalCells: 16, scrubCells: 6, requestsText: "4,820", scrubbedText: "1,890", latencyMs: 9 },
    ],
    pops: HONEST_CORRIDOR_POPS,
  },
};

/** Builds an orthogonal Manhattan staircase SVG path across quantized columns. */
function buildSteppedPath(
  buckets: TelemetryBucket[],
  pickCells: (b: TelemetryBucket) => number,
  colLeft: (idx: number) => number,
  colWidth: number,
  cellTopY: (cells: number) => number,
): string {
  if (buckets.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < buckets.length; i += 1) {
    const x0 = colLeft(i);
    const x1 = x0 + colWidth;
    const y = cellTopY(pickCells(buckets[i]!));
    if (i === 0) {
      parts.push(`M ${x0.toFixed(1)} ${y.toFixed(1)} H ${x1.toFixed(1)}`);
    } else {
      parts.push(`V ${y.toFixed(1)} H ${x1.toFixed(1)}`);
    }
  }
  return parts.join(" ");
}

const DotMatrixLedCounter = memo(function DotMatrixLedCounter({
  displayValue,
  datasetLabel,
}: {
  displayValue: string;
  datasetLabel: string;
}) {
  const { boardW, boardH, gridRows, gridCols, litSet, pitch } = useMemo(() => {
    const chars = displayValue.split("");
    const padX = 3;
    const padY = 2;
    const colsPerChar = chars.map((ch) => LED_GLYPHS[ch]?.[0]?.length ?? 4);
    const totalContentCols =
      colsPerChar.reduce((acc, n) => acc + n, 0) + Math.max(0, chars.length - 1) * 1;
    const cols = totalContentCols + padX * 2;
    const rows = 7 + padY * 2;
    const lit = new Set<string>();
    let cursorCol = padX;
    for (let i = 0; i < chars.length; i += 1) {
      const glyph = LED_GLYPHS[chars[i]!] ?? LED_GLYPHS["0"]!;
      for (let r = 0; r < glyph.length; r += 1) {
        const rowStr = glyph[r] ?? "";
        for (let c = 0; c < rowStr.length; c += 1) {
          if (rowStr[c] === "1") {
            lit.add(`${cursorCol + c}:${padY + r}`);
          }
        }
      }
      cursorCol += (glyph[0]?.length ?? 5) + 1;
    }
    const cellPitch = 10;
    return {
      boardW: cols * cellPitch + 8,
      boardH: rows * cellPitch + 8,
      gridRows: rows,
      gridCols: cols,
      litSet: lit,
      pitch: cellPitch,
    };
  }, [displayValue]);

  return (
    <svg
      viewBox={`0 0 ${boardW} ${boardH}`}
      role="img"
      aria-label={`${displayValue} total platform requests and mitigated edge events (${datasetLabel})`}
      className="block h-[84px] sm:h-[118px] md:h-[136px] w-auto max-w-full"
    >
      {Array.from({ length: gridRows }).map((_, r) =>
        Array.from({ length: gridCols }).map((__, c) => {
          const isLit = litSet.has(`${c}:${r}`);
          const cx = 4 + c * pitch + pitch / 2;
          const cy = 4 + r * pitch + pitch / 2;
          return (
            <rect
              key={`${c}-${r}`}
              x={cx - (isLit ? 3.3 : 2.3)}
              y={cy - (isLit ? 3.3 : 2.3)}
              width={isLit ? 6.6 : 4.6}
              height={isLit ? 6.6 : 4.6}
              rx={isLit ? 1.5 : 1}
              fill={isLit ? "#5B87FF" : "#18223C"}
              fillOpacity={isLit ? 0.98 : 0.48}
            />
          );
        }),
      )}
    </svg>
  );
});

export function DotMatrixTelemetryBoard({
  value = "14,820,490",
  primaryLabel = "Edge & DB Requests",
  primaryCount = "9,412,840",
  secondaryLabel = "Threats Scrubbed",
  secondaryCount = "5,407,650",
}: {
  value?: string;
  primaryLabel?: string;
  primaryCount?: string;
  secondaryLabel?: string;
  secondaryCount?: string;
}) {
  const pingHintId = useId();
  const [windowKey, setWindowKey] = useState<TelemetryWindowKey>("all");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [isManualProbing, setIsManualProbing] = useState(false);
  const [livePing, setLivePing] = useState<{
    status: "probing" | "live" | "unavailable";
    rttMs: number;
    jitterMs: number;
  }>({ status: "probing", rttMs: 0, jitterMs: 0 });

  const runLivePing = useCallback(async (manual = false) => {
    if (manual) {
      setIsManualProbing(true);
    }
    try {
      const res = await measureLiveHttpPing("/api/infra/latency-probe", 3);
      if (res.status === "success" && res.rttMs > 0) {
        setLivePing({ status: "live", rttMs: res.rttMs, jitterMs: res.jitterMs });
      } else {
        setLivePing({ status: "unavailable", rttMs: 0, jitterMs: 0 });
      }
    } catch {
      setLivePing({ status: "unavailable", rttMs: 0, jitterMs: 0 });
    } finally {
      if (manual) {
        setIsManualProbing(false);
      }
    }
  }, []);

  useEffect(() => {
    void runLivePing(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void runLivePing(false);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [runLivePing]);

  const activeDataset = TELEMETRY_WINDOWS[windowKey];
  const displayValue = windowKey === "all" ? value : activeDataset.totalValue;
  const displayPrimaryCount = windowKey === "all" ? primaryCount : activeDataset.primaryCount;
  const displaySecondaryCount = windowKey === "all" ? secondaryCount : activeDataset.secondaryCount;

  const buckets = activeDataset.buckets;
  const inspectedIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < buckets.length
      ? hoverIdx
      : buckets.length - 1;
  const inspected = buckets[inspectedIdx]!;

  // Quantized Step-Matrix Oscilloscope geometry (28 columns x 16 vertical cells)
  const svgW = 960;
  const svgH = 228;
  const plotLeft = 14;
  const plotRight = 906;
  const plotTop = 18;
  const plotBottom = 210;
  const maxCells = 16;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  const stepX = plotW / buckets.length;
  const brickW = stepX - 4.5;
  const cellPitchY = plotH / maxCells;
  const brickH = cellPitchY - 2.6;

  const colLeft = (idx: number) => plotLeft + idx * stepX;
  const cellTopY = (cells: number) => {
    const clamped = Math.max(0, Math.min(maxCells, cells));
    return plotBottom - clamped * cellPitchY;
  };

  const { totalStepPath, scrubStepPath, burstIdx } = useMemo(() => {
    const cLeft = (idx: number) => plotLeft + idx * (plotW / buckets.length);
    const cTopY = (cells: number) =>
      plotBottom - Math.max(0, Math.min(maxCells, cells)) * cellPitchY;
    return {
      totalStepPath: buildSteppedPath(buckets, (b) => b.totalCells, cLeft, brickW, cTopY),
      scrubStepPath: buildSteppedPath(buckets, (b) => b.scrubCells, cLeft, brickW, cTopY),
      burstIdx: buckets.findIndex((b) => Boolean(b.burstTag)),
    };
  }, [buckets, brickW, cellPitchY, plotW]);

  return (
    <div className="spx-dot-canvas space-y-6 min-w-0">
      {/* Top Row: Jumbo LED Dot-Matrix Counter + Window Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 min-w-0">
        <div className="space-y-4 min-w-0">
          <div className="inline-block max-w-full overflow-x-auto rounded-md border border-white/[0.08] bg-[#080B14] p-2 sm:p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
            <DotMatrixLedCounter
              displayValue={displayValue}
              datasetLabel={activeDataset.label}
            />
          </div>

          {/* Telemetry Legend Row */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono text-zinc-400 tabular-nums">
            <span className="inline-flex items-center gap-2">
              <DotGridMiniIcon tone="blue" className="size-2.5" />
              <span>{primaryLabel}</span>
              <span className="text-zinc-200 font-semibold">{displayPrimaryCount}</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <DotGridMiniIcon tone="emerald" className="size-2.5" />
              <span>{secondaryLabel}</span>
              <span className="text-zinc-200 font-semibold">{displaySecondaryCount}</span>
            </span>
            <span className="inline-flex items-center gap-2 text-zinc-500">
              <span
                aria-hidden="true"
                className="inline-block size-1.5 rounded-full bg-emerald-400 spx-dot-breathe"
              />
              <span>Clean Pass</span>
              <span className="text-emerald-300 font-semibold">{activeDataset.passRate}</span>
            </span>
          </div>
        </div>

        {/* Timeframe Switcher (same obsidian hairline chrome) */}
        <div
          role="group"
          aria-label="Telemetry time window"
          className="inline-flex self-start lg:self-end items-center gap-1 rounded-md border border-white/[0.08] bg-[#080B14] p-1 font-mono text-[11px]"
        >
          {(["all", "30d", "24h"] as const).map((key) => {
            const isSelected = windowKey === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  setWindowKey(key);
                  setHoverIdx(null);
                }}
                className={`min-h-7 px-3 py-1 rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B87FF] ${
                  isSelected
                    ? "bg-[#5B87FF]/18 text-white border border-[#5B87FF]/45"
                    : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                }`}
              >
                {TELEMETRY_WINDOWS[key].label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Stepped Quantized Matrix Horizon Frame */}
      <figure className="rounded-md border border-white/[0.08] bg-[#080B14]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] overflow-hidden">
        {/* Live Crosshair Readout Strip */}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 border-b border-white/[0.08] bg-[#06080F] px-3.5 sm:px-5 py-2.5 text-[11px] font-mono tabular-nums">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-block size-2 rounded-[2px] bg-[#5B87FF]"
            />
            <span className="text-zinc-200 font-semibold">{inspected.period}</span>
            {inspected.burstTag ? (
              <span className="rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                {inspected.burstTag}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-zinc-400">
            <span>
              Routed <strong className="text-[#93B4FF] font-semibold">{inspected.requestsText}</strong>
            </span>
            <span>
              Scrubbed <strong className="text-emerald-300 font-semibold">{inspected.scrubbedText}</strong>
            </span>
            <span className="text-zinc-500">
              {livePing.status === "live" ? (
                <>
                  Live RTT{" "}
                  <strong
                    className={
                      livePing.rttMs > 120
                        ? "text-amber-300 font-semibold tabular-nums"
                        : "text-emerald-300 font-semibold tabular-nums"
                    }
                  >
                    {livePing.rttMs}ms
                  </strong>{" "}
                  <span className="text-zinc-500 tabular-nums">±{livePing.jitterMs}ms</span>
                </>
              ) : livePing.status === "probing" ? (
                <>
                  Live RTT <strong className="text-zinc-300 font-semibold">probing…</strong>
                </>
              ) : (
                <>
                  Mumbai Hub{" "}
                  <strong className="text-zinc-300 font-semibold tabular-nums">
                    ~{BOM_CORRIDOR.typicalMs}ms
                  </strong>
                </>
              )}
            </span>
          </div>
        </div>

        {/* Stepped Quantized LED Brick + Manhattan Oscilloscope SVG */}
        <div
          className="px-2 sm:px-4 pt-3 pb-2"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            aria-hidden="true"
            className="block w-full h-[180px] sm:h-[228px]"
          >
            {/* Horizontal quantized reference grid lines + right-side Y-axis scale */}
            {[0.25, 0.5, 0.75, 1].map((ratio, idx) => {
              const y = plotBottom - ratio * plotH;
              const tickLabel = activeDataset.yAxisTicks[3 - idx] ?? "";
              return (
                <g key={ratio}>
                  <line
                    x1={plotLeft}
                    y1={y}
                    x2={plotRight}
                    y2={y}
                    stroke="rgba(255,255,255,0.07)"
                    strokeWidth="1"
                    strokeDasharray="3 5"
                  />
                  <text
                    x={svgW - 10}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#71717A"
                    fontSize="10"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
                  >
                    {tickLabel}
                  </text>
                </g>
              );
            })}

            {/* Solid zero baseline */}
            <line
              x1={plotLeft}
              y1={plotBottom}
              x2={plotRight}
              y2={plotBottom}
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />

            {/* Quantized LED Bricks (unlit lattice + emerald scrubbed band + cobalt routed band) */}
            {buckets.map((b, colIdx) => {
              const x = colLeft(colIdx);
              const isInspected = colIdx === inspectedIdx;

              return (
                <g key={b.period}>
                  {/* Active inspection reticle */}
                  {isInspected ? (
                    <rect
                      x={x - 2}
                      y={plotTop - 6}
                      width={brickW + 4}
                      height={plotH + 8}
                      rx="2"
                      fill="rgba(91,135,255,0.07)"
                    />
                  ) : null}

                  {Array.from({ length: maxCells }).map((_, cellIdx) => {
                    const level = cellIdx + 1;
                    const y = plotBottom - level * cellPitchY + 1.3;
                    const isScrubBand = level <= b.scrubCells;
                    const isCleanBand = level > b.scrubCells && level <= b.totalCells;

                    let fill = "#141D33";
                    let fillOpacity = 0.34;

                    if (isScrubBand) {
                      const ratio = level / Math.max(1, b.scrubCells);
                      fill = level === b.scrubCells ? "#6EE7B7" : "#10B981";
                      fillOpacity = (isInspected ? 0.55 : 0.34) + ratio * 0.42;
                    } else if (isCleanBand) {
                      const span = Math.max(1, b.totalCells - b.scrubCells);
                      const ratio = (level - b.scrubCells) / span;
                      fill = level === b.totalCells ? "#93B4FF" : "#5B87FF";
                      fillOpacity = (isInspected ? 0.52 : 0.3) + ratio * 0.46;
                    }

                    return (
                      <rect
                        key={cellIdx}
                        x={x}
                        y={y}
                        width={brickW}
                        height={brickH}
                        rx="1.2"
                        fill={fill}
                        fillOpacity={Math.min(0.98, fillOpacity)}
                      />
                    );
                  })}

                  {/* Interactive hover/scrub hit column */}
                  <rect
                    x={x - 2}
                    y={0}
                    width={stepX}
                    height={svgH}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoverIdx(colIdx)}
                  />
                </g>
              );
            })}

            {/* Orthogonal Manhattan Staircase Crest — Total Edge & DB Traffic */}
            <path
              d={totalStepPath}
              fill="none"
              stroke="#93B4FF"
              strokeWidth="1.75"
              strokeLinejoin="miter"
            />

            {/* Orthogonal Manhattan Staircase Crest — Scrubbed Threat Band */}
            <path
              d={scrubStepPath}
              fill="none"
              stroke="#34D399"
              strokeWidth="1.4"
              strokeDasharray="4 2"
              strokeLinejoin="miter"
            />

            {/* Burst mitigation callout marker on peak anomaly */}
            {burstIdx >= 0 ? (
              <g transform={`translate(${(colLeft(burstIdx) + brickW / 2).toFixed(1)}, ${(cellTopY(buckets[burstIdx]!.totalCells) - 8).toFixed(1)})`}>
                <rect x="-3.5" y="-3.5" width="7" height="7" rx="1.2" fill="#10B981" />
                <rect x="-1.5" y="-1.5" width="3" height="3" fill="#ECFDF5" />
              </g>
            ) : null}

            {/* Active cursor crest beacons */}
            <g>
              <line
                x1={colLeft(inspectedIdx) + brickW / 2}
                y1={plotTop - 4}
                x2={colLeft(inspectedIdx) + brickW / 2}
                y2={plotBottom}
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="1"
                strokeDasharray="2 3"
                pointerEvents="none"
              />
              <rect
                x={colLeft(inspectedIdx) + brickW / 2 - 3.5}
                y={cellTopY(inspected.totalCells) - 3.5}
                width="7"
                height="7"
                rx="1.4"
                fill="#FFFFFF"
                stroke="#5B87FF"
                strokeWidth="1.5"
                pointerEvents="none"
              />
              <rect
                x={colLeft(inspectedIdx) + brickW / 2 - 3}
                y={cellTopY(inspected.scrubCells) - 3}
                width="6"
                height="6"
                rx="1.2"
                fill="#6EE7B7"
                stroke="#064E3B"
                strokeWidth="1.2"
                pointerEvents="none"
              />
            </g>
          </svg>

          {/* X-Axis Timeline Row */}
          <div className="flex items-center justify-between px-1 sm:px-2 pt-2 pb-1 text-[10px] sm:text-[11px] font-mono text-zinc-500 border-t border-white/[0.06] tabular-nums gap-1">
            {activeDataset.xAxisLabels.map((label, idx) => (
              <span
                key={label}
                className={`${idx % 2 === 1 && label !== "LIVE" ? "hidden sm:inline" : ""} ${
                  label === "LIVE" ? "text-emerald-400 font-semibold" : ""
                }`.trim() || undefined}
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Live Client Ping + Honest Fiber Corridor Block Meters (4 architectural sub-cells) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] divide-y lg:divide-y-0 sm:divide-x divide-white/[0.08] bg-[#06080F]/90 font-mono">
          {/* Cell 1: Real Live Browser-to-Server RTT (click to re-ping) */}
          {(() => {
            const totalSegments = 14;
            const isMeasuring = isManualProbing || livePing.status === "probing";
            const liveReqBlocks =
              livePing.status === "live"
                ? Math.max(2, Math.min(10, Math.round(10 - Math.min(8, livePing.rttMs / 25))))
                : 0;
            const liveScrubBlocks =
              livePing.status === "live" ? Math.max(1, Math.min(3, Math.round(liveReqBlocks / 3))) : 0;
            const isHighRtt = livePing.status === "live" && livePing.rttMs > 120;
            return (
              <button
                type="button"
                onClick={() => void runLivePing(true)}
                aria-busy={isMeasuring}
                aria-describedby={pingHintId}
                className="group px-3.5 sm:px-4 py-3 space-y-2 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                  <span className="inline-flex items-center gap-1.5 text-zinc-200 font-semibold">
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${
                        isMeasuring
                          ? "bg-[#5B87FF] animate-pulse"
                          : livePing.status === "live"
                            ? isHighRtt
                              ? "bg-amber-400"
                              : "bg-emerald-400 animate-pulse"
                            : "bg-zinc-500"
                      }`}
                    />
                    YOU <span className="text-zinc-500 font-normal">· Live Ping</span>
                  </span>
                  <span className="text-zinc-400" aria-live="polite">
                    {isMeasuring ? (
                      <span className="text-[#93B4FF]">testing…</span>
                    ) : livePing.status === "live" ? (
                      <>
                        ±{livePing.jitterMs}ms{" "}
                        <span className={isHighRtt ? "text-amber-300" : "text-emerald-400/90"}>
                          ({livePing.rttMs}ms)
                        </span>
                      </>
                    ) : (
                      <span className="text-zinc-400 underline">retry</span>
                    )}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="grid grid-cols-14 gap-[3px]"
                  style={{ gridTemplateColumns: "repeat(14, minmax(0, 1fr))" }}
                >
                  {Array.from({ length: totalSegments }).map((_, sIdx) => {
                    const isReq = sIdx < liveReqBlocks;
                    const isScrub = !isReq && sIdx < liveReqBlocks + liveScrubBlocks;
                    return (
                      <span
                        key={sIdx}
                        className={`h-1.5 rounded-[1px] transition-colors ${
                          isReq
                            ? "bg-[#5B87FF]"
                            : isScrub
                              ? isHighRtt
                                ? "bg-amber-400/85"
                                : "bg-emerald-400/85"
                              : "bg-[#18223C]/65"
                        }`}
                      />
                    );
                  })}
                </div>
                <div
                  id={pingHintId}
                  className="flex items-center justify-between gap-2 text-[10px] tracking-tight text-[#7DA4FF] group-hover:text-white transition-colors"
                >
                  <span>
                    {isMeasuring
                      ? "Measuring ping from your machine…"
                      : "Click to get your ping from your machine"}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`inline-block shrink-0 ${isMeasuring ? "animate-spin text-white" : "opacity-80 group-hover:opacity-100"}`}
                  >
                    ↻
                  </span>
                </div>
              </button>
            );
          })()}

          {/* Cells 2-4: Honest Physics-Based India Optical Fiber Corridor Estimates to Mumbai */}
          {activeDataset.pops.map((pop) => {
            const totalSegments = 14;
            return (
              <div key={pop.code} className="px-3.5 sm:px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                  <span className="text-zinc-200 font-semibold">
                    {pop.code} <span className="text-zinc-500 font-normal">· {pop.city}</span>
                  </span>
                  <span className="text-zinc-400">
                    {pop.share} <span className="text-emerald-400/90">({pop.latency})</span>
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="grid grid-cols-14 gap-[3px]"
                  style={{ gridTemplateColumns: "repeat(14, minmax(0, 1fr))" }}
                >
                  {Array.from({ length: totalSegments }).map((_, sIdx) => {
                    const isReq = sIdx < pop.reqBlocks;
                    const isScrub = !isReq && sIdx < pop.reqBlocks + pop.scrubBlocks;
                    return (
                      <span
                        key={sIdx}
                        className={`h-1.5 rounded-[1px] ${
                          isReq
                            ? "bg-[#5B87FF]"
                            : isScrub
                              ? "bg-emerald-400/85"
                              : "bg-[#18223C]/65"
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <figcaption className="sr-only">
          SparrowX telemetry ({activeDataset.label}):{" "}
          {displayValue} total events ({displayPrimaryCount} {primaryLabel}, {displaySecondaryCount}{" "}
          {secondaryLabel}, {activeDataset.passRate} clean pass rate). Live client round-trip latency:{" "}
          {livePing.status === "live" ? `${livePing.rttMs}ms (±${livePing.jitterMs}ms)` : livePing.status}.
        </figcaption>

        {/* Accessible semantic data table alternative for screen readers */}
        <table className="sr-only">
          <caption>SparrowX Live Client Latency &amp; India Fiber Corridors</caption>
          <thead>
            <tr>
              <th scope="col">Origin</th>
              <th scope="col">Corridor / Jitter</th>
              <th scope="col">Latency</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">YOU (Live Browser Ping)</th>
              <td>{livePing.status === "live" ? `±${livePing.jitterMs}ms jitter` : livePing.status}</td>
              <td>{livePing.status === "live" ? `${livePing.rttMs}ms` : livePing.status}</td>
            </tr>
            {activeDataset.pops.map((pop) => (
              <tr key={pop.code}>
                <th scope="row">
                  {pop.code} ({pop.city})
                </th>
                <td>{pop.share}</td>
                <td>{pop.latency}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
    </div>
  );
}
