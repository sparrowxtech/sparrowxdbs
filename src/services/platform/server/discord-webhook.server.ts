import os from "node:os";
import { env } from "@/services/platform/server/config.server";

/**
 * SparrowX Discord Diagnostic & Telemetry Pipeline — Dual-Channel Architecture
 *
 *  PIPELINE STAGES:
 *    1. Noise Gate        — Drops benign browser/extension/unload noise before formatting.
 *    2. Fingerprinting    — Normalizes volatile IDs, timestamps & hashes into a stable root-cause key.
 *    3. Smart Dedupe &    — Coalesces duplicate bursts (5m window for errors/system, 60s for events),
 *       429 Circuit Guard   counts suppressed repeats, and honours Discord Retry-After headers.
 *    4. Diagnostic        — Auto-populates structured root-cause guidance:
 *       Enrichment          📍 Where It Happened · ❓ Why Shown · 📖 What It Means · 🛠️ How To Fix
 *    5. Secret Redaction  — Scrubs tokens, passwords, keys, cookies & neutralizes @everyone mentions.
 *
 *  ROUTING:
 *    DEPLOY             (SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL)
 *      deploy (falls back to security / general webhook when unset)
 *    SECURITY / SYSTEM  (SPARROWX_DISCORD_SECURITY_WEBHOOK_URL)
 *      emergency · security · error · system · auth · audit
 *    BUSINESS           (SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL)
 *      form · account · billing
 */
export type DiscordTelemetryCategory =
  | "emergency"
  | "security"
  | "error"
  | "system"
  | "auth"
  | "deploy"
  | "audit"
  | "form"
  | "account"
  | "billing";

export type DiscordTelemetrySeverity = "critical" | "high" | "medium" | "info";

export type DiscordChannel = "security" | "business" | "deploy";

export interface DiscordDiagnosticExplanation {
  location: string;
  whyShown: string;
  meaning: string;
  howToFix: string;
  errorCode?: string | undefined;
}

export interface DiscordTelemetryPayload {
  category: DiscordTelemetryCategory;
  severity?: DiscordTelemetrySeverity | undefined;
  title: string;
  description?: string | undefined;
  service?: string | undefined;
  fields?: Record<string, unknown> | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
  url?: string | undefined;
  /** Exact file, module, API route, or host where the event/error occurred. */
  location?: string | undefined;
  /** Why the pipeline triggered and surfaced this alert. */
  whyShown?: string | undefined;
  /** Plain-English explanation of operational or user impact. */
  meaning?: string | undefined;
  /** Actionable steps, CLI commands, or configuration checks to resolve it. */
  howToFix?: string | undefined;
  /** Optional stable error/rule code (e.g. SPX_PVE_401, WAF_SQLI). */
  errorCode?: string | undefined;
  /** Optional stack trace or raw error log excerpt (rendered inside a code block). */
  stackTrace?: string | undefined;
  /** Optional dedupe key; volatile IDs are automatically normalized to prevent flood bypass. */
  dedupeKey?: string | undefined;
}

const BUSINESS_CATEGORIES = new Set<DiscordTelemetryCategory>(["form", "account", "billing"]);

export function resolveDiscordChannel(category: DiscordTelemetryCategory): DiscordChannel {
  if (category === "deploy") return "deploy";
  return BUSINESS_CATEGORIES.has(category) ? "business" : "security";
}

const WEBHOOK_URL_RE =
  /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/;

export function isValidDiscordWebhookUrl(url: string | undefined | null): url is string {
  return Boolean(url && WEBHOOK_URL_RE.test(url.trim()));
}

export function resolveDiscordWebhookUrl(channel: DiscordChannel): string | null {
  const candidate =
    channel === "deploy"
      ? env("SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL") ||
        env("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL") ||
        env("SPARROWX_DISCORD_WEBHOOK_URL")
      : (channel === "business"
          ? env("SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL")
          : env("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL")) ||
        env("SPARROWX_DISCORD_WEBHOOK_URL");
  return isValidDiscordWebhookUrl(candidate) ? candidate.trim() : null;
}

const REDACT_KEY_RE =
  /(pass|secret|token|apikey|api_key|authorization|cookie|cvv|card|otp|private|hash|session)/i;

