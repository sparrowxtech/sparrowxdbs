import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Normalizes a raw env value by trimming whitespace, CR characters, and matching
 * outer single/double quotes (common when Docker --env-file passes quoted values).
 */
export function normalizeEnvValue(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  let v = raw.trim();
  if (!v) return undefined;
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  return v || undefined;
}

interface EnvFileCacheEntry {
  mtimeMs: number;
  size: number;
  values: Map<string, string>;
}

const runtimeEnvFileCache = new Map<string, EnvFileCacheEntry>();

export function resetRuntimeEnvCacheForTests(): void {
  runtimeEnvFileCache.clear();
}

function parseEnvFileContent(content: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!key) continue;
    let rawVal = line.slice(eqIdx + 1).trim();
    const isQuoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2);
    if (!isQuoted) {
      const hashIdx = rawVal.indexOf(" #");
      if (hashIdx >= 0) {
        rawVal = rawVal.slice(0, hashIdx).trim();
      }
    }
    const clean = normalizeEnvValue(rawVal);
    if (clean !== undefined) {
      out.set(key, clean);
    }
  }
  return out;
}

function getRuntimeEnvFilePaths(): string[] {
  const explicit = normalizeEnvValue(process.env.SPARROWX_RUNTIME_ENV_FILE);
  if (process.env.VITEST) {
    return explicit ? [explicit] : [];
  }
  const paths: string[] = [];
  if (explicit) paths.push(explicit);
  paths.push("/etc/sparrowx/app.env");
  try {
    const cwd = process.cwd();
    paths.push(path.join(cwd, ".env.local"));
    paths.push(path.join(cwd, ".env"));
  } catch {
    // ignore cwd errors in restricted environments
  }
  return paths;
}

function readFromRuntimeEnvFiles(key: string): string | undefined {
  for (const fp of getRuntimeEnvFilePaths()) {
    try {
      const stat = fs.statSync(fp);
      if (!stat.isFile()) {
        runtimeEnvFileCache.delete(fp);
        continue;
      }
      let entry = runtimeEnvFileCache.get(fp);
      if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
        const parsed = parseEnvFileContent(fs.readFileSync(fp, "utf8"));
        entry = { mtimeMs: stat.mtimeMs, size: stat.size, values: parsed };
        runtimeEnvFileCache.set(fp, entry);
      }
      const found = entry.values.get(key);
      if (found !== undefined) return found;
    } catch {
      runtimeEnvFileCache.delete(fp);
    }
  }
  return undefined;
}

// Server-only environment helpers. Reads process.env first and falls back to live
// runtime env files (/etc/sparrowx/app.env, .env.local, .env) with mtime invalidation.
const env = (k: string): string | undefined => {
  const fromProcess = normalizeEnvValue(process.env[k]);
  if (fromProcess !== undefined) return fromProcess;
  return readFromRuntimeEnvFiles(k);
};

export interface RazorpayCredentialsStatus {
  keyId: string | undefined;
  keySecret: string | undefined;
  webhookSecret: string | undefined;
  configured: boolean;
  missingEnvVars: string[];
}

export function razorpayCredentials(): RazorpayCredentialsStatus {
  const keyId =
    env("RAZORPAY_KEY_ID") ??
    env("SPARROWX_RAZORPAY_KEY_ID") ??
    env("RAZORPAY_KEY") ??
    env("VITE_RAZORPAY_KEY_ID") ??
    env("NEXT_PUBLIC_RAZORPAY_KEY_ID");
  const keySecret =
    env("RAZORPAY_KEY_SECRET") ??
    env("SPARROWX_RAZORPAY_KEY_SECRET") ??
    env("RAZORPAY_SECRET");
  const webhookSecret =
    env("RAZORPAY_WEBHOOK_SECRET") ??
    env("SPARROWX_RAZORPAY_WEBHOOK_SECRET");
  const missingEnvVars: string[] = [];
  if (!keyId) missingEnvVars.push("RAZORPAY_KEY_ID");
  if (!keySecret) missingEnvVars.push("RAZORPAY_KEY_SECRET");
  return {
    keyId,
    keySecret,
    webhookSecret,
    configured: Boolean(keyId && keySecret),
    missingEnvVars,
  };
}

let ephemeralSessionSecret: string | null = null;

export function googleOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = env("GOOGLE_CLIENT_ID") ?? "";
  const clientSecret = env("GOOGLE_CLIENT_SECRET") ?? "";
  return { clientId, clientSecret };
}

export function resolveCanonicalGoogleRedirectUri(origin: string): string {
  const explicit = env("GOOGLE_REDIRECT_URI");
  if (explicit) return explicit;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
      return "https://sparrowx.net/api/auth/google/callback";
    }
  } catch {
    // ignore URL parse error
  }
  return `${origin.replace(/\/+$/, "")}/api/auth/google/callback`;
}

