import React, { useCallback, useRef, useState } from "react";

export type NeoPose =
  | "hero"
  | "greeting"
  | "coding"
  | "building"
  | "deploy"
  | "shield"
  | "error"
  | "running"
  | "victory"
  | "analyzing"
  | "icon";

export const NEO_POSE_META: Record<
  NeoPose,
  {
    src: string;
    label: string;
    glow: string;
    dropGlow: string;
  }
> = {
  hero: {
    src: "/mascot/neo-hero.webp",
    label: "Neo — SparrowX Mini Helper Robot",
    glow: "rgba(139, 92, 246, 0.34)",
    dropGlow: "rgba(167, 139, 250, 0.30)",
  },
  greeting: {
    src: "/mascot/neo-hero.webp",
    label: "Neo waving hello with a glowing network patch cable",
    glow: "rgba(167, 139, 250, 0.34)",
    dropGlow: "rgba(184, 200, 255, 0.28)",
  },
  coding: {
    src: "/mascot/neo-coding.webp",
    label: "Neo coding and configuring your stack on a holographic terminal",
    glow: "rgba(139, 92, 246, 0.34)",
    dropGlow: "rgba(129, 140, 248, 0.32)",
  },
  building: {
    src: "/mascot/neo-deploy.webp",
    label: "Neo provisioning and connecting cloud infrastructure",
    glow: "rgba(139, 92, 246, 0.34)",
    dropGlow: "rgba(167, 139, 250, 0.30)",
  },
  deploy: {
    src: "/mascot/neo-deploy.webp",
    label: "Neo launching your app and server deployment",
    glow: "rgba(139, 92, 246, 0.36)",
    dropGlow: "rgba(196, 181, 253, 0.34)",
  },
  shield: {
    src: "/mascot/neo-shield.webp",
    label: "Neo protecting your nodes with an active cyber shield",
    glow: "rgba(124, 58, 237, 0.36)",
    dropGlow: "rgba(167, 139, 250, 0.34)",
  },
  error: {
    src: "/mascot/neo-analyzing.webp",
    label: "Neo inspecting an issue and checking diagnostics",
    glow: "rgba(244, 63, 94, 0.32)",
    dropGlow: "rgba(244, 63, 94, 0.28)",
  },
  running: {
    src: "/mascot/neo-analyzing.webp",
    label: "Neo monitoring network routing and live node telemetry",
    glow: "rgba(129, 140, 248, 0.32)",
    dropGlow: "rgba(167, 139, 250, 0.28)",
  },
  victory: {
    src: "/mascot/neo-shield.webp",
    label: "Neo confirming all systems protected and healthy",
    glow: "rgba(16, 185, 129, 0.30)",
    dropGlow: "rgba(167, 139, 250, 0.30)",
  },
  analyzing: {
    src: "/mascot/neo-analyzing.webp",
    label: "Neo analyzing live server and cluster diagnostics",
    glow: "rgba(139, 92, 246, 0.32)",
    dropGlow: "rgba(184, 200, 255, 0.30)",
  },
  icon: {
    src: "/mascot/neo-icon.webp",
    label: "Neo — SparrowX LED Dot-Matrix Emblem",
    glow: "rgba(184, 200, 255, 0.30)",
    dropGlow: "rgba(139, 92, 246, 0.30)",
  },
};

