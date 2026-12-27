import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { checkMasterSsoStatus } from "@/lib/developer-connection";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Database,
  Lock,
  Menu,
  Play,
  RefreshCw,
  Search,
  Shield,
  Terminal,
  User,
  X,
} from "lucide-react";
import { ContactSection } from "./landing/ContactSection";
import { MASTER_FAQ_ITEMS, SPARROWX_INSTAGRAM_URL } from "@/lib/seo-profiles";
import { SparrowxAmbientBackdrop } from "./landing/SparrowxAmbientBackdrop";
import { SoftwareStackMarquee } from "./landing/SoftwareStackMarquee";
import {
  DotGridMiniIcon,
  DotMatrixSparrowBackdrop,
  DotMatrixTelemetryBoard,
  DotMatrixWash,
  HalftoneHorizonArc,
  IsolationSchematicArt,
  type DotAccentTone,
} from "./landing/DotMatrixArt";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type AppUser } from "@/lib/supabase";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/lib/advanced-features";
import {
  clearMasterSsoSession,
  DEVELOPER_CONNECTION_EVENT,
  ensureDeveloperConnection,
  getCachedDeveloperConnection,
  getNetsecSsoUrl,
  type DeveloperDbConnectionInfo,
} from "@/lib/developer-connection";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { buildWhatsAppSupportUrl, DISCORD_SUPPORT_URL } from "@/lib/whatsapp-support";
import { RowieEmoji, RowieMascot3D } from "@/components/mascot/RowieMascot3D";
import { openRowieSupportAssistant } from "@/components/mascot/RowieSupportAssistant";
import { SparrowxWalletPill } from "@/components/SparrowxWalletPill";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";
import { useDashboardTheme } from "@/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

interface SparrowxMasterLandingProps {
  onOpenLogin: () => void;
  onDirectNav?: (destination: string) => void;
  onUserAuthenticated?: (user: AppUser) => void;
}

type PlatformCategory = "all" | "infrastructure" | "security" | "ai-utilities";

interface PlatformEntry {
  id: string;
  name: string;
  shortName: string;
  domain: string;
  prodUrl: string;
  desc: string;
  badge: string;
  category: Exclude<PlatformCategory, "all">;
  logo: string;
  isNetsec?: boolean;
}

const SPARROWX_PLATFORMS: PlatformEntry[] = [
  {
    id: "infra",
    name: "SparrowX Cloud Infra",
    shortName: "Cloud Infra",
    domain: "infra.sparrowx.net",
    prodUrl: "https://infra.sparrowx.net",
    desc: "Bare metal, dedicated nodes, and NVMe KVM VPS in India.",
    badge: "BARE METAL",
    category: "infrastructure",
    logo: "/logos/sparrowx-silver.png",
  },
  {
    id: "deploy",
    name: "SparrowX Deploy",
    shortName: "Deploy PaaS",
    domain: "deploy.sparrowx.net",
    prodUrl: "https://deploy.sparrowx.net",
    desc: "Git-to-Edge deploys with instant SSL.",
    badge: "GIT PAAS",
    category: "infrastructure",
    logo: "/logos/sparrowx-network.png",
  },
  {
    id: "db",
    name: "SparrowX Cloud DB",
    shortName: "Cloud DB",
    domain: "db.sparrowx.net",
    prodUrl: "https://db.sparrowx.net",
    desc: "Managed PostgreSQL 16 + pgvector with zero egress shocks.",
    badge: "POSTGRES 16",
    category: "infrastructure",
    logo: "/logos/sparrowx-db.png",
  },
  {
    id: "game",
    name: "SparrowX Game Hosting",
    shortName: "Game Hosting",
    domain: "game.sparrowx.net",
    prodUrl: "https://sparrowx.net/game",
    desc: "High-clock India nodes for FiveM, Minecraft, SA-MP, and bots.",
    badge: "LOW PING",
    category: "infrastructure",
    logo: "/logos/sparrowx-main.png",
  },
  {
    id: "netsec",
    name: "SparrowX NetSec Guard",
    shortName: "NetSec Guard",
    domain: "netsec.sparrowx.net",
    prodUrl: "https://netsec.sparrowx.net",
    desc: "Linux firewall agent, WireGuard tunnels, and real-time IP threat radar.",
    badge: "WIREGUARD",
    category: "security",
    logo: "/logos/sparrowx-netsec-3d.png",
    isNetsec: true,
  },
  {
    id: "api",
    name: "SparrowX API Gateway",
    shortName: "API Gateway",
    domain: "api.sparrowx.net",
    prodUrl: "https://api.sparrowx.net",
    desc: "Instant PostgREST endpoints with scoped API keys.",
    badge: "REST + SDKS",
    category: "ai-utilities",
    logo: "/logos/sparrowx-network.png",
  },
  {
    id: "file",
    name: "SparrowX Drop",
    shortName: "Drop Vault",
    domain: "file.sparrowx.net",
    prodUrl: "https://file.sparrowx.net",
    desc: "Private expiring file drops and a 10 GB saved vault.",
    badge: "FREE",
    category: "ai-utilities",
    logo: "/logos/sparrowx-drop.png",
  },
];

const CHAPTERS: Array<{ id: string; label: string; tone: DotAccentTone; dotClass: string }> = [
  { id: "chapter-isolation", label: "Isolation", tone: "violet", dotClass: "bg-white" },
  { id: "chapter-security", label: "Security", tone: "emerald", dotClass: "bg-white" },
  { id: "chapter-deploy", label: "Deploy & APIs", tone: "blue", dotClass: "bg-white" },
  { id: "chapter-workloads", label: "Every workload", tone: "amber", dotClass: "bg-white" },
  { id: "story", label: "About", tone: "rose", dotClass: "bg-white" },
];

const CODE_SNIPPETS = [
  {
    id: "deploy",
    filename: "sparrowx.deploy.ts",
    pathHint: "apps/api/sparrowx.deploy.ts",
    lines: [
      { ln: 1, code: `import { defineDeployment } from '@sparrowx/deploy';`, tone: "text-sky-300" },
      { ln: 2, code: `import { attachDatabase } from '@sparrowx/db';`, tone: "text-sky-300" },
      { ln: 3, code: ``, tone: "text-zinc-500" },
      { ln: 4, code: `export default defineDeployment({`, tone: "text-zinc-100" },
      { ln: 5, code: `  project: 'checkout-edge-in',`, tone: "text-emerald-300" },
      { ln: 6, code: `  region: 'bom-in',`, tone: "text-emerald-300" },
      { ln: 7, code: `  runtime: 'railpack-zero-config',`, tone: "text-amber-200" },
      { ln: 8, code: `  compute: { vcpu: 2, ramGb: 4, nvmeGb: 40 },`, tone: "text-zinc-300" },
      { ln: 9, code: `  shield: { xdpDdos: true, wafMode: 'strict' },`, tone: "text-violet-300" },
      { ln: 10, code: `  database: attachDatabase('pg16-mumbai-primary'),`, tone: "text-sky-300" },
      { ln: 11, code: `});`, tone: "text-zinc-100" },
    ],
  },
  {
    id: "postgres",
    filename: "pgvector.sql",
    pathHint: "db/migrations/004_agent_memory.sql",
    lines: [
      { ln: 1, code: `CREATE EXTENSION IF NOT EXISTS vector;`, tone: "text-sky-300" },
      { ln: 2, code: ``, tone: "text-zinc-500" },
      { ln: 3, code: `CREATE TABLE agent_embeddings (`, tone: "text-zinc-100" },
      { ln: 4, code: `  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),`, tone: "text-zinc-300" },
      { ln: 5, code: `  tenant_id   text NOT NULL,`, tone: "text-emerald-300" },
      { ln: 6, code: `  chunk       text NOT NULL,`, tone: "text-zinc-300" },
      { ln: 7, code: `  embedding   vector(1536) NOT NULL,`, tone: "text-violet-300" },
      { ln: 8, code: `  created_at  timestamptz DEFAULT now()`, tone: "text-zinc-400" },
      { ln: 9, code: `);`, tone: "text-zinc-100" },
      { ln: 10, code: ``, tone: "text-zinc-500" },
      { ln: 11, code: `CREATE INDEX ON agent_embeddings USING hnsw (embedding vector_cosine_ops);`, tone: "text-amber-200" },
    ],
  },
  {
    id: "shield",
    filename: "shield.policy.json",
    pathHint: "edge/netsec.policy.json",
    lines: [
      { ln: 1, code: `{`, tone: "text-zinc-300" },
      { ln: 2, code: `  "zone": "api.yourdomain.in",`, tone: "text-emerald-300" },
      { ln: 3, code: `  "edgePop": ["BOM", "MAA", "SIN"],`, tone: "text-sky-300" },
      { ln: 4, code: `  "originCloaking": "wireguard-mesh",`, tone: "text-violet-300" },
      { ln: 5, code: `  "rateLimit": { "rpm": 1200, "burst": 180 },`, tone: "text-amber-200" },
      { ln: 6, code: `  "aiGuardrails": {`, tone: "text-zinc-200" },
      { ln: 7, code: `    "blockPromptInjection": true,`, tone: "text-emerald-300" },
      { ln: 8, code: `    "redactIndianPii": ["PAN", "AADHAAR", "UPI"]`, tone: "text-emerald-300" },
      { ln: 9, code: `  },`, tone: "text-zinc-200" },
      { ln: 10, code: `  "autoSsl": "letsencrypt-tls13"`, tone: "text-sky-300" },
      { ln: 11, code: `}`, tone: "text-zinc-300" },
    ],
  },
] as const;

const WORKLOAD_CONSOLES = [
  {
    id: "paas",
    label: "Deploy PaaS",
    instance: "storefront-bom · Railpack",
    metrics: "cpu 12%   mem 412 MB   ssl TLS 1.3",
    logs: [
      "[09:42:01] Cloning github.com/acme-in/storefront@4f8a21c",
      "[09:42:04] Railpack detected TanStack Start + Node 22",
      "[09:42:14] Built immutable OCI layer in 9.8s (cache hit)",
      "[09:42:16] Healthcheck /api/health -> 200 OK (6ms)",
      "[09:42:17] Edge SSL live -> https://storefront.deploy.sparrowx.net",
      "[09:42:18] NetSec Shield attached (0% egress overhead)",
    ],
  },
  {
    id: "db",
    label: "PostgreSQL 16",
    instance: "pg-mumbai-01 · pgvector 0.8",
    metrics: "cpu 9%    mem 1.4 GB   iops 18.2k",
    logs: [
      "[09:41:12] pgBouncer transaction pool ready (max 400 conns)",
      "[09:41:14] WAL streaming standby synced -> 0.3ms lag",
      "[09:41:28] HNSW cosine query (1.2M vectors) -> 4.1ms",
      "[09:41:45] Encrypted NVMe snapshot uploaded to vault",
      "[09:42:02] TLS 1.3 SCRAM-SHA-256 connection verified",
      "[09:42:15] Zero slow queries in last 60m window",
    ],
  },
  {
    id: "game",
    label: "Game Server",
    instance: "mumbai-rp-01 · Paper / FiveM",
    metrics: "cpu 18%   mem 3.2 GB   players 64 / 128",
    logs: [
      "[09:40:01] Starting high-frequency dedicated container",
      "[09:40:03] Loading map & voice resources (NVMe Gen4)",
      "[09:40:06] Done (2.84s)! Tickrate locked at 20.0 TPS",
      "[09:40:14] Player connected via Mumbai edge (9ms RTT)",
      "[09:40:31] XDP scrubbed 42.8k UDP flood pps seamlessly",
      "[09:41:00] Zero packet loss · auto-backup checkpoint saved",
    ],
  },
] as const;

