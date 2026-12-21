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
import { GridCanvas } from "./components/GridCanvas";
import { CubicCurve, NetworkPath } from "./components/NetworkPath";
import { ServerRackCard } from "./components/ServerRackCard";
import { StatusPill } from "./components/StatusPill";
import { TerminalWindow } from "./components/TerminalWindow";
import { CaptionCue, VoiceCaption } from "./components/VoiceCaption";
import { SparrowXReelProps } from "./schema";
import { FONT_MONO, FONT_SANS, ReelTheme, SPRING_CONFIG, getTheme } from "./theme";

// Exact timeline matched to generated neural voiceover lengths (60fps)
export const SCENE_1_DUR = 660; // 11.0s (voice: 10.54s)
export const SCENE_2_DUR = 720; // 12.0s (voice: 11.62s)
export const SCENE_3_DUR = 810; // 13.5s (voice: 13.13s)
export const SCENE_4_DUR = 960; // 16.0s (voice: 14.95s)
export const TOTAL_DURATION_FRAMES =
  SCENE_1_DUR + SCENE_2_DUR + SCENE_3_DUR + SCENE_4_DUR; // 3150 frames = 52.5s

// ============================================================================
// SCENE 1 (Frames 0-660): "High ping." Hook & Timeout Collision
// ============================================================================
const SCENE1_CAPTIONS: CaptionCue[] = [
  { from: 4, to: 135, text: "High ping is killing your app.", highlight: "High ping" },
  {
    from: 140,
    to: 365,
    text: "Users in Chennai & Mumbai routed to overseas US servers...",
    highlight: "overseas US servers",
  },
  {
    from: 370,
    to: 635,
    text: "Every request takes a massive round trip — timing out at 248ms.",
    highlight: "248ms",
  },
];

