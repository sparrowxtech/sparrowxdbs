import crypto from "node:crypto";
import { checkDbRateLimit, extractClientIp } from "@/services/database/server/db-auth.server";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_API_JSON_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
const FILE_UPLOAD_PATH_PREFIXES = ["/api/drop", "/api/files", "/api/storage"];
const EXTERNAL_INGEST_PATH_PREFIXES = [
  "/api/pay/upi-ingest",
  "/api/payments/upi/webhook",
  "/api/public/razorpay/webhook",
  "/api/webhooks/github",
  "/api/v1/telemetry",
  "/api/v1/verify",
  "/api/v1/ingest",
  "/api/client-protect/",
];

function isHttpsRequest(request: Request): boolean {
  const fwdProto = (request.headers.get("x-forwarded-proto") || "").split(",")[0]?.trim().toLowerCase();
  return request.url.startsWith("https://") || fwdProto === "https";
}

/**
 * Applies consistent production HTTP security headers across API, SSR, and WAF responses
 * and strips framework-identifying headers.
 */
export function applyBackendSecurityHeaders(headers: Headers, request: Request): void {
  headers.delete("X-Powered-By");
  headers.delete("x-powered-by");

  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "SAMEORIGIN");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("Permissions-Policy")) {
    headers.set(
      "Permissions-Policy",
      'camera=(), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")',
    );
  }
  if (!headers.has("Cross-Origin-Opener-Policy")) {
    headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  }
  if (!headers.has("Cross-Origin-Resource-Policy")) {
    headers.set("Cross-Origin-Resource-Policy", "same-site");
  }
  if (!headers.has("X-Request-Id")) {
    headers.set("X-Request-Id", crypto.randomUUID());
  }
  if (!headers.has("Content-Security-Policy")) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://*.razorpay.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://*.adtrafficquality.google https://partner.googleadservices.com https://adservice.google.com https://www.googletagservices.com https://fundingchoicesmessages.google.com https://www.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; font-src 'self' data: https://fonts.gstatic.com; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://tpc.googlesyndication.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://*.adtrafficquality.google https://fundingchoicesmessages.google.com https://www.google.com; object-src 'none'; frame-ancestors 'self'; base-uri 'self'",
    );
  }
  if (isHttpsRequest(request) && !headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }
}

export interface ApiHardeningOptions {
  enforceRateLimit?: boolean;
  maxBodyBytes?: number;
}

/**
 * Enforces payload-size limits, cross-site mutation CSRF protection, and
 * global mutation rate limiting on `/api/` and `/rest/v1/` routes.
 */
export function guardApiRequestHardening(
  request: Request,
  allowedFirstPartyHosts: Set<string>,
  options: ApiHardeningOptions = {},
): Response | null {
  let pathname = "/";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }

  const isApiPath = pathname.startsWith("/api/") || pathname.startsWith("/rest/v1/");
  if (!isApiPath) return null;

  const method = request.method.toUpperCase();
  if (!MUTATION_METHODS.has(method)) return null;

  // 1. Body-size DoS guard (skip large file upload endpoints)
  const isFileUpload = FILE_UPLOAD_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  const maxBytes = options.maxBodyBytes ?? MAX_API_JSON_BODY_BYTES;
  const contentLengthHeader = request.headers.get("content-length");
  if (!isFileUpload && contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return Response.json(
        { ok: false, error: "Request payload exceeds maximum allowed size." },
        { status: 413, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  // 2. Browser Origin & Sec-Fetch-Site CSRF guard (exempt server-to-server webhooks & public telemetry SDKs)
  const isExternalIngest = EXTERNAL_INGEST_PATH_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix),
  );
  const originHeader = (request.headers.get("origin") || "").trim();
  const secFetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (!isExternalIngest && !originHeader && secFetchSite === "cross-site") {
    return Response.json(
      { ok: false, error: "Cross-site request blocked." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!isExternalIngest && originHeader) {
    let originAllowed = false;
    try {
      const parsedOrigin = new URL(originHeader);
      const hostLower = parsedOrigin.hostname.toLowerCase();
      const isLocalOrigin =
        process.env.NODE_ENV !== "production" &&
        (parsedOrigin.protocol === "http:" || parsedOrigin.protocol === "https:") &&
        (hostLower === "localhost" || hostLower === "127.0.0.1");
      if (parsedOrigin.protocol === "https:" && allowedFirstPartyHosts.has(hostLower)) {
        originAllowed = true;
      } else if (isLocalOrigin) {
        originAllowed = true;
      }
    } catch {
      originAllowed = false;
    }

    if (!originAllowed) {
      return Response.json(
        { ok: false, error: "Cross-site origin blocked." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  // 3. Global API mutation rate-limit safety net
  const shouldRateLimit = options.enforceRateLimit ?? !process.env.VITEST;
  if (shouldRateLimit) {
    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`global-api-mut:${ip}`, 180, 60_000);
    if (!rate.allowed) {
      return Response.json(
        { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        {
          status: 429,
          headers: {
            "Retry-After": String(rate.retryAfterSec),
            "Cache-Control": "no-store",
          },
        },
      );
    }
  }

  return null;
}
