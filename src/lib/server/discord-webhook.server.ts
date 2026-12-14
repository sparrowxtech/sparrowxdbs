import os from "node:os";
import { env } from "./config.server";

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
 *    SECURITY / SYSTEM  (SPARROWX_DISCORD_SECURITY_WEBHOOK_URL)
 *      emergency · security · error · system · auth · deploy · audit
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

export type DiscordChannel = "security" | "business";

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
  return BUSINESS_CATEGORIES.has(category) ? "business" : "security";
}

const WEBHOOK_URL_RE =
  /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/;

export function isValidDiscordWebhookUrl(url: string | undefined | null): url is string {
  return Boolean(url && WEBHOOK_URL_RE.test(url.trim()));
}

export function resolveDiscordWebhookUrl(channel: DiscordChannel): string | null {
  const primary =
    channel === "business"
      ? env("SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL")
      : env("SPARROWX_DISCORD_SECURITY_WEBHOOK_URL");
  const candidate = primary || env("SPARROWX_DISCORD_WEBHOOK_URL");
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
      `src/lib/server/proxmox.server.ts · Node: ${String(payload.fields?.Node || env("PROXMOX_NODE") || "spa")}`;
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
      payload.location || "src/lib/server/ptero.server.ts · Game Panel (`game.panel.sparrowx.net`)";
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
      "src/lib/server/pg-provisioner.server.ts · Container `sparrowx-postgres` (:5432) / `sparrowx-postgrest` (:3001)";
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
      `src/lib/server/edge-waf.server.ts · Target: ${urlPath || String(payload.fields?.Table || "Edge Ingress")}`;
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

const CATEGORY_META: Record<
  DiscordTelemetryCategory,
  { color: number; prefix: string; stageLabel: string }
> = {
  emergency: { color: 0xef4444, prefix: "🚨 EMERGENCY · UNDER ATTACK", stageLabel: "SOC P0 Escalation" },
  security: { color: 0xf97316, prefix: "🛡️ SECURITY DEFENSE", stageLabel: "Security & WAF Guard" },
  error: { color: 0xdc2626, prefix: "💥 DIAGNOSTIC ERROR", stageLabel: "Error Triage Pipeline" },
  system: { color: 0xf59e0b, prefix: "⚙️ INFRASTRUCTURE HEALTH", stageLabel: "System Watchdog" },
  auth: { color: 0x3b82f6, prefix: "🔐 IDENTITY & SSO", stageLabel: "Auth Audit Stream" },
  deploy: { color: 0x06b6d4, prefix: "🚀 PROVISIONING PIPELINE", stageLabel: "Cloud & Game Deploy" },
  audit: { color: 0xa855f7, prefix: "📋 SOC AUDIT TRAIL", stageLabel: "Immutable Ledger" },
  form: { color: 0x10b981, prefix: "📩 CLIENT INQUIRY", stageLabel: "Business Desk" },
  account: { color: 0x22c55e, prefix: "🆕 ACCOUNT CREATED", stageLabel: "Customer Onboarding" },
  billing: { color: 0xeab308, prefix: "💳 BILLING & LEDGER", stageLabel: "Revenue & Subscriptions" },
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
    result.push({ name: safeKey, value: safeVal || "—", inline: safeVal.length <= 64 });
  }
  return result;
}

interface DedupeEntry {
  lastSentAt: number;
  suppressedCount: number;
}

const recentFingerprints = new Map<string, DedupeEntry>();
const channelBudget: Record<DiscordChannel, number[]> = { security: [], business: [] };
const channelBackoffUntil: Record<DiscordChannel, number> = { security: 0, business: 0 };

const ERROR_DEDUPE_WINDOW_MS = 5 * 60_000; // 5 min coalescing window for repeated errors/system/security noise
const DEFAULT_DEDUPE_WINDOW_MS = 60_000; // 60s for distinct business/deploy/auth events
const CHANNEL_MAX_PER_MIN = 18; // Conservative budget well under Discord's 30 req/min webhook limit

