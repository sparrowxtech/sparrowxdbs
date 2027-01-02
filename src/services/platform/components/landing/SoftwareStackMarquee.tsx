import React, { useCallback, useRef } from "react";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export interface SoftwareLogoEntry {
  id: string;
  name: string;
  role: string;
  brandColor: string;
  glowRgba: string;
  kind: "img";
  src: string;
}

export const RUNNING_SOFTWARE_STACK: SoftwareLogoEntry[] = [
  {
    id: "sparrowx-filtration",
    name: "SparrowX Filtration System",
    role: "Always-On DDoS Defense",
    brandColor: "#10B981",
    glowRgba: "rgba(16, 185, 129, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-netsec-3d.png",
  },
  {
    id: "sparrowx-isolation",
    name: "SparrowX Isolation Engine",
    role: "Zero-Oversell Compute",
    brandColor: "#A855F7",
    glowRgba: "rgba(168, 85, 247, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-silver.png",
  },
  {
    id: "sparrowx-mesh",
    name: "SparrowX Private Mesh",
    role: "Hidden Origin Routing",
    brandColor: "#38BDF8",
    glowRgba: "rgba(56, 189, 248, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-network.png",
  },
  {
    id: "sparrowx-shield",
    name: "SparrowX Edge Shield",
    role: "Smart Traffic Filtering",
    brandColor: "#22C55E",
    glowRgba: "rgba(34, 197, 94, 0.30)",
    kind: "img",
    src: "/logos/sparrowx-shield.png",
  },
  {
    id: "sparrowx-db",
    name: "SparrowX Cloud DB",
    role: "Managed Isolated Databases",
    brandColor: "#5B87FF",
    glowRgba: "rgba(91, 135, 255, 0.34)",
    kind: "img",
    src: "/logos/sparrowx-db.png",
  },
  {
    id: "sparrowx-builder",
    name: "SparrowX Auto-Builder",
    role: "Zero-Config Git Deploy",
    brandColor: "#60A5FA",
    glowRgba: "rgba(96, 165, 250, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-network.png",
  },
  {
    id: "sparrowx-drop",
    name: "SparrowX Drop Vault",
    role: "Encrypted File Storage",
    brandColor: "#F43F5E",
    glowRgba: "rgba(244, 63, 94, 0.30)",
    kind: "img",
    src: "/logos/sparrowx-drop.png",
  },
  {
    id: "sparrowx-sso",
    name: "SparrowX Unified Access",
    role: "One Login & Wallet",
    brandColor: "#F59E0B",
    glowRgba: "rgba(245, 158, 11, 0.30)",
    kind: "img",
    src: "/logos/sparrowx-keys.png",
  },
  {
    id: "sparrowx-game",
    name: "SparrowX Game Nodes",
    role: "DDoS-Protected Hosting",
    brandColor: "#38BDF8",
    glowRgba: "rgba(56, 189, 248, 0.30)",
    kind: "img",
    src: "/logos/sparrowx-main.png",
  },
  {
    id: "sparrowx-compute",
    name: "SparrowX Dedicated Core",
    role: "Mumbai India Hardware",
    brandColor: "#E57000",
    glowRgba: "rgba(229, 112, 0, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-silver.png",
  },
];

function SoftwareOfficialLogo({ item }: { item: SoftwareLogoEntry }) {
  return (
    <img
      src={item.src}
      alt=""
      aria-hidden="true"
      width={40}
      height={40}
      loading="lazy"
      decoding="async"
      className="size-9 sm:size-10 object-contain shrink-0"
    />
  );
}

