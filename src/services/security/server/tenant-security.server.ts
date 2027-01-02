import { z } from "zod";

/**
 * Reserved subdomain slugs that customers are strictly forbidden from registering
 * on *.ai.sparrowx.net, *.deploy.sparrowx.net, or any SparrowX tenant namespace.
 */
export const RESERVED_SUBDOMAINS = new Set<string>([
  "www",
  "api",
  "admin",
  "console",
  "panel",
  "db",
  "sec",
  "dpdp",
  "ingest",
  "file",
  "password",
  "ai",
  "deploy",
  "agents",
  "mail",
  "smtp",
  "status",
  "auth",
  "billing",
  "support",
  "sparrowx",
  "root",
  "system",
  "game",
  "infra",
  "netsec",
  "gamesec",
  "php",
]);

/**
 * Strict tenant slug pattern:
 * - Lowercase ASCII alphanumeric + internal hyphens only
 * - Must start and end with [a-z0-9]
 * - Total length between 4 and 32 characters
 */
export const TENANT_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;

export const tenantSlugSchema = z
  .string()
  .trim()
  .regex(
    TENANT_SLUG_REGEX,
    "Subdomain slug must be 4–32 characters, lowercase letters/numbers/hyphens, starting and ending with a letter or digit",
  )
  .refine(
    (slug) => !RESERVED_SUBDOMAINS.has(slug),
    "This subdomain name is reserved by SparrowX Technologies",
  );

export type TenantSlugValidationResult =
  | { ok: true; slug: string }
  | { ok: false; error: string };

export function validateTenantSlug(rawSlug: string): TenantSlugValidationResult {
  const parsed = tenantSlugSchema.safeParse(rawSlug);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid subdomain slug",
    };
  }
  return { ok: true, slug: parsed.data };
}

/**
 * Allowed CORS origins for api.sparrowx.net.
 * Wildcard '*' is NEVER allowed with credentials, and customer tenant subdomains
 * (*.ai.sparrowx.net, *.deploy.sparrowx.net) are strictly excluded.
 */
export const API_ALLOWED_ORIGINS = new Set<string>([
  "https://console.sparrowx.net",
  "https://admin.sparrowx.net",
]);

