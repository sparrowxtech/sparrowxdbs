import React from "react";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { z } from "zod";
import { BrowserFrame } from "./components/BrowserFrame";
import { GridCanvas } from "./components/GridCanvas";
import { CubicCurve, NetworkPath } from "./components/NetworkPath";
import { StatusPill } from "./components/StatusPill";
import { TerminalWindow } from "./components/TerminalWindow";
import { CaptionCue, VoiceCaption } from "./components/VoiceCaption";
import { FONT_MONO, FONT_SANS, ReelTheme, SPRING_CONFIG, getTheme } from "./theme";

// Exact timeline synced to generated neural voiceover clips (60fps)
export const INFRA_SCENE_1_START = 0;
export const INFRA_SCENE_1_DUR = 600; // 10.0s (voice: 9.53s)

export const INFRA_SCENE_2_START = INFRA_SCENE_1_START + INFRA_SCENE_1_DUR; // 600
export const INFRA_SCENE_2_DUR = 760; // 12.67s (voice: 12.19s)

export const INFRA_SCENE_3_START = INFRA_SCENE_2_START + INFRA_SCENE_2_DUR; // 1360
export const INFRA_SCENE_3_DUR = 720; // 12.0s (voice: 11.35s)

export const INFRA_SCENE_4_START = INFRA_SCENE_3_START + INFRA_SCENE_3_DUR; // 2080
export const INFRA_SCENE_4_DUR = 980; // 16.33s (voice: 15.60s)

export const INFRA_REEL_TOTAL_FRAMES =
  INFRA_SCENE_1_DUR + INFRA_SCENE_2_DUR + INFRA_SCENE_3_DUR + INFRA_SCENE_4_DUR; // 3060 frames (51.0s)

export const sparrowXInfraReelSchema = z.object({
  darkMode: z.boolean(),
  enableVoiceover: z.boolean(),
  enableMusic: z.boolean(),
  musicVolume: z.number().min(0).max(1),
  showCaptions: z.boolean(),
});

export type SparrowXInfraReelProps = z.infer<typeof sparrowXInfraReelSchema>;

export const defaultSparrowXInfraReelProps: SparrowXInfraReelProps = {
  darkMode: true,
  enableVoiceover: true,
  enableMusic: true,
  musicVolume: 0.2,
  showCaptions: true,
};

// Reusable smooth scene cross-fade envelope
const useSceneOpacity = (durationInFrames: number, fadeIn = 12, fadeOut = 14) => {
  const frame = useCurrentFrame();
  const enterOpacity =
    fadeIn > 0
      ? interpolate(frame, [0, fadeIn], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 1;
  const exitOpacity =
    fadeOut > 0
      ? interpolate(frame, [durationInFrames - fadeOut, durationInFrames], [1, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 1;
  return Math.min(enterOpacity, exitOpacity);
};

// Rich atmospheric dark backdrop accent layer (subtle radial spotlight + diagonal sheen)
const DarkAmbientBackdrop: React.FC<{ accent: string; secondary?: string }> = ({
  accent,
  secondary = "#F96246",
}) => {
  const frame = useCurrentFrame();
  const pulse = 0.88 + 0.12 * Math.sin(frame * 0.035);
  const driftX = Math.sin(frame * 0.015) * 40;
  return (
    <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          top: 260,
          left: 140 + driftX,
          width: 800,
          height: 800,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${accent}24 0%, ${accent}08 42%, transparent 72%)`,
          filter: "blur(36px)",
          opacity: pulse,
        }}
      />
      <div
        style={{
          position: "absolute",
          bottom: 240,
          right: 80 - driftX,
          width: 680,
          height: 680,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${secondary}1C 0%, transparent 70%)`,
          filter: "blur(42px)",
          opacity: 0.85,
        }}
      />
    </AbsoluteFill>
  );
};

// ============================================================================
// SCENE 1 (Frames 0–600): The Problem
// ============================================================================
const SCENE1_CAPTIONS: CaptionCue[] = [
  {
    from: 6,
    to: 185,
    text: "Deploying an app shouldn't feel like a math exam.",
    highlight: "math exam",
  },
  {
    from: 192,
    to: 430,
    text: "Per-seat USD pricing plus separate compute, DB & bandwidth bills...",
    highlight: "USD pricing",
  },
  {
    from: 436,
    to: 585,
    text: "Surprise overages add up fast.",
    highlight: "Surprise overages",
  },
];