export function SoftwareStackMarquee() {
  const tiltRafRef = useRef<number>(0);
  const visibleStack = IAAS_ONLY_REVIEW_MODE
    ? RUNNING_SOFTWARE_STACK.filter((item) => item.id !== "sparrowx-game")
    : RUNNING_SOFTWARE_STACK;
  const trackItems = [...visibleStack, ...visibleStack];

  const handle3dTiltMove = useCallback((e: React.PointerEvent<HTMLLIElement>) => {
    if (e.pointerType === "touch") return;
    const el = e.currentTarget;
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (tiltRafRef.current) return;
    tiltRafRef.current = window.requestAnimationFrame(() => {
      tiltRafRef.current = 0;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (clientX - rect.left) / rect.width - 0.5;
      const ny = (clientY - rect.top) / rect.height - 0.5;
      el.style.setProperty("--ry", `${(nx * 28).toFixed(1)}deg`);
      el.style.setProperty("--rx", `${(-ny * 22).toFixed(1)}deg`);
    });
  }, []);

  const handle3dTiltLeave = useCallback((e: React.PointerEvent<HTMLLIElement>) => {
    if (tiltRafRef.current) {
      window.cancelAnimationFrame(tiltRafRef.current);
      tiltRafRef.current = 0;
    }
    const el = e.currentTarget;
    el.style.removeProperty("--rx");
    el.style.removeProperty("--ry");
  }, []);

  return (
    <section
      aria-label="Core SparrowX Systems"
      className="relative overflow-hidden border-y border-white/[0.08] bg-[#050505]"
    >
      {/* Subtle monochrome hairline across top seam */}
      <div
        aria-hidden="true"
        className="spx-strip-beam pointer-events-none absolute top-0 left-0 h-px w-80 bg-gradient-to-r from-transparent via-white/25 via-45% to-transparent"
      />

      <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] py-4 sm:py-5">
        {/* Crisp Meta Header Bar */}
        <div className="px-4 sm:px-6 pb-3 flex items-center gap-2 text-[10px] sm:text-[11px] font-mono">
          <span
            className="size-1.5 rounded-full bg-emerald-400/90"
            aria-hidden="true"
          />
          <span className="text-zinc-400 uppercase tracking-[0.18em]">
            Powered by SparrowX Core Systems &amp; Dedicated Hardware
          </span>
        </div>

        {/* Seamless Masked Infinite Unboxed 3D Floating Logo Strip */}
        <div className="spx-software-marquee-mask relative overflow-hidden">
          <ul className="spx-software-marquee-track flex w-max items-center gap-8 sm:gap-11 px-6 py-4 list-none m-0">
            {trackItems.map((item, idx) => {
              const isDuplicate = idx >= visibleStack.length;
              return (
                <li
                  key={`${item.id}-${idx}`}
                  aria-hidden={isDuplicate ? "true" : undefined}
                  onPointerMove={handle3dTiltMove}
                  onPointerLeave={handle3dTiltLeave}
                  className="spx-logo-3d-item group relative flex shrink-0 items-center gap-3.5 px-1 py-1 cursor-default select-none"
                  style={
                    {
                      "--brand-glow": item.glowRgba,
                      "--brand-hex": item.brandColor,
                    } as React.CSSProperties
                  }
                >
                  {/* Floating Unboxed 3D Logo Stage (zero card or icon border) */}
                  <span
                    className="spx-logo-3d-bob relative grid size-12 place-items-center shrink-0"
                    style={{ animationDelay: `${(idx % 7) * 0.45}s` }}
                  >
                    {/* Restrained brand halo behind logo */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-2 rounded-full blur-xl opacity-0 transition-opacity duration-300 group-hover:opacity-25"
                      style={{
                        background: `radial-gradient(circle, ${item.glowRgba} 0%, transparent 72%)`,
                      }}
                    />

                    {/* Subtle ground shadow ellipse underneath logo */}
                    <span
                      aria-hidden="true"
                      className="spx-logo-3d-shadow pointer-events-none absolute bottom-0 inset-x-1 h-2.5 rounded-full blur-md opacity-30"
                      style={{
                        background: `radial-gradient(ellipse at center, rgba(0,0,0,0.85) 0%, transparent 75%)`,
                      }}
                    />

                    {/* Extruded 3D Floating Emblem */}
                    <span className="spx-logo-3d-emblem relative z-10 grid place-items-center">
                      <SoftwareOfficialLogo item={item} />
                    </span>
                  </span>

                  {/* Clean Borderless Typography Lockup */}
                  <div className="relative z-10 transition-transform duration-300 group-hover:translate-x-0.5">
                    <div
                      className="text-xs sm:text-[13px] font-bold tracking-tight text-zinc-100 group-hover:text-white whitespace-nowrap leading-tight transition-colors"
                      style={{
                        textShadow: "0 2px 10px rgba(0, 0, 0, 0.75)",
                      }}
                    >
                      {item.name}
                    </div>
                    <div className="font-mono text-[10px] text-zinc-500 group-hover:text-zinc-300 whitespace-nowrap mt-0.5 leading-tight transition-colors">
                      {item.role}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