export function resolveApiCorsHeaders(
  origin: string | null | undefined,
): Record<string, string> | null {
  if (!origin) return null;
  const clean = origin.trim();
  if (!API_ALLOWED_ORIGINS.has(clean)) return null;
  return {
    "Access-Control-Allow-Origin": clean,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, X-Requested-With, X-CSRF-Token, X-SparrowX-API-Key",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/**
 * Builds a strict `__Host-` prefixed session cookie for console.sparrowx.net
 * and admin.sparrowx.net.
 *
 * Security invariants guaranteed by the `__Host-` prefix specification:
 *  - Must begin with `__Host-`
 *  - Must include `Secure` and `HttpOnly`
 *  - Must include `Path=/`
 *  - Must NEVER include a `Domain=` attribute (prevents cookie leakage to *.ai.sparrowx.net / *.deploy.sparrowx.net)
 */
export function buildHostOnlySessionCookie(
  cookieName: string,
  value: string,
  options?: {
    maxAgeSeconds?: number;
    sameSite?: "Lax" | "Strict";
  },
): string {
  const normalizedName = cookieName.startsWith("__Host-")
    ? cookieName
    : `__Host-${cookieName.replace(/^_+/, "")}`;
  const maxAge = options?.maxAgeSeconds ?? 60 * 60 * 24 * 7; // 7 days
  const sameSite = options?.sameSite ?? "Lax";

  return [
    `${normalizedName}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
    "HttpOnly",
    "Secure",
    `SameSite=${sameSite}`,
  ].join("; ");
}

/**
 * Determines whether a hostname must carry `X-Robots-Tag: noindex, nofollow`.
 */
export function isNoIndexHost(rawHost: string): boolean {
  const host = rawHost.split(":")[0]?.trim().toLowerCase() ?? "";
  if (!host) return true;
  if (
    host === "console.sparrowx.net" ||
    host === "admin.sparrowx.net" ||
    host === "panel.sparrowx.net" ||
    host === "api.sparrowx.net" ||
    host === "ingest.sec.sparrowx.net" ||
    host === "ingest.dpdp.sparrowx.net" ||
    host === "php.sparrowx.net"
  ) {
    return true;
  }
  if (host.endsWith(".ai.sparrowx.net") || host.endsWith(".deploy.sparrowx.net")) {
    return true;
  }
  return false;
}

export type TenantRoutingZone = "ai" | "deploy";

/**
 * Generates validated Coolify / Traefik v3 container labels for isolated tenant workloads
 * under `<slug>.ai.sparrowx.net` or `<slug>.deploy.sparrowx.net`.
 */
export function buildCoolifyTenantTraefikLabels(
  zone: TenantRoutingZone,
  rawSlug: string,
  containerPort = 3000,
): Record<string, string> {
  const check = validateTenantSlug(rawSlug);
  if (!check.ok) {
    throw new Error(`Rejected tenant slug "${rawSlug}": ${check.error}`);
  }
  const routerName = `tenant-${zone}-${check.slug}`;
  const fqdn = `${check.slug}.${zone}.sparrowx.net`;

  return {
    "traefik.enable": "true",
    "traefik.docker.network": "sparrowx_net",
    [`traefik.http.routers.${routerName}.rule`]: `Host(\`${fqdn}\`)`,
    [`traefik.http.routers.${routerName}.entrypoints`]: "websecure",
    [`traefik.http.routers.${routerName}.tls`]: "true",
    [`traefik.http.routers.${routerName}.tls.certresolver`]: "letsencrypt",
    [`traefik.http.routers.${routerName}.middlewares`]:
      "tenant-security-headers@file,noindex@file,streaming-headers@file",
    [`traefik.http.services.${routerName}.loadbalancer.server.port`]:
      String(containerPort),
    [`traefik.http.services.${routerName}.loadbalancer.responseforwarding.flushinterval`]:
      "-1",
  };
}

// ---------------- Game Portal & Pterodactyl Security Guards ----------------

const PTERO_IDENTIFIER_REGEX = /^[a-z0-9]{6,16}$/i;
const MAX_PTERO_INT_ID = 2_147_483_647;

/**
 * Strictly validates a positive integer Pterodactyl resource ID (serverId, userId, nestId, eggId, nodeId).
 * Prevents path traversal / SSRF when interpolating IDs into Pterodactyl API paths.
 */
export function assertValidPteroIntId(raw: unknown, label = "serverId"): number {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d{1,10}$/.test(trimmed)) {
      throw new Error(`Invalid ${label}`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_PTERO_INT_ID) {
      throw new Error(`Invalid ${label}`);
    }
    return parsed;
  }
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0 || raw > MAX_PTERO_INT_ID) {
    throw new Error(`Invalid ${label}`);
  }
  return raw;
}

/**
 * Strictly validates a Pterodactyl short server identifier (6–16 ASCII alphanumeric chars).
 * Blocks slashes, dots, percent-encoding, null bytes, and path traversal payloads.
 */
export function assertValidPteroIdentifier(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("Invalid server identifier");
  }
  const clean = raw.trim();
  if (!PTERO_IDENTIFIER_REGEX.test(clean)) {
    throw new Error("Invalid server identifier");
  }
  return clean;
}

/**
 * Strictly validates a relative file or directory path inside a game server container.
 * Blocks `..` traversal, backslashes, null bytes, control chars, and query/fragment injection.
 */
