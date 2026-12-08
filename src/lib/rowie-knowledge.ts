import type { RowiePose } from "@/components/mascot/RowieMascot3D";

export type RowieServiceId =
  | "game"
  | "infra"
  | "db"
  | "deploy"
  | "shield"
  | "gateway"
  | "drop"
  | "keys"
  | "ai"
  | "agents"
  | "dpdp"
  | "master";

export interface RowieQuickPrompt {
  id: string;
  label: string;
  question: string;
  pose: RowiePose;
}

export interface RowieReplyAction {
  label: string;
  href: string;
  external?: boolean;
}

export interface RowieAssistantReply {
  answer: string;
  pose: RowiePose;
  actions?: RowieReplyAction[];
}

export function detectRowieServiceContext(
  pathname = "/",
  hostname = "",
): { id: RowieServiceId; label: string } {
  const path = pathname.toLowerCase();
  const host = hostname.toLowerCase();

  if (host.startsWith("game.") || path.startsWith("/game")) {
    return { id: "game", label: "SparrowX Game Hosting" };
  }
  if (host.startsWith("infra.") || path.startsWith("/infra")) {
    return { id: "infra", label: "SparrowX Cloud Infra" };
  }
  if (host.startsWith("db.") || path.startsWith("/db")) {
    return { id: "db", label: "SparrowX Cloud DB" };
  }
  if (
    host.startsWith("deploy.") ||
    path.startsWith("/deploy") ||
    path.startsWith("/projects") ||
    path.startsWith("/deployments")
  ) {
    return { id: "deploy", label: "SparrowX Deploy" };
  }
  if (host.startsWith("sec.") || host.startsWith("shield.") || path.startsWith("/shield")) {
    return { id: "shield", label: "SparrowX Shield WAF" };
  }
  if (host.startsWith("api.") || path.startsWith("/gateway")) {
    return { id: "gateway", label: "SparrowX API Gateway" };
  }
  if (host.startsWith("file.") || host.startsWith("drop.") || path.startsWith("/drop")) {
    return { id: "drop", label: "SparrowX Drop" };
  }
  if (host.startsWith("password.") || host.startsWith("keys.") || path.startsWith("/keys")) {
    return { id: "keys", label: "SparrowX Keys" };
  }
  if (host.startsWith("ai.") || path.startsWith("/ai")) {
    return { id: "ai", label: "SparrowX AI Hosting" };
  }
  if (host.startsWith("agents.") || path.startsWith("/agents")) {
    return { id: "agents", label: "SparrowX Agents" };
  }
  if (host.startsWith("dpdp.") || path.startsWith("/dpdp")) {
    return { id: "dpdp", label: "SparrowX DPDP" };
  }
  return { id: "master", label: "SparrowX Cloud" };
}

