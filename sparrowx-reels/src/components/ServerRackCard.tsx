import React from "react";
import { Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_MONO, FONT_SANS, ReelTheme, SPRING_CONFIG } from "../theme";
import { StatusPill } from "./StatusPill";

interface ServerRackCardProps {
  title: string;
  subtitle?: string;
  badgeText: string;
  variant: "app-node" | "xeon-gold";
  theme: ReelTheme;
  delay?: number;
  showLogo?: boolean;
}

export const ServerRackCard: React.FC<ServerRackCardProps> = ({
  title,
  subtitle,
  badgeText,
  variant,
  theme,
  delay = 0,
  showLogo = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: SPRING_CONFIG,
  });

  const isXeon = variant === "xeon-gold";
  const ledPulse1 = Math.sin(frame * 0.35) > -0.2 ? 1 : 0.25;
  const ledPulse2 = Math.sin(frame * 0.28 + 1.4) > 0 ? 1 : 0.3;
  const ledPulse3 = Math.sin(frame * 0.45 + 2.6) > -0.3 ? 1 : 0.2;

  const primaryLed = isXeon ? theme.accentOrange : "#10B981";
  const secondaryLed = isXeon ? theme.accentCyan : "#34D399";

  // Diagonal holographic light sweep across chassis
  const sweepX = interpolate(frame % 160, [0, 160], [-320, 1240]);
  const rotateX = (1 - enter) * 14;

  return (
    <div
      style={{
        width: "100%",
        borderRadius: 28,
        padding: "26px 30px",
        background: isXeon
          ? "linear-gradient(145deg, #0C111E 0%, #151E32 52%, #090D16 100%)"
          : "linear-gradient(145deg, #131822 0%, #202736 48%, #0E1219 100%)",
        border: isXeon
          ? "2px solid rgba(56, 189, 248, 0.42)"
          : "1.5px solid rgba(255, 255, 255, 0.14)",
        boxShadow: isXeon
          ? `0 26px 70px rgba(0, 0, 0, 0.65), 0 0 46px ${theme.accentOrange}28, 0 0 40px ${theme.accentCyan}28`
          : "0 22px 56px rgba(0, 0, 0, 0.48), 0 1px 0 rgba(255,255,255,0.12) inset",
        transform: `perspective(1100px) rotateX(${rotateX}deg) translateY(${(1 - enter) * 28}px) scale(${0.95 + 0.05 * enter})`,
        opacity: Math.min(1, enter * 1.4),
        position: "relative",
        overflow: "hidden",
        boxSizing: "border-box",
      }}
    >
      {/* Brushed metal sheen highlight */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(115deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.01) 38%, transparent 60%)",
          pointerEvents: "none",
        }}
      />

      {/* Animated Diagonal Light Sweep */}
      <div
        style={{
          position: "absolute",
          top: -60,
          bottom: -60,
          left: sweepX,
          width: 160,
          transform: "skewX(-24deg)",
          background: isXeon
            ? `linear-gradient(90deg, transparent, ${theme.accentCyan}22, ${theme.accentOrange}18, transparent)`
            : "linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)",
          pointerEvents: "none",
        }}
      />

      {/* Top Row: Optional Logo + Rack label + Status Pill */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          marginBottom: 22,
          position: "relative",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {showLogo && (
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 15,
                backgroundColor: "rgba(255,255,255,0.06)",
                border: `1.5px solid ${theme.accentOrange}55`,
                boxShadow: `0 0 22px ${theme.accentOrange}30`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 7,
                boxSizing: "border-box",
                flexShrink: 0,
              }}
            >
              <Img
                src={staticFile("sparrowx-logo.png")}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div
              style={{
                fontFamily: FONT_MONO,
                fontSize: 22,
                fontWeight: 700,
                color: "#F8FAFC",
                letterSpacing: "0.04em",
              }}
            >
              {title}
            </div>
            {subtitle && (
              <div
                style={{
                  fontFamily: FONT_SANS,
                  fontSize: 18,
                  fontWeight: 500,
                  color: "#94A3B8",
                }}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <StatusPill
          label={badgeText}
          variant={isXeon ? "cyan" : "healthy"}
          theme={theme}
          pulse
          size="md"
          style={
            isXeon
              ? {
                  backgroundColor: "rgba(56, 189, 248, 0.14)",
                  border: "1.5px solid rgba(56, 189, 248, 0.42)",
                  color: "#7DD3FC",
                }
              : {
                  backgroundColor: "rgba(16, 185, 129, 0.16)",
                  border: "1.5px solid rgba(16, 185, 129, 0.42)",
                  color: "#34D399",
                }
          }
        />
      </div>

      {/* Hardware Faceplate: Drive bays + LED indicator bank */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 18,
          padding: "16px 20px",
          borderRadius: 16,
          backgroundColor: "rgba(5, 7, 12, 0.72)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          position: "relative",
        }}
      >
        {/* 4 NVMe Drive Bays */}
        <div style={{ display: "flex", gap: 10, flex: 1 }}>
          {[0, 1, 2, 3].map((bay) => {
            const bayActivity = Math.sin(frame * 0.4 + bay * 1.7) > 0.1 ? 1 : 0.28;
            return (
              <div
                key={bay}
                style={{
                  flex: 1,
                  height: 50,
                  borderRadius: 10,
                  background: "linear-gradient(180deg, #1E2432 0%, #141923 100%)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  padding: "8px 10px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  boxSizing: "border-box",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 11,
                      color: "#64748B",
                      fontWeight: 600,
                    }}
                  >
                    NVMe {bay + 1}
                  </span>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      backgroundColor: bay % 2 === 0 ? primaryLed : secondaryLed,
                      opacity: bayActivity,
                      boxShadow: `0 0 8px ${bay % 2 === 0 ? primaryLed : secondaryLed}`,
                    }}
                  />
                </div>
                <div style={{ display: "flex", gap: 3 }}>
                  {[0, 1, 2, 3, 4].map((slot) => (
                    <div
                      key={slot}
                      style={{
                        flex: 1,
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: "rgba(255,255,255,0.08)",
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Blinking LED Status Cluster */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            paddingLeft: 14,
            borderLeft: "1px solid rgba(255,255,255,0.08)",
            minWidth: 118,
          }}
        >
          {[
            { label: "SYST", color: primaryLed, opacity: ledPulse1 },
            { label: "STAT", color: secondaryLed, opacity: ledPulse2 },
            { label: isXeon ? "10G" : "LINK", color: primaryLed, opacity: ledPulse3 },
          ].map((led) => (
            <div
              key={led.label}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <span
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: 13,
                  fontWeight: 700,
                  color: "#94A3B8",
                  letterSpacing: "0.08em",
                }}
              >
                {led.label}
              </span>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  backgroundColor: led.color,
                  opacity: led.opacity,
                  boxShadow: `0 0 12px ${led.color}`,
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
