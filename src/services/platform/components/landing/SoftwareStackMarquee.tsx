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
    id: "proxmox",
    name: "Proxmox VE",
    role: "KVM Hypervisor",
    brandColor: "#E57000",
    glowRgba: "rgba(229, 112, 0, 0.34)",
    kind: "img",
    src: "/logos/tech/proxmox.svg",
  },
  {
    id: "ebpf-xdp",
    name: "eBPF / XDP",
    role: "Kernel DDoS Filtering",
    brandColor: "#FFE100",
    glowRgba: "rgba(255, 225, 0, 0.30)",
    kind: "img",
    src: "/logos/tech/ebpf.svg",
  },
  {
    id: "wireguard",
    name: "WireGuard",
    role: "Encrypted Private Mesh",
    brandColor: "#DC2626",
    glowRgba: "rgba(220, 38, 38, 0.34)",
    kind: "img",
    src: "/logos/tech/wireguard.svg",
  },
  {
    id: "nginx",
    name: "NGINX",
    role: "Reverse Proxy & Edge TLS",
    brandColor: "#019639",
    glowRgba: "rgba(1, 150, 57, 0.34)",
    kind: "img",
    src: "/logos/tech/nginx.svg",
  },
  {
    id: "postgresql",
    name: "PostgreSQL 16",
    role: "Managed Cloud Databases",
    brandColor: "#336791",
    glowRgba: "rgba(51, 103, 145, 0.36)",
    kind: "img",
    src: "/logos/tech/postgresql.svg",
  },
  {
    id: "docker",
    name: "Docker",
    role: "Isolated App Containers",
    brandColor: "#2396ED",
    glowRgba: "rgba(35, 150, 237, 0.34)",
    kind: "img",
    src: "/logos/tech/docker.svg",
  },
  {
    id: "linux-kvm",
    name: "Linux KVM",
    role: "Zero-Oversell Virtualization",
    brandColor: "#F59E0B",
    glowRgba: "rgba(245, 158, 11, 0.30)",
    kind: "img",
    src: "/logos/tech/linux.svg",
  },
  {
    id: "cloud-init",
    name: "cloud-init",
    role: "Automated VM Provisioning",
    brandColor: "#E95420",
    glowRgba: "rgba(233, 84, 32, 0.34)",
    kind: "img",
    src: "/logos/tech/cloud-init.svg",
  },
  {
    id: "pterodactyl",
    name: "Pterodactyl",
    role: "Game Server Control",
    brandColor: "#38BDF8",
    glowRgba: "rgba(56, 189, 248, 0.32)",
    kind: "img",
    src: "/logos/tech/pterodactyl.svg",
  },
  {
    id: "amd-epyc",
    name: "AMD EPYC",
    role: "Dedicated Bare-Metal CPUs",
    brandColor: "#ED1C24",
    glowRgba: "rgba(237, 28, 36, 0.34)",
    kind: "img",
    src: "/logos/tech/amd.svg",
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
    ? RUNNING_SOFTWARE_STACK.filter((item) => item.id !== "pterodactyl")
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
      aria-label="Open-Source Infrastructure Stack"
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
            Powered by Open-Source Infrastructure &amp; Dedicated Hardware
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