export function githubOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = env("GITHUB_CLIENT_ID") ?? "";
  const clientSecret = env("GITHUB_CLIENT_SECRET") ?? "";
  return { clientId, clientSecret };
}

export function resolveCanonicalGithubRedirectUri(origin: string): string {
  const explicit = env("GITHUB_REDIRECT_URI") || env("GITHUB_CALLBACK_URL");
  if (explicit) return explicit;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
      return "https://sparrowx.net/api/auth/github/callback";
    }
  } catch {
    // ignore URL parse error
  }
  return `${origin.replace(/\/+$/, "")}/api/auth/github/callback`;
}

export function discordOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId = env("DISCORD_CLIENT_ID") ?? "";
  const clientSecret = env("DISCORD_CLIENT_SECRET") ?? "";
  return { clientId, clientSecret };
}

export function resolveCanonicalDiscordRedirectUri(origin: string): string {
  const explicit = env("DISCORD_REDIRECT_URI") || env("DISCORD_CALLBACK_URL");
  if (explicit) return explicit;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
      return "https://sparrowx.net/api/auth/discord/callback";
    }
  } catch {
    // ignore URL parse error
  }
  return `${origin.replace(/\/+$/, "")}/api/auth/discord/callback`;
}

export function integrations() {
  const googleCreds = googleOAuthCredentials();
  const githubCreds = githubOAuthCredentials();
  const discordCreds = discordOAuthCredentials();
  return {
    database: !!(
      env("POSTGREST_URL") ||
      env("POSTGREST_INTERNAL_URL") ||
      env("SPARROWX_DB_REST_URL") ||
      env("DATABASE_URL") ||
      env("POSTGRES_HOST") ||
      env("PGHOST") ||
      env("POSTGRES_PASSWORD") ||
      env("PGPASSWORD")
    ),
    google: !!(googleCreds.clientId && googleCreds.clientSecret),
    github: !!(githubCreds.clientId && githubCreds.clientSecret),
    discordOAuth: !!(discordCreds.clientId && discordCreds.clientSecret),
    pterodactyl: !!(env("PTERO_URL") && env("PTERO_APPLICATION_API_KEY")),
    freePterodactyl: freePanelConfig().configured,
    pteroLiveUsage: !!env("PTERO_CLIENT_API_KEY"),
    freePteroLiveUsage: !!freePanelConfig().clientKey,
    razorpay: razorpayCredentials().configured,
  };
}

export type Mode = "live";

/** Production-only mode: zero mock or simulated demo data. */
export function getMode(): Mode {
  return "live";
}

export function panelUrl(): string {
  return (env("PTERO_URL") ?? "https://game.panel.sparrowx.net").replace(/\/+$/, "");
}

export function hasDedicatedFreePanel(): boolean {
  return Boolean(env("PTERO_FREE_URL") || env("PTERO_FREE_APPLICATION_API_KEY"));
}

export function freePanelUrl(): string {
  const explicit = env("PTERO_FREE_URL");
  if (explicit) return explicit.replace(/\/+$/, "");
  if (env("PTERO_FREE_APPLICATION_API_KEY")) return "https://free.game.sparrowx.net";
  return panelUrl();
}

export interface FreePanelConfig {
  dedicated: boolean;
  url: string;
  appKey: string;
  clientKey: string;
  internalUrl: string;
  configured: boolean;
}

export function freePanelConfig(): FreePanelConfig {
  const dedicated = hasDedicatedFreePanel();
  const url = freePanelUrl();
  const appKey =
    env("PTERO_FREE_APPLICATION_API_KEY") ??
    (!env("PTERO_FREE_URL") ? env("PTERO_APPLICATION_API_KEY") : undefined) ??
    "";
  const clientKey =
    env("PTERO_FREE_CLIENT_API_KEY") ??
    (!dedicated ? env("PTERO_CLIENT_API_KEY") : undefined) ??
    "";
  const internalUrl =
    env("PTERO_FREE_INTERNAL_URL")?.replace(/\/+$/, "") ||
    (!dedicated ? env("PTERO_INTERNAL_URL")?.replace(/\/+$/, "") || "" : "");
  return {
    dedicated,
    url,
    appKey,
    clientKey,
    internalUrl,
    configured: Boolean(url && appKey),
  };
}

export function sessionSecret(): string {
  const s = env("SESSION_SECRET");
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production" && !process.env.VITEST) {
    throw new Error("SESSION_SECRET (>= 32 chars) must be set in production.");
  }
  if (!ephemeralSessionSecret) {
    ephemeralSessionSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralSessionSecret;
}

export { env };