export function resetDiscordPipelineStateForTests(): void {
  recentFingerprints.clear();
  channelBudget.security = [];
  channelBudget.business = [];
  channelBackoffUntil.security = 0;
  channelBackoffUntil.business = 0;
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

  const severity: DiscordTelemetrySeverity =
    payload.severity ??
    (payload.category === "emergency"
      ? "critical"
      : payload.category === "error"
        ? "high"
        : "info");

  const meta = CATEGORY_META[payload.category] ?? CATEGORY_META.audit;
  const diagnosis = explainDiscordTelemetryEvent(payload);

  // Build clean, scannable description + optional fenced stack/error excerpt
  const descParts: string[] = [];
  if (payload.description) {
    const rawDesc = neutralizeMentions(String(payload.description).trim());
    const looksLikeStack = /\n\s*at\s+|\bError:|\bException:/.test(rawDesc);
    if (looksLikeStack && !payload.stackTrace) {
      const lines = rawDesc.split(/\r?\n/);
      const headline = lines[0]?.slice(0, 300) || "";
      if (headline) descParts.push(`**Summary:** ${headline}`);
      descParts.push(`\`\`\`txt\n${lines.slice(0, 12).join("\n").slice(0, 1100)}\n\`\`\``);
    } else {
      descParts.push(rawDesc.slice(0, 1200));
    }
  }
  if (payload.stackTrace) {
    const cleanStack = neutralizeMentions(
      payload.stackTrace.split(/\r?\n/).slice(0, 12).join("\n").slice(0, 1100),
    );
    descParts.push(`\`\`\`txt\n${cleanStack}\n\`\`\``);
  }

  const structuredFields: Array<{ name: string; value: string; inline: boolean }> = [];

  // Top metadata row (compact 3-column inline badges)
  structuredFields.push({
    name: "Severity",
    value: SEVERITY_BADGE[severity],
    inline: true,
  });
  if (payload.service) {
    structuredFields.push({
      name: "Subsystem",
      value: neutralizeMentions(payload.service.slice(0, 80)),
      inline: true,
    });
  }
  if (diagnosis?.errorCode) {
    structuredFields.push({
      name: "Diagnostic Code",
      value: `\`${neutralizeMentions(diagnosis.errorCode.slice(0, 48))}\``,
      inline: true,
    });
  } else if (gate.suppressedPrior > 0) {
    structuredFields.push({
      name: "Coalesced Burst",
      value: `+${gate.suppressedPrior} identical event(s) merged`,
      inline: true,
    });
  }

  if (gate.suppressedPrior > 0 && diagnosis?.errorCode) {
    structuredFields.push({
      name: "🔁 Coalesced Repeats",
      value: `\`+${gate.suppressedPrior}\` identical occurrence(s) were suppressed during the previous cooldown window.`,
      inline: false,
    });
  }

  // Diagnostic Pipeline Explanation Blocks (Where · Why · Meaning · How to Fix)
  if (diagnosis) {
    structuredFields.push(
      {
        name: "📍 Where It Happened",
        value: neutralizeMentions(diagnosis.location).slice(0, 900),
        inline: false,
      },
      {
        name: "❓ Why You Are Seeing This",
        value: neutralizeMentions(diagnosis.whyShown).slice(0, 900),
        inline: false,
      },
      {
        name: "📖 What It Means",
        value: neutralizeMentions(diagnosis.meaning).slice(0, 900),
        inline: false,
      },
      {
        name: "🛠️ How To Fix",
        value: neutralizeMentions(diagnosis.howToFix).slice(0, 950),
        inline: false,
      },
    );
  }

  // Context & caller fields (sanitized & mention-neutralized)
  const contextFields = sanitizeTelemetryFields({
    ...(payload.ip ? { "Client IP": payload.ip } : {}),
    ...(payload.url ? { Endpoint: payload.url } : {}),
    ...(payload.fields ?? {}),
    ...(payload.userAgent ? { "User-Agent": payload.userAgent.slice(0, 120) } : {}),
  }).map((f) => ({
    ...f,
    name: neutralizeMentions(f.name),
    value: neutralizeMentions(f.value),
  }));

  const finalFields = [...structuredFields, ...contextFields].slice(0, 24);
  const hostTag = (() => {
    try {
      return os.hostname().slice(0, 40);
    } catch {
      return "sparrowx-edge";
    }
  })();

  const body = {
    username:
      channel === "business"
        ? "SparrowX Business & Billing Pipeline"
        : "SparrowX Diagnostic & SOC Pipeline",
    allowed_mentions: { parse: [] as string[] },
    content:
      payload.category === "emergency" ? "**URGENT: UNDER ATTACK EMERGENCY REPORT**" : undefined,
    embeds: [
      {
        author: {
          name: `SparrowX Telemetry · ${meta.stageLabel}`,
        },
        title: `${meta.prefix} — ${neutralizeMentions(String(payload.title || "Event")).slice(0, 180)}`,
        description: descParts.length > 0 ? descParts.join("\n\n").slice(0, 3800) : undefined,
        color: meta.color,
        fields: finalFields,
        footer: {
          text: `${eventId} · Host: ${hostTag} · ${
            channel === "business"
              ? "SparrowX Business Desk"
              : "SparrowX Deduped Diagnostic Pipeline"
          }`,
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };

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
