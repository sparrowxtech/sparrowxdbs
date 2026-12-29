import React, { useCallback, useRef, useState } from "react";
import { Cpu } from "lucide-react";
import { SiDebian, SiRedis, SiUbuntu } from "react-icons/si";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export interface SoftwareLogoEntry {
  id: string;
  name: string;
  role: string;
  brandColor: string;
  glowRgba: string;
  kind: "img" | "ubuntu" | "debian" | "compute" | "redis";
  src?: string;
}

export const RUNNING_SOFTWARE_STACK: SoftwareLogoEntry[] = [
  {
    id: "sparrowx-compute",
    name: "SparrowX Compute",
    role: "KVM Virtualization",
    brandColor: "#E57000",
    glowRgba: "rgba(229, 112, 0, 0.32)",
    kind: "img",
    src: "/logos/sparrowx-silver.png",
  },
  {
    id: "linux",
    name: "Linux",
    role: "Hardened Kernel",
    brandColor: "#FCC624",
    glowRgba: "rgba(252, 198, 36, 0.28)",
    kind: "img",
    src: "/logos/tech/linux.svg",
  },
  {
    id: "ubuntu",
    name: "Ubuntu LTS",
    role: "Cloud Server OS",
    brandColor: "#E95420",
    glowRgba: "rgba(233, 84, 32, 0.30)",
    kind: "ubuntu",
  },
  {
    id: "debian",
    name: "Debian",
    role: "Core Infrastructure",
    brandColor: "#D70A53",
    glowRgba: "rgba(215, 10, 83, 0.30)",
    kind: "debian",
  },
  {
    id: "docker",
    name: "Docker",
    role: "OCI Containers",
    brandColor: "#2496ED",
    glowRgba: "rgba(36, 150, 237, 0.32)",
    kind: "img",
    src: "/logos/tech/docker.svg",
  },
  {
    id: "postgresql",
    name: "PostgreSQL",
    role: "Relational + Vector",
    brandColor: "#336791",
    glowRgba: "rgba(51, 103, 145, 0.34)",
    kind: "img",
    src: "/logos/tech/postgresql.svg",
  },
  {
    id: "nginx",
    name: "Nginx",
    role: "Edge Reverse Proxy",
    brandColor: "#009639",
    glowRgba: "rgba(0, 150, 57, 0.30)",
    kind: "img",
    src: "/logos/tech/nginx.svg",
  },
  {
    id: "wireguard",
    name: "WireGuard",
    role: "Encrypted Mesh",
    brandColor: "#EF4444",
    glowRgba: "rgba(239, 68, 68, 0.30)",
    kind: "img",
    src: "/logos/tech/wireguard.svg",
  },
  {
    id: "ebpf",
    name: "eBPF / XDP",
    role: "Kernel DDoS Filter",
    brandColor: "#F59E0B",
    glowRgba: "rgba(245, 158, 11, 0.30)",
    kind: "img",
    src: "/logos/tech/ebpf.svg",
  },
  {
    id: "sparrowx-game",
    name: "SparrowX Game Panel",
    role: "Game Engine",
    brandColor: "#38BDF8",
    glowRgba: "rgba(56, 189, 248, 0.30)",
    kind: "img",
    src: "/logos/sparrowx-main.png",
  },
  {
    id: "compute",
    name: "Enterprise Compute",
    role: "Enterprise ECC",
    brandColor: "#0071C5",
    glowRgba: "rgba(0, 113, 197, 0.34)",
    kind: "compute",
  },
  {
    id: "redis",
    name: "Redis",
    role: "In-Memory Cache",
    brandColor: "#FF4438",
    glowRgba: "rgba(255, 68, 56, 0.30)",
    kind: "redis",
  },
  {
    id: "cloud-init",
    name: "Cloud-Init",
    role: "OS Provisioning",
    brandColor: "#E95420",
    glowRgba: "rgba(233, 84, 32, 0.28)",
    kind: "img",
    src: "/logos/tech/cloud-init.svg",
  },
];

function SoftwareOfficialLogo({ item }: { item: SoftwareLogoEntry }) {
  if (item.kind === "ubuntu") {
    return <SiUbuntu className="size-9 sm:size-10 shrink-0" style={{ color: item.brandColor }} aria-hidden="true" />;
  }
  if (item.kind === "debian") {
    return <SiDebian className="size-9 sm:size-10 shrink-0" style={{ color: item.brandColor }} aria-hidden="true" />;
  }
  if (item.kind === "compute") {
    return <Cpu className="size-9 sm:size-10 shrink-0" style={{ color: "#38BDF8" }} aria-hidden="true" />;
  }
  if (item.kind === "redis") {
    return <SiRedis className="size-9 sm:size-10 shrink-0" style={{ color: item.brandColor }} aria-hidden="true" />;
  }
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
  const [hoveredItem, setHoveredItem] = useState<SoftwareLogoEntry | null>(null);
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
    setHoveredItem(null);
  }, []);

  return (
    <section
      aria-label="Core Software and Silicon Powering SparrowX"
      className="relative overflow-hidden border-y border-white/[0.08] bg-[#050505]"
    >
      {/* Subtle monochrome hairline across top seam */}
      <div
        aria-hidden="true"
        className="spx-strip-beam pointer-events-none absolute top-0 left-0 h-px w-80 bg-gradient-to-r from-transparent via-white/25 via-45% to-transparent"
      />

      <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] py-4 sm:py-5">
        {/* Crisp Meta Header Bar */}
        <div className="px-4 sm:px-6 pb-3 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] font-mono">
          <div className="inline-flex items-center gap-2 text-zinc-400 uppercase tracking-[0.18em]">
            <span
              className="size-1.5 rounded-full bg-emerald-400/90"
              aria-hidden="true"
            />
            <span>Powered by Open-Source Software &amp; Enterprise Silicon</span>
          </div>

          <div className="inline-flex items-center gap-2 text-zinc-400 min-h-[18px]">
            {hoveredItem ? (
              <span className="inline-flex items-center gap-2 text-[11px] font-medium text-white transition-opacity">
                <span
                  className="size-1.5 rounded-full"
                  style={{
                    backgroundColor: hoveredItem.brandColor,
                  }}
                  aria-hidden="true"
                />
                <span>{hoveredItem.name}</span>
                <span className="text-zinc-600">·</span>
                <span className="text-zinc-400 font-normal">{hoveredItem.role}</span>
              </span>
            ) : (
              <span className="text-zinc-500 hidden sm:inline">
                Hover any emblem to inspect · Running in production
              </span>
            )}
          </div>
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
                  onMouseEnter={() => setHoveredItem(item)}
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
