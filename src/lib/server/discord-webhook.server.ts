import { env } from "./config.server";

/**
 * SparrowX Discord telemetry — dual-channel routing.
 *
 *  SECURITY / SYSTEM channel  (SPARROWX_DISCORD_SECURITY_WEBHOOK_URL)
 *    emergency · security · error · system · auth (sign-in/out, failures) · deploy · audit
 *
 *  BUSINESS channel           (SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL)
 *    form (every user-facing form) · account (new account creation) · billing (orders,
 *    payments, subscriptions, coin top-ups, plan activations)
 *
 * Webhook URLs are secrets: they live ONLY in server env (never VITE_*, never committed).
 * Legacy SPARROWX_DISCORD_WEBHOOK_URL is honoured as a fallback for both channels.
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
  /** Optional dedupe key; identical keys within 60s are dropped to respect Discord rate limits. */
  dedupeKey?: string | undefined;
}

const BUSINESS_CATEGORIES = new Set<DiscordTelemetryCategory>(["form", "account", "billing"]);

export function resolveDiscordChannel(category: DiscordTelemetryCategory): DiscordChannel {
  return BUSINESS_CATEGORIES.has(category) ? "business" : "security";
}

const WEBHOOK_URL_RE = /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/;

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

function neutralizeMentions(input: string): string {
  return input
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .replace(/<@!?\d+>|<@&\d+>/g, "[mention]");
}

const CATEGORY_META: Record<DiscordTelemetryCategory, { color: number; prefix: string }> = {
  emergency: { color: 0xef4444, prefix: "🚨 EMERGENCY · UNDER ATTACK" },
  security: { color: 0xf97316, prefix: "🛡️ SECURITY ALERT" },
  error: { color: 0xdc2626, prefix: "💥 RUNTIME ERROR" },
  system: { color: 0xf59e0b, prefix: "⚙️ SYSTEM" },
  auth: { color: 0x3b82f6, prefix: "🔐 AUTH EVENT" },
  deploy: { color: 0x06b6d4, prefix: "🚀 SERVICE DEPLOYMENT" },
  audit: { color: 0xa855f7, prefix: "📋 AUDIT LOG" },
  form: { color: 0x10b981, prefix: "📩 FORM SUBMISSION" },
  account: { color: 0x22c55e, prefix: "🆕 NEW ACCOUNT" },
  billing: { color: 0xeab308, prefix: "💳 BILLING · SUBSCRIPTION" },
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
    const safeVal = REDACT_KEY_RE.test(safeKey) ? "[REDACTED]" : serialized.slice(0, 900);
    result.push({ name: safeKey, value: safeVal || "—", inline: safeVal.length <= 64 });
  }
  return result;
}

// Simple in-process dedupe + per-channel budget (Discord allows ~30 msgs/min per webhook).
const recentKeys = new Map<string, number>();
const channelBudget: Record<DiscordChannel, number[]> = { security: [], business: [] };
const DEDUPE_WINDOW_MS = 60_000;
const CHANNEL_MAX_PER_MIN = 25;

function shouldDrop(channel: DiscordChannel, dedupeKey: string): boolean {
  const now = Date.now();
  if (recentKeys.size > 2000) {
    for (const [k, t] of recentKeys) if (now - t > DEDUPE_WINDOW_MS) recentKeys.delete(k);
  }
  const last = recentKeys.get(dedupeKey);
  if (last && now - last < DEDUPE_WINDOW_MS) return true;
  const window = channelBudget[channel].filter((t) => now - t < 60_000);
  if (window.length >= CHANNEL_MAX_PER_MIN) {
    channelBudget[channel] = window;
    return true;
  }
  window.push(now);
  channelBudget[channel] = window;
  recentKeys.set(dedupeKey, now);
  return false;
}

export async function sendDiscordTelemetry(
  payload: DiscordTelemetryPayload,
): Promise<{ ok: boolean; status?: number; error?: string; channel?: DiscordChannel }> {
  const channel = resolveDiscordChannel(payload.category);
  if (process.env.NODE_ENV === "test" || process.env.VITEST) {
    return { ok: true, status: 204, channel };
  }

  const webhookUrl = resolveDiscordWebhookUrl(channel);
  if (!webhookUrl) {
    return { ok: false, error: `Discord ${channel} webhook URL not configured`, channel };
  }

  const dedupeKey =
    payload.dedupeKey ?? `${payload.category}:${payload.title}:${payload.ip ?? ""}`.slice(0, 300);
  if (shouldDrop(channel, dedupeKey)) {
    return { ok: true, status: 202, channel };
  }

  const meta = CATEGORY_META[payload.category] ?? CATEGORY_META.audit;
  const embedFields = sanitizeTelemetryFields({
    ...(payload.service ? { Service: payload.service } : {}),
    ...(payload.severity ? { Severity: payload.severity.toUpperCase() } : {}),
    ...(payload.ip ? { "Client IP": payload.ip } : {}),
    ...(payload.url ? { Page: payload.url } : {}),
    ...(payload.fields ?? {}),
    ...(payload.userAgent ? { "User-Agent": payload.userAgent.slice(0, 140) } : {}),
  }).map((f) => ({
    ...f,
    name: neutralizeMentions(f.name),
    value: neutralizeMentions(f.value),
  }));

  const body = {
    username: channel === "business" ? "SparrowX Business Desk" : "SparrowX SOC & System Logs",
    allowed_mentions: { parse: [] as string[] },
    content:
      payload.category === "emergency" ? "**URGENT: UNDER ATTACK EMERGENCY REPORT**" : undefined,
    embeds: [
      {
        title: `${meta.prefix} — ${neutralizeMentions(String(payload.title || "Event")).slice(0, 180)}`,
        description: payload.description
          ? neutralizeMentions(String(payload.description)).slice(0, 2000)
          : undefined,
        color: meta.color,
        fields: embedFields,
        footer: {
          text:
            channel === "business"
              ? "SparrowX Technologies · Forms, Accounts & Billing"
              : "SparrowX Technologies · Security & System Telemetry",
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
    return { ok: res.ok, status: res.status, channel };
  } catch {
    return { ok: false, error: "Discord webhook dispatch failed", channel };
  }
}

/** Fire-and-forget helper for server code paths that must never block or throw on telemetry. */
export function emitServerTelemetry(payload: DiscordTelemetryPayload): void {
  void sendDiscordTelemetry(payload).catch(() => {});
}
