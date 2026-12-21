import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { FONT_MONO, FONT_SANS, ReelTheme, SAFE_ZONE } from "../theme";

interface GridCanvasProps {
  theme: ReelTheme;
  gridOffsetY?: number;
  sceneIndex?: number;
  totalScenes?: number;
  progress?: number;
  children: React.ReactNode;
}

const PARTICLES = [
  { x: 110, y: 1720, size: 4, speed: 0.75, phase: 0.2, color: "cyan" },
  { x: 240, y: 1480, size: 5, speed: 0.55, phase: 1.4, color: "orange" },
  { x: 390, y: 1840, size: 3.5, speed: 0.9, phase: 2.1, color: "cyan" },
  { x: 560, y: 1620, size: 4.5, speed: 0.65, phase: 0.8, color: "cyan" },
  { x: 740, y: 1790, size: 5, speed: 0.82, phase: 3.0, color: "orange" },
  { x: 890, y: 1510, size: 4, speed: 0.6, phase: 1.9, color: "cyan" },
  { x: 960, y: 1880, size: 3.5, speed: 0.72, phase: 2.7, color: "orange" },
  { x: 170, y: 1120, size: 3.5, speed: 0.5, phase: 4.1, color: "orange" },
  { x: 820, y: 1040, size: 4, speed: 0.68, phase: 3.5, color: "cyan" },
] as const;

export const GridCanvas: React.FC<GridCanvasProps> = ({
  theme,
  gridOffsetY = 0,
  sceneIndex = 1,
  totalScenes = 4,
  progress = 0,
  children,
}) => {
  const frame = useCurrentFrame();

  // Animated ambient aurora orb drift
  const orb1X = 50 + Math.sin(frame * 0.014) * 18;
  const orb1Y = 26 + Math.cos(frame * 0.011) * 10;
  const orb2X = 50 + Math.cos(frame * 0.012) * 20;
  const orb2Y = 74 + Math.sin(frame * 0.015) * 10;

  // Soft vertical radar scanline sweep every 220 frames
  const scanY = interpolate(frame % 220, [0, 220], [-120, 2040]);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: theme.bg,
        fontFamily: FONT_SANS,
        color: theme.textPrimary,
        overflow: "hidden",
      }}
    >
      {/* 48px Architectural Square Grid */}
      <AbsoluteFill
        style={{
          backgroundImage: `
            linear-gradient(to right, ${theme.gridLine} 1px, transparent 1px),
            linear-gradient(to bottom, ${theme.gridLine} 1px, transparent 1px)
          `,
          backgroundSize: "48px 48px",
          backgroundPosition: `0px ${gridOffsetY}px`,
        }}
      />

      {/* Ambient Drifting Glow Orbs (Dark Theme VFX) */}
      <AbsoluteFill
        style={{
          background: theme.darkMode
            ? `
              radial-gradient(640px circle at ${orb1X}% ${orb1Y}%, ${theme.accentCyan}22 0%, transparent 65%),
              radial-gradient(620px circle at ${orb2X}% ${orb2Y}%, ${theme.accentOrange}1E 0%, transparent 65%),
              radial-gradient(circle at 50% 45%, transparent 30%, rgba(3, 4, 8, 0.78) 100%)
            `
            : `
              radial-gradient(580px circle at ${orb1X}% ${orb1Y}%, ${theme.accentCyan}14 0%, transparent 65%),
              radial-gradient(580px circle at ${orb2X}% ${orb2Y}%, ${theme.accentOrange}12 0%, transparent 65%),
              radial-gradient(circle at 50% 44%, transparent 35%, rgba(15, 23, 42, 0.05) 100%)
            `,
          pointerEvents: "none",
        }}
      />

      {/* Subtle Architectural Laser Scanline Sweep */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: scanY,
          height: 110,
          background: theme.darkMode
            ? `linear-gradient(180deg, transparent 0%, ${theme.accentCyan}14 50%, transparent 100%)`
            : `linear-gradient(180deg, transparent 0%, ${theme.accentCyan}0D 50%, transparent 100%)`,
          pointerEvents: "none",
        }}
      />

      {/* Floating Micro-Telemetry Particles */}
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        {PARTICLES.map((p, idx) => {
          const yPos = ((p.y - frame * p.speed * 1.4) % 2000 + 2000) % 2000 - 40;
          const xPos = p.x + Math.sin(frame * 0.03 + p.phase) * 18;
          const opacity =
            (theme.darkMode ? 0.55 : 0.35) * (0.5 + 0.5 * Math.sin(frame * 0.06 + p.phase));
          const col = p.color === "cyan" ? theme.accentCyan : theme.accentOrange;
          return (
            <div
              key={idx}
              style={{
                position: "absolute",
                left: xPos,
                top: yPos,
                width: p.size,
                height: p.size,
                borderRadius: "50%",
                backgroundColor: col,
                boxShadow: `0 0 ${p.size * 3.5}px ${col}`,
                opacity,
              }}
            />
          );
        })}
      </AbsoluteFill>

      {/* Top Safe-Zone Brand Header Bar (Project Logo + Scene Counter + Progress) */}
      <div
        style={{
          position: "absolute",
          top: 130,
          left: SAFE_ZONE.paddingX,
          right: SAFE_ZONE.paddingX,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: theme.darkMode ? "rgba(255,255,255,0.06)" : "#0B0F17",
              border: `1px solid ${theme.borderStrong}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 6,
              boxSizing: "border-box",
            }}
          >
            <Img
              src={staticFile("sparrowx-logo.png")}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          </div>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 18,
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: theme.textSecondary,
            }}
          >
            SPARROWX
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 140,
              height: 6,
              borderRadius: 999,
              backgroundColor: theme.darkMode ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${Math.min(100, Math.max(0, progress * 100))}%`,
                height: "100%",
                borderRadius: 999,
                background: `linear-gradient(90deg, ${theme.accentOrange}, ${theme.accentCyan})`,
              }}
            />
          </div>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 16,
              fontWeight: 700,
              color: theme.textMuted,
            }}
          >
            0{sceneIndex}/0{totalScenes}
          </span>
        </div>
      </div>

      {/* Safe-Zone Content Container (middle 65% vertically for Instagram Reels UI) */}
      <AbsoluteFill
        style={{
          paddingTop: SAFE_ZONE.paddingTop,
          paddingBottom: SAFE_ZONE.paddingBottom,
          paddingLeft: SAFE_ZONE.paddingX,
          paddingRight: SAFE_ZONE.paddingX,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          boxSizing: "border-box",
        }}
      >
        {children}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
