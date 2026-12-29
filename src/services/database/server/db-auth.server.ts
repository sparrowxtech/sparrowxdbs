import { env } from "@/services/platform/server/config.server";
import { timingSafeEqual } from "@/services/platform/server/crypto.server";
import { isActiveAdminClaims, readMasterSsoFromRequest } from "@/services/auth/server/master-sso.server";
import { getAppSession } from "@/services/auth/server/session.server";

export interface DbAuthContext {
  authorized: boolean;
  isAdmin: boolean;
  actorId: string;
  actorEmail?: string | undefined;
  tenantId?: string | undefined;
  reason?: string | undefined;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 10_000;

function isLoopbackRequest(request: Request): boolean {
  try {
    // Use request.url hostname (bound to local listener in dev), never the spoofable Host header alone
    const reqHost = new URL(request.url).hostname.toLowerCase();
    return reqHost === "localhost" || reqHost === "127.0.0.1" || reqHost === "::1" || reqHost === "[::1]";
  } catch {
    return false;
  }
}

const SAFE_IP_RE = /^[0-9a-fA-F:.]{3,45}$/;

function sanitizeIp(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_IP_RE.test(trimmed)) return null;
  return trimmed;
}

export function extractClientIp(request: Request): string {
  // Trust CF-Connecting-IP only when explicitly behind Cloudflare.
  const trustCf = env("SPARROWX_TRUST_CLOUDFLARE") === "true";
  const cfIp = sanitizeIp(request.headers.get("cf-connecting-ip") ?? undefined);
  if (trustCf && cfIp) return cfIp;

  // Trust reverse-proxy headers unless explicitly disabled.
  if (env("SPARROWX_TRUST_PROXY") !== "false") {
    const realIp = sanitizeIp(request.headers.get("x-real-ip") ?? undefined);
    if (realIp) return realIp;
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const hops = xff
        .split(",")
        .map((s) => sanitizeIp(s))
        .filter((s): s is string => Boolean(s));
      if (hops.length > 0) return hops[hops.length - 1]!;
    }
  }
  return "127.0.0.1";
}