const INLINE_SECRET_VALUE_RE =
  /(Bearer\s+[A-Za-z0-9._~+/=-]{12,}|PVEAPIToken=[^\s"']+|ptla_[A-Za-z0-9]{12,}|ptlc_[A-Za-z0-9]{12,}|spx_(?:live|tenant|test)_[A-Za-z0-9_-]{8,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+)/gi;

function scrubInlineSecrets(input: string): string {
  return input.replace(INLINE_SECRET_VALUE_RE, "[REDACTED_SECRET]");
}

function neutralizeMentions(input: string): string {
  return scrubInlineSecrets(input)
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .replace(/<@!?\d+>|<@&\d+>/g, "[mention]");
}

const BENIGN_NOISE_PATTERNS: RegExp[] = [
  /ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/i,
  /^Script error\.?$/i,
  /^(?:AbortError|TimeoutError):\s*(?:The operation was aborted|signal is aborted)/i,
  /The user aborted a request/i,
  /(?:chrome|moz|safari-web)-extension:\/\//i,
  /Non-Error promise rejection captured with value:\s*(?:undefined|null|Object Not Found)/i,
  /Loading chunk [\w-]+ failed/i,
];

/** Stage 1: Filters out harmless browser extension / cancelled-fetch / ResizeObserver noise. */
export function isBenignTelemetryNoise(payload: DiscordTelemetryPayload): boolean {
  if (payload.category !== "error" && payload.category !== "system") return false;
  const hay = `${payload.title || ""}\n${payload.description || ""}\n${payload.stackTrace || ""}`;
  return BENIGN_NOISE_PATTERNS.some((rx) => rx.test(hay));
}

/**
 * Stage 2: Normalizes dynamic IDs, timestamps, UUIDs, and ephemeral reference codes
 * so identical underlying errors share one deterministic deduplication fingerprint.
 */
export function normalizeFingerprintSegment(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bspx-(?:err|log|ord)-[a-z0-9-]+/gi, "spx-id")
    .replace(/\b(?:inc|aud)-[a-z0-9-]+/gi, "evt-id")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/\b\d{10,14}\b/g, "<ts>")
    .replace(/\([a-z0-9_-]{8,}\)/gi, "(<id>)")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export function buildEventFingerprint(payload: DiscordTelemetryPayload): string {
  if (payload.dedupeKey) {
    return `${payload.category}:${normalizeFingerprintSegment(payload.dedupeKey)}`;
  }
  const normService = normalizeFingerprintSegment(payload.service || "core");
  const normTitle = normalizeFingerprintSegment(payload.title || "event");
  // Errors & system alerts deduplicate globally by root cause (not per visitor IP!)
  if (payload.category === "error" || payload.category === "system" || payload.category === "audit") {
    const routePart = payload.url ? normalizeFingerprintSegment(payload.url.split("?")[0] || "") : "";
    return `${payload.category}:${normService}:${normTitle}:${routePart}`.slice(0, 260);
  }
  return `${payload.category}:${normService}:${normTitle}:${payload.ip ?? ""}`.slice(0, 260);
}

function extractTopStackLocation(text?: string): string | null {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const m =
      line.match(/at\s+(?:[^\s(]+\s+\()?((?:src|ovh|deploy|worker|https?:\/\/)[^)\s]+)\)?/i) ||
      line.match(/((?:src|ovh|deploy|worker)\/[A-Za-z0-9_./-]+:\d+(?::\d+)?)/);
    if (m?.[1]) {
      return m[1].replace(/^https?:\/\/[^/]+/, "");
    }
  }
  return null;
}

/**
 * Stage 4: Synthesizes clear, actionable diagnostic details explaining:
 *  - WHERE the error/event is happening
 *  - WHY the pipeline is showing it
 *  - WHAT it means for users/infrastructure
 *  - HOW TO FIX it step-by-step
 */
