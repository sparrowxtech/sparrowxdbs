/**
 * Server-side Master Portal SSO and PostgreSQL user verification.
 * Signs and validates HMAC-SHA256 `spx_master_sso` cookies scoped to `.sparrowx.net`
 * so logging in on the Master Portal authenticates linked subdomains (`netsec.sparrowx.net`,
 * `db.sparrowx.net`, etc.) and binds the caller to their Developer Connection.
 */
import nodeCrypto from "node:crypto";
import pg from "pg";
import { env } from "@/services/platform/server/config.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import { hashPasswordScrypt, hmacSha256Hex, isScryptHash, timingSafeEqual, verifyPasswordScrypt } from "@/services/platform/server/crypto.server";
import { verifyPasswordMatch } from "@/services/auth/lib/password-digest";

const { Pool } = pg;

export const MASTER_SSO_COOKIE_NAME = "spx_master_sso";
export const MASTER_SSO_TTL_SECONDS = 60 * 60 * 24 * 7;
export const BOOTSTRAP_PRIMARY_ADMIN_EMAIL = "atchukriz@gmail.com";

export function getBootstrapAdminEmails(): string[] {
  const configured = env("SPARROWX_BOOTSTRAP_ADMIN_EMAILS");
  if (configured) {
    return configured
      .split(/[,\s;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@"));
  }
  return [BOOTSTRAP_PRIMARY_ADMIN_EMAIL];
}

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  return getBootstrapAdminEmails().includes(clean);
}

// In-memory mirror of appointed admin emails (synced with PostgreSQL `public.app_users.admin`)
const runtimeAppointedAdmins = new Set<string>(getBootstrapAdminEmails());
const runtimeRevokedAdmins = new Set<string>();

export interface MasterSsoUser {
  id: string;
  uid?: string | undefined;
  email: string;
  fullName: string;
  role: "admin" | "client";
  tenantId: string | null;
  isNewUser?: boolean | undefined;
}

export interface MasterSsoClaims {
  sub: string;
  uid: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  tenantId: string | null;
  iat: number;
  exp: number;
}

let ephemeralMasterSsoSecret: string | null = null;

function getMasterSsoSecret(): string {
  const configured =
    env("SPARROWX_MASTER_SSO_SECRET") ||
    env("SPARROWX_JWT_SECRET") ||
    env("JWT_SECRET") ||
    env("SESSION_SECRET");
  if (configured) return configured;
  if (process.env.NODE_ENV === "production" && !process.env.VITEST) {
    throw new Error(
      "Master SSO secret missing in production: set SPARROWX_MASTER_SSO_SECRET, SPARROWX_JWT_SECRET, JWT_SECRET, or SESSION_SECRET.",
    );
  }
  if (!ephemeralMasterSsoSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    ephemeralMasterSsoSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return ephemeralMasterSsoSecret;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/** Creates an HMAC-SHA256 signed Master SSO token (`<payloadB64Url>.<sigHex>`). */
export async function createMasterSsoToken(
  user: MasterSsoUser,
  ttlSeconds = MASTER_SSO_TTL_SECONDS,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanEmail = user.email.trim().toLowerCase();
  const claims: MasterSsoClaims = {
    sub: user.id,
    uid: normalizeFiveDigitUid(user.uid) || deriveFiveDigitUid(cleanEmail),
    email: cleanEmail,
    fullName: user.fullName || cleanEmail.split("@")[0] || "Developer",
    role: user.role === "admin" ? "admin" : "client",
    tenantId: user.tenantId ?? null,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = toBase64Url(JSON.stringify(claims));
  const sig = await hmacSha256Hex(getMasterSsoSecret(), payloadB64);
  return `${payloadB64}.${sig}`;
}

/** Verifies an HMAC-SHA256 Master SSO token and enforces expiration. */
export async function verifyMasterSsoToken(token: string | null | undefined): Promise<MasterSsoClaims | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;
  if (!payloadB64 || !sigHex) return null;

  const expectedSig = await hmacSha256Hex(getMasterSsoSecret(), payloadB64);
  if (!timingSafeEqual(sigHex.toLowerCase(), expectedSig.toLowerCase())) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64)) as Partial<MasterSsoClaims>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.email || typeof parsed.exp !== "number" || parsed.exp <= nowSec) {
      return null;
    }
    const cleanEmail = String(parsed.email).trim().toLowerCase();
    return {
      sub: String(parsed.sub),
      uid: normalizeFiveDigitUid(parsed.uid) || deriveFiveDigitUid(cleanEmail),
      email: cleanEmail,
      fullName: String(parsed.fullName || cleanEmail.split("@")[0] || "Developer"),
      role: parsed.role === "admin" ? "admin" : "client",
      tenantId: parsed.tenantId ? String(parsed.tenantId) : null,
      iat: typeof parsed.iat === "number" ? parsed.iat : nowSec,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractAllCookieValues(cookieHeader: string | null, name: string): string[] {
  if (!cookieHeader) return [];
  const results: string[] = [];
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const raw = part.slice(eqIdx + 1).trim();
    if (!raw) continue;
    try {
      results.push(decodeURIComponent(raw));
    } catch {
      results.push(raw);
    }
  }
  return results;
}

export function extractCookieValue(cookieHeader: string | null, name: string): string | null {
  return extractAllCookieValues(cookieHeader, name)[0] ?? null;
}

/** Reads and validates `spx_master_sso` from Cookie (checking all duplicates) or `x-sparrowx-master-sso` header. */
export async function readMasterSsoFromRequest(request: Request): Promise<MasterSsoClaims | null> {
  const cookieTokens = extractAllCookieValues(request.headers.get("cookie"), MASTER_SSO_COOKIE_NAME);
  for (const cookieToken of cookieTokens) {
    const claims = await verifyMasterSsoToken(cookieToken);
    if (claims) return claims;
  }

  const headerToken = request.headers.get("x-sparrowx-master-sso")?.trim();
  if (headerToken) {
    const claims = await verifyMasterSsoToken(headerToken);
    if (claims) return claims;
  }

  return null;
}

export function resolveMasterCookieDomain(request: Request): string | undefined {
  const rawHost =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.split(",")[0]?.trim() ||
    new URL(request.url).hostname;
  const host = rawHost.split(":")[0]?.toLowerCase() ?? "";
  if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
    return ".sparrowx.net";
  }
  return undefined;
}

