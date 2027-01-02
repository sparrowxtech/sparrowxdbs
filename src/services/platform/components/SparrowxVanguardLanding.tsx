import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Lock,
  Menu,
  Minus,
  Plus,
  Shield,
  X,
} from "lucide-react";
import { SoftwareStackMarquee } from "@/services/platform/components/landing/SoftwareStackMarquee";
import { MASTER_FAQ_ITEMS } from "@/services/platform/lib/seo-profiles";
import { DISCORD_SUPPORT_URL, buildWhatsAppSupportUrl } from "@/services/support/lib/whatsapp-support";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";
import { checkMasterSsoStatus } from "@/services/gateway/lib/developer-connection";
import type { AppUser } from "@/services/database/lib/supabase";

export interface SparrowxVanguardLandingProps {
  onOpenLogin: () => void;
  onDirectNav?: (destination: string) => void;
  onUserAuthenticated?: (user: AppUser) => void;
}

interface SolutionCard {
  id: string;
  eyebrow: string;
  name: string;
  shortLabel: string;
  domain: string;
  prodUrl: string;
  desc: string;
  specs: string[];
  ctaLabel: string;
  logo: string;
  visual: "orb" | "tunnel" | "racks" | "vault" | "mesh" | "nodes";
}

const SOLUTIONS: SolutionCard[] = [
  {
    id: "infra",
    eyebrow: "DEDICATED COMPUTE",
    name: "Cloud Infra (VPS · VDS · RDP)",
    shortLabel: "Cloud Infra",
    domain: "infra.sparrowx.net",
    prodUrl: "https://infra.sparrowx.net",
    desc: "Isolated Linux KVM & Windows RDP nodes backed by Proxmox VE, dedicated NVMe storage, WireGuard private routing, and zero CPU overselling.",
    specs: ["Proxmox KVM", "Dedicated IPv4", "eBPF/XDP Shield", "40–70ms India/APAC"],
    ctaLabel: "Explore Cloud Infra",
    logo: "/logos/sparrowx-silver.png",
    visual: "racks",
  },
  {
    id: "game",
    eyebrow: "PRO GAME HOSTING",
    name: "Pro Game Panel & Billing",
    shortLabel: "Game Pro",
    domain: "game.sparrowx.net",
    prodUrl: "https://game.sparrowx.net",
    desc: "High-clock game nodes for FiveM, Minecraft, SA-MP, Rust, and 24/7 Discord bots with 1-click Pro Panel access at pro.sparrowx.net and DDoS filtration.",
    specs: ["pro.sparrowx.net Panel", "NVMe Gen4", "Always-On DDoS", "Instant UPI / Coins"],
    ctaLabel: "Open Pro Game Hosting",
    logo: "/logos/sparrowx-main.png",
    visual: "orb",
  },
  {
    id: "free",
    eyebrow: "FREE COMMUNITY TIER",
    name: "Free Game Server Hosting",
    shortLabel: "Free Game",
    domain: "free.sparrowx.net",
    prodUrl: "https://free.sparrowx.net",
    desc: "Claim a free community server in India with Discord, GitHub, or Google verification, dedicated free.game.sparrowx.net control panel, and automated anti-alt protection.",
    specs: ["₹0 Forever", "Discord/GitHub/Google", "Anti-Alt Protected", "5-Day 1-Click Renew"],
    ctaLabel: "Claim Free Server",
    logo: "/logos/sparrowx-main.png",
    visual: "nodes",
  },
  {
    id: "db",
    eyebrow: "MANAGED POSTGRESQL",
    name: "SparrowX Cloud DB",
    shortLabel: "Cloud DB",
    domain: "db.sparrowx.net",
    prodUrl: "https://db.sparrowx.net",
    desc: "Isolated PostgreSQL 16 clusters with browser SQL Studio, REST API endpoints, automated backups, and private encrypted networking.",
    specs: ["PostgreSQL 16", "Browser SQL Studio", "Auto Backups", "Connection Pooling"],
    ctaLabel: "Open Cloud DB",
    logo: "/logos/sparrowx-db.png",
    visual: "tunnel",
  },
  {
    id: "drop",
    eyebrow: "ENCRYPTED FILE VAULT",
    name: "SparrowX Drop & Target Delivery",
    shortLabel: "Drop Vault",
    domain: "file.sparrowx.net",
    prodUrl: "https://file.sparrowx.net",
    desc: "Resumable multi-GB NVMe vault uploads, browser-encrypted Burn links, Smart bandwidth mode, and server-side SFTP / FTP / Pterodactyl background delivery.",
    specs: ["Resumable Multi-GB", "SFTP / Ptero Delivery", "Burn-After-Download", "Smart Bandwidth"],
    ctaLabel: "Open Drop Vault",
    logo: "/logos/sparrowx-drop.png",
    visual: "vault",
  },
  {
    id: "deploy",
    eyebrow: "ZERO-CONFIG PAAS",
    name: "SparrowX Deploy",
    shortLabel: "Deploy PaaS",
    domain: "deploy.sparrowx.net",
    prodUrl: "https://deploy.sparrowx.net",
    desc: "Connect GitHub repositories for isolated Docker container builds, automatic Let's Encrypt TLS certificates, custom domains, and live build logs.",
    specs: ["GitHub Auto-Deploy", "Auto SSL", "Isolated Containers", "Live SSE Logs"],
    ctaLabel: "Open Deploy PaaS",
    logo: "/logos/sparrowx-network.png",
    visual: "mesh",
  },
];