const SECURITY_HOPS = [
  {
    hop: "Edge WAF & XDP",
    endpoint: "netsec.sparrowx.net",
    latency: "0.4 ms",
    checks: ["eBPF/XDP L3/L4 clean", "OWASP CRS verified", "bot score 0.02"],
    note: "request scrubbed in 0.4ms",
    detail: "Kernel-level XDP drops malformed SYN/UDP floods before packets reach user-space sockets.",
  },
  {
    hop: "WireGuard Mesh",
    endpoint: "wg0://edge-core:51820",
    latency: "1.1 ms",
    checks: ["Curve25519 key", "HMAC-SHA256 SSO", "origin cloaked"],
    note: "encrypted frame accepted",
    detail: "Mutual WireGuard Curve25519 tunnel keeps origin server IPs completely hidden from public scanners.",
  },
  {
    hop: "Isolated Runtime",
    endpoint: "tenant-prod-01",
    latency: "2.3 ms",
    checks: ["unprivileged uid", "read-only rootfs", "no-new-privileges"],
    note: "200 OK · isolated execution",
    detail: "Strict Linux cgroups v2 and read-only container roots keep every customer workspace sealed.",
  },
] as const;

const WORKLOAD_LINKS: Record<(typeof WORKLOAD_CONSOLES)[number]["id"], { targetId: string; url: string; cta: string }> = {
  paas: { targetId: "deploy", url: "https://deploy.sparrowx.net", cta: "Open Deploy PaaS" },
  db: { targetId: "db", url: "https://db.sparrowx.net", cta: "Open Cloud DB" },
  game: { targetId: "game", url: "https://sparrowx.net/game", cta: "Open Game Hosting" },
};

const ZONE_MATRIX_NODES = [
  { name: "Singapore · SIN", latency: "18ms", status: "Active · APAC Hub" },
  { name: "Sydney · SYD", latency: "22ms", status: "Active · Oceania Hub" },
  { name: "Mumbai · BOM", latency: "8ms", status: "Active · India West" },
  { name: "Chennai · MAA", latency: "4ms", status: "Active · India South" },
] as const;