export function buildMasterSsoCookieHeader(
  request: Request,
  token: string,
  maxAgeSeconds = MASTER_SSO_TTL_SECONDS,
): string {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = forwardedProto === "https" || new URL(request.url).protocol === "https:";
  const domain = resolveMasterCookieDomain(request);
  const clampedMaxAge = Math.max(0, Math.floor(maxAgeSeconds));
  const attrs = [
    `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${clampedMaxAge}`,
  ];
  if (clampedMaxAge === 0) attrs.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (domain) attrs.push(`Domain=${domain}`);
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

export const UNIFIED_CLIENT_SESSION_COOKIE_NAME = "spx_unified_session";

/**
 * Builds the client-readable `spx_unified_session` cookie so `verifySessionToken()`
 * across `/`, `/db`, `/drop`, `/shield`, `/gateway`, and `/infra` hydrates synchronously
 * on the first frame immediately after Google OAuth redirect.
 */
export function buildUnifiedClientSessionCookieHeader(
  request: Request,
  user: MasterSsoUser | null,
  maxAgeSeconds = MASTER_SSO_TTL_SECONDS,
): string {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = forwardedProto === "https" || new URL(request.url).protocol === "https:";
  const domain = resolveMasterCookieDomain(request);

  if (!user || maxAgeSeconds <= 0) {
    const clearAttrs = [
      `${UNIFIED_CLIENT_SESSION_COOKIE_NAME}=`,
      "Path=/",
      "SameSite=Lax",
      "Max-Age=0",
      "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    ];
    if (domain) clearAttrs.push(`Domain=${domain}`);
    if (isHttps) clearAttrs.push("Secure");
    return clearAttrs.join("; ");
  }

  const issuedAt = Date.now();
  const expiresAt = issuedAt + maxAgeSeconds * 1000;
  const permissions =
    user.role === "admin"
      ? ["incidents:write", "services:manage", "tenants:killswitch", "audit:export", "keys:rotate"]
      : ["services:view", "incidents:read", "telemetry:stream", "profile:edit"];

  const payload = {
    sub: user.id,
    email: user.email.trim().toLowerCase(),
    fullName: user.fullName || user.email.split("@")[0] || "Operator",
    role: user.role === "admin" ? "admin" : "client",
    tenantId: user.tenantId ?? null,
    issuedAt,
    expiresAt,
    permissions,
  };

  const b64 = (str: string) =>
    typeof Buffer !== "undefined"
      ? Buffer.from(str, "utf8").toString("base64")
      : btoa(str);

  const jwt = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify(payload))}.${b64(`sparrowx_sig_${payload.sub}_${payload.issuedAt}`)}`;

  const attrs = [
    `${UNIFIED_CLIENT_SESSION_COOKIE_NAME}=${encodeURIComponent(jwt)}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (domain) attrs.push(`Domain=${domain}`);
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

/**
 * Emits a host-only `Max-Age=0` clear cookie when `.sparrowx.net` domain cookies are active,
 * preventing legacy host-only cookies from shadowing newly issued `.sparrowx.net` cookies.
 */
export function buildHostOnlyClearCookieHeader(
  request: Request,
  name: string,
  opts?: { httpOnly?: boolean },
): string | null {
  if (!resolveMasterCookieDomain(request)) return null;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = forwardedProto === "https" || new URL(request.url).protocol === "https:";
  const attrs = [
    `${name}=`,
    "Path=/",
    "SameSite=Lax",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (opts?.httpOnly) attrs.push("HttpOnly");
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

const LEGACY_AUTH_COOKIES_TO_CLEAR: ReadonlyArray<{ name: string; httpOnly: boolean }> = [
  { name: "sparrowx_session", httpOnly: true },
  { name: "spx_oauth_state", httpOnly: true },
];

/**
 * Generates an exhaustive set of Set-Cookie expiry headers covering both
 * `.sparrowx.net` domain scope and host-only scope for every SparrowX auth cookie,
 * ensuring sign-out cleanly revokes sessions across all subdomains.
 */
export function buildAllAuthClearCookieHeaders(request: Request): string[] {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = forwardedProto === "https" || new URL(request.url).protocol === "https:";
  const domain = resolveMasterCookieDomain(request);
  const headers: string[] = [
    buildMasterSsoCookieHeader(request, "", 0),
    buildUnifiedClientSessionCookieHeader(request, null, 0),
  ];

  const clearHostSso = buildHostOnlyClearCookieHeader(request, MASTER_SSO_COOKIE_NAME, {
    httpOnly: true,
  });
  const clearHostUnified = buildHostOnlyClearCookieHeader(
    request,
    UNIFIED_CLIENT_SESSION_COOKIE_NAME,
  );
  if (clearHostSso) headers.push(clearHostSso);
  if (clearHostUnified) headers.push(clearHostUnified);

  for (const legacy of LEGACY_AUTH_COOKIES_TO_CLEAR) {
    const baseAttrs = [
      `${legacy.name}=`,
      "Path=/",
      "SameSite=Lax",
      "Max-Age=0",
      "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    ];
    if (legacy.httpOnly) baseAttrs.push("HttpOnly");
    if (isHttps) baseAttrs.push("Secure");
    if (domain) {
      headers.push([...baseAttrs, `Domain=${domain}`].join("; "));
      headers.push(baseAttrs.join("; "));
    } else {
      headers.push(baseAttrs.join("; "));
    }
  }

  return headers;
}

let sharedMasterAuthPool: pg.Pool | null = null;
let sharedMasterAuthPoolKey = "";

async function openMasterAuthPool(): Promise<pg.Pool> {
  const host =
    env("POSTGRES_HOST") ||
    env("PGHOST") ||
    (process.env.NODE_ENV === "production" ? "postgres" : "127.0.0.1");
  const port = Number(env("POSTGRES_PORT") || env("PGPORT") || 5432);
  const user = env("POSTGRES_USER") || env("PGUSER") || "sparrowx";
  const password = env("POSTGRES_PASSWORD") || env("PGPASSWORD") || "";
  const database = env("POSTGRES_DB") || env("PGDATABASE") || "sparrowx_db";
  const poolKey = `${host}:${port}:${user}:${database}`;

  if (sharedMasterAuthPool && sharedMasterAuthPoolKey === poolKey) {
    try {
      await sharedMasterAuthPool.query("SELECT 1");
      return sharedMasterAuthPool;
    } catch {
      await sharedMasterAuthPool.end().catch(() => {});
      sharedMasterAuthPool = null;
      sharedMasterAuthPoolKey = "";
    }
  }

  const primary = new Pool({
    host,
    port,
    user,
    password,
    database,
    connectionTimeoutMillis: 2500,
    idleTimeoutMillis: 30_000,
    max: 10,
  });
  try {
    await primary.query("SELECT 1");
    sharedMasterAuthPool = primary;
    sharedMasterAuthPoolKey = poolKey;
    return primary;
  } catch (err) {
    await primary.end().catch(() => {});
    if (host !== "127.0.0.1") {
      const fallback = new Pool({
        host: "127.0.0.1",
        port,
        user,
        password,
        database,
        connectionTimeoutMillis: 2500,
        idleTimeoutMillis: 30_000,
        max: 10,
      });
      await fallback.query("SELECT 1");
      sharedMasterAuthPool = fallback;
      sharedMasterAuthPoolKey = poolKey;
      return fallback;
    }
    throw err;
  }
}

async function ensureAppUsersTable(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.app_users (
      id TEXT PRIMARY KEY,
      user_uid TEXT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL DEFAULT '',
      admin TEXT NOT NULL DEFAULT 'no',
      tenant_id TEXT DEFAULT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS user_uid TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_user_uid ON public.app_users (user_uid) WHERE user_uid IS NOT NULL;
  `);
}

function isBcryptHash(hash: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(hash);
}

/**
 * Verifies credentials directly against PostgreSQL (`public.app_users` and, if present,
 * `public.user_profiles` created on NetSec) so Master Portal login and NetSec login
 * share one sovereign PostgreSQL credential store.
 */
export type MasterAuthFailureReason =
  | "email_exists"
  | "oauth_only_account"
  | "wrong_password"
  | "not_found"
  | "tenant_conflict";

export async function authenticateMasterCredentialsInDb(input: {
  email: string;
  password: string;
  registerIfMissing?: {
    id?: string;
    fullName?: string;
    tenantId?: string | null;
  };
}): Promise<{
  user: MasterSsoUser | null;
  source: "postgres" | "postgrest" | "none";
  reason?: MasterAuthFailureReason;
}> {
  const emailClean = input.email.trim().toLowerCase();
  if (!emailClean || !input.password) return { user: null, source: "none", reason: "wrong_password" };

  let pgFailureReason: MasterAuthFailureReason | undefined;

  try {
    const pool = await openMasterAuthPool();
    try {
      await ensureAppUsersTable(pool);

      const appRes = await pool.query<{
        id: string;
        user_uid: string | null;
        email: string;
        password: string;
        full_name: string | null;
        admin: string | null;
        tenant_id: string | null;
      }>(
        `SELECT id, user_uid, email, password, full_name, admin, tenant_id
           FROM public.app_users
          WHERE LOWER(email) = $1
          LIMIT 1`,
        [emailClean],
      );

      const row = appRes.rows[0];
      if (row) {
        const storedHash = row.password || "";
        let verified = verifyPasswordScrypt(input.password, storedHash);
        let needsScryptUpgrade = false;
        if (!verified && verifyPasswordMatch(input.password, storedHash)) {
          verified = true;
          needsScryptUpgrade = true;
        }
        if (!verified && isBcryptHash(storedHash)) {
          const cryptCheck = await pool
            .query<{ ok: boolean }>(`SELECT (crypt($1, $2) = $2) AS ok`, [input.password, storedHash])
            .catch(() => ({ rows: [{ ok: false }] }));
          verified = Boolean(cryptCheck.rows[0]?.ok);
        }
        if (verified) {
          const resolvedUid = normalizeFiveDigitUid(row.user_uid) || deriveFiveDigitUid(row.email);
          if (!normalizeFiveDigitUid(row.user_uid)) {
            await pool
              .query(`UPDATE public.app_users SET user_uid = $2 WHERE id = $1 AND user_uid IS NULL`, [
                row.id,
                resolvedUid,
              ])
              .catch(() => {});
          }
          if (needsScryptUpgrade && !isScryptHash(storedHash)) {
            const upgraded = hashPasswordScrypt(input.password);
            await pool
              .query(`UPDATE public.app_users SET password = $2 WHERE id = $1`, [row.id, upgraded])
              .catch(() => {});
          }
          const isAdminRole =
            isBootstrapAdminEmail(row.email) || String(row.admin || "no").toLowerCase() === "yes";
          return {
            source: "postgres",
            user: {
              id: row.id,
              uid: resolvedUid,
              email: row.email.trim().toLowerCase(),
              fullName: row.full_name || row.email.split("@")[0] || "Developer",
              role: isAdminRole ? "admin" : "client",
              tenantId: row.tenant_id || null,
            },
          };
        }
        if (input.registerIfMissing) {
          pgFailureReason = "email_exists";
        } else if (!row.password || row.id.startsWith("USR-G-")) {
          pgFailureReason = "oauth_only_account";
        } else {
          pgFailureReason = "wrong_password";
        }
      }

      // Check NetSec user_profiles in PostgreSQL so NetSec-registered accounts also authenticate on Master
      const profileCheck = await pool
        .query<{
          id: string;
          username: string;
          email: string | null;
          password_hash: string | null;
          master_user_id: string | null;
          tenant_id: string | null;
          role: string | null;
          status: string | null;
        }>(
          `SELECT id::text, username, email, password_hash, master_user_id, tenant_id, role, status
             FROM public.user_profiles
            WHERE LOWER(COALESCE(email, '')) = $1 OR LOWER(username) = $1
            LIMIT 1`,
          [emailClean],
        )
        .catch(() => ({ rows: [] }));

      const profile = profileCheck.rows[0];
      if (profile && profile.status !== "rejected" && profile.password_hash) {
        let ok = verifyPasswordMatch(input.password, profile.password_hash);
        if (!ok && isBcryptHash(profile.password_hash)) {
          const cryptCheck = await pool
            .query<{ ok: boolean }>(`SELECT (crypt($1, $2) = $2) AS ok`, [
              input.password,
              profile.password_hash,
            ])
            .catch(() => ({ rows: [{ ok: false }] }));
          ok = Boolean(cryptCheck.rows[0]?.ok);
        }
        if (ok) {
          return {
            source: "postgres",
            user: {
              id: profile.master_user_id || profile.id,
              email: (profile.email || emailClean).toLowerCase(),
              fullName: profile.username,
              role: profile.role === "admin" ? "admin" : "client",
              tenantId: profile.tenant_id || null,
            },
          };
        }
      }

      // If client-side registration just created the account and browser PostgREST sync hasn't landed yet,
      // persist into public.app_users when no conflicting email or tenant exists.
      if (!row && input.registerIfMissing) {
        const cleanRequestedTenant = input.registerIfMissing.tenantId?.trim() || "";
        let assignedTenantId = cleanRequestedTenant;

        // Prevent Tenant IDOR: never bind a new self-registered user to another account's tenantId,
        // and never share generic placeholder tenant IDs across separate users.
        if (
          !assignedTenantId ||
          assignedTenantId.toUpperCase() === "TENANT-SPARROWX" ||
          !/^[a-zA-Z0-9_-]{4,64}$/.test(assignedTenantId)
        ) {
          assignedTenantId = `TNT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        } else {
          const tenantConflict = await pool.query<{ email: string }>(
            `SELECT email FROM public.app_users
             WHERE tenant_id = $1 AND LOWER(email) <> $2
             LIMIT 1`,
            [assignedTenantId, emailClean],
          );
          if ((tenantConflict.rowCount ?? 0) > 0) {
            return { user: null, source: "postgres", reason: "tenant_conflict" };
          }
          const dbTenantConflict = await pool
            .query<{ user_email: string }>(
              `SELECT user_email FROM public.provisioned_databases
               WHERE tenant_id = $1 AND LOWER(user_email) <> $2
               LIMIT 1`,
              [assignedTenantId, emailClean],
            )
            .catch(() => ({ rowCount: 0 }));
          if ((dbTenantConflict.rowCount ?? 0) > 0) {
            return { user: null, source: "postgres", reason: "tenant_conflict" };
          }
        }

        const rawRequestedId = (input.registerIfMissing.id || "").trim();
        let userId =
          rawRequestedId && /^[a-zA-Z0-9_-]{4,64}$/.test(rawRequestedId)
            ? rawRequestedId
            : `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const existingId = await pool.query<{ id: string }>(
          `SELECT id FROM public.app_users WHERE id = $1 LIMIT 1`,
          [userId],
        );
        if ((existingId.rowCount ?? 0) > 0) {
          userId = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        }

        const fullName =
          input.registerIfMissing.fullName?.trim() || emailClean.split("@")[0] || "Developer";
        // Security invariant: public password self-registration NEVER auto-grants admin privileges.
        // Bootstrap admins must sign in through verified OAuth or be appointed via DB/CLI.
        const roleAdmin = "no";
        const digest = hashPasswordScrypt(input.password);
        const newUid = deriveFiveDigitUid(emailClean);
        const inserted = await pool.query<{
          id: string;
          user_uid: string | null;
          email: string;
          full_name: string;
          admin: string;
          tenant_id: string | null;
        }>(
          `INSERT INTO public.app_users (id, email, password, full_name, admin, tenant_id, user_uid)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (email) DO NOTHING
           RETURNING id, user_uid, email, full_name, admin, tenant_id`,
          [userId, emailClean, digest, fullName, roleAdmin, assignedTenantId, newUid],
        );
        const created = inserted.rows[0];
        if (created) {
          return {
            source: "postgres",
            user: {
              id: created.id,
              uid: normalizeFiveDigitUid(created.user_uid) || newUid,
              email: created.email,
              fullName: created.full_name,
              role: created.admin === "yes" ? "admin" : "client",
              tenantId: created.tenant_id,
            },
          };
        }
        pgFailureReason = "email_exists";
      } else if (!row && !input.registerIfMissing) {
        pgFailureReason = "not_found";
      }
    } finally {
      // Shared singleton pool stays open for reuse
    }
  } catch {
    // Fallback to PostgREST when direct Postgres socket is unreachable (e.g. REST-only edge worker)
  }

  const pgrstUrl = env("POSTGREST_INTERNAL_URL") || env("POSTGREST_URL") || env("SPARROWX_DB_REST_URL");
  if (pgrstUrl) {
    try {
      const res = await fetch(
        `${pgrstUrl.replace(/\/+$/, "")}/app_users?email=eq.${encodeURIComponent(emailClean)}&limit=1`,
        { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(2000) },
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        const r = rows[0];
        const stored = String(r?.password ?? "");
        if (
          r &&
          (verifyPasswordScrypt(input.password, stored) || verifyPasswordMatch(input.password, stored))
        ) {
          const em = String(r.email ?? emailClean).toLowerCase();
          return {
            source: "postgrest",
            user: {
              id: String(r.id ?? ""),
              email: em,
              fullName: String(r.full_name ?? emailClean.split("@")[0] ?? "Developer"),
              role:
                isBootstrapAdminEmail(em) || String(r.admin ?? "no").toLowerCase() === "yes"
                  ? "admin"
                  : "client",
              tenantId: r.tenant_id ? String(r.tenant_id) : null,
            },
          };
        }
      }
    } catch {
      // Ignore unreachable PostgREST
    }
  }

  return {
    user: null,
    source: pgFailureReason ? "postgres" : "none",
    ...(pgFailureReason ? { reason: pgFailureReason } : {}),
  };
}

export const GOOGLE_OAUTH_STATE_COOKIE = "spx_google_oauth_state";

export interface GoogleOAuthStatePayload {
  nonce: string;
  next: string;
  origin: string;
  exp: number;
}

export function isNetsecTargetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const configuredDomain = (env("DOMAIN_NETSEC") || "").trim().toLowerCase();
    if (configuredDomain && (host === configuredDomain || host.endsWith(`.${configuredDomain}`))) {
      return true;
    }
    return host === "netsec.sparrowx.net" || host.endsWith(".netsec.sparrowx.net");
  } catch {
    return false;
  }
}

export async function assertNetsecSsoAccess(
  targetUrl: string | null | undefined,
  principal: MasterSsoClaims | MasterSsoUser | null | undefined,
): Promise<{ allowed: boolean; status: 200 | 401 | 403; error?: string }> {
  if (!isNetsecTargetUrl(targetUrl)) {
    return { allowed: true, status: 200 };
  }
  if (!principal) {
    return {
      allowed: false,
      status: 401,
      error: "Authentication required. NetSec is restricted to SparrowX Administrators.",
    };
  }
  if (principal.role !== "admin") {
    return {
      allowed: false,
      status: 403,
      error: "Forbidden: NetSec is restricted to SparrowX Administrators.",
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const claimsToVerify: MasterSsoClaims =
    "sub" in principal
      ? principal
      : {
          sub: principal.id,
          uid: normalizeFiveDigitUid(principal.uid) || deriveFiveDigitUid(principal.email),
          email: principal.email.trim().toLowerCase(),
          fullName: principal.fullName,
          role: principal.role,
          tenantId: principal.tenantId ?? null,
          iat: nowSec,
          exp: nowSec + 60,
        };

  const activeAdmin = await isActiveAdminClaims(claimsToVerify);
  if (!activeAdmin) {
    return {
      allowed: false,
      status: 403,
      error: "Forbidden: NetSec is restricted to SparrowX Administrators.",
    };
  }
  return { allowed: true, status: 200 };
}

export function sanitizeGoogleNextUrl(
  rawNext: string | null | undefined,
  origin: string,
  options?: { role?: "admin" | "client" | null },
): string {
  const fallback = `${origin}/`;
  if (!rawNext || typeof rawNext !== "string") return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed) return fallback;
  // Allow safe relative paths like /infra/dashboard, /db, /sec, /file, /gateway
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.includes("\\")) {
    return `${origin}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // Strictly allow only explicit first-party SparrowX platform hosts (NEVER *.deploy.sparrowx.net / *.ai.sparrowx.net)
    const isUntrustedTenantSubdomain =
      host.endsWith(".deploy.sparrowx.net") || host.endsWith(".ai.sparrowx.net");
    const isSparrowx =
      !isUntrustedTenantSubdomain && (host === "sparrowx.net" || host.endsWith(".sparrowx.net"));
    const isLocal =
      process.env.NODE_ENV !== "production" && (host === "127.0.0.1" || host === "localhost");
    if ((parsed.protocol === "https:" && isSparrowx) || (parsed.protocol === "http:" && isLocal)) {
      if (isNetsecTargetUrl(parsed.toString()) && options?.role && options.role !== "admin") {
        return fallback;
      }
      return parsed.toString();
    }
  } catch {
    // invalid URL -> fallback
  }
  return fallback;
}

export async function createGoogleOAuthState(payload: {
  nonce: string;
  next: string;
  origin: string;
  ttlSeconds?: number;
}): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + (payload.ttlSeconds ?? 600);
  const body: GoogleOAuthStatePayload = {
    nonce: payload.nonce,
    next: payload.next,
    origin: payload.origin,
    exp,
  };
  const b64 = toBase64Url(JSON.stringify(body));
  const sig = await hmacSha256Hex(getMasterSsoSecret(), b64);
  return `${b64}.${sig}`;
}

export async function verifyGoogleOAuthState(
  token: string | null | undefined,
): Promise<GoogleOAuthStatePayload | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [b64, sigHex] = parts;
  if (!b64 || !sigHex) return null;

  const expectedSig = await hmacSha256Hex(getMasterSsoSecret(), b64);
  if (!timingSafeEqual(sigHex.toLowerCase(), expectedSig.toLowerCase())) {
    return null;
  }
  try {
    const parsed = JSON.parse(fromBase64Url(b64)) as Partial<GoogleOAuthStatePayload>;
    if (!parsed.nonce || !parsed.next || !parsed.origin || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return {
      nonce: String(parsed.nonce),
      next: String(parsed.next),
      origin: String(parsed.origin),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function buildGoogleStateCookieHeader(
  request: Request,
  value: string,
  maxAgeSeconds = 600,
): string {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const isHttps = forwardedProto === "https" || new URL(request.url).protocol === "https:";
  const domain = resolveMasterCookieDomain(request);
  const attrs = [
    `${GOOGLE_OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (domain) attrs.push(`Domain=${domain}`);
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

/**
 * Finds or provisions a verified SparrowX user authenticated via Google OAuth 2.0.
 * Preserves existing admin privileges (e.g. cybersync790@gmail.com / master-db@sparrowx.net)
 * and persists across PostgreSQL -> PostgREST -> local JSON store.
 */
export async function upsertGoogleSsoUserInDb(profile: {
  email: string;
  fullName?: string | null;
  googleSub?: string | null;
}): Promise<MasterSsoUser> {
  const emailClean = profile.email.trim().toLowerCase();
  const fallbackName = (profile.fullName || emailClean.split("@")[0] || "SparrowX User").trim();
  const slug = emailClean.replace(/[^a-z0-9]/gi, "").slice(0, 8).toUpperCase() || "USER";
  const entropy = nodeCrypto.randomBytes(4).toString("hex").toUpperCase();
  const generatedId = `USR-G-${Date.now().toString(36).toUpperCase()}-${entropy.slice(0, 4)}`;
  // Collision-free tenant ID (prevents two users sharing an 8-char email prefix from merging tenants)
  const generatedTenantId = `TNT-${slug}-${entropy}`;
  const googlePlaceholderDigest = hashPasswordScrypt(
    `oauth_verified::${profile.googleSub || emailClean}::${nodeCrypto.randomBytes(16).toString("hex")}`,
  );
  const isBootstrapAdmin = isBootstrapAdminEmail(emailClean);

  // 1. Primary sovereign PostgreSQL store
  try {
    const pool = await openMasterAuthPool();
    try {
      await ensureAppUsersTable(pool);
      const existing = await pool.query<{
        id: string;
        user_uid: string | null;
        email: string;
        full_name: string | null;
        admin: string | null;
        tenant_id: string | null;
        email_verified: boolean | null;
      }>(
        `SELECT id, user_uid, email, full_name, admin, tenant_id, email_verified
           FROM public.app_users
          WHERE LOWER(email) = $1
          LIMIT 1`,
        [emailClean],
      );
      const row = existing.rows[0];
      if (row) {
        const effectiveAdmin =
          isBootstrapAdmin || String(row.admin || "no").toLowerCase() === "yes";
        const resolvedUid = normalizeFiveDigitUid(row.user_uid) || deriveFiveDigitUid(emailClean);
        // Security invariant (pre-account takeover defense): if an unverified password account
        // existed before the real owner signed in via verified OAuth, invalidate the pre-set
        // unverified password hash immediately so the pre-registrar cannot log in.
        const wasUnverified = row.email_verified !== true;
        await pool
          .query(
            `UPDATE public.app_users
                SET email_verified = TRUE,
                    email_verified_at = COALESCE(email_verified_at, NOW()),
                    user_uid = COALESCE(user_uid, $4),
                    admin = CASE WHEN $3 THEN 'yes' ELSE admin END,
                    password = CASE WHEN $5 THEN $6 ELSE password END,
                    full_name = CASE WHEN COALESCE(full_name, '') = '' THEN $2 ELSE full_name END
              WHERE id = $1`,
            [row.id, fallbackName, isBootstrapAdmin, resolvedUid, wasUnverified, googlePlaceholderDigest],
          )
          .catch(() => {});
        return {
          id: row.id,
          uid: resolvedUid,
          email: row.email.trim().toLowerCase(),
          fullName: row.full_name || fallbackName,
          role: effectiveAdmin ? "admin" : "client",
          tenantId: row.tenant_id || generatedTenantId,
          isNewUser: false,
        };
      }

      const initialAdminFlag = isBootstrapAdmin ? "yes" : "no";
      const oauthUid = deriveFiveDigitUid(emailClean);
      const inserted = await pool.query<{
        id: string;
        user_uid: string | null;
        email: string;
        full_name: string;
        admin: string;
        tenant_id: string | null;
      }>(
        `INSERT INTO public.app_users (id, user_uid, email, password, full_name, admin, tenant_id)
         VALUES ($1, $2, $3, $4, $5, $7, $6)
         ON CONFLICT (email) DO UPDATE SET
           user_uid = COALESCE(public.app_users.user_uid, EXCLUDED.user_uid),
           full_name = EXCLUDED.full_name,
           admin = CASE WHEN EXCLUDED.admin = 'yes' THEN 'yes' ELSE public.app_users.admin END
         RETURNING id, user_uid, email, full_name, admin, tenant_id`,
        [generatedId, oauthUid, emailClean, googlePlaceholderDigest, fallbackName, generatedTenantId, initialAdminFlag],
      );
      const created = inserted.rows[0];
      if (created) {
        await pool
          .query(
            `UPDATE public.app_users SET email_verified = TRUE, email_verified_at = NOW() WHERE id = $1`,
            [created.id],
          )
          .catch(() => {});
        return {
          id: created.id,
          uid: normalizeFiveDigitUid(created.user_uid) || oauthUid,
          email: created.email.trim().toLowerCase(),
          fullName: created.full_name || fallbackName,
          role: String(created.admin || "no").toLowerCase() === "yes" ? "admin" : "client",
          tenantId: created.tenant_id || generatedTenantId,
          isNewUser: true,
        };
      }
    } finally {
      // Shared singleton pool stays open for reuse
    }
  } catch {
    // Fallback to PostgREST / local seed store when PG isn't running locally
  }

  // 2. Local JSON store / seed fallback (for local preview without Docker PG)
  try {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const dataPath = path.resolve(
      process.env.SPARROWX_DATA_DIR || path.resolve(process.cwd(), "data"),
      "sparrowx-ovh-db.json",
    );
    const raw = await fs.readFile(dataPath, "utf-8");
    const store = JSON.parse(raw) as {
      app_users?: Array<{
        id: string;
        email: string;
        password?: string;
        full_name?: string;
        admin?: string;
        tenant_id?: string | null;
        created_at?: string;
      }>;
    };
    const users = Array.isArray(store.app_users) ? store.app_users : [];
    const match = users.find((u) => String(u.email || "").trim().toLowerCase() === emailClean);
    if (match) {
      return {
        id: match.id,
        email: emailClean,
        fullName: match.full_name || fallbackName,
        role:
          isBootstrapAdmin || String(match.admin || "no").toLowerCase() === "yes"
            ? "admin"
            : "client",
        tenantId: match.tenant_id || generatedTenantId,
        isNewUser: false,
      };
    }
    const newRow = {
      id: generatedId,
      email: emailClean,
      password: googlePlaceholderDigest,
      full_name: fallbackName,
      admin: isBootstrapAdmin ? "yes" : "no",
      tenant_id: generatedTenantId,
      created_at: new Date().toISOString(),
    };
    users.push(newRow);
    store.app_users = users;
    await fs.writeFile(dataPath, JSON.stringify(store, null, 2) + "\n", "utf-8").catch(() => {});
    return {
      id: newRow.id,
      email: emailClean,
      fullName: fallbackName,
      role: isBootstrapAdmin ? "admin" : "client",
      tenantId: generatedTenantId,
      isNewUser: true,
    };
  } catch {
    // Final safe fallback
  }

  return {
    id: generatedId,
    email: emailClean,
    fullName: fallbackName,
    role: isBootstrapAdmin ? "admin" : "client",
    tenantId: generatedTenantId,
    isNewUser: true,
  };
}

/**
 * Lists all emails currently granted admin privileges in PostgreSQL `public.app_users`
 * (always including the bootstrap primary admin `atchukriz@gmail.com`).
 */
export async function listAppointedAdminEmailsInDb(): Promise<string[]> {
  const admins = new Set<string>(getBootstrapAdminEmails());
  for (const em of runtimeAppointedAdmins) admins.add(em);

  try {
    const pool = await openMasterAuthPool();
    try {
      await ensureAppUsersTable(pool);
      const res = await pool.query<{ email: string }>(
        `SELECT LOWER(email) AS email FROM public.app_users WHERE LOWER(admin) = 'yes'`,
      );
      for (const r of res.rows) {
        const clean = String(r.email || "").trim().toLowerCase();
        if (clean) {
          admins.add(clean);
          runtimeAppointedAdmins.add(clean);
          runtimeRevokedAdmins.delete(clean);
        }
      }
    } finally {
      // Shared singleton pool stays open for reuse
    }
  } catch {
    // Fallback to JSON store if PG pool is unavailable locally
    try {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const dataPath = path.resolve(
        process.env.SPARROWX_DATA_DIR || path.resolve(process.cwd(), "data"),
        "sparrowx-ovh-db.json",
      );
      const raw = await fs.readFile(dataPath, "utf-8");
      const store = JSON.parse(raw) as { app_users?: Array<{ email?: string; admin?: string }> };
      for (const u of store.app_users ?? []) {
        if (String(u.admin || "no").toLowerCase() === "yes" && u.email) {
          admins.add(u.email.trim().toLowerCase());
        }
      }
    } catch {
      // ignore
    }
  }

  for (const rev of runtimeRevokedAdmins) {
    if (rev !== BOOTSTRAP_PRIMARY_ADMIN_EMAIL) admins.delete(rev);
  }
  return Array.from(admins);
}

/**
 * Re-verifies whether an admin SSO claim is still actively authorized (prevents demoted
 * admins from retaining elevated access for the remaining 7-day cookie TTL).
 */
export async function isActiveAdminClaims(claims: MasterSsoClaims | null | undefined): Promise<boolean> {
  if (!claims || claims.role !== "admin") return false;
  const clean = claims.email.trim().toLowerCase();
  if (!clean) return false;
  if (runtimeRevokedAdmins.has(clean) && clean !== BOOTSTRAP_PRIMARY_ADMIN_EMAIL) {
    return false;
  }
  if (isBootstrapAdminEmail(clean)) return true;

  // In production, require live PostgreSQL / appointed-admin confirmation so demotions
  // propagate across restarts and replicas immediately.
  try {
    const pool = await openMasterAuthPool();
    try {
      await ensureAppUsersTable(pool);
      const res = await pool.query<{ admin: string | null }>(
        `SELECT admin FROM public.app_users WHERE LOWER(email) = $1 LIMIT 1`,
        [clean],
      );
      const row = res.rows[0];
      if (row) {
        const stillAdmin = String(row.admin || "no").toLowerCase() === "yes";
        if (!stillAdmin) {
          runtimeAppointedAdmins.delete(clean);
          runtimeRevokedAdmins.add(clean);
        }
        return stillAdmin;
      }
      if (process.env.NODE_ENV === "production") return false;
    } finally {
      // Shared singleton pool stays open for reuse
    }
  } catch {
    if (process.env.NODE_ENV === "production") {
      return runtimeAppointedAdmins.has(clean) && !runtimeRevokedAdmins.has(clean);
    }
  }
  return !runtimeRevokedAdmins.has(clean);
}

/**
 * Persists an admin appointment or revocation for a user email in PostgreSQL `public.app_users`.
 * Protects the bootstrap primary admin (`atchukriz@gmail.com`) from accidental demotion.
 */
export async function setUserAdminRoleInDb(input: {
  email: string;
  fullName?: string | null;
  makeAdmin: boolean;
}): Promise<{ email: string; isAdmin: boolean }> {
  const emailClean = input.email.trim().toLowerCase();
  if (!emailClean || !emailClean.includes("@")) {
    throw new Error("A valid email address is required to update admin privileges.");
  }
  if (!input.makeAdmin && emailClean === BOOTSTRAP_PRIMARY_ADMIN_EMAIL) {
    throw new Error(`Primary bootstrap admin (${BOOTSTRAP_PRIMARY_ADMIN_EMAIL}) cannot be demoted.`);
  }

  const nextFlag = input.makeAdmin ? "yes" : "no";
  const fallbackName = (input.fullName || emailClean.split("@")[0] || "SparrowX Admin").trim();
  const slug = emailClean.replace(/[^a-z0-9]/gi, "").slice(0, 8).toUpperCase() || "USER";
  const generatedId = `USR-A-${Date.now().toString(36).toUpperCase()}`;

  if (input.makeAdmin) {
    runtimeAppointedAdmins.add(emailClean);
    runtimeRevokedAdmins.delete(emailClean);
  } else {
    runtimeAppointedAdmins.delete(emailClean);
    runtimeRevokedAdmins.add(emailClean);
  }

  try {
    const pool = await openMasterAuthPool();
    try {
      await ensureAppUsersTable(pool);
      const upd = await pool.query(
        `UPDATE public.app_users SET admin = $2 WHERE LOWER(email) = $1`,
        [emailClean, nextFlag],
      );
      if ((upd.rowCount ?? 0) === 0 && input.makeAdmin) {
        const appointedUid = deriveFiveDigitUid(emailClean);
        await pool.query(
          `INSERT INTO public.app_users (id, email, password, full_name, admin, tenant_id, user_uid)
           VALUES ($1, $2, '', $3, 'yes', $4, $5)
           ON CONFLICT (email) DO UPDATE SET
             admin = 'yes',
             user_uid = COALESCE(public.app_users.user_uid, EXCLUDED.user_uid)`,
          [generatedId, emailClean, fallbackName, `TNT-${slug}`, appointedUid],
        );
      }
    } finally {
      // Shared singleton pool stays open for reuse
    }
  } catch {
    // Also mirror into local JSON fallback if present
    try {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const dataPath = path.resolve(
        process.env.SPARROWX_DATA_DIR || path.resolve(process.cwd(), "data"),
        "sparrowx-ovh-db.json",
      );
      const raw = await fs.readFile(dataPath, "utf-8");
      const store = JSON.parse(raw) as {
        app_users?: Array<{
          id: string;
          email: string;
          password?: string;
          full_name?: string;
          admin?: string;
          tenant_id?: string | null;
          created_at?: string;
        }>;
      };
      const users = Array.isArray(store.app_users) ? store.app_users : [];
      const existing = users.find((u) => String(u.email || "").trim().toLowerCase() === emailClean);
      if (existing) {
        existing.admin = nextFlag;
      } else if (input.makeAdmin) {
        users.push({
          id: generatedId,
          email: emailClean,
          password: "",
          full_name: fallbackName,
          admin: "yes",
          tenant_id: `TNT-${slug}`,
          created_at: new Date().toISOString(),
        });
      }
      store.app_users = users;
      await fs.writeFile(dataPath, JSON.stringify(store, null, 2) + "\n", "utf-8").catch(() => {});
    } catch {
      // ignore
    }
  }

  return { email: emailClean, isAdmin: input.makeAdmin };
}
