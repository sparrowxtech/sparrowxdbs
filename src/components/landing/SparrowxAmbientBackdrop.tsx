import React, { useEffect, useRef } from "react";

// =============================================================================
// SPARROWX SOVEREIGN AMBIENT CANVAS BACKDROP
// Renders an obsidian architectural dot-matrix lattice, orthogonal fiber-optic
// data packets routing across SparrowX's edge network, chapter-reactive subtle
// aurora glow, and outer-margin hardware telemetry nodes with scroll parallax.
//
// Performance & Accessibility (`modern-web-guidance` `motion` &
// `efficient-background-processing`):
// - Pauses RAF when `paused`, `document.hidden`, `prefers-reduced-motion: reduce`,
//   or when `contentvisibilityautostatechange` reports `event.skipped === true`.
// - Capped DPR (<= 1.5), zero DOM churn during scroll, pure compositor/canvas.
// =============================================================================

interface SparrowxAmbientBackdropProps {
  activeChapter?: string;
  paused?: boolean;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

const CHAPTER_RGB: Record<string, RGB> = {
  "hero": { r: 245, g: 158, b: 11 }, // Warm Welcome Amber-Gold blending into Sapphire
  "chapter-isolation": { r: 139, g: 92, b: 246 }, // Violet #8B5CF6
  "chapter-security": { r: 16, g: 185, b: 129 }, // Emerald #10B981
  "chapter-deploy": { r: 91, g: 135, b: 255 }, // Sapphire #5B87FF
  "chapter-workloads": { r: 245, g: 158, b: 11 }, // Amber #F59E0B
  "story": { r: 244, g: 63, b: 94 }, // Rose #F43F5E
};

const SIDE_TELEMETRY_NODES: ReadonlyArray<{
  side: "left" | "right";
  yFrac: number;
  parallax: number;
  tag: string;
  sub: string;
  dot: string;
}> = [
  { side: "left", yFrac: 0.22, parallax: 0.08, tag: "PROXMOX KVM", sub: "linux-cgroups", dot: "#E57000" },
  { side: "right", yFrac: 0.28, parallax: 0.11, tag: "XDP · eBPF", sub: "kernel-filter", dot: "#10B981" },
  { side: "left", yFrac: 0.56, parallax: 0.14, tag: "RYZEN 9950X", sub: "5.7ghz-ddr5", dot: "#ED1C24" },
  { side: "right", yFrac: 0.62, parallax: 0.09, tag: "WG0 · mTLS", sub: "wireguard-mesh", dot: "#5B87FF" },
  { side: "left", yFrac: 0.84, parallax: 0.12, tag: "XEON GOLD", sub: "ecc-compute", dot: "#38BDF8" },
  { side: "right", yFrac: 0.86, parallax: 0.15, tag: "DOCKER · OCI", sub: "nginx-edge", dot: "#F59E0B" },
];

interface DataPacket {
  axis: "h" | "v";
  track: number; // grid line index
  pos: number; // px along axis
  speed: number; // px / sec
  length: number;
  dir: 1 | -1;
  alpha: number;
  tintMix: number; // 0 = active chapter accent, 1 = crisp sapphire
}

const GRID_STEP = 44;

export function SparrowxAmbientBackdrop({
  activeChapter = "hero",
  paused = false,
}: SparrowxAmbientBackdropProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sideRailLeftRef = useRef<HTMLDivElement | null>(null);
  const sideRailRightRef = useRef<HTMLDivElement | null>(null);
  const chapterRef = useRef(activeChapter);
  const pausedRef = useRef(paused);

  chapterRef.current = activeChapter;
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || typeof window === "undefined") return;

    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduceMotion = reducedMotionMql.matches;
    let contentSkipped = false;
    let rafId = 0;
    let lastTs = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    // Smoothly interpolated scroll & pointer state
    let targetScrollY = window.scrollY;
    let smoothScrollY = window.scrollY;
    let scrollVelocity = 0;
    let pointerX = width * 0.5;
    let pointerY = height * 0.35;
    let smoothPointerX = pointerX;
    let smoothPointerY = pointerY;

