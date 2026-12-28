import React, { useEffect, useRef, useState } from "react";

export interface ProcessorChipPinIconProps {
  className?: string;
  size?: number;
}

/**
 * Real photographic Intel Xeon LGA enterprise processor seated in a precision
 * dark machined bezel (replaces the blurry SVG chip icon).
 */
export function IntelXeonChipPinIcon({ className = "size-14", size }: ProcessorChipPinIconProps) {
  const customStyle = size ? { width: size, height: size } : undefined;

  return (
    <span
      style={customStyle}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#06090F] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_6px_16px_-6px_rgba(0,0,0,0.85)] transition-colors duration-200 group-hover:border-sky-400/40 ${className}`}
    >
      <picture className="relative z-10 flex size-full items-center justify-center">
        <source srcSet="/3d/intel-xeon-processor.webp" type="image/webp" />
        <img
          src="/3d/intel-xeon-processor.png"
          alt="Intel Xeon Enterprise Processor"
          width={96}
          height={120}
          loading="lazy"
          decoding="async"
          className="size-full object-contain drop-shadow-[0_3px_8px_rgba(0,0,0,0.85)] transition-transform duration-300 group-hover:scale-105"
        />
      </picture>
    </span>
  );
}

export interface InteractiveXeonProcessorProps {
  className?: string;
  size?: "sm" | "md" | "lg";
  label?: string;
}

const XEON_SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "w-14 h-[70px]",
  md: "w-[72px] h-[88px] sm:w-[80px] sm:h-[96px]",
  lg: "w-24 h-[116px] sm:w-28 sm:h-[136px]",
};

/**
 * Interactive 3D-tilt photographic Intel Xeon enterprise processor with dynamic
 * metallic IHS sheen that responds smoothly to pointer movement.
 */
export function InteractiveXeonProcessor({
  className = "",
  size = "md",
  label = "Intel Xeon Enterprise Processor",
}: InteractiveXeonProcessorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const nx = px - 0.5;
    const ny = py - 0.5;
    setTilt({
      rx: Number((-ny * 22).toFixed(2)),
      ry: Number((nx * 22).toFixed(2)),
      gx: Number((px * 100).toFixed(1)),
      gy: Number((py * 100).toFixed(1)),
      active: true,
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });
  };

  const transformValue =
    !reducedMotion && tilt.active
      ? `perspective(600px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale3d(1.05, 1.05, 1.05)`
      : "perspective(600px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)";

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-label={label}
      className={`relative shrink-0 select-none ${XEON_SIZE_CLASSES[size]} ${className}`}
      style={{ perspective: "600px" }}
    >
      <div
        className="relative flex size-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#06090F] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_10px_24px_-10px_rgba(0,0,0,0.9)] will-change-transform group-hover:border-sky-400/35"
        style={{
          transform: transformValue,
          transformStyle: "preserve-3d",
          transition: tilt.active
            ? "transform 80ms ease-out, border-color 180ms ease"
            : "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms ease",
        }}
      >
        <picture className="relative z-10 flex size-full items-center justify-center">
          <source srcSet="/3d/intel-xeon-processor.webp" type="image/webp" />
          <img
            src="/3d/intel-xeon-processor.png"
            alt={label}
            width={160}
            height={200}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.9)]"
          />
        </picture>

        {/* Dynamic metallic IHS specular sheen following cursor */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 rounded-xl transition-opacity duration-200"
          style={{
            opacity: tilt.active ? 1 : 0.32,
            background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.28), rgba(56,189,248,0.08) 38%, transparent 68%)`,
          }}
        />
      </div>
    </div>
  );
}

/**
 * Clean specular metallic top hairline & subtle directional hardware aura for plan cards.
 */
export function HardwarePinGridWatermark({ accent = "blue" }: { accent?: "blue" }) {
  void accent;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
    >
      {/* Top machined specular hairline */}
      <div
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/60 to-transparent opacity-70 transition-opacity duration-300 group-hover:opacity-100"
      />
      {/* Subtle corner radial ambient light */}
      <div
        className="absolute -right-12 -top-12 size-40 rounded-full blur-3xl opacity-35 transition-opacity duration-300 group-hover:opacity-60"
        style={{
          background: "radial-gradient(circle, rgba(56,189,248,0.35), transparent 70%)",
        }}
      />
    </div>
  );
}