const Scene1TheProblem: React.FC<{ theme: ReelTheme; showCaptions: boolean }> = ({
  theme,
  showCaptions,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const titleSpring = spring({ frame, fps, config: SPRING_CONFIG });
  const highlightSweep = interpolate(frame, [30, 82], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const cursorBlink = Math.floor(frame / 18) % 2 === 0;

  const cardSpring = spring({
    frame: Math.max(0, frame - 36),
    fps,
    config: SPRING_CONFIG,
  });

  const row1Spring = spring({
    frame: Math.max(0, frame - 180),
    fps,
    config: SPRING_CONFIG,
  });

  const row2Spring = spring({
    frame: Math.max(0, frame - 270),
    fps,
    config: SPRING_CONFIG,
  });

  const opacity = useSceneOpacity(INFRA_SCENE_1_DUR, 8, 14);
  const isDark = theme.darkMode;

  return (
    <GridCanvas
      theme={theme}
      gridOffsetY={frame * 0.25}
      sceneIndex={1}
      totalScenes={4}
      progress={frame / INFRA_REEL_TOTAL_FRAMES}
    >
      {isDark && <DarkAmbientBackdrop accent="#EF4444" secondary="#38BDF8" />}

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 36,
          opacity,
          position: "relative",
          zIndex: 5,
        }}
      >
        {/* Top Kicker + Headline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 22,
            transform: `translateY(${(1 - titleSpring) * 28}px)`,
            opacity: Math.min(1, titleSpring * 1.4),
          }}
        >
          <StatusPill
            label="THE CLOUD BILLING PROBLEM"
            variant="error"
            theme={theme}
            showDot
            pulse
            size="sm"
            style={{ alignSelf: "flex-start" }}
          />

          <h1
            style={{
              margin: 0,
              fontFamily: FONT_SANS,
              fontSize: 64,
              fontWeight: 800,
              lineHeight: 1.12,
              letterSpacing: "-0.035em",
              color: theme.textPrimary,
            }}
          >
            Deploying an app shouldn&apos;t feel like a{" "}
            <span
              style={{
                position: "relative",
                display: "inline-block",
                padding: "0 12px 4px",
                marginLeft: -4,
              }}
            >
              <span
                style={{
                  position: "absolute",
                  left: 0,
                  top: 6,
                  bottom: 4,
                  width: `${highlightSweep * 100}%`,
                  backgroundColor: isDark
                    ? "rgba(239, 68, 68, 0.22)"
                    : "rgba(239, 68, 68, 0.14)",
                  borderRadius: 10,
                  borderLeft: "3px solid #F87171",
                  borderRight:
                    highlightSweep > 0.04
                      ? `3px solid ${cursorBlink ? "#F87171" : "transparent"}`
                      : "none",
                  zIndex: 0,
                }}
              />
              <span
                style={{
                  position: "relative",
                  zIndex: 1,
                  color: isDark ? "#FCA5A5" : "#B91C1C",
                }}
              >
                math exam.
              </span>
            </span>
          </h1>
        </div>

        {/* Clean Cloud Pain-Points UI Comparison Card */}
        <div
          style={{
            backgroundColor: isDark ? "rgba(13, 17, 26, 0.9)" : theme.surface,
            borderRadius: 28,
            border: `1.5px solid ${theme.borderStrong}`,
            boxShadow: theme.shadowStrong,
            backdropFilter: "blur(14px)",
            padding: 36,
            display: "flex",
            flexDirection: "column",
            gap: 24,
            transform: `translateY(${(1 - cardSpring) * 34}px) scale(${0.96 + 0.04 * cardSpring})`,
            opacity: Math.min(1, cardSpring * 1.3),
          }}
        >
          {/* Card Header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 18,
              borderBottom: `1px solid ${theme.border}`,
            }}
          >
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 17,
                fontWeight: 700,
                letterSpacing: "0.08em",
                color: theme.textMuted,
              }}
            >
              TYPICAL CLOUD PLATFORMS
            </span>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 16,
                fontWeight: 600,
                color: "#F87171",
              }}
            >
              MONTHLY STATEMENT
            </span>
          </div>

          {/* Row 1: Vercel Pro */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 20,
              padding: "22px 24px",
              borderRadius: 20,
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.04)" : "#F8FAFC",
              border: isDark
                ? "1px solid rgba(255, 255, 255, 0.09)"
                : "1px solid #E2E8F0",
              opacity: Math.min(1, row1Spring * 1.4),
              transform: `translateX(${(1 - row1Spring) * -22}px)`,
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 16,
                backgroundColor: isDark ? "#02040A" : "#0F172A",
                border: isDark ? "1px solid rgba(255,255,255,0.14)" : "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="#FFFFFF">
                <path d="M12 3L22 20H2L12 3Z" />
              </svg>
            </div>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  fontSize: 27,
                  fontWeight: 700,
                  color: theme.textPrimary,
                  letterSpacing: "-0.02em",
                }}
              >
                Vercel Pro
              </div>
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 21,
                  fontWeight: 600,
                  color: theme.textSecondary,
                }}
              >
                $20/user/mo + usage fees
              </div>
            </div>
          </div>

          {/* Row 2: Render */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 20,
              padding: "22px 24px",
              borderRadius: 20,
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.04)" : "#F8FAFC",
              border: isDark
                ? "1px solid rgba(255, 255, 255, 0.09)"
                : "1px solid #E2E8F0",
              opacity: Math.min(1, row2Spring * 1.4),
              transform: `translateX(${(1 - row2Spring) * -22}px)`,
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 16,
                backgroundColor: isDark ? "#111827" : "#1E293B",
                border: isDark ? "1px solid rgba(255,255,255,0.14)" : "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="12 2 2 7 12 12 22 7 12 2" />
                <polyline points="2 17 12 22 22 17" />
                <polyline points="2 12 12 17 22 12" />
              </svg>
            </div>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  fontSize: 27,
                  fontWeight: 700,
                  color: theme.textPrimary,
                  letterSpacing: "-0.02em",
                }}
              >
                Render
              </div>
              <div
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 20,
                  fontWeight: 600,
                  color: theme.textSecondary,
                  lineHeight: 1.35,
                }}
              >
                Separate compute + DB + bandwidth bills
              </div>
            </div>
          </div>

          {/* Red Pill Tag */}
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 6 }}>
            <StatusPill
              label="• USD Cards • Surprise Overages"
              variant="error"
              theme={theme}
              showDot={false}
              animateIn
              delay={410}
              size="lg"
            />
          </div>
        </div>

        {/* Calm Footer Note */}
        <div
          style={{
            textAlign: "center",
            fontFamily: FONT_SANS,
            fontSize: 23,
            fontWeight: 500,
            color: theme.textMuted,
            opacity: interpolate(frame, [420, 460], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
          }}
        >
          Multiple invoices just to keep one project online.
        </div>
      </div>

      <VoiceCaption cues={SCENE1_CAPTIONS} theme={theme} visible={showCaptions} />
    </GridCanvas>
  );
};

