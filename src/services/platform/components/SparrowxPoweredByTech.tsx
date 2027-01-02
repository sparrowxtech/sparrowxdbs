import React from "react";

export interface TechLogoItem {
  id: string;
  name: string;
  category: "Compute & Virtualization" | "Game Engine" | "Edge & Networking" | "Database & Storage";
  role: string;
  badge: string;
  color: string;
  accentBg: string;
  accentBorder: string;
  docsUrl: string;
  logoSrc: string;
}

export const POWERING_TECHNOLOGIES: TechLogoItem[] = [
  {
    id: "sparrowx-cloud",
    name: "SparrowX Isolation Engine",
    category: "Compute & Virtualization",
    role: "Dedicated Compute Allocation & Zero-Oversell Isolation",
    badge: "Zero Oversell",
    color: "#E57000",
    accentBg: "rgba(229, 112, 0, 0.12)",
    accentBorder: "rgba(229, 112, 0, 0.3)",
    docsUrl: "https://infra.sparrowx.net",
    logoSrc: "/logos/sparrowx-silver.png",
  },
  {
    id: "sparrowx-filtration",
    name: "SparrowX Filtration System",
    category: "Edge & Networking",
    role: "Always-On DDoS Filtration & Automated Flood Mitigation",
    badge: "DDoS Filtration",
    color: "#10B981",
    accentBg: "rgba(16, 185, 129, 0.14)",
    accentBorder: "rgba(16, 185, 129, 0.35)",
    docsUrl: "https://sparrowx.net/security",
    logoSrc: "/logos/sparrowx-netsec-3d.png",
  },
  {
    id: "sparrowx-mesh",
    name: "SparrowX Private Mesh",
    category: "Edge & Networking",
    role: "Encrypted Private Routing & Origin IP Protection",
    badge: "Private Mesh",
    color: "#38BDF8",
    accentBg: "rgba(56, 189, 248, 0.14)",
    accentBorder: "rgba(56, 189, 248, 0.35)",
    docsUrl: "https://sparrowx.net/security",
    logoSrc: "/logos/sparrowx-network.png",
  },
  {
    id: "sparrowx-shield",
    name: "SparrowX Edge Shield",
    category: "Edge & Networking",
    role: "Smart Edge Traffic Filtering, Auto-SSL & Rate Limiting",
    badge: "Edge Shield",
    color: "#22C55E",
    accentBg: "rgba(34, 197, 94, 0.12)",
    accentBorder: "rgba(34, 197, 94, 0.3)",
    docsUrl: "https://sparrowx.net/security",
    logoSrc: "/logos/sparrowx-shield.png",
  },
  {
    id: "sparrowx-db",
    name: "SparrowX Cloud DB",
    category: "Database & Storage",
    role: "Managed Isolated Databases, Encrypted NVMe & Auto Backups",
    badge: "Cloud DB",
    color: "#5B87FF",
    accentBg: "rgba(91, 135, 255, 0.14)",
    accentBorder: "rgba(91, 135, 255, 0.35)",
    docsUrl: "https://db.sparrowx.net",
    logoSrc: "/logos/sparrowx-db.png",
  },
  {
    id: "sparrowx-builder",
    name: "SparrowX Auto-Builder",
    category: "Compute & Virtualization",
    role: "Zero-Config Git Deployments & Isolated App Sandboxing",
    badge: "Deploy PaaS",
    color: "#60A5FA",
    accentBg: "rgba(96, 165, 250, 0.12)",
    accentBorder: "rgba(96, 165, 250, 0.3)",
    docsUrl: "https://deploy.sparrowx.net",
    logoSrc: "/logos/sparrowx-network.png",
  },
  {
    id: "sparrowx-provision",
    name: "SparrowX Auto-Provision",
    category: "Compute & Virtualization",
    role: "Instant Dedicated IP, Network Setup & 1-Click Server Reinstalls",
    badge: "Automation",
    color: "#E95420",
    accentBg: "rgba(233, 84, 32, 0.12)",
    accentBorder: "rgba(233, 84, 32, 0.3)",
    docsUrl: "https://infra.sparrowx.net",
    logoSrc: "/logos/sparrowx-keys.png",
  },
  {
    id: "sparrowx-game-panel",
    name: "SparrowX Game Platform",
    category: "Game Engine",
    role: "Dedicated India & APAC Game Nodes with Built-in DDoS Filtration",
    badge: "Game Hosting",
    color: "#0C7FD9",
    accentBg: "rgba(12, 127, 217, 0.12)",
    accentBorder: "rgba(12, 127, 217, 0.3)",
    docsUrl: "https://game.sparrowx.net",
    logoSrc: "/logos/sparrowx-main.png",
  },
];

const INFRA_TECH_IDS = new Set([
  "sparrowx-cloud",
  "sparrowx-filtration",
  "sparrowx-mesh",
  "sparrowx-shield",
  "sparrowx-provision",
]);

export interface SparrowxPoweredByTechProps {
  title?: string;
  subtitle?: string;
  service?: "all" | "infra";
  className?: string;
}

export function SparrowxPoweredByTech({
  title = "Powered by",
  service = "all",
  className = "",
}: SparrowxPoweredByTechProps) {
  const items =
    service === "infra"
      ? POWERING_TECHNOLOGIES.filter((t) => INFRA_TECH_IDS.has(t.id))
      : POWERING_TECHNOLOGIES;
  const marqueeItems = [...items, ...items];

  return (
    <section
      aria-label="Technologies Powering SparrowX"
      className={`relative py-6 ${className}`}
    >
      <div className="mb-4 flex items-center justify-center gap-3">
        <p className="text-center font-mono text-[10px] font-medium uppercase tracking-[0.26em] text-zinc-500">
          {title}
        </p>
      </div>

      <div className="spx-marquee-wrap relative overflow-hidden">
        {/* Soft left/right fade edges */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-[#000000] to-transparent sm:w-28"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-[#000000] to-transparent sm:w-28"
        />

        <div className="spx-marquee-track items-center gap-10 py-2 sm:gap-14">
          {marqueeItems.map((tech, idx) => {
            const isDuplicate = idx >= items.length;
            return (
              <a
                key={`${tech.id}-${idx}`}
                href={tech.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={tech.name}
                aria-hidden={isDuplicate ? "true" : undefined}
                tabIndex={isDuplicate ? -1 : undefined}
                className="group inline-flex shrink-0 items-center gap-2.5 opacity-75 transition-opacity duration-200 hover:opacity-100"
              >
                <img
                  src={tech.logoSrc}
                  alt={isDuplicate ? "" : tech.name}
                  width={30}
                  height={30}
                  loading="lazy"
                  decoding="async"
                  className="size-7 sm:size-8 object-contain"
                />
                <span className="font-mono text-xs font-medium tracking-tight text-zinc-300 group-hover:text-white whitespace-nowrap">
                  {tech.name}
                </span>
              </a>
            );
          })}
        </div>
      </div>
    </section>
  );
}
