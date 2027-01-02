import crypto from "node:crypto";
import "@/services/support/lib/error-capture";

import { consumeLastCapturedError } from "@/services/support/lib/error-capture";
import { renderErrorPage } from "@/services/support/lib/error-page";
import { ERROR_REGISTRY, type ErrorCode } from "@/services/support/lib/error-registry";
import migratedSeedData from "./lib/migrated-seed.json";
import {
  createRateLimiter,
  handleContactRequest,
  type ContactInquiryRecord,
} from "@/services/support/lib/contact-inquiry";
import {
  authorizeDbRequest,
  checkDbRateLimit,
  extractClientIp,
} from "@/services/database/server/db-auth.server";
import { timingSafeEqual } from "@/services/platform/server/crypto.server";
import { sendDiscordTelemetry } from "@/services/platform/server/discord-webhook.server";
import {
  createUpiOrder,
  getUpiGatewayConfig,
  getUpiOrder,
  listRecentUpiOrders,
  processUpiAutoWebhook,
  verifyUpiUtr,
} from "@/services/billing/server/upi-payments.server";
import {
  buildHostRobotsTxt,
  buildHostSitemapXml,
  isNoIndexPath,
  isRetiredSeoRequest,
  resolveCanonicalSubdomainRedirect,
  resolveCanonicalUrlForRequest,
} from "@/services/platform/lib/seo-profiles";
import { handleLiveEdgeWaf } from "@/services/security/server/edge-waf.server";
import {
  applyBackendSecurityHeaders,
  guardApiRequestHardening,
} from "@/services/security/server/backend-hardening.server";
import { startNetworkPulseScheduler } from "@/services/infra/server/network-telemetry-reporter.server";
import { startInfraMaintainer } from "@/services/infra/server/infra-maintainer.server";
import { installProcessSelfCareGuards } from "@/services/platform/server/self-care.server";
import {
  isServiceEnabled,
  matchDisabledOrRetiredRequest,
} from "@/services/platform/lib/service-availability";

// Install idempotent process-level self-care guards (no-op in tests)
installProcessSelfCareGuards();
if (isServiceEnabled("infra")) {
  // Launch the 10-minute OVH network, IP pool & All-India latency Discord pulse (no-op in tests)
  startNetworkPulseScheduler();
  // Launch the autonomous Proxmox/OVH/IP-pool self-healing maintainer daemon (no-op in tests)
  startInfraMaintainer();
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// Explicit first-party SparrowX hosts allowed for credentialed CORS.
// Untrusted tenant app subdomains (*.deploy.sparrowx.net, *.ai.sparrowx.net) are strictly excluded.
const FIRST_PARTY_CORS_HOSTS = new Set([
  "sparrowx.net",
  "www.sparrowx.net",
  "db.sparrowx.net",
  "file.sparrowx.net",
  "api.sparrowx.net",
  "infra.sparrowx.net",
  "deploy.sparrowx.net",
  "agents.sparrowx.net",
  "netsec.sparrowx.net",
  "game.sparrowx.net",
  "game.dash.sparrowx.net",
  "game.panel.sparrowx.net",
  "pro.sparrowx.net",
  "free.sparrowx.net",
  "free.game.sparrowx.net",
]);

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = (request.headers.get("origin") || "").trim();
  const base: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key, x-sparrowx-admin-key",
    Vary: "Origin",
  };
  if (origin) {
    try {
      const parsed = new URL(origin);
      const h = parsed.hostname.toLowerCase();
      const allowed =
        (parsed.protocol === "https:" && FIRST_PARTY_CORS_HOSTS.has(h)) ||
        (process.env.NODE_ENV !== "production" &&
          parsed.protocol === "http:" &&
          (h === "localhost" || h === "127.0.0.1"));
      if (allowed) {
        base["Access-Control-Allow-Origin"] = origin;
        base["Access-Control-Allow-Credentials"] = "true";
      }
    } catch {
      // ignore malformed origin
    }
  }
  return base;
}

// Strict table allowlist for non-admin reads & writes (replaces bypassable blocklist)
const SENSITIVE_REST_TABLES = new Set([
  "app_users",
  "client_tenants",
  "contact_inquiries",
  "provisioned_databases",
  "provisioned_db_backups",
  "provisioned_db_audit_logs",
  "email_verification_codes",
  "tenant_ips",
  "incidents",
  "clients",
  "subscriptions",
  "coin_transactions",
  "promo_codes",
  "billing_credits",
  "billing_transactions",
  "deploy_users",
  "deploy_sessions",
  "deploy_oauth_accounts",
  "deploy_env_vars",
  "protected_services",
  "team_members",
  "user_profiles",
  "sbs_users",
  "audit_logs",
]);

const NON_ADMIN_ALLOWED_READ_TABLES = new Set([
  "app_users",
  "client_tenants",
  "contact_inquiries",
  "incidents",
  "tenant_ips",
  "protected_services",
  "threat_indicators",
  "assets",
  "vulnerabilities",
  "integrations",
  "audit_logs",
]);

const SECRET_COLUMN_RE =
  /^(password|password_hash|token_hash|tokenhash|api_key|webhook_secret|ptero_password_enc|access_token_enc|refresh_token_enc|value_enc|code_hash|secret|private_key)$/i;

function stripSecretColumns(row: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SECRET_COLUMN_RE.test(k)) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

function findVerifiedTenantByApiKey(rawKey: string): Record<string, unknown> | null {
  const cleaned = rawKey.replace(/^Bearer\s+/i, "").trim();
  if (!cleaned || cleaned.length < 16) return null;
  const tenants = getTableRows("client_tenants");
  for (const t of tenants) {
    const storedKey = String(t.api_key ?? "").trim();
    if (storedKey && timingSafeEqual(cleaned, storedKey)) {
      return t;
    }
  }
  return null;
}

// Sovereign Built-in Table Store (used when POSTGREST_INTERNAL_URL is not configured or as fast cache)
const sovereignTableStore = new Map<string, Array<Record<string, unknown>>>();

function getTableRows(tableName: string): Array<Record<string, unknown>> {
  if (!sovereignTableStore.has(tableName)) {
    const seedTable = (migratedSeedData as Record<string, Array<Record<string, unknown>>>)[
      tableName
    ];
    sovereignTableStore.set(tableName, Array.isArray(seedTable) ? [...seedTable] : []);
  }
  return sovereignTableStore.get(tableName)!;
}

function matchesPostgrestFilters(row: Record<string, unknown>, searchParams: URLSearchParams): boolean {
  for (const [key, rawVal] of searchParams.entries()) {
    if (key === "select" || key === "order" || key === "limit" || key === "offset") continue;
    const cell = row[key];
    if (rawVal.startsWith("eq.")) {
      const target = rawVal.slice(3);
      if (String(cell ?? "") !== target) return false;
    } else if (rawVal.startsWith("neq.")) {
      const target = rawVal.slice(4);
      if (String(cell ?? "") === target) return false;
    } else if (rawVal.startsWith("ilike.")) {
      const target = rawVal.slice(6).toLowerCase();
      if (String(cell ?? "").toLowerCase() !== target) return false;
    } else if (rawVal.startsWith("in.(") && rawVal.endsWith(")")) {
      const list = rawVal
        .slice(4, -1)
        .split(",")
        .map((item) => item.replace(/^"|"$/g, ""));
      if (!list.includes(String(cell ?? ""))) return false;
    }
  }
  return true;
}

