import React from "react";
import { buildMasterHref, buildProductHref } from "@/lib/routing";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DotGridMiniIcon } from "@/components/landing/DotMatrixArt";
import { RowieMascot3D } from "@/components/mascot/RowieMascot3D";
import { openRowieSupportAssistant } from "@/components/mascot/RowieSupportAssistant";

export type SparrowxServiceKey =
  | "db"
  | "sec"
  | "file"
  | "password"
  | "api"
  | "infra"
  | "deploy"
  | "ai"
  | "agents"
  | "dpdp"
  | "game";

export interface SparrowxFooterProps {
  /**
   * When set to a specific service key (e.g. "infra", "db", "sec"), renders a focused
   * service-only footer about that service without listing all 12 platform services.
   * Leave omitted (or "master") on the main sparrowx.net hub to show the full product directory.
   */
  service?: SparrowxServiceKey | "master" | undefined;
  onLaunchService?: ((
    key: SparrowxServiceKey,
    prodUrl: string,
    localParam: string,
  ) => void) | undefined;
  isAuthenticated?: boolean | undefined;
  onSignIn?: (() => void) | undefined;
  onSignOut?: (() => void) | undefined;
  inPageAnchors?: boolean | undefined;
}

interface ServiceFooterLink {
  label: string;
  href: string;
  external?: boolean;
}

interface ServiceFooterProfile {
  brandTitle: string;
  domain: string;
  logoSrc: string;
  logoAlt: string;
  description: string;
  sectionTitle: string;
  docsPath: string;
  links: ServiceFooterLink[];
}