// -----------------------------------------------------------------------------
// Workspace Sign In Modal (Passwordless Google & GitHub Master SSO)
// -----------------------------------------------------------------------------
function OperatorLoginDialog({
  open,
  onOpenChange,
  externalAuthError,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (user: AppUser) => void;
  externalAuthError?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[#0A0A0A]/95 backdrop-blur-xl border border-white/10 text-white w-[calc(100vw-1.5rem)] max-w-[440px] max-h-[90dvh] overflow-y-auto p-0 gap-0 rounded-xl font-sans shadow-[0_24px_80px_rgba(0,0,0,0.92)]">
        <div className="h-px w-full bg-gradient-to-r from-transparent via-white/25 to-transparent" />

        <DialogHeader className="relative px-6 pt-6 pb-4 pr-12 text-left space-y-2.5">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-lg grid place-items-center shrink-0 border bg-white/[0.04] border-white/[0.1] text-zinc-200">
              <Lock className="size-4" aria-hidden="true" />
            </div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              sparrowx.net · Master SSO
            </span>
          </div>

          <div className="space-y-1">
            <DialogTitle className="text-xl font-bold text-white tracking-tight font-display">
              Sign In to SparrowX
            </DialogTitle>
            <DialogDescription className="text-[13px] text-zinc-400 leading-relaxed font-sans">
              One passwordless sign-in for every SparrowX platform and your Coins wallet.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-6 pb-6 space-y-4">
          {externalAuthError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 leading-relaxed"
            >
              {externalAuthError}
            </div>
          )}
          <a
            href="/login"
            className="w-full min-h-[44px] rounded-lg bg-white hover:bg-zinc-200 text-[#06070A] inline-flex items-center justify-center gap-2 text-sm font-semibold transition-colors"
          >
            <Lock className="size-4" aria-hidden="true" />
            <span>Sign In with Email</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </a>
          <p className="text-[11px] text-center text-zinc-500 leading-relaxed">
            Your workspace, PostgreSQL database, and wallet provision on first sign-in.
          </p>
        </div>

        <div className="bg-[#050505] border-t border-white/[0.08] px-6 py-3.5 flex items-center justify-between text-xs text-zinc-400">
          <div className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            <span className="text-zinc-300 font-mono text-[11px]">Google &amp; GitHub SSO</span>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="text-zinc-300 hover:text-white font-medium transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// -----------------------------------------------------------------------------
// Flagship Master Company Portal (sparrowx.net)
// Architectural Obsidian Carbon + Crisp 1px Structural Grid + Dot-Matrix Art
// -----------------------------------------------------------------------------
export function SparrowxMasterLanding({
  onOpenLogin,
  onUserAuthenticated,
}: SparrowxMasterLandingProps) {
  const uid = useId();
  const { resolvedTheme } = useDashboardTheme(true);
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [oauthAuthError, setOauthAuthError] = useState("");
  const [platformsPanelOpen, setPlatformsPanelOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeChapter, setActiveChapter] = useState<string>("chapter-isolation");
  const [activeCodeTab, setActiveCodeTab] = useState<(typeof CODE_SNIPPETS)[number]["id"]>("deploy");
  const [activeWorkloadTab, setActiveWorkloadTab] =
    useState<(typeof WORKLOAD_CONSOLES)[number]["id"]>("paas");
  const [platformSearch, setPlatformSearch] = useState("");
  const [platformCategory, setPlatformCategory] = useState<PlatformCategory>("all");

  const [sessionUser, setSessionUser] = useState<AppUser | null>(null);
  const [devConnection, setDevConnection] = useState<DeveloperDbConnectionInfo | null>(null);
  const [connectingDb, setConnectingDb] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  const [ambientChapter, setAmbientChapter] = useState<string>("hero");
  const [selectedSecurityHop, setSelectedSecurityHop] = useState<number>(0);
  const [replayingTrace, setReplayingTrace] = useState<boolean>(false);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [deploySimStep, setDeploySimStep] = useState<number>(3);
  const [extraWorkloadLog, setExtraWorkloadLog] = useState<Record<string, string>>({});
  const [hoveredZoneIdx, setHoveredZoneIdx] = useState<number | null>(null);

  const landingRootRef = useRef<HTMLDivElement | null>(null);
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const scrollProgressRef = useRef<HTMLDivElement | null>(null);
  const platformsNavRef = useRef<HTMLDivElement | null>(null);
  const codeTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const workloadTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onUserAuthenticatedRef = useRef(onUserAuthenticated);
  onUserAuthenticatedRef.current = onUserAuthenticated;

  const handleCardPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(0)}px`);
    e.currentTarget.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(0)}px`);
  };

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = heroSectionRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--hx", `${(e.clientX - rect.left).toFixed(0)}px`);
    el.style.setProperty("--hy", `${(e.clientY - rect.top).toFixed(0)}px`);
  };

  const handleReplaySecurityTrace = () => {
    if (replayingTrace) return;
    setReplayingTrace(true);
    setSelectedSecurityHop(0);
    setTimeout(() => setSelectedSecurityHop(1), 420);
    setTimeout(() => setSelectedSecurityHop(2), 860);
    setTimeout(() => setReplayingTrace(false), 1400);
  };

  const handleCopyCodeSnippet = async (snippetId: string) => {
    const found = CODE_SNIPPETS.find((s) => s.id === snippetId);
    if (!found || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(found.lines.map((l) => l.code).join("\n"));
      setCopiedCodeId(snippetId);
      setTimeout(() => setCopiedCodeId((prev) => (prev === snippetId ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in non-secure context
    }
  };

  const handleRunDeploySim = () => {
    setDeploySimStep(0);
    setTimeout(() => setDeploySimStep(1), 450);
    setTimeout(() => setDeploySimStep(2), 950);
    setTimeout(() => setDeploySimStep(3), 1500);
  };

  const handleEmitWorkloadEvent = (workloadId: (typeof WORKLOAD_CONSOLES)[number]["id"]) => {
    const ts = new Date().toTimeString().slice(0, 8);
    const eventByTab: Record<(typeof WORKLOAD_CONSOLES)[number]["id"], string> = {
      paas: `[${ts}] Zero-downtime edge swap complete · 200 OK (5ms)`,
      db: `[${ts}] Snapshot verified · pgvector index hit 99.8%`,
      game: `[${ts}] Tick health 20.0 TPS · Singapore & Sydney relay clean`,
    };
    setExtraWorkloadLog((prev) => ({ ...prev, [workloadId]: eventByTab[workloadId] }));
  };

  // Surface OAuth callback/configuration errors (?auth_error=...) inside the Sign In modal
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const errMsg = url.searchParams.get("auth_error")?.trim();
    if (errMsg) {
      setOauthAuthError(errMsg);
      setOperatorModalOpen(true);
      url.searchParams.delete("auth_error");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, []);

  // Hydrate authenticated session on client mount and revalidate against HttpOnly Master SSO
  useEffect(() => {
    const verified = verifySessionToken();
    if (verified) {
      const hydrated: AppUser = {
        id: verified.sub,
        email: verified.email,
        fullName: verified.fullName || verified.email.split("@")[0] || "Operator",
        password: "",
        admin: verified.role === "admin" ? "yes" : "no",
        tenantId: verified.tenantId,
      };
      setSessionUser(hydrated);
      const cached = getCachedDeveloperConnection(verified.tenantId, verified.email);
      if (cached) setDevConnection(cached);
      if (onUserAuthenticatedRef.current) {
        onUserAuthenticatedRef.current(hydrated);
      }
    }
    let active = true;
    void checkMasterSsoStatus().then((status) => {
      if (!active) return;
      if (status.status === "authenticated") {
        const ssoUser = status.user;
        issueSignedSessionToken({
          id: ssoUser.id,
          email: ssoUser.email,
          fullName: ssoUser.fullName,
          role: ssoUser.role,
          tenantId: ssoUser.tenantId,
        });
        const hydrated: AppUser = {
          id: ssoUser.id,
          email: ssoUser.email,
          fullName: ssoUser.fullName,
          password: "",
          admin: ssoUser.role === "admin" ? "yes" : "no",
          tenantId: ssoUser.tenantId,
        };
        setSessionUser(hydrated);
        if (onUserAuthenticatedRef.current) {
          onUserAuthenticatedRef.current(hydrated);
        }
      } else if (status.status === "unauthenticated") {
        clearSessionToken();
        setSessionUser(null);
        setDevConnection(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!sessionUser) {
      setDevConnection(null);
      return;
    }
    let active = true;
    setConnectingDb(true);
    void ensureDeveloperConnection({
      id: sessionUser.id,
      email: sessionUser.email,
      fullName: sessionUser.fullName,
      tenantId: sessionUser.tenantId,
    }).then((info) => {
      if (!active) return;
      if (info) setDevConnection(info);
      setConnectingDb(false);
    });

    const onUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<DeveloperDbConnectionInfo | null>).detail;
      if (detail) setDevConnection(detail);
    };
    window.addEventListener(DEVELOPER_CONNECTION_EVENT, onUpdate);
    return () => {
      active = false;
      window.removeEventListener(DEVELOPER_CONNECTION_EVENT, onUpdate);
    };
  }, [sessionUser]);

  // Dismiss desktop Platforms disclosure on Escape or outside pointer press
  useEffect(() => {
    if (!platformsPanelOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlatformsPanelOpen(false);
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (
        platformsNavRef.current &&
        e.target instanceof Node &&
        !platformsNavRef.current.contains(e.target)
      ) {
        setPlatformsPanelOpen(false);
      }
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [platformsPanelOpen]);

  // Scroll-spy for the sticky 5-chapter rail + ambient backdrop accent hue
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (entry.target.id === "status") {
              setAmbientChapter("hero");
            } else {
              setActiveChapter(entry.target.id);
              setAmbientChapter(entry.target.id);
            }
          }
        }
      },
      { rootMargin: "-30% 0px -52% 0px" },
    );
    const heroEl = document.getElementById("status");
    if (heroEl) observer.observe(heroEl);
    CHAPTERS.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  // Progressive fallback for browsers lacking CSS Scroll-Driven Animations
  // (modern-web-guidance `scroll-progress-indicator` & `scroll-entry-exit-effects`)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasCssSupports =
      typeof CSS !== "undefined" && typeof CSS.supports === "function";

    // 1. Scroll progress indicator fallback (only when native `animation-timeline: scroll()` is unsupported)
    const supportsScrollTimeline =
      hasCssSupports && CSS.supports("animation-timeline", "scroll()");
    let cleanupScrollProgress: (() => void) | undefined;
    if (!supportsScrollTimeline && !reduced && scrollProgressRef.current) {
      const bar = scrollProgressRef.current;
      let rafId = 0;
      let maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const updateBar = () => {
        rafId = 0;
        const pct = maxScroll > 0 ? Math.max(0, Math.min(1, window.scrollY / maxScroll)) : 0;
        bar.style.transform = `scaleX(${pct.toFixed(4)})`;
      };
      const scheduleBar = () => {
        if (!rafId) rafId = window.requestAnimationFrame(updateBar);
      };
      const onResize = () => {
        maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        scheduleBar();
      };
      updateBar();
      window.addEventListener("scroll", scheduleBar, { passive: true });
      window.addEventListener("resize", onResize, { passive: true });
      cleanupScrollProgress = () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        window.removeEventListener("scroll", scheduleBar);
        window.removeEventListener("resize", onResize);
      };
    }

    // 2. Entry reveal fallback (only when native `view()` + `animation-range: entry` is unsupported)
    const supportsViewTimeline =
      hasCssSupports && CSS.supports("(animation-timeline: view()) and (animation-range: entry)");
    let cleanupRevealObserver: (() => void) | undefined;
    const root = landingRootRef.current;
    if (root) {
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>(".spx-scroll-reveal, .spx-scroll-reveal-visual"),
      );
      if (reduced || supportsViewTimeline || typeof IntersectionObserver === "undefined") {
        nodes.forEach((el) => {
          el.classList.remove("spx-io-pending");
          el.classList.remove("spx-io-visible");
        });
      } else {
        const revealObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                entry.target.classList.remove("spx-io-pending");
                entry.target.classList.add("spx-io-visible");
                revealObserver.unobserve(entry.target);
              }
            }
          },
          { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
        );
        nodes.forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.top > window.innerHeight * 0.92) {
            el.classList.add("spx-io-pending");
            revealObserver.observe(el);
          }
        });
        cleanupRevealObserver = () => revealObserver.disconnect();
      }
    }

    return () => {
      cleanupScrollProgress?.();
      cleanupRevealObserver?.();
    };
  }, []);

  const directRoutes: Record<string, string> = {
    db: "/db",
    file: "/drop",
    drop: "/drop",
    api: "/gateway",
    game: "/game",
    infra: "/infra",
    deploy: "/deploy",
  };

  const resolveServiceHref = (targetId: string, url: string) => {
    if (typeof window !== "undefined") {
      const host = window.location.hostname.toLowerCase();
      if (host === "localhost" || host === "127.0.0.1") {
        const directPath = directRoutes[targetId];
        if (directPath) return directPath;
      }
    }
    return url;
  };

  const getPlatformHref = (svc: PlatformEntry) =>
    svc.isNetsec
      ? getNetsecSsoUrl({ autoSso: Boolean(sessionUser) })
      : resolveServiceHref(svc.id, svc.prodUrl);

  const handleLaunch = (targetId: string, url: string, _param?: string) => {
    if (typeof window === "undefined") return;
    window.location.href = resolveServiceHref(targetId, url);
  };

  const handleLandingSignOut = async () => {
    clearSessionToken();
    setDevConnection(null);
    setSessionUser(null);
    await clearMasterSsoSession();
  };

  const handleCopyDbUri = async () => {
    const uri =
      devConnection?.connectionString ||
      (devConnection
        ? `postgresql://${devConnection.dbUser}@${devConnection.dbHost}:${devConnection.dbPort}/${devConnection.dbName}`
        : "");
    if (!uri || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // Clipboard blocked in non-secure context
    }
  };

  const openConsoleOrSignIn = () => {
    if (sessionUser) {
      onOpenLogin();
    } else {
      setOperatorModalOpen(true);
    }
  };

  const visiblePlatforms = useMemo(
    () =>
      IAAS_ONLY_REVIEW_MODE
        ? SPARROWX_PLATFORMS.filter((item) => item.id !== "game" && item.id !== "infra")
        : SPARROWX_PLATFORMS,
    [],
  );

  const visibleWorkloadConsoles = useMemo(
    () =>
      IAAS_ONLY_REVIEW_MODE
        ? WORKLOAD_CONSOLES.filter((item) => item.id !== "game")
        : WORKLOAD_CONSOLES,
    [],
  );

  // Filtered platforms for the interactive Bento Hub directory
  const filteredPlatforms = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return visiblePlatforms.filter((item) => {
      if (platformCategory !== "all" && item.category !== platformCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.domain.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.badge.toLowerCase().includes(q)
      );
    });
  }, [platformCategory, platformSearch, visiblePlatforms]);

  const categoryCounts = useMemo(
    () => ({
      all: visiblePlatforms.length,
      infrastructure: visiblePlatforms.filter((i) => i.category === "infrastructure").length,
      security: visiblePlatforms.filter((i) => i.category === "security").length,
      "ai-utilities": visiblePlatforms.filter((i) => i.category === "ai-utilities").length,
    }),
    [visiblePlatforms],
  );

  // Selection-follows-focus keyboard handler for WAI-ARIA tablists
  const handleTabKeyDown = <T extends string>(
    e: React.KeyboardEvent,
    items: readonly { id: T }[],
    currentId: T,
    onSelect: (id: T) => void,
    refs: React.MutableRefObject<Array<HTMLButtonElement | null>>,
  ) => {
    const idx = items.findIndex((item) => item.id === currentId);
    if (idx === -1) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % items.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + items.length) % items.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const target = items[nextIdx];
      if (target) {
        onSelect(target.id);
        refs.current[nextIdx]?.focus();
      }
    }
  };

  const platformsPanelId = `${uid}-platforms-panel`;
  const whatsAppUrl = buildWhatsAppSupportUrl(
    "Hi SparrowX Support, I want to talk with the engineering team about SparrowX Cloud.",
  );

  return (
    <div
      ref={landingRootRef}
      data-spx-motion="active"
      data-dash-theme={resolvedTheme}
      className="spx-dash-root min-h-dvh bg-black text-[#F4F6FA] font-sans antialiased selection:bg-[#5B87FF]/35 selection:text-white flex flex-col relative overflow-x-clip"
    >
      {/* Live Sovereign Edge Dot-Matrix, Fiber Data Packets & Outer-Gutter Hardware Telemetry */}
      <SparrowxAmbientBackdrop activeChapter={ambientChapter} />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-black focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* =====================================================================
          1. MINIMAL ARCHITECTURAL TOP NAVBAR
          Semantic site navigation (natural Tab order; disclosure button, not ARIA menu)
         ===================================================================== */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-black/85 backdrop-blur-md pt-safe">
        <div
          ref={scrollProgressRef}
          aria-hidden="true"
          className="spx-scroll-progress-bar"
        />
        <div className="max-w-[1280px] mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-x border-white/[0.08]">
          {/* Left: Brand + Primary Nav */}
          <div className="flex items-center gap-7 min-w-0">
            <a href="/" className="flex items-center gap-2.5 shrink-0 group">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Technologies Logo"
                width={28}
                height={28}
                fetchPriority="high"
                decoding="async"
                className="size-7 object-contain shrink-0 transition-transform duration-200 group-hover:scale-105"
              />
              <span className="font-display font-bold text-[13px] tracking-[0.14em] text-white uppercase">
                SPARROWX
              </span>
            </a>

            <nav aria-label="Main Navigation" className="hidden md:flex items-center gap-6 text-[13px] text-zinc-400">
              {/* Semantic Disclosure for Platforms */}
              <div
                ref={platformsNavRef}
                className="relative"
                onBlur={(e) => {
                  if (
                    platformsNavRef.current &&
                    e.relatedTarget instanceof Node &&
                    !platformsNavRef.current.contains(e.relatedTarget)
                  ) {
                    setPlatformsPanelOpen(false);
                  }
                }}
              >
                <button
                  type="button"
                  aria-expanded={platformsPanelOpen}
                  aria-controls={platformsPanelId}
                  onClick={() => setPlatformsPanelOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1 py-1 transition-colors cursor-pointer ${
                    platformsPanelOpen ? "text-white" : "hover:text-white"
                  }`}
                >
                  <span>Platforms</span>
                  <ChevronDown
                    className={`size-3.5 text-zinc-500 transition-transform duration-150 ${
                      platformsPanelOpen ? "rotate-180 text-zinc-200" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {platformsPanelOpen && (
                  <div
                    id={platformsPanelId}
                    className="absolute left-0 mt-3 w-[min(560px,calc(100vw-2rem))] rounded-xl border border-white/[0.1] bg-[#0A0A0A]/98 backdrop-blur-xl p-3 z-50 shadow-[0_24px_64px_rgba(0,0,0,0.92)]"
                  >
                    <div className="flex items-center justify-between px-2 pb-2 mb-2 border-b border-white/[0.07]">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                        Platforms
                      </span>
                      <a
                        href="#products"
                        onClick={() => setPlatformsPanelOpen(false)}
                        className="text-[11px] font-mono text-[#93B4FF] hover:text-white inline-flex items-center gap-1"
                      >
                        <span>Directory</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </a>
                    </div>
                    <ul className="grid grid-cols-2 gap-1 list-none m-0 p-0">
                      {visiblePlatforms.map((svc) => (
                        <li key={svc.id}>
                          <a
                            href={getPlatformHref(svc)}
                            onClick={() => setPlatformsPanelOpen(false)}
                            className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-white/[0.06] transition-colors group"
                          >
                            <img
                              src={svc.logo}
                              alt=""
                              aria-hidden="true"
                              width={24}
                              height={24}
                              loading="lazy"
                              decoding="async"
                              className="size-6 rounded object-contain shrink-0 border border-white/[0.1] bg-[#050505] p-0.5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-zinc-100 group-hover:text-white truncate">
                                {svc.shortName}
                              </div>
                              <div className="text-[10px] font-mono text-zinc-500 group-hover:text-zinc-400 truncate">
                                {svc.domain}
                              </div>
                            </div>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <a href="#architecture" className="hover:text-white transition-colors">
                Architecture
              </a>
              <a href="#coins" className="inline-flex items-center gap-1.5 hover:text-white transition-colors">
                <SparrowxCoinIcon className="size-3.5" size={14} />
                <span>Coins</span>
              </a>
              <a href="/docs" className="hover:text-white transition-colors">
                Docs
              </a>
              <a href="#contact" className="hover:text-white transition-colors">
                Contact
              </a>
            </nav>
          </div>

          {/* Right Action Bar */}
          <div className="flex items-center gap-2.5">
            <DashboardThemeToggle compact />
            <SparrowxWalletPill compact className="hidden sm:inline-flex" customerEmail={sessionUser?.email || ""} />
            {sessionUser ? (
              <>
                <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.12] text-zinc-200 text-xs max-w-[165px] truncate">
                  <User className="size-3.5 shrink-0 text-[#93B4FF]" aria-hidden="true" />
                  <span className="truncate">{sessionUser.fullName || sessionUser.email}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpenLogin()}
                  className="hidden sm:inline-flex px-3.5 py-1.5 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs transition-colors items-center gap-1.5 cursor-pointer"
                >
                  <span>Console</span>
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleLandingSignOut}
                  className="hidden sm:inline-flex px-2.5 py-1.5 rounded-md text-xs font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setOperatorModalOpen(true)}
                className="inline-flex items-center gap-2 px-3 sm:px-3.5 py-1.5 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors cursor-pointer min-h-[40px] sm:min-h-[34px]"
              >
                <Lock className="size-3 text-[#93B4FF]" aria-hidden="true" />
                <span>Sign In</span>
              </button>
            )}

            {/* Mobile Drawer Trigger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
              aria-controls="master-mobile-drawer"
              className="md:hidden size-11 rounded-md bg-[#080808] border border-white/[0.14] text-white flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]/70"
            >
              {mobileMenuOpen ? (
                <X className="size-4" aria-hidden="true" />
              ) : (
                <Menu className="size-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div
            id="master-mobile-drawer"
            className="md:hidden border-t border-white/[0.08] bg-black px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4 max-h-[calc(100dvh-56px)] overflow-y-auto"
          >
            <div className="sm:hidden">
              <SparrowxWalletPill compact customerEmail={sessionUser?.email || ""} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {visiblePlatforms.map((svc) => (
                <a
                  key={svc.id}
                  href={getPlatformHref(svc)}
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[44px] p-2.5 rounded-lg bg-[#0A0A0A] border border-white/[0.08] hover:border-white/[0.18] flex items-center gap-3"
                >
                  <img
                    src={svc.logo}
                    alt=""
                    aria-hidden="true"
                    width={24}
                    height={24}
                    loading="lazy"
                    className="size-6 rounded object-contain shrink-0 border border-white/[0.1] bg-[#050505] p-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">{svc.shortName}</div>
                    <div className="text-[10px] font-mono text-zinc-500 truncate">{svc.domain}</div>
                  </div>
                  <ArrowUpRight className="size-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
                </a>
              ))}
            </div>

            <div className="pt-3 border-t border-white/[0.08] flex flex-col gap-2 text-xs font-mono">
              <a
                href="#architecture"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-3 py-2.5 rounded-md bg-[#0A0A0A] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
              >
                <span>Architecture</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
              <a
                href="#coins"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-3 py-2.5 rounded-md bg-[#0A0A0A] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
              >
                <span className="inline-flex items-center gap-2">
                  <SparrowxCoinIcon className="size-4" size={16} />
                  <span>SparrowX Coins</span>
                </span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
              <a
                href="/docs"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-3 py-2.5 rounded-md bg-[#0A0A0A] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
              >
                <span>Documentation</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
              <a
                href="#contact"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-3 py-2.5 rounded-md bg-[#0A0A0A] border border-white/[0.08] text-zinc-200 flex items-center justify-between"
              >
                <span>Contact Engineering</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>

              {sessionUser ? (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenLogin();
                    }}
                    className="w-full min-h-[42px] rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Open Console</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleLandingSignOut();
                    }}
                    className="w-full min-h-[38px] rounded-md border border-white/[0.12] text-zinc-300 text-xs cursor-pointer"
                  >
                    Sign Out ({sessionUser.email})
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setOperatorModalOpen(true);
                  }}
                  className="w-full min-h-[42px] rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Lock className="size-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* ACTIVE DEVELOPER CONNECTION STRIP WHEN SIGNED IN */}
      {sessionUser && (
        <section
          aria-label="Active Developer Connection"
          className="relative z-20 border-b border-white/[0.08] bg-[#050505]"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-3 border-x border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-400 spx-dot-breathe" aria-hidden="true" />
                DEVELOPER CONNECTED
              </span>
              <span className="font-semibold text-white">
                {sessionUser.fullName || sessionUser.email}
              </span>
              <span className="font-mono text-[11px] text-zinc-500 break-all">{sessionUser.email}</span>
              {devConnection ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-white/[0.04] border border-white/[0.1] px-2.5 py-1 font-mono text-[11px] text-zinc-200 max-w-full min-w-0">
                  <Database className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {devConnection.dbName} @ {devConnection.dbHost}:{devConnection.dbPort}
                  </span>
                </span>
              ) : (
                <span className="font-mono text-[11px] text-zinc-400">
                  {connectingDb ? "Connecting PostgreSQL instance..." : "PostgreSQL Workspace Ready"}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {devConnection && (
                <button
                  type="button"
                  onClick={handleCopyDbUri}
                  className="px-3 py-1.5 rounded-md border border-white/[0.14] bg-black hover:border-white/35 text-[11px] font-mono text-zinc-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {copiedUri ? (
                    <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedUri ? "URI Copied" : "Copy Postgres URI"}</span>
                </button>
              )}
              <a
                href={resolveServiceHref("db", "https://db.sparrowx.net")}
                className="px-3 py-1.5 rounded-md border border-white/[0.14] bg-black hover:border-white/35 text-[11px] font-mono text-white inline-flex items-center gap-1.5 transition-colors"
              >
                <Database className="size-3.5" aria-hidden="true" />
                <span>DB Studio</span>
              </a>
              <a
                href={getNetsecSsoUrl({ autoSso: true })}
                className="px-3 py-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-mono font-semibold text-emerald-200 inline-flex items-center gap-1.5 transition-colors"
              >
                <Shield className="size-3.5 text-emerald-400" aria-hidden="true" />
                <span>NetSec Panel</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => onOpenLogin()}
                className="px-3.5 py-1.5 rounded-md bg-[#F4F4F5] hover:bg-white text-[#06070A] font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Open Console</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      )}

      <main id="main-content" className="flex-1 relative z-10">
        {/* ===================================================================
            2. FULL-VIEWPORT WARM WELCOMING HERO + TELEPORT PORTAL SCROLL
           =================================================================== */}
        <section
          ref={heroSectionRef}
          id="status"
          onPointerMove={handleHeroPointerMove}
          className="spx-hero-parallax-wrap relative bg-black overflow-hidden"
        >
          {/* Subtle Pointer-Reactive Midnight Highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-80 transition-opacity duration-300"
            style={{
              background:
                "radial-gradient(640px circle at var(--hx, 50%) var(--hy, 38%), rgba(255, 255, 255, 0.045), transparent 68%)",
            }}
          />

          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] relative min-h-[calc(100dvh-56px)] flex flex-col justify-between pt-14 sm:pt-20 pb-8 px-4 sm:px-8">
            {/* Restrained Aura behind Sparrow Silhouette */}
            <div
              aria-hidden="true"
              className="spx-warm-aura pointer-events-none absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2 w-[min(780px,92vw)] h-[360px] rounded-full blur-[90px]"
              style={{
                background:
                  "radial-gradient(ellipse at center, rgba(255, 255, 255, 0.04) 0%, rgba(148, 163, 184, 0.04) 45%, transparent 74%)",
              }}
            />

            {/* Subtle Dot-Matrix Sparrow Silhouette Backdrop (Scroll Parallax Layer 1) */}
            <DotMatrixSparrowBackdrop className="spx-hero-parallax-sparrow absolute inset-x-0 top-10 sm:top-14 mx-auto w-full max-w-[min(700px,100%)] h-[260px] sm:h-[340px] md:h-[380px] opacity-95 [mask-image:radial-gradient(ellipse_60%_62%_at_50%_50%,#000_45%,transparent_100%)] [-webkit-mask-image:radial-gradient(ellipse_60%_62%_at_50%_50%,#000_45%,transparent_100%)]" />

            {/* Top Spacer for Vertical Balance */}
            <div className="hidden sm:block h-4" aria-hidden="true" />

            {/* Centered Warm Welcoming Hero Content (Teleport Exit Warp Layer) */}
            <div className="spx-hero-teleport-content relative z-10 w-full max-w-3xl mx-auto text-center space-y-6 sm:space-y-8 my-auto py-8">
              <h1 className="spx-hero-stagger-1 font-display text-[2.125rem] sm:text-6xl md:text-[78px] font-bold tracking-[-0.035em] leading-[1.04] sm:leading-[1.02] text-balance break-words">
                <span className="block text-white">
                  Build your projects
                </span>
                <span className="block text-zinc-400">
                  with SparrowX.
                </span>
              </h1>

              <div className="spx-hero-stagger-2 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3 sm:gap-3.5">
                <button
                  type="button"
                  onClick={openConsoleOrSignIn}
                  className="group w-full sm:w-auto min-h-[44px] justify-center px-6 py-3 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold text-[13px] sm:text-sm transition-colors duration-200 inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  <span>{sessionUser ? "Open Console" : "Launch Console"}</span>
                  <ArrowRight
                    className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </button>
                <a
                  href="#products"
                  className="w-full sm:w-auto min-h-[44px] justify-center px-6 py-3 rounded-lg border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#121212] hover:border-white/[0.24] text-zinc-200 hover:text-white font-medium text-[13px] sm:text-sm transition-colors duration-200 inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  <span>
                    {IAAS_ONLY_REVIEW_MODE
                      ? "Explore Cloud Platforms"
                      : `Explore ${visiblePlatforms.length} Platforms`}
                  </span>
                </a>
              </div>
            </div>

            {/* Bottom Spacer for Horizon Clearance */}
            <div className="h-16 sm:h-24" aria-hidden="true" />

            {/* Signature Warm-Sapphire Halftone Planetary Horizon Portal (Scroll Parallax Layer 2) */}
            <HalftoneHorizonArc
              warm
              className="spx-hero-parallax-horizon absolute inset-x-0 bottom-0 h-[165px] sm:h-[225px]"
            />

            {/* Minimal Hairline Seam across Bottom Edge */}
            <div
              aria-hidden="true"
              className="spx-teleport-portal-ring pointer-events-none absolute inset-x-0 bottom-0 z-20 h-px bg-gradient-to-r from-transparent via-white/25 via-50% to-transparent"
            />
          </div>
        </section>

        {/* ===================================================================
            3. OFFICIAL RUNNING SOFTWARE & SILICON LOGO MARQUEE
           =================================================================== */}
        <div id="software-stack" className="scroll-mt-14">
          <SoftwareStackMarquee />
        </div>

        {/* ===================================================================
            4. STICKY LEFT-RAIL 5-CHAPTER ENGINEERING DEEP-DIVE
           =================================================================== */}
        <section
          id="architecture"
          aria-label="Platform Engineering Deep Dive"
          className="border-b border-white/[0.08] bg-black scroll-mt-14"
        >
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] grid grid-cols-1 lg:grid-cols-[200px_1fr]">
            {/* Sticky Left Chapter Rail */}
            <aside className="hidden lg:block border-r border-white/[0.08] bg-black">
              <nav
                aria-label="Architecture Chapters"
                className="sticky top-24 px-5 py-8 space-y-1"
              >
                {CHAPTERS.map((chapter) => {
                  const isActive = activeChapter === chapter.id;
                  return (
                    <a
                      key={chapter.id}
                      href={`#${chapter.id}`}
                      onClick={() => setActiveChapter(chapter.id)}
                      aria-current={isActive ? "location" : undefined}
                      className={`group flex items-center gap-3 py-2 text-[13px] transition-colors ${
                        isActive ? "text-white font-medium" : "text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 transition-all duration-200 ${
                          isActive
                            ? `rotate-45 rounded-[1px] ${chapter.dotClass}`
                            : "rounded-[1px] border border-zinc-700 group-hover:border-zinc-500 bg-transparent"
                        }`}
                      />
                      <span>{chapter.label}</span>
                    </a>
                  );
                })}
              </nav>
            </aside>

            {/* Mobile Horizontal Chapter Jump Bar */}
            <nav
              aria-label="Architecture chapter links"
              className="lg:hidden border-b border-white/[0.08] px-4 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar"
            >
              {CHAPTERS.map((chapter) => {
                const isActive = activeChapter === chapter.id;
                return (
                  <a
                    key={chapter.id}
                    href={`#${chapter.id}`}
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => setActiveChapter(chapter.id)}
                    className={`shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]/70 ${
                      isActive
                        ? "border-white/25 bg-white/[0.07] text-white"
                        : "border-white/[0.08] bg-[#080808] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 ${
                        isActive ? `rotate-45 ${chapter.dotClass}` : "bg-zinc-600"
                      }`}
                    />
                    <span>{chapter.label}</span>
                  </a>
                );
              })}
            </nav>

            {/* 5 Stacked Architectural Split Chapters */}
            <div className="divide-y divide-white/[0.08] min-w-0">
              {/* -------------------------------------------------------------
                  CHAPTER 1: ISOLATION (Violet)
                 ------------------------------------------------------------- */}
              <article
                id="chapter-isolation"
                className="scroll-mt-20 grid grid-cols-1 xl:grid-cols-12 min-h-[520px]"
              >
                <div className="spx-scroll-reveal xl:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5 xl:border-r border-white/[0.08]">
                  <h2 className="font-display text-3xl sm:text-[40px] font-bold tracking-[-0.03em] leading-[1.08]">
                    <span className="block text-white">Noisy neighbours,</span>
                    <span className="block text-zinc-500">contained.</span>
                  </h2>
                  <p className="text-[13px] sm:text-sm text-zinc-400 leading-relaxed">
                    {IAAS_ONLY_REVIEW_MODE
                      ? "Every cluster and app runs under strict cgroups v2 limits—dedicated cores, hard RAM caps, and isolated NVMe I/O."
                      : "Every cluster, VPS, and game node runs under strict cgroups v2 limits—dedicated cores, hard RAM caps, and isolated NVMe I/O."}
                  </p>
                  <p className="text-[13px] sm:text-sm text-zinc-500 leading-relaxed">
                    A tenant that hits its quota is throttled cleanly at that line. Everything else
                    on the rack keeps its full share—with predictable flat monthly rates and zero
                    surprise egress charges.
                  </p>
                  <div className="pt-2">
                    <a
                      href={
                        IAAS_ONLY_REVIEW_MODE
                          ? resolveServiceHref("db", "https://db.sparrowx.net")
                          : resolveServiceHref("infra", "https://infra.sparrowx.net")
                      }
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors"
                    >
                      <span>{IAAS_ONLY_REVIEW_MODE ? "Inspect Cloud DB" : "Inspect Cloud Infra"}</span>
                      <ArrowUpRight className="size-3.5 text-violet-400" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <div className="spx-scroll-reveal-visual xl:col-span-7 min-w-0">
                  <IsolationSchematicArt />
                </div>
              </article>

              {/* -------------------------------------------------------------
                  CHAPTER 2: SECURITY (Emerald) — Alternated Visual Left
                 ------------------------------------------------------------- */}
              <article
                id="chapter-security"
                className="scroll-mt-20 grid grid-cols-1 xl:grid-cols-12 min-h-[540px]"
              >
                <div className="order-2 xl:order-1 xl:col-span-7 min-w-0 relative bg-[#050505] p-4 sm:p-10 flex items-center justify-center overflow-hidden xl:border-r border-white/[0.08]">
                  <DotMatrixWash tone="emerald" variant="radial" className="absolute inset-0" />

                  {/* Interactive Multi-Hop Security Verification Trace Card */}
                  <div
                    onPointerMove={handleCardPointerMove}
                    style={{ "--spot-color": "rgba(16, 185, 129, 0.14)" } as React.CSSProperties}
                    className="spx-reactive-card spx-scroll-reveal-visual relative z-10 w-full max-w-[540px] rounded-xl border border-white/[0.12] bg-[#080808] shadow-[0_24px_60px_rgba(0,0,0,0.75)] overflow-hidden font-mono"
                  >
                    {/* Top command bar with interactive Replay Trace trigger */}
                    <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-semibold">
                          shield
                        </span>
                        <span className="text-zinc-200 truncate">POST /api/v1/deploy</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleReplaySecurityTrace}
                        disabled={replayingTrace}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        <RefreshCw
                          className={`size-2.5 ${replayingTrace ? "animate-spin" : ""}`}
                          aria-hidden="true"
                        />
                        <span>{replayingTrace ? "Tracing..." : "Replay Trace"}</span>
                      </button>
                    </div>

                    {/* Interactive Clickable Vertical Hop Timeline */}
                    <div className="p-5 space-y-4">
                      {SECURITY_HOPS.map((step, idx, arr) => {
                        const active = selectedSecurityHop === idx;
                        return (
                          <button
                            key={step.hop}
                            type="button"
                            onClick={() => setSelectedSecurityHop(idx)}
                            className={`relative block w-full text-left pl-6 pr-3 py-2 rounded-lg border transition-all cursor-pointer ${
                              active
                                ? "border-emerald-400/35 bg-emerald-500/[0.08]"
                                : "border-transparent hover:border-white/[0.08] hover:bg-white/[0.02]"
                            }`}
                          >
                            {idx < arr.length - 1 && (
                              <span
                                aria-hidden="true"
                                className="absolute left-[10px] top-6 bottom-[-18px] w-px bg-emerald-500/35 overflow-hidden"
                              >
                                <span
                                  className="spx-hop-signal block w-full h-5 bg-gradient-to-b from-transparent via-emerald-300 to-transparent"
                                  style={{ animationDelay: `${idx * 1.1}s` }}
                                />
                              </span>
                            )}
                            <span
                              aria-hidden="true"
                              className={`absolute left-[6px] top-3.5 size-2.5 rounded-full transition-transform ${
                                active
                                  ? "bg-emerald-300 scale-125 shadow-[0_0_12px_rgba(52,211,153,0.95)]"
                                  : "bg-emerald-500/70 spx-dot-breathe"
                              }`}
                              style={{ animationDelay: `${idx * 0.9}s` }}
                            />
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="text-white font-semibold">{step.hop}</span>
                                <span className="text-zinc-500 text-[11px]">{step.endpoint}</span>
                              </div>
                              <span className="text-[10px] text-emerald-300 tabular-nums">
                                {step.latency}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                              {step.checks.map((chk) => (
                                <span
                                  key={chk}
                                  className="inline-flex items-center gap-1 rounded bg-white/[0.03] border border-white/[0.07] px-1.5 py-0.5 text-zinc-300"
                                >
                                  <Check className="size-2.5 text-emerald-400 shrink-0" aria-hidden="true" />
                                  <span>{chk}</span>
                                </span>
                              ))}
                            </div>
                            <div className="mt-1.5 text-[10px] text-emerald-400/90">{step.note}</div>
                            {active && (
                              <p className="mt-2 pt-2 border-t border-emerald-400/15 font-sans text-[11px] text-zinc-300 leading-relaxed">
                                {step.detail}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Signed Token Claim Footer */}
                    <div className="px-4 sm:px-5 py-3.5 border-t border-white/[0.08] bg-black text-[10px] text-zinc-400 space-y-1.5 sm:space-y-1 tabular-nums">
                      <div className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-0.5 sm:gap-2">
                        <span className="text-zinc-500">tenant_id</span>
                        <span className="text-zinc-300 break-all">&quot;TNT-BOM-4920&quot;</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-0.5 sm:gap-2">
                        <span className="text-zinc-500">scopes</span>
                        <span className="text-zinc-300 truncate">
                          [&quot;db.query&quot;, &quot;deploy.push&quot;, &quot;shield.inspect&quot;]
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-0.5 sm:gap-2">
                        <span className="text-zinc-500">transport</span>
                        <span className="text-emerald-300 break-words">TLSv1.3 · AEAD · zero-origin-leak</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="spx-scroll-reveal order-1 xl:order-2 xl:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5">
                  <h2 className="font-display text-3xl sm:text-[40px] font-bold tracking-[-0.03em] leading-[1.08]">
                    <span className="block text-white">Locked down</span>
                    <span className="block text-zinc-500">at every hop.</span>
                  </h2>
                  <p className="text-[13px] sm:text-sm text-zinc-400 leading-relaxed">
                    Every account is protected by passwordless OAuth 2.0 SSO, HttpOnly HMAC-signed
                    session cookies, and scoped per-service API keys. No plaintext credentials ever
                    touch your browser or our logs.
                  </p>
                  <p className="text-[13px] sm:text-sm text-zinc-500 leading-relaxed">
                    Origin servers sit cloaked behind SparrowX NetSec Guard WireGuard
                    tunnels—blocking L3/L4 floods at the kernel with eBPF/XDP and scrubbing prompt
                    injections at the AI edge.
                  </p>
                  <div className="pt-2 flex flex-wrap gap-2.5">
                    <a
                      href="https://netsec.sparrowx.net"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors"
                    >
                      <span>Open NetSec Guard</span>
                      <ArrowUpRight className="size-3.5 text-emerald-400" aria-hidden="true" />
                    </a>
                    <a
                      href="/security"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.1] hover:border-white/[0.22] text-xs font-medium text-zinc-300 hover:text-white transition-colors"
                    >
                      <span>Security Architecture</span>
                    </a>
                  </div>
                </div>
              </article>

              {/* -------------------------------------------------------------
                  CHAPTER 3: DEPLOY & APIS (Blue) — Accessible Tabs + CLI
                 ------------------------------------------------------------- */}
              <article
                id="chapter-deploy"
                className="scroll-mt-20 grid grid-cols-1 xl:grid-cols-12 min-h-[540px]"
              >
                <div className="spx-scroll-reveal xl:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5 xl:border-r border-white/[0.08]">
                  <h2 className="font-display text-3xl sm:text-[40px] font-bold tracking-[-0.03em] leading-[1.08]">
                    <span className="block text-white">Ship from Git</span>
                    <span className="block text-zinc-500">without lock-in.</span>
                  </h2>
                  <p className="text-[13px] sm:text-sm text-zinc-400 leading-relaxed">
                    Push any Next.js, Node, FastAPI, or Dockerfile repo to{" "}
                    <code className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-zinc-200 text-[12px] font-mono">
                      deploy.sparrowx.net
                    </code>
                    . Auto-detected builds, wildcard SSL, and instant Postgres binding.
                  </p>
                  <p className="text-[13px] sm:text-sm text-zinc-500 leading-relaxed">
                    Standard SQL, standard OCI containers, and instant PostgREST endpoints mean you
                    can migrate in or export out anytime—zero proprietary vendor traps.
                  </p>
                  <div className="pt-2 flex flex-wrap gap-2.5">
                    <a
                      href={resolveServiceHref("deploy", "https://deploy.sparrowx.net")}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors"
                    >
                      <span>Open Deploy PaaS</span>
                      <ArrowUpRight className="size-3.5 text-[#5B87FF]" aria-hidden="true" />
                    </a>
                    <a
                      href="/docs"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.1] hover:border-white/[0.22] text-xs font-medium text-zinc-300 hover:text-white transition-colors"
                    >
                      <span>Read the SDK docs</span>
                    </a>
                  </div>
                </div>

                {/* Right Visual: Accessible Code Tabs + CLI Output */}
                <div className="xl:col-span-7 min-w-0 relative bg-[#050505] p-4 sm:p-10 flex flex-col justify-center gap-4 overflow-hidden">
                  <DotMatrixWash tone="blue" variant="diagonal" className="absolute inset-0" />

                  <div className="spx-scroll-reveal-visual relative z-10 space-y-4 w-full max-w-[580px] mx-auto">
                    {/* Code Card */}
                    <div className="rounded-xl border border-white/[0.12] bg-[#080808] overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.75)]">
                      {/* Accessible Tablist (modern-web-guidance `tabs` compliant) */}
                      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 bg-[#0A0A0A]">
                        <div
                          role="tablist"
                          aria-label="SparrowX Configuration Examples"
                          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
                        >
                          {CODE_SNIPPETS.map((snippet, index) => {
                            const selected = activeCodeTab === snippet.id;
                            const tabId = `${uid}-code-tab-${snippet.id}`;
                            return (
                              <button
                                key={snippet.id}
                                ref={(el) => {
                                  codeTabRefs.current[index] = el;
                                }}
                                id={tabId}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                tabIndex={selected ? 0 : -1}
                                onClick={() => setActiveCodeTab(snippet.id)}
                                onKeyDown={(e) =>
                                  handleTabKeyDown(
                                    e,
                                    CODE_SNIPPETS,
                                    activeCodeTab,
                                    setActiveCodeTab,
                                    codeTabRefs,
                                  )
                                }
                                className="spx-master-tab shrink-0 px-3 py-2.5 text-[11px] font-mono text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                              >
                                {snippet.filename}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="hidden sm:inline text-[10px] font-mono text-zinc-400 truncate">
                            {CODE_SNIPPETS.find((s) => s.id === activeCodeTab)?.pathHint}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyCodeSnippet(activeCodeTab)}
                            aria-label={
                              copiedCodeId === activeCodeTab
                                ? `Copied ${CODE_SNIPPETS.find((s) => s.id === activeCodeTab)?.filename ?? "snippet"}`
                                : `Copy ${CODE_SNIPPETS.find((s) => s.id === activeCodeTab)?.filename ?? "snippet"}`
                            }
                            className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 font-mono text-[10px] text-zinc-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]/70"
                          >
                            {copiedCodeId === activeCodeTab ? (
                              <>
                                <Check className="size-3 text-emerald-400" aria-hidden="true" />
                                <span className="text-emerald-300">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Tab Panels (no padding/borders on role=tabpanel element itself) */}
                      <div className="grid">
                        {CODE_SNIPPETS.map((snippet) => {
                          const selected = activeCodeTab === snippet.id;
                          return (
                            <div
                              key={snippet.id}
                              role="tabpanel"
                              aria-labelledby={`${uid}-code-tab-${snippet.id}`}
                              tabIndex={selected ? 0 : undefined}
                              hidden={!selected}
                              className="col-start-1 row-start-1 min-w-0"
                            >
                              <div className="p-4 sm:p-5 overflow-x-auto font-mono text-[11px] sm:text-xs leading-[1.68]">
                                {snippet.lines.map((row) => (
                                  <div key={row.ln} className="flex gap-4 whitespace-pre">
                                    <span className="w-5 text-right select-none text-zinc-400 tabular-nums">
                                      {row.ln}
                                    </span>
                                    <span className={row.tone}>{row.code || " "}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Interactive CLI Deploy Output Card */}
                    <div
                      onPointerMove={handleCardPointerMove}
                      className="spx-reactive-card rounded-xl border border-white/[0.1] bg-[#050505] p-4 font-mono text-[11px] space-y-2.5 shadow-lg"
                    >
                      <div className="flex items-center justify-between gap-2 text-zinc-300">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[#5B87FF] font-bold">$</span>
                          <span className="truncate">npx sparrowx deploy --region sg-sin --attach-db</span>
                          <span
                            aria-hidden="true"
                            className="spx-cursor-blink inline-block w-1.5 h-3.5 bg-[#5B87FF] rounded-[1px] shrink-0"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleRunDeploySim}
                          className="shrink-0 inline-flex items-center gap-1 rounded-md border border-[#5B87FF]/40 bg-[#5B87FF]/12 hover:bg-[#5B87FF]/25 px-2 py-0.5 text-[10px] font-semibold text-[#93B4FF] hover:text-white transition-colors cursor-pointer"
                        >
                          <Play className="size-2.5" aria-hidden="true" />
                          <span>{deploySimStep < 3 ? "Deploying..." : "Run Deploy"}</span>
                        </button>
                      </div>
                      <div className="overflow-x-auto text-[10px] sm:text-[11px] text-zinc-400 border-t border-white/[0.07] pt-2.5">
                        <div className="min-w-[320px]">
                          <div className="grid grid-cols-[1.2fr_1.5fr_0.7fr] gap-2 text-zinc-500 pb-1">
                            <span>SERVICE</span>
                            <span>ENDPOINT</span>
                            <span className="text-right">STATE</span>
                          </div>
                          <div className="grid grid-cols-[1.2fr_1.5fr_0.7fr] gap-2 py-0.5 text-zinc-200">
                            <span>checkout-edge</span>
                            <span className="text-zinc-400 truncate">checkout.deploy.sparrowx.net</span>
                            <span className={`text-right ${deploySimStep >= 2 ? "text-emerald-400" : "text-amber-300"}`}>
                              {deploySimStep === 0 ? "building" : deploySimStep === 1 ? "warming" : "live"}
                            </span>
                          </div>
                          <div className="grid grid-cols-[1.2fr_1.5fr_0.7fr] gap-2 py-0.5 text-zinc-200">
                            <span>pg16-apac</span>
                            <span className="text-zinc-400 truncate">db.sparrowx.net:5432</span>
                            <span className={`text-right ${deploySimStep >= 3 ? "text-emerald-400" : "text-sky-300"}`}>
                              {deploySimStep >= 3 ? "pooled" : "binding"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </article>

              {/* -------------------------------------------------------------
                  CHAPTER 4: EVERY WORKLOAD (Amber) — Live Console Switcher
                 ------------------------------------------------------------- */}
              <article
                id="chapter-workloads"
                className="scroll-mt-20 grid grid-cols-1 xl:grid-cols-12 min-h-[540px]"
              >
                <div className="order-2 xl:order-1 xl:col-span-7 min-w-0 relative bg-[#050505] p-4 sm:p-10 flex items-center justify-center overflow-hidden xl:border-r border-white/[0.08]">
                  {/* Restrained geometric halftone field */}
                  <DotMatrixWash tone="amber" variant="streaks" className="absolute inset-0 opacity-35" />

                  <div className="spx-scroll-reveal-visual relative z-10 w-full max-w-[540px] space-y-3">
                    {/* Workload Selector Tabs */}
                    <div
                      role="tablist"
                      aria-label="Live Workload Console Preview"
                      className="flex items-center gap-1 overflow-x-auto no-scrollbar border border-white/[0.1] bg-[#080808] rounded-lg p-1"
                    >
                      {visibleWorkloadConsoles.map((item, idx) => {
                        const selected = activeWorkloadTab === item.id;
                        return (
                          <button
                            key={item.id}
                            ref={(el) => {
                              workloadTabRefs.current[idx] = el;
                            }}
                            id={`${uid}-workload-tab-${item.id}`}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => setActiveWorkloadTab(item.id)}
                            onKeyDown={(e) =>
                              handleTabKeyDown(
                                e,
                                visibleWorkloadConsoles,
                                activeWorkloadTab,
                                setActiveWorkloadTab,
                                workloadTabRefs,
                              )
                            }
                            className="spx-master-tab shrink-0 px-3 py-1.5 text-[11px] font-mono text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Floating Glass-Obsidian Console Card */}
                    <div className="rounded-xl border border-white/[0.14] bg-[#080808] backdrop-blur-md shadow-[0_28px_70px_rgba(0,0,0,0.85)] overflow-hidden">
                      <div className="grid">
                        {visibleWorkloadConsoles.map((item) => {
                          const selected = activeWorkloadTab === item.id;
                          return (
                            <div
                              key={item.id}
                              role="tabpanel"
                              aria-labelledby={`${uid}-workload-tab-${item.id}`}
                              tabIndex={selected ? 0 : undefined}
                              hidden={!selected}
                              className="col-start-1 row-start-1 min-w-0"
                            >
                              <div className="font-mono">
                                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 text-xs">
                                  <span className="text-zinc-200 truncate">{item.instance}</span>
                                  <span className="inline-flex items-center gap-1.5 text-emerald-400 text-[11px] shrink-0">
                                    <DotGridMiniIcon tone="emerald" className="size-2.5" />
                                    <span>running</span>
                                  </span>
                                </div>
                                <div className="px-4 py-2 border-b border-white/[0.06] bg-white/[0.02] text-[10px] sm:text-[11px] text-zinc-400 tabular-nums whitespace-pre overflow-x-auto">
                                  {item.metrics}
                                </div>
                                <div className="p-4 sm:p-5 space-y-1.5 text-[11px] text-zinc-300 leading-relaxed overflow-x-auto">
                                  {item.logs.map((line) => (
                                    <div key={line} className="whitespace-nowrap">
                                      <span className="text-zinc-500">{line.slice(0, 10)}</span>
                                      <span className="text-zinc-200">{line.slice(10)}</span>
                                    </div>
                                  ))}
                                  {extraWorkloadLog[item.id] && (
                                    <div className="whitespace-nowrap text-emerald-300 pt-1 border-t border-emerald-400/15">
                                      {extraWorkloadLog[item.id]}
                                    </div>
                                  )}
                                </div>
                                <div className="px-4 py-2.5 border-t border-white/[0.08] bg-black flex items-center justify-between gap-2 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => handleEmitWorkloadEvent(item.id)}
                                    className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                                  >
                                    <Play className="size-3 text-zinc-400" aria-hidden="true" />
                                    <span>Stream Live Event</span>
                                  </button>
                                  <a
                                    href={resolveServiceHref(
                                      WORKLOAD_LINKS[item.id].targetId,
                                      WORKLOAD_LINKS[item.id].url,
                                    )}
                                    className="inline-flex items-center gap-1 text-amber-300 hover:text-white font-semibold transition-colors"
                                  >
                                    <span>{WORKLOAD_LINKS[item.id].cta}</span>
                                    <ArrowUpRight className="size-3" aria-hidden="true" />
                                  </a>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="spx-scroll-reveal order-1 xl:order-2 xl:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5">
                  <h2 className="font-display text-3xl sm:text-[40px] font-bold tracking-[-0.03em] leading-[1.08]">
                    <span className="block text-white">One platform.</span>
                    <span className="block text-zinc-500">Every workload.</span>
                  </h2>
                  <p className="text-[13px] sm:text-sm text-zinc-400 leading-relaxed">
                    {IAAS_ONLY_REVIEW_MODE
                      ? "Web apps, pgvector databases, and edge security—one SSO and one wallet."
                      : "Web apps, pgvector databases, game servers, and encrypted drops—one SSO and one wallet."}
                  </p>
                  <p className="text-[13px] sm:text-sm text-zinc-500 leading-relaxed">
                    Live logs, instant rollbacks, backups, firewall controls, and billing live side
                    by side without juggling six different cloud providers.
                  </p>
                  <div className="pt-2">
                    <a
                      href="#products"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors"
                    >
                      <span>Browse All Platforms</span>
                      <ArrowRight className="size-3.5 text-amber-400" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              </article>

              {/* -------------------------------------------------------------
                  CHAPTER 5: SOVEREIGN CLOUD / OUR STORY (Rose)
                 ------------------------------------------------------------- */}
              <article
                id="story"
                className="scroll-mt-20 grid grid-cols-1 xl:grid-cols-12 min-h-[500px]"
              >
                <div className="spx-scroll-reveal xl:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5 xl:border-r border-white/[0.08]">
                  <h2 className="font-display text-3xl sm:text-[40px] font-bold tracking-[-0.03em] leading-[1.08]">
                    <span className="block text-white">Built in India,</span>
                    <span className="block text-zinc-500">priced honestly.</span>
                  </h2>
                  <p className="text-[13px] sm:text-sm text-zinc-400 leading-relaxed">
                    Built after too many surprise egress bills, pricey security add-ons, and login
                    walls for basic tools.
                  </p>
                  <p className="text-[13px] sm:text-sm text-zinc-500 leading-relaxed">
                    {IAAS_ONLY_REVIEW_MODE
                      ? "Today SparrowX runs developer platforms — managed PostgreSQL databases, Deploy PaaS, edge WAF security, API Gateway, and encrypted tools on flat INR & USD pricing."
                      : "Today SparrowX runs developer infrastructure and security services on flat INR & USD pricing."}
                  </p>
                  <div className="pt-2 flex flex-wrap gap-2.5">
                    <a
                      href="/story"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#141414] hover:border-white/[0.22] text-xs font-medium text-zinc-100 transition-colors"
                    >
                      <span>Read Our Story</span>
                      <ArrowRight className="size-3.5 text-rose-400" aria-hidden="true" />
                    </a>
                    <a
                      href="/security"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-white/[0.1] hover:border-white/[0.22] text-xs font-medium text-zinc-300 hover:text-white transition-colors"
                    >
                      <span>Data Security</span>
                    </a>
                  </div>
                </div>

                <div className="xl:col-span-7 min-w-0 relative bg-[#050505] p-4 sm:p-10 flex flex-col justify-center gap-4 overflow-hidden">
                  <DotMatrixWash tone="rose" variant="diagonal" className="absolute inset-0 opacity-45" />

                  <div className="spx-scroll-reveal-visual relative z-10 w-full max-w-[560px] mx-auto space-y-4 font-mono">
                    {/* Interactive Sovereign Core Status Card */}
                    <div
                      onPointerMove={handleCardPointerMove}
                      style={{ "--spot-color": "rgba(255, 255, 255, 0.06)" } as React.CSSProperties}
                      className="spx-reactive-card rounded-xl border border-white/[0.1] bg-[#0A0A0A] p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-zinc-200">
                          sparrowx/cloud-core <span className="text-zinc-400">·</span>{" "}
                          <span className="text-rose-300">
                            {hoveredZoneIdx !== null
                              ? ZONE_MATRIX_NODES[hoveredZoneIdx % ZONE_MATRIX_NODES.length]!.name
                              : "apac-global-mesh"}
                          </span>
                        </span>
                        <span className="text-zinc-400 text-[11px] tabular-nums">
                          {hoveredZoneIdx !== null
                            ? `${ZONE_MATRIX_NODES[hoveredZoneIdx % ZONE_MATRIX_NODES.length]!.latency} · ${ZONE_MATRIX_NODES[hoveredZoneIdx % ZONE_MATRIX_NODES.length]!.status}`
                            : "Select or hover a hub to inspect"}
                        </span>
                      </div>

                      {/* Interactive Architectural dotted activity pulse bar */}
                      <div className="grid grid-cols-12 sm:grid-cols-[repeat(24,minmax(0,1fr))] gap-1 py-2">
                        {Array.from({ length: 48 }).map((_, idx) => {
                          const intensity = (idx * 17 + 11) % 7;
                          const isHovered = hoveredZoneIdx === idx;
                          return (
                            <span
                              key={idx}
                              onMouseEnter={() => setHoveredZoneIdx(idx)}
                              onMouseLeave={() => setHoveredZoneIdx(null)}
                              style={intensity >= 3 ? { animationDelay: `${(idx % 12) * 0.24}s` } : undefined}
                              className={`h-2.5 rounded-[2px] transition-transform duration-150 cursor-pointer ${
                                isHovered
                                  ? "bg-amber-300 scale-y-150 shadow-[0_0_10px_rgba(252,211,77,0.9)]"
                                  : intensity >= 5
                                    ? "bg-rose-400/85 spx-matrix-cell-wave"
                                    : intensity >= 3
                                      ? "bg-rose-500/40 spx-matrix-cell-wave"
                                      : "bg-white/[0.06] hover:bg-white/25"
                              }`}
                            />
                          );
                        })}
                      </div>

                      {/* Keyboard & touch-accessible regional hub selector */}
                      <div
                        role="group"
                        aria-label="Inspect regional edge hub"
                        className="flex flex-wrap gap-1.5"
                      >
                        {ZONE_MATRIX_NODES.map((node, nodeIdx) => {
                          const selected =
                            hoveredZoneIdx !== null &&
                            hoveredZoneIdx % ZONE_MATRIX_NODES.length === nodeIdx;
                          return (
                            <button
                              key={node.name}
                              type="button"
                              aria-pressed={selected}
                              onClick={() =>
                                setHoveredZoneIdx((prev) =>
                                  prev !== null && prev % ZONE_MATRIX_NODES.length === nodeIdx
                                    ? null
                                    : nodeIdx,
                                )
                              }
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70 ${
                                selected
                                  ? "border-rose-400/50 bg-rose-500/15 text-white"
                                  : "border-white/[0.08] bg-black/40 text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                              }`}
                            >
                              {node.name.split(" · ")[1]} &middot; {node.latency}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                        <span>Predictable INR &amp; USD pricing</span>
                        <span className="text-emerald-400">APAC &amp; EU network</span>
                      </div>
                    </div>

                    {/* Two Side-by-Side Reactive Spec Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <a
                        href={resolveServiceHref("file", "https://file.sparrowx.net")}
                        onPointerMove={handleCardPointerMove}
                        style={{ "--spot-color": "rgba(244, 63, 94, 0.16)" } as React.CSSProperties}
                        className="spx-reactive-card group rounded-xl border border-white/[0.1] hover:border-rose-400/40 bg-[#080808]/92 p-4 space-y-2.5 transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
                      >
                        <div className="flex items-center justify-between text-xs text-white font-semibold">
                          <span>file.sparrowx.net</span>
                          <ArrowUpRight className="size-3.5 text-zinc-400 group-hover:text-white transition-colors" aria-hidden="true" />
                        </div>
                        <p className="text-[11px] font-sans text-zinc-400 leading-relaxed">
                          Private expiring file drops plus a 10 GB saved vault.
                        </p>
                        <div className="text-[10px] text-zinc-400 pt-1">
                          Free · No account required
                        </div>
                      </a>
                      <a
                        href={resolveServiceHref("api", "https://api.sparrowx.net")}
                        onPointerMove={handleCardPointerMove}
                        style={{ "--spot-color": "rgba(91, 135, 255, 0.16)" } as React.CSSProperties}
                        className="spx-reactive-card group rounded-xl border border-white/[0.1] hover:border-[#5B87FF]/40 bg-[#080808]/92 p-4 space-y-2.5 transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B87FF]/70"
                      >
                        <div className="flex items-center justify-between text-xs text-white font-semibold">
                          <span>api.sparrowx.net</span>
                          <ArrowUpRight className="size-3.5 text-zinc-400 group-hover:text-white transition-colors" aria-hidden="true" />
                        </div>
                        <p className="text-[11px] font-sans text-zinc-400 leading-relaxed">
                          Scoped PostgREST API gateway over managed PostgreSQL schemas.
                        </p>
                        <div className="text-[10px] text-zinc-400 pt-1">
                          TLS 1.3 · Default-deny auth
                        </div>
                      </a>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* ===================================================================
            5. JUMBO DOT-MATRIX LED SCALE TELEMETRY BAND
           =================================================================== */}
        <section
          aria-label="Platform Scale Telemetry"
          className="spx-master-defer border-b border-white/[0.08] bg-black"
        >
          <div className="spx-scroll-reveal-visual max-w-[1280px] mx-auto border-x border-white/[0.08] px-5 sm:px-10 py-16 sm:py-24 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-mono text-zinc-400">
                Platform Traffic &amp; Mitigations
              </span>
              <span className="text-[11px] font-mono text-zinc-500">
                SparrowX Global Edge · BOM / MAA / SIN / FRA
              </span>
            </div>

            <DotMatrixTelemetryBoard
              value="14,820,490"
              primaryLabel="Edge & DB Requests"
              primaryCount="9,412,840"
              secondaryLabel="Threats Scrubbed"
              secondaryCount="5,407,650"
            />
          </div>
        </section>

        {/* ===================================================================
            6. ARCHITECTURAL MULTI-CELL BENTO ECOSYSTEM HUB (#products & #coins)
           =================================================================== */}
        <section
          id="products"
          aria-label="SparrowX Ecosystem Hub"
          className="spx-master-defer scroll-mt-16 border-b border-white/[0.08] bg-black"
        >
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] pt-16 sm:pt-24">
            {/* Two-tone Editorial Header */}
            <div className="spx-scroll-reveal px-5 sm:px-10 pb-10 sm:pb-12 space-y-3">
              <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06]">
                <span className="block text-white">Everything you need</span>
                <span className="block text-zinc-500">to run it.</span>
              </h2>
            </div>

            {/* Crisp 1px Hairline-Divided Asymmetric Bento Matrix */}
            <div className="border-t border-white/[0.08] grid grid-cols-1 lg:grid-cols-12">
              {/* CELL A (Left Tall): DOCUMENTATION */}
              <div className="spx-scroll-reveal-visual lg:col-span-4 lg:row-span-2 relative overflow-hidden border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#050505] flex flex-col justify-between min-h-[420px]">
                <DotMatrixWash tone="blue" variant="radial" className="absolute inset-0 opacity-35" />

                <div className="relative z-10 p-6 sm:p-8 space-y-2">
                  <div className="text-[11px] font-mono text-zinc-400">sparrowx.net/docs</div>
                  <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                    Support &amp; Policies
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed max-w-[28ch] pt-1">
                    Access setup guides, security disclosures, service terms, and direct
                    engineering support from one place.
                  </p>
                </div>

                <ul className="relative z-10 list-none m-0 p-0 border-t border-white/[0.08] divide-y divide-white/[0.08] bg-[#050505]/90">
                  {[
                    { label: "Support & Docs", href: "/docs" },
                    { label: "Data Security", href: "/security" },
                    { label: "Terms of Service", href: "/terms" },
                    { label: "Refund Policy", href: "/refund" },
                    { label: "Contact Form", href: "#contact" },
                  ].map((docLink) => (
                    <li key={docLink.href}>
                      <a
                        href={docLink.href}
                        className="group px-6 sm:px-8 py-3.5 flex items-center justify-between gap-3 text-[13px] text-zinc-300 hover:text-white hover:bg-white/[0.03] transition-colors"
                      >
                        <span>{docLink.label}</span>
                        <ArrowRight
                          className="size-3.5 text-zinc-500 group-hover:text-[#5B87FF] group-hover:translate-x-0.5 transition-all"
                          aria-hidden="true"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>

              {/* CELL B (Top-Right Wide): INTERACTIVE PLATFORMS DIRECTORY */}
              <div className="spx-scroll-reveal-visual lg:col-span-8 relative overflow-hidden border-b border-white/[0.08] bg-[#050505] p-6 sm:p-8 space-y-5">
                <DotMatrixWash
                  tone="emerald"
                  variant="streaks"
                  className="absolute inset-y-0 right-0 w-3/4 opacity-30"
                />

                <div className="relative z-10 space-y-1.5">
                  <div className="text-[11px] font-mono text-zinc-400">
                    {`*.sparrowx.net · ${visiblePlatforms.length} ${IAAS_ONLY_REVIEW_MODE ? "IaaS & cloud modules" : "platforms"}`}
                  </div>
                  <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                    Platforms
                  </h3>
                  <p className="text-xs sm:text-[13px] text-zinc-400 max-w-xl">
                    Every SparrowX product runs on its own isolated subdomain—covering databases,
                    compute, deployment, DDoS defense, and zero-login utilities.
                  </p>
                </div>

                {/* Live Interactive Search Input */}
                <div className="relative z-10 max-w-lg">
                  <Search
                    className="size-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={platformSearch}
                    onChange={(e) => setPlatformSearch(e.target.value)}
                    aria-label={`Search ${visiblePlatforms.length} SparrowX platforms`}
                    placeholder={
                      IAAS_ONLY_REVIEW_MODE
                        ? "Search platforms — postgres, waf, deploy, api..."
                        : "Search platforms — postgres, waf, deploy, game..."
                    }
                    className="w-full rounded-lg border border-white/[0.12] bg-[#050505] pl-10 pr-9 py-2.5 text-xs sm:text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus-visible:border-emerald-400/60 focus-visible:ring-2 focus-visible:ring-emerald-400/20 transition-colors"
                  />
                  {platformSearch && (
                    <button
                      type="button"
                      onClick={() => setPlatformSearch("")}
                      aria-label="Clear platform search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 size-6 rounded grid place-items-center text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer transition-colors"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Category Filter Pills with Colored Dot-Grid Icons */}
                <div
                  role="group"
                  aria-label="Filter platforms by category"
                  className="relative z-10 flex flex-wrap items-center gap-2 text-[11px] font-mono"
                >
                  {(
                    [
                      {
                        key: "all",
                        label: `${categoryCounts.all} all ${IAAS_ONLY_REVIEW_MODE ? "modules" : "platforms"}`,
                        tone: "blue" as DotAccentTone,
                      },
                      {
                        key: "infrastructure",
                        label: `${categoryCounts.infrastructure} infrastructure`,
                        tone: "emerald" as DotAccentTone,
                      },
                      {
                        key: "security",
                        label: `${categoryCounts.security} security`,
                        tone: "violet" as DotAccentTone,
                      },
                      {
                        key: "ai-utilities",
                        label: `${categoryCounts["ai-utilities"]} utilities`,
                        tone: "amber" as DotAccentTone,
                      },
                    ] as const
                  ).map((cat) => {
                    const active = platformCategory === cat.key;
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPlatformCategory(cat.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 ${
                          active
                            ? "border-white/25 bg-white/[0.08] text-white"
                            : "border-white/[0.07] bg-black/30 text-zinc-400 hover:text-zinc-200 hover:border-white/[0.16]"
                        }`}
                      >
                        <DotGridMiniIcon tone={cat.tone} className="size-2.5" />
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                  <span className="sr-only" aria-live="polite">
                    Showing {filteredPlatforms.length} of {visiblePlatforms.length} platforms
                  </span>
                </div>

                {/* Compact Clickable Pointer-Reactive Platform Grid */}
                <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2 pt-1">
                  {filteredPlatforms.length > 0 ? (
                    filteredPlatforms.map((svc) => (
                      <a
                        key={svc.id}
                        href={getPlatformHref(svc)}
                        onPointerMove={handleCardPointerMove}
                        style={{ "--spot-color": "rgba(255, 255, 255, 0.06)" } as React.CSSProperties}
                        className="spx-reactive-card group rounded-lg border border-white/[0.08] hover:border-white/[0.2] bg-[#0A0A0A] hover:bg-[#111111] p-3 flex items-start gap-2.5 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                      >
                        <img
                          src={svc.logo}
                          alt=""
                          aria-hidden="true"
                          width={24}
                          height={24}
                          loading="lazy"
                          decoding="async"
                          className="size-6 rounded object-contain shrink-0 border border-white/[0.1] bg-black p-0.5 mt-0.5 transition-transform duration-200 group-hover:scale-110"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-zinc-100 group-hover:text-white truncate">
                              {svc.shortName}
                            </span>
                            <ArrowUpRight
                              className="size-3 text-zinc-500 group-hover:text-emerald-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0 transition-all"
                              aria-hidden="true"
                            />
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400 truncate">
                            {svc.domain}
                          </div>
                        </div>
                      </a>
                    ))
                  ) : (
                    <div className="col-span-full py-6 px-4 text-center space-y-2 text-xs font-mono text-zinc-400 border border-dashed border-white/[0.12] rounded-lg">
                      <p>No SparrowX platform matches &quot;{platformSearch}&quot;.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setPlatformSearch("");
                          setPlatformCategory("all");
                        }}
                        className="text-emerald-300 hover:text-white underline underline-offset-4 cursor-pointer"
                      >
                        Clear filters
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* CELL C (Bottom-Middle): SPARROWX COINS TREASURY (#coins) */}
              <div
                id="coins"
                className={`spx-scroll-reveal-visual scroll-mt-20 relative overflow-hidden bg-[#050505] p-6 sm:p-8 flex flex-col justify-between gap-5 ${
                  IAAS_ONLY_REVIEW_MODE
                    ? "lg:col-span-8"
                    : "lg:col-span-4 border-b lg:border-b-0 lg:border-r border-white/[0.08]"
                }`}
              >
                <DotMatrixWash tone="indigo" variant="orbit" className="absolute inset-0 opacity-30" />

                <div className="relative z-10 space-y-3">
                  <div className="text-[11px] font-mono text-zinc-400">
                    sparrowx.net/coins · 1 Coin = ₹1 INR
                  </div>
                  <div className="flex items-center gap-2.5">
                    <SparrowxCoinIcon className="size-7" size={28} />
                    <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                      SparrowX Coins
                    </h3>
                    <RowieEmoji
                      pose="victory"
                      size="md"
                      prompt="How do 1:1 SparrowX Coins work across services?"
                      title="Ask Rowie about SparrowX Coins"
                    />
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {IAAS_ONLY_REVIEW_MODE
                      ? "One balance across Cloud DB, Deploy PaaS, API Gateway, and Shield."
                      : "One balance across Infra, Game Hosting, Cloud DB, and Shield."}
                  </p>

                  {/* Official Watermark-Free 3D Stacked Coins Visual */}
                  <div className="relative overflow-hidden rounded-lg border border-[#A5B4FC]/20 bg-[#050711] mt-2">
                    <picture>
                      <source type="image/webp" srcSet="/images/sparrowx-coins-stack.webp" />
                      <img
                        src="/images/sparrowx-coins-stack.jpg"
                        alt="3D metallic embossed SparrowX Coins stack"
                        width={960}
                        height={746}
                        loading="lazy"
                        decoding="async"
                        className="block w-full h-36 object-cover object-center"
                      />
                    </picture>
                  </div>
                </div>

                <div className="relative z-10 pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
                    <DotGridMiniIcon tone="indigo" className="size-2.5" />
                    <span>1 Coin = ₹1 INR</span>
                  </span>
                  <button
                    type="button"
                    onClick={openConsoleOrSignIn}
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-[#C7D2FE] hover:text-white transition-colors cursor-pointer"
                  >
                    <span>{sessionUser ? "Open Wallet" : "Claim Wallet"}</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* CELL D (Bottom-Right): COMMUNITY & DIRECT SUPPORT */}
              {!IAAS_ONLY_REVIEW_MODE && (
              <div className="spx-scroll-reveal-visual lg:col-span-4 relative overflow-hidden bg-[#050505] p-6 sm:p-8 flex flex-col justify-between gap-6">
                <DotMatrixWash tone="amber" variant="radial" className="absolute inset-0 opacity-30" />

                <div className="relative z-10 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-mono text-zinc-400">
                        founder@sparrowx.net · &lt; 4h SLA
                      </div>
                      <h3 className="font-display text-2xl font-bold text-white tracking-tight mt-1">
                        Community &amp; Support
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRowieSupportAssistant()}
                      aria-label="Ask Rowie Support Assistant"
                      title="Chat with Rowie, our SparrowX Support Engineer"
                      className="-my-3 -mr-2 shrink-0 cursor-pointer focus:outline-none"
                    >
                      <RowieMascot3D pose="greeting" size="md" />
                    </button>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Direct founder &amp; engineering support—Discord Support Desk, India WhatsApp
                    support, architecture reviews, and rapid incident response.
                  </p>
                  <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-3.5 space-y-1.5 font-mono text-[11px]">
                    <div className="flex items-center justify-between text-zinc-300">
                      <span>Engineering Support Desk</span>
                      <span className="text-emerald-400">Online</span>
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      APAC · EU · US on-call coverage · instant auto-fix help
                    </div>
                  </div>
                </div>

                <div className="relative z-10 pt-3 border-t border-white/[0.08] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono">
                  <a
                    href={DISCORD_SUPPORT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    Discord
                  </a>
                  <a
                    href={whatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    WhatsApp
                  </a>
                  <a
                    href={SPARROWX_INSTAGRAM_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    Instagram
                  </a>
                  <a
                    href="#contact"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    Contact Form
                  </a>
                  <a
                    href="/story"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    Our Story
                  </a>
                  <a
                    href="/docs"
                    className="text-zinc-300 hover:text-white underline underline-offset-4 decoration-white/20 transition-colors"
                  >
                    Docs
                  </a>
                </div>
              </div>
              )}
            </div>
          </div>
        </section>

        {/* ===================================================================
            6.5. FREQUENTLY ASKED QUESTIONS (#faq — THEME-MATCHED SEO & AI Q&A)
           =================================================================== */}
        <section
          id="faq"
          aria-labelledby="spx-faq-heading"
          className="spx-master-defer border-b border-white/[0.08] bg-black"
        >
          <div className="spx-scroll-reveal max-w-[1280px] mx-auto border-x border-white/[0.08] px-4 sm:px-8 py-14 sm:py-20 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
              <div className="space-y-2 max-w-2xl">
                <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-400">
                  Frequently Asked Questions
                </p>
                <h2
                  id="spx-faq-heading"
                  className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white"
                >
                  {IAAS_ONLY_REVIEW_MODE
                    ? "Clear answers on SparrowX Cloud IaaS & Security"
                    : "Clear answers on SparrowX Cloud, Security & Support"}
                </h2>
              </div>
              <p className="text-xs font-mono text-zinc-400 shrink-0">
                Updated <time dateTime="2026-12-07">December 7, 2026</time>
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {MASTER_FAQ_ITEMS.map((item) => (
                <article
                  key={item.question}
                  className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 sm:p-6 space-y-2.5 transition-colors hover:border-white/[0.16]"
                >
                  <h3 className="text-sm sm:text-base font-semibold text-white leading-snug">
                    {item.question}
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {item.answer}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ===================================================================
            7. DIRECT ENGINEERING CONTACT SECTION (#contact)
           =================================================================== */}
        <div className="spx-master-defer border-b border-white/[0.08] bg-black">
          <div className="spx-scroll-reveal max-w-[1280px] mx-auto border-x border-white/[0.08]">
            <ContactSection />
          </div>
        </div>

        {/* ===================================================================
            8. CLOSING CENTERED CTA OVER HALFTONE HORIZON ARC
           =================================================================== */}
        <section
          aria-label="Get Started with SparrowX"
          className="relative bg-black overflow-hidden"
        >
          <div className="max-w-[1280px] mx-auto border-x border-white/[0.08] relative pt-24 sm:pt-32 pb-40 sm:pb-48 px-4 sm:px-8 text-center">
            <DotMatrixSparrowBackdrop className="absolute inset-x-0 top-6 mx-auto w-full max-w-[540px] h-[280px] opacity-35" />

            <div className="spx-scroll-reveal relative z-10 max-w-xl mx-auto space-y-5">
              <h2 className="font-display text-4xl sm:text-6xl font-bold tracking-[-0.035em] leading-[1.04]">
                <span className="block text-white">Start building</span>
                <span className="block text-zinc-400">with SparrowX.</span>
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-md mx-auto">
                One sign-in unlocks Cloud DB, Deploy PaaS, Shield WAF, and your Coins wallet.
              </p>
              <div className="pt-2 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={openConsoleOrSignIn}
                  className="w-full sm:w-auto min-h-[44px] justify-center px-5 py-2.5 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold text-[13px] transition-colors inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  <Terminal className="size-3.5" aria-hidden="true" />
                  <span>{sessionUser ? "Open Console" : "Launch Free Workspace"}</span>
                </button>
                <a
                  href="/docs"
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center px-5 py-2.5 rounded-lg border border-white/[0.12] bg-[#0A0A0A] hover:bg-[#121212] hover:border-white/[0.24] text-zinc-200 hover:text-white font-medium text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  Read the Docs
                </a>
              </div>
            </div>

            <HalftoneHorizonArc warm compact className="absolute inset-x-0 bottom-0 h-[135px] sm:h-[165px]" />
          </div>
        </section>
      </main>

      {/* =====================================================================
          9. ARCHITECTURAL FOOTER
         ===================================================================== */}
      <div className="relative z-10 bg-[#050505]">
        <SparrowxFooter
          onLaunchService={handleLaunch}
          isAuthenticated={Boolean(sessionUser)}
          onSignIn={() => setOperatorModalOpen(true)}
          onSignOut={handleLandingSignOut}
          inPageAnchors={true}
        />
      </div>

      {/* Operator Sign In Dialog */}
      <OperatorLoginDialog
        open={operatorModalOpen}
        onOpenChange={(nextOpen) => {
          setOperatorModalOpen(nextOpen);
          if (!nextOpen) setOauthAuthError("");
        }}
        externalAuthError={oauthAuthError}
        onSuccess={(user) => {
          setOauthAuthError("");
          setSessionUser(user);
          if (onUserAuthenticated) {
            onUserAuthenticated(user);
          } else {
            onOpenLogin();
          }
        }}
      />
    </div>
  );
}
