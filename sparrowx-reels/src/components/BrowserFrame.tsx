import React from "react";
import { Img } from "remotion";
import { FONT_MONO, ReelTheme } from "../theme";

interface BrowserFrameProps {
  url: string;
  imageSrc: string;
  theme: ReelTheme;
  imageScale?: number;
  imageTranslateX?: number;
  imageTranslateY?: number;
  height?: number;
}

export const BrowserFrame: React.FC<BrowserFrameProps> = ({
  url,
  imageSrc,
  theme,
  imageScale = 1,
  imageTranslateX = 0,
  imageTranslateY = 0,
  height = 590,
}) => {
  const isDark = theme.darkMode;

  return (
    <div
      style={{
        width: "100%",
        borderRadius: 24,
        backgroundColor: "#06080F",
        border: isDark
          ? "1.5px solid rgba(56, 189, 248, 0.24)"
          : `1.5px solid ${theme.borderStrong}`,
        boxShadow: isDark
          ? "0 32px 80px rgba(0, 0, 0, 0.72), 0 0 42px rgba(56, 189, 248, 0.12)"
          : "0 30px 70px rgba(15, 23, 42, 0.16), 0 8px 20px rgba(15, 23, 42, 0.08)",
        overflow: "hidden",
      }}
    >
      {/* Sleek macOS Browser Chrome */}
      <div
        style={{
          height: 54,
          padding: "0 20px",
          backgroundColor: isDark ? "#0F1522" : "#F8FAFC",
          borderBottom: isDark
            ? "1px solid rgba(255, 255, 255, 0.09)"
            : "1px solid #E2E8F0",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span
            style={{
              width: 13,
              height: 13,
              borderRadius: "50%",
              backgroundColor: "#FF5F56",
            }}
          />
          <span
            style={{
              width: 13,
              height: 13,
              borderRadius: "50%",
              backgroundColor: "#FFBD2E",
            }}
          />
          <span
            style={{
              width: 13,
              height: 13,
              borderRadius: "50%",
              backgroundColor: "#27C93F",
            }}
          />
        </div>

        <div
          style={{
            flex: 1,
            maxWidth: 520,
            height: 34,
            borderRadius: 10,
            backgroundColor: isDark ? "#070B14" : "#FFFFFF",
            border: isDark
              ? "1px solid rgba(255, 255, 255, 0.11)"
              : "1px solid #E2E8F0",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: "0 14px",
            fontFamily: FONT_MONO,
            fontSize: 16,
            fontWeight: 600,
            color: isDark ? "#E2E8F0" : "#334155",
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#10B981"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>{url}</span>
        </div>

        <div style={{ width: 57 }} />
      </div>

      {/* Viewport with gentle zoom/pan */}
      <div
        style={{
          width: "100%",
          height,
          overflow: "hidden",
          position: "relative",
          backgroundColor: "#020307",
        }}
      >
        <Img
          src={imageSrc}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "top center",
            transform: `scale(${imageScale}) translate(${imageTranslateX}px, ${imageTranslateY}px)`,
            transformOrigin: "center top",
          }}
        />
      </div>
    </div>
  );
};