const SERVICE_FOOTER_PROFILES: Record<SparrowxServiceKey, ServiceFooterProfile> = {
  infra: {
    brandTitle: "SPARROWX INFRA",
    domain: "infra.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX Cloud Infra — Sovereign KVM VPS and Dedicated VDS",
    description:
      "Hardware-virtualized Intel Xeon Gold & AMD Ryzen 9 9950X VPS and Dedicated VDS across Singapore and Sydney APAC nodes with NVMe storage and soft-cap bandwidth.",
    sectionTitle: "Cloud Infra",
    docsPath: "/docs/infra",
    links: [
      { label: "VPS & Dedicated VDS Plans", href: "/infra#catalog" },
      { label: "Custom Server Configurator", href: "/infra/configure" },
      { label: "Infra Client Dashboard", href: "/infra/dashboard" },
      { label: "Xeon vs Ryzen Benchmarks", href: "/infra#comparison" },
      { label: "Cloud Infra Documentation", href: "/docs/infra" },
    ],
  },
  db: {
    brandTitle: "SPARROWX CLOUD DB",
    domain: "db.sparrowx.net",
    logoSrc: "/logos/sparrowx-db.png",
    logoAlt: "SparrowX Cloud DB — Managed PostgreSQL and Realtime",
    description:
      "Isolated managed PostgreSQL 16 clusters with native LISTEN/NOTIFY Realtime SSE, pgvector embeddings, visual table editor, SQL studio, and automated snapshots.",
    sectionTitle: "Cloud Database",
    docsPath: "/docs/db",
    links: [
      { label: "Database Studio", href: "/db" },
      { label: "SQL & Schema Workbench", href: "/db#db-sandbox" },
      { label: "Managed PostgreSQL Pricing", href: "/db#pricing" },
      { label: "Cloud DB Documentation", href: "/docs/db" },
    ],
  },
  sec: {
    brandTitle: "SPARROWX SHIELD",
    domain: "sec.sparrowx.net",
    logoSrc: "/logos/sparrowx-shield.png",
    logoAlt: "SparrowX Shield — Edge L7 WAF and Autonomous SOC",
    description:
      "Autonomous Edge L7 WAF, Turnstile human verification, AI prompt firewall, and real-time SOC incident triage protecting web applications and APIs.",
    sectionTitle: "Shield SOC & WAF",
    docsPath: "/docs/shield",
    links: [
      { label: "Shield Overview", href: "/shield" },
      { label: "Edge WAF & Rules", href: "/shield#waf" },
      { label: "Autonomous SOC Workbench", href: "/shield#soc" },
      { label: "Shield Documentation", href: "/docs/shield" },
    ],
  },
  ai: {
    brandTitle: "SPARROWX AI",
    domain: "ai.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX AI Hosting — Managed Agent & MCP Runtimes",
    description:
      "Dedicated bare-metal containers for LangFlow, MCP servers, and AI agent workflows with AES-256-GCM secret vaults, WebSocket SSL, and predictable INR billing.",
    sectionTitle: "AI Hosting",
    docsPath: "/docs/ai",
    links: [
      { label: "AI Runtime Overview", href: "/ai" },
      { label: "One-Click Templates", href: "/ai#templates" },
      { label: "AI Compute Pricing", href: "/ai#pricing" },
      { label: "AI Hosting Documentation", href: "/docs/ai" },
    ],
  },
  agents: {
    brandTitle: "SPARROWX AGENTS",
    domain: "agents.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX Autonomous Agents Platform",
    description:
      "Production orchestration for autonomous multi-agent workers with sandboxed execution, policy guardrails, live run traces, and webhook triggers.",
    sectionTitle: "Autonomous Agents",
    docsPath: "/docs/agents",
    links: [
      { label: "Agents Workspace", href: "/agents" },
      { label: "Workflow & Tool Policies", href: "/agents#architecture" },
      { label: "Agents Documentation", href: "/docs/agents" },
    ],
  },
  api: {
    brandTitle: "SPARROWX API GATEWAY",
    domain: "api.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX API Gateway — PostgREST & Edge Routing",
    description:
      "Low-latency sovereign API gateway with instant PostgREST endpoints, JWT verification, per-route rate limiting, and real-time request telemetry.",
    sectionTitle: "API Gateway",
    docsPath: "/docs/api",
    links: [
      { label: "Gateway Portal", href: "/gateway" },
      { label: "REST & Auth Reference", href: "/docs/api" },
      { label: "Error Code Reference", href: "/docs/errors" },
    ],
  },
  dpdp: {
    brandTitle: "SPARROWX DPDP",
    domain: "dpdp.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX DPDP Compliance Engine",
    description:
      "India Digital Personal Data Protection (DPDP) Act compliance toolkit for consent ledgers, grievance workflows, data residency audits, and retention policies.",
    sectionTitle: "DPDP Compliance",
    docsPath: "/docs/dpdp",
    links: [
      { label: "Compliance Console", href: "/dpdp" },
      { label: "Consent & Audit Controls", href: "/dpdp#controls" },
      { label: "DPDP Documentation", href: "/docs/dpdp" },
    ],
  },
  file: {
    brandTitle: "SPARROWX DROP",
    domain: "file.sparrowx.net",
    logoSrc: "/logos/sparrowx-drop.png",
    logoAlt: "SparrowX Drop — Zero-Knowledge Encrypted File Vault",
    description:
      "Client-side AES-256-GCM encrypted file transfer and expiring drop vault where encryption keys stay strictly in your browser.",
    sectionTitle: "Drop File Vault",
    docsPath: "/docs/drop",
    links: [
      { label: "Encrypted File Drop", href: "/drop" },
      { label: "Zero-Knowledge Security", href: "/security" },
      { label: "Drop Documentation", href: "/docs/drop" },
    ],
  },
  password: {
    brandTitle: "SPARROWX KEYS",
    domain: "password.sparrowx.net",
    logoSrc: "/logos/sparrowx-keys.png",
    logoAlt: "SparrowX Password & Cryptographic Keys Toolkit",
    description:
      "Offline-first browser cryptographic toolkit for high-entropy password generation, SSH/Ed25519 keypairs, JWT secrets, and zero-telemetry secret hygiene.",
    sectionTitle: "Password & Keys",
    docsPath: "/docs/password",
    links: [
      { label: "Key & Password Generator", href: "/keys" },
      { label: "Data Security Architecture", href: "/security" },
      { label: "Keys Documentation", href: "/docs/password" },
    ],
  },
  deploy: {
    brandTitle: "SPARROWX DEPLOY",
    domain: "deploy.sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX Deploy PaaS — Git-to-Edge Deployments",
    description:
      "Zero-config Git-to-Edge PaaS for Node.js, React, TanStack, and Docker workloads with instant previews, custom SSL domains, and live build logs.",
    sectionTitle: "Deploy PaaS",
    docsPath: "/docs/deploy",
    links: [
      { label: "Deployments Dashboard", href: "/deploy" },
      { label: "New Project", href: "/deploy/new" },
      { label: "Domains & SSL", href: "/domains" },
      { label: "Deploy Documentation", href: "/docs/deploy" },
    ],
  },
  game: {
    brandTitle: "SPARROWX GAME",
    domain: "game.sparrowx.net",
    logoSrc: "/logos/sparrowx-main.png",
    logoAlt: "SparrowX Game Hosting — Low-Latency APAC Game Servers",
    description:
      "High-frequency game server hosting with 321+ eggs, instant Pterodactyl provisioning, NVMe Gen4 storage, and SparrowCoins wallet billing.",
    sectionTitle: "Game Hosting",
    docsPath: "/docs/game",
    links: [
      { label: "Game Server Catalog", href: "/game#catalog" },
      { label: "Game Client Area", href: "/game/dashboard" },
      { label: "Game Hosting Docs", href: "/docs/game" },
    ],
  },
};