export function explainDiscordTelemetryEvent(
  payload: DiscordTelemetryPayload,
): DiscordDiagnosticExplanation | null {
  const isDiagnosticCategory =
    payload.category === "error" ||
    payload.category === "emergency" ||
    payload.category === "security" ||
    payload.category === "system" ||
    (payload.category === "deploy" &&
      (payload.severity === "critical" ||
        payload.severity === "high" ||
        /fail|error|timeout|denied/i.test(payload.title)));

  const hasExplicit =
    Boolean(payload.location) ||
    Boolean(payload.whyShown) ||
    Boolean(payload.meaning) ||
    Boolean(payload.howToFix);

  if (!isDiagnosticCategory && !hasExplicit) {
    return null;
  }

  const combined = `${payload.service || ""} ${payload.title || ""} ${payload.description || ""} ${JSON.stringify(payload.fields || {})}`;
  const stackLoc =
    extractTopStackLocation(payload.stackTrace) || extractTopStackLocation(payload.description);
  const fieldRoute =
    typeof payload.fields?.Route === "string"
      ? payload.fields.Route
      : typeof payload.fields?.Page === "string"
        ? payload.fields.Page
        : undefined;
  const urlPath = (() => {
    if (!payload.url) return undefined;
    try {
      const u = new URL(payload.url);
      return `${u.host}${u.pathname}`;
    } catch {
      return payload.url;
    }
  })();

  let inferredLocation =
    payload.location ||
    [
      payload.service ? `Service: ${payload.service}` : null,
      stackLoc ? `Source: ${stackLoc}` : null,
      urlPath ? `Endpoint: ${urlPath}` : fieldRoute ? `Route: ${fieldRoute}` : null,
    ]
      .filter(Boolean)
      .join(" · ") ||
    "SparrowX Server Runtime";

  let whyShown =
    payload.whyShown ||
    (payload.category === "emergency"
      ? "An operator or tenant explicitly triggered an Under-Attack SOS emergency escalation."
      : payload.category === "security"
        ? "A live security policy, rate limiter, authentication guard, or Edge WAF rule intercepted a suspicious request."
        : payload.category === "deploy"
          ? "An automated server/container provisioning workflow exited with a non-zero or rejected API state."
          : payload.category === "system"
            ? "A server-side infrastructure health monitor detected a degraded daemon, container, or upstream dependency."
            : "An unhandled runtime exception or failed API diagnostic check was captured by the error pipeline.");

  let meaning =
    payload.meaning ||
    "The affected request or background task did not complete normally; active guards kept the rest of the platform isolated.";

  let howToFix =
    payload.howToFix ||
    "Inspect the location and error trace below, verify `/api/system/config-status`, and run `sudo sparrowx-doctor` on the host if service containers need reconciliation.";

  let errorCode = payload.errorCode;

  // Domain-specific root-cause rules
  if (/proxmox|pve|vmid|cloud-?init|ovh.*ip.*pool|vmbr/i.test(combined)) {
    inferredLocation =
      payload.location ||
      `src/services/infra/server/proxmox.server.ts · Node: ${String(payload.fields?.Node || env("PROXMOX_NODE") || "spa")}`;
    if (/401|403|permission|token|unauthorized|authentication/i.test(combined)) {
      errorCode = errorCode || "SPX_PROXMOX_AUTH";
      whyShown =
        payload.whyShown ||
        "Proxmox VE rejected the `PVEAPIToken` header (expired token secret or missing ACL under Privilege Separation).";
      meaning =
        payload.meaning ||
        "Automated KVM VPS/VDS Cloud-Init cloning and power controls cannot execute on Proxmox node `spa` until token permissions are valid.";
      howToFix =
        payload.howToFix ||
        "1. Update `PROXMOX_TOKEN_ID` & `PROXMOX_TOKEN_SECRET` in `/etc/sparrowx/app.env` (or `sudo sparrowx-vault set PROXMOX_TOKEN_SECRET=<secret>`).\n2. In Proxmox UI -> Datacenter -> Permissions -> Add -> API Token Permission: grant `/` -> `Administrator` (or `PVEVMAdmin` + `PVEDatastoreAdmin` + `PVESDNAdmin`) to `dashboard@pve!webapp`.";
    } else if (/no proxmox cloud-init template|template.*not found/i.test(combined)) {
      errorCode = errorCode || "SPX_PROXMOX_TEMPLATE_MISSING";
      whyShown =
        payload.whyShown ||
        "Provisioner queried `/nodes/<node>/qemu` and found no matching VM template (`template=1`) for the requested OS.";
      meaning =
        payload.meaning ||
        "The customer's order is recorded safely, but VM cloning paused before disk allocation.";
      howToFix =
        payload.howToFix ||
        "Verify templates 9000-9030 on Proxmox node `spa` are converted to Templates (`qm template <vmid>`), and ensure the API token has `VM.Audit` + `VM.Clone` permissions on `/`.";
    } else if (/no free ovh tunnel|awaiting_ip|ip pool/i.test(combined)) {
      errorCode = errorCode || "SPX_OVH_IP_POOL_EMPTY";
      whyShown =
        payload.whyShown ||
        "All OVH Public IPv4 <-> Tunnel Private IP pairs in `infra_ip_pool` are currently assigned.";
      meaning =
        payload.meaning ||
        "New VPS orders queue in `awaiting_ip` state until at least one free IP pair is added.";
      howToFix =
        payload.howToFix ||
        "Open Cloud Infra Admin -> OVH IP Pool (or set `SPARROWX_OVH_IP_POOL` in `/etc/sparrowx/app.env`) and add free `public_ip=tunnel_ip` mappings.";
    } else if (/timed out|econnrefused|unreachable|fingerprint/i.test(combined)) {
      errorCode = errorCode || "SPX_PROXMOX_NETWORK_TLS";
      whyShown =
        payload.whyShown ||
        "TCP/TLS handshake from SparrowX app server to `PROXMOX_API_URL` (:8006) timed out or failed SHA-256 cert pinning.";
      meaning =
        payload.meaning ||
        "Live VM telemetry and Cloud-Init provisioning cannot reach the Proxmox hypervisor.";
      howToFix =
        payload.howToFix ||
        "Allow the SparrowX app server IP (`139.99.131.135`) on TCP port `8006` in Proxmox firewall, and verify `PROXMOX_TLS_FINGERPRINT` matches `openssl s_client -connect 139.99.105.149:8006 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256`.";
    }
  } else if (/pterodactyl|ptero|wings|egg|game deploy failed/i.test(combined)) {
    inferredLocation =
      payload.location || "src/services/game/server/ptero.server.ts · Game Panel (`game.panel.sparrowx.net`)";
    errorCode = errorCode || "SPX_PTERO_DEPLOY";
    whyShown =
      payload.whyShown ||
      "Pterodactyl Application/Client API returned an error during game server creation, startup sync, or node allocation.";
    meaning =
      payload.meaning ||
      "Game server deployment could not finish; any debited SparrowCoins were automatically refunded to the customer's wallet.";
    howToFix =
      payload.howToFix ||
      "1. Check Wings node heartbeat & free port allocations in `https://game.panel.sparrowx.net/admin/nodes`.\n2. Run `sudo sparrowx-eggs sync` on the host to ensure all 321 eggs & nests are synced.\n3. Verify `PTERO_APPLICATION_API_KEY` (`ptla_...`) has read/write permissions on Users, Nests, Eggs, Locations & Servers.";
  } else if (/postgresql|database cluster|postgrest|pgrst|pg_isready|sql query/i.test(combined)) {
    inferredLocation =
      payload.location ||
      "src/services/database/server/pg-provisioner.server.ts · Container `sparrowx-postgres` (:5432) / `sparrowx-postgrest` (:3001)";
    errorCode = errorCode || "SPX_DB_CLUSTER";
    whyShown =
      payload.whyShown ||
      "PostgreSQL 16 or PostgREST failed a health query, authentication check, or rate-limit guard.";
    meaning =
      payload.meaning ||
      "Database Studio queries or REST persistence temporarily fell back to in-memory cache or rejected abusive query bursts.";
    howToFix =
      payload.howToFix ||
      "Run `docker ps` to confirm `sparrowx-postgres` and `sparrowx-postgrest` are healthy, verify `POSTGRES_PASSWORD` matches in `/etc/sparrowx/app.env`, or run `sudo sparrowx-fix --auto`.";
  } else if (/edge waf|waf|sqli|xss|path traversal|blocked non-admin write/i.test(combined)) {
    inferredLocation =
      payload.location ||
      `src/services/security/server/edge-waf.server.ts · Target: ${urlPath || String(payload.fields?.Table || "Edge Ingress")}`;
    errorCode = errorCode || String(payload.fields?.Rule || "SPX_WAF_BLOCK");
    whyShown =
      payload.whyShown ||
      "SparrowX L7 Edge WAF or RBAC guard matched an exploit payload or unauthorized mutation attempt.";
    meaning =
      payload.meaning ||
      "The malicious or unauthorized HTTP request was blocked at the edge (HTTP 403) before touching tenant data. No action needed unless this is a false positive.";
    howToFix =
      payload.howToFix ||
      "If legitimate traffic was blocked, inspect the `Rule` & `RayID` in Shield SOC (`sec.sparrowx.net`) or whitelist the trusted origin IP. Otherwise no fix is required — defense worked as designed.";
  } else if (/master sso|failed sign|auth rate limit/i.test(combined)) {
    inferredLocation = payload.location || "src/routes/api/auth/master-sso.ts · Master SSO Identity";
    errorCode = errorCode || "SPX_AUTH_GUARD";
    whyShown =
      payload.whyShown ||
      "Repeated failed login credentials or authentication rate-limiting triggered on Master SSO.";
    meaning =
      payload.meaning ||
      "Invalid login attempts were rejected cleanly. If a real user is locked out, they may be entering a password on a Google/GitHub OAuth-only account.";
    howToFix =
      payload.howToFix ||
      "If reported by a customer, advise signing in via 'Continue with Google/GitHub' or resetting credentials; if brute-force from an unknown IP, Fail2Ban/WAF handles containment.";
  } else if (/unhandled ssr 500|uncaught server fetch|sparrowx ssr server|sparrowx edge server/i.test(combined)) {
    inferredLocation =
      payload.location ||
      `src/server.ts${stackLoc ? ` -> ${stackLoc}` : ""}${urlPath ? ` (${urlPath})` : ""}`;
    errorCode = errorCode || "SPX_SSR_500";
    whyShown =
      payload.whyShown ||
      "A server route handler or SSR render threw an uncaught exception that bubbled to the top-level HTTP boundary.";
    meaning =
      payload.meaning ||
      "The caller received the branded HTTP 500 recovery page instead of the requested route.";
    howToFix =
      payload.howToFix ||
      "Check the stack trace file/line below, inspect container logs with `docker logs --tail 80 sparrowx-app`, and verify required env vars in `/api/system/config-status`.";
  } else if (/sparrowx web client|react_error_boundary|window\.onerror|unhandledrejection/i.test(combined)) {
    inferredLocation =
      payload.location ||
      `Browser Client${fieldRoute ? ` (${fieldRoute})` : urlPath ? ` (${urlPath})` : ""}${stackLoc ? ` · ${stackLoc}` : ""}`;
    errorCode = errorCode || "SPX_CLIENT_RUNTIME";
    whyShown =
      payload.whyShown ||
      "A browser React Error Boundary or unhandled client exception occurred during UI rendering.";
    meaning =
      payload.meaning ||
      "One client browser tab encountered a UI crash and was shown the 'Reset Session & Reload' recovery screen.";
    howToFix =
      payload.howToFix ||
      "Inspect the component stack trace and `Route` field below. If caused by stale cached chunks after a deploy, hard-refreshing or clicking 'Reset Session & Reload' clears old bundle state.";
  }

  return {
    location: inferredLocation,
    whyShown,
    meaning,
    howToFix,
    ...(errorCode ? { errorCode } : {}),
  };
}

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean | undefined;
}

