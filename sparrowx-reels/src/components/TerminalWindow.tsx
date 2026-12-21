import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT_MONO, SPRING_CONFIG } from "../theme";

export interface TerminalTableCol {
  label: string;
  value: string;
  highlight?: "red" | "green" | "cyan" | "orange";
}

export interface TerminalCheckLine {
  text: string;
  appearAtFrame: number;
}

interface TerminalWindowProps {
  title: string;
  command: string;
  typingStartFrame: number;
  charsPerFrame?: number;
  tableRow?: TerminalTableCol[];
  tableAppearFrame?: number;
  checkLines?: TerminalCheckLine[];
  enterDelay?: number;
}

export const TerminalWindow: React.FC<TerminalWindowProps> = ({
  title,
  command,
  typingStartFrame,
  charsPerFrame = 2,
  tableRow,
  tableAppearFrame = 60,
  checkLines,
  enterDelay = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame: Math.max(0, frame - enterDelay),
    fps,
    config: SPRING_CONFIG,
  });

  const elapsed = Math.max(0, frame - typingStartFrame);
  const typedCount = Math.min(command.length, Math.floor(elapsed * charsPerFrame));
  const typedText = command.slice(0, typedCount);
  const cursorVisible = Math.floor(frame / 18) % 2 === 0;

  const tableEnter =
    tableRow && frame >= tableAppearFrame
      ? spring({
          frame: frame - tableAppearFrame,
          fps,
          config: SPRING_CONFIG,
        })
      : 0;

  const colorMap = {
    red: "#F87171",
    green: "#34D399",
    cyan: "#38BDF8",
    orange: "#F96246",
  };

  return (
    <div
      style={{
        width: "100%",
        borderRadius: 24,
        backgroundColor: "#0B0F17",
        border: "1.5px solid rgba(255, 255, 255, 0.12)",
        boxShadow: "0 24px 60px rgba(5, 8, 18, 0.34)",
        overflow: "hidden",
        transform: `translateY(${(1 - enter) * 24}px) scale(${0.96 + 0.04 * enter})`,
        opacity: Math.min(1, enter * 1.4),
      }}
    >
      {/* macOS Title Bar */}
      <div
        style={{
          height: 50,
          padding: "0 22px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: "#121826",
          borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 13, height: 13, borderRadius: "50%", backgroundColor: "#FF5F56" }} />
          <span style={{ width: 13, height: 13, borderRadius: "50%", backgroundColor: "#FFBD2E" }} />
          <span style={{ width: 13, height: 13, borderRadius: "50%", backgroundColor: "#27C93F" }} />
        </div>
        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: 17,
            fontWeight: 500,
            color: "#94A3B8",
            letterSpacing: "0.02em",
          }}
        >
          {title}
        </div>
        <div style={{ width: 59 }} />
      </div>

      {/* Console Body */}
      <div
        style={{
          padding: "24px 28px 28px",
          fontFamily: FONT_MONO,
          display: "flex",
          flexDirection: "column",
          gap: 20,
          minHeight: 196,
          boxSizing: "border-box",
        }}
      >
        {/* Command Line */}
        <div
          style={{
            fontSize: 22,
            lineHeight: 1.45,
            color: "#F8FAFC",
            fontWeight: 500,
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <span style={{ color: "#38BDF8", marginRight: 10, fontWeight: 700 }}>$</span>
          <span>{typedText}</span>
          {cursorVisible && (
            <span
              style={{
                display: "inline-block",
                width: 11,
                height: 24,
                backgroundColor: "#38BDF8",
                marginLeft: 4,
                verticalAlign: "middle",
                borderRadius: 2,
              }}
            />
          )}
        </div>

        {/* Clean Table Output (Scene 2) */}
        {tableRow && tableEnter > 0.01 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1.35fr",
              gap: 14,
              padding: "16px 18px",
              borderRadius: 14,
              backgroundColor: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              opacity: tableEnter,
              transform: `translateY(${(1 - tableEnter) * 10}px)`,
            }}
          >
            {tableRow.map((col) => (
              <div key={col.label} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: "#64748B",
                    letterSpacing: "0.08em",
                  }}
                >
                  {col.label}
                </span>
                <span
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: col.highlight ? colorMap[col.highlight] : "#E2E8F0",
                  }}
                >
                  {col.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Sequential Green Checkmark Lines (Scene 3) */}
        {checkLines && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {checkLines.map((line) => {
              if (frame < line.appearAtFrame) return null;
              const lineSpring = spring({
                frame: frame - line.appearAtFrame,
                fps,
                config: SPRING_CONFIG,
              });
              return (
                <div
                  key={line.text}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    fontSize: 21,
                    fontWeight: 600,
                    color: "#E2E8F0",
                    opacity: Math.min(1, lineSpring * 1.4),
                    transform: `translateX(${(1 - lineSpring) * -14}px)`,
                  }}
                >
                  <span style={{ color: "#34D399", fontWeight: 800, fontSize: 23 }}>✓</span>
                  <span>{line.text}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