interface ProductLinkItem {
  label: string;
  sublabel: string;
  href: string;
  serviceKey?: SparrowxServiceKey;
  localParam?: string;
}

const PRODUCT_LINKS: ProductLinkItem[] = [
  {
    label: "Cloud Infra",
    sublabel: "infra.sparrowx.net",
    href: "https://infra.sparrowx.net",
    serviceKey: "infra",
  },
  {
    label: "Deploy PaaS",
    sublabel: "deploy.sparrowx.net",
    href: "https://deploy.sparrowx.net",
    serviceKey: "deploy",
  },
  {
    label: "Game Hosting",
    sublabel: "game.sparrowx.net",
    href: "https://game.sparrowx.net",
    serviceKey: "game",
  },
  {
    label: "Cloud Database",
    sublabel: "db.sparrowx.net",
    href: "https://db.sparrowx.net",
    serviceKey: "db",
  },
  {
    label: "API Gateway",
    sublabel: "api.sparrowx.net",
    href: "https://api.sparrowx.net",
    serviceKey: "api",
  },
  {
    label: "Shield SOC & WAF",
    sublabel: "sec.sparrowx.net",
    href: "https://sec.sparrowx.net",
    serviceKey: "sec",
  },
  {
    label: "AI & Agentics",
    sublabel: "ai.sparrowx.net",
    href: "https://ai.sparrowx.net",
    serviceKey: "ai",
  },
  {
    label: "Autonomous Agents",
    sublabel: "agents.sparrowx.net",
    href: "https://agents.sparrowx.net",
    serviceKey: "agents",
  },
  {
    label: "DPDP Compliance",
    sublabel: "dpdp.sparrowx.net",
    href: "https://dpdp.sparrowx.net",
    serviceKey: "dpdp",
  },
  {
    label: "NetSec Guard",
    sublabel: "netsec.sparrowx.net",
    href: "https://netsec.sparrowx.net",
  },
  {
    label: "Drop File Vault",
    sublabel: "file.sparrowx.net",
    href: "https://file.sparrowx.net",
    serviceKey: "file",
  },
  {
    label: "Password & Keys",
    sublabel: "password.sparrowx.net",
    href: "https://password.sparrowx.net",
    serviceKey: "password",
  },
];

const LINK_CLASSES =
  "min-h-8 inline-flex items-center gap-2 text-sm text-[#CBD5E1] hover:text-white transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm cursor-pointer";

