import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { FONT_MONO, ReelTheme } from "../theme";

export interface Point {
  x: number;
  y: number;
}

export interface CubicCurve {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
}

const evalCubic = (c: CubicCurve, t: number): Point => {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * c.p0.x + 3 * uu * t * c.p1.x + 3 * u * tt * c.p2.x + ttt * c.p3.x,
    y: uuu * c.p0.y + 3 * uu * t * c.p1.y + 3 * u * tt * c.p2.y + ttt * c.p3.y,
  };
};

interface NetworkPathProps {
  curve: CubicCurve;
  pathLength?: number;
  drawStartFrame?: number;
  drawEndFrame?: number;
  strokeColor: string;
  strokeWidth?: number;
  badgeText?: string;
  badgeColor?: string;
  badgeBg?: string;
  badgeBorder?: string;
  badgeT?: number;
  theme: ReelTheme;
  /** Mode for animated packets along the curve */
  packetMode?: "none" | "collide-up" | "stream-down";
  packetStartFrame?: number;
  packetEndFrame?: number;
  packetColor?: string;
  secondaryPacketColor?: string;
  packetCount?: number;
}

export const NetworkPath: React.FC<NetworkPathProps> = ({
  curve,
  pathLength = 420,
  drawStartFrame = 10,
  drawEndFrame = 45,
  strokeColor,
  strokeWidth = 3.5,
  badgeText,
  badgeColor,
  badgeBg,
  badgeBorder,
  badgeT = 0.52,
  theme,
  packetMode = "none",
  packetStartFrame = 0,
  packetEndFrame = 90,
  packetColor = "#EF4444",
  secondaryPacketColor,
  packetCount = 3,
}) => {
  const frame = useCurrentFrame();

  const drawProgress = interpolate(frame, [drawStartFrame, drawEndFrame], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const d = `M ${curve.p0.x} ${curve.p0.y} C ${curve.p1.x} ${curve.p1.y}, ${curve.p2.x} ${curve.p2.y}, ${curve.p3.x} ${curve.p3.y}`;
  const mid = evalCubic(curve, badgeT);

  const badgeOpacity = interpolate(frame, [drawEndFrame - 8, drawEndFrame + 8], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const packets: Array<{ x: number; y: number; color: string; r: number; opacity: number }> = [];

  if (packetMode === "collide-up" && frame >= packetStartFrame && frame <= packetEndFrame + 10) {
    const progress = interpolate(frame, [packetStartFrame, packetEndFrame], [1, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const pt = evalCubic(curve, progress);
    const fadeOut = interpolate(frame, [packetEndFrame, packetEndFrame + 8], [1, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    packets.push({ x: pt.x, y: pt.y, color: packetColor, r: 9, opacity: fadeOut });
  }

  if (packetMode === "stream-down" && frame >= packetStartFrame) {
    const elapsed = frame - packetStartFrame;
    const speed = 0.024;
    for (let i = 0; i < packetCount; i++) {
      const t = (elapsed * speed + i / packetCount) % 1;
      const pt = evalCubic(curve, t);
      const edgeFade =
        t < 0.08 ? t / 0.08 : t > 0.92 ? (1 - t) / 0.08 : 1;
      packets.push({
        x: pt.x,
        y: pt.y,
        color: i % 2 === 0 ? packetColor : (secondaryPacketColor ?? packetColor),
        r: 7.5,
        opacity: edgeFade,
      });
    }
  }

  return (
    <g>
      {/* Subtle glow underlay */}
      <path
        d={d}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth + 6}
        strokeOpacity={0.12}
        strokeLinecap="round"
        strokeDasharray={pathLength}
        strokeDashoffset={pathLength * (1 - drawProgress)}
      />

      {/* Crisp primary curve */}
      <path
        d={d}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={pathLength}
        strokeDashoffset={pathLength * (1 - drawProgress)}
      />

      {/* Animated packets */}
      {packets.map((pkt, idx) => (
        <g key={idx} opacity={pkt.opacity}>
          <circle cx={pkt.x} cy={pkt.y} r={pkt.r * 2.3} fill={pkt.color} opacity={0.22} />
          <circle cx={pkt.x} cy={pkt.y} r={pkt.r} fill={pkt.color} />
          <circle cx={pkt.x} cy={pkt.y} r={pkt.r * 0.45} fill="#FFFFFF" opacity={0.85} />
        </g>
      ))}

      {/* Mid-path status pill */}
      {badgeText && badgeOpacity > 0.01 && (
        <g transform={`translate(${mid.x}, ${mid.y})`} opacity={badgeOpacity}>
          <rect
            x={-72}
            y={-20}
            width={144}
            height={40}
            rx={20}
            fill={badgeBg ?? theme.surface}
            stroke={badgeBorder ?? theme.borderStrong}
            strokeWidth={1.5}
          />
          <circle cx={-46} cy={0} r={4.5} fill={badgeColor ?? theme.green} />
          <text
            x={-33}
            y={6}
            fill={badgeColor ?? theme.textPrimary}
            fontFamily={FONT_MONO}
            fontSize={16}
            fontWeight={600}
          >
            {badgeText}
          </text>
        </g>
      )}
    </g>
  );
};
