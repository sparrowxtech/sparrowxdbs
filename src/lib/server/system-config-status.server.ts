import { env, githubOAuthCredentials, googleOAuthCredentials } from "./config.server";

export type SystemIntegrationId =
  | "postgres"
  | "postgrest"
  | "googleOAuth"
  | "githubOAuth"
  | "smtp"
  | "pterodactyl"
  | "pteroLiveUsage"
  | "proxmox"
  | "redis"
  | "razorpay"
  | "upiBridge"
  | "binancePay"
  | "geminiAi"
  | "discordWebhook";

export interface SystemIntegrationCheck {
  id: SystemIntegrationId;
  service: string;
  label: string;
  configured: boolean;
  envVars: string[];
  configureHint: string;
}

export interface SystemConfigStatusPayload {
  ok: true;
  checkedAt: string;
  configuredCount: number;
  totalCount: number;
  integrations: Record<SystemIntegrationId, SystemIntegrationCheck>;
  list: SystemIntegrationCheck[];
}

/**
 * Inspects real runtime environment variables across all SparrowX services.
 * Never exposes secret values — returns only live configured booleans and
 * clear operator setup instructions so unconfigured capabilities always display
 * an honest "Not Configured" status instead of failing silently or faking data.
 */
export function getSystemConfigStatus(): SystemConfigStatusPayload {
  const google = googleOAuthCredentials();
  const github = githubOAuthCredentials();

  const items: SystemIntegrationCheck[] = [
    {
      id: "postgres",
      service: "Cloud DB",
      label: "PostgreSQL Primary Cluster",
      configured: Boolean(
        env("DATABASE_URL") ||
          env("POSTGRES_HOST") ||
          env("PGHOST") ||
          env("POSTGRES_PASSWORD") ||
          env("PGPASSWORD"),
      ),
      envVars: ["POSTGRES_HOST", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB"],
      configureHint:
        "Configure POSTGRES_HOST, POSTGRES_USER, and POSTGRES_PASSWORD in /opt/sparrowxdbs/.env to use Cloud DB provisioning, SQL Editor, and Realtime.",
    },
    {
      id: "postgrest",
      service: "Cloud DB & API Gateway",
      label: "PostgREST Instant Data API",
      configured: Boolean(
        env("POSTGREST_URL") || env("POSTGREST_INTERNAL_URL") || env("SPARROWX_DB_REST_URL"),
      ),
      envVars: ["POSTGREST_INTERNAL_URL", "POSTGREST_URL"],
      configureHint:
        "Configure POSTGREST_INTERNAL_URL (e.g. http://sparrowx-postgrest:3001) in .env to use auto-generated REST endpoints.",
    },
    {
      id: "googleOAuth",
      service: "Authentication",
      label: "Google OAuth 2.0 Sign-In",
      configured: Boolean(google.clientId && google.clientSecret),
      envVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      configureHint:
        "Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env to enable Google Sign-In.",
    },
    {
      id: "githubOAuth",
      service: "Authentication & Deploy",
      label: "GitHub OAuth & Repo Import",
      configured: Boolean(github.clientId && github.clientSecret),
      envVars: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
      configureHint:
        "Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in .env to enable GitHub Sign-In and one-click repository imports.",
    },
    {
      id: "smtp",
      service: "Email & Auth OTP",
      label: "SMTP Transactional Email",
      configured: Boolean(env("SMTP_HOST") && env("SMTP_USER") && env("SMTP_PASS")),
      envVars: ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"],
      configureHint:
        "Configure SMTP_HOST, SMTP_USER, and SMTP_PASS (or run deploy/smtp-setup.sh) to send verification OTP emails and security alerts.",
    },
    {
      id: "pterodactyl",
      service: "Game Hosting",
      label: "Game Panel Provisioning API",
      configured: Boolean(env("PTERO_URL") && env("PTERO_APPLICATION_API_KEY")),
      envVars: ["PTERO_URL", "PTERO_APPLICATION_API_KEY"],
      configureHint:
        "Configure PTERO_URL and PTERO_APPLICATION_API_KEY in .env to provision and manage live game servers.",
    },
    {
      id: "pteroLiveUsage",
      service: "Game Hosting",
      label: "Game Panel Live Power & Metrics",
      configured: Boolean(env("PTERO_CLIENT_API_KEY")),
      envVars: ["PTERO_CLIENT_API_KEY"],
      configureHint:
        "Configure PTERO_CLIENT_API_KEY in .env to enable live CPU/RAM usage telemetry and remote start/restart controls.",
    },
    {
      id: "proxmox",
      service: "Cloud Infra & AI Hosting",
      label: "Proxmox VE KVM Hypervisor API",
      configured: Boolean(
        (env("PROXMOX_API_URL") || env("PVE_URL")) &&
          (env("PROXMOX_TOKEN_ID") || env("PVE_TOKEN_ID")) &&
          (env("PROXMOX_TOKEN_SECRET") || env("PVE_TOKEN_SECRET")),
      ),
      envVars: ["PROXMOX_API_URL", "PROXMOX_TOKEN_ID", "PROXMOX_TOKEN_SECRET"],
      configureHint:
        "Configure PROXMOX_API_URL, PROXMOX_TOKEN_ID, and PROXMOX_TOKEN_SECRET in .env to provision live KVM VMs and AI containers.",
    },
    {
      id: "redis",
      service: "Deploy PaaS",
      label: "Redis Build Queue Worker",
      configured: Boolean(env("REDIS_URL")),
      envVars: ["REDIS_URL"],
      configureHint:
        "Configure REDIS_URL in .env to run distributed BullMQ build workers (falls back to single-node local builds when unconfigured).",
    },
    {
      id: "razorpay",
      service: "Billing",
      label: "Razorpay Automated Checkout",
      configured: Boolean(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET")),
      envVars: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
      configureHint:
        "Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env to accept automated Razorpay card and UPI mandate payments.",
    },
    {
      id: "upiBridge",
      service: "Billing",
      label: "Direct UPI Auto-Verification Bridge",
      configured: Boolean(env("SPARROWX_UPI_ID") && env("SPARROWX_UPI_BRIDGE_SECRET")),
      envVars: ["SPARROWX_UPI_ID", "SPARROWX_UPI_BRIDGE_SECRET"],
      configureHint:
        "Configure SPARROWX_UPI_ID and SPARROWX_UPI_BRIDGE_SECRET in .env to auto-verify instant UPI QR payments.",
    },
    {
      id: "binancePay",
      service: "Billing",
      label: "Binance USDT Deposit Verification",
      configured: Boolean(
        env("SPARROWX_BINANCE_API_KEY") &&
          env("SPARROWX_BINANCE_API_SECRET") &&
          (env("SPARROWX_BINANCE_USDT_TRC20") || env("SPARROWX_BINANCE_USDT_BEP20")),
      ),
      envVars: [
        "SPARROWX_BINANCE_API_KEY",
        "SPARROWX_BINANCE_API_SECRET",
        "SPARROWX_BINANCE_USDT_TRC20",
      ],
      configureHint:
        "Configure SPARROWX_BINANCE_API_KEY, SPARROWX_BINANCE_API_SECRET, and a USDT deposit address in .env to accept crypto top-ups.",
    },
    {
      id: "geminiAi",
      service: "AI Brain & Guardrails",
      label: "Gemini AI Security & SQL Copilot",
      configured: Boolean(env("GEMINI_API_KEY") || env("GOOGLE_AI_API_KEY")),
      envVars: ["GEMINI_API_KEY"],
      configureHint:
        "Configure GEMINI_API_KEY in .env (or AI Brain Settings) to enable live LLM security analysis and SQL generation.",
    },
    {
      id: "discordWebhook",
      service: "Shield SOC & Alerts",
      label: "Discord Live Telemetry Webhook",
      configured: Boolean((env("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL") && env("SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL")) || env("SPARROWX_DISCORD_WEBHOOK_URL")),
      envVars: ["SPARROWX_DISCORD_SECURITY_WEBHOOK_URL", "SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL"],
      configureHint:
        "Configure SPARROWX_DISCORD_WEBHOOK_URL in .env to stream real-time WAF blocks and billing alerts to Discord.",
    },
  ];

  const integrations = {} as Record<SystemIntegrationId, SystemIntegrationCheck>;
  let configuredCount = 0;
  for (const item of items) {
    integrations[item.id] = item;
    if (item.configured) configuredCount += 1;
  }

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    configuredCount,
    totalCount: items.length,
    integrations,
    list: items,
  };
}