export interface DiscordEmbed {
  author?: { name: string; icon_url?: string | undefined; url?: string | undefined } | undefined;
  title?: string | undefined;
  description?: string | undefined;
  color?: number | undefined;
  fields?: DiscordEmbedField[] | undefined;
  footer?: { text: string; icon_url?: string | undefined } | undefined;
  timestamp?: string | undefined;
}

export interface DiscordWebhookPayload {
  username: string;
  avatar_url: string;
  allowed_mentions: { parse: string[] };
  content?: string | undefined;
  embeds: DiscordEmbed[];
}

export function resolveSparrowxLogoUrl(): string {
  const explicit = env("SPARROWX_DISCORD_AVATAR_URL")?.trim();
  if (explicit && explicit.startsWith("https://")) {
    return explicit;
  }
  const domain = env("SPARROWX_DOMAIN")?.trim().toLowerCase();
  if (
    domain &&
    domain !== "localhost" &&
    domain !== "127.0.0.1" &&
    domain !== "::1"
  ) {
    const cleanDomain = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (cleanDomain) {
      return `https://${cleanDomain}/sparrowx-logo.png`;
    }
  }
  return "https://sparrowx.net/sparrowx-logo.png";
}

function truncateClosingCodeFence(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return text.slice(0, maxLen);
  const reserve = text.includes("```") ? 5 : 1;
  let cut = text.slice(0, Math.max(0, maxLen - reserve)).trimEnd();
  const fenceCount = (cut.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) {
    cut = `${cut}\n\`\`\``;
  }
  return cut.length < maxLen ? `${cut}…` : `${cut.slice(0, maxLen - 1)}…`;
}