// ============================================================================
// SCENE 2 (Frames 600–1360): What SparrowX Cloud Does
// ============================================================================
const SCENE2_CAPTIONS: CaptionCue[] = [
  {
    from: 6,
    to: 255,
    text: "Meet SparrowX Cloud — one clean platform to host apps, bots & servers.",
    highlight: "SparrowX Cloud",
  },
  {
    from: 262,
    to: 510,
    text: "Just run git push — SparrowX builds your app and configures HTTPS...",
    highlight: "git push",
  },
  {
    from: 516,
    to: 735,
    text: "...and connects your Postgres database automatically.",
    highlight: "Postgres database",
  },
];

const Scene2SparrowXCloud: React.FC<{ theme: ReelTheme; showCaptions: boolean }> = ({
  theme,
  showCaptions,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame, fps, config: SPRING_CONFIG });
  const node1Spring = spring({ frame: Math.max(0, frame - 24), fps, config: SPRING_CONFIG });
  const node2Spring = spring({ frame: Math.max(0, frame - 56), fps, config: SPRING_CONFIG });
  const node3Spring = spring({ frame: Math.max(0, frame - 88), fps, config: SPRING_CONFIG });

  const opacity = useSceneOpacity(INFRA_SCENE_2_DUR, 12, 14);
  const isDark = theme.darkMode;

  const curveLeft: CubicCurve = {
    p0: { x: 245, y: 118 },
    p1: { x: 300, y: 52 },
    p2: { x: 324, y: 184 },
    p3: { x: 356, y: 118 },
  };
  const curveRight: CubicCurve = {
    p0: { x: 596, y: 118 },
    p1: { x: 632, y: 52 },
    p2: { x: 660, y: 184 },
    p3: { x: 698, y: 118 },
  };

  return (
    <GridCanvas
      theme={theme}
      gridOffsetY={(INFRA_SCENE_2_START + frame) * 0.25}
      sceneIndex={2}
      totalScenes={4}
      progress={(INFRA_SCENE_2_START + frame) / INFRA_REEL_TOTAL_FRAMES}
    >
      {isDark && <DarkAmbientBackdrop accent="#38BDF8" secondary="#10B981" />}

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 32,
          opacity,
          position: "relative",
          zIndex: 5,
        }}
      >
        {/* Headline & Subtitle */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
            transform: `translateY(${(1 - headerSpring) * 26}px)`,
            opacity: Math.min(1, headerSpring * 1.4),
          }}
        >
          <StatusPill
            label="HOW IT WORKS"
            variant="cyan"
            theme={theme}
            showDot
            pulse
            size="sm"
            style={{ alignSelf: "flex-start" }}
          />
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_SANS,
              fontSize: 68,
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.035em",
              color: theme.textPrimary,
            }}
          >
            Meet SparrowX Cloud.
          </h2>
          <p
            style={{
              margin: 0,
              fontFamily: FONT_SANS,
              fontSize: 31,
              fontWeight: 500,
              color: theme.textSecondary,
              lineHeight: 1.35,
            }}
          >
            One place to host apps, bots &amp; servers.
          </p>
        </div>

        {/* 3-Node Animated Architecture Diagram */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: 256,
            backgroundColor: isDark ? "rgba(13, 17, 26, 0.88)" : theme.surface,
            borderRadius: 26,
            border: `1.5px solid ${theme.borderStrong}`,
            boxShadow: theme.shadowCard,
            backdropFilter: "blur(14px)",
            padding: "24px 20px",
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <svg
            width="952"
            height="256"
            viewBox="0 0 952 256"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              zIndex: 1,
            }}
          >
            <NetworkPath
              curve={curveLeft}
              pathLength={180}
              drawStartFrame={42}
              drawEndFrame={96}
              strokeColor="#38BDF8"
              strokeWidth={3.5}
              theme={theme}
              packetMode="stream-down"
              packetStartFrame={96}
              packetColor="#38BDF8"
              secondaryPacketColor="#7DD3FC"
              packetCount={2}
            />
            <NetworkPath
              curve={curveRight}
              pathLength={180}
              drawStartFrame={78}
              drawEndFrame={136}
              strokeColor="#10B981"
              strokeWidth={3.5}
              theme={theme}
              packetMode="stream-down"
              packetStartFrame={136}
              packetColor="#10B981"
              secondaryPacketColor="#34D399"
              packetCount={2}
            />
          </svg>

          {/* Node 1: Git Repo */}
          <div
            style={{
              position: "relative",
              zIndex: 2,
              width: 236,
              padding: "22px 18px",
              borderRadius: 20,
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.04)" : "#F8FAFC",
              border: isDark
                ? "1.5px solid rgba(255, 255, 255, 0.12)"
                : "1.5px solid #E2E8F0",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 12,
              transform: `translateY(${(1 - node1Spring) * 20}px) scale(${0.92 + 0.08 * node1Spring})`,
              opacity: Math.min(1, node1Spring * 1.4),
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                backgroundColor: isDark ? "#1E293B" : "#0F172A",
                border: isDark ? "1px solid rgba(255,255,255,0.14)" : "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="6" y1="3" x2="6" y2="15" />
                <circle cx="18" cy="6" r="3" />
                <circle cx="6" cy="18" r="3" />
                <path d="M18 9a9 9 0 0 1-9 9" />
              </svg>
            </div>
            <div style={{ fontSize: 23, fontWeight: 700, color: theme.textPrimary }}>
              Git Repo
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 14,
                fontWeight: 600,
                color: theme.textMuted,
              }}
            >
              push main
            </div>
          </div>

          {/* Node 2: SparrowX Deploy */}
          <div
            style={{
              position: "relative",
              zIndex: 2,
              width: 244,
              padding: "22px 18px",
              borderRadius: 20,
              backgroundColor: isDark ? "rgba(56, 189, 248, 0.1)" : "#F0F9FF",
              border: "2px solid #38BDF8",
              boxShadow: isDark
                ? "0 0 36px rgba(56, 189, 248, 0.2)"
                : "0 12px 30px rgba(14, 165, 233, 0.16)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 12,
              transform: `translateY(${(1 - node2Spring) * 20}px) scale(${0.92 + 0.08 * node2Spring})`,
              opacity: Math.min(1, node2Spring * 1.4),
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                backgroundColor: "#06080F",
                border: "1px solid rgba(56, 189, 248, 0.4)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 8,
                boxSizing: "border-box",
              }}
            >
              <Img
                src={staticFile("sparrowx-logo.png")}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </div>
            <div
              style={{
                fontSize: 23,
                fontWeight: 800,
                color: isDark ? "#7DD3FC" : "#0369A1",
              }}
            >
              SparrowX Deploy
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 14,
                fontWeight: 600,
                color: "#38BDF8",
              }}
            >
              build · ssl · route
            </div>
          </div>

          {/* Node 3: Live App + Postgres DB */}
          <div
            style={{
              position: "relative",
              zIndex: 2,
              width: 248,
              padding: "22px 16px",
              borderRadius: 20,
              backgroundColor: isDark ? "rgba(16, 185, 129, 0.1)" : "#ECFDF5",
              border: "1.5px solid rgba(16, 185, 129, 0.55)",
              boxShadow: isDark ? "0 0 32px rgba(16, 185, 129, 0.15)" : "none",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 12,
              transform: `translateY(${(1 - node3Spring) * 20}px) scale(${0.92 + 0.08 * node3Spring})`,
              opacity: Math.min(1, node3Spring * 1.4),
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                backgroundColor: "#059669",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              </svg>
            </div>
            <div
              style={{
                fontSize: 22,
                fontWeight: 700,
                color: isDark ? "#6EE7B7" : "#065F46",
                lineHeight: 1.15,
              }}
            >
              Live App + Postgres DB
            </div>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 13.5,
                fontWeight: 600,
                color: "#34D399",
              }}
            >
              https ready
            </div>
          </div>
        </div>

        {/* Minimal Terminal Window Typing (timed cleanly to voiceover) */}
        <TerminalWindow
          title="deploy.sparrowx.net — git deploy"
          command="git push origin main"
          typingStartFrame={240}
          charsPerFrame={0.55}
          enterDelay={180}
          checkLines={[
            { text: "Building app...", appearAtFrame: 340 },
            { text: "HTTPS SSL configured", appearAtFrame: 430 },
            { text: "Live on your domain", appearAtFrame: 525 },
          ]}
        />
      </div>

      <VoiceCaption cues={SCENE2_CAPTIONS} theme={theme} visible={showCaptions} />
    </GridCanvas>
  );
};