export function getRowieQuickPrompts(service: RowieServiceId): RowieQuickPrompt[] {
  switch (service) {
    case "game":
      return [
        {
          id: "game-autofix",
          label: "Server won't start / crash fix",
          question: "My game server crashed or won't start. How do I auto-fix it?",
          pose: "building",
        },
        {
          id: "game-sizing",
          label: "Best plan for Minecraft / FiveM",
          question: "Which Game Hosting tier should I pick for Minecraft, FiveM, or Discord bots?",
          pose: "analyzing",
        },
        {
          id: "game-billing",
          label: "UPI & SparrowCoins top-up",
          question: "How do UPI payments and SparrowCoins work for Game Hosting?",
          pose: "greeting",
        },
      ];
    case "infra":
      return [
        {
          id: "infra-autofix",
          label: "Fix SSH, RDP, or boot issue",
          question: "My VPS, VDS, or RDP has an SSH, network, or boot issue. How do I fix it?",
          pose: "analyzing",
        },
        {
          id: "infra-cpu",
          label: "Xeon Gold vs Ryzen 9 9950X",
          question: "Should I choose Intel Xeon Gold or AMD Ryzen 9 9950X for my workload?",
          pose: "coding",
        },
        {
          id: "infra-regions",
          label: "Singapore vs Sydney nodes",
          question: "Which APAC datacenter region should I deploy in?",
          pose: "running",
        },
      ];
    case "db":
      return [
        {
          id: "db-connect",
          label: "Connect with URI & Realtime",
          question: "How do I get my SparrowX DB connection string and subscribe to Realtime streams?",
          pose: "coding",
        },
        {
          id: "db-import",
          label: "Import existing database",
          question: "Can I migrate my existing PostgreSQL or Supabase schema into SparrowX DB?",
          pose: "deploy",
        },
        {
          id: "db-isolation",
          label: "How tenant isolation works",
          question: "How does SparrowX Cloud DB isolate my database and credentials?",
          pose: "analyzing",
        },
      ];
    case "deploy":
      return [
        {
          id: "deploy-git",
          label: "Deploy a GitHub repo",
          question: "How do I deploy a GitHub repository with automatic HTTPS on SparrowX Deploy?",
          pose: "deploy",
        },
        {
          id: "deploy-fail",
          label: "Troubleshoot failed build",
          question: "My deployment build failed. Where do I check logs and environment secrets?",
          pose: "building",
        },
        {
          id: "deploy-domain",
          label: "Attach custom domain SSL",
          question: "How do I connect my custom domain and provision TLS certificates?",
          pose: "running",
        },
      ];
    case "shield":
      return [
        {
          id: "shield-onboard",
          label: "Protect my domain in 60s",
          question: "How do I onboard my domain onto SparrowX Shield Edge WAF & DDoS protection?",
          pose: "deploy",
        },
        {
          id: "shield-attack",
          label: "Under active DDoS / bot attack",
          question: "My site is experiencing a bot flood or L7 attack right now. What should I do?",
          pose: "error",
        },
        {
          id: "shield-netsec",
          label: "Edge WAF vs NetSec Guard",
          question: "What is the difference between SparrowX Shield WAF and NetSec Guard?",
          pose: "analyzing",
        },
      ];
    default:
      return [
        {
          id: "master-pick",
          label: "Help me choose a service",
          question: "Which SparrowX service should I use for my app, game server, or database?",
          pose: "greeting",
        },
        {
          id: "master-autofix",
          label: "Diagnose & auto-fix a server",
          question: "How does SparrowX auto-diagnose and auto-fix Game Hosting or VPS/RDP issues?",
          pose: "building",
        },
        {
          id: "master-pay",
          label: "Pricing, UPI & SparrowCoins",
          question: "How do INR pricing, direct UPI, USDT, and SparrowCoins work across SparrowX?",
          pose: "victory",
        },
      ];
  }
}

/**
 * Deterministic, zero-hallucination instant knowledge responder for Rowie.
 * Always returns real routes, accurate SparrowX capabilities, and the matching 3D pose.
 */