function computeEmbedLength(embed: DiscordEmbed): number {
  let total = 0;
  total += embed.author?.name?.length ?? 0;
  total += embed.title?.length ?? 0;
  total += embed.description?.length ?? 0;
  total += embed.footer?.text?.length ?? 0;
  for (const field of embed.fields ?? []) {
    total += field.name.length + field.value.length;
  }
  return total;
}

/**
 * Guarantees every Discord embed stays strictly within per-field limits and
 * safely under Discord's 6,000-character total embed ceiling (default 5,400).
 */
export function enforceDiscordEmbedBudget<T extends DiscordEmbed>(
  embed: T,
  maxTotalChars = 5400,
): T {
  const safe: DiscordEmbed = {
    ...embed,
    ...(embed.author
      ? {
          author: {
            ...embed.author,
            name: String(embed.author.name || "SparrowX").slice(0, 256),
          },
        }
      : {}),
    ...(embed.title !== undefined
      ? { title: String(embed.title).slice(0, 256) }
      : {}),
    ...(embed.description !== undefined
      ? { description: truncateClosingCodeFence(String(embed.description), 4096) }
      : {}),
    ...(embed.footer
      ? {
          footer: {
            ...embed.footer,
            text: String(embed.footer.text || "SparrowX").slice(0, 2048),
          },
        }
      : {}),
    ...(embed.fields
      ? {
          fields: embed.fields.slice(0, 25).map((f) => ({
            name: String(f.name || "Detail").slice(0, 256) || "Detail",
            value: truncateClosingCodeFence(String(f.value || "—"), 1024) || "—",
            ...(f.inline !== undefined ? { inline: Boolean(f.inline) } : {}),
          })),
        }
      : {}),
  };

  let total = computeEmbedLength(safe);
  if (total <= maxTotalChars) return safe as T;

  // 1. Trim overflow tail fields first (preserve leading structured blocks)
  if (safe.fields && safe.fields.length > 0) {
    while (total > maxTotalChars && safe.fields.length > 2) {
      const removed = safe.fields.pop();
      if (!removed) break;
      total -= removed.name.length + removed.value.length;
    }
  }

  // 2. Trim description if still over budget
  if (total > maxTotalChars && safe.description && safe.description.length > 200) {
    const excess = total - maxTotalChars;
    const nextLen = Math.max(200, safe.description.length - excess);
    safe.description = truncateClosingCodeFence(safe.description, nextLen);
    total = computeEmbedLength(safe);
  }

  // 3. Trim longest field values until strictly under maxTotalChars
  if (safe.fields) {
    let guard = 0;
    while (total > maxTotalChars && guard < 16) {
      guard += 1;
      let longestIdx = -1;
      let longestLen = 0;
      for (let i = 0; i < safe.fields.length; i += 1) {
        const len = safe.fields[i]!.value.length;
        if (len > longestLen) {
          longestLen = len;
          longestIdx = i;
        }
      }
      if (longestIdx === -1 || longestLen <= 60) break;
      const excess = total - maxTotalChars;
      const targetLen = Math.max(60, longestLen - excess);
      safe.fields[longestIdx]!.value = truncateClosingCodeFence(
        safe.fields[longestIdx]!.value,
        targetLen,
      );
      total = computeEmbedLength(safe);
    }
  }

  return safe as T;
}

function formatAdaptiveValue(rawVal: string): string {
  const cleaned = rawVal.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "—";
  if (/^https?:\/\/\S+$/i.test(cleaned)) {
    return `<${cleaned}>`;
  }
  if (cleaned.length <= 56 && !cleaned.includes("`")) {
    return `\`${cleaned}\``;
  }
  return cleaned;
}

/**
 * Groups key-value pairs into clean full-width Markdown bullet blocks (<= 980 chars each)
 * so embeds adapt cleanly on both mobile phones and wide desktop monitors.
 */