export interface NeoMascot3DProps {
  pose?: NeoPose;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  alt?: string;
  interactive?: boolean;
  floating?: boolean;
  priority?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<NeoMascot3DProps["size"]>, { box: string; px: number }> = {
  xs: { box: "size-10", px: 40 },
  sm: { box: "size-16", px: 64 },
  md: { box: "size-24 sm:size-28", px: 112 },
  lg: { box: "size-32 sm:size-40", px: 160 },
  xl: { box: "size-44 sm:size-52", px: 208 },
};

/**
 * Borderless, background-free 3D Neo mascot renderer.
 * Uses CSS 3D perspective, pointer-reactive tilt, volumetric lavender-periwinkle rim glow,
 * and an elliptical ground contact shadow so transparent Neo hovers cleanly in 3D.
 */
export function NeoMascot3D({
  pose = "hero",
  size = "md",
  alt,
  interactive = true,
  floating = true,
  priority = false,
  className = "",
}: NeoMascot3DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number>(0);
  const [hovered, setHovered] = useState(false);

  const meta = NEO_POSE_META[pose] ?? NEO_POSE_META.hero;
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
        el.style.setProperty("--neo-rx", `${(-ny * 18).toFixed(2)}deg`);
        el.style.setProperty("--neo-ry", `${(nx * 22).toFixed(2)}deg`);
        el.style.setProperty("--neo-tx", `${(nx * 5).toFixed(1)}px`);
        el.style.setProperty("--neo-ty", `${(ny * 4).toFixed(1)}px`);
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
      el.style.setProperty("--neo-rx", "0deg");
      el.style.setProperty("--neo-ry", "0deg");
      el.style.setProperty("--neo-tx", "0px");
      el.style.setProperty("--neo-ty", "0px");
    }
    setHovered(false);
  }, []);

  return (
    <div
      ref={stageRef}
      data-neo-pose={pose}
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

      {/* Ground 3D Contact Shadow beneath Neo's hover thrusters */}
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
        className={`relative w-full h-full flex items-center justify-center transition-transform duration-200 ease-out ${
          hovered ? "will-change-transform" : ""
        } ${floating && !hovered ? "motion-safe:animate-spx-float" : ""}`}
        style={{
          transformStyle: "preserve-3d",
          transform:
            "rotateX(var(--neo-rx, 0deg)) rotateY(var(--neo-ry, 0deg)) translate3d(var(--neo-tx, 0px), var(--neo-ty, 0px), 12px)",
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

function triggerNeoAssistant(prompt?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("spx:open-neo-assistant", {
      detail: { prompt },
    }),
  );
}

export interface NeoEmojiProps {
  pose?: NeoPose;
  size?: "sm" | "md" | "lg" | "xl";
  prompt?: string;
  title?: string;
  decorative?: boolean;
  className?: string;
}

const EMOJI_SIZE_MAP: Record<NonNullable<NeoEmojiProps["size"]>, { cls: string; px: number }> = {
  sm: { cls: "size-9 -my-2", px: 36 },
  md: { cls: "size-12 -my-3", px: 48 },
  lg: { cls: "size-16 -my-4", px: 64 },
  xl: { cls: "size-20 -my-5", px: 80 },
};

/**
 * Big-size inline Neo character emoji — zero box, zero border, zero layout expansion.
 * Uses negative vertical margin so placing it inline in headings, badges, or rows never increases height.
 */
export function NeoEmoji({
  pose = "greeting",
  size = "md",
  prompt,
  title = "Contact SparrowX Support (WhatsApp & Discord)",
  decorative = false,
  className = "",
}: NeoEmojiProps) {
  const meta = NEO_POSE_META[pose] ?? NEO_POSE_META.greeting;
  const dim = EMOJI_SIZE_MAP[size];
  const img = (
    <img
      src={meta.src}
      alt={decorative ? "" : meta.label}
      aria-hidden={decorative ? "true" : undefined}
      width={dim.px}
      height={dim.px}
      loading="lazy"
      decoding="async"
      draggable={false}
      className="w-full h-full object-contain pointer-events-none"
      style={{
        filter:
          "drop-shadow(0 0 1.5px rgba(196,181,253,0.6)) drop-shadow(0 8px 16px rgba(0,0,0,0.65))",
      }}
    />
  );

  if (decorative) {
    return (
      <span
        data-neo-emoji={pose}
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center align-middle select-none bg-transparent ${dim.cls} ${className}`}
      >
        {img}
      </span>
    );
  }

  return (
    <button
      type="button"
      data-neo-emoji={pose}
      onClick={() => triggerNeoAssistant(prompt)}
      title={title}
      aria-label={title}
      className={`inline-flex shrink-0 items-center justify-center align-middle select-none bg-transparent border-0 p-0 transition-transform duration-200 hover:scale-115 hover:-rotate-6 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] rounded-full ${dim.cls} ${className}`}
    >
      {img}
    </button>
  );
}

export interface NeoStickerProps {
  pose?: NeoPose;
  size?: "md" | "lg" | "xl";
  tilt?: "left" | "right" | "none";
  prompt?: string;
  title?: string;
  decorative?: boolean;
  className?: string;
}

const STICKER_SIZE_MAP: Record<NonNullable<NeoStickerProps["size"]>, { cls: string; px: number }> = {
  md: { cls: "size-16 sm:size-20", px: 80 },
  lg: { cls: "size-20 sm:size-24", px: 96 },
  xl: { cls: "size-24 sm:size-28", px: 112 },
};

/**
 * Die-cut Neo sticker that occupies ZERO layout space (`position: absolute`).
 * Perch on corners/edges of existing cards, headers, pricing blocks, or footers (`relative` parent).
 */
export function NeoSticker({
  pose = "greeting",
  size = "lg",
  tilt = "right",
  prompt,
  title = "Contact SparrowX Support (WhatsApp & Discord)",
  decorative = false,
  className = "-top-8 right-4",
}: NeoStickerProps) {
  const meta = NEO_POSE_META[pose] ?? NEO_POSE_META.greeting;
  const dim = STICKER_SIZE_MAP[size];
  const tiltCls =
    tilt === "left" ? "-rotate-6 hover:rotate-0" : tilt === "right" ? "rotate-6 hover:rotate-0" : "";

  const img = (
    <img
      src={meta.src}
      alt={decorative ? "" : meta.label}
      aria-hidden={decorative ? "true" : undefined}
      width={dim.px}
      height={dim.px}
      loading="lazy"
      decoding="async"
      draggable={false}
      className="w-full h-full object-contain pointer-events-none"
      style={{
        filter:
          "drop-shadow(0 0 2px rgba(196,181,253,0.72)) drop-shadow(0 12px 22px rgba(0,0,0,0.72))",
      }}
    />
  );

  if (decorative) {
    return (
      <div
        data-neo-sticker={pose}
        aria-hidden="true"
        className={`pointer-events-none absolute z-20 select-none bg-transparent ${dim.cls} ${tiltCls} ${className}`}
      >
        {img}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-neo-sticker={pose}
      onClick={() => triggerNeoAssistant(prompt)}
      title={title}
      aria-label={title}
      className={`pointer-events-auto absolute z-20 select-none bg-transparent border-0 p-0 transition-transform duration-200 hover:scale-110 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] rounded-full ${dim.cls} ${tiltCls} ${className}`}
    >
      {img}
    </button>
  );
}
