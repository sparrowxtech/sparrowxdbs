export interface LoginServiceHighlight {
  title: string;
  detail: string;
}

export interface LoginServiceProfile {
  id:
    | "game"
    | "infra"
    | "db"
    | "deploy"
    | "shield"
    | "gateway"
    | "ai"
    | "agents"
    | "dpdp"
    | "drop"
    | "keys"
    | "master";
  title: string;
  shortLabel: string;
  domain: string;
  logoSrc: string;
  logoAlt: string;
  homeHref: string;
  badge: string;
  tagline: string;
  highlights: readonly [LoginServiceHighlight, LoginServiceHighlight, LoginServiceHighlight];
}

export const LOGIN_SERVICE_PROFILES: Record<LoginServiceProfile["id"], LoginServiceProfile> = {
  game: {
    id: "game",
    title: "SparrowX Game Hosting",
    shortLabel: "Game Hosting",
    domain: "game.sparrowx.net",
    logoSrc: "/logos/sparrowx-main.png",
    logoAlt: "SparrowX Game Hosting Logo",
    homeHref: "/game",
    badge: "321+ EGGS · HIGH-CLOCK RYZEN",
    tagline:
      "Deploy and manage high-clock game servers, Discord bots, and live runtimes with smart 5-tier sizing, Master Auto-Fix diagnostics, and instant panel SSO.",
    highlights: [
      {
        title: "321+ Ready Game & App Presets",
        detail: "Minecraft, FiveM, Palworld, Rust, SA-MP, Discord bots, and runtimes ready in seconds.",
      },
      {
        title: "Master Auto-Fix Diagnostics",
        detail: "Detect server crashes, auto-import missing runtime files, and repair issues in one click.",
      },
      {
        title: "Instant Panel SSO & SparrowCoins",
        detail: "Seamless login into game.panel.sparrowx.net with unified INR and Coins billing.",
      },
    ],
  },
  infra: {
    id: "infra",
    title: "SparrowX Cloud Infra",
    shortLabel: "Cloud Infra",
    domain: "infra.sparrowx.net",
    logoSrc: "/logos/sparrowx-silver.png",
    logoAlt: "SparrowX Cloud Infra Logo",
    homeHref: "/infra",
    badge: "KVM VPS · VDS · RDP",
    tagline:
      "Provision and control dedicated Intel Xeon Gold and AMD Ryzen 9 9950X NVMe KVM servers across Singapore and Sydney.",
    highlights: [
      {
        title: "Dedicated NVMe KVM Compute",
        detail: "Root SSH access, web console, instant OS reinstall, and automated snapshots.",
      },
      {
        title: "Ultra-Smart VPS, VDS & RDP Auto-Fix",
        detail: "Scan boot, network, firewall, disk, and RDP health with one-click automated repair.",
      },
      {
        title: "Low-Latency APAC Infrastructure",
        detail: "Singapore and Sydney nodes protected by always-on SparrowX NetSec filtering.",
      },
    ],
  },
  db: {
    id: "db",
    title: "SparrowX Cloud DB",
    shortLabel: "Cloud DB",
    domain: "db.sparrowx.net",
    logoSrc: "/logos/sparrowx-db.png",
    logoAlt: "SparrowX Cloud DB Logo",
    homeHref: "/db",
    badge: "SPARROWX DB · REALTIME",
    tagline:
      "Operate isolated sovereign relational databases with native realtime streaming, visual table editor, SQL studio, and vector search.",
    highlights: [
      {
        title: "Isolated Sovereign Database Engine",
        detail: "Dedicated credentials, pooled connections, and automated point-in-time snapshots.",
      },
      {
        title: "Native Realtime Streaming",
        detail: "Subscribe to live table changes and telemetry streams straight from your database.",
      },
      {
        title: "Visual Table & SQL Studio",
        detail: "Inspect schemas, edit records, run queries, and generate ready-to-use SDK configs.",
      },
    ],
  },
  deploy: {
    id: "deploy",
    title: "SparrowX Deploy",
    shortLabel: "Deploy PaaS",
    domain: "deploy.sparrowx.net",
    logoSrc: "/logos/sparrowx-network.png",
    logoAlt: "SparrowX Deploy Logo",
    homeHref: "/deploy",
    badge: "GIT-TO-EDGE PAAS",
    tagline:
      "Ship Git repositories and containers with zero-config builds, automatic edge HTTPS, and real-time streaming deployment logs.",
    highlights: [
      {
        title: "GitHub Auto-Deploy Pipelines",
        detail: "Connect repositories once and ship automatically on every push with instant rollbacks.",
      },
      {
        title: "Automatic Edge SSL",
        detail: "Instant *.deploy.sparrowx.net preview domains and custom domain TLS provisioning.",
      },
      {
        title: "Live Build & Runtime Telemetry",
        detail: "Stream real-time build logs and manage encrypted environment variables cleanly.",
      },
    ],
  },
  shield: {
    id: "shield",
    title: "SparrowX Shield WAF",
    shortLabel: "Shield WAF",
    domain: "sec.sparrowx.net",
    logoSrc: "/logos/sparrowx-shield.png",
    logoAlt: "SparrowX Shield WAF Logo",
    homeHref: "/shield",
    badge: "EDGE WAF · AUTONOMOUS SOC",
    tagline:
      "Defend websites, APIs, and AI endpoints with autonomous L7 DDoS scrubbing, OWASP inspection, and live SOC telemetry.",
    highlights: [
      {
        title: "Autonomous Edge Threat Scrubbing",
        detail: "Stop volumetric floods, malicious bots, SQLi, and credential stuffing before origin.",
      },
      {
        title: "Live SOC Telemetry & Rules",
        detail: "Monitor blocked requests, inspect origin headers, and tune domain policies in real time.",
      },
      {
        title: "Instant Firewall & Edge Exports",
        detail: "Export verified IP blocklists and hardening rules across your network perimeter.",
      },
    ],
  },
  gateway: {
    id: "gateway",
    title: "SparrowX API Gateway",
    shortLabel: "API Gateway",
    domain: "api.sparrowx.net",
    logoSrc: "/logos/sparrowx-network.png",
    logoAlt: "SparrowX API Gateway Logo",
    homeHref: "/gateway",
    badge: "PRIVATE DATA API",
    tagline:
      "Manage scoped database API credentials, inspect authenticated endpoints, and monitor live request routing inside your workspace.",
    highlights: [
      {
        title: "Scoped Tenant API Keys",
        detail: "Issue, rotate, and revoke authenticated keys with strict per-tenant isolation.",
      },
      {
        title: "Zero Public Schema Exposure",
        detail: "Your schemas, tables, and endpoints remain private behind SparrowX Unified SSO.",
      },
      {
        title: "Direct SparrowX DB Sync",
        detail: "Unlock live REST and SDK access wired directly to your SparrowX Cloud DB workspace.",
      },
    ],
  },
  ai: {
    id: "ai",
    title: "SparrowX AI Hosting",
    shortLabel: "AI Hosting",
    domain: "ai.sparrowx.net",
    logoSrc: "/logos/sparrowx-main.png",
    logoAlt: "SparrowX AI Hosting Logo",
    homeHref: "/ai",
    badge: "SOVEREIGN AI RUNTIME",
    tagline:
      "Run private AI inference endpoints, vector workloads, and model gateways with predictable INR billing and low APAC latency.",
    highlights: [
      {
        title: "Private Model Inference",
        detail: "Dedicated OpenAI-compatible routing with zero third-party prompt retention.",
      },
      {
        title: "Native Vector DB Integration",
        detail: "Connect inference pipelines directly to SparrowX Cloud DB vector indexes.",
      },
      {
        title: "Live Token & Latency Metrics",
        detail: "Track throughput, response times, and spending limits from one console.",
      },
    ],
  },
  agents: {
    id: "agents",
    title: "SparrowX Agents",
    shortLabel: "Autonomous Agents",
    domain: "agents.sparrowx.net",
    logoSrc: "/logos/sparrowx-main.png",
    logoAlt: "SparrowX Agents Logo",
    homeHref: "/agents",
    badge: "GUARDRAILED AGENTS",
    tagline:
      "Build, trace, and govern autonomous AI workflows with prompt-injection defense and live tool-execution audits.",
    highlights: [
      {
        title: "Prompt & Tool Guardrails",
        detail: "Enforce strict safety policies and stop prompt-injection attempts before execution.",
      },
      {
        title: "Live Execution Tracing",
        detail: "Inspect multi-step agent reasoning, tool latency, and structured outputs in real time.",
      },
      {
        title: "Isolated Agent Sandboxes",
        detail: "Run automated workflows safely inside tenant-isolated SparrowX containers.",
      },
    ],
  },
  dpdp: {
    id: "dpdp",
    title: "SparrowX DPDP",
    shortLabel: "DPDP Compliance",
    domain: "dpdp.sparrowx.net",
    logoSrc: "/logos/sparrowx-shield.png",
    logoAlt: "SparrowX DPDP Logo",
    homeHref: "/dpdp",
    badge: "INDIA DPDP ACT 2023",
    tagline:
      "Operate verifiable consent vaults, automated DSAR workflows, and tamper-evident audit trails built for India's DPDP Act 2023.",
    highlights: [
      {
        title: "Verifiable Consent Vault",
        detail: "Record versioned consent notices and cryptographic user proofs automatically.",
      },
      {
        title: "Automated DSAR Handling",
        detail: "Process data access, correction, and erasure requests with SLA tracking.",
      },
      {
        title: "Audit-Ready Compliance Exports",
        detail: "Generate clean compliance evidence for enterprise security and regulatory reviews.",
      },
    ],
  },
  drop: {
    id: "drop",
    title: "SparrowX Drop",
    shortLabel: "Drop File Vault",
    domain: "file.sparrowx.net",
    logoSrc: "/logos/sparrowx-drop.png",
    logoAlt: "SparrowX Drop Logo",
    homeHref: "/drop",
    badge: "ZERO-KNOWLEDGE VAULT",
    tagline:
      "Encrypt and share sensitive files with client-side AES-256-GCM cryptography and self-destructing links.",
    highlights: [
      {
        title: "Client-Side AES-256-GCM",
        detail: "Encryption happens locally in your browser before upload—zero plaintext on disk.",
      },
      {
        title: "Burn-After-Read & Expiry Controls",
        detail: "Enforce download caps, passphrases, and automatic TTL link expiration.",
      },
      {
        title: "Workspace Drop Management",
        detail: "Review active encrypted shares and revoke access instantaneously.",
      },
    ],
  },
  keys: {
    id: "keys",
    title: "SparrowX Keys",
    shortLabel: "Password & Keys",
    domain: "password.sparrowx.net",
    logoSrc: "/logos/sparrowx-keys.png",
    logoAlt: "SparrowX Keys Logo",
    homeHref: "/keys",
    badge: "CRYPTOGRAPHIC TOOLING",
    tagline:
      "Generate SSH keys, high-entropy passwords, and encrypted secrets inside your SparrowX workspace.",
    highlights: [
      {
        title: "Offline-First Key Generation",
        detail: "Create Ed25519 keys, cryptographic tokens, and strong secrets directly in-browser.",
      },
      {
        title: "Unified Developer Access",
        detail: "Keep workspace credentials synchronized with your SparrowX SSO session.",
      },
      {
        title: "Zero-Knowledge Security Posture",
        detail: "Client-side cryptography paired with HttpOnly session authentication.",
      },
    ],
  },
  master: {
    id: "master",
    title: "SparrowX Cloud",
    shortLabel: "SparrowX Platform",
    domain: "sparrowx.net",
    logoSrc: "/sparrowx-logo.png",
    logoAlt: "SparrowX Technologies Logo",
    homeHref: "/",
    badge: "UNIFIED SOVEREIGN CLOUD",
    tagline:
      "One SparrowX account unlocks Cloud Infra, Game Hosting, Cloud DB, Deploy PaaS, Shield WAF, and autonomous security consoles.",
    highlights: [
      {
        title: "Single Sign-On Across *.sparrowx.net",
        detail: "Authenticate once with encrypted HttpOnly SSO across every SparrowX product.",
      },
      {
        title: "Unified SparrowCoins & INR Wallet",
        detail: "Top up once with direct UPI or USDT and use credits across all services.",
      },
      {
        title: "Sovereign APAC Cloud Edge",
        detail: "Dedicated compute, realtime databases, and edge defense built for performance.",
      },
    ],
  },
};