const Scene1HighPing: React.FC<{
  theme: ReelTheme;
  hookTitle: string;
  showCaptions: boolean;
}> = ({ theme, hookTitle, showCaptions }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const titleEnter = spring({ frame, fps, config: SPRING_CONFIG });
  const titleBlur = interpolate(frame, [0, 16], [10, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Animated teal/orange selection highlight box sliding across first letter
  const selectWidth = interpolate(frame, [18, 48], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const topCardEnter = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: SPRING_CONFIG,
  });

  const bottomCard1Enter = spring({
    frame: Math.max(0, frame - 32),
    fps,
    config: SPRING_CONFIG,
  });

  const bottomCard2Enter = spring({
    frame: Math.max(0, frame - 42),
    fps,
    config: SPRING_CONFIG,
  });

  // Collision at frame 380 (timed right with voiceover "timing out at 248ms")
  const collisionFrame = 380;
  const collided = frame >= collisionFrame;
  const impactSpring = collided
    ? spring({
        frame: frame - collisionFrame,
        fps,
        config: { damping: 10, stiffness: 260, mass: 0.9 },
      })
    : 0;

  // Expanding shockwave ring burst on impact
  const shockScale = interpolate(frame, [collisionFrame, collisionFrame + 48], [0.4, 3.2], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const shockOpacity = interpolate(frame, [collisionFrame, collisionFrame + 48], [0.85, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Live ping counter ramping up to 248ms
  const livePing = Math.round(
    interpolate(frame, [260, collisionFrame], [42, 248], {
      easing: Easing.inOut(Easing.quad),
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  // Damped horizontal shake on collision
  const shakeX =
    frame >= collisionFrame && frame < collisionFrame + 32
      ? Math.sin((frame - collisionFrame) * 1.45) *
        interpolate(frame, [collisionFrame, collisionFrame + 32], [18, 0], {
          extrapolateRight: "clamp",
        })
      : 0;

  // Exit pan upward
  const exitY = interpolate(frame, [SCENE_1_DUR - 24, SCENE_1_DUR], [0, -110], {
    easing: Easing.in(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitOpacity = interpolate(frame, [SCENE_1_DUR - 22, SCENE_1_DUR], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const firstChar = hookTitle.slice(0, 1);
  const restTitle = hookTitle.slice(1);

  const leftCurve: CubicCurve = {
    p0: { x: 476, y: 18 },
    p1: { x: 476, y: 135 },
    p2: { x: 215, y: 135 },
    p3: { x: 215, y: 268 },
  };
  const rightCurve: CubicCurve = {
    p0: { x: 476, y: 18 },
    p1: { x: 476, y: 135 },
    p2: { x: 737, y: 135 },
    p3: { x: 737, y: 268 },
  };

  return (
    <>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "space-between",
          transform: `translateY(${exitY}px)`,
          opacity: exitOpacity,
        }}
      >
        {/* Headline with animated text-cursor selection box on first letter */}
        <div
          style={{
            textAlign: "center",
            transform: `translateY(${(1 - titleEnter) * 28}px)`,
            opacity: Math.min(1, titleEnter * 1.3),
            filter: `blur(${titleBlur}px)`,
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "baseline",
              fontSize: 94,
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 1.05,
              color: theme.textPrimary,
            }}
          >
            <span
              style={{
                position: "relative",
                display: "inline-block",
                padding: "0 4px",
              }}
            >
              <span
                style={{
                  position: "absolute",
                  left: 0,
                  top: 6,
                  bottom: 4,
                  width: `${selectWidth * 100}%`,
                  background: `linear-gradient(135deg, ${theme.accentCyan}42, ${theme.accentOrange}42)`,
                  borderRadius: 10,
                  borderLeft: `3.5px solid ${theme.accentCyan}`,
                  borderRight: selectWidth > 0.08 ? `3.5px solid ${theme.accentOrange}` : "none",
                  zIndex: 0,
                }}
              />
              <span style={{ position: "relative", zIndex: 1 }}>{firstChar}</span>
            </span>
            <span>{restTitle}</span>
          </div>
        </div>

        {/* Topology Diagram */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            position: "relative",
          }}
        >
          {/* Timeout pill popping above card on impact */}
          <div style={{ height: 54, display: "flex", alignItems: "center", marginBottom: 14 }}>
            {collided ? (
              <StatusPill
                label="Request timed out (248ms)"
                variant="error"
                theme={theme}
                animateIn
                delay={collisionFrame}
                pulse
                size="lg"
              />
            ) : (
              <StatusPill
                label={`Overseas RTT: ${livePing}ms`}
                variant={livePing > 140 ? "orange" : "neutral"}
                theme={theme}
                pulse
                size="md"
              />
            )}
          </div>

          {/* Top Node Card: CLOUD-US */}
          <div
            style={{
              width: 690,
              borderRadius: 28,
              padding: "30px 34px",
              backgroundColor: theme.surface,
              border: collided
                ? `2px solid ${theme.redBorder}`
                : `1.5px solid ${theme.borderStrong}`,
              boxShadow: collided
                ? `0 22px 68px rgba(239, 68, 68, 0.34), ${theme.shadowCard}`
                : theme.shadowStrong,
              transform: `perspective(1100px) rotateX(${(1 - topCardEnter) * 12}deg) translateX(${shakeX}px) translateY(${(1 - topCardEnter) * 32}px) scale(${0.94 + 0.06 * topCardEnter})`,
              opacity: Math.min(1, topCardEnter * 1.4),
              position: "relative",
              boxSizing: "border-box",
            }}
          >
            {/* Impact Shockwave Ring */}
            {collided && shockOpacity > 0.01 && (
              <div
                style={{
                  position: "absolute",
                  top: "50%",
                  left: "50%",
                  width: 140,
                  height: 140,
                  borderRadius: "50%",
                  border: "4px solid #EF4444",
                  boxShadow: "0 0 36px #EF4444",
                  transform: `translate(-50%, -50%) scale(${shockScale})`,
                  opacity: shockOpacity,
                  pointerEvents: "none",
                }}
              />
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                <div
                  style={{
                    width: 62,
                    height: 62,
                    borderRadius: 18,
                    backgroundColor: theme.darkMode ? "#161E2E" : "#F1F5F9",
                    border: `1px solid ${theme.border}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 28,
                    fontFamily: FONT_MONO,
                    fontWeight: 700,
                    color: collided ? theme.red : theme.textSecondary,
                  }}
                >
                  US
                </div>
                <div>
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 30,
                      fontWeight: 700,
                      color: theme.textPrimary,
                      letterSpacing: "-0.02em",
                    }}
                  >
                    CLOUD-US
                  </div>
                  <div
                    style={{
                      fontSize: 21,
                      fontWeight: 500,
                      color: theme.textMuted,
                      marginTop: 4,
                    }}
                  >
                    24 vCPU • Virginia / Overseas
                  </div>
                </div>
              </div>

              <StatusPill
                label={collided ? "timeout" : "online"}
                variant={collided ? "error" : "online"}
                theme={theme}
                pulse
                size="md"
              />
            </div>

            {/* Red Circular X Stamp */}
            {collided && (
              <div
                style={{
                  position: "absolute",
                  top: "50%",
                  left: "50%",
                  transform: `translate(-50%, -50%) scale(${0.35 + 0.65 * impactSpring})`,
                  opacity: Math.min(1, impactSpring * 1.4),
                  width: 96,
                  height: 96,
                  borderRadius: "50%",
                  backgroundColor: "#EF4444",
                  border: "5px solid #FFFFFF",
                  boxShadow: "0 16px 46px rgba(239, 68, 68, 0.65)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  zIndex: 10,
                }}
              >
                <svg width="46" height="46" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M6 6L18 18M18 6L6 18"
                    stroke="#FFFFFF"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
            )}
          </div>

          {/* SVG Curved Paths with link up pills + red colliding packets */}
          <svg
            width="952"
            height="286"
            viewBox="0 0 952 286"
            style={{ overflow: "visible", marginTop: -8, marginBottom: -8 }}
          >
            <NetworkPath
              curve={leftCurve}
              drawStartFrame={24}
              drawEndFrame={64}
              strokeColor={collided ? theme.red : theme.darkMode ? "#334155" : "#CBD5E1"}
              badgeText={collided ? "248ms" : "link up"}
              badgeColor={collided ? theme.red : theme.green}
              badgeBg={theme.surface}
              badgeBorder={collided ? theme.redBorder : theme.borderStrong}
              theme={theme}
              packetMode="collide-up"
              packetStartFrame={collisionFrame - 52}
              packetEndFrame={collisionFrame}
              packetColor="#EF4444"
            />
            <NetworkPath
              curve={rightCurve}
              drawStartFrame={30}
              drawEndFrame={70}
              strokeColor={collided ? theme.red : theme.darkMode ? "#334155" : "#CBD5E1"}
              badgeText={collided ? "262ms" : "link up"}
              badgeColor={collided ? theme.red : theme.green}
              badgeBg={theme.surface}
              badgeBorder={collided ? theme.redBorder : theme.borderStrong}
              theme={theme}
              packetMode="collide-up"
              packetStartFrame={collisionFrame - 48}
              packetEndFrame={collisionFrame}
              packetColor="#EF4444"
            />
          </svg>

          {/* Bottom Two User Node Cards */}
          <div
            style={{
              width: "100%",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 28,
            }}
          >
            {[
              { name: "User 1", city: "Chennai", enter: bottomCard1Enter, ping: "248ms" },
              { name: "User 2", city: "Mumbai", enter: bottomCard2Enter, ping: "262ms" },
            ].map((node) => (
              <div
                key={node.city}
                style={{
                  borderRadius: 24,
                  padding: "24px 26px",
                  backgroundColor: theme.surface,
                  border: `1.5px solid ${collided ? theme.redBorder : theme.borderStrong}`,
                  boxShadow: theme.shadowCard,
                  transform: `translateY(${(1 - node.enter) * 28}px) scale(${0.94 + 0.06 * node.enter})`,
                  opacity: Math.min(1, node.enter * 1.4),
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <span
                  style={{
                    fontFamily: FONT_SANS,
                    fontSize: 24,
                    fontWeight: 700,
                    color: theme.textPrimary,
                  }}
                >
                  {node.name} ({node.city})
                </span>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 17, color: theme.textMuted }}>
                    13,500 km hop
                  </span>
                  <span
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 18,
                      fontWeight: 700,
                      color: collided ? theme.red : theme.green,
                    }}
                  >
                    {collided ? `✕ ${node.ping}` : "● ready"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Explainer Telemetry Strip */}
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            gap: 24,
            fontFamily: FONT_MONO,
            fontSize: 18,
            color: theme.textMuted,
          }}
        >
          <span>SUBSEA HOPS: 14</span>
          <span>•</span>
          <span style={{ color: collided ? theme.red : theme.accentOrange }}>
            PACKET LOSS: {collided ? "18.4%" : "2.1%"}
          </span>
        </div>
      </div>

      <VoiceCaption cues={SCENE1_CAPTIONS} theme={theme} visible={showCaptions} />
    </>
  );
};

// ============================================================================
// SCENE 2 (Frames 660-1380): "Your code isn't broken." Full Diagnostics
// ============================================================================
const SCENE2_CAPTIONS: CaptionCue[] = [
  { from: 4, to: 140, text: "Your code isn't broken.", highlight: "isn't broken." },
  {
    from: 145,
    to: 390,
    text: "Your CPU is idle, your database is healthy, and your ports are up.",
    highlight: "database is healthy",
  },
  {
    from: 395,
    to: 690,
    text: "The real bottleneck is overseas routing — plus $24/mo with USD card fees.",
    highlight: "$24/mo with USD card fees",
  },
];

const Scene2CodeNotBroken: React.FC<{
  theme: ReelTheme;
  scene2Title: string;
  showCaptions: boolean;
}> = ({ theme, scene2Title, showCaptions }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const panInY = interpolate(frame, [0, 26], [90, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const panInOpacity = interpolate(frame, [0, 18], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const exitY = interpolate(frame, [SCENE_2_DUR - 24, SCENE_2_DUR], [0, -80], {
    easing: Easing.in(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitOpacity = interpolate(frame, [SCENE_2_DUR - 22, SCENE_2_DUR], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const words = scene2Title.trim().split(" ");
  const lastWord = words.pop() ?? "broken.";
  const leadingWords = words.join(" ");

  const brokenBlur = interpolate(frame, [16, 50], [12, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const monoMetrics = [
    { text: "• CPU 12% ok", delay: 140 },
    { text: "• RAM 1.4/4 GB ok", delay: 168 },
    { text: "uptime 14d 06h • 0 errors", delay: 196 },
  ];

  const checkPills = [
    { label: "Code OK", delay: 155 },
    { label: "DB OK", delay: 205 },
    { label: "Ports Up", delay: 255 },
  ];

  return (
    <>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "space-between",
          gap: 24,
          transform: `translateY(${panInY + exitY}px)`,
          opacity: panInOpacity * exitOpacity,
        }}
      >
        {/* Headline with blur-to-sharp reveal on "broken." */}
        <div style={{ textAlign: "center" }}>
          <div
            style={{
              fontSize: 74,
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 1.08,
              color: theme.textPrimary,
            }}
          >
            <span>{leadingWords} </span>
            <span
              style={{
                display: "inline-block",
                filter: `blur(${brokenBlur}px)`,
                color: theme.accentOrange,
                textShadow: theme.darkMode ? `0 0 36px ${theme.accentOrange}45` : "none",
              }}
            >
              {lastWord}
            </span>
          </div>
        </div>

        {/* Upper Hardware Rack Card */}
        <ServerRackCard
          title="APP NODE • prod-cluster"
          subtitle="Linux Kernel 6.8 • Container Runtime Active"
          badgeText="healthy"
          variant="app-node"
          theme={theme}
          delay={18}
        />

        {/* Two-Column Diagnostics Strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1.15fr 0.85fr",
            gap: 22,
            alignItems: "center",
          }}
        >
          <div
            style={{
              borderRadius: 22,
              padding: "22px 24px",
              backgroundColor: theme.surfaceGlass,
              border: `1.5px solid ${theme.border}`,
              boxShadow: theme.shadowCard,
              display: "flex",
              flexDirection: "column",
              gap: 14,
              backdropFilter: "blur(10px)",
            }}
          >
            {monoMetrics.map((m) => {
              const s = spring({
                frame: Math.max(0, frame - m.delay),
                fps,
                config: SPRING_CONFIG,
              });
              return (
                <div
                  key={m.text}
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: 20,
                    fontWeight: 600,
                    color: m.text.includes("ok") ? theme.textPrimary : theme.textMuted,
                    opacity: Math.min(1, s * 1.4),
                    transform: `translateX(${(1 - s) * -14}px)`,
                  }}
                >
                  {m.text}
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "stretch" }}>
            {checkPills.map((pill) => (
              <StatusPill
                key={pill.label}
                label={pill.label}
                prefix="✓"
                showDot={false}
                variant="healthy"
                theme={theme}
                animateIn
                delay={pill.delay}
                size="md"
                style={{
                  justifyContent: "flex-start",
                  padding: "13px 20px",
                  backgroundColor: theme.surfaceGlass,
                  boxShadow: theme.shadowCard,
                }}
              />
            ))}
          </div>
        </div>

        {/* Lower macOS-Style Terminal Window */}
        <TerminalWindow
          title="app • console"
          command="curl -I https://my-saas.app"
          typingStartFrame={340}
          charsPerFrame={2}
          enterDelay={30}
          tableAppearFrame={415}
          tableRow={[
            { label: "REGION", value: "US-East" },
            { label: "LATENCY", value: "248ms", highlight: "red" },
            { label: "BILL", value: "$24/mo (USD Card)", highlight: "orange" },
          ]}
        />
      </div>

      <VoiceCaption cues={SCENE2_CAPTIONS} theme={theme} visible={showCaptions} />
    </>
  );
};

// ============================================================================
// SCENE 3 (Frames 1380-2190): The SparrowX Fix ("Host closer. Pay in INR.")
// ============================================================================
const SCENE3_CAPTIONS: CaptionCue[] = [
  { from: 4, to: 140, text: "Switch to SparrowX.", highlight: "SparrowX" },
  {
    from: 145,
    to: 410,
    text: "Deploy directly onto Indian Intel Xeon Gold bare-metal in one command.",
    highlight: "Intel Xeon Gold",
  },
  {
    from: 415,
    to: 785,
    text: "14ms latency, DDoS protection, 1 free backup, dedicated IP & instant UPI billing.",
    highlight: "14ms latency",
  },
];

const Scene3SparrowXFix: React.FC<{
  theme: ReelTheme;
  scene3Title: string;
  showCaptions: boolean;
}> = ({ theme, scene3Title, showCaptions }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enterOpacity = interpolate(frame, [0, 18], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const titleSpring = spring({ frame: Math.max(0, frame - 6), fps, config: SPRING_CONFIG });
  const titleBlur = interpolate(frame, [6, 22], [10, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const exitY = interpolate(frame, [SCENE_3_DUR - 24, SCENE_3_DUR], [0, -80], {
    easing: Easing.in(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitOpacity = interpolate(frame, [SCENE_3_DUR - 22, SCENE_3_DUR], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Animated latency drop counter: 248ms -> 14ms
  const animatedMs = Math.round(
    interpolate(frame, [280, 420], [248, 14], {
      easing: Easing.out(Easing.cubic),
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const leftCurve: CubicCurve = {
    p0: { x: 476, y: 12 },
    p1: { x: 476, y: 105 },
    p2: { x: 225, y: 105 },
    p3: { x: 225, y: 196 },
  };
  const rightCurve: CubicCurve = {
    p0: { x: 476, y: 12 },
    p1: { x: 476, y: 105 },
    p2: { x: 727, y: 105 },
    p3: { x: 727, y: 196 },
  };

  return (
    <>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "space-between",
          gap: 16,
          opacity: enterOpacity * exitOpacity,
          transform: `translateY(${exitY}px)`,
        }}
      >
        {/* Headline */}
        <div
          style={{
            textAlign: "center",
            transform: `translateY(${(1 - titleSpring) * 24}px)`,
            filter: `blur(${titleBlur}px)`,
          }}
        >
          <div
            style={{
              fontSize: 70,
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 1.08,
              color: theme.textPrimary,
            }}
          >
            {scene3Title}
          </div>
        </div>

        {/* SparrowX Xeon Gold Hardware Node with Real Project Logo */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <ServerRackCard
            title="SPARROWX • XEON GOLD"
            subtitle="Indian Bare-Metal • 10 Gbps Unmetered"
            badgeText={`${animatedMs}ms • DDoS Protected`}
            variant="xeon-gold"
            theme={theme}
            delay={12}
            showLogo
          />

          {/* Fast Streaming Cyan & Orange Data Paths */}
          <svg
            width="952"
            height="210"
            viewBox="0 0 952 210"
            style={{ overflow: "visible", marginTop: -4, marginBottom: -4 }}
          >
            <NetworkPath
              curve={leftCurve}
              pathLength={340}
              drawStartFrame={24}
              drawEndFrame={60}
              strokeColor={theme.accentCyan}
              badgeText="12ms • ok"
              badgeColor={theme.darkMode ? theme.accentCyan : "#0284C7"}
              badgeBg={theme.surface}
              badgeBorder="rgba(56, 189, 248, 0.45)"
              theme={theme}
              packetMode="stream-down"
              packetStartFrame={46}
              packetColor={theme.accentCyan}
              secondaryPacketColor={theme.accentOrange}
              packetCount={4}
            />
            <NetworkPath
              curve={rightCurve}
              pathLength={340}
              drawStartFrame={30}
              drawEndFrame={66}
              strokeColor={theme.accentOrange}
              badgeText="14ms • ok"
              badgeColor={theme.accentOrange}
              badgeBg={theme.surface}
              badgeBorder="rgba(249, 98, 70, 0.45)"
              theme={theme}
              packetMode="stream-down"
              packetStartFrame={52}
              packetColor={theme.accentOrange}
              secondaryPacketColor={theme.accentCyan}
              packetCount={4}
            />
          </svg>

          {/* Indian Edge User Cards */}
          <div
            style={{
              width: "100%",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 24,
            }}
          >
            {[
              { city: "Chennai", ping: "12ms", color: theme.accentCyan, delay: 32 },
              { city: "Mumbai", ping: "14ms", color: theme.accentOrange, delay: 42 },
            ].map((node) => {
              const s = spring({
                frame: Math.max(0, frame - node.delay),
                fps,
                config: SPRING_CONFIG,
              });
              return (
                <div
                  key={node.city}
                  style={{
                    borderRadius: 20,
                    padding: "18px 24px",
                    backgroundColor: theme.surface,
                    border: `1.5px solid ${theme.borderStrong}`,
                    boxShadow: theme.shadowCard,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    transform: `translateY(${(1 - s) * 20}px)`,
                    opacity: Math.min(1, s * 1.4),
                  }}
                >
                  <span style={{ fontSize: 24, fontWeight: 700, color: theme.textPrimary }}>
                    {node.city}
                  </span>
                  <span
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 19,
                      fontWeight: 700,
                      color: node.color,
                    }}
                  >
                    ● {node.ping} • 0% loss
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Terminal: sparrowx deploy --region india */}
        <TerminalWindow
          title="sparrowx • cli"
          command="sparrowx deploy --region india"
          typingStartFrame={120}
          charsPerFrame={2}
          enterDelay={12}
          checkLines={[
            { text: "Deployed on Intel Xeon Gold", appearAtFrame: 240 },
            { text: "1 Free Backup + Dedicated IP", appearAtFrame: 460 },
            { text: "L3/L4/L7 DDoS Shield Active", appearAtFrame: 530 },
            { text: "99.99% Uptime • Instant UPI Billing", appearAtFrame: 600 },
          ]}
        />
      </div>

      <VoiceCaption cues={SCENE3_CAPTIONS} theme={theme} visible={showCaptions} />
    </>
  );
};

// ============================================================================
// SCENE 4 (Frames 2190-3150): Pricing Cards & Real SparrowX Logo Lockup
// ============================================================================
const SCENE4_CAPTIONS: CaptionCue[] = [
  {
    from: 4,
    to: 220,
    text: "Start with Vibe-Coder PaaS at ₹299/mo...",
    highlight: "₹299/mo",
  },
  {
    from: 225,
    to: 410,
    text: "AI & MCP Hosting at ₹599/mo...",
    highlight: "₹599/mo",
  },
  {
    from: 415,
    to: 610,
    text: "Or Intel Xeon KVM VPS at ₹999/mo.",
    highlight: "₹999/mo",
  },
  {
    from: 615,
    to: 895,
    text: "SparrowX — Indian Bare-Metal Cloud & AI Infra.",
    highlight: "SparrowX",
  },
];

const Scene4PricingAndLockup: React.FC<{
  theme: ReelTheme;
  props: SparrowXReelProps;
}> = ({ theme, props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cards = [
    {
      title: "Vibe-Coder PaaS",
      host: "deploy.sparrowx.net",
      price: props.paasPrice,
      accent: theme.accentCyan,
      tag: "GIT PUSH • AUTO SSL",
      delay: 16,
    },
    {
      title: "AI & MCP Hosting",
      host: "ai.sparrowx.net",
      price: props.aiPrice,
      accent: theme.accentOrange,
      tag: "AGENTS • ISOLATED RUNTIME",
      delay: 215,
    },
    {
      title: "Intel Xeon KVM VPS",
      host: props.domain,
      price: props.vpsPrice,
      accent: "#10B981",
      tag: "1 FREE BACKUP • DEDICATED IP",
      delay: 405,
    },
  ];

  // Transition to final SparrowX Logo Lockup at frame 615 (synced with voiceover)
  const lockupStart = 615;
  const pricingFade = interpolate(frame, [lockupStart - 22, lockupStart + 4], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const pricingSlide = interpolate(frame, [lockupStart - 22, lockupStart + 4], [0, -50], {
    easing: Easing.in(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const lockupSpring =
    frame >= lockupStart
      ? spring({ frame: frame - lockupStart, fps, config: SPRING_CONFIG })
      : 0;
  const lockupBlur = interpolate(frame, [lockupStart, lockupStart + 22], [12, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const haloPulse = 0.85 + 0.15 * Math.sin(frame * 0.09);

  const headerEnter = spring({ frame, fps, config: SPRING_CONFIG });

  return (
    <>
      <div style={{ position: "relative", height: "100%", width: "100%" }}>
        {/* Part A: Stacked Pricing Cards */}
        {pricingFade > 0.01 && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 28,
              opacity: pricingFade,
              transform: `translateY(${pricingSlide}px)`,
            }}
          >
            <div
              style={{
                textAlign: "center",
                marginBottom: 6,
                opacity: Math.min(1, headerEnter * 1.4),
                transform: `translateY(${(1 - headerEnter) * 20}px)`,
              }}
            >
              <StatusPill
                label="ZERO USD FX MARKUP • INSTANT UPI"
                variant="orange"
                theme={theme}
                size="md"
                style={{ marginBottom: 18 }}
              />
              <div
                style={{
                  fontSize: 66,
                  fontWeight: 800,
                  letterSpacing: "-0.04em",
                  color: theme.textPrimary,
                  lineHeight: 1.08,
                }}
              >
                Built for Indian Devs.
              </div>
            </div>

            {cards.map((card) => {
              const s = spring({
                frame: Math.max(0, frame - card.delay),
                fps,
                config: SPRING_CONFIG,
              });
              const rotateX = (1 - s) * 14;
              return (
                <div
                  key={card.title}
                  style={{
                    borderRadius: 28,
                    padding: "30px 34px",
                    backgroundColor: theme.surface,
                    border: `1.5px solid ${theme.borderStrong}`,
                    boxShadow: `${theme.shadowStrong}, 0 0 36px ${card.accent}18`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 20,
                    transform: `perspective(1100px) rotateX(${rotateX}deg) translateY(${(1 - s) * 44}px) scale(${0.94 + 0.06 * s})`,
                    opacity: Math.min(1, s * 1.35),
                    position: "relative",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: 7,
                      backgroundColor: card.accent,
                      boxShadow: `0 0 18px ${card.accent}`,
                    }}
                  />
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingLeft: 10 }}>
                    <span
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 15,
                        fontWeight: 700,
                        color: card.accent,
                        letterSpacing: "0.08em",
                      }}
                    >
                      {card.tag}
                    </span>
                    <span
                      style={{
                        fontSize: 34,
                        fontWeight: 800,
                        color: theme.textPrimary,
                        letterSpacing: "-0.03em",
                      }}
                    >
                      {card.title}
                    </span>
                    <span
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 20,
                        color: theme.textMuted,
                      }}
                    >
                      {card.host}
                    </span>
                  </div>

                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 38,
                      fontWeight: 800,
                      color: theme.textPrimary,
                      backgroundColor: theme.darkMode ? "rgba(255,255,255,0.06)" : "#F1F5F9",
                      border: `1px solid ${theme.borderStrong}`,
                      padding: "16px 24px",
                      borderRadius: 20,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {card.price}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Part B: Glowing Final Lockup with Real Project Logo */}
        {frame >= lockupStart && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 30,
              opacity: Math.min(1, lockupSpring * 1.4),
              transform: `scale(${0.88 + 0.12 * lockupSpring}) translateY(${(1 - lockupSpring) * 28}px)`,
              filter: `blur(${lockupBlur}px)`,
            }}
          >
            {/* Glowing Halo + Real SparrowX Project Logo */}
            <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <div
                style={{
                  position: "absolute",
                  width: 260,
                  height: 260,
                  borderRadius: "50%",
                  background: `radial-gradient(circle, ${theme.accentOrange}45 0%, ${theme.accentCyan}25 45%, transparent 72%)`,
                  transform: `scale(${haloPulse})`,
                  filter: "blur(14px)",
                }}
              />
              <div
                style={{
                  position: "relative",
                  width: 176,
                  height: 176,
                  borderRadius: 42,
                  background: theme.darkMode
                    ? "linear-gradient(145deg, #101624 0%, #070A12 100%)"
                    : "#FFFFFF",
                  border: `2px solid ${theme.accentOrange}66`,
                  boxShadow: `0 26px 70px rgba(0,0,0,0.6), 0 0 44px ${theme.accentOrange}38`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 24,
                  boxSizing: "border-box",
                }}
              >
                <Img
                  src={staticFile("sparrowx-logo.png")}
                  style={{ width: "100%", height: "100%", objectFit: "contain" }}
                />
              </div>
            </div>

            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 108,
                fontWeight: 800,
                letterSpacing: "0.08em",
                color: theme.textPrimary,
                lineHeight: 1,
                textShadow: theme.darkMode ? `0 0 42px ${theme.accentCyan}28` : "none",
              }}
            >
              {props.brandName}
            </div>

            <div
              style={{
                fontFamily: FONT_SANS,
                fontSize: 34,
                fontWeight: 500,
                color: theme.textSecondary,
                textAlign: "center",
                letterSpacing: "-0.02em",
              }}
            >
              {props.tagline}
            </div>

            <div
              style={{
                marginTop: 14,
                padding: "18px 44px",
                borderRadius: 9999,
                background: `linear-gradient(135deg, ${theme.accentOrange}, #E11D48)`,
                color: "#FFFFFF",
                fontFamily: FONT_MONO,
                fontSize: 30,
                fontWeight: 700,
                letterSpacing: "0.03em",
                boxShadow: `0 20px 55px ${theme.accentOrange}55`,
              }}
            >
              {props.domain}
            </div>
          </div>
        )}
      </div>

      <VoiceCaption cues={SCENE4_CAPTIONS} theme={theme} visible={props.showCaptions} />
    </>
  );
};

// ============================================================================
// MAIN COMPOSITION: 3150 Frames @ 60fps (52.5 Seconds, 1080x1920 9:16 Vertical)
// ============================================================================
export const SparrowXReel: React.FC<SparrowXReelProps> = (props) => {
  const frame = useCurrentFrame();
  const theme = getTheme(props.darkMode, props.accentOrange, props.accentCyan);

  const gridOffsetY = interpolate(frame, [0, TOTAL_DURATION_FRAMES], [0, -288]);

  const s2Start = SCENE_1_DUR;
  const s3Start = SCENE_1_DUR + SCENE_2_DUR;
  const s4Start = SCENE_1_DUR + SCENE_2_DUR + SCENE_3_DUR;

  const sceneIndex =
    frame < s2Start ? 1 : frame < s3Start ? 2 : frame < s4Start ? 3 : 4;

  return (
    <AbsoluteFill>
      <GridCanvas
        theme={theme}
        gridOffsetY={gridOffsetY}
        sceneIndex={sceneIndex}
        totalScenes={4}
        progress={frame / TOTAL_DURATION_FRAMES}
      >
        <Sequence durationInFrames={SCENE_1_DUR} layout="none">
          {props.enableVoiceover && <Audio src={staticFile("voice/scene1.mp3")} />}
          <Scene1HighPing
            theme={theme}
            hookTitle={props.hookTitle}
            showCaptions={props.showCaptions}
          />
        </Sequence>

        <Sequence from={s2Start} durationInFrames={SCENE_2_DUR} layout="none">
          {props.enableVoiceover && <Audio src={staticFile("voice/scene2.mp3")} />}
          <Scene2CodeNotBroken
            theme={theme}
            scene2Title={props.scene2Title}
            showCaptions={props.showCaptions}
          />
        </Sequence>

        <Sequence from={s3Start} durationInFrames={SCENE_3_DUR} layout="none">
          {props.enableVoiceover && <Audio src={staticFile("voice/scene3.mp3")} />}
          <Scene3SparrowXFix
            theme={theme}
            scene3Title={props.scene3Title}
            showCaptions={props.showCaptions}
          />
        </Sequence>

        <Sequence from={s4Start} durationInFrames={SCENE_4_DUR} layout="none">
          {props.enableVoiceover && <Audio src={staticFile("voice/scene4.mp3")} />}
          <Scene4PricingAndLockup theme={theme} props={props} />
        </Sequence>
      </GridCanvas>
    </AbsoluteFill>
  );
};