// ============================================================================
// SCENE 3 (Frames 1360–2080): Real Product Walkthrough (Screenshots)
// ============================================================================
const SCENE3_CAPTIONS: CaptionCue[] = [
  {
    from: 6,
    to: 245,
    text: "Everything lives in one simple dashboard with zero setup headaches.",
    highlight: "simple dashboard",
  },
  {
    from: 252,
    to: 485,
    text: "Import any Git repo for 1-click auto-deploy & manage databases together...",
    highlight: "1-click auto-deploy",
  },
  {
    from: 492,
    to: 695,
    text: "...and pay cleanly in INR via UPI.",
    highlight: "INR via UPI",
  },
];

const Scene3Walkthrough: React.FC<{ theme: ReelTheme; showCaptions: boolean }> = ({
  theme,
  showCaptions,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame, fps, config: SPRING_CONFIG });
  const frameEnterSpring = spring({
    frame: Math.max(0, frame - 16),
    fps,
    config: SPRING_CONFIG,
  });

  // Smooth spring swipe synced with "Import any Git repo..." (~frame 265)
  const swipeSpring = spring({
    frame: Math.max(0, frame - 265),
    fps,
    config: { damping: 16, stiffness: 115, mass: 1 },
  });

  const slide1X = interpolate(swipeSpring, [0, 1], [0, -1040]);
  const slide1Opacity = interpolate(swipeSpring, [0, 0.75, 1], [1, 0.2, 0]);

  const slide2X = interpolate(swipeSpring, [0, 1], [1040, 0]);
  const slide2Opacity = interpolate(swipeSpring, [0, 0.25, 1], [0, 0.7, 1]);

  const homeZoom = interpolate(frame, [0, 280], [1.0, 1.075], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const homePanY = interpolate(frame, [0, 280], [0, -16], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const deployZoom = interpolate(frame, [265, 720], [1.0, 1.07], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const deployPanY = interpolate(frame, [265, 720], [0, -14], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const opacity = useSceneOpacity(INFRA_SCENE_3_DUR, 12, 14);
  const isDark = theme.darkMode;

  const activeScreenLabel =
    swipeSpring < 0.5 ? "01 · SPARROWX CLOUD PLATFORM" : "02 · SPARROWX DEPLOY CONSOLE";

  const callouts = [
    {
      label: "1-Click Git Auto-Deploy",
      accent: "#38BDF8",
      bg: isDark ? "rgba(56, 189, 248, 0.14)" : "#F0F9FF",
      border: isDark ? "rgba(56, 189, 248, 0.45)" : "#7DD3FC",
      delay: 315,
    },
    {
      label: "Cloud Servers & Databases",
      accent: "#818CF8",
      bg: isDark ? "rgba(129, 140, 248, 0.14)" : "#EEF2FF",
      border: isDark ? "rgba(129, 140, 248, 0.45)" : "#A5B4FC",
      delay: 405,
    },
    {
      label: "Pay in INR via UPI",
      accent: "#34D399",
      bg: isDark ? "rgba(16, 185, 129, 0.15)" : "#ECFDF5",
      border: isDark ? "rgba(52, 211, 153, 0.48)" : "#6EE7B7",
      delay: 500,
    },
  ] as const;

  return (
    <GridCanvas
      theme={theme}
      gridOffsetY={(INFRA_SCENE_3_START + frame) * 0.25}
      sceneIndex={3}
      totalScenes={4}
      progress={(INFRA_SCENE_3_START + frame) / INFRA_REEL_TOTAL_FRAMES}
    >
      {isDark && <DarkAmbientBackdrop accent="#38BDF8" secondary="#818CF8" />}

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 28,
          opacity,
          position: "relative",
          zIndex: 5,
        }}
      >
        {/* Headline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
            transform: `translateY(${(1 - headerSpring) * 24}px)`,
            opacity: Math.min(1, headerSpring * 1.4),
          }}
        >
          <StatusPill
            label={activeScreenLabel}
            variant="cyan"
            theme={theme}
            showDot
            pulse
            size="sm"
            style={{ alignSelf: "flex-start" }}
          />
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_SANS,
              fontSize: 60,
              fontWeight: 800,
              lineHeight: 1.1,
              letterSpacing: "-0.035em",
              color: theme.textPrimary,
            }}
          >
            Simple dashboard.
            <br />
            Zero setup headaches.
          </h2>
        </div>

        {/* Swiping Real Browser Screenshots */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: 650,
            transform: `translateY(${(1 - frameEnterSpring) * 28}px) scale(${0.95 + 0.05 * frameEnterSpring})`,
            opacity: Math.min(1, frameEnterSpring * 1.4),
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: `translateX(${slide1X}px)`,
              opacity: slide1Opacity,
            }}
          >
            <BrowserFrame
              url="sparrowx.net"
              imageSrc={staticFile("screenshots/infra-home.png")}
              theme={theme}
              imageScale={homeZoom}
              imageTranslateY={homePanY}
              height={592}
            />
          </div>

          <div
            style={{
              position: "absolute",
              inset: 0,
              transform: `translateX(${slide2X}px)`,
              opacity: slide2Opacity,
            }}
          >
            <BrowserFrame
              url="deploy.sparrowx.net"
              imageSrc={staticFile("screenshots/deploy-dash.png")}
              theme={theme}
              imageScale={deployZoom}
              imageTranslateY={deployPanY}
              height={592}
            />
          </div>
        </div>

        {/* Floating Callout Badges */}
        <div
          style={{
            minHeight: 170,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "center",
            gap: 16,
          }}
        >
          {swipeSpring < 0.35 ? (
            <div
              style={{
                padding: "16px 26px",
                borderRadius: 18,
                backgroundColor: isDark ? "rgba(13, 17, 26, 0.88)" : theme.surface,
                border: `1.5px solid ${theme.borderStrong}`,
                boxShadow: theme.shadowCard,
                backdropFilter: "blur(12px)",
                fontFamily: FONT_SANS,
                fontSize: 23,
                fontWeight: 600,
                color: theme.textSecondary,
                opacity: interpolate(frame, [28, 56, 240, 268], [0, 1, 1, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                }),
              }}
            >
              One unified platform for cloud apps, databases &amp; servers.
            </div>
          ) : (
            callouts.map((badge) => {
              const badgePop = spring({
                frame: Math.max(0, frame - badge.delay),
                fps,
                config: SPRING_CONFIG,
              });
              if (frame < badge.delay) return null;
              return (
                <div
                  key={badge.label}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "15px 24px",
                    borderRadius: 9999,
                    backgroundColor: badge.bg,
                    border: `2px solid ${badge.border}`,
                    boxShadow: isDark
                      ? `0 12px 32px rgba(0, 0, 0, 0.5), 0 0 24px ${badge.accent}24`
                      : "0 12px 28px rgba(15, 23, 42, 0.08)",
                    backdropFilter: "blur(12px)",
                    transform: `translateY(${(1 - badgePop) * 18}px) scale(${0.86 + 0.14 * badgePop})`,
                    opacity: Math.min(1, badgePop * 1.4),
                  }}
                >
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: "50%",
                      backgroundColor: badge.accent,
                      boxShadow: `0 0 12px ${badge.accent}`,
                    }}
                  />
                  <span
                    style={{
                      fontFamily: FONT_SANS,
                      fontSize: 24,
                      fontWeight: 700,
                      color: theme.textPrimary,
                      letterSpacing: "-0.015em",
                    }}
                  >
                    {badge.label}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      <VoiceCaption cues={SCENE3_CAPTIONS} theme={theme} visible={showCaptions} />
    </GridCanvas>
  );
};

// ============================================================================
// SCENE 4 (Frames 2080–3060): Honest Side-by-Side & CTA
// ============================================================================
const SCENE4_CAPTIONS: CaptionCue[] = [
  {
    from: 6,
    to: 270,
    text: "Skip USD billing, metered overages, and juggling separate tools.",
    highlight: "metered overages",
  },
  {
    from: 278,
    to: 615,
    text: "Flat INR plans from ₹299/mo for apps and ₹999/mo for cloud servers.",
    highlight: "₹299/mo",
  },
  {
    from: 625,
    to: 945,
    text: "Visit sparrowx.net or deploy.sparrowx.net to get started.",
    highlight: "deploy.sparrowx.net",
  },
];

const Scene4ComparisonCta: React.FC<{ theme: ReelTheme; showCaptions: boolean }> = ({
  theme,
  showCaptions,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const headerSpring = spring({ frame, fps, config: SPRING_CONFIG });
  const leftColSpring = spring({
    frame: Math.max(0, frame - 24),
    fps,
    config: SPRING_CONFIG,
  });
  const rightColSpring = spring({
    frame: Math.max(0, frame - 260),
    fps,
    config: SPRING_CONFIG,
  });
  const lockupSpring = spring({
    frame: Math.max(0, frame - 590),
    fps,
    config: SPRING_CONFIG,
  });

  const opacity = useSceneOpacity(INFRA_SCENE_4_DUR, 12, 0);
  const isDark = theme.darkMode;

  const leftItems = ["USD Billing", "Metered Overages", "Separate Tools"];
  const rightItems = [
    "Flat INR Plans",
    "UPI Ready",
    "Apps from ₹299/mo",
    "Cloud from ₹999/mo",
  ];

  return (
    <GridCanvas
      theme={theme}
      gridOffsetY={(INFRA_SCENE_4_START + frame) * 0.25}
      sceneIndex={4}
      totalScenes={4}
      progress={(INFRA_SCENE_4_START + frame) / INFRA_REEL_TOTAL_FRAMES}
    >
      {isDark && <DarkAmbientBackdrop accent="#38BDF8" secondary="#10B981" />}

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 32,
          opacity,
          position: "relative",
          zIndex: 5,
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 14,
            transform: `translateY(${(1 - headerSpring) * 24}px)`,
            opacity: Math.min(1, headerSpring * 1.4),
          }}
        >
          <StatusPill
            label="SIDE-BY-SIDE COMPARISON"
            variant="online"
            theme={theme}
            showDot
            pulse
            size="sm"
            style={{ alignSelf: "flex-start" }}
          />
          <h2
            style={{
              margin: 0,
              fontFamily: FONT_SANS,
              fontSize: 58,
              fontWeight: 800,
              lineHeight: 1.1,
              letterSpacing: "-0.035em",
              color: theme.textPrimary,
            }}
          >
            Predictable pricing.
            <br />
            Zero billing surprises.
          </h2>
        </div>

        {/* Clean Two-Column Comparison Card */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1.12fr",
            gap: 20,
            alignItems: "stretch",
          }}
        >
          {/* Left Column: Global PaaS */}
          <div
            style={{
              backgroundColor: isDark ? "rgba(13, 17, 26, 0.86)" : theme.surface,
              borderRadius: 26,
              border: `1.5px solid ${theme.borderStrong}`,
              boxShadow: theme.shadowCard,
              backdropFilter: "blur(14px)",
              padding: "32px 26px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 22,
              transform: `translateX(${(1 - leftColSpring) * -26}px)`,
              opacity: Math.min(1, leftColSpring * 1.4),
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: theme.textMuted,
                }}
              >
                OTHERS
              </span>
              <div
                style={{
                  fontSize: 32,
                  fontWeight: 800,
                  color: theme.textSecondary,
                  letterSpacing: "-0.025em",
                }}
              >
                Global PaaS
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              {leftItems.map((item, idx) => {
                const itemPop = spring({
                  frame: Math.max(0, frame - (48 + idx * 42)),
                  fps,
                  config: SPRING_CONFIG,
                });
                return (
                  <div
                    key={item}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      fontSize: 23,
                      fontWeight: 600,
                      color: theme.textSecondary,
                      opacity: Math.min(1, itemPop * 1.4),
                      transform: `translateY(${(1 - itemPop) * 10}px)`,
                    }}
                  >
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 999,
                        backgroundColor: theme.redBg,
                        color: "#F87171",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 16,
                        fontWeight: 800,
                        flexShrink: 0,
                      }}
                    >
                      ✕
                    </span>
                    <span>{item}</span>
                  </div>
                );
              })}
            </div>

            <div
              style={{
                paddingTop: 14,
                borderTop: `1px solid ${theme.border}`,
                fontFamily: FONT_MONO,
                fontSize: 14,
                fontWeight: 600,
                color: theme.textMuted,
                lineHeight: 1.5,
              }}
            >
              USD Billing • Metered Overages • Separate Tools
            </div>
          </div>

          {/* Right Column: SparrowX */}
          <div
            style={{
              background:
                "linear-gradient(160deg, rgba(14, 24, 42, 0.96) 0%, rgba(8, 12, 22, 0.98) 100%)",
              borderRadius: 26,
              border: "2px solid #38BDF8",
              boxShadow:
                "0 24px 64px rgba(56, 189, 248, 0.24), inset 0 1px 0 rgba(255,255,255,0.12)",
              padding: "32px 28px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 22,
              transform: `translateX(${(1 - rightColSpring) * 26}px) scale(${0.96 + 0.04 * rightColSpring})`,
              opacity: Math.min(1, rightColSpring * 1.4),
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 14,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: "#38BDF8",
                }}
              >
                ALL-IN-ONE CLOUD
              </span>
              <div
                style={{
                  fontSize: 34,
                  fontWeight: 800,
                  color: "#FFFFFF",
                  letterSpacing: "-0.025em",
                }}
              >
                SparrowX
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {rightItems.map((item, idx) => {
                const itemPop = spring({
                  frame: Math.max(0, frame - (285 + idx * 45)),
                  fps,
                  config: SPRING_CONFIG,
                });
                const isPrice = item.includes("₹");
                return (
                  <div
                    key={item}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      fontSize: 23,
                      fontWeight: isPrice ? 700 : 600,
                      color: isPrice ? "#7DD3FC" : "#F8FAFC",
                      opacity: Math.min(1, itemPop * 1.4),
                      transform: `translateY(${(1 - itemPop) * 10}px)`,
                    }}
                  >
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 999,
                        backgroundColor: "rgba(16, 185, 129, 0.2)",
                        color: "#34D399",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 16,
                        fontWeight: 800,
                        flexShrink: 0,
                      }}
                    >
                      ✓
                    </span>
                    <span>{item}</span>
                  </div>
                );
              })}
            </div>

            <div
              style={{
                paddingTop: 14,
                borderTop: "1px solid rgba(255,255,255,0.12)",
                fontFamily: FONT_MONO,
                fontSize: 14,
                fontWeight: 600,
                color: "#94A3B8",
                lineHeight: 1.5,
              }}
            >
              Flat INR Plans • UPI Ready • One Dashboard
            </div>
          </div>
        </div>

        {/* Final Clean Brand Lockup */}
        <div
          style={{
            backgroundColor: isDark ? "rgba(13, 17, 26, 0.92)" : theme.surface,
            borderRadius: 28,
            border: isDark
              ? "1.5px solid rgba(56, 189, 248, 0.34)"
              : `1.5px solid ${theme.borderStrong}`,
            boxShadow: isDark
              ? "0 24px 68px rgba(0, 0, 0, 0.65), 0 0 40px rgba(56, 189, 248, 0.14)"
              : theme.shadowStrong,
            backdropFilter: "blur(14px)",
            padding: "30px 34px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 22,
            transform: `translateY(${(1 - lockupSpring) * 28}px) scale(${0.95 + 0.05 * lockupSpring})`,
            opacity: Math.min(1, lockupSpring * 1.4),
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: 18,
                backgroundColor: "#05070D",
                border: "1.5px solid rgba(56, 189, 248, 0.45)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 10,
                boxSizing: "border-box",
                boxShadow: "0 0 28px rgba(56, 189, 248, 0.25)",
              }}
            >
              <Img
                src={staticFile("sparrowx-logo.png")}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span
                style={{
                  fontFamily: FONT_SANS,
                  fontSize: 44,
                  fontWeight: 800,
                  letterSpacing: "-0.03em",
                  color: theme.textPrimary,
                }}
              >
                SparrowX
              </span>
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 15,
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                  color: "#38BDF8",
                }}
              >
                CLOUD &amp; AUTO-DEPLOY
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: 16,
            }}
          >
            <div
              style={{
                padding: "13px 26px",
                borderRadius: 9999,
                backgroundColor: "#F8FAFC",
                color: "#05060A",
                fontFamily: FONT_MONO,
                fontSize: 22,
                fontWeight: 800,
                letterSpacing: "-0.01em",
              }}
            >
              sparrowx.net
            </div>
            <div
              style={{
                padding: "13px 26px",
                borderRadius: 9999,
                backgroundColor: "rgba(56, 189, 248, 0.14)",
                border: "2px solid #38BDF8",
                color: "#7DD3FC",
                fontFamily: FONT_MONO,
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: "-0.01em",
              }}
            >
              deploy.sparrowx.net
            </div>
          </div>
        </div>
      </div>

      <VoiceCaption cues={SCENE4_CAPTIONS} theme={theme} visible={showCaptions} />
    </GridCanvas>
  );
};