export function formatAdaptiveKeyValueFields(
  fields: Array<{ name: string; value: string }>,
  heading = "Details",
  maxBlocks = 2,
): DiscordEmbedField[] {
  const lines = fields
    .map((f) => {
      const k = f.name.replace(/\r?\n+/g, " ").trim();
      const v = formatAdaptiveValue(f.value);
      return `• **${k}:** ${v}`;
    })
    .filter(Boolean);

  if (lines.length === 0) return [];

  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    const safeLine = line.length > 940 ? `${line.slice(0, 939)}…` : line;
    const candidate = current ? `${current}\n${safeLine}` : safeLine;
    if (candidate.length <= 980) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      if (chunks.length >= maxBlocks) {
        current = "";
        break;
      }
      current = safeLine;
    }
  }
  if (current && chunks.length < maxBlocks) {
    chunks.push(current);
  }

  const droppedCount = (() => {
    const keptText = chunks.join("\n");
    const keptLines = keptText ? keptText.split("\n").length : 0;
    return Math.max(0, lines.length - keptLines);
  })();

  if (droppedCount > 0 && chunks.length > 0) {
    const lastIdx = chunks.length - 1;
    const suffix = `\n• _…and ${droppedCount} more field(s)_`;
    if (chunks[lastIdx]!.length + suffix.length <= 980) {
      chunks[lastIdx] = `${chunks[lastIdx]}${suffix}`;
    }
  }

  return chunks.map((value, idx) => ({
    name: chunks.length > 1 ? `${heading} (${idx + 1}/${chunks.length})` : heading,
    value,
    inline: false,
  }));
}

const CATEGORY_META: Record<
  DiscordTelemetryCategory,
  { color: number; icon: string; prefix: string; stageLabel: string }
> = {
  emergency: { color: 0xef4444, icon: "🚨", prefix: "EMERGENCY · UNDER ATTACK", stageLabel: "SOC P0 Escalation" },
  security: { color: 0xf97316, icon: "🛡️", prefix: "SECURITY DEFENSE", stageLabel: "Security & WAF Guard" },
  error: { color: 0xdc2626, icon: "💥", prefix: "DIAGNOSTIC ERROR", stageLabel: "Error Triage Pipeline" },
  system: { color: 0xf59e0b, icon: "⚙️", prefix: "INFRASTRUCTURE HEALTH", stageLabel: "System Watchdog" },
  auth: { color: 0x3b82f6, icon: "🔐", prefix: "IDENTITY & SSO", stageLabel: "Auth Audit Stream" },
  deploy: { color: 0x06b6d4, icon: "🚀", prefix: "PROVISIONING PIPELINE", stageLabel: "Cloud & Game Deploy" },
  audit: { color: 0xa855f7, icon: "📋", prefix: "SOC AUDIT TRAIL", stageLabel: "Immutable Ledger" },
  form: { color: 0x10b981, icon: "📩", prefix: "CLIENT INQUIRY", stageLabel: "Business Desk" },
  account: { color: 0x22c55e, icon: "🆕", prefix: "ACCOUNT CREATED", stageLabel: "Customer Onboarding" },
  billing: { color: 0xeab308, icon: "💳", prefix: "BILLING & LEDGER", stageLabel: "Revenue & Subscriptions" },
};

const SEVERITY_BADGE: Record<DiscordTelemetrySeverity, string> = {
  critical: "🔴 CRITICAL",
  high: "🟠 HIGH",
  medium: "🟡 MEDIUM",
  info: "🟢 INFO",
};

export function sanitizeTelemetryFields(
  fields?: Record<string, unknown>,
): Array<{ name: string; value: string; inline: boolean }> {
  if (!fields) return [];
  const result: Array<{ name: string; value: string; inline: boolean }> = [];
  for (const [key, rawVal] of Object.entries(fields)) {
    if (result.length >= 20) break;
    if (rawVal === undefined || rawVal === null || rawVal === "") continue;
    const safeKey = String(key).slice(0, 64);
    let serialized: string;
    try {
      serialized = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
    } catch {
      serialized = String(rawVal);
    }
    const safeVal = REDACT_KEY_RE.test(safeKey)
      ? "[REDACTED]"
      : scrubInlineSecrets(serialized).slice(0, 900);
    result.push({
      name: safeKey,
      value: safeVal || "—",
      inline: safeVal.length <= 28 && !safeVal.includes("\n"),
    });
  }
  return result;
}

interface DedupeEntry {
  lastSentAt: number;
  suppressedCount: number;
}

const recentFingerprints = new Map<string, DedupeEntry>();
const channelBudget: Record<DiscordChannel, number[]> = { security: [], business: [], deploy: [] };
const channelBackoffUntil: Record<DiscordChannel, number> = { security: 0, business: 0, deploy: 0 };

const ERROR_DEDUPE_WINDOW_MS = 5 * 60_000; // 5 min coalescing window for repeated errors/system/security noise
const DEFAULT_DEDUPE_WINDOW_MS = 60_000; // 60s for distinct business/deploy/auth events
const CHANNEL_MAX_PER_MIN = 18; // Conservative budget well under Discord's 30 req/min webhook limit