const COMPARISON_ROWS: Array<{
  feature: string;
  sparrowx: "yes" | "partial" | "no";
  budget: "yes" | "partial" | "no";
  hyperscaler: "yes" | "partial" | "no";
}> = [
  { feature: "Always-on eBPF / XDP DDoS scrubbing", sparrowx: "yes", budget: "no", hyperscaler: "partial" },
  { feature: "Zero-oversell dedicated KVM isolation", sparrowx: "yes", budget: "no", hyperscaler: "yes" },
  { feature: "One Master Control Center (Paid + Free)", sparrowx: "yes", budget: "no", hyperscaler: "partial" },
  { feature: "Honest India & APAC routing (40–70ms)", sparrowx: "yes", budget: "partial", hyperscaler: "yes" },
  { feature: "Direct UPI & SparrowCoins INR billing", sparrowx: "yes", budget: "partial", hyperscaler: "no" },
  { feature: "Predictable flat pricing (no egress shocks)", sparrowx: "yes", budget: "yes", hyperscaler: "no" },
  { feature: "Built-in SFTP / Pterodactyl background delivery", sparrowx: "yes", budget: "no", hyperscaler: "no" },
];

const BOT_FEED = [
  { label: "Player verified · Mumbai", blocked: false },
  { label: "udp_amp_91 dropped", blocked: true },
  { label: "API token verified · Delhi", blocked: false },
  { label: "syn_flood_x7f blocked", blocked: true },
  { label: "SSH WireGuard tunnel OK", blocked: false },
  { label: "scraper_bot_44 dropped", blocked: true },
];

/**
 * Scroll-reactive dark particle-shield horizon canvas inspired by kinetic edge-defense visuals.
 * Respects prefers-reduced-motion and pauses automatically when scrolled out of view.
 */
function ShieldHorizonCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let visible = true;

    interface Particle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      len: number;
      color: string;
      alpha: number;
      deflected: boolean;
    }

    const particles: Particle[] = [];
    const colors = ["#FF6A00", "#FF9A3C", "#FFD199", "#FFFFFF"];

    const spawnParticle = (initial = false): Particle => {
      const fromLeft = Math.random() > 0.5;
      const barrierX = width * 0.5 + (fromLeft ? -width * 0.14 : width * 0.14);
      const startX = initial
        ? Math.random() * width
        : fromLeft
          ? -40 - Math.random() * 120
          : width + 40 + Math.random() * 120;
      const speed = 1.6 + Math.random() * 2.4;
      return {
        x: startX,
        y: height * (0.14 + Math.random() * 0.62),
        vx: fromLeft ? speed : -speed,
        vy: (Math.random() - 0.5) * 0.35,
        len: 18 + Math.random() * 44,
        color: colors[Math.floor(Math.random() * colors.length)]!,
        alpha: 0.35 + Math.random() * 0.55,
        deflected: Math.abs(startX - width * 0.5) < Math.abs(barrierX - width * 0.5),
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(320, Math.floor(rect.width));
      height = Math.max(220, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles.length = 0;
      const count = width < 640 ? 28 : 54;
      for (let i = 0; i < count; i++) {
        particles.push(spawnParticle(true));
      }
    };

    const drawFrame = (time: number) => {
      ctx.clearRect(0, 0, width, height);

      // Fiery horizon glow at bottom
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 1.05,
        width * 0.04,
        width * 0.5,
        height * 1.05,
        width * 0.58,
      );
      grad.addColorStop(0, "rgba(255, 106, 0, 0.42)");
      grad.addColorStop(0.35, "rgba(255, 72, 0, 0.16)");
      grad.addColorStop(0.75, "rgba(20, 8, 2, 0.04)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Subtle vertical defensive shield barriers
      const leftWall = width * 0.36;
      const rightWall = width * 0.64;
      const pulse = 0.55 + 0.25 * Math.sin(time * 0.0025);
      for (const wallX of [leftWall, rightWall]) {
        const wGrad = ctx.createLinearGradient(wallX, height * 0.08, wallX, height * 0.92);
        wGrad.addColorStop(0, "rgba(255, 106, 0, 0)");
        wGrad.addColorStop(0.5, `rgba(255, 122, 24, ${0.42 * pulse})`);
        wGrad.addColorStop(1, "rgba(255, 106, 0, 0)");
        ctx.strokeStyle = wGrad;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(wallX, height * 0.08);
        ctx.lineTo(wallX, height * 0.92);
        ctx.stroke();
      }

      // Curved orange horizon arc
      ctx.strokeStyle = "rgba(255, 122, 24, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * 1.12, width * 0.46, height * 0.42, 0, Math.PI, Math.PI * 2);
      ctx.stroke();

      // Pixelated center monolith glow
      const cell = 7;
      const cols = 11;
      const rows = 8;
      const startX = width * 0.5 - (cols * cell) / 2;
      const startY = height * 0.36;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const dist = Math.hypot(c - (cols - 1) / 2, r - (rows - 1) / 2);
          if (dist > 4.6) continue;
          const shimmer = 0.35 + 0.45 * Math.sin(time * 0.003 + c * 0.7 + r * 0.5);
          ctx.fillStyle = `rgba(255, 106, 0, ${Math.max(0.08, (1 - dist / 5.2) * shimmer)})`;
          ctx.fillRect(startX + c * cell, startY + r * cell, cell - 2, cell - 2);
        }
      }

      // Particle streaks deflecting off the shield walls
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]!;
        if (!prefersReduced) {
          p.x += p.vx;
          p.y += p.vy;
        }

        // Deflect incoming attack particles at left/right barriers
        if (p.vx > 0 && p.x >= leftWall && p.x <= leftWall + 12 && !p.deflected) {
          p.vx *= -0.7;
          p.vy = (Math.random() - 0.5) * 2.2;
          p.deflected = true;
          p.color = "#FF4D1A";
        } else if (p.vx < 0 && p.x <= rightWall && p.x >= rightWall - 12 && !p.deflected) {
          p.vx *= -0.7;
          p.vy = (Math.random() - 0.5) * 2.2;
          p.deflected = true;
          p.color = "#FF4D1A";
        }

        ctx.strokeStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - Math.sign(p.vx || 1) * p.len, p.y - p.vy * 4);
        ctx.stroke();
        ctx.globalAlpha = 1;

        if (p.x < -160 || p.x > width + 160 || p.y < -40 || p.y > height + 40) {
          particles[i] = spawnParticle(false);
        }
      }
    };

    resize();
    window.addEventListener("resize", resize);

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.05 },
          )
        : null;
    io?.observe(canvas);

    if (prefersReduced) {
      drawFrame(0);
    } else {
      const loop = (t: number) => {
        if (visible) drawFrame(t);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      window.removeEventListener("resize", resize);
      io?.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="h-[240px] sm:h-[320px] w-full block"
    />
  );
}

