import React, { useId, useState } from "react";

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
  tone = "blue",
  variant = "radial",
  className = "",
}: {
  tone?: DotAccentTone;
  variant?: "radial" | "streaks" | "orbit" | "diagonal";
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const { primary, secondary } = TONE_RGB[tone];

  return (
    <div
      aria-hidden="true"
      className={`spx-dot-canvas pointer-events-none select-none overflow-hidden ${className}`}
    >
      <svg
        viewBox="0 0 600 400"
        preserveAspectRatio="xMidYMid slice"
        className="block w-full h-full"
      >
        <defs>
          <pattern
            id={`wash-dots-${uid}`}
            width="7"
            height="7"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2" cy="2" r="1" fill={primary} />
          </pattern>

          <pattern
            id={`wash-streaks-${uid}`}
            width="14"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="3" cy="6" r="1.15" fill={secondary} fillOpacity="0.95" />
            <circle cx="3" cy="13" r="1.05" fill={primary} fillOpacity="0.7" />
            <circle cx="3" cy="20" r="0.95" fill={primary} fillOpacity="0.42" />
            <circle cx="3" cy="27" r="0.85" fill={primary} fillOpacity="0.18" />
            <circle cx="10" cy="22" r="1.1" fill={secondary} fillOpacity="0.8" />
            <circle cx="10" cy="29" r="0.95" fill={primary} fillOpacity="0.45" />
            <circle cx="10" cy="36" r="0.85" fill={primary} fillOpacity="0.2" />
          </pattern>

          <radialGradient id={`wash-rad-${uid}`} cx="72%" cy="32%" r="68%">
            <stop offset="0%" stopColor="white" stopOpacity="0.95" />
            <stop offset="55%" stopColor="white" stopOpacity="0.32" />
            <stop offset="100%" stopColor="black" stopOpacity="0" />
          </radialGradient>

          <linearGradient id={`wash-diag-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="black" />
            <stop offset="35%" stopColor="white" stopOpacity="0.72" />
            <stop offset="68%" stopColor="white" stopOpacity="0.24" />
            <stop offset="100%" stopColor="black" />
          </linearGradient>

          <mask id={`wash-mask-${uid}`}>
            <rect
              width="600"
              height="400"
              fill={variant === "diagonal" ? `url(#wash-diag-${uid})` : `url(#wash-rad-${uid})`}
            />
          </mask>
        </defs>

        {variant === "orbit" ? (
          <g opacity="0.72">
            {[95, 145, 195, 245, 295].map((r, idx) => (
              <circle
                key={r}
                cx="310"
                cy="365"
                r={r}
                fill="none"
                stroke={idx % 2 === 0 ? secondary : primary}
                strokeWidth={idx === 1 ? "2.4" : "1.6"}
                strokeDasharray={idx % 2 === 0 ? "2 6" : "2 9"}
                strokeOpacity={0.55 - idx * 0.08}
              />
            ))}
            <rect
              width="600"
              height="400"
              fill={`url(#wash-dots-${uid})`}
              mask={`url(#wash-mask-${uid})`}
              opacity="0.25"
            />
          </g>
        ) : variant === "streaks" ? (
          <rect
            width="600"
            height="400"
            fill={`url(#wash-streaks-${uid})`}
            mask={`url(#wash-mask-${uid})`}
            opacity="0.7"
          />
        ) : (
          <>
            <ellipse
              cx={variant === "diagonal" ? "340" : "440"}
              cy={variant === "diagonal" ? "200" : "130"}
              rx="280"
              ry="190"
              fill={primary}
              fillOpacity="0.09"
            />
            <rect
              width="600"
              height="400"
              fill={`url(#wash-dots-${uid})`}
              mask={`url(#wash-mask-${uid})`}
              opacity="0.52"
            />
          </>
        )}
      </svg>
    </div>
  );
}

/**
 * Chapter 1 Visual: Bare-metal & container hardware isolation cluster schematic
 * with live dotted CPU/RAM quota ceiling bars beneath each node.
 */
export function IsolationSchematicArt() {
  const uid = useId().replace(/:/g, "");
  const [selectedIdx, setSelectedIdx] = useState<number>(1);
  const [burstSimulated, setBurstSimulated] = useState<boolean>(true);

  const nodes = [
    {
      name: "pg-sg-01",
      role: "PostgreSQL 16 · ECC",
      state: burstSimulated ? "isolated · 0% steal" : "idle",
      atQuota: false,
      filledCols: 6,
      totalCols: 24,
      usageLabel: "24% of 200%",
      nvmeIops: "18.4k IOPS",
    },
    {
      name: "ryzen-node-04",
      role: "Ryzen 9 9950X · KVM",
      state: burstSimulated ? "clamped at quota" : "nominal",
      atQuota: burstSimulated,
      filledCols: burstSimulated ? 24 : 9,
      totalCols: 24,
      usageLabel: burstSimulated ? "400% of 400%" : "148% of 400%",
      nvmeIops: burstSimulated ? "64.0k IOPS (cap)" : "22.1k IOPS",
    },
    {
      name: "deploy-syd-02",
      role: "Docker OCI · Edge",
      state: burstSimulated ? "isolated · 0% steal" : "idle",
      atQuota: false,
      filledCols: 4,
      totalCols: 24,
      usageLabel: "18% of 100%",
      nvmeIops: "11.2k IOPS",
    },
  ];

  const activeNode = nodes[selectedIdx] ?? nodes[1]!;

  return (
    <div className="spx-dot-canvas flex flex-col h-full justify-between bg-[#07080D]">
      {/* Interactive Stage Control Bar */}
      <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#06070B]/90 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        <div className="flex items-center gap-2 text-zinc-300">
          <span
            className={`size-2 rounded-full ${
              burstSimulated ? "bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.8)]" : "bg-emerald-400"
            }`}
            aria-hidden="true"
          />
          <span className="text-white font-semibold">{activeNode.name}</span>
          <span className="text-zinc-500 hidden sm:inline">· {activeNode.role}</span>
          <span className="text-violet-300 text-[10px]">{activeNode.nvmeIops}</span>
        </div>
        <button
          type="button"
          onClick={() => setBurstSimulated((prev) => !prev)}
          className={`px-2.5 py-1 rounded-md border text-[10px] font-semibold transition-all cursor-pointer ${
            burstSimulated
              ? "border-fuchsia-400/45 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25"
              : "border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
          }`}
        >
          {burstSimulated ? "Release Stress Test" : "Simulate Tenant Burst"}
        </button>
      </div>

      {/* Isometric Bare-Metal Isolation Stage */}
      <div className="relative flex-1 min-h-[260px] sm:min-h-[320px] overflow-hidden">
        <svg
          viewBox="0 0 640 360"
          fill="none"
          aria-hidden="true"
          className="w-full h-full object-cover"
        >
          <defs>
            <pattern
              id={`iso-bg-dots-${uid}`}
              width="10"
              height="10"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="0.85" fill="#94A3B8" fillOpacity="0.24" />
            </pattern>
            <pattern
              id={`iso-burst-dots-${uid}`}
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1.05" fill={burstSimulated ? "#A855F7" : "#10B981"} />
            </pattern>
            <radialGradient id={`iso-burst-glow-${uid}`} cx="52%" cy="42%" r="34%">
              <stop offset="0%" stopColor={burstSimulated ? "#8B5CF6" : "#10B981"} stopOpacity={burstSimulated ? "0.45" : "0.26"} />
              <stop offset="52%" stopColor="#38BDF8" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#07080D" stopOpacity="0" />
            </radialGradient>
            <mask id={`iso-burst-mask-${uid}`}>
              <circle cx="332" cy="146" r="138" fill={`url(#iso-burst-glow-${uid})`} />
            </mask>
          </defs>

          {/* Subtle dotted starfield backdrop */}
          <rect width="640" height="360" fill={`url(#iso-bg-dots-${uid})`} />

          {/* Contained telemetry burst behind the center high-load node */}
          <rect width="640" height="360" fill={`url(#iso-burst-glow-${uid})`} />
          <rect
            width="640"
            height="360"
            fill={`url(#iso-burst-dots-${uid})`}
            mask={`url(#iso-burst-mask-${uid})`}
            opacity="0.85"
          />

          {/* Isometric bare-metal rack bus platform */}
          <polygon
            points="72,216 320,332 568,216 320,104"
            fill="#0D1018"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="1"
          />
          <polygon
            points="72,216 320,332 320,348 72,232"
            fill="#090B12"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          <polygon
            points="568,216 320,332 320,348 568,232"
            fill="#0B0E17"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          {/* Dashed interconnect lane */}
          <line
            x1="126"
            y1="214"
            x2="340"
            y2="314"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1"
            strokeDasharray="6 8"
          />

          {/* Isolation boundary walls between tenants */}
          <line
            x1="240"
            y1="142"
            x2="322"
            y2="180"
            stroke="#8B5CF6"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />
          <line
            x1="408"
            y1="176"
            x2="486"
            y2="212"
            stroke="#8B5CF6"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />

          {/* Node 1 (Left — Quiet PostgreSQL tenant) */}
          <g
            transform={selectedIdx === 0 ? "translate(152, 106)" : "translate(152, 114)"}
            className="cursor-pointer transition-transform duration-200"
            onClick={() => setSelectedIdx(0)}
          >
            <polygon
              points="0,34 52,10 104,34 52,58"
              fill={selectedIdx === 0 ? "#242D46" : "#1C2233"}
              stroke={selectedIdx === 0 ? "#38BDF8" : "rgba(255,255,255,0.16)"}
              strokeWidth={selectedIdx === 0 ? "1.6" : "1"}
            />
            <polygon points="0,34 52,58 52,110 0,86" fill="#121622" stroke="rgba(255,255,255,0.1)" />
            <polygon points="104,34 52,58 52,110 104,86" fill="#161B2A" stroke="rgba(255,255,255,0.1)" />
            <rect x="16" y="56" width="12" height="5" rx="1" fill="#10B981" fillOpacity="0.85" transform="skewY(24)" />
            <rect x="34" y="64" width="8" height="5" rx="1" fill="#38BDF8" fillOpacity="0.65" transform="skewY(24)" />
            <rect x="66" y="92" width="14" height="5" rx="1" fill="#F59E0B" fillOpacity="0.6" transform="skewY(-24)" />
          </g>

          {/* Node 2 (Center — Bursting Tenant Clamped at Hard cgroups Quota) */}
          <g
            transform={selectedIdx === 1 ? "translate(268, 112)" : "translate(268, 120)"}
            className="cursor-pointer transition-transform duration-200"
            onClick={() => setSelectedIdx(1)}
          >
            <polygon
              points="-8,42 74,4 156,42 74,80"
              fill="none"
              stroke={burstSimulated ? "#A855F7" : "#10B981"}
              strokeOpacity="0.65"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            <polygon
              points="0,42 74,8 148,42 74,76"
              fill={selectedIdx === 1 ? "#2A3250" : "#232940"}
              stroke={burstSimulated ? "rgba(196,181,253,0.65)" : "rgba(52,211,153,0.6)"}
              strokeWidth={selectedIdx === 1 ? "1.6" : "1"}
            />
            <polygon points="0,42 74,76 74,146 0,112" fill="#151928" stroke="rgba(168,85,247,0.35)" />
            <polygon points="148,42 74,76 74,146 148,112" fill="#1A2033" stroke="rgba(168,85,247,0.35)" />
            <rect x="14" y="64" width="16" height="10" rx="1.5" fill={burstSimulated ? "#FBBF24" : "#10B981"} transform="skewY(24)" />
            <rect x="38" y="75" width="16" height="10" rx="1.5" fill={burstSimulated ? "#F59E0B" : "#38BDF8"} transform="skewY(24)" />
            <rect x="14" y="84" width="16" height="10" rx="1.5" fill={burstSimulated ? "#A855F7" : "#10B981"} fillOpacity={burstSimulated ? "1" : "0.45"} transform="skewY(24)" />
            <rect x="38" y="95" width="16" height="10" rx="1.5" fill={burstSimulated ? "#FBBF24" : "#38BDF8"} fillOpacity={burstSimulated ? "1" : "0.4"} transform="skewY(24)" />
            <rect x="92" y="138" width="18" height="10" rx="1.5" fill={burstSimulated ? "#FBBF24" : "#10B981"} transform="skewY(-24)" />
            <rect x="116" y="127" width="16" height="10" rx="1.5" fill={burstSimulated ? "#C084FC" : "#38BDF8"} transform="skewY(-24)" />
            <g transform="translate(22, -18)">
              <rect
                width="104"
                height="20"
                rx="4"
                fill="#0B0D14"
                stroke={burstSimulated ? "#A855F7" : "#10B981"}
                strokeOpacity="0.7"
              />
              <text
                x="52"
                y="13"
                textAnchor="middle"
                fill={burstSimulated ? "#E9D5FF" : "#A7F3D0"}
                fontSize="8.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {burstSimulated ? "CGROUPS CLAMPED" : "NOMINAL LOAD"}
              </text>
            </g>
          </g>

          {/* Node 3 (Right — Quiet Edge App tenant) */}
          <g
            transform={selectedIdx === 2 ? "translate(426, 168)" : "translate(426, 176)"}
            className="cursor-pointer transition-transform duration-200"
            onClick={() => setSelectedIdx(2)}
          >
            <polygon
              points="0,28 44,8 88,28 44,48"
              fill={selectedIdx === 2 ? "#242D46" : "#1C2233"}
              stroke={selectedIdx === 2 ? "#38BDF8" : "rgba(255,255,255,0.16)"}
              strokeWidth={selectedIdx === 2 ? "1.6" : "1"}
            />
            <polygon points="0,28 44,48 44,96 0,76" fill="#121622" stroke="rgba(255,255,255,0.1)" />
            <polygon points="88,28 44,48 44,96 88,76" fill="#161B2A" stroke="rgba(255,255,255,0.1)" />
            <rect x="14" y="48" width="10" height="5" rx="1" fill="#10B981" fillOpacity="0.8" transform="skewY(24)" />
            <rect x="56" y="76" width="12" height="5" rx="1" fill="#F59E0B" fillOpacity="0.55" transform="skewY(-24)" />
          </g>

          <text
            x="616"
            y="28"
            textAnchor="end"
            fill="#64748B"
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
          >
            PROXMOX KVM + CGROUPS V2 · CLICK NODE
          </text>
        </svg>
      </div>

      {/* Interactive Clickable Quota Readout Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border-t border-white/[0.08] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] bg-[#06070B]">
        {nodes.map((node, nodeIdx) => {
          const isSelected = selectedIdx === nodeIdx;
          return (
            <button
              key={node.name}
              type="button"
              onClick={() => setSelectedIdx(nodeIdx)}
              aria-pressed={isSelected}
              className={`p-3.5 space-y-2.5 font-mono text-left transition-colors cursor-pointer ${
                isSelected ? "bg-white/[0.04]" : "hover:bg-white/[0.02]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className={isSelected ? "text-white font-semibold truncate" : "text-zinc-300 truncate"}>
                  {node.name}
                </span>
                <span
                  className={
                    node.atQuota
                      ? "text-fuchsia-400 font-semibold shrink-0"
                      : "text-emerald-400/90 shrink-0"
                  }
                >
                  {node.state}
                </span>
              </div>

              {/* 3-row dotted utilization matrix */}
              <div
                className="grid gap-[3px] py-1"
                style={{ gridTemplateColumns: `repeat(${node.totalCols}, minmax(0, 1fr))` }}
                aria-hidden="true"
              >
                {Array.from({ length: node.totalCols * 3 }).map((_, idx) => {
                  const col = idx % node.totalCols;
                  const row = Math.floor(idx / node.totalCols);
                  const isActive = node.atQuota
                    ? true
                    : col >= node.totalCols - node.filledCols && row >= 1;
                  const isClampedZone = node.atQuota && col >= 13;
                  return (
                    <span
                      key={idx}
                      className={`size-[3px] rounded-full transition-colors duration-200 ${
                        isClampedZone
                          ? "bg-fuchsia-500"
                          : isActive
                            ? node.atQuota
                              ? "bg-zinc-200"
                              : "bg-sky-400"
                            : "bg-white/10"
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
                <span>{node.usageLabel}</span>
                <span>{node.atQuota ? "throttled" : "protected"}</span>
              </div>
            </button>
          );
        })}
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
    pops: [
      { code: "BOM", city: "Mumbai", share: "42%", latency: "8ms", reqBlocks: 8, scrubBlocks: 4 },
      { code: "MAA", city: "Chennai", share: "24%", latency: "10ms", reqBlocks: 6, scrubBlocks: 3 },
      { code: "SIN", city: "Singapore", share: "19%", latency: "22ms", reqBlocks: 5, scrubBlocks: 3 },
      { code: "FRA", city: "Frankfurt", share: "15%", latency: "34ms", reqBlocks: 4, scrubBlocks: 2 },
    ],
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
    pops: [
      { code: "BOM", city: "Mumbai", share: "44%", latency: "8ms", reqBlocks: 9, scrubBlocks: 4 },
      { code: "MAA", city: "Chennai", share: "25%", latency: "9ms", reqBlocks: 6, scrubBlocks: 3 },
      { code: "SIN", city: "Singapore", share: "18%", latency: "21ms", reqBlocks: 5, scrubBlocks: 2 },
      { code: "FRA", city: "Frankfurt", share: "13%", latency: "33ms", reqBlocks: 4, scrubBlocks: 2 },
    ],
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
    pops: [
      { code: "BOM", city: "Mumbai", share: "46%", latency: "8ms", reqBlocks: 9, scrubBlocks: 4 },
      { code: "MAA", city: "Chennai", share: "24%", latency: "9ms", reqBlocks: 6, scrubBlocks: 3 },
      { code: "SIN", city: "Singapore", share: "17%", latency: "21ms", reqBlocks: 5, scrubBlocks: 2 },
      { code: "FRA", city: "Frankfurt", share: "13%", latency: "32ms", reqBlocks: 4, scrubBlocks: 2 },
    ],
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
  const [windowKey, setWindowKey] = useState<TelemetryWindowKey>("all");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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

  // Build crisp 2D dot matrix grid for the jumbo LED counter
  const chars = displayValue.split("");
  const padX = 3;
  const padY = 2;
  const colsPerChar = chars.map((ch) => (LED_GLYPHS[ch]?.[0]?.length ?? 4));
  const totalContentCols =
    colsPerChar.reduce((acc, n) => acc + n, 0) + Math.max(0, chars.length - 1) * 1;
  const gridCols = totalContentCols + padX * 2;
  const gridRows = 7 + padY * 2;

  const litSet = new Set<string>();
  let cursorCol = padX;
  for (let i = 0; i < chars.length; i += 1) {
    const glyph = LED_GLYPHS[chars[i]!] ?? LED_GLYPHS["0"]!;
    for (let r = 0; r < glyph.length; r += 1) {
      const rowStr = glyph[r] ?? "";
      for (let c = 0; c < rowStr.length; c += 1) {
        if (rowStr[c] === "1") {
          litSet.add(`${cursorCol + c}:${padY + r}`);
        }
      }
    }
    cursorCol += (glyph[0]?.length ?? 5) + 1;
  }

  const pitch = 10;
  const boardW = gridCols * pitch + 8;
  const boardH = gridRows * pitch + 8;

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

  const totalStepPath = buildSteppedPath(
    buckets,
    (b) => b.totalCells,
    colLeft,
    brickW,
    cellTopY,
  );
  const scrubStepPath = buildSteppedPath(
    buckets,
    (b) => b.scrubCells,
    colLeft,
    brickW,
    cellTopY,
  );

  // Highlighted burst bucket for inline callout marker
  const burstIdx = buckets.findIndex((b) => Boolean(b.burstTag));

  return (
    <div className="spx-dot-canvas space-y-6">
      {/* Top Row: Jumbo LED Dot-Matrix Counter + Window Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
        <div className="space-y-4">
          <div className="inline-block max-w-full overflow-x-auto rounded-md border border-white/[0.08] bg-[#080B14] p-2 sm:p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
            <svg
              viewBox={`0 0 ${boardW} ${boardH}`}
              role="img"
              aria-label={`${displayValue} total platform requests and mitigated edge events (${activeDataset.label})`}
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
              Edge p95 <strong className="text-zinc-300 font-semibold">{inspected.latencyMs}ms</strong>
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
          <div className="flex items-center justify-between px-1 sm:px-2 pt-2 pb-1 text-[10px] sm:text-[11px] font-mono text-zinc-500 border-t border-white/[0.06] tabular-nums">
            {activeDataset.xAxisLabels.map((label) => (
              <span
                key={label}
                className={label === "LIVE" ? "text-emerald-400 font-semibold" : undefined}
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Regional Edge PoP Quantized Block Meters (4 architectural sub-cells) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] divide-y lg:divide-y-0 divide-x divide-white/[0.08] bg-[#06080F]/90 font-mono">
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
          SparrowX Global Edge stepped quantized traffic and threat-scrubbing telemetry ({activeDataset.label}):{" "}
          {displayValue} total events ({displayPrimaryCount} {primaryLabel}, {displaySecondaryCount}{" "}
          {secondaryLabel}, {activeDataset.passRate} clean pass rate).
        </figcaption>

        {/* Accessible semantic data table alternative for screen readers */}
        <table className="sr-only">
          <caption>SparrowX Edge PoP Traffic Distribution ({activeDataset.label})</caption>
          <thead>
            <tr>
              <th scope="col">Edge PoP</th>
              <th scope="col">Traffic Share</th>
              <th scope="col">p95 Latency</th>
            </tr>
          </thead>
          <tbody>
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
