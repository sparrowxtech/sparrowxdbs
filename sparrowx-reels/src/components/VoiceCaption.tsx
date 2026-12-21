import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_SANS, ReelTheme, SPRING_CONFIG } from "../theme";

export interface CaptionCue {
  from: number;
  to: number;
  text: string;
  highlight?: string;
}

interface VoiceCaptionProps {
  cues: CaptionCue[];
  theme: ReelTheme;
  visible: boolean;
}

export const VoiceCaption: React.FC<VoiceCaptionProps> = ({ cues, theme, visible }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!visible) return null;

  const active = cues.find((c) => frame >= c.from && frame <= c.to);
  if (!active) return null;

  const localFrame = frame - active.from;
  const remaining = active.to - frame;

  const pop = spring({
    frame: localFrame,
    fps,
    config: SPRING_CONFIG,
  });

  const fadeOut = interpolate(remaining, [0, 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const parts = active.highlight ? active.text.split(active.highlight) : [active.text];

  return (
    <div
      style={{
        position: "absolute",
        left: 56,
        right: 56,
        bottom: 222,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        zIndex: 30,
      }}
    >
      <div
        style={{
          padding: "16px 28px",
          borderRadius: 20,
          backgroundColor: theme.darkMode ? "rgba(8, 11, 18, 0.86)" : "rgba(15, 23, 42, 0.88)",
          border: `1.5px solid ${theme.darkMode ? "rgba(56, 189, 248, 0.28)" : "rgba(255,255,255,0.16)"}`,
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.45)",
          backdropFilter: "blur(12px)",
          textAlign: "center",
          fontFamily: FONT_SANS,
          fontSize: 27,
          fontWeight: 600,
          lineHeight: 1.32,
          color: "#F8FAFC",
          letterSpacing: "-0.015em",
          opacity: Math.min(1, pop * 1.4) * fadeOut,
          transform: `translateY(${(1 - pop) * 14}px) scale(${0.96 + 0.04 * pop})`,
          maxWidth: 920,
        }}
      >
        {parts.length === 2 && active.highlight ? (
          <>
            <span>{parts[0]}</span>
            <span style={{ color: theme.accentCyan, fontWeight: 800 }}>{active.highlight}</span>
            <span>{parts[1]}</span>
          </>
        ) : (
          active.text
        )}
      </div>
    </div>
  );
};