// ============================================================================
// MAIN COMPOSITION: SparrowXInfraReel (Dark Theme + Voiceover + Ambient BGM)
// ============================================================================
export const SparrowXInfraReel: React.FC<SparrowXInfraReelProps> = (props) => {
  const theme = getTheme(props.darkMode, "#F96246", "#38BDF8");

  return (
    <AbsoluteFill style={{ backgroundColor: theme.bg }}>
      {/* Continuous Warm Ambient Background Music with Smooth Fade-In / Fade-Out */}
      {props.enableMusic && (
        <Audio
          src={staticFile("audio/infra-bgm.mp3")}
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 72], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const fadeOut = interpolate(
              f,
              [INFRA_REEL_TOTAL_FRAMES - 120, INFRA_REEL_TOTAL_FRAMES],
              [1, 0],
              {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              },
            );
            return props.musicVolume * Math.min(fadeIn, fadeOut);
          }}
        />
      )}

      <Sequence from={INFRA_SCENE_1_START} durationInFrames={INFRA_SCENE_1_DUR}>
        <Scene1TheProblem theme={theme} showCaptions={props.showCaptions} />
        {props.enableVoiceover && (
          <Audio src={staticFile("voice/infra-scene1.mp3")} volume={1} />
        )}
      </Sequence>

      <Sequence from={INFRA_SCENE_2_START} durationInFrames={INFRA_SCENE_2_DUR}>
        <Scene2SparrowXCloud theme={theme} showCaptions={props.showCaptions} />
        {props.enableVoiceover && (
          <Audio src={staticFile("voice/infra-scene2.mp3")} volume={1} />
        )}
      </Sequence>

      <Sequence from={INFRA_SCENE_3_START} durationInFrames={INFRA_SCENE_3_DUR}>
        <Scene3Walkthrough theme={theme} showCaptions={props.showCaptions} />
        {props.enableVoiceover && (
          <Audio src={staticFile("voice/infra-scene3.mp3")} volume={1} />
        )}
      </Sequence>

      <Sequence from={INFRA_SCENE_4_START} durationInFrames={INFRA_SCENE_4_DUR}>
        <Scene4ComparisonCta theme={theme} showCaptions={props.showCaptions} />
        {props.enableVoiceover && (
          <Audio src={staticFile("voice/infra-scene4.mp3")} volume={1} />
        )}
      </Sequence>
    </AbsoluteFill>
  );
};
