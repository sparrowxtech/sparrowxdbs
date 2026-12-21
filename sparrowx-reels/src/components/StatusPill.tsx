import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_MONO, ReelTheme, SPRING_CONFIG } from "../theme";

export type PillVariant = "online" | "error" | "healthy" | "cyan" | "orange" | "neutral";

interface StatusPillProps {
  label: string;
  variant?: PillVariant;
  theme: ReelTheme;
  showDot?: boolean;
  prefix?: string;
  delay?: number;
  animateIn?: boolean;
  pulse?: boolean;
  size?: "sm" | "md" | "lg";
  style?: React.CSSProperties;
}

export const StatusPill: React.FC<StatusPillProps> = ({
  label,
  variant = "online",
  theme,
  showDot = true,
  prefix,
  delay = 0,
  animateIn = false,
  pulse = false,
  size = "md",
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = animateIn
    ? spring({
        frame: Math.max(0, frame - delay),
        fps,
        config: SPRING_CONFIG,
      })
    : 1;

  const pulseOpacity = pulse ? 0.55 + 0.45 * Math.sin(frame * 0.22) : 1;

  const palette = (() => {
    switch (variant) {
      case "online":
      case "healthy":
        return {
          bg: theme.greenBg,
          border: theme.greenBorder,
          color: theme.green,
          dot: "#10B981",
        };
      case "error":
        return {
          bg: theme.redBg,
          border: theme.redBorder,
          color: theme.red,
          dot: "#EF4444",
        };
      case "cyan":
        return {
          bg: theme.darkMode ? "rgba(56, 189, 248, 0.14)" : "rgba(14, 165, 233, 0.12)",
          border: theme.darkMode ? "rgba(56, 189, 248, 0.36)" : "rgba(14, 165, 233, 0.32)",
          color: theme.darkMode ? theme.accentCyan : "#0284C7",
          dot: theme.accentCyan,
        };
      case "orange":
        return {
          bg: "rgba(249, 98, 70, 0.14)",
          border: "rgba(249, 98, 70, 0.38)",
          color: theme.accentOrange,
          dot: theme.accentOrange,
        };
      case "neutral":
      default:
        return {
          bg: theme.surfaceGlass,
          border: theme.borderStrong,
          color: theme.textSecondary,
          dot: theme.textMuted,
        };
    }
  })();

  const padding =
    size === "sm"
      ? "6px 14px"
      : size === "lg"
        ? "12px 24px"
        : "8px 18px";
  const fontSize = size === "sm" ? 18 : size === "lg" ? 24 : 20;

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding,
        borderRadius: 9999,
        backgroundColor: palette.bg,
        border: `1.5px solid ${palette.border}`,
        color: palette.color,
        fontFamily: FONT_MONO,
        fontSize,
        fontWeight: 600,
        letterSpacing: "-0.01em",
        whiteSpace: "nowrap",
        opacity: animateIn ? Math.min(1, pop * 1.3) : 1,
        transform: animateIn ? `scale(${0.82 + 0.18 * pop}) translateY(${(1 - pop) * 10}px)` : undefined,
        backdropFilter: "blur(8px)",
        ...style,
      }}
    >
      {showDot && (
        <span
          style={{
            width: size === "lg" ? 11 : 9,
            height: size === "lg" ? 11 : 9,
            borderRadius: "50%",
            backgroundColor: palette.dot,
            boxShadow: `0 0 12px ${palette.dot}`,
            opacity: pulseOpacity,
            flexShrink: 0,
          }}
        />
      )}
      {prefix && <span>{prefix}</span>}
      <span>{label}</span>
    </div>
  );
};