export function resetDiscordPipelineStateForTests(): void {
  recentFingerprints.clear();
  channelBudget.security = [];
  channelBudget.business = [];
  channelBudget.deploy = [];
  channelBackoffUntil.security = 0;
  channelBackoffUntil.business = 0;
  channelBackoffUntil.deploy = 0;
}

function getDedupeWindowMs(payload: DiscordTelemetryPayload): number {
  if (payload.category === "emergency") return 30_000;
  if (
    payload.category === "error" ||
    payload.category === "system" ||
    payload.category === "security" ||
    payload.category === "audit"
  ) {
    return ERROR_DEDUPE_WINDOW_MS;
  }
  return DEFAULT_DEDUPE_WINDOW_MS;
}

function evaluateRateAndDedupe(
  channel: DiscordChannel,
  fingerprint: string,
  windowMs: number,
): { drop: boolean; suppressedPrior: number; reason?: string } {
  const now = Date.now();

  if (now < channelBackoffUntil[channel]) {
    const existing = recentFingerprints.get(fingerprint);
    if (existing) existing.suppressedCount += 1;
    return { drop: true, suppressedPrior: 0, reason: "discord_429_backoff" };
  }

  if (recentFingerprints.size > 2000) {
    for (const [k, entry] of recentFingerprints) {
      if (now - entry.lastSentAt > ERROR_DEDUPE_WINDOW_MS * 2) {
        recentFingerprints.delete(k);
      }
    }
  }

  const existing = recentFingerprints.get(fingerprint);
  if (existing && now - existing.lastSentAt < windowMs) {
    existing.suppressedCount += 1;
    return { drop: true, suppressedPrior: existing.suppressedCount, reason: "deduped" };
  }

  const recentCalls = channelBudget[channel].filter((t) => now - t < 60_000);
  if (recentCalls.length >= CHANNEL_MAX_PER_MIN) {
    channelBudget[channel] = recentCalls;
    if (existing) existing.suppressedCount += 1;
    return { drop: true, suppressedPrior: 0, reason: "channel_budget_exceeded" };
  }

  const suppressedPrior = existing?.suppressedCount ?? 0;
  recentCalls.push(now);
  channelBudget[channel] = recentCalls;
  recentFingerprints.set(fingerprint, { lastSentAt: now, suppressedCount: 0 });
  return { drop: false, suppressedPrior };
}

