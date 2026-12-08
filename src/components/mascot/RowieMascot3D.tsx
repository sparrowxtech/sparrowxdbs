import React, { useCallback, useRef, useState } from "react";

export type RowiePose =
  | "hero"
  | "greeting"
  | "coding"
  | "building"
  | "deploy"
  | "error"
  | "running"
  | "victory"
  | "analyzing";

export const ROWIE_POSE_META: Record<
  RowiePose,
  {
    src: string;
    label: string;
    glow: string;
    dropGlow: string;
  }
> = {
  hero: {
    src: "/images/sparrowx-mascot.png",
    label: "SparrowX Brand Mascot — Support & Cloud Engineer",
    glow: "rgba(245, 158, 11, 0.30)",
    dropGlow: "rgba(245, 158, 11, 0.28)",
  },
  greeting: {
    src: "/mascot/rowie-action-greeting.webp",
    label: "Rowie waving hello with engineering wrench",
    glow: "rgba(251, 191, 36, 0.30)",
    dropGlow: "rgba(91, 135, 255, 0.26)",
  },
  coding: {
    src: "/mascot/rowie-action-coding.webp",
    label: "Rowie coding and configuring your stack on laptop",
    glow: "rgba(56, 189, 248, 0.32)",
    dropGlow: "rgba(56, 189, 248, 0.30)",
  },
  building: {
    src: "/mascot/rowie-action-greeting.webp",
    label: "Rowie repairing infrastructure with wrench",
    glow: "rgba(245, 158, 11, 0.30)",
    dropGlow: "rgba(16, 185, 129, 0.24)",
  },
  deploy: {
    src: "/mascot/rowie-action-deploy.webp",
    label: "Rowie launching your app and server deployment",
    glow: "rgba(56, 189, 248, 0.34)",
    dropGlow: "rgba(56, 189, 248, 0.32)",
  },
  error: {
    src: "/images/sparrowx-mascot.png",
    label: "Rowie inspecting an issue",
    glow: "rgba(244, 63, 94, 0.32)",
    dropGlow: "rgba(244, 63, 94, 0.28)",
  },
  running: {
    src: "/mascot/rowie-action-analyzing.webp",
    label: "Rowie monitoring network routing and holographic node telemetry",
    glow: "rgba(91, 135, 255, 0.30)",
    dropGlow: "rgba(245, 158, 11, 0.24)",
  },
  victory: {
    src: "/mascot/rowie-action-shield.webp",
    label: "Rowie confirming all systems protected and healthy",
    glow: "rgba(16, 185, 129, 0.32)",
    dropGlow: "rgba(251, 191, 36, 0.28)",
  },
  analyzing: {
    src: "/mascot/rowie-action-analyzing.webp",
    label: "Rowie analyzing live server and cluster diagnostics",
    glow: "rgba(56, 189, 248, 0.30)",
    dropGlow: "rgba(16, 185, 129, 0.26)",
  },
};

export interface RowieMascot3DProps {
  pose?: RowiePose;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  alt?: string;
  interactive?: boolean;
  floating?: boolean;
  priority?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<RowieMascot3DProps["size"]>, { box: string; px: number }> = {
  xs: { box: "size-10", px: 40 },
  sm: { box: "size-16", px: 64 },
  md: { box: "size-24 sm:size-28", px: 112 },
  lg: { box: "size-32 sm:size-40", px: 160 },
  xl: { box: "size-44 sm:size-52", px: 208 },
};

/**
 * Borderless, background-free 3D Rowie mascot renderer.
 * Uses CSS 3D perspective, pointer-reactive tilt, volumetric rim drop-shadows,
 * and an elliptical ground contact shadow so transparent Rowie floats cleanly in 3D.
 */
export function RowieMascot3D({
  pose = "hero",
  size = "md",
  alt,
  interactive = true,
  floating = true,
  priority = false,
  className = "",
}: RowieMascot3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number>(0);
  const [hovered, setHovered] = useState(false);

  const meta = ROWIE_POSE_META[pose] ?? ROWIE_POSE_META.hero;
  const dim = SIZE_MAP[size];

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!interactive || e.pointerType === "touch") return;
      const el = stageRef.current;
      if (!el || rafRef.current) return;
      const cx = e.clientX;
      const cy = e.clientY;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = 0;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nx = (cx - rect.left) / rect.width - 0.5;
        const ny = (cy - rect.top) / rect.height - 0.5;
        el.style.setProperty("--rowie-rx", `${(-ny * 18).toFixed(2)}deg`);
        el.style.setProperty("--rowie-ry", `${(nx * 22).toFixed(2)}deg`);
        el.style.setProperty("--rowie-tx", `${(nx * 5).toFixed(1)}px`);
        el.style.setProperty("--rowie-ty", `${(ny * 4).toFixed(1)}px`);
        setHovered(true);
      });
    },
    [interactive],
  );

  const handlePointerLeave = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const el = stageRef.current;
    if (el) {
      el.style.setProperty("--rowie-rx", "0deg");
      el.style.setProperty("--rowie-ry", "0deg");
      el.style.setProperty("--rowie-tx", "0px");
      el.style.setProperty("--rowie-ty", "0px");
    }
    setHovered(false);
  }, []);

  return (
    <div
      ref={stageRef}
      data-rowie-pose={pose}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`relative inline-flex items-center justify-center select-none bg-transparent overflow-visible ${dim.box} ${className}`}
      style={{
        perspective: "720px",
      }}
    >
      {/* Back 3D Ambient Rim Glow (no box, pure radial light) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-1 rounded-full transition-opacity duration-300"
        style={{
          background: `radial-gradient(circle at 50% 48%, ${meta.glow} 0%, transparent 68%)`,
          opacity: hovered ? 0.95 : 0.72,
          transform: "translateZ(-18px)",
        }}
      />

      {/* Ground 3D Contact Shadow beneath Rowie's feet */}
      {size !== "xs" && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 w-[62%] h-[11%] rounded-full bg-black/75 blur-[5px] ${
            floating ? "motion-safe:animate-[pulse_3.4s_ease-in-out_infinite]" : ""
          }`}
        />
      )}

      {/* 3D Tilted & Levitating Transparent Character */}
      <div
        className={`relative w-full h-full flex items-center justify-center transition-transform duration-200 ease-out will-change-transform ${
          floating && !hovered ? "spx-rowie-3d-float" : ""
        }`}
        style={{
          transformStyle: "preserve-3d",
          transform:
            "rotateX(var(--rowie-rx, 0deg)) rotateY(var(--rowie-ry, 0deg)) translate3d(var(--rowie-tx, 0px), var(--rowie-ty, 0px), 12px)",
        }}
      >
        <img
          src={meta.src}
          alt={alt ?? meta.label}
          width={dim.px}
          height={dim.px}
          loading={priority ? undefined : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          draggable={false}
          className="w-full h-full object-contain pointer-events-none"
          style={{
            filter: `drop-shadow(0 10px 16px rgba(0, 0, 0, 0.68)) drop-shadow(0 0 14px ${meta.dropGlow})`,
          }}
        />
      </div>
    </div>
  );
}