async function handleSovereignRestApi(request: Request, url: URL): Promise<Response | null> {
  const match = url.pathname.match(/^\/rest\/v1\/([a-zA-Z0-9_]+)$/);
  if (!match) return null;
  const tableName = match[1]!;
  const corsHeaders = buildCorsHeaders(request);

  // Security (C-07): Fail closed — require authentication for ALL /rest/v1/:table reads & mutations
  const auth = await authorizeDbRequest(request);
  if (!auth || !auth.authorized) {
    return new Response(JSON.stringify({ error: "Authentication required." }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  const rows = getTableRows(tableName);

  // If running alongside self-hosted PostgREST container on OVH Ubuntu, sync & merge with PostgREST
  const postgrestInternal = process.env.POSTGREST_INTERNAL_URL || "http://127.0.0.1:3001";
  if (request.method === "GET" || request.method === "HEAD") {
    let combinedRows = [...rows];
    try {
      const upstreamUrl = `${postgrestInternal.replace(/\/+$/, "")}/${tableName}`;
      const upstreamRes = await fetch(upstreamUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      });
      if (upstreamRes.ok) {
        const pgRows = (await upstreamRes.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(pgRows) && pgRows.length > 0) {
          const seenKeys = new Set<string>();
          const merged: Array<Record<string, unknown>> = [];
          const getKey = (r: Record<string, unknown>) =>
            tableName === "app_users"
              ? String(r.email ?? r.id ?? "").trim().toLowerCase()
              : String(r.id ?? "");

          for (const pgRow of pgRows) {
            const k = getKey(pgRow);
            if (k) seenKeys.add(k);
            merged.push(pgRow);
          }
          for (const memRow of rows) {
            const k = getKey(memRow);
            if (!k || !seenKeys.has(k)) {
              if (k) seenKeys.add(k);
              merged.push(memRow);
            }
          }
          combinedRows = merged;
        }
      }
    } catch {
      // PostgREST container not reachable; use in-memory + migratedSeedData store
    }

    // Strict account/tenant row isolation for non-admin callers
    if (auth && !auth.isAdmin) {
      if (!NON_ADMIN_ALLOWED_READ_TABLES.has(tableName)) {
        return new Response(
          JSON.stringify({ error: "Forbidden: administrator privileges required for this table." }),
          {
            status: 403,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
          },
        );
      }
      const actorEmail = (auth.actorEmail || "").toLowerCase();
      const actorTenant = auth.tenantId || "";
      if (tableName === "app_users") {
        combinedRows = combinedRows.filter(
          (r) => actorEmail && String(r.email ?? "").toLowerCase() === actorEmail,
        );
      } else if (tableName === "client_tenants") {
        combinedRows = combinedRows.filter(
          (r) =>
            (actorEmail && String(r.contact_email ?? "").toLowerCase() === actorEmail) ||
            (actorTenant && String(r.id ?? "") === actorTenant),
        );
      } else if (tableName === "contact_inquiries") {
        combinedRows = combinedRows.filter(
          (r) => actorEmail && String(r.email ?? "").toLowerCase() === actorEmail,
        );
      } else if (
        tableName === "incidents" ||
        tableName === "tenant_ips" ||
        tableName === "audit_logs" ||
        tableName === "protected_services" ||
        tableName === "assets" ||
        tableName === "vulnerabilities" ||
        tableName === "integrations"
      ) {
        combinedRows = combinedRows.filter(
          (r) => actorTenant && String(r.tenant_id ?? r.tenantId ?? "") === actorTenant,
        );
      }
    }

    let result = combinedRows
      .filter((row) => matchesPostgrestFilters(row, url.searchParams))
      .map(stripSecretColumns);
    const orderParam = url.searchParams.get("order");
    if (orderParam) {
      const [col, dir] = orderParam.split(".");
      if (col) {
        result = [...result].sort((a, b) => {
          const va = String(a[col] ?? "");
          const vb = String(b[col] ?? "");
          return dir === "desc" ? vb.localeCompare(va) : va.localeCompare(vb);
        });
      }
    }
    const limitParam = url.searchParams.get("limit");
    if (limitParam) {
      const n = Number.parseInt(limitParam, 10);
      if (Number.isFinite(n) && n > 0) result = result.slice(0, n);
    }
    return new Response(request.method === "HEAD" ? null : JSON.stringify(result), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Content-Range": `0-${Math.max(0, result.length - 1)}/${result.length}`,
        ...corsHeaders,
      },
    });
  }

  // Enforce strict RBAC & tenant isolation on ALL write operations (POST / PATCH / DELETE).
  // Security (C-07): audit_logs is append-only / server-managed and NEVER writable/deletable by non-admins.
  const NON_ADMIN_WRITABLE_TABLES = new Set(["incidents", "tenant_ips", "contact_inquiries"]);

  if (auth && !auth.isAdmin) {
    if (!NON_ADMIN_WRITABLE_TABLES.has(tableName)) {
      void sendDiscordTelemetry({
        category: "security",
        severity: "high",
        service: "SparrowX REST API",
        title: `Blocked non-admin write to protected table: ${tableName}`,
        ip: extractClientIp(request),
        dedupeKey: `rest-403-write:${tableName}:${auth.actorEmail || auth.actorId}`,
        fields: { Table: tableName, Method: request.method, Actor: auth.actorEmail || auth.actorId },
      });
      return new Response(
        JSON.stringify({ error: "Forbidden: direct mutations on protected tables require admin privileges." }),
        {
          status: 403,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
        },
      );
    }
    const actorTenant = auth.tenantId || "";
    const actorEmail = (auth.actorEmail || "").toLowerCase();
    if (tableName === "incidents" || tableName === "tenant_ips") {
      if (!actorTenant) {
        return new Response(JSON.stringify({ error: "Forbidden: tenant scope required." }), {
          status: 403,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
        });
      }
      if (request.method === "PATCH" || request.method === "DELETE") {
        const reqTenantFilter = url.searchParams.get("tenant_id") || url.searchParams.get("tenantId");
        if (reqTenantFilter && reqTenantFilter !== `eq.${actorTenant}`) {
          return new Response(JSON.stringify({ error: "Forbidden: cross-tenant mutation blocked." }), {
            status: 403,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
          });
        }
        url.searchParams.set("tenant_id", `eq.${actorTenant}`);
      }
    } else if (tableName === "contact_inquiries") {
      if (!actorEmail) {
        return new Response(JSON.stringify({ error: "Forbidden: account scope required." }), {
          status: 403,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
        });
      }
      if (request.method === "PATCH" || request.method === "DELETE") {
        url.searchParams.set("email", `eq.${actorEmail}`);
      }
    }
  }

  // Sanitize request payloads BEFORE forwarding to PostgREST so non-admins cannot inject or reassign tenant_id/email
  let sanitizedWritePayload: unknown;
  let forwardBodyText: string | undefined;
  const rawPreferHeader = request.headers.get("Prefer") || "";
  const safePreferHeader =
    !auth.isAdmin && /merge-duplicates/i.test(rawPreferHeader) ? "" : rawPreferHeader;

  if (request.method === "POST") {
    try {
      const payload = (await request.json()) as Record<string, unknown> | Array<Record<string, unknown>>;
      const incoming = Array.isArray(payload) ? payload : [payload];
      const normalized = incoming.map((item) => {
        const rec: Record<string, unknown> = {
          ...item,
          created_at: item.created_at || new Date().toISOString(),
        };
        if (!auth.isAdmin) {
          if (tableName === "incidents" || tableName === "tenant_ips") {
            rec.tenant_id = auth.tenantId;
            delete rec.tenantId;
          } else if (tableName === "contact_inquiries") {
            rec.email = (auth.actorEmail || "").toLowerCase();
          }
        }
        return rec;
      });
      sanitizedWritePayload = Array.isArray(payload) ? normalized : normalized[0];
      forwardBodyText = JSON.stringify(sanitizedWritePayload);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
  } else if (request.method === "PATCH") {
    try {
      const patch = { ...((await request.json()) as Record<string, unknown>) };
      if (!auth.isAdmin) {
        delete patch.id;
        delete patch.tenant_id;
        delete patch.tenantId;
        delete patch.email;
      }
      sanitizedWritePayload = patch;
      forwardBodyText = JSON.stringify(patch);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid PATCH payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
  }

  // Forward sanitized write operations (POST / PATCH / DELETE) to PostgREST
  try {
    const upstreamUrl = `${postgrestInternal.replace(/\/+$/, "")}/${tableName}${url.search}`;
    await fetch(upstreamUrl, {
      method: request.method,
      headers: {
        "Content-Type": "application/json",
        Accept: request.headers.get("Accept") || "application/json",
        ...(safePreferHeader ? { Prefer: safePreferHeader } : {}),
      },
      ...(forwardBodyText !== undefined ? { body: forwardBodyText } : {}),
    });
  } catch {
    // Ignore if PostgREST container is offline; memory store handles it below
  }

  if (request.method === "POST") {
    const incoming = Array.isArray(sanitizedWritePayload)
      ? (sanitizedWritePayload as Array<Record<string, unknown>>)
      : [sanitizedWritePayload as Record<string, unknown>];
    const inserted: Array<Record<string, unknown>> = [];
    for (const record of incoming) {
      const recordId = record.id ? String(record.id) : "";
      if (recordId) {
        const existingIdx = rows.findIndex((r) => String(r.id ?? "") === recordId);
        if (existingIdx >= 0) {
          const existingRow = rows[existingIdx]!;
          // Prevent cross-tenant ID overwrite by non-admins
          if (!auth.isAdmin) {
            const existingTenant = String(existingRow.tenant_id ?? existingRow.tenantId ?? "");
            const existingEmail = String(existingRow.email ?? "").toLowerCase();
            const ownsRow =
              tableName === "contact_inquiries"
                ? existingEmail === (auth.actorEmail || "").toLowerCase()
                : Boolean(auth.tenantId && existingTenant === auth.tenantId);
            if (!ownsRow) {
              return new Response(JSON.stringify({ error: "Conflict: record belongs to another tenant." }), {
                status: 409,
                headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
              });
            }
          }
          const merged = { ...existingRow, ...record };
          rows[existingIdx] = merged;
          inserted.push(stripSecretColumns(merged));
          continue;
        }
      }
      rows.unshift(record);
      inserted.push(stripSecretColumns(record));
    }
    return new Response(JSON.stringify(inserted), {
      status: 201,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  if (request.method === "PATCH") {
    const patch = sanitizedWritePayload as Record<string, unknown>;
    const updated: Array<Record<string, unknown>> = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row && matchesPostgrestFilters(row, url.searchParams)) {
        const merged = { ...row, ...patch };
        rows[i] = merged;
        updated.push(stripSecretColumns(merged));
      }
    }
    return new Response(JSON.stringify(updated), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  if (request.method === "DELETE") {
    if (auth && !auth.isAdmin && url.searchParams.toString() === "") {
      return new Response(JSON.stringify({ error: "Forbidden: bulk delete requires filter or admin." }), {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    const remaining = rows.filter((row) => !matchesPostgrestFilters(row, url.searchParams));
    sovereignTableStore.set(tableName, remaining);
    return new Response(JSON.stringify({ deleted: rows.length - remaining.length }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  return new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const contactRateLimiter = createRateLimiter(5, 60 * 60 * 1000);

// Persist to self-hosted PostgREST when reachable; otherwise keep in the in-memory store
// so the submission is never silently lost while the DB container warms up.
async function persistContactInquiry(record: ContactInquiryRecord): Promise<void> {
  // Always forward form submissions to SparrowX Discord Telemetry Webhook
  void import("@/services/platform/server/discord-webhook.server")
    .then(({ sendDiscordTelemetry }) =>
      sendDiscordTelemetry({
        category: "form",
        severity: "info",
        service: "SparrowX Forms & Inquiries",
        title: `New Submission — ${record.topic || "General Inquiry"}`,
        description: record.message,
        fields: {
          Ticket: record.id,
          Name: record.name,
          Email: record.email,
          Topic: record.topic,
          "Submitted At": record.created_at,
        },
      }),
    )
    .catch(() => { });

  const postgrestInternal = process.env.POSTGREST_INTERNAL_URL || "http://127.0.0.1:3001";
  try {
    const res = await fetch(`${postgrestInternal.replace(/\/+$/, "")}/contact_inquiries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(record),
    });
    if (res.ok) return;
  } catch {
    // fall through to in-memory store
  }
  getTableRows("contact_inquiries").unshift({ ...record });
}

// Real Ingestion & Handshake Endpoints for External Client Services
async function handleSparrowxApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const corsHeaders = buildCorsHeaders(request);

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // 0. Sovereign PostgREST-Compatible Endpoint (/rest/v1/:table)
  if (url.pathname.startsWith("/rest/v1/")) {
    const restResponse = await handleSovereignRestApi(request, url);
    if (restResponse) return restResponse;
  }

  // 0b. Public contact inquiry form
  if (url.pathname === "/api/v1/contact") {
    return handleContactRequest(request, {
      persist: persistContactInquiry,
      limiter: contactRateLimiter,
      corsHeaders,
    });
  }

  // 1. Minimal Health Probe (zero internal IP / nameserver / version disclosure)
  if (url.pathname === "/api/v1/health" || url.pathname === "/api/health") {
    return new Response(
      JSON.stringify({
        status: "healthy",
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      },
    );
  }

  // 2. Client SDK & Connector Verification Endpoint
  const isVerifyRoute =
    url.pathname === "/api/v1/verify" ||
    url.pathname === "/api/verify" ||
    /^\/api\/v1\/tenant\/[^/]+\/verify$/.test(url.pathname);

  if (isVerifyRoute) {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed. Use POST." }), {
        status: 405,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`verify:${ip}`, 30, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    const key = request.headers.get("x-sparrowx-key") || request.headers.get("authorization") || "";
    let bodyData: Record<string, unknown> = {};
    try {
      bodyData = (await request.json()) as Record<string, unknown>;
    } catch {
      // Body may be empty
    }

    const pathTenantMatch = url.pathname.match(/\/api\/v1\/tenant\/([^/]+)\/verify/);
    const tenantId = (pathTenantMatch ? pathTenantMatch[1] : (bodyData.tenantId as string)) || "";
    const apiKey = key || (bodyData.apiKey as string) || "";
    const matchedTenant = findVerifiedTenantByApiKey(apiKey);
    const ssoAuth = !matchedTenant ? await authorizeDbRequest(request, tenantId ? { targetTenantId: tenantId } : {}) : null;
    const isValidKey = Boolean(
      (matchedTenant && (!tenantId || String(matchedTenant.id ?? "") === tenantId)) ||
      ssoAuth?.authorized,
    );

    return new Response(
      JSON.stringify({
        verified: isValidKey,
        tenantId: isValidKey ? tenantId || String(matchedTenant?.id ?? "default") : "",
        status: isValidKey ? "Connected & Active" : "Key Verification Failed",
        message: isValidKey
          ? "SparrowX connector handshake established."
          : "Invalid or missing SparrowX Ingestion Key.",
        timestamp: new Date().toISOString(),
      }),
      {
        status: isValidKey ? 200 : 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      },
    );
  }

  // 2b. Tenant Database Dedicated IPs Table API (authenticated & tenant-scoped)
  const tenantIpsMatch = url.pathname.match(/^\/api\/v1\/tenant\/([^/]+)\/ips(?:\/([^/]+))?$/);
  if (tenantIpsMatch) {
    const tenantId = tenantIpsMatch[1] ?? "";
    const ipRecordId = tenantIpsMatch[2];
    const auth = await authorizeDbRequest(request, { targetTenantId: tenantId });
    if (!auth.authorized) {
      return new Response(JSON.stringify({ error: "Authentication required." }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    }
    const dbPartition = `spx_db_${tenantId.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
    const ipTableName = `${dbPartition}_ips`;
    const ipRows = getTableRows("tenant_ips");

    if (request.method === "GET") {
      const tenantRecords = ipRows.filter(
        (r) => String(r.tenantId ?? r.tenant_id ?? "") === tenantId,
      );
      return new Response(
        JSON.stringify({
          tenantId,
          status: "online",
          records: tenantRecords,
          timestamp: new Date().toISOString(),
        }),
        { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
      );
    }

    if (request.method === "POST") {
      try {
        const body = (await request.json()) as { ipAddress?: string; label?: string; type?: string; notes?: string };
        const cleanIp = (body.ipAddress || "").trim();
        const ipv4Pattern = /^((25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)(\/([0-9]|[1-2][0-9]|3[0-2]))?$/;
        const ipv6Pattern = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;

        if (!cleanIp || (!ipv4Pattern.test(cleanIp) && !ipv6Pattern.test(cleanIp))) {
          return new Response(
            JSON.stringify({
              error: "Invalid IP address format. Must be a valid IPv4, CIDR, or IPv6 address.",
            }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
          );
        }

        const newRecord = {
          id: `ip_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
          tenantId,
          tenant_id: tenantId,
          databaseName: dbPartition,
          database_name: dbPartition,
          tableName: ipTableName,
          table_name: ipTableName,
          ipAddress: cleanIp,
          ip_address: cleanIp,
          label: body.label?.trim().slice(0, 80) || "Server Origin Host",
          type: body.type || "server_wan",
          status: "Active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastProbeStatus: "Pending",
          notes: body.notes?.trim().slice(0, 240) || undefined,
        };

        ipRows.unshift(newRecord);

        return new Response(
          JSON.stringify({
            success: true,
            message: `IP ${cleanIp} added successfully.`,
            record: newRecord,
          }),
          { status: 201, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
        );
      } catch {
        return new Response(
          JSON.stringify({ error: "Invalid JSON payload" }),
          { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
        );
      }
    }

    if (request.method === "DELETE") {
      if (ipRecordId) {
        const remaining = ipRows.filter(
          (r) => !(String(r.id ?? "") === ipRecordId && String(r.tenantId ?? r.tenant_id ?? "") === tenantId),
        );
        sovereignTableStore.set("tenant_ips", remaining);
      }
      return new Response(
        JSON.stringify({
          success: true,
          tenantId,
        }),
        { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
      );
    }
  }

  // 2c. Tenant API Credentials Reset Endpoint (authenticated + CSPRNG)
  const tenantResetMatch = url.pathname.match(/^\/api\/v1\/tenant\/([^/]+)\/reset-(?:credentials|keys)$/);
  if (tenantResetMatch && request.method === "POST") {
    const tenantId = tenantResetMatch[1] ?? "";
    const auth = await authorizeDbRequest(request, { targetTenantId: tenantId });
    if (!auth.authorized) {
      return new Response(JSON.stringify({ error: "Authentication required." }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    }
    const rawId = tenantId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
    const randKey = crypto.randomBytes(16).toString("hex");
    const randCid = crypto.randomBytes(8).toString("hex");

    const newApiKey = `spx_live_${rawId}_${randKey}`;
    const newApiClientId = `spx_cid_${rawId.toLowerCase()}_${randCid}`;

    // Security (M-01): Actually persist rotated credentials and invalidate the old key immediately
    const tenantRows = getTableRows("client_tenants");
    const targetTenant = tenantRows.find((r) => String(r.id ?? "") === tenantId);
    if (targetTenant) {
      targetTenant.api_key = newApiKey;
      targetTenant.api_client_id = newApiClientId;
      targetTenant.updated_at = new Date().toISOString();
    }
    const postgrestInternal = process.env.POSTGREST_INTERNAL_URL || "http://127.0.0.1:3001";
    await fetch(
      `${postgrestInternal.replace(/\/+$/, "")}/client_tenants?id=eq.${encodeURIComponent(tenantId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ api_key: newApiKey, api_client_id: newApiClientId }),
      },
    ).catch(() => { });

    return new Response(
      JSON.stringify({
        success: true,
        tenantId,
        newApiKey,
        newApiClientId,
        message: "API credentials rotated successfully. Previous credentials invalidated.",
        timestamp: new Date().toISOString(),
      }),
      { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
    );
  }

  // 3. Real Telemetry & Threat Ingestion Endpoint (authenticated + rate-limited)
  const isTelemetryRoute =
    url.pathname === "/api/v1/telemetry" ||
    url.pathname === "/api/v1/telemetry/ingest" ||
    url.pathname === "/api/telemetry" ||
    url.pathname === "/api/telemetry/ingest" ||
    /^\/api\/v1\/tenant\/[^/]+\/telemetry$/.test(url.pathname);

  if (isTelemetryRoute) {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed. Use POST." }), {
        status: 405,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`telemetry-ingest:${ip}`, 30, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    const key = request.headers.get("x-sparrowx-key") || request.headers.get("authorization") || "";
    const matchedTenant = findVerifiedTenantByApiKey(key);
    const ssoAuth = !matchedTenant ? await authorizeDbRequest(request) : null;
    if (!matchedTenant && !ssoAuth?.authorized) {
      return new Response(JSON.stringify({ error: "Valid x-sparrowx-key or session required." }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    }

    try {
      const payload = (await request.json()) as {
        title?: string;
        severity?: "Critical" | "High" | "Medium" | "Low";
        source?: string;
        domain?: string;
        summary?: string;
        tenantId?: string;
        service_id?: string;
      };

      const tenantId = String(matchedTenant?.id || ssoAuth?.tenantId || "default");
      const incidentId = `INC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const incidentRecord = {
        id: incidentId,
        title: String(payload.title || "External Telemetry Event").slice(0, 140),
        source: String(payload.source || payload.domain || "Client Endpoint").slice(0, 120),
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        severity: ["Critical", "High", "Medium", "Low"].includes(String(payload.severity))
          ? payload.severity
          : "High",
        status: "Open",
        assignee: "Autonomous Edge Shield",
        summary: String(payload.summary || "Telemetry event received.").slice(0, 400),
        playbook: "Automated Edge Containment Playbook",
        affected_assets: 1,
        tenant_id: tenantId,
      };

      getTableRows("incidents").unshift({
        ...incidentRecord,
        created_at: new Date().toISOString(),
      });

      const postgrestTarget = process.env.POSTGREST_INTERNAL_URL || "";
      if (postgrestTarget) {
        void fetch(`${postgrestTarget.replace(/\/+$/, "")}/incidents`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(incidentRecord),
        }).catch(() => { });
      }

      return new Response(
        JSON.stringify({
          status: "ingested",
          tenantId,
          incidentId,
          timestamp: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
        },
      );
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid JSON telemetry payload" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
  }

  // 4. Centralized Diagnostics Telemetry Ingest (rate-limited)
  if (url.pathname === "/api/v1/diagnostics") {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed. Use POST." }), {
        status: 405,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`diagnostics:${ip}`, 20, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    try {
      const payload = (await request.json()) as {
        referenceId?: string;
        code?: string;
        message?: string;
        route?: string;
        severity?: string;
      };

      const refId = String(payload.referenceId || `SPX-ERR-${Date.now()}`).slice(0, 64);
      const code = String(payload.code || "UNKNOWN").slice(0, 32);
      const routeStr = payload.route ? String(payload.route).slice(0, 140) : undefined;
      const knownDoc =
        code in ERROR_REGISTRY ? ERROR_REGISTRY[code as ErrorCode] : undefined;
      void sendDiscordTelemetry({
        category: "error",
        severity: payload.severity === "critical" ? "critical" : "medium",
        service: knownDoc ? `SparrowX · ${knownDoc.module}` : "SparrowX Diagnostics Ingest",
        title: knownDoc ? `${knownDoc.title} (${code})` : `Diagnostic Report · ${code}`,
        description: payload.message ? String(payload.message).slice(0, 600) : knownDoc?.userMessage,
        ip,
        errorCode: knownDoc ? `${knownDoc.id} · ${code}` : code,
        location: `${knownDoc?.module || "Diagnostics Pipeline"}${routeStr ? ` · Route: ${routeStr}` : " · POST /api/v1/diagnostics"}`,
        whyShown: knownDoc
          ? `${knownDoc.causes[0] || "A registered SparrowX diagnostic rule triggered."} (Ref: ${refId})`
          : `Diagnostic telemetry endpoint (/api/v1/diagnostics) received error code ${code}.`,
        meaning: knownDoc?.explanation,
        howToFix: knownDoc
          ? knownDoc.steps.slice(0, 3).map((s, idx) => `${idx + 1}. ${s}`).join("\n")
          : undefined,
        // Deduplicate by stable error code + route (NOT unique refId!) so bursts coalesce cleanly
        dedupeKey: `diag:${code}:${routeStr || "global"}`,
        fields: {
          "Latest Reference ID": refId,
          Code: code,
          Route: routeStr,
        },
      });
      return new Response(
        JSON.stringify({
          status: "received",
          referenceId: refId,
          code,
          timestamp: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
        },
      );
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid JSON diagnostics payload" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
  }

  // Note: /api/infra/servers/* requests fall through to authenticated TanStack Start route handlers in src/routes/api/infra/servers/*

  // =========================================================================
  // SPARROWX UNIFIED UPI AUTO-CONFIRMATION PAYMENT API (ALL SERVICES)
  // =========================================================================
  if (url.pathname === "/api/payments/upi/create" && request.method === "POST") {
    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`upi-create:${ip}`, 15, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
    const auth = await authorizeDbRequest(request);
    if (!auth.authorized) {
      return new Response(
        JSON.stringify({ ok: false, error: "Authentication required to create a payment order." }),
        { status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
      );
    }
    try {
      const body = (await request.json()) as {
        service?: "infra" | "game" | "db" | "shield" | "netsec" | "wallet";
        planId?: string;
        planName?: string;
        amountInr?: number;
        customerEmail?: string;
        metadata?: {
          category?: "bare-metal" | "dedicated" | "vps";
          hostname?: string;
          region?: string;
          os?: string;
          osId?: string;
        };
      };
      const service = body.service || "wallet";
      const serviceRaw = String(service).trim().toLowerCase();
      if (serviceRaw === "shield" || serviceRaw === "agents" || serviceRaw === "dpdp") {
        return new Response(
          JSON.stringify({ ok: false, error: "This service has been permanently retired and is no longer accepting orders." }),
          { status: 410, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
        );
      }
      if (serviceRaw === "db" || serviceRaw === "deploy" || serviceRaw === "gateway") {
        const { isServiceTemporarilyDisabled } = await import("@/services/platform/lib/service-availability");
        if (isServiceTemporarilyDisabled(serviceRaw)) {
          return new Response(
            JSON.stringify({ ok: false, error: "This service is temporarily disabled and not accepting new orders right now." }),
            { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
          );
        }
      }
      let amount = Math.round(Number(body.amountInr || 0));
      let planName = String(body.planName || "SparrowX Cloud Service").slice(0, 120);
      let safeMeta: Parameters<typeof createUpiOrder>[0]["metadata"];

      if (service === "infra") {
        const { INFRA_PLANS, parsePlanHardwareSpecs } = await import("@/services/infra/lib/infra-plans");
        const matched = INFRA_PLANS.find((p) => p.id === String(body.planId || "").trim());
        if (!matched) {
          return new Response(JSON.stringify({ ok: false, error: "Unknown Cloud Infra plan." }), {
            status: 400,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
          });
        }
        const specs = parsePlanHardwareSpecs(matched);
        planName = matched.name;
        amount = Math.max(matched.priceMonthlyInr, amount);
        safeMeta = {
          category: matched.category,
          ...(body.metadata?.hostname ? { hostname: String(body.metadata.hostname).slice(0, 120) } : {}),
          ...(body.metadata?.region ? { region: String(body.metadata.region).slice(0, 64) } : {}),
          ...(body.metadata?.os ? { os: String(body.metadata.os).slice(0, 64) } : {}),
          ...(body.metadata?.osId ? { osId: String(body.metadata.osId).slice(0, 48) } : {}),
          cpuCores: specs.cpuCores,
          ramTotalGb: specs.ramTotalGb,
          diskTotalGb: specs.diskTotalGb,
          bandwidthQuotaTb: specs.bandwidthQuotaTb,
        };
      } else if (service === "db") {
        const { SPARROWX_DB_PLANS } = await import("@/services/database/lib/sparrowx-db-plans");
        const matched = Object.values(SPARROWX_DB_PLANS).find((p) => p.id === String(body.planId || "").trim());
        if (!matched || matched.priceInrMonthly <= 0) {
          return new Response(JSON.stringify({ ok: false, error: "Invalid Cloud DB plan." }), {
            status: 400,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
          });
        }
        planName = matched.name;
        amount = Math.max(matched.priceInrMonthly, amount);
      } else if (service === "wallet") {
        if (!Number.isFinite(amount) || amount < 10 || amount > 500_000) {
          return new Response(JSON.stringify({ ok: false, error: "Amount must be between ₹10 and ₹500,000." }), {
            status: 400,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        }
      } else {
        if (!Number.isFinite(amount) || amount < 199 || amount > 500_000) {
          return new Response(JSON.stringify({ ok: false, error: "Minimum service order amount is ₹199." }), {
            status: 400,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        }
      }

      const order = createUpiOrder({
        service,
        planId: String(body.planId || "custom").slice(0, 80),
        planName,
        amountInr: amount,
        customerEmail: auth.actorEmail || String(body.customerEmail || "client@sparrowx.net"),
        metadata: safeMeta,
      });
      const cfg = getUpiGatewayConfig();
      void import("@/services/platform/server/discord-webhook.server")
        .then(({ sendDiscordTelemetry }) =>
          sendDiscordTelemetry({
            category: "form",
            severity: "info",
            service: `SparrowX UPI Checkout (${order.service})`,
            title: `New Order Started — ${order.planName}`,
            ip,
            fields: {
              "Order ID": order.orderId,
              Service: order.service,
              Plan: order.planName,
              Amount: `₹${order.exactAmountInr}`,
              Email: order.customerEmail,
              Region: body.metadata?.region,
              Hostname: body.metadata?.hostname,
            },
          }),
        )
        .catch(() => { });
      return new Response(JSON.stringify({ ok: true, mode: cfg.mode, order }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "Invalid UPI create payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
  }

  if (url.pathname === "/api/payments/upi/status" && request.method === "GET") {
    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`upi-status:${ip}`, 40, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
    const orderId = url.searchParams.get("orderId") || "";
    const order = getUpiOrder(orderId);
    if (!order) {
      return new Response(JSON.stringify({ ok: false, error: "UPI order not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    const auth = await authorizeDbRequest(request);
    const isOwnerOrAdmin =
      auth.authorized &&
      (auth.isAdmin ||
        (auth.actorEmail &&
          auth.actorEmail.toLowerCase() === order.customerEmail.toLowerCase()));
    const safeOrder = isOwnerOrAdmin
      ? order
      : (() => {
        const { provisionedServer: _ps, utr: _u, ...rest } = order;
        return { ...rest, customerEmail: "***" };
      })();
    return new Response(JSON.stringify({ ok: true, order: safeOrder }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  if (url.pathname === "/api/payments/upi/orders" && request.method === "GET") {
    const auth = await authorizeDbRequest(request, { requireAdmin: true });
    if (!auth.authorized) {
      return new Response(JSON.stringify({ ok: false, error: "Admin authentication required." }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        config: getUpiGatewayConfig(),
        orders: listRecentUpiOrders(25),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      },
    );
  }

  if (url.pathname === "/api/payments/upi/webhook" && request.method === "POST") {
    const rawBody = await request.text();
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ ok: false, message: "Invalid webhook JSON" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    let result: ReturnType<typeof processUpiAutoWebhook>;
    try {
      result = processUpiAutoWebhook({
        rawBody,
        headers: {
          "x-razorpay-signature": request.headers.get("x-razorpay-signature") ?? undefined,
          "x-sparrowx-upi-secret": request.headers.get("x-sparrowx-upi-secret") ?? undefined,
        },
        payload,
      });
    } catch {
      return new Response(JSON.stringify({ ok: false, message: "Webhook verification failed" }), {
        status: 400,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    }
    if (result.ok && result.order) {
      const paidOrder = result.order;
      void import("@/services/platform/server/discord-webhook.server")
        .then(({ sendDiscordTelemetry }) =>
          sendDiscordTelemetry({
            category: "deploy",
            severity: "info",
            service: `SparrowX UPI Auto-Provision (${paidOrder.service})`,
            title: `Payment Confirmed & Provisioned — ${paidOrder.planName}`,
            fields: {
              "Order ID": paidOrder.orderId,
              Amount: `₹${paidOrder.exactAmountInr}`,
              UTR: paidOrder.utr,
              Email: paidOrder.customerEmail,
              Server: paidOrder.provisionedServer?.name,
              IPv4: paidOrder.provisionedServer?.ipv4,
            },
          }),
        )
        .catch(() => { });
    }
    return new Response(JSON.stringify(result), {
      status: result.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }

  if (url.pathname === "/api/payments/upi/verify-utr" && request.method === "POST") {
    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`upi-verify-utr:${ip}`, 12, 60_000);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ ok: false, message: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` }),
        { status: 429, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }
    try {
      const auth = await authorizeDbRequest(request);
      if (!auth.authorized) {
        return new Response(
          JSON.stringify({ ok: false, message: "Sign in to verify UPI payment." }),
          { status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
        );
      }
      const body = (await request.json()) as { orderId?: string; utr?: string };
      const existingOrder = getUpiOrder(String(body.orderId || ""));
      if (!existingOrder) {
        return new Response(
          JSON.stringify({ ok: false, message: "UPI order not found." }),
          { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
        );
      }
      const isOwnerOrAdmin = Boolean(
        auth.isAdmin ||
          (auth.actorEmail &&
            auth.actorEmail.toLowerCase() === existingOrder.customerEmail.toLowerCase()),
      );
      if (!isOwnerOrAdmin) {
        return new Response(
          JSON.stringify({ ok: false, message: "Forbidden: order belongs to another account." }),
          { status: 403, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } },
        );
      }
      const result = verifyUpiUtr({
        orderId: String(body.orderId || ""),
        utr: String(body.utr || ""),
      });
      const safeResult = result;
      if (result.ok && result.order) {
        const paidOrder = result.order;
        void import("@/services/platform/server/discord-webhook.server")
          .then(({ sendDiscordTelemetry }) =>
            sendDiscordTelemetry({
              category: "deploy",
              severity: "info",
              service: `SparrowX UPI UTR Match (${paidOrder.service})`,
              title: `UTR Verified & Provisioned — ${paidOrder.planName}`,
              fields: {
                "Order ID": paidOrder.orderId,
                Amount: `₹${paidOrder.exactAmountInr}`,
                UTR: paidOrder.utr,
                Email: paidOrder.customerEmail,
                Server: paidOrder.provisionedServer?.name,
                IPv4: paidOrder.provisionedServer?.ipv4,
              },
            }),
          )
          .catch(() => { });
      }
      return new Response(JSON.stringify(safeResult), {
        status: result.ok ? 200 : 400,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
      });
    } catch {
      return new Response(JSON.stringify({ ok: false, message: "Invalid UTR payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
  }

  return null;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
  requestUrl?: string,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  const capturedErr = consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`);
  console.error(capturedErr);
  const errMsg = capturedErr instanceof Error ? capturedErr.message : "HTTPError";
  void sendDiscordTelemetry({
    category: "error",
    severity: "high",
    service: "SparrowX SSR Server",
    title: `Unhandled SSR 500: ${errMsg.slice(0, 120)}`,
    description: errMsg.slice(0, 400),
    stackTrace: capturedErr instanceof Error ? capturedErr.stack?.slice(0, 1100) : body.slice(0, 400),
    url: requestUrl,
    errorCode: "SPX_SSR_500",
    dedupeKey: `ssr-500:${errMsg.slice(0, 80)}`,
  });
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const url = new URL(request.url);
      const reqHost =
        request.headers.get("x-forwarded-host") ||
        request.headers.get("host") ||
        url.hostname;

      // 0a. Host-isolated dynamic robots.txt, ads.txt & sitemap.xml (zero cross-subdomain SEO collision)
      if (url.pathname === "/ads.txt" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response("google.com, pub-5926090831336748, DIRECT, f08c47fec0942fa0\n", {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (url.pathname === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response(buildHostRobotsTxt(reqHost), {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
            Vary: "Host",
          },
        });
      }

      if (url.pathname === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response(buildHostSitemapXml(reqHost), {
          status: 200,
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
            Vary: "Host",
          },
        });
      }

      if (url.pathname === "/llms.txt" && (request.method === "GET" || request.method === "HEAD")) {
        const llmsBody = [
          "# SparrowX Technologies",
          "",
          "> Affordable Indian cloud infrastructure: KVM VPS/VDS hosting in Mumbai, India (IN · BOM), managed PostgreSQL 16 + native Realtime Studio, Git-to-Edge Deploy PaaS, India game server hosting (321+ eggs with automated diagnostics & unified Paymenter billing), API Gateway, and encrypted file drop.",
          "",
          "## Core Platforms",
          "- https://sparrowx.net/ — SparrowX Platform Hub, Support, Status & Client Area",
          "- https://infra.sparrowx.net/ — Cloud Infra (Mumbai, India KVM VPS & Dedicated VDS with dedicated IPv4 allocation)",
          "- https://db.sparrowx.net/ — Managed PostgreSQL 16, Native Realtime SSE & pgvector Studio",
          "- https://deploy.sparrowx.net/ — Zero-Config Git-to-Edge PaaS",
          "- https://sparrowx.net/game — Low-Latency India Game Hosting (321+ Eggs, 1-Click Game Panel SSO & Unified Billing)",
          "- https://sparrowx.net/free-hosting — Free Game Server Hosting (Batch #1 in India)",
          "- https://api.sparrowx.net/ — Sovereign PostgREST API Gateway",
          "- https://file.sparrowx.net/ — SparrowX Drop Encrypted File Transfer & 10 GB Vault",
          "",
          "## Support, Documentation & Trust",
          "- https://sparrowx.net/guides — Engineering Guides & Technical Tutorials",
          "- https://sparrowx.net/docs — Official Support & Documentation Hub",
          "- https://sparrowx.net/contact — Contact Engineering, Billing & Privacy",
          "- https://infra.sparrowx.net/infra/configure — Interactive Mumbai, India VPS/VDS Configurator",
          "- https://sparrowx.net/story — About SparrowX",
          "- https://sparrowx.net/privacy — Privacy Policy & Cookie Disclosure",
          "- https://sparrowx.net/security — Security, Privacy & Sovereignty",
          "- https://sparrowx.net/terms — Terms of Service",
          "- https://sparrowx.net/refund — Refund Policy",
          "- https://sparrowx.net/.well-known/security.txt — Vulnerability Disclosure",
          "",
          "## Official Channels",
          "- Discord: https://discord.gg/JutnArETVD",
          "- WhatsApp Support (India): https://wa.me/919025056678",
          "- Engineering & Founder: founder@sparrowx.net",
          "- Security Email: security@sparrowx.net",
          "",
        ].join("\n");
        return new Response(llmsBody, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (
        url.pathname === "/.well-known/security.txt" &&
        (request.method === "GET" || request.method === "HEAD")
      ) {
        const secTxt = [
          "Contact: mailto:security@sparrowx.net",
          "Expires: 2027-12-31T23:59:59.000Z",
          "Preferred-Languages: en",
          "Canonical: https://sparrowx.net/.well-known/security.txt",
          "Policy: https://sparrowx.net/security",
          "",
        ].join("\n");
        return new Response(secTxt, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      // 0a-2. HTTP 410 Gone for permanently retired subdomains and paths (Shield, Keys, AI, Agents, DPDP)
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        isRetiredSeoRequest(reqHost, url.pathname)
      ) {
        const goneHtml =
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>410 Gone — SparrowX</title></head><body style="background:#000;color:#e5e7eb;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><main><h1 style="font-size:1.5rem;margin:0 0 8px">410 Gone</h1><p style="color:#9ca3af;margin:0 0 16px">This SparrowX service has been permanently retired.</p><a href="https://sparrowx.net/" style="color:#fff">Return to sparrowx.net</a></main></body></html>';
        return new Response(request.method === "HEAD" ? null : goneHtml, {
          status: 410,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Robots-Tag": "noindex, nofollow",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }

      // 0a-3. Master Switchboard guard (services.config.json): disconnect disabled (503 API) & retired (410 API/Page) services
      const switchedMatch = matchDisabledOrRetiredRequest(reqHost, url.pathname);
      if (switchedMatch) {
        if (switchedMatch.status === "retired") {
          if (switchedMatch.isApi) {
            const retiredHeaders = new Headers({
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              "X-Robots-Tag": "noindex, nofollow",
            });
            applyBackendSecurityHeaders(retiredHeaders, request);
            return new Response(
              JSON.stringify({
                ok: false,
                error: "service_retired",
                service: switchedMatch.key,
                message: `${switchedMatch.serviceName} has been permanently retired.`,
              }),
              { status: 410, headers: retiredHeaders },
            );
          }
          if (request.method === "GET" || request.method === "HEAD") {
            const goneHtml =
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>410 Gone — SparrowX</title></head><body style="background:#000;color:#e5e7eb;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><main><h1 style="font-size:1.5rem;margin:0 0 8px">410 Gone</h1><p style="color:#9ca3af;margin:0 0 16px">This SparrowX service has been permanently retired.</p><a href="https://sparrowx.net/" style="color:#fff">Return to sparrowx.net</a></main></body></html>';
            return new Response(request.method === "HEAD" ? null : goneHtml, {
              status: 410,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "X-Robots-Tag": "noindex, nofollow",
                "Cache-Control": "public, max-age=86400",
              },
            });
          }
        } else if (switchedMatch.isApi) {
          const disabledHeaders = new Headers({
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Retry-After": "3600",
            "X-Robots-Tag": "noindex, nofollow",
          });
          applyBackendSecurityHeaders(disabledHeaders, request);
          return new Response(
            JSON.stringify({
              ok: false,
              error: "service_disabled",
              service: switchedMatch.key,
              message: `${switchedMatch.serviceName} is temporarily disabled.`,
            }),
            { status: 503, headers: disabledHeaders },
          );
        }
      }

      // 0b. HTTP 301 canonical redirects on sparrowx.net / www.sparrowx.net for dedicated subdomain routes
      if (request.method === "GET" || request.method === "HEAD") {
        const canonicalRedirect = resolveCanonicalSubdomainRedirect(
          reqHost,
          url.pathname,
          url.search,
        );
        if (canonicalRedirect) {
          return new Response(null, {
            status: 301,
            headers: {
              Location: canonicalRedirect,
              "Cache-Control": "public, max-age=300",
              Vary: "Host",
            },
          });
        }
      }

      // 0c. Internal Nginx auth_request gate for admin-only netsec.sparrowx.net
      if (url.pathname === "/api/auth/netsec-admin-check") {
        const { handleNetsecAdminCheck } = await import("./routes/api/auth/netsec-admin-check");
        const gateRes = await handleNetsecAdminCheck(request);
        const gateHeaders = new Headers(gateRes.headers);
        applyBackendSecurityHeaders(gateHeaders, request);
        return new Response(gateRes.body, {
          status: gateRes.status,
          statusText: gateRes.statusText,
          headers: gateHeaders,
        });
      }

      // 1. Apply global API mutation hardening (payload cap, CSRF Origin check, global rate guard)
      const hardeningBlock = guardApiRequestHardening(request, FIRST_PARTY_CORS_HOSTS);
      if (hardeningBlock) {
        const blockHeaders = new Headers(hardeningBlock.headers);
        blockHeaders.set("X-Robots-Tag", "noindex, nofollow");
        applyBackendSecurityHeaders(blockHeaders, request);
        return new Response(hardeningBlock.body, {
          status: hardeningBlock.status,
          statusText: hardeningBlock.statusText,
          headers: blockHeaders,
        });
      }

      // 1a. Check if this is an external client telemetry or diagnostic request
      const apiResponse = await handleSparrowxApi(request);
      if (apiResponse) {
        const apiHeaders = new Headers(apiResponse.headers);
        apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
        applyBackendSecurityHeaders(apiHeaders, request);
        return new Response(apiResponse.body, {
          status: apiResponse.status,
          statusText: apiResponse.statusText,
          headers: apiHeaders,
        });
      }

      // 1a-2. Keep headless ingest subdomains strictly JSON (never render full React SSR bundle to bots/crawlers)
      const cleanReqHost = (reqHost || url.hostname).split(":")[0]?.trim().toLowerCase() ?? "";
      if (
        cleanReqHost.startsWith("ingest.") &&
        cleanReqHost.endsWith(".sparrowx.net") &&
        !url.pathname.startsWith("/api/")
      ) {
        const headers = new Headers({
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        });
        applyBackendSecurityHeaders(headers, request);
        const isRootOrHealth =
          (request.method === "GET" || request.method === "HEAD") &&
          (url.pathname === "/" || url.pathname === "/health");
        if (isRootOrHealth) {
          return new Response(
            request.method === "HEAD"
              ? null
              : JSON.stringify({
                  ok: true,
                  service: "sparrowx-ingest",
                  host: cleanReqHost,
                  headless: true,
                  endpoints: [
                    "/api/v1/health",
                    "/api/v1/handshake",
                    "/api/v1/telemetry/ingest",
                    "/api/v1/diagnostics",
                  ],
                }),
            { status: 200, headers },
          );
        }
        return new Response(
          request.method === "HEAD"
            ? null
            : JSON.stringify({
                ok: false,
                error: "Not found. Use /api/v1/* endpoints.",
              }),
          { status: 404, headers },
        );
      }

      // 1b. Live SparrowX Shield Edge WAF inspection & SOC telemetry (blocks only — no default browser challenge interstitial)
      const wafResult = await handleLiveEdgeWaf(request);
      if (wafResult.edgeStatus === "BLOCKED" && wafResult.response) {
        return wafResult.response;
      }

      // 2. Otherwise delegate to TanStack Start SSR handler
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response, request.url);
      const headers = new Headers(normalized.headers);
      const contentType = (headers.get("content-type") || "").toLowerCase();
      const existingCacheControl = (headers.get("cache-control") || "").toLowerCase();
      const isDynamicRoute =
        contentType.includes("text/html") ||
        url.pathname.startsWith("/api/") ||
        url.pathname.startsWith("/_serverFn");
      if (isDynamicRoute && !existingCacheControl.includes("public")) {
        headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
        headers.set("Pragma", "no-cache");
        headers.set("Expires", "0");
        const varyParts = new Set(
          (headers.get("vary") || "")
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
        );
        varyParts.add("Cookie");
        varyParts.add("Host");
        headers.set("Vary", Array.from(varyParts).join(", "));
      }
      if (wafResult.edgeStatus !== "BYPASS") {
        headers.set("X-SparrowX-WAF", `ACTIVE (${wafResult.wafMode.toUpperCase()})`);
        headers.set("X-SparrowX-Edge-Status", wafResult.edgeStatus);
        headers.set("X-SparrowX-Ray", wafResult.rayId);
      }
      if (
        isNoIndexPath(reqHost, url.pathname) ||
        normalized.status === 404 ||
        normalized.status === 401 ||
        normalized.status === 403
      ) {
        headers.set("X-Robots-Tag", "noindex, nofollow");
      } else if (normalized.status === 200 && contentType.includes("text/html")) {
        const canonical = resolveCanonicalUrlForRequest(reqHost, url.pathname);
        if (canonical) {
          headers.set("Link", `<${canonical}>; rel="canonical"`);
        }
      }
      // Baseline HTTP security headers across all served pages and APIs
      applyBackendSecurityHeaders(headers, request);
      headers.set("X-XSS-Protection", "0");
      return new Response(normalized.body, {
        status: normalized.status,
        statusText: normalized.statusText,
        headers,
      });
    } catch (error) {
      console.error(error);
      const errMsg = error instanceof Error ? error.message : String(error);
      void sendDiscordTelemetry({
        category: "error",
        severity: "critical",
        service: "SparrowX Edge Server",
        title: `Uncaught Server Fetch Error: ${errMsg.slice(0, 120)}`,
        description: errMsg.slice(0, 400),
        stackTrace: error instanceof Error ? error.stack?.slice(0, 1100) : undefined,
        url: request.url,
        errorCode: "SPX_EDGE_FETCH_500",
        dedupeKey: `server-fetch-500:${errMsg.slice(0, 80)}`,
      });
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