export function buildDiscordTelemetryPayload(
  payload: DiscordTelemetryPayload,
  opts?: {
    channel?: DiscordChannel | undefined;
    eventId?: string | undefined;
    suppressedPrior?: number | undefined;
    hostTag?: string | undefined;
    timestampIso?: string | undefined;
  },
): DiscordWebhookPayload {
  const channel = opts?.channel ?? resolveDiscordChannel(payload.category);
  const eventId = opts?.eventId ?? `SPX-LOG-${Date.now().toString(36).toUpperCase()}`;
  const suppressedPrior = opts?.suppressedPrior ?? 0;
  const timestampIso = opts?.timestampIso ?? new Date().toISOString();
  const parsedMs = Date.parse(timestampIso);
  const unixSec = Math.floor((Number.isFinite(parsedMs) ? parsedMs : Date.now()) / 1000);
  const hostTag =
    opts?.hostTag ??
    (() => {
      try {
        return os.hostname().slice(0, 40);
      } catch {
        return "sparrowx-edge";
      }
    })();

  const severity: DiscordTelemetrySeverity =
    payload.severity ??
    (payload.category === "emergency"
      ? "critical"
      : payload.category === "error"
        ? "high"
        : "info");

  const meta = CATEGORY_META[payload.category] ?? CATEGORY_META.audit;
  const diagnosis = explainDiscordTelemetryEvent(payload);
  const logoUrl = resolveSparrowxLogoUrl();

  // Compact single-line status ribbon adapts cleanly across desktop & mobile
  const ribbonParts: string[] = [SEVERITY_BADGE[severity]];
  if (payload.service) {
    ribbonParts.push(`\`${neutralizeMentions(payload.service.slice(0, 48))}\``);
  }
  if (diagnosis?.errorCode) {
    ribbonParts.push(`\`${neutralizeMentions(diagnosis.errorCode.slice(0, 40))}\``);
  }
  ribbonParts.push(`<t:${unixSec}:R>`);
  if (suppressedPrior > 0) {
    ribbonParts.push(`🔁 \`+${suppressedPrior}\` merged`);
  }

  const descParts: string[] = [ribbonParts.join(" · ")];

  if (payload.description) {
    const rawDesc = neutralizeMentions(String(payload.description).trim());
    const looksLikeStack = /\n\s*at\s+|\bError:|\bException:/.test(rawDesc);
    if (looksLikeStack && !payload.stackTrace) {
      const lines = rawDesc.split(/\r?\n/);
      const headline = lines[0]?.slice(0, 260) || "";
      if (headline) descParts.push(`**Summary:** ${headline}`);
      const stackBody = lines.slice(0, 10).join("\n").slice(0, 800);
      descParts.push(`\`\`\`txt\n${stackBody}\n\`\`\``);
    } else {
      descParts.push(rawDesc.slice(0, 1000));
    }
  }

  if (payload.stackTrace) {
    const cleanStack = neutralizeMentions(
      payload.stackTrace.split(/\r?\n/).slice(0, 10).join("\n").slice(0, 800),
    );
    descParts.push(`\`\`\`txt\n${cleanStack}\n\`\`\``);
  }

  // Group context metadata into clean full-width Markdown bullet block(s)
  const sanitizedContext = sanitizeTelemetryFields({
    ...(payload.ip ? { "Client IP": payload.ip } : {}),
    ...(payload.url ? { Endpoint: payload.url } : {}),
    ...(payload.fields ?? {}),
    ...(payload.userAgent ? { "User-Agent": payload.userAgent.slice(0, 120) } : {}),
  }).map((f) => ({
    name: neutralizeMentions(f.name),
    value: neutralizeMentions(f.value),
  }));

  const structuredFields: DiscordEmbedField[] = formatAdaptiveKeyValueFields(
    sanitizedContext,
    "Details",
    2,
  );

  // Consolidate diagnostic guidance into 2 crisp full-width fields (instead of 4 verbose blocks)
  if (diagnosis) {
    const diagBody = [
      `**Where:** \`${neutralizeMentions(diagnosis.location).replace(/`/g, "'").slice(0, 220)}\``,
      `**Why:** ${neutralizeMentions(diagnosis.whyShown).slice(0, 320)}`,
      `**Impact:** ${neutralizeMentions(diagnosis.meaning).slice(0, 320)}`,
    ].join("\n");
    structuredFields.push(
      {
        name: "📍 Diagnosis",
        value: diagBody.slice(0, 980),
        inline: false,
      },
      {
        name: "🛠️ Recommended Fix",
        value: neutralizeMentions(diagnosis.howToFix).slice(0, 950),
        inline: false,
      },
    );
  }

  const embed = enforceDiscordEmbedBudget({
    author: {
      name: `SparrowX · ${meta.stageLabel}`,
      icon_url: logoUrl,
    },
    title: `${meta.icon} ${neutralizeMentions(String(payload.title || "Event")).slice(0, 140)}`,
    description: descParts.join("\n\n"),
    color: meta.color,
    fields: structuredFields,
    footer: {
      text: `${eventId} · ${hostTag} · ${
        channel === "deploy"
          ? "Server Deployments"
          : channel === "business"
            ? "Business Desk"
            : "SOC & Diagnostics"
      }`,
    },
    timestamp: timestampIso,
  });

  return {
    username:
      channel === "deploy"
        ? "SparrowX Server Deployments"
        : channel === "business"
          ? "SparrowX Business Desk"
          : "SparrowX Operations & SOC",
    avatar_url: logoUrl,
    allowed_mentions: { parse: [] },
    ...(payload.category === "emergency"
      ? { content: "**URGENT: UNDER ATTACK EMERGENCY REPORT**" }
      : {}),
    embeds: [embed],
  };
}

export async function sendDiscordTelemetry(
  payload: DiscordTelemetryPayload,
): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  channel?: DiscordChannel;
  suppressed?: boolean;
  eventId?: string;
}> {
  const channel = resolveDiscordChannel(payload.category);
  const eventId = `SPX-LOG-${Date.now().toString(36).toUpperCase()}`;

  if (isBenignTelemetryNoise(payload)) {
    return { ok: true, status: 202, channel, suppressed: true, eventId };
  }

  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return { ok: true, status: 204, channel, eventId };
  }

  const webhookUrl = resolveDiscordWebhookUrl(channel);
  if (!webhookUrl) {
    return { ok: false, error: `Discord ${channel} webhook URL not configured`, channel, eventId };
  }

  const fingerprint = buildEventFingerprint(payload);
  const gate = evaluateRateAndDedupe(channel, fingerprint, getDedupeWindowMs(payload));
  if (gate.drop) {
    return { ok: true, status: 202, channel, suppressed: true, eventId };
  }

  const body = buildDiscordTelemetryPayload(payload, {
    channel,
    eventId,
    suppressedPrior: gate.suppressedPrior,
  });

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 429) {
      const retryHeader = Number(res.headers.get("retry-after") || 0);
      let retryMs = retryHeader > 0 ? retryHeader * 1000 : 30_000;
      try {
        const rateJson = (await res.json()) as { retry_after?: number };
        if (typeof rateJson.retry_after === "number" && rateJson.retry_after > 0) {
          retryMs = Math.ceil(rateJson.retry_after * 1000);
        }
      } catch {
        // use header/default backoff
      }
      channelBackoffUntil[channel] = Date.now() + Math.min(Math.max(retryMs, 5_000), 300_000);
    }

    return { ok: res.ok, status: res.status, channel, eventId };
  } catch {
    return { ok: false, error: "Discord webhook dispatch failed", channel, eventId };
  }
}

/** Fire-and-forget helper for server code paths that must never block or throw on telemetry. */
export function emitServerTelemetry(payload: DiscordTelemetryPayload): void {
  void sendDiscordTelemetry(payload).catch(() => {});
}