export function resolveRowieInstantReply(
  rawQuestion: string,
  service: RowieServiceId = "master",
): RowieAssistantReply {
  const q = rawQuestion.trim().toLowerCase();

  // 1. Game Server crashes / EULA / missing JAR / Egg Auto-Fix
  if (
    /game|minecraft|fivem|palworld|rust|sa-mp|samp|egg|jar|eula|bot|panel\.sparrowx/.test(q) &&
    /crash|error|fix|start|boot|diagnos|offline|stuck|broken|missing/.test(q)
  ) {
    return {
      pose: "building",
      answer:
        "I can fix that automatically! Open your Game Dashboard → Diagnostics & Auto-Fix tab and click Scan Server. Our Master Auto-Fix engine inspects all 321+ game & app presets, detects missing startup jars/binaries, EULA flags, port mismatches, or OOM crashes, imports missing runtime files automatically, and restarts your server cleanly.",
      actions: [
        { label: "Open Game Diagnostics", href: "/game/dashboard" },
        { label: "Error Reference", href: "/errors" },
      ],
    };
  }

  // 2. VPS / VDS / RDP / SSH / Network Diagnostics & Auto-Fix
  if (
    /vps|vds|rdp|ssh|vm|kvm|network|dns|disk|oom|memory|boot|reboot|firewall/.test(q) &&
    /fix|error|diagnos|down|connect|refused|locked|stuck|slow|unreachable|issue|problem/.test(q)
  ) {
    return {
      pose: "analyzing",
      answer:
        "Head to Cloud Infra Dashboard → Diagnostics & Auto-Fix! Run a live health scan on your VPS, VDS, or Windows/Linux RDP—I'll check power state, hypervisor locks, disk pressure, RAM/OOM, SSH port 22, RDP port 3389, and DNS routing, then let you run One-Click Master Auto-Fix to repair it immediately.",
      actions: [
        { label: "Open Infra Auto-Fix", href: "/infra/dashboard" },
        { label: "View Infra Plans", href: "/infra#catalog" },
      ],
    };
  }

  // 3. Generic Auto-Fix / Diagnostics question
  if (/auto-?fix|diagnos|repair|troubleshoot/.test(q)) {
    return {
      pose: "building",
      answer:
        "Both SparrowX Game Hosting (321+ eggs) and SparrowX Cloud Infra (VPS, VDS & RDP) include built-in Diagnostics & Master Auto-Fix tabs! Scan any instance to pinpoint the exact root cause and click Auto-Fix to automatically download missing runtimes, unlock hung processes, repair SSH/RDP, and recover your server.",
      actions: [
        { label: "Game Dashboard", href: "/game/dashboard" },
        { label: "Infra Dashboard", href: "/infra/dashboard" },
      ],
    };
  }

  // 4. Xeon vs Ryzen / CPU / Hardware sizing
  if (/xeon|ryzen|9950x|cpu|hardware|fivem|sizing|tier|ram|nvme/.test(q)) {
    if (service === "game" || /minecraft|fivem|game|samp|rust|palworld/.test(q)) {
      return {
        pose: "analyzing",
        answer:
          "For Game Hosting, our 5-tier smart sizer matches your exact workload: Discord bots & lightweight proxies run great on 1–2 GB tiers, Minecraft Paper/Purpur servers thrive on 4–8 GB high-clock Ryzen NVMe plans, and heavy modpacks, FiveM RP cities, or Palworld servers perform best on 12–16+ GB dedicated-thread tiers.",
        actions: [{ label: "Compare Game Plans", href: "/game#plans" }],
      };
    }
    return {
      pose: "coding",
      answer:
        "Pick AMD Ryzen 9 9950X (up to 5.7 GHz boost) when single-core clock speed matters most—game clusters, CI builds, low-latency trading, and high-RPS APIs. Pick Intel Xeon Gold when you want steady multi-core ECC enterprise reliability for databases, Docker fleets, ERP backends, and 24/7 Windows/Linux RDP.",
      actions: [{ label: "Compare Xeon vs Ryzen", href: "/infra#catalog" }],
    };
  }

  // 5. Regions / Ping / Singapore / Sydney / India latency
  if (/region|ping|latency|singapore|sydney|apac|india|location|datacenter/.test(q)) {
    return {
      pose: "running",
      answer:
        "Choose Singapore APAC for the lowest ping across India, Southeast Asia, and Middle East (~30–48 ms from South/West India). Choose Sydney APAC for Australia, New Zealand, and Oceania workloads. Every node includes always-on SparrowX NetSec L4/L7 DDoS mitigation.",
      actions: [{ label: "Launch APAC Server", href: "/infra#catalog" }],
    };
  }

  // 6. Database / PostgreSQL / Realtime / Supabase migration
  if (/postgres|database|db\.sparrowx|supabase|realtime|pgvector|sql|pg_dump|connection/.test(q)) {
    return {
      pose: "coding",
      answer:
        "SparrowX Cloud DB gives every workspace an isolated PostgreSQL 16 + pgvector database with pooled URI credentials, Visual Table & SQL Studio, and native Realtime LISTEN/NOTIFY SSE streaming (`/api/db/realtime`). You can import standard `pg_dump` SQL scripts directly in SQL Editor with zero vendor lock-in!",
      actions: [
        { label: "Open Cloud DB Studio", href: "/db" },
        { label: "API Gateway Keys", href: "/gateway" },
      ],
    };
  }

  // 7. Deploy PaaS / GitHub / SSL / Custom Domain
  if (/deploy|github|git|build|ssl|https|custom domain|container|paas/.test(q)) {
    return {
      pose: "deploy",
      answer:
        "On SparrowX Deploy, connect your GitHub repository at `/deploy/new`, set any encrypted environment variables, and push—SparrowX builds your app automatically with zero-config detection, streams live build logs, and provisions instant `*.deploy.sparrowx.net` + custom domain SSL certificates.",
      actions: [
        { label: "Deploy New Project", href: "/deploy/new" },
        { label: "Manage Domains", href: "/domains" },
      ],
    };
  }

  // 8. Shield WAF / DDoS / NetSec / Security emergency
  if (/ddos|waf|shield|attack|bot|netsec|wireguard|security|firewall|owasp/.test(q)) {
    const isEmergency = /attack|flood|down|emergency|under/.test(q);
    return {
      pose: isEmergency ? "error" : "analyzing",
      answer: isEmergency
        ? "Under active attack? Enable SparrowX Shield Edge WAF on `sec.sparrowx.net` to scrub L7 HTTP floods and botnets before traffic hits your origin, and use NetSec Guard (`netsec.sparrowx.net`) for Linux XDP/WireGuard origin lockdown. You can also ping our on-call SOC engineers directly on WhatsApp right below!"
        : "SparrowX Shield (`sec.sparrowx.net`) protects web apps, APIs, and AI endpoints at the L7 HTTP edge (WAF, OWASP, bot defense, live SOC telemetry), while SparrowX NetSec Guard (`netsec.sparrowx.net`) hardens Linux servers at L3/L4 with WireGuard tunnels and firewall automation.",
      actions: [
        { label: "Open Shield WAF", href: "/shield" },
        { label: "Security Docs", href: "/docs" },
      ],
    };
  }

  // 9. Pricing / UPI / USDT / SparrowCoins / Billing / Refund
  if (/price|pricing|upi|coin|sparrowcoin|usdt|pay|billing|inr|refund|wallet/.test(q)) {
    return {
      pose: "victory",
      answer:
        "All SparrowX plans feature transparent INR (₹) pricing with 0% payment gateway fee via Direct UPI QR (instant UTR auto-verification), Binance USDT (TRC20 / BEP20), and SparrowX Coins! 1 SparrowX Coin = ₹1.00 INR, and your unified Coin balance works seamlessly across Cloud Infra VPS/VDS (infra.sparrowx.net), Game Hosting, Cloud DB, Deploy, Shield, AI, Agents, DPDP, Drop, and NetSec!",
      actions: [
        { label: "Deploy Infra with Coins", href: "/infra/configure" },
        { label: "Explore All Platforms", href: "/#platforms" },
      ],
    };
  }

  // 10. Login / SSO / Account
  if (/login|sign in|sso|account|password|oauth|google/.test(q)) {
    return {
      pose: "greeting",
      answer:
        "SparrowX uses Unified HttpOnly Single Sign-On—one account signs you in across `sparrowx.net`, `game.sparrowx.net`, `infra.sparrowx.net`, `db.sparrowx.net`, `deploy.sparrowx.net`, and `sec.sparrowx.net` using GitHub, Google, or your work email.",
      actions: [{ label: "Open Unified Sign-In", href: "/login" }],
    };
  }

  // 11. Default helpful overview
  return {
    pose: "greeting",
    answer:
      "Chirp! I'm Rowie, your SparrowX Support Engineer! Here's a quick map: use Cloud Infra (`/infra`) for Xeon & Ryzen KVM VPS/VDS/RDP, Game Hosting (`/game`) for 321+ game & bot servers, Cloud DB (`/db`) for isolated PostgreSQL 16 + Realtime, Deploy (`/deploy`) for Git-to-Edge apps, and Shield (`/shield`) for L7 WAF & DDoS defense—or tap WhatsApp/Discord below to chat live with our human engineers!",
    actions: [
      { label: "Browse All Platforms", href: "/#platforms" },
      { label: "Documentation Hub", href: "/docs" },
    ],
  };
}
