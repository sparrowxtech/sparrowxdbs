import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export type ServiceDocId = "db" | "infra" | "game" | "drop" | "api";

export interface ServiceDocSection {
  id: string;
  title: string;
  summary: string;
  bullets?: string[];
  code?: {
    label: string;
    language: string;
    snippet: string;
  };
}

export interface ServiceDocSpec {
  id: ServiceDocId;
  name: string;
  tagline: string;
  domain: string;
  launchPath: string;
  logo: string;
  accentClass: string;
  badgeClass: string;
  sections: ServiceDocSection[];
}

export const SERVICE_DOCS: Record<ServiceDocId, ServiceDocSpec> = {
  db: {
    id: "db",
    name: "SparrowX Cloud DB",
    tagline: "Managed Isolated Cloud DB, SparrowX Connection Pool & Instant Data API",
    domain: "db.sparrowx.net",
    launchPath: "/db",
    logo: "/logos/sparrowx-db.png",
    accentClass: "text-[#A3E635]",
    badgeClass: "bg-[#A3E635]/15 border-[#A3E635]/35 text-[#A3E635]",
    sections: [
      {
        id: "quickstart",
        title: "1. Quickstart & Connection Strings",
        summary:
          "Every SparrowX Cloud DB account provisions an isolated cloud database with SparrowX Connection Pooling on port 6543 and direct TLS connections on port 5432.",
        bullets: [
          "Sign in with Google at https://db.sparrowx.net to open your Studio Console.",
          "Your dedicated database credentials and TLS URI are available under Overview -> Connect.",
          "Use port 6543 for serverless/edge functions and port 5432 for migrations and long-lived pools.",
        ],
        code: {
          label: ".env",
          language: "bash",
          snippet: `# Direct encrypted connection (migrations & ORMs)
DATABASE_URL="postgresql://<db_user>:<db_password>@db.sparrowx.net:5432/<db_name>?sslmode=require"

# SparrowX Pooled connection (high-concurrency apps)
POOLER_URL="postgresql://<db_user>:<db_password>@db.sparrowx.net:6543/<db_name>?sslmode=require"`,
        },
      },
      {
        id: "sdk-prisma",
        title: "2. Connect from Node.js, Next.js or Prisma",
        summary:
          "SparrowX Cloud DB works with standard SQL drivers and ORMs — zero vendor lock-in.",
        code: {
          label: "src/db.ts",
          language: "typescript",
          snippet: `import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 15,
});

const { rows } = await pool.query("SELECT NOW() AS server_time;");
console.log(rows[0]);`,
        },
      },
      {
        id: "rest-api",
        title: "3. Instant SparrowX Data API",
        summary:
          "Query any table in your public schema over HTTPS using your personal SparrowX API key generated in Studio Settings.",
        code: {
          label: "curl",
          language: "bash",
          snippet: `curl -s "https://api.sparrowx.net/rest/v1/projects?select=*&limit=20" \\
  -H "apikey: spx_live_your_personal_key" \\
  -H "Authorization: Bearer spx_live_your_personal_key"`,
        },
      },
      {
        id: "pgvector",
        title: "4. Built-In Vector & Semantic Search",
        summary:
          "Run fast vector similarity search directly inside your SparrowX Cloud DB tables.",
        code: {
          label: "SQL Editor",
          language: "sql",
          snippet: `CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  embedding VECTOR(1536)
);

CREATE INDEX ON documents USING hnsw (embedding vector_cosine_ops);`,
        },
      },
      {
        id: "backups-cli",
        title: "5. Automated Backups & SQL CLI",
        summary:
          "Manage tables, trigger logical backups, and inspect live row counts directly using standard PostgreSQL tools and SparrowX Cloud DB Studio.",
        code: {
          label: "PostgreSQL CLI Backup",
          language: "bash",
          snippet: `# Export a compressed logical backup of your SparrowX Cloud DB
pg_dump "$DATABASE_URL" --format=custom --file=sparrowx-backup.dump

# Restore to a target database
pg_restore --dbname="$DATABASE_URL" sparrowx-backup.dump`,
        },
      },
    ],
  },

  infra: {
    id: "infra",
    name: "SparrowX Cloud Infra",
    tagline: "Bare Metal, Dedicated Servers, KVM NVMe VPS, SparrowX Cloud Panel & SparrowX Pay",
    domain: "infra.sparrowx.net",
    launchPath: "/infra",
    logo: "/logos/sparrowx-main.png",
    accentClass: "text-sky-400",
    badgeClass: "bg-sky-500/15 border-sky-400/35 text-sky-300",
    sections: [
      {
        id: "deploy",
        title: "1. Deploying Dedicated & Cloud VPS Servers",
        summary:
          "Choose from Dedicated Servers or zero-oversell Cloud VPS plans at https://infra.sparrowx.net, configure your hostname, OS image, and region, then complete checkout with SparrowX Pay.",
        bullets: [
          "Supported OS images with instant SparrowX Auto-Provision templates.",
          "After checkout completes, your server appears immediately inside the SparrowX Cloud Panel (/infra/dashboard).",
          "Zero mock servers: the dashboard remains empty until you provision your first real server.",
        ],
      },
      {
        id: "cloud-panel-controls",
        title: "2. Real-Time Cloud Panel & Telemetry",
        summary:
          "Manage server power state (start, stop, reboot), trigger 1-click automated OS reinstalls, create point-in-time snapshots, and monitor live CPU, RAM, and NVMe telemetry directly from /infra/dashboard.",
        bullets: [
          "Instant browser VNC/SSH console access without installing extra client software.",
          "Automated dedicated IPv4 assignment with always-on SparrowX Filtration System DDoS protection.",
          "One-click diagnostics and automated recovery for boot, network, and firewall checks.",
        ],
      },
      {
        id: "ssh-network",
        title: "3. Browser SSH, SSH Keys & Reverse DNS",
        summary:
          "Manage root access, inject SSH public keys, rotate passwords, and configure IPv4/IPv6 rDNS records directly from /infra/dashboard.",
        code: {
          label: "Generate SSH Key",
          language: "bash",
          snippet: `ssh-keygen -t ed25519 -C "ops@yourdomain.com"
cat ~/.ssh/id_ed25519.pub   # Paste into Cloud Panel -> SSH & Web Terminal`,
        },
      },
      {
        id: "upi-autopay",
        title: "4. Unified SparrowX Pay & Wallet Billing",
        summary:
          "Top up SparrowCoins or pay invoices directly via SparrowX Pay (UPI, cards, and netbanking) with automatic confirmation across Cloud Infra, Cloud DB, and Game Hosting.",
        bullets: [
          "1 SparrowCoin = ₹1 INR with instant ledger reconciliation and GST-ready invoices.",
          "Enable or disable auto-renewal per server anytime inside Billing & Subscriptions.",
        ],
      },
    ],
  },

  game: {
    id: "game",
    name: "SparrowX Game Hosting",
    tagline: "Dedicated Low-Ping India Game Hosting on https://game.sparrowx.net",
    domain: "game.sparrowx.net",
    launchPath: "https://game.sparrowx.net",
    logo: "/logos/sparrowx-main.png",
    accentClass: "text-amber-400",
    badgeClass: "bg-amber-500/15 border-amber-400/35 text-amber-300",
    sections: [
      {
        id: "google-sso",
        title: "1. Unified Game Hosting Portal",
        summary:
          "SparrowX Game Hosting now runs on its dedicated platform at https://game.sparrowx.net with streamlined account access and instant deployment.",
        bullets: [
          "Visit https://game.sparrowx.net to deploy and manage your game servers.",
          "Dedicated high-frequency NVMe nodes in Mumbai with zero overselling.",
          "1 SparrowCoin = ₹1 INR with transparent, predictable billing.",
        ],
      },
      {
        id: "ptero-sso",
        title: "2. Built-In Game Control Panel",
        summary:
          "Manage your live console, SFTP file manager, scheduled backups, and startup settings directly from the SparrowX Game Platform.",
        bullets: [
          "Full live console, SFTP file manager, scheduled backups, and startup editor.",
          "Automated crash recovery and diagnostics built in.",
        ],
      },
      {
        id: "netsec-ddos",
        title: "3. SparrowX Filtration System (Always-On DDoS Protection)",
        summary:
          "Every hosted game node runs behind the SparrowX Filtration System to automatically drop flood attacks and keep latency steady.",
      },
    ],
  },

  drop: {
    id: "drop",
    name: "SparrowX Drop & Vault",
    tagline: "Zero-Login RAM Ephemeral Transfers & 10 GB Persistent Encrypted Cloud Vault",
    domain: "file.sparrowx.net",
    launchPath: "/drop",
    logo: "/logos/sparrowx-drop.png",
    accentClass: "text-violet-400",
    badgeClass: "bg-violet-500/15 border-violet-400/35 text-violet-300",
    sections: [
      {
        id: "ephemeral",
        title: "1. Zero-Login Ephemeral RAM Drops",
        summary:
          "Drop any file up to 100 MB at https://file.sparrowx.net without signing in. Files live strictly in volatile server memory and self-destruct automatically after download or expiry.",
      },
      {
        id: "vault",
        title: "2. Persistent 10 GB Encrypted Vault",
        summary:
          "Sign in with Google to unlock your persistent NVMe Vault with permanent shareable /f/<id> download links, instant revocation, and built-in payload malware scanning.",
      },
    ],
  },

  api: {
    id: "api",
    name: "SparrowX API Gateway",
    tagline: "Authenticated Private REST API, Scoped Keys & Unified SSO",
    domain: "api.sparrowx.net",
    launchPath: "/gateway",
    logo: "/logos/sparrowx-network.png",
    accentClass: "text-cyan-400",
    badgeClass: "bg-cyan-500/15 border-cyan-400/35 text-cyan-300",
    sections: [
      {
        id: "auth-headers",
        title: "1. Authentication & Personal API Keys",
        summary:
          "For security, SparrowX never exposes database schemas or endpoints anonymously. Sign in with Google at https://api.sparrowx.net to generate your personal `spx_` API key.",
        code: {
          label: "Authenticated Request",
          language: "bash",
          snippet: `curl -s "https://api.sparrowx.net/rest/v1/protected_services?select=id,name,endpoint" \\
  -H "apikey: spx_live_your_key" \\
  -H "Authorization: Bearer spx_live_your_key"`,
        },
      },
      {
        id: "client-protect-api",
        title: "2. Client VPS Protection API",
        summary:
          "Programmatically generate bound client VPS protection installers and collect 60-second health heartbeats.",
        code: {
          label: "Generate Protection Bundle",
          language: "bash",
          snippet: `curl -X POST "https://sparrowx.net/api/client-protect/generate" \\
  -H "Content-Type: application/json" \\
  -H "X-SparrowX-Admin-Key: $SPARROWX_ADMIN_API_KEY" \\
  -d '{"username":"acme_prod","email":"ops@acme.io","ports":"80,443","format":"script"}' \\
  -o sparrowx-protect-acme.sh`,
        },
      },
    ],
  },
};

export const SERVICE_DOC_LIST: ServiceDocSpec[] = [
  SERVICE_DOCS.db,
  ...(!IAAS_ONLY_REVIEW_MODE ? [SERVICE_DOCS.infra] : []),
  ...(!IAAS_ONLY_REVIEW_MODE ? [SERVICE_DOCS.game] : []),
  SERVICE_DOCS.drop,
  SERVICE_DOCS.api,
];

export function isValidServiceDocId(value: string): value is ServiceDocId {
  return value in SERVICE_DOCS;
}