export function assertSafeServerFilePath(raw: unknown, label = "file path"): string {
  if (typeof raw !== "string") {
    throw new Error(`Invalid ${label}`);
  }
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 256 ||
    !trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    /[\r\n?#]/.test(trimmed) ||
    /(^|\/)\.\.(\/|$)/.test(trimmed) ||
    /%2e|%2f|%5c|%00/i.test(trimmed)
  ) {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

/**
 * Validates a single filename (no directory separators, traversal, or control chars).
 */
export function assertSafeServerFilename(raw: unknown, label = "filename"): string {
  if (typeof raw !== "string") {
    throw new Error(`Invalid ${label}`);
  }
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 128 ||
    trimmed === "." ||
    trimmed === ".." ||
    /[\\/\0\r\n?#]/.test(trimmed) ||
    /%2e|%2f|%5c|%00/i.test(trimmed)
  ) {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

const ALLOWED_PANEL_HOSTS = new Set<string>([
  "pro.sparrowx.net",
  "game.panel.sparrowx.net",
  "panel.sparrowx.net",
  "free.game.sparrowx.net",
]);

/**
 * Validates that a Pterodactyl panel base URL points strictly to an allowlisted
 * first-party SparrowX panel origin (or loopback in non-production).
 * Prevents open redirects and SSRF via misconfigured or tampered panel URLs.
 */
export function resolveSafePanelOrigin(rawBase: string | null | undefined): string | null {
  if (!rawBase || typeof rawBase !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(rawBase.trim());
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const hostname = parsed.hostname.toLowerCase();
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1";

  if (parsed.protocol === "https:" && ALLOWED_PANEL_HOSTS.has(hostname)) {
    return parsed.origin;
  }
  if (
    process.env.NODE_ENV !== "production" &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    isLoopback
  ) {
    return parsed.origin;
  }
  return null;
}

/**
 * Sanitizes a Pterodactyl panel `next` redirect path:
 * - Only allows relative paths under `/`, `/account`, or `/server/<identifier>(/...)`
 * - Blocks protocol-relative (`//`), schemes, backslashes, `@`, CRLF, null bytes, and `..`
 * - Blocks `/admin` paths unless `allowAdmin` is explicitly true
 */
export function sanitizePteroNextPath(
  rawNext: string | null | undefined,
  options?: { allowAdmin?: boolean },
): string {
  if (!rawNext || typeof rawNext !== "string") return "/";
  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.length > 256 ||
    trimmed.includes("\\") ||
    trimmed.includes("@") ||
    /[\0\r\n\t]/.test(trimmed) ||
    /(^|\/)\.\.(\/|$)/.test(trimmed) ||
    /%2e|%5c|%00|%0a|%0d/i.test(trimmed)
  ) {
    return "/";
  }

  // Strip query/hash to prevent open-redirect parameter smuggling inside panel routes
  const pathOnly = trimmed.split(/[?#]/)[0] ?? "/";
  if (pathOnly === "/") return "/";
  if (/^\/account(\/[a-z0-9_-]+)*$/i.test(pathOnly)) return pathOnly;
  if (/^\/server\/[a-z0-9]{6,16}(\/[a-z0-9_-]+)*$/i.test(pathOnly)) return pathOnly;
  if (options?.allowAdmin && /^\/admin(\/[a-z0-9_-]+)*$/i.test(pathOnly)) return pathOnly;
  return "/";
}

/**
 * Extracts the Pterodactyl server identifier from a sanitized panel path like `/server/ab12cd34/console`.
 * Returns `null` if the path does not target a specific server.
 */
export function extractServerIdentifierFromPanelPath(panelPath: string): string | null {
  const m = panelPath.match(/^\/server\/([a-z0-9]{6,16})(?:\/|$)/i);
  return m?.[1] ?? null;
}

const DANGEROUS_ENV_VAR_NAMES = new Set<string>([
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "NODE_OPTIONS",
  "PYTHONSTARTUP",
  "PYTHONPATH",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
  "PERL5OPT",
  "RUBYOPT",
]);

const SHELL_INJECTION_PATTERN = /(\$\(|`|\|\||&&|[;|<>]|\$\{[^}]*\})/;

/**
 * Validates a user-supplied startup environment variable name and value against
 * shell/command/runtime injection payloads.
 */
export function assertSafeStartupEnvValue(envName: string, rawValue: string): string {
  const cleanName = envName.trim().toUpperCase();
  if (!cleanName || DANGEROUS_ENV_VAR_NAMES.has(cleanName)) {
    throw new Error(`Startup variable "${envName}" cannot be modified.`);
  }
  if (typeof rawValue !== "string") {
    throw new Error(`Invalid value for startup variable "${envName}".`);
  }
  if (rawValue.length > 1024) {
    throw new Error(`Startup variable "${envName}" exceeds maximum length.`);
  }
  if (/[\0\r\n]/.test(rawValue) || SHELL_INJECTION_PATTERN.test(rawValue)) {
    throw new Error(`Startup variable "${envName}" contains disallowed control or shell characters.`);
  }
  return rawValue;
}

/**
 * Validates a game server console command before sending to Pterodactyl Client API.
 */
export function assertSafeConsoleCommand(rawCommand: string): string {
  if (typeof rawCommand !== "string") {
    throw new Error("Invalid console command.");
  }
  const trimmed = rawCommand.trim();
  if (!trimmed || trimmed.length > 512) {
    throw new Error("Console command must be between 1 and 512 characters.");
  }
  if (/[\0\r\n]/.test(trimmed) || /(\$\(|`|\|\||&&)/.test(trimmed)) {
    throw new Error("Console command contains disallowed control or shell sequences.");
  }
  return trimmed;
}

/**
 * Sanitizes error messages returned to clients so internal URLs, env var names,
 * third-party vendor names, API keys, Bearer tokens, filesystem paths, and stack
 * traces are never exposed.
 */
export function sanitizePublicErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (!raw) return fallback;

  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) return fallback;

  // Never expose internal infrastructure, ports, secrets, env var names, file paths,
  // third-party vendor names, raw upstream HTTP/socket/DB errors, or stack traces
  if (
    /https?:\/\/|sparrowx-(?:nginx|postgres|postgrest|phpmyadmin|smtp|redis|app)|postgrest(?::\d+)?|host\.docker\.internal|127\.0\.0\.1|localhost(?::\d+)?|:(?:3001|8006|3306|5432|6379)\b|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+/i.test(
      firstLine,
    ) ||
    /\b(ptla_|ptlc_|Bearer\s+[A-Za-z0-9._-]+|spx_[a-zA-Z0-9._-]+|PROXMOX_[A-Z0-9_]*|PVE_[A-Z0-9_]*|RAZORPAY_[A-Z0-9_]*|PTERO_[A-Z0-9_]*|SPARROWX_[A-Z0-9_]*|POSTGRES_[A-Z0-9_]*|SMTP_[A-Z0-9_]*|CASHFREE_[A-Z0-9_]*|GITHUB_CLIENT_[A-Z0-9_]*|GOOGLE_CLIENT_[A-Z0-9_]*|DISCORD_CLIENT_[A-Z0-9_]*|GEMINI_API_KEY|REDIS_URL|SESSION_SECRET|DATABASE_URL|PGHOST|PGPASSWORD)\b/i.test(
      firstLine,
    ) ||
    /\bat\s+\S+\s+\([^)]+:\d+:\d+\)|\/etc\/sparrowx|\/opt\/|\/app\/|\/var\/|\b\.env\b|[A-Z]:\\/i.test(
      firstLine,
    ) ||
    /\b(proxmox|pterodactyl|ovh|razorpay|cashfree|paymenter)\b/i.test(firstLine) ||
    /\[\d{3}\]|\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|fetch failed)\b|relation\s+"|column\s+"|violates\s+|duplicate key value|syntax error at or near|permission denied for/i.test(
      firstLine,
    )
  ) {
    return fallback;
  }

  return firstLine.replace(/[\r\n\t]+/g, " ").slice(0, 200);
}

/**
 * Redacts potential secrets, tokens, RCON passwords, and internal URLs from diagnostic log excerpts.
 */
export function sanitizeDiagnosticLogExcerpt(rawLog: string | null): string | null {
  if (!rawLog) return null;
  const redacted = rawLog
    .replace(/\b(ptla|ptlc)_[A-Za-z0-9_-]{8,}\b/g, "$1_[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/(rcon_password|sv_licenseKey|password|api[_-]?key|secret|token)(\s*[:=]\s*|\s+)([^\s"']+)/gi, "$1$2[REDACTED]")
    .replace(/https?:\/\/(?:sparrowx-[a-z0-9-]+|host\.docker\.internal|127\.0\.0\.1|localhost)(?::\d+)?[^\s]*/gi, "[INTERNAL_URL]");
  return redacted.trim() || null;
}

export interface GameAccountStanding {
  isBanned: boolean;
  banReason: string | null;
}

/**
 * Checks whether a Game Hosting client account is banned in `public.clients`.
 * Returns `{ isBanned: false, banReason: null }` if DB is unconfigured (e.g. unit tests)
 * or if the client is in good standing.
 */
export async function checkGameAccountStanding(email: string): Promise<GameAccountStanding> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return { isBanned: false, banReason: null };
  try {
    const { findClientByEmail } = await import("@/services/database/server/db.server");
    const client = await findClientByEmail(cleanEmail);
    if (!client?.id) return { isBanned: false, banReason: null };
    const { getClientFreeTierProfile } = await import("@/services/game/server/free-hosting.server");
    const profile = await getClientFreeTierProfile(client.id);
    return {
      isBanned: Boolean(profile.isBanned),
      banReason: profile.banReason ?? null,
    };
  } catch {
    return { isBanned: false, banReason: null };
  }
}