export function resolveLoginServiceProfile(
  nextPath: string,
  hostname?: string,
): LoginServiceProfile {
  const path = (nextPath || "/").toLowerCase();
  const host = (hostname || "").toLowerCase();

  if (path.startsWith("/game") || host.startsWith("game.")) return LOGIN_SERVICE_PROFILES.game;
  if (path.startsWith("/infra") || host.startsWith("infra.")) return LOGIN_SERVICE_PROFILES.infra;
  if (path.startsWith("/db") || host.startsWith("db.")) return LOGIN_SERVICE_PROFILES.db;
  if (
    path.startsWith("/deploy") ||
    path.startsWith("/projects") ||
    path.startsWith("/deployments") ||
    host.startsWith("deploy.")
  ) {
    return LOGIN_SERVICE_PROFILES.deploy;
  }
  if (path.startsWith("/shield") || host.startsWith("sec.")) return LOGIN_SERVICE_PROFILES.shield;
  if (path.startsWith("/gateway") || host.startsWith("api.")) return LOGIN_SERVICE_PROFILES.gateway;
  if (path.startsWith("/ai") || host.startsWith("ai.")) return LOGIN_SERVICE_PROFILES.ai;
  if (path.startsWith("/agents") || host.startsWith("agents.")) return LOGIN_SERVICE_PROFILES.agents;
  if (path.startsWith("/dpdp") || host.startsWith("dpdp.")) return LOGIN_SERVICE_PROFILES.dpdp;
  if (path.startsWith("/drop") || host.startsWith("file.")) return LOGIN_SERVICE_PROFILES.drop;
  if (path.startsWith("/keys") || host.startsWith("password.")) return LOGIN_SERVICE_PROFILES.keys;

  return LOGIN_SERVICE_PROFILES.master;
}