export function checkDbRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [bucketKey, bucket] of rateBuckets.entries()) {
      if (bucket.resetAt <= now) rateBuckets.delete(bucketKey);
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      const firstKey = rateBuckets.keys().next().value;
      if (firstKey !== undefined) rateBuckets.delete(firstKey);
    }
  }
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function hasValidAdminKey(request: Request): boolean {
  const configured = env("SPARROWX_ADMIN_API_KEY") || env("SPARROWX_SERVICE_KEY");
  if (!configured) return false;

  const headerKey = (request.headers.get("x-sparrowx-admin-key") || "").trim();
  const authHeader = (request.headers.get("authorization") || "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (headerKey && timingSafeEqual(headerKey, configured)) return true;
  if (bearer && timingSafeEqual(bearer, configured)) return true;
  return false;
}

export async function authorizeDbRequest(
  request: Request,
  options?: {
    requireAdmin?: boolean;
    targetTenantId?: string;
    targetEmail?: string;
  },
): Promise<DbAuthContext> {
  if (hasValidAdminKey(request)) {
    return {
      authorized: true,
      isAdmin: true,
      actorId: "sparrowx-admin",
      tenantId: options?.targetTenantId,
      actorEmail: options?.targetEmail,
    };
  }

  const masterSso = await readMasterSsoFromRequest(request).catch(() => null);
  const verifiedMasterAdmin = masterSso ? await isActiveAdminClaims(masterSso) : false;

  if (options?.requireAdmin) {
    if (masterSso && verifiedMasterAdmin) {
      return {
        authorized: true,
        isAdmin: true,
        actorId: masterSso.sub,
        actorEmail: masterSso.email,
        tenantId: masterSso.tenantId ?? undefined,
      };
    }
    const configured = env("SPARROWX_ADMIN_API_KEY") || env("SPARROWX_SERVICE_KEY");
    // Only allow unauthenticated local-dev admin inspection when explicitly opted in via env on loopback.
    const allowLocalDevAdmin =
      process.env.NODE_ENV !== "production" &&
      !configured &&
      env("SPARROWX_ALLOW_LOCAL_DEV_ADMIN") === "true" &&
      isLoopbackRequest(request);
    if (!allowLocalDevAdmin) {
      return {
        authorized: false,
        isAdmin: false,
        actorId: "anonymous",
        reason: "Admin API key required (x-sparrowx-admin-key)",
      };
    }
    return {
      authorized: true,
      isAdmin: true,
      actorId: "local-dev-admin",
    };
  }

  if (masterSso) {
    const isAdmin = verifiedMasterAdmin;
    if (!isAdmin) {
      if (
        options?.targetEmail &&
        options.targetEmail.trim().toLowerCase() !== masterSso.email.trim().toLowerCase()
      ) {
        return {
          authorized: false,
          isAdmin: false,
          actorId: masterSso.sub,
          reason: "Forbidden: target email does not match authenticated Master SSO account.",
        };
      }
      if (options?.targetTenantId) {
        const cleanTargetTenant = options.targetTenantId.trim();
        if (
          !masterSso.tenantId ||
          cleanTargetTenant.toLowerCase() === "all" ||
          cleanTargetTenant.toLowerCase() === "tnt-system" ||
          cleanTargetTenant !== masterSso.tenantId.trim()
        ) {
          return {
            authorized: false,
            isAdmin: false,
            actorId: masterSso.sub,
            reason: "Forbidden: target tenant does not match authenticated Master SSO tenant.",
          };
        }
      }
    }
    const resolvedTenantId = isAdmin
      ? options?.targetTenantId ?? masterSso.tenantId ?? undefined
      : masterSso.tenantId ?? undefined;
    return {
      authorized: true,
      isAdmin,
      actorId: masterSso.sub,
      actorEmail: masterSso.email,
      ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
    };
  }

  const session = await getAppSession().catch(() => null);
  let sessionEmail = session?.data?.demo?.email?.trim().toLowerCase() || undefined;
  const sessionUserId = session?.data?.clientId || session?.data?.discordId || undefined;

  if (sessionUserId) {
    if (!sessionEmail && session?.data?.clientId) {
      try {
        const { getClient } = await import("@/services/database/server/db.server");
        const clientRow = await getClient(session.data.clientId);
        if (clientRow?.email) sessionEmail = clientRow.email.trim().toLowerCase();
      } catch {
        // fail closed below if email/tenant is required
      }
    }
    // Fail closed if caller targets a specific email/tenant we cannot verify ownership of
    if (options?.targetTenantId) {
      return {
        authorized: false,
        isAdmin: false,
        actorId: sessionUserId,
        reason: "Forbidden: Master SSO session required for tenant-scoped database access.",
      };
    }
    if (options?.targetEmail) {
      if (!sessionEmail || options.targetEmail.trim().toLowerCase() !== sessionEmail) {
        return {
          authorized: false,
          isAdmin: false,
          actorId: sessionUserId,
          reason: "Forbidden: target email does not match authenticated session.",
        };
      }
    }
    if (!sessionEmail) {
      return {
        authorized: false,
        isAdmin: false,
        actorId: sessionUserId,
        reason: "Forbidden: verified account email required.",
      };
    }
    return {
      authorized: true,
      isAdmin: false,
      actorId: sessionUserId,
      actorEmail: sessionEmail,
    };
  }

  // Fail closed in production (never allow env override to disable auth in production).
  const isLocalDevOverride =
    process.env.NODE_ENV !== "production" &&
    env("SPARROWX_STRICT_DB_AUTH") === "false" &&
    isLoopbackRequest(request);

  if (!isLocalDevOverride) {
    return {
      authorized: false,
      isAdmin: false,
      actorId: "anonymous",
      reason: "Authentication required for SparrowX DB API",
    };
  }

  return {
    authorized: true,
    isAdmin: false,
    actorId: options?.targetEmail || options?.targetTenantId || "studio-user",
    actorEmail: options?.targetEmail,
    tenantId: options?.targetTenantId,
  };
}
