import {
  discordOAuthCredentials,
  env,
  githubOAuthCredentials,
  googleOAuthCredentials,
} from "@/services/platform/server/config.server";

export type SystemIntegrationId =
  | "postgres"
  | "postgrest"
  | "googleOAuth"
  | "githubOAuth"
  | "discordOAuth"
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
  isAdmin?: boolean;
  checkedAt: string;
  configuredCount: number;
  totalCount: number;
  integrations: Record<SystemIntegrationId, SystemIntegrationCheck>;
  list: SystemIntegrationCheck[];
}

/**
 * Inspects real runtime environment variables across all SparrowX services.
 * Never exposes secret values — returns only live configured booleans and
 * operator setup instructions (redacted for non-admin callers).
 */
export function getSystemConfigStatus(options?: {
  isAdmin?: boolean;
}): SystemConfigStatusPayload {
  const isAdmin = options?.isAdmin ?? true;
  const google = googleOAuthCredentials();
  const github = githubOAuthCredentials();
  const discord = discordOAuthCredentials();
  const smtpHost = (env("SMTP_HOST") || "").trim().toLowerCase();
  const isInternalSelfHostedSmtp = [
    "smtp",
    "sparrowx-smtp",
    "mail",
    "127.0.0.1",
    "localhost",
  ].includes(smtpHost);

  const items: SystemIntegrationCheck[] = [
    {
      id: "postgres",
      service: "SparrowX DB",
      label: "SparrowX DB Engine",
      configured: Boolean(
        env("DATABASE_URL") ||
          env("POSTGRES_HOST") ||
          env("PGHOST") ||
          env("POSTGRES_PASSWORD") ||
          env("PGPASSWORD"),
      ),
      envVars: ["POSTGRES_HOST", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB"],
      configureHint:
        "Configure SparrowX DB credentials (POSTGRES_HOST, POSTGRES_USER, POSTGRES_PASSWORD) in /opt/sparrowxdbs/.env to activate database provisioning, SQL Studio, and Realtime.",
    },
    {
      id: "postgrest",
      service: "SparrowX API",
      label: "SparrowX Data API",
      configured: Boolean(
        env("POSTGREST_URL") || env("POSTGREST_INTERNAL_URL") || env("SPARROWX_DB_REST_URL"),
      ),
      envVars: ["POSTGREST_INTERNAL_URL", "POSTGREST_URL"],
      configureHint:
        "Configure SparrowX API endpoint (POSTGREST_INTERNAL_URL) in .env to enable instant REST data endpoints.",
    },
    {
      id: "googleOAuth",
      service: "SparrowX Auth",
      label: "Google Sign-In",
      configured: Boolean(google.clientId && google.clientSecret),
      envVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      configureHint:
        "Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env to enable Google Sign-In.",
    },
    {
      id: "githubOAuth",
      service: "SparrowX Auth",
      label: "GitHub Sign-In & Repo Sync",
      configured: Boolean(github.clientId && github.clientSecret),
      envVars: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
      configureHint:
        "Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in .env to enable GitHub Sign-In and one-click repository imports.",
    },
    {
      id: "discordOAuth",
      service: "SparrowX Auth",
      label: "Discord Sign-In & Free Hosting Link",
      configured: Boolean(discord.clientId && discord.clientSecret),
      envVars: ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"],
      configureHint:
        "Configure DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in .env to enable Discord OAuth account linking for Free Hosting.",
    },
    {
      id: "smtp",
      service: "SparrowX Mail",
      label: "SparrowX Mail Delivery",
      configured: Boolean(
        smtpHost && (isInternalSelfHostedSmtp || (env("SMTP_USER") && env("SMTP_PASS"))),
      ),
      envVars: ["SMTP_HOST", "SMTP_PORT"],
      configureHint:
        "Configure self-hosted SparrowX Mail (SMTP_HOST=smtp) or external SMTP credentials in /etc/sparrowx/app.env to send verification codes and security alerts.",
    },
    {
      id: "pterodactyl",
      service: "SparrowX Game",
      label: "SparrowX Game Engine",
      configured: Boolean(env("PTERO_URL") && env("PTERO_APPLICATION_API_KEY")),
      envVars: ["PTERO_URL", "PTERO_APPLICATION_API_KEY"],
      configureHint:
        "Configure SparrowX Game node keys (PTERO_URL, PTERO_APPLICATION_API_KEY) in .env to provision and manage live game servers.",
    },
    {
      id: "pteroLiveUsage",
      service: "SparrowX Game",
      label: "SparrowX Game Telemetry",
      configured: Boolean(env("PTERO_CLIENT_API_KEY")),
      envVars: ["PTERO_CLIENT_API_KEY"],
      configureHint:
        "Configure SparrowX Game telemetry key (PTERO_CLIENT_API_KEY) in .env to enable live resource metrics and power controls.",
    },
    {
      id: "proxmox",
      service: "SparrowX Infra",
      label: "SparrowX Infra Compute",
      configured: Boolean(
        (env("PROXMOX_API_URL") || env("PVE_URL")) &&
          (env("PROXMOX_TOKEN_ID") || env("PVE_TOKEN_ID")) &&
          (env("PROXMOX_TOKEN_SECRET") || env("PVE_TOKEN_SECRET")),
      ),
      envVars: ["PROXMOX_API_URL", "PROXMOX_TOKEN_ID", "PROXMOX_TOKEN_SECRET"],
      configureHint:
        "Configure SparrowX Infra compute keys (PROXMOX_API_URL, PROXMOX_TOKEN_ID, PROXMOX_TOKEN_SECRET) in .env to provision live VMs and AI containers.",
    },
    {
      id: "redis",
      service: "SparrowX Deploy",
      label: "SparrowX Deploy Queue",
      configured: Boolean(env("REDIS_URL")),
      envVars: ["REDIS_URL"],
      configureHint:
        "Configure SparrowX Deploy queue URL (REDIS_URL) in .env to run distributed build workers.",
    },
    {
      id: "razorpay",
      service: "SparrowX Pay",
      label: "SparrowX Pay Checkout",
      configured: Boolean(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET")),
      envVars: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
      configureHint:
        "Configure SparrowX Pay checkout keys (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) in .env to accept instant card and UPI payments.",
    },
    {
      id: "upiBridge",
      service: "SparrowX Pay",
      label: "SparrowX Pay Direct UPI",
      configured: Boolean(env("SPARROWX_UPI_ID") && env("SPARROWX_UPI_BRIDGE_SECRET")),
      envVars: ["SPARROWX_UPI_ID", "SPARROWX_UPI_BRIDGE_SECRET"],
      configureHint:
        "Configure SparrowX Pay UPI keys (SPARROWX_UPI_ID, SPARROWX_UPI_BRIDGE_SECRET) in .env to verify instant UPI QR payments automatically.",
    },
    {
      id: "binancePay",
      service: "SparrowX Pay",
      label: "SparrowX Pay USDT",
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
        "Configure SparrowX Pay USDT keys and deposit address in .env to verify crypto top-ups automatically.",
    },
    {
      id: "geminiAi",
      service: "SparrowX AI",
      label: "SparrowX AI Engine",
      configured: Boolean(
        env("SPARROWX_AI_KEY") || env("GEMINI_API_KEY") || env("GOOGLE_AI_API_KEY"),
      ),
      envVars: ["SPARROWX_AI_KEY"],
      configureHint:
        "Configure SparrowX AI Engine key (SPARROWX_AI_KEY) in /etc/sparrowx/app.env to enable live SparrowX AI Carbon analysis and assistant features.",
    },
    {
      id: "discordWebhook",
      service: "SparrowX Shield",
      label: "SparrowX Alert Webhook",
      configured: Boolean((env("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL") && env("SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL")) || env("SPARROWX_DISCORD_WEBHOOK_URL")),
      envVars: ["SPARROWX_DISCORD_SECURITY_WEBHOOK_URL", "SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL"],
      configureHint:
        "Configure SparrowX Alert webhook URLs in .env to stream live security and billing alerts.",
    },
  ];

  const safeItems: SystemIntegrationCheck[] = isAdmin
    ? items
    : items.map((item) => ({
        ...item,
        envVars: [],
        configureHint: item.configured
          ? "Configured"
          : "This capability is currently unavailable. Please contact SparrowX support.",
      }));

  const integrations = {} as Record<SystemIntegrationId, SystemIntegrationCheck>;
  let configuredCount = 0;
  for (const item of safeItems) {
    integrations[item.id] = item;
    if (item.configured) configuredCount += 1;
  }

  return {
    ok: true,
    isAdmin,
    checkedAt: new Date().toISOString(),
    configuredCount,
    totalCount: safeItems.length,
    integrations,
    list: safeItems,
  };
}