export function SparrowxFooter({
  service,
  onLaunchService,
  isAuthenticated = false,
  onSignIn,
  onSignOut,
  inPageAnchors = false,
}: SparrowxFooterProps) {
  const masterHomeHref = buildMasterHref("/");
  const statusHref = inPageAnchors ? "#status" : buildMasterHref("/#status");
  const infraHref = buildProductHref("infra");
  const activeServiceProfile =
    service && service !== "master" ? SERVICE_FOOTER_PROFILES[service] : null;

  const handleProductClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    item: ProductLinkItem,
  ) => {
    if (typeof window === "undefined") return;
    if (item.href.startsWith("/")) {
      e.preventDefault();
      window.location.assign(item.href);
      return;
    }
    if (onLaunchService && item.serviceKey) {
      e.preventDefault();
      onLaunchService(item.serviceKey, item.href, item.serviceKey);
      return;
    }
    const host = window.location.hostname.toLowerCase();
    if ((host === "localhost" || host === "127.0.0.1") && item.serviceKey) {
      const localMap: Record<SparrowxServiceKey, string> = {
        db: "/db",
        sec: "/shield",
        file: "/drop",
        password: "/keys",
        api: "/gateway",
        infra: "/infra",
        deploy: "/deploy",
        ai: "/ai",
        agents: "/agents",
        dpdp: "/dpdp",
        game: "/game",
      };
      e.preventDefault();
      window.location.assign(localMap[item.serviceKey]);
    }
  };

  return (
    <footer className="font-soc relative z-10 mt-auto border-t border-white/[0.08] bg-[#06070A] text-[#F4F6FA]">
      <div
        aria-hidden="true"
        className="pointer-events-none h-px w-full bg-gradient-to-r from-transparent via-[#5B87FF]/30 to-transparent"
      />
      <div className="mx-auto max-w-[1280px] border-x border-white/[0.08] px-4 sm:px-8 py-12 sm:py-16">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 lg:gap-12">
          {/* Brand Summary & Status Column */}
          <div className="md:col-span-4 space-y-4 min-w-0">
            <a
              href={activeServiceProfile ? activeServiceProfile.links[0]?.href || masterHomeHref : masterHomeHref}
              className="min-h-6 inline-flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B87FF] rounded-sm"
            >
              <img
                src={activeServiceProfile ? activeServiceProfile.logoSrc : "/sparrowx-logo.png"}
                alt={
                  activeServiceProfile
                    ? activeServiceProfile.logoAlt
                    : "SparrowX Autonomous Security and Sovereign Cloud Platform"
                }
                width={30}
                height={30}
                loading="lazy"
                className="size-7.5 object-contain shrink-0"
              />
              <span className="font-display text-sm font-bold tracking-[0.14em] uppercase text-[#F4F6FA]">
                {activeServiceProfile ? activeServiceProfile.brandTitle : "SPARROWX"}
              </span>
            </a>

            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-[36ch]">
              {activeServiceProfile
                ? activeServiceProfile.description
                : "Independent sovereign cloud infrastructure for developers and teams. Managed PostgreSQL, L7 DDoS defense, bare-metal compute, encrypted file drops, and offline cryptographic tooling."}
            </p>
            {activeServiceProfile && (
              <p className="text-xs font-mono text-zinc-500">
                {activeServiceProfile.domain}
              </p>
            )}
          </div>

          {/* Structured Footer Navigation Columns */}
          <nav
            aria-label="Footer"
            className="md:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-8 min-w-0"
          >
            {/* Column 1: Master shows all Products; individual services show only their own links */}
            {activeServiceProfile ? (
              <div className="space-y-3 min-w-0">
                <h3 className="text-sm font-semibold text-[#F4F6FA] inline-flex items-center gap-2">
                  <DotGridMiniIcon tone="blue" className="size-2.5" />
                  <span>{activeServiceProfile.sectionTitle}</span>
                </h3>
                <ul role="list" className="list-none space-y-2 p-0 m-0">
                  {activeServiceProfile.links.map((item) => (
                    <li key={`${item.label}-${item.href}`} className="min-w-0">
                      <a
                        href={
                          item.href.startsWith("/docs") || item.href.startsWith("/security")
                            ? buildMasterHref(item.href)
                            : item.href
                        }
                        className={`${LINK_CLASSES} max-w-full`}
                      >
                        <span>{item.label}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="space-y-3 min-w-0">
                <h3 className="text-sm font-semibold text-[#F4F6FA] inline-flex items-center gap-2">
                  <DotGridMiniIcon tone="blue" className="size-2.5" />
                  <span>Products</span>
                </h3>
                <ul role="list" className="list-none space-y-2 p-0 m-0">
                  {PRODUCT_LINKS.map((item) => (
                    <li key={`${item.label}-${item.href}`} className="min-w-0">
                      <a
                        href={item.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => handleProductClick(e, item)}
                        className={`${LINK_CLASSES} max-w-full`}
                      >
                        <span className="shrink-0">{item.label}</span>
                        <span className="text-xs font-mono text-[#94A3B8] truncate">
                          {item.sublabel}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Column 2: Infrastructure (Master) or Resources (Service-scoped) */}
            <div className="space-y-3 min-w-0">
              <h3 className="text-sm font-semibold text-[#F4F6FA] inline-flex items-center gap-2">
                <DotGridMiniIcon tone="emerald" className="size-2.5" />
                <span>{activeServiceProfile ? "Resources" : "Infrastructure"}</span>
              </h3>
              <ul role="list" className="list-none space-y-2 p-0 m-0">
                {!activeServiceProfile && (
                  <li className="min-w-0">
                    <a href={infraHref} className={LINK_CLASSES}>
                      Dedicated NVMe VPS
                    </a>
                  </li>
                )}
                <li className="min-w-0">
                  <a
                    href={buildMasterHref(activeServiceProfile ? activeServiceProfile.docsPath : "/docs")}
                    className={LINK_CLASSES}
                  >
                    Documentation
                  </a>
                </li>
                <li className="min-w-0">
                  <a href={statusHref} className={LINK_CLASSES}>
                    Live System Status
                  </a>
                </li>
                <li className="min-w-0">
                  <a href={buildMasterHref("/docs/errors")} className={LINK_CLASSES}>
                    Error Reference
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href={buildMasterHref("/story")}
                    className={LINK_CLASSES}
                  >
                    Why SparrowX
                  </a>
                </li>
              </ul>
            </div>

            {/* Column 3: Company */}
            <div className="space-y-3 min-w-0">
              <h3 className="text-sm font-semibold text-[#F4F6FA] inline-flex items-center gap-2">
                <DotGridMiniIcon tone="amber" className="size-2.5" />
                <span>Company</span>
              </h3>
              <ul role="list" className="list-none space-y-2 p-0 m-0">
                <li className="min-w-0">
                  <a href={buildMasterHref("/story")} className={LINK_CLASSES}>
                    About SparrowX
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href={inPageAnchors ? "#contact" : buildMasterHref("/#contact")}
                    className={LINK_CLASSES}
                  >
                    Contact Engineering
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href={DISCORD_SUPPORT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${LINK_CLASSES} text-indigo-300/90 hover:text-indigo-200`}
                  >
                    <span>Discord Support Desk</span>
                    <span className="text-xs text-[#94A3B8] font-mono">
                      discord.gg/NhQT4gfhAP
                    </span>
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href={buildWhatsAppSupportUrl("Hi SparrowX Support, I need assistance with my account or subscription.")}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${LINK_CLASSES} text-emerald-300/90 hover:text-emerald-200`}
                  >
                    <span>WhatsApp Support</span>
                    <span className="text-xs text-[#94A3B8] font-mono">
                      {WHATSAPP_SUPPORT_DISPLAY}
                    </span>
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href="https://www.instagram.com/sparrowxsec/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${LINK_CLASSES} text-pink-300/90 hover:text-pink-200`}
                  >
                    <span>Instagram</span>
                    <span className="text-xs text-[#94A3B8] font-mono">
                      @sparrowxsec
                    </span>
                  </a>
                </li>
                <li className="min-w-0">
                  <a
                    href="mailto:security@sparrowx.net"
                    className={LINK_CLASSES}
                  >
                    Security &amp; Abuse
                  </a>
                </li>
                <li className="min-w-0">
                  {isAuthenticated && onSignOut ? (
                    <button
                      type="button"
                      onClick={onSignOut}
                      className={LINK_CLASSES}
                    >
                      Sign out of workspace
                    </button>
                  ) : onSignIn ? (
                    <button
                      type="button"
                      onClick={onSignIn}
                      className={LINK_CLASSES}
                    >
                      Operator sign in
                    </button>
                  ) : (
                    <a href={masterHomeHref} className={LINK_CLASSES}>
                      Workspace portal
                    </a>
                  )}
                </li>
              </ul>
            </div>
          </nav>
        </div>

        {/* Bottom Copyright & Direct Domain Strip */}
        <div className="mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-sm text-[#94A3B8]">
          <p className="min-w-0">
            &copy; {new Date().getFullYear()} SparrowX Technologies. Built for
            developers, startups, and privacy-conscious builders.
          </p>
          <div className="flex flex-wrap items-center gap-6 min-w-0">
            <button
              type="button"
              onClick={() => openRowieSupportAssistant()}
              className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 hover:bg-amber-400/20 px-3 py-1 text-xs font-medium text-amber-200 hover:text-white transition-colors cursor-pointer"
            >
              <RowieMascot3D pose="greeting" size="xs" floating={false} interactive={false} className="!size-6" />
              <span>Ask Rowie</span>
            </button>
            <a
              href={buildMasterHref("/terms")}
              className="min-h-6 inline-flex items-center hover:text-[#F4F6FA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              Terms of Service
            </a>
            <a
              href={buildMasterHref("/refund")}
              className="min-h-6 inline-flex items-center text-[#FFA14A] hover:text-[#FFA14A]/80 font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              Refund Policy
            </a>
            <a
              href={buildMasterHref("/security")}
              className="min-h-6 inline-flex items-center text-emerald-400 hover:text-emerald-300 font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              Data Security
            </a>
            <a
              href={buildMasterHref("/security")}
              className="min-h-6 inline-flex items-center hover:text-[#F4F6FA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              Privacy Policy
            </a>
            <a
              href={buildMasterHref("/story")}
              className="min-h-6 inline-flex items-center hover:text-[#F4F6FA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              Our Story
            </a>
            <a
              href="https://sparrowx.net"
              className="min-h-6 inline-flex items-center hover:text-[#F4F6FA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              sparrowx.net
            </a>
            <a
              href="mailto:support@sparrowx.net"
              className="min-h-6 inline-flex items-center hover:text-[#F4F6FA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F96246] rounded-sm"
            >
              support@sparrowx.net
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