    // Smoothly interpolated chapter accent RGB
    const curRgb: RGB = { r: 91, g: 135, b: 255 };

    // Deterministic initial orthogonal data packets
    const packets: DataPacket[] = [];
    const buildPackets = () => {
      packets.length = 0;
      const cols = Math.max(8, Math.ceil(width / GRID_STEP));
      const rows = Math.max(8, Math.ceil(height / GRID_STEP));
      const count = width < 768 ? 14 : 26;
      for (let i = 0; i < count; i++) {
        const axis: "h" | "v" = i % 2 === 0 ? "h" : "v";
        const dir: 1 | -1 = i % 3 === 0 ? -1 : 1;
        packets.push({
          axis,
          track: axis === "h" ? ((i * 5 + 2) % rows) : ((i * 7 + 3) % cols),
          pos: ((i * 173) % (axis === "h" ? width : height)),
          speed: 34 + (i % 6) * 14,
          length: 56 + (i % 5) * 26,
          dir,
          alpha: 0.18 + (i % 4) * 0.08,
          tintMix: i % 3 === 0 ? 0.85 : 0.25,
        });
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildPackets();
    };

    const drawFrame = (dt: number, nowSec: number) => {
      // Smoothly interpolate chapter color
      const target = CHAPTER_RGB[chapterRef.current] ?? CHAPTER_RGB.hero!;
      const lerp = Math.min(1, dt * 2.4);
      curRgb.r += (target.r - curRgb.r) * lerp;
      curRgb.g += (target.g - curRgb.g) * lerp;
      curRgb.b += (target.b - curRgb.b) * lerp;

      // Smooth scroll parallax & velocity impulse
      const prevSmooth = smoothScrollY;
      smoothScrollY += (targetScrollY - smoothScrollY) * Math.min(1, dt * 7.5);
      scrollVelocity = Math.max(-45, Math.min(45, (smoothScrollY - prevSmooth) * 1.4));

      smoothPointerX += (pointerX - smoothPointerX) * Math.min(1, dt * 3.5);
      smoothPointerY += (pointerY - smoothPointerY) * Math.min(1, dt * 3.5);

      const cr = Math.round(curRgb.r);
      const cg = Math.round(curRgb.g);
      const cb = Math.round(curRgb.b);

      ctx.clearRect(0, 0, width, height);

      // 1. Subtle chapter-reactive atmospheric radial nebula that follows scroll depth
      const auraY = height * 0.22 - ((smoothScrollY * 0.06) % (height * 0.45));
      const gradTop = ctx.createRadialGradient(
        smoothPointerX * 0.25 + width * 0.375,
        Math.max(80, auraY + height * 0.14),
        16,
        width * 0.5,
        height * 0.32,
        Math.max(width, height) * 0.62,
      );
      gradTop.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0.11)`);
      gradTop.addColorStop(0.45, `rgba(91, 135, 255, 0.045)`);
      gradTop.addColorStop(1, "rgba(6, 7, 10, 0)");
      ctx.fillStyle = gradTop;
      ctx.fillRect(0, 0, width, height);

      // 2. Parallax Architectural Dot-Matrix Lattice
      const gridOffsetY = -((smoothScrollY * 0.16) % GRID_STEP);
      const sweepPhase = (nowSec * 0.18) % 1;
      const sweepCenter = sweepPhase * (width + height);

      ctx.fillStyle = `rgba(147, 180, 255, 0.12)`;
      for (let x = GRID_STEP * 0.5; x < width; x += GRID_STEP) {
        for (let y = gridOffsetY; y < height + GRID_STEP; y += GRID_STEP) {
          if (y < -4 || y > height + 4) continue;
          // Diagonal subtle radar luminance band (slow, gentle, zero flashing)
          const distDiag = Math.abs((x + y) - sweepCenter);
          if (distDiag < 130) {
            const boost = (1 - distDiag / 130) * 0.34;
            ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${(0.12 + boost).toFixed(3)})`;
            ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
            ctx.fillStyle = `rgba(147, 180, 255, 0.12)`;
          } else {
            ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
          }
        }
      }

      // 3. Orthogonal Sovereign Edge Data Packets + Scroll-Velocity Teleport Warp Streaks
      const cols = Math.max(8, Math.ceil(width / GRID_STEP));
      const rows = Math.max(8, Math.ceil(height / GRID_STEP));
      const warpIntensity = Math.min(1, Math.abs(scrollVelocity) / 22);
      const speedBoost = 1 + Math.min(4.2, Math.abs(scrollVelocity) * 0.22);

      for (let i = 0; i < packets.length; i++) {
        const p = packets[i]!;
        if (!pausedRef.current && !reduceMotion) {
          p.pos += p.dir * p.speed * speedBoost * dt;
        }

        const pr = Math.round(cr * (1 - p.tintMix) + 91 * p.tintMix);
        const pg = Math.round(cg * (1 - p.tintMix) + 135 * p.tintMix);
        const pb = Math.round(cb * (1 - p.tintMix) + 255 * p.tintMix);
        const dynamicLen = p.axis === "v" ? p.length * (1 + warpIntensity * 1.9) : p.length;
        const dynamicAlpha = Math.min(0.85, p.alpha + warpIntensity * 0.25);

        if (p.axis === "h") {
          if (p.pos > width + dynamicLen) {
            p.pos = -dynamicLen;
            p.track = (p.track + 3) % rows;
          } else if (p.pos < -dynamicLen) {
            p.pos = width + dynamicLen;
            p.track = (p.track + 5) % rows;
          }
          const y = ((p.track * GRID_STEP + gridOffsetY) % height + height) % height;
          const x0 = p.pos;
          const x1 = p.pos - p.dir * dynamicLen;
          const g = ctx.createLinearGradient(x0, y, x1, y);
          g.addColorStop(0, `rgba(${pr}, ${pg}, ${pb}, ${(dynamicAlpha * 1.45).toFixed(3)})`);
          g.addColorStop(0.35, `rgba(${pr}, ${pg}, ${pb}, ${dynamicAlpha.toFixed(3)})`);
          g.addColorStop(1, `rgba(${pr}, ${pg}, ${pb}, 0)`);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
          ctx.stroke();

          ctx.fillStyle = `rgba(219, 234, 254, ${(dynamicAlpha * 1.8).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x0, y, 1.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          if (p.pos > height + dynamicLen) {
            p.pos = -dynamicLen;
            p.track = (p.track + 4) % cols;
          } else if (p.pos < -dynamicLen) {
            p.pos = height + dynamicLen;
            p.track = (p.track + 7) % cols;
          }
          const x = p.track * GRID_STEP + GRID_STEP * 0.5;
          const y0 = p.pos;
          const y1 = p.pos - p.dir * dynamicLen;
          const g = ctx.createLinearGradient(x, y0, x, y1);
          g.addColorStop(0, `rgba(${pr}, ${pg}, ${pb}, ${(dynamicAlpha * 1.65).toFixed(3)})`);
          g.addColorStop(0.35, `rgba(${pr}, ${pg}, ${pb}, ${dynamicAlpha.toFixed(3)})`);
          g.addColorStop(1, `rgba(${pr}, ${pg}, ${pb}, 0)`);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.25 + warpIntensity * 0.9;
          ctx.beginPath();
          ctx.moveTo(x, y0);
          ctx.lineTo(x, y1);
          ctx.stroke();

          ctx.fillStyle = `rgba(254, 243, 199, ${(dynamicAlpha * 1.9).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y0, 1.6 + warpIntensity * 0.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Subtle outer-gutter side-rail parallax sync (compositor transform only)
      if (!reduceMotion) {
        const shiftL = -(smoothScrollY * 0.05) % 90;
        const shiftR = -(smoothScrollY * 0.075) % 90;
        if (sideRailLeftRef.current) {
          sideRailLeftRef.current.style.transform = `translate3d(0, ${shiftL.toFixed(1)}px, 0)`;
        }
        if (sideRailRightRef.current) {
          sideRailRightRef.current.style.transform = `translate3d(0, ${shiftR.toFixed(1)}px, 0)`;
        }
      }
    };

    const canAnimate = () =>
      !pausedRef.current &&
      !reduceMotion &&
      !contentSkipped &&
      document.visibilityState === "visible";

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (ts: number) => {
      if (!canAnimate()) {
        rafId = 0;
        return;
      }
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      drawFrame(dt, ts / 1000);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (!canAnimate()) {
        drawFrame(0.016, performance.now() / 1000);
        return;
      }
      if (!rafId) {
        lastTs = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onScroll = () => {
      targetScrollY = window.scrollY;
      if (!canAnimate()) {
        drawFrame(0.016, performance.now() / 1000);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") stopLoop();
      else startLoop();
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches;
      if (reduceMotion) {
        stopLoop();
        drawFrame(0.016, performance.now() / 1000);
      } else {
        startLoop();
      }
    };

    // modern-web-guidance `efficient-background-processing`: pause canvas when skipped
    const onContentVisibility = (e: Event) => {
      const skipped = Boolean((e as Event & { skipped?: boolean }).skipped);
      contentSkipped = skipped;
      if (skipped) stopLoop();
      else startLoop();
    };

    resize();
    startLoop();

    window.addEventListener("resize", resize, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    reducedMotionMql.addEventListener("change", onMotionChange);
    container.addEventListener("contentvisibilityautostatechange", onContentVisibility);

    return () => {
      stopLoop();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      reducedMotionMql.removeEventListener("change", onMotionChange);
      container.removeEventListener("contentvisibilityautostatechange", onContentVisibility);
    };
  }, [paused]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="spx-ambient-layer fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
    >
      {/* Live Sovereign Edge Dot-Matrix + Fiber Packet Canvas */}
      <canvas ref={canvasRef} className="block w-full h-full opacity-95" />

      {/* Outer-Gutter Branded SparrowX Hardware & Edge Telemetry Nodes (2xl wide screens) */}
      <div
        ref={sideRailLeftRef}
        className="hidden 2xl:block fixed left-5 inset-y-0 w-[132px] pointer-events-none"
      >
        {SIDE_TELEMETRY_NODES.filter((n) => n.side === "left").map((node, i) => (
          <div
            key={node.tag}
            style={{ top: `${Math.round(node.yFrac * 100)}%`, animationDelay: `${i * 1.4}s` }}
            className="spx-gutter-node absolute left-0 right-0 rounded-md border border-white/[0.06] bg-[#080A11]/70 px-2.5 py-2 font-mono backdrop-blur-xs"
          >
            <div className="flex items-center gap-1.5 text-[9px] text-zinc-300/85 tracking-wider">
              <span
                className="size-1.5 rounded-full shrink-0 spx-dot-breathe"
                style={{ backgroundColor: node.dot, boxShadow: `0 0 8px ${node.dot}` }}
              />
              <span className="truncate">{node.tag}</span>
            </div>
            <div className="mt-0.5 text-[8px] text-zinc-500/90 pl-3 truncate">{node.sub}</div>
          </div>
        ))}
      </div>

      <div
        ref={sideRailRightRef}
        className="hidden 2xl:block fixed right-5 inset-y-0 w-[132px] pointer-events-none"
      >
        {SIDE_TELEMETRY_NODES.filter((n) => n.side === "right").map((node, i) => (
          <div
            key={node.tag}
            style={{ top: `${Math.round(node.yFrac * 100)}%`, animationDelay: `${i * 1.6 + 0.7}s` }}
            className="spx-gutter-node absolute left-0 right-0 rounded-md border border-white/[0.06] bg-[#080A11]/70 px-2.5 py-2 font-mono backdrop-blur-xs"
          >
            <div className="flex items-center gap-1.5 text-[9px] text-zinc-300/85 tracking-wider">
              <span
                className="size-1.5 rounded-full shrink-0 spx-dot-breathe"
                style={{ backgroundColor: node.dot, boxShadow: `0 0 8px ${node.dot}` }}
              />
              <span className="truncate">{node.tag}</span>
            </div>
            <div className="mt-0.5 text-[8px] text-zinc-500/90 pl-3 truncate">{node.sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