function SolutionVisualStage({ kind, logo }: { kind: SolutionCard["visual"]; logo: string }) {
  return (
    <div className="relative h-[260px] sm:h-[320px] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#060608] flex items-center justify-center">
      {/* Subtle orange grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, rgba(255,106,0,0.28) 0%, transparent 65%), radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 18px 18px",
        }}
      />

      {kind === "orb" && (
        <div className="relative grid place-items-center">
          <div className="size-40 sm:size-48 rounded-full bg-gradient-to-br from-[#FF6A00] via-[#FF9A3C] to-[#5C1900] blur-[2px] opacity-90 shadow-[0_0_80px_rgba(255,106,0,0.55)]" />
          <div className="absolute size-24 rounded-full bg-black/75 border border-[#FF6A00]/40 grid place-items-center backdrop-blur-md">
            <img src={logo} alt="" aria-hidden="true" width={48} height={48} className="size-12 object-contain" />
          </div>
        </div>
      )}

      {kind === "tunnel" && (
        <div className="relative grid place-items-center">
          {[220, 172, 128, 86].map((sz, i) => (
            <div
              key={sz}
              style={{ width: sz, height: sz, opacity: 0.25 + i * 0.2 }}
              className="absolute rounded-2xl border border-[#FF6A00]/70"
            />
          ))}
          <div className="relative z-10 size-16 rounded-xl bg-black border border-[#FF6A00]/50 grid place-items-center shadow-[0_0_32px_rgba(255,106,0,0.35)]">
            <img src={logo} alt="" aria-hidden="true" width={36} height={36} className="size-9 object-contain" />
          </div>
        </div>
      )}

      {kind === "racks" && (
        <div className="relative z-10 w-60 space-y-2.5">
          {[
            { name: "kvm-mum-01", load: "32%", status: "ISOLATED" },
            { name: "vds-mum-04", load: "48%", status: "DEDICATED" },
            { name: "rdp-sg-02", load: "21%", status: "PROTECTED" },
          ].map((rack) => (
            <div
              key={rack.name}
              className="flex items-center justify-between rounded-xl border border-white/[0.1] bg-[#0B0B0E]/95 px-3.5 py-2.5 font-mono text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-[#FF6A00]" />
                <span className="text-white font-semibold">{rack.name}</span>
              </div>
              <span className="text-[10px] text-[#FFA726]">{rack.status}</span>
            </div>
          ))}
        </div>
      )}

      {kind === "vault" && (
        <div className="relative z-10 flex flex-col items-center gap-3">
          <div className="size-20 rounded-2xl border border-[#FF6A00]/50 bg-[#140B05] grid place-items-center shadow-[0_0_45px_rgba(255,106,0,0.35)]">
            <img src={logo} alt="" aria-hidden="true" width={44} height={44} className="size-11 object-contain" />
          </div>
          <div className="rounded-full border border-white/10 bg-black/80 px-3.5 py-1 font-mono text-[11px] text-zinc-300">
            SFTP · FTP · Pterodactyl · Smart Mode
          </div>
        </div>
      )}

      {(kind === "mesh" || kind === "nodes") && (
        <div className="relative z-10 flex items-center gap-5">
          <div className="size-14 rounded-2xl border border-white/15 bg-black/90 grid place-items-center font-mono text-[11px] text-zinc-300">
            Edge
          </div>
          <div className="h-0.5 w-12 bg-gradient-to-r from-[#FF6A00] to-[#FFA726]" />
          <div className="size-16 rounded-2xl border border-[#FF6A00]/60 bg-[#160A03] grid place-items-center shadow-[0_0_36px_rgba(255,106,0,0.4)]">
            <img src={logo} alt="" aria-hidden="true" width={36} height={36} className="size-9 object-contain" />
          </div>
          <div className="h-0.5 w-12 bg-gradient-to-r from-[#FFA726] to-emerald-400" />
          <div className="size-14 rounded-2xl border border-emerald-500/35 bg-emerald-950/30 grid place-items-center font-mono text-[11px] text-emerald-300">
            Live
          </div>
        </div>
      )}
    </div>
  );
}

export function SparrowxVanguardLanding({
  onOpenLogin,
  onDirectNav,
}: SparrowxVanguardLandingProps) {
  const visibleSolutions = IAAS_ONLY_REVIEW_MODE
    ? SOLUTIONS.filter((s) => s.id !== "game" && s.id !== "free")
    : SOLUTIONS;

  const [solutionsOpen, setSolutionsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSolutionId, setActiveSolutionId] = useState<string>(visibleSolutions[0]?.id ?? "infra");
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    checkMasterSsoStatus()
      .then((res) => {
        if (!cancelled && res.authenticated && res.user?.email) {
          setSignedInEmail(res.user.email);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activeSolution =
    visibleSolutions.find((s) => s.id === activeSolutionId) ?? visibleSolutions[0]!;

  const handleOpenProduct = (item: SolutionCard) => {
    if (onDirectNav) {
      onDirectNav(item.id);
      return;
    }
    if (typeof window !== "undefined") {
      window.location.href = item.prodUrl;
    }
  };

  return (
    <div className="min-h-dvh bg-[#000000] text-white antialiased selection:bg-[#FF6A00]/30 selection:text-white">
      {/* Floating Centered Dark Glass Pill Navbar */}
      <header className="fixed inset-x-0 top-3 sm:top-4 z-40 px-3 sm:px-6 pointer-events-none">
        <div className="mx-auto max-w-4xl pointer-events-auto">
          <div className="rounded-full border border-white/[0.1] bg-[#0B0B0E]/90 px-3 sm:px-4 py-2 backdrop-blur-xl shadow-[0_16px_50px_rgba(0,0,0,0.75)] flex items-center justify-between gap-3">
            {/* Brand */}
            <a href="#top" className="flex items-center gap-2.5 shrink-0 pl-1">
              <img
                src="/logos/sparrowx-silver.png"
                alt="SparrowX Technologies"
                width={26}
                height={26}
                className="size-6.5 object-contain shrink-0"
              />
              <span className="font-display text-sm font-bold tracking-tight text-white">
                SparrowX
              </span>
            </a>

            {/* Desktop Nav Links */}
            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 text-xs font-medium text-zinc-300">
              <button
                type="button"
                aria-expanded={solutionsOpen}
                onClick={() => setSolutionsOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
              >
                <span>Solutions</span>
                <ChevronDown
                  className={`size-3.5 transition-transform ${solutionsOpen ? "rotate-180 text-[#FF6A00]" : ""}`}
                  aria-hidden="true"
                />
              </button>
              <a href="#showcase" className="rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors">
                Platform
              </a>
              <a href="#compare" className="rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors">
                Compare
              </a>
              <a href="#network" className="rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors">
                Network
              </a>
              <a href="#faq" className="rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors">
                FAQ
              </a>
              <a href="/docs" className="rounded-full px-3 py-1.5 hover:bg-white/[0.06] hover:text-white transition-colors">
                Docs
              </a>
            </nav>

            {/* Right CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#FF6A00] hover:bg-[#FF7D24] px-4 py-1.5 text-xs font-semibold text-black transition-colors cursor-pointer shadow-[0_0_24px_rgba(255,106,0,0.35)]"
              >
                <span>{signedInEmail ? "Client Area" : "Get Started"}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Toggle navigation menu"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="md:hidden size-9 rounded-full border border-white/[0.12] bg-white/[0.04] grid place-items-center text-zinc-200 cursor-pointer"
              >
                {mobileMenuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
              </button>
            </div>
          </div>

          {/* Expandable Solutions Mega-Dropdown */}
          {solutionsOpen && (
            <div className="mt-2 rounded-3xl border border-white/[0.1] bg-[#0B0B0E]/95 p-4 backdrop-blur-2xl shadow-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {visibleSolutions.map((sol) => (
                  <button
                    key={sol.id}
                    type="button"
                    onClick={() => {
                      setSolutionsOpen(false);
                      handleOpenProduct(sol);
                    }}
                    className="group flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] hover:border-[#FF6A00]/45 hover:bg-[#FF6A00]/[0.06] p-3 text-left transition-colors cursor-pointer"
                  >
                    <img
                      src={sol.logo}
                      alt=""
                      aria-hidden="true"
                      width={32}
                      height={32}
                      className="size-8 object-contain shrink-0 mt-0.5"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white group-hover:text-[#FFA726] truncate">
                        {sol.name}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400 truncate mt-0.5">
                        {sol.domain}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mobile Drawer */}
          {mobileMenuOpen && (
            <div className="md:hidden mt-2 rounded-3xl border border-white/[0.1] bg-[#0B0B0E]/98 p-4 space-y-2 backdrop-blur-2xl shadow-2xl">
              {[
                { label: "Platform", href: "#showcase" },
                { label: "Compare", href: "#compare" },
                { label: "Network", href: "#network" },
                { label: "FAQ", href: "#faq" },
                { label: "Documentation", href: "/docs" },
              ].map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-200 hover:bg-white/[0.06]"
                >
                  {link.label}
                </a>
              ))}
              <div className="pt-2 border-t border-white/[0.08] grid grid-cols-2 gap-2">
                {visibleSolutions.slice(0, 4).map((sol) => (
                  <button
                    key={sol.id}
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleOpenProduct(sol);
                    }}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-left text-xs font-semibold text-white"
                  >
                    {sol.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </header>

      <main id="main-content">
        {/* HERO */}
        <section id="top" className="relative pt-28 sm:pt-36 pb-8 px-4 sm:px-6 overflow-hidden">
          <div className="mx-auto max-w-4xl text-center space-y-6">
            <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#FFA726]">
              SparrowX Cloud · India &amp; APAC Infrastructure
            </p>
            <h1 className="font-display text-4xl sm:text-6xl lg:text-[68px] font-bold tracking-[-0.035em] leading-[1.04] text-white">
              Cloud built where{" "}
              <span className="relative inline-block">
                attacks fail
                <svg
                  aria-hidden="true"
                  viewBox="0 0 280 18"
                  fill="none"
                  className="absolute -bottom-2 left-0 w-full h-3.5 text-[#FF6A00]"
                >
                  <path
                    d="M4 11 C78 3, 198 3, 276 9"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M18 15 C96 10, 188 10, 260 14"
                    stroke="#FFA726"
                    strokeWidth="2"
                    strokeLinecap="round"
                    opacity="0.8"
                  />
                </svg>
              </span>
            </h1>

            <p className="mx-auto max-w-2xl text-sm sm:text-base text-zinc-400 leading-relaxed">
              Dedicated VPS, VDS &amp; RDP, Pro &amp; Free Game Hosting, Managed PostgreSQL 16, Git Deploys, and Encrypted NVMe Vaults — controlled from one Master Client Area behind our eBPF/XDP filtration layer.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#FF6A00] hover:bg-[#FF7D24] px-6 py-2.5 text-sm font-semibold text-black shadow-[0_0_32px_rgba(255,106,0,0.4)] transition-colors cursor-pointer"
              >
                <span>{signedInEmail ? "Open Master Control Center" : "Get Protected & Deploy"}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
              <a
                href="#showcase"
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-white hover:bg-zinc-200 px-6 py-2.5 text-sm font-semibold text-black transition-colors"
              >
                <span>Explore Services</span>
              </a>
              {!IAAS_ONLY_REVIEW_MODE && (
                <a
                  href="https://free.sparrowx.net/"
                  className="inline-flex min-h-[46px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:border-[#FF6A00]/50 hover:text-[#FFA726] px-5 py-2.5 text-sm font-semibold text-zinc-200 transition-colors"
                >
                  <span>Free Game Hosting</span>
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {/* Interactive Particle Shield Horizon */}
          <div className="mx-auto max-w-6xl mt-8 sm:mt-10 rounded-3xl border border-white/[0.08] bg-[#050507] overflow-hidden">
            <ShieldHorizonCanvas />
          </div>
        </section>

        {/* REAL OPEN-SOURCE & HARDWARE MARQUEE */}
        <SoftwareStackMarquee />

        {/* TRAFFIC FILTRATION DIAGRAM */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6 py-16 sm:py-24 space-y-10">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
              Edge-to-Origin Filtration
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white">
              Only real traffic reaches your server
            </h2>
            <p className="text-sm text-zinc-400">
              Every packet passes through kernel-level eBPF/XDP scrubbing and WireGuard private tunnels before touching your dedicated hardware.
            </p>
          </div>

          <div className="rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 sm:p-10 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 items-center gap-6 text-center">
              <div className="rounded-2xl border border-rose-500/25 bg-rose-950/15 p-5 space-y-1.5">
                <div className="font-mono text-[11px] uppercase tracking-wider text-rose-300">
                  Inbound Internet
                </div>
                <div className="text-sm font-semibold text-white">Users + Floods + Bots</div>
                <p className="text-xs text-zinc-400">Raw UDP, SYN bursts, L7 scrapers &amp; players</p>
              </div>

              <div className="flex flex-col items-center gap-3">
                <div className="size-20 rounded-2xl border border-[#FF6A00]/60 bg-[#1A0B02] grid place-items-center shadow-[0_0_50px_rgba(255,106,0,0.45)]">
                  <img
                    src="/logos/sparrowx-shield.png"
                    alt="SparrowX Filtration System"
                    width={46}
                    height={46}
                    className="size-11 object-contain"
                  />
                </div>
                <div className="font-mono text-xs font-semibold text-[#FFA726]">
                  SparrowX Filtration · eBPF/XDP
                </div>
              </div>

              <div className="rounded-2xl border border-emerald-500/25 bg-emerald-950/15 p-5 space-y-1.5">
                <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                  Your Origin
                </div>
                <div className="text-sm font-semibold text-white">Clean Verified Sessions</div>
                <p className="text-xs text-zinc-400">Real players &amp; API traffic over hidden IP</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-white/[0.08] pt-6 text-left">
              {[
                { step: "01", title: "Connect to SparrowX Edge", body: "Traffic hits our India/APAC perimeter first — your origin IP stays hidden." },
                { step: "02", title: "We scrub floods at line rate", body: "Malicious packets and automated scrapers are dropped in kernel space." },
                { step: "03", title: "Your server stays steady", body: "Dedicated KVM & game nodes receive clean traffic with consistent 40–70ms routing." },
              ].map((s) => (
                <div key={s.step} className="space-y-1.5">
                  <div className="font-mono text-xs font-bold text-[#FF6A00]">{s.step}</div>
                  <h3 className="text-sm font-semibold text-white">{s.title}</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">{s.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* PRODUCT SHOWCASE WITH PILL SWITCHER */}
        <section id="showcase" className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-20 space-y-8">
          <div className="rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 sm:p-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-6 space-y-5 min-w-0">
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
                  {activeSolution.eyebrow}
                </p>
                <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white">
                  {activeSolution.name}
                </h2>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  {activeSolution.desc}
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeSolution.specs.map((spec) => (
                    <span
                      key={spec}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-zinc-300"
                    >
                      {spec}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handleOpenProduct(activeSolution)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white hover:bg-zinc-200 px-5 py-2 text-xs font-semibold text-black transition-colors cursor-pointer"
                  >
                    <span>{activeSolution.ctaLabel}</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                  <span className="font-mono text-xs text-zinc-500">{activeSolution.domain}</span>
                </div>
              </div>

              <div className="lg:col-span-6">
                <SolutionVisualStage kind={activeSolution.visual} logo={activeSolution.logo} />
              </div>
            </div>
          </div>

          {/* Floating Bottom Pill Switcher */}
          <div className="flex justify-center">
            <div
              role="tablist"
              aria-label="SparrowX services"
              className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-full border border-white/[0.1] bg-[#0B0B0E] p-1.5"
            >
              {visibleSolutions.map((sol) => {
                const active = sol.id === activeSolution.id;
                return (
                  <button
                    key={sol.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveSolutionId(sol.id)}
                    className={`shrink-0 whitespace-nowrap min-h-[38px] rounded-full px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#FF6A00] text-black"
                        : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    }`}
                  >
                    {sol.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* ASYMMETRIC 2x2 FEATURE BENTO GRID */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-20 space-y-8">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
              Always-On Stability
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white">
              Quiet on your side
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 60% Spike Chart */}
            <div className="lg:col-span-7 rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">Traffic spike scrubbed at edge</h3>
                  <p className="text-xs text-zinc-400">Your server workload stays flat while attacks peak outside.</p>
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px]">
                  <span className="inline-flex items-center gap-1.5 text-zinc-300">
                    <span className="size-2 rounded-full bg-white" /> Hitting Edge
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#FFA726]">
                    <span className="size-2 rounded-full bg-[#FF6A00]" /> Reaching You
                  </span>
                </div>
              </div>
              <svg viewBox="0 0 560 150" className="w-full h-36" aria-hidden="true">
                <path
                  d="M0,122 L80,120 L130,115 L175,30 L215,18 L255,62 L295,12 L340,95 L410,118 L560,120"
                  fill="none"
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth="2.2"
                />
                <path
                  d="M0,128 C140,126 280,125 560,126"
                  fill="none"
                  stroke="#FF6A00"
                  strokeWidth="3"
                />
              </svg>
            </div>

            {/* 40% Bot Filter Feed */}
            <div className="lg:col-span-5 rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-white">Real-time flood filter</h3>
                <p className="text-xs text-zinc-400">Bad packets drop before touching your apps.</p>
              </div>
              <div className="space-y-2">
                {BOT_FEED.map((row) => (
                  <div
                    key={row.label}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 font-mono text-xs ${
                      row.blocked
                        ? "border-rose-500/25 bg-rose-950/15 text-rose-200"
                        : "border-white/[0.08] bg-white/[0.02] text-zinc-200"
                    }`}
                  >
                    <span className="truncate">{row.label}</span>
                    {row.blocked ? (
                      <X className="size-3.5 text-[#FF6A00] shrink-0" aria-hidden="true" />
                    ) : (
                      <Check className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* 40% IP Masking */}
            <div className="lg:col-span-5 rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 flex flex-col justify-between space-y-5">
              <div>
                <h3 className="text-base font-semibold text-white">Origin IP stays hidden</h3>
                <p className="text-xs text-zinc-400 mt-1">
                  WireGuard private mesh masks your compute node behind our public edge.
                </p>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between rounded-xl border border-white/[0.1] bg-black px-3.5 py-2.5 font-mono text-xs">
                  <span className="text-zinc-300 truncate">app.sparrowx.net</span>
                  <span className="text-emerald-400 text-[10px]">PUBLIC EDGE</span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#FF6A00]/40 bg-[#170A02] px-3.5 py-2.5 font-mono text-xs">
                  <span className="text-zinc-400 flex items-center gap-1.5">
                    <Lock className="size-3.5 text-[#FF6A00]" aria-hidden="true" />
                    <span>•••.•••.•••.•••</span>
                  </span>
                  <span className="rounded bg-[#FF6A00] px-2 py-0.5 text-[10px] font-bold text-black">
                    HIDDEN
                  </span>
                </div>
              </div>
            </div>

            {/* 60% Live Mitigation Event Card */}
            <div className="lg:col-span-7 rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-white">Automated NOC mitigation</h3>
                <p className="text-xs text-zinc-400">
                  Real-time alerts and automatic mitigation without waking you up at 3 AM.
                </p>
              </div>
              <div className="space-y-2.5 font-mono text-xs">
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 px-4 py-3 text-rose-200 flex items-center justify-between gap-2">
                  <span>SYN + UDP burst detected on India edge</span>
                  <span className="text-[10px] text-rose-300">02:14:02</span>
                </div>
                <div className="rounded-xl border border-[#FF6A00]/40 bg-[#180B03] px-4 py-3 text-[#FFD199] flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <Shield className="size-4 text-[#FF6A00] shrink-0" aria-hidden="true" />
                    <span>eBPF/XDP dropped 48.2k packets/sec · Origin healthy (46ms)</span>
                  </span>
                  <span className="text-[10px] text-[#FFA726]">MITIGATED</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* COMPARISON TABLE */}
        <section id="compare" className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-20 space-y-8">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
              Honest Comparison
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white">
              SparrowX next to the usual hosts
            </h2>
          </div>

          <div className="rounded-3xl border border-white/[0.09] bg-[#0A0A0D] overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08]">
                  <th className="p-4 sm:p-5 font-medium text-zinc-400">Capability</th>
                  <th className="p-4 sm:p-5 font-bold text-black bg-[#FF6A00] text-center">SparrowX</th>
                  <th className="p-4 sm:p-5 font-medium text-zinc-400 text-center">Budget Shared</th>
                  <th className="p-4 sm:p-5 font-medium text-zinc-400 text-center">Big Hyperscalers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {COMPARISON_ROWS.map((row) => {
                  const renderMark = (val: "yes" | "partial" | "no", highlight = false) => {
                    if (val === "yes") {
                      return (
                        <span
                          className={`inline-grid size-6 place-items-center rounded-md ${
                            highlight ? "bg-[#FF6A00] text-black" : "bg-white/10 text-white"
                          }`}
                        >
                          <Check className="size-3.5" aria-hidden="true" />
                        </span>
                      );
                    }
                    if (val === "partial") {
                      return (
                        <span className="inline-grid size-6 place-items-center rounded-md bg-amber-500/15 text-amber-300">
                          <Minus className="size-3.5" aria-hidden="true" />
                        </span>
                      );
                    }
                    return (
                      <span className="inline-grid size-6 place-items-center rounded-md bg-white/[0.04] text-zinc-500">
                        <X className="size-3.5" aria-hidden="true" />
                      </span>
                    );
                  };
                  return (
                    <tr key={row.feature} className="hover:bg-white/[0.02]">
                      <td className="p-4 sm:p-5 text-zinc-200 font-medium">{row.feature}</td>
                      <td className="p-4 sm:p-5 text-center bg-[#FF6A00]/[0.07]">
                        {renderMark(row.sparrowx, true)}
                      </td>
                      <td className="p-4 sm:p-5 text-center">{renderMark(row.budget)}</td>
                      <td className="p-4 sm:p-5 text-center">{renderMark(row.hyperscaler)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* HONEST INDIA & APAC NETWORK */}
        <section id="network" className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-20">
          <div className="rounded-3xl border border-white/[0.09] bg-[#0A0A0D] p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-5">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
                India &amp; APAC Footprint
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Online across India &amp; Singapore
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Real-world latency stays honestly between <strong className="text-white">40–70ms</strong> across India &amp; APAC corridors — no inflated benchmarks, just steady fiber routing and clean DDoS mitigation.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { city: "Mumbai", code: "BOM", ping: "~35ms est." },
                  { city: "New Delhi", code: "DEL", ping: "~45ms est." },
                  { city: "Bengaluru", code: "BLR", ping: "~60ms est." },
                ].map((pop) => (
                  <div
                    key={pop.code}
                    className="rounded-2xl border border-white/[0.08] bg-black p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-white font-bold">{pop.code}</span>
                      <span className="size-2 rounded-full bg-[#FF6A00]" />
                    </div>
                    <div className="text-xs text-zinc-400">{pop.city}</div>
                    <div className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                      {pop.ping}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Clean Dotted Globe Visual */}
            <div className="lg:col-span-6 flex justify-center">
              <div className="relative size-64 sm:size-72 rounded-full border border-[#FF6A00]/25 bg-gradient-to-br from-[#190B03] via-[#070709] to-black grid place-items-center overflow-hidden shadow-[0_0_70px_rgba(255,106,0,0.2)]">
                <div
                  aria-hidden="true"
                  className="absolute inset-0 opacity-45"
                  style={{
                    backgroundImage: "radial-gradient(rgba(255,167,38,0.45) 1.2px, transparent 1.2px)",
                    backgroundSize: "12px 12px",
                  }}
                />
                <svg viewBox="0 0 240 240" className="relative z-10 w-full h-full" aria-hidden="true">
                  <path
                    d="M42 135 Q120 45 195 148"
                    fill="none"
                    stroke="#FF6A00"
                    strokeWidth="2"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M72 92 Q130 155 186 105"
                    fill="none"
                    stroke="#FFA726"
                    strokeWidth="1.5"
                    opacity="0.7"
                  />
                  <circle cx="96" cy="118" r="6" fill="#FF6A00" />
                  <circle cx="158" cy="134" r="6" fill="#FFA726" />
                  <circle cx="118" cy="86" r="4" fill="#FFFFFF" />
                </svg>
                <div className="absolute bottom-5 flex items-center gap-2 font-mono text-[10px]">
                  <span className="rounded-full bg-[#FF6A00] px-2.5 py-0.5 font-bold text-black">
                    India (Mumbai)
                  </span>
                  <span className="rounded-full border border-white/15 bg-black/80 px-2.5 py-0.5 text-zinc-200">
                    Singapore (APAC)
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SPLIT FAQ */}
        <section id="faq" className="mx-auto max-w-6xl px-4 sm:px-6 py-12 sm:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FFA726]">
                FAQ
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Before you switch
              </h2>
              <p className="text-sm text-zinc-400">
                Straight answers about dedicated resources, billing, and how SparrowX manages both paid and free infrastructure.
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs font-semibold">
                <a href="/contact" className="text-white underline underline-offset-4 hover:text-[#FFA726]">
                  Contact support
                </a>
                <a
                  href={DISCORD_SUPPORT_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-300 underline underline-offset-4 hover:text-white"
                >
                  Join Discord
                </a>
              </div>
            </div>

            <div className="lg:col-span-8 space-y-3">
              {MASTER_FAQ_ITEMS.slice(0, 5).map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div
                    key={item.question}
                    className="rounded-2xl border border-white/[0.09] bg-[#0A0A0D] overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="w-full flex items-center justify-between gap-4 p-5 text-left cursor-pointer"
                    >
                      <span className="text-sm font-semibold text-white">{item.question}</span>
                      <span
                        className={`size-8 rounded-full grid place-items-center shrink-0 transition-colors ${
                          isOpen
                            ? "bg-[#FF6A00] text-black"
                            : "border border-white/15 bg-white/[0.04] text-zinc-300"
                        }`}
                      >
                        {isOpen ? <X className="size-4" /> : <Plus className="size-4" />}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-5 text-xs sm:text-sm text-zinc-400 leading-relaxed border-t border-white/[0.06] pt-3.5">
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* BOLD CLOSING ORANGE CTA BANNER */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-6 pb-16">
          <div
            className="relative overflow-hidden rounded-3xl bg-[#FF6A00] p-8 sm:p-14 text-center text-black space-y-6"
            style={{
              backgroundImage:
                "linear-gradient(135deg, #FF6A00 0%, #FF8C1A 100%), radial-gradient(rgba(0,0,0,0.14) 1px, transparent 1px)",
              backgroundSize: "100% 100%, 14px 14px",
            }}
          >
            <h2 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-black">
              Put SparrowX in front of it
            </h2>
            <p className="mx-auto max-w-xl text-sm sm:text-base font-medium text-black/80">
              Manage VPS, VDS, Pro &amp; Free Game Hosting, Cloud DB, Deploy PaaS, and Drop Vault from one Master Control Center.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-black hover:bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                <span>Open Control Center</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
              <a
                href={buildWhatsAppSupportUrl("Hi SparrowX, I want to talk about dedicated servers & game hosting.")}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-white hover:bg-zinc-100 px-6 py-2.5 text-sm font-semibold text-black transition-colors"
              >
                <span>Talk to us</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* DARK FOOTER WITH OVERSIZED DOT-MATRIX WORDMARK */}
      <footer className="border-t border-white/[0.08] bg-[#040406] pt-14 pb-10 px-4 sm:px-6 overflow-hidden">
        <div className="mx-auto max-w-6xl space-y-12">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-8 text-xs">
            <div className="col-span-2 sm:col-span-4 lg:col-span-2 space-y-4">
              <div className="flex items-center gap-2.5">
                <img
                  src="/logos/sparrowx-silver.png"
                  alt="SparrowX Technologies"
                  width={28}
                  height={28}
                  className="size-7 object-contain"
                />
                <span className="font-display text-base font-bold text-white">SparrowX</span>
              </div>
              <p className="text-zinc-400 max-w-xs leading-relaxed">
                Dedicated cloud compute, game hosting, managed databases, and edge defense built in India for APAC teams.
              </p>
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-black transition-colors"
              >
                <span>Join our Discord</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="space-y-2.5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">Platforms</div>
              <ul className="space-y-2 text-zinc-300">
                <li><a href="https://infra.sparrowx.net" className="hover:text-white">Cloud Infra</a></li>
                <li><a href="https://game.sparrowx.net" className="hover:text-white">Game Pro</a></li>
                <li><a href="https://free.sparrowx.net" className="hover:text-white">Free Hosting</a></li>
                <li><a href="https://db.sparrowx.net" className="hover:text-white">Cloud DB</a></li>
                <li><a href="https://file.sparrowx.net" className="hover:text-white">Drop Vault</a></li>
                <li><a href="https://deploy.sparrowx.net" className="hover:text-white">Deploy PaaS</a></li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">Resources</div>
              <ul className="space-y-2 text-zinc-300">
                <li><a href="/docs" className="hover:text-white">Documentation</a></li>
                <li><a href="/guides" className="hover:text-white">Engineering Guides</a></li>
                <li><a href="/security" className="hover:text-white">Security</a></li>
                <li><a href="/story" className="hover:text-white">Our Story</a></li>
                <li><a href="/contact" className="hover:text-white">Contact</a></li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">Legal</div>
              <ul className="space-y-2 text-zinc-300">
                <li><a href="/terms" className="hover:text-white">Terms of Service</a></li>
                <li><a href="/privacy" className="hover:text-white">Privacy Policy</a></li>
                <li><a href="/refund" className="hover:text-white">Refund Policy</a></li>
              </ul>
            </div>
          </div>

          {/* Oversized Dot-Matrix SPARROWX Wordmark */}
          <div className="border-t border-white/[0.08] pt-8 text-center select-none overflow-hidden">
            <div
              aria-hidden="true"
              className="font-display font-black tracking-[-0.04em] leading-none text-[14vw] sm:text-[11vw] lg:text-[132px] text-transparent bg-clip-text"
              style={{
                backgroundImage:
                  "radial-gradient(circle, #FF6A00 1.8px, transparent 1.9px)",
                backgroundSize: "5px 5px",
              }}
            >
              SPARROWX
            </div>
            <p className="mt-4 font-mono text-[11px] text-zinc-500">
              © 2027 SparrowX Technologies. All rights reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
