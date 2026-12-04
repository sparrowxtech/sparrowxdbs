import React from "react";
import { buildMasterHref } from "@/lib/routing";
import { buildWhatsAppSupportUrl, WHATSAPP_SUPPORT_DISPLAY } from "@/lib/whatsapp-support";
import { DotGridMiniIcon } from "@/components/landing/DotMatrixArt";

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
  onLaunchService,
  isAuthenticated = false,
  onSignIn,
  onSignOut,
  inPageAnchors = false,
}: SparrowxFooterProps) {
  const masterHomeHref = buildMasterHref("/");
  const statusHref = inPageAnchors ? "#status" : buildMasterHref("/#status");
  const infraHref =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "/infra"
      : "https://infra.sparrowx.net";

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
              href={masterHomeHref}
              className="min-h-6 inline-flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B87FF] rounded-sm"
            >
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Autonomous Security and Sovereign Cloud Platform"
                width={30}
                height={30}
                loading="lazy"
                className="size-7.5 object-contain shrink-0"
              />
              <span className="font-display text-sm font-bold tracking-[0.14em] uppercase text-[#F4F6FA]">
                SPARROWX
              </span>
            </a>

            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-[36ch]">
              Independent sovereign cloud infrastructure for developers and teams.
              Managed PostgreSQL, L7 DDoS defense, bare-metal compute, encrypted file
              drops, and offline cryptographic tooling.
            </p>
          </div>

          {/* Structured Footer Navigation Columns */}
          <nav
            aria-label="Footer"
            className="md:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-8 min-w-0"
          >
            {/* Column 1: Products */}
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

            {/* Column 2: Infrastructure */}
            <div className="space-y-3 min-w-0">
              <h3 className="text-sm font-semibold text-[#F4F6FA] inline-flex items-center gap-2">
                <DotGridMiniIcon tone="emerald" className="size-2.5" />
                <span>Infrastructure</span>
              </h3>
              <ul role="list" className="list-none space-y-2 p-0 m-0">
                <li className="min-w-0">
                  <a href={infraHref} className={LINK_CLASSES}>
                    Dedicated NVMe VPS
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
                <li className="min-w-0">
                  <a href={statusHref} className={LINK_CLASSES}>
                    Live System Status
                  </a>
                </li>
                <li className="min-w-0">
                  <a href={buildMasterHref("/docs")} className={LINK_CLASSES}>
                    Documentation
                  </a>
                </li>
                <li className="min-w-0">
                  <a href={buildMasterHref("/docs/errors")} className={LINK_CLASSES}>
                    Error Reference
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
                    Read Our Story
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
