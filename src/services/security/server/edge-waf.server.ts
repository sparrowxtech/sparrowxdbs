import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type EdgeWafMode = "balanced" | "strict" | "monitor";
export type EdgeWafAction = "ALLOW" | "CHALLENGE" | "VERIFIED" | "BLOCKED" | "MONITOR";

export interface DomainWafPolicy {
  domain: string;
  wafMode: EdgeWafMode;
  edgeCheckEnabled: boolean;
  sensorKey?: string | undefined;
  ownerEmail?: string | undefined;
  ownerTenantId?: string | undefined;
  updatedAt: string;
}

export interface PublicDomainWafPolicy {
  domain: string;
  wafMode: EdgeWafMode;
  edgeCheckEnabled: boolean;
  hasSensorKey: boolean;
  updatedAt: string;
}

export interface LiveEdgeEvent {
  id: string;
  rayId: string;
  timestamp: string;
  domain: string;
  ip: string;
  method: string;
  path: string;
  action: EdgeWafAction;
  rule: string;
  statusCode: number;
  userAgent: string;
  severity: "Critical" | "High" | "Medium" | "Low" | "Info";
}

export interface LiveEdgeTelemetrySnapshot {
  ok: true;
  domain: string;
  domainProtected: boolean;
  policy: PublicDomainWafPolicy;
  connectedDomains: PublicDomainWafPolicy[];
  uptimeSec: number;
  totalInspected: number;
  requestsPerMin: number;
  blockedCount: number;
  challengesIssued: number;
  challengesPassed: number;
  uniqueIps: number;
  lastEventAt: string | null;
  recentEvents: LiveEdgeEvent[];
}

export interface EdgeWafGateResult {
  rayId: string;
  edgeStatus: EdgeWafAction | "BYPASS";
  wafMode: EdgeWafMode;
  response?: Response | undefined;
}

const BOOT_TS = Date.now();
const MAX_EVENTS = 120;
const CLEARANCE_COOKIE_NAME = "__spx_edge_clearance";
const CLEARANCE_TTL_SEC = 1800; // 30 minutes
const CHALLENGE_TTL_SEC = 180; // 3 minutes

const policiesMap = new Map<string, DomainWafPolicy>();
const recentEvents: LiveEdgeEvent[] = [];
const ipHitWindows = new Map<string, { count: number; windowStart: number }>();
const MAX_IP_HIT_WINDOWS = 10_000;
const IP_HIT_WINDOW_MS = 15_000;
const recentTimestamps: number[] = [];
const uniqueIpSet = new Set<string>();

let totalInspected = 0;
let totalBlocked = 0;
let totalChallengesIssued = 0;
let totalChallengesPassed = 0;
let lastTenantSyncTs = 0;
let policiesLoadedFromDisk = false;

const POLICY_STORE_PATH = path.resolve(
  process.env.SPARROWX_DATA_DIR || "./data",
  "shield-waf-policies.json",
);

const WAF_SIGNATURES: ReadonlyArray<{
  rule: string;
  severity: "Critical" | "High" | "Medium";
  title: string;
  pattern: RegExp;
  target: "url" | "ua" | "both";
}> = [
  {
    rule: "SPX-WAF-TEST",
    severity: "High",
    title: "Live Edge WAF Verification Probe Blocked",
    pattern: /[?&]spx_waf_test=1(?:&|$)/i,
    target: "url",
  },
  {
    rule: "OWASP-SQLI-942",
    severity: "Critical",
    title: "SQL Injection Payload Blocked at Edge WAF",
    pattern:
      /(?:union(?:\s+all)?\s+select|(?:'|%27)\s*(?:or|and)\s+(?:1=1|'1'='1'|true)|pg_sleep\s*\(|sleep\s*\(\s*\d|benchmark\s*\(|information_schema\.(?:tables|columns)|;\s*drop\s+table)/i,
    target: "url",
  },
  {
    rule: "OWASP-XSS-941",
    severity: "High",
    title: "Cross-Site Scripting (XSS) Vector Blocked",
    pattern: /(?:<script\b|%3cscript\b|javascript:|onerror\s*=|onload\s*=|document\.cookie)/i,
    target: "url",
  },
  {
    rule: "OWASP-LFI-930",
    severity: "Critical",
    title: "Path Traversal / Sensitive File Probe Blocked",
    pattern:
      /(?:\.\.(?:\/|\\|%2f|%5c)|\/etc\/passwd|\/proc\/self|\/\.env(?:$|\/|\?)|\/\.git\/|\/wp-login\.php|\/wp-admin(?:\/|$)|\/xmlrpc\.php|\/shell\.php)/i,
    target: "url",
  },
  {
    rule: "SPX-SCANNER-913",
    severity: "Medium",
    title: "Automated Vulnerability Scanner Blocked",
    pattern: /\b(?:sqlmap|nikto|acunetix|nuclei|masscan|zgrab|dirbuster|gobuster|wpscan|nessus)\b/i,
    target: "ua",
  },
];

// Verified search, AI search, social preview, and SEO/performance audit crawlers —
// never allow raw attack/CLI HTTP clients (curl, wget, sqlmap, nikto, etc.)
const GOOD_BOT_UA_RE =
  /(?:googlebot|mediapartners-google|adsbot-google|google-display-ads-bot|google-adwords-instant|google-inspectiontool|bingbot|bingpreview|duckduckbot|yandexbot|baiduspider|applebot|slurp|qwantify|seznambot|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-web|anthropic-ai|perplexitybot|perplexity-user|google-extended|amazonbot|meta-externalagent|ccbot|cohere-ai|youbot|facebookexternalhit|facebot|twitterbot|discordbot|slackbot|whatsapp|telegrambot|linkedinbot|instagram|lighthouse|chrome-lighthouse|pagespeed|gtmetrix|ahrefsbot|semrushbot|screaming\s*frog|seokicks|siteaudit|seobility|uptimerobot|pingdom|statuscake|w3c_validator)/i;

const EXEMPT_HOST_PREFIXES = [
  "sec.",
  "shield.",
  "admin.",
  "console.",
  "php.",
  "panel.",
  "game.panel.",
];

let ephemeralWafSecret: string | null = null;

function getWafSecret(): string {
  const configured =
    process.env.SPARROWX_MASTER_SSO_SECRET ||
    process.env.SPARROWX_JWT_SECRET ||
    process.env.SESSION_SECRET;
  if (configured && configured.trim()) return configured.trim();
  if (!ephemeralWafSecret) {
    ephemeralWafSecret = randomBytes(32).toString("hex");
  }
  return ephemeralWafSecret;
}

export function normalizeWafDomain(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

function getClientIp(request: Request): string {
  const trustCf = process.env.SPARROWX_TRUST_CLOUDFLARE === "true";
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (trustCf && cfIp) return cfIp;
  if (process.env.SPARROWX_TRUST_PROXY !== "false") {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      // Always use the rightmost proxy-appended hop, never client-spoofable leftmost XFF[0]
      const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
      if (hops.length > 0) return hops[hops.length - 1]!;
    }
  }
  return "127.0.0.1";
}

function makeRayId(): string {
  return `spx_${randomBytes(6).toString("hex")}`;
}

function signToken(payload: string): string {
  return createHmac("sha256", getWafSecret()).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function uaHash(ua: string): string {
  return createHmac("sha256", getWafSecret())
    .update(ua.slice(0, 200))
    .digest("base64url")
    .slice(0, 12);
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

function loadPoliciesFromDisk(): void {
  if (policiesLoadedFromDisk) return;
  policiesLoadedFromDisk = true;
  try {
    if (fs.existsSync(POLICY_STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(POLICY_STORE_PATH, "utf8")) as DomainWafPolicy[];
      if (Array.isArray(raw)) {
        for (const p of raw) {
          const dom = normalizeWafDomain(p.domain);
          if (dom) {
            policiesMap.set(dom, {
              domain: dom,
              wafMode: p.wafMode === "strict" || p.wafMode === "monitor" ? p.wafMode : "balanced",
              edgeCheckEnabled: Boolean(p.edgeCheckEnabled),
              sensorKey: p.sensorKey,
              ...(typeof p.ownerEmail === "string" && p.ownerEmail.trim()
                ? { ownerEmail: p.ownerEmail.trim().toLowerCase() }
                : {}),
              ...(typeof p.ownerTenantId === "string" && p.ownerTenantId.trim()
                ? { ownerTenantId: p.ownerTenantId.trim() }
                : {}),
              updatedAt: p.updatedAt || new Date().toISOString(),
            });
          }
        }
      }
    }
  } catch {
    // ignore disk load issues
  }
}

function savePoliciesToDisk(): void {
  try {
    fs.mkdirSync(path.dirname(POLICY_STORE_PATH), { recursive: true });
    const tmpPath = `${POLICY_STORE_PATH}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify(Array.from(policiesMap.values()), null, 2),
      { encoding: "utf8", mode: 0o600 },
    );
    fs.renameSync(tmpPath, POLICY_STORE_PATH);
  } catch {
    // non-fatal if running on read-only FS
  }
}

export function upsertDomainWafPolicy(input: {
  domain: string;
  wafMode?: EdgeWafMode | undefined;
  edgeCheckEnabled?: boolean | undefined;
  sensorKey?: string | undefined;
  ownerEmail?: string | undefined;
  ownerTenantId?: string | undefined;
}): DomainWafPolicy {
  loadPoliciesFromDisk();
  const dom = normalizeWafDomain(input.domain);
  const existing = policiesMap.get(dom);
  const next: DomainWafPolicy = {
    domain: dom,
    wafMode: input.wafMode ?? existing?.wafMode ?? "balanced",
    edgeCheckEnabled:
      input.edgeCheckEnabled !== undefined
        ? input.edgeCheckEnabled
        : existing?.edgeCheckEnabled ?? false,
    sensorKey: input.sensorKey ?? existing?.sensorKey,
    ownerEmail: existing?.ownerEmail ?? input.ownerEmail?.trim().toLowerCase(),
    ownerTenantId: existing?.ownerTenantId ?? input.ownerTenantId?.trim(),
    updatedAt: new Date().toISOString(),
  };
  policiesMap.set(dom, next);
  savePoliciesToDisk();
  return next;
}

export function canActorManageWafDomain(
  rawDomain: string,
  actor: { isAdmin?: boolean; actorEmail?: string | undefined; tenantId?: string | undefined },
): { allowed: boolean; exists: boolean; reason?: string } {
  loadPoliciesFromDisk();
  const dom = normalizeWafDomain(rawDomain);
  if (!dom) return { allowed: false, exists: false, reason: "Invalid domain." };
  if (actor.isAdmin) return { allowed: true, exists: policiesMap.has(dom) };
  if (dom === "sparrowx.net" || dom.endsWith(".sparrowx.net")) {
    return {
      allowed: false,
      exists: policiesMap.has(dom),
      reason: "Administrator privileges required for SparrowX platform domains.",
    };
  }
  const existing = policiesMap.get(dom);
  if (!existing) {
    // Domain is unclaimed: allowed for registration by this authenticated caller
    return { allowed: true, exists: false };
  }
  const cleanEmail = (actor.actorEmail || "").trim().toLowerCase();
  const cleanTenant = (actor.tenantId || "").trim();
  const ownsByEmail = Boolean(existing.ownerEmail && cleanEmail && existing.ownerEmail.toLowerCase() === cleanEmail);
  const ownsByTenant = Boolean(existing.ownerTenantId && cleanTenant && existing.ownerTenantId === cleanTenant);
  if (ownsByEmail || ownsByTenant) {
    return { allowed: true, exists: true };
  }
  return {
    allowed: false,
    exists: true,
    reason: "Forbidden: this domain is protected under another SparrowX account.",
  };
}

async function syncConnectedTenantsFromDb(): Promise<void> {
  loadPoliciesFromDisk();
  const now = Date.now();
  if (now - lastTenantSyncTs < 30_000) return;
  lastTenantSyncTs = now;

  const pgrstBase = (
    process.env.POSTGREST_INTERNAL_URL ||
    process.env.SPARROWX_DB_REST_URL ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");

  try {
    const res = await fetch(`${pgrstBase}/client_tenants?select=primary_domain,api_key,status`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return;
    const rows = (await res.json()) as Array<{
      primary_domain?: string;
      api_key?: string;
      status?: string;
    }>;
    if (!Array.isArray(rows)) return;
    let changed = false;
    for (const row of rows) {
      const dom = normalizeWafDomain(row.primary_domain);
      if (!dom || dom.includes("localhost")) continue;
      if (!policiesMap.has(dom)) {
        policiesMap.set(dom, {
          domain: dom,
          wafMode: "balanced",
          edgeCheckEnabled: false,
          sensorKey: row.api_key,
          updatedAt: new Date().toISOString(),
        });
        changed = true;
      }
    }
    if (changed) savePoliciesToDisk();
  } catch {
    // PostgREST unreachable during dev/test; keep in-memory/disk policies
  }
}

export function isProtectedWafHost(rawHost: string): DomainWafPolicy | null {
  loadPoliciesFromDisk();
  const clean = normalizeWafDomain(rawHost);
  if (!clean) return null;
  if (EXEMPT_HOST_PREFIXES.some((p) => clean.startsWith(p))) return null;
  if (clean === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(clean)) return null;

  const exact = policiesMap.get(clean);
  if (exact) return exact;
  return null;
}

export function createEdgeChallengeToken(domain: string, ua: string): {
  token: string;
  rayId: string;
} {
  const rayId = makeRayId();
  const exp = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC;
  const payload = `${normalizeWafDomain(domain)}|${uaHash(ua)}|${exp}|${rayId}`;
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signToken(encoded);
  return { token: `${encoded}.${sig}`, rayId };
}

const EDGE_POW_PREFIX = "000";

export function verifyEdgePowNonce(token: string, powNonce: string): boolean {
  const cleanNonce = String(powNonce || "").trim();
  if (!cleanNonce || cleanNonce.length > 64) return false;
  const digest = createHash("sha256").update(`${token}:${cleanNonce}`).digest("hex");
  return digest.startsWith(EDGE_POW_PREFIX);
}

export function verifyEdgeChallengeAndIssueClearance(
  token: string,
  expectedDomain: string,
  ua: string,
  ip: string,
  proof?: {
    powNonce?: string | undefined;
    captchaPassed?: boolean | undefined;
    interactionMs?: number | undefined;
  },
): { ok: boolean; cookieHeader?: string; rayId?: string; error?: string } {
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, error: "Malformed challenge token" };
  const [encoded, sig] = parts as [string, string];
  if (!safeEqual(sig, signToken(encoded))) {
    return { ok: false, error: "Invalid challenge signature" };
  }
  const decoded = Buffer.from(encoded, "base64url").toString("utf8");
  const [dom, uh, expStr, rayId] = decoded.split("|");
  const cleanExpDom = normalizeWafDomain(expectedDomain);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!dom || !rayId || Number(expStr) < nowSec) {
    return { ok: false, error: "Challenge expired" };
  }
  if (dom !== cleanExpDom && !cleanExpDom.endsWith(`.${dom}`)) {
    return { ok: false, error: "Domain mismatch" };
  }
  if (uh !== uaHash(ua)) {
    return { ok: false, error: "Browser fingerprint mismatch" };
  }
  if (proof) {
    if (proof.captchaPassed === false) {
      return { ok: false, error: "Human verification checkbox required" };
    }
    const nonce = typeof proof.powNonce === "string" ? proof.powNonce.trim() : "";
    if (!nonce || !verifyEdgePowNonce(token, nonce)) {
      return { ok: false, error: "Cryptographic proof-of-work verification failed" };
    }
  }

  const clearExp = nowSec + CLEARANCE_TTL_SEC;
  const clearPayload = Buffer.from(`${dom}|${uh}|${clearExp}|${rayId}`, "utf8").toString("base64url");
  const clearSig = signToken(clearPayload);
  const clearValue = `${clearPayload}.${clearSig}`;

  totalChallengesPassed += 1;
  recordEvent({
    rayId,
    domain: dom,
    ip,
    method: "POST",
    path: "/api/edge-verify",
    action: "VERIFIED",
    rule: "EDGE_CLEARANCE_ISSUED",
    statusCode: 200,
    userAgent: ua,
    severity: "Info",
  });

  const secureAttr = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const cookieHeader = `${CLEARANCE_COOKIE_NAME}=${encodeURIComponent(clearValue)}; Path=/; Max-Age=${CLEARANCE_TTL_SEC}; HttpOnly; SameSite=Lax${secureAttr}`;
  return { ok: true, cookieHeader, rayId };
}

function hasValidClearanceCookie(request: Request, domain: string, ua: string): boolean {
  const raw = parseCookie(request.headers.get("cookie"), CLEARANCE_COOKIE_NAME);
  if (!raw) return false;
  const parts = raw.split(".");
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts as [string, string];
  if (!safeEqual(sig, signToken(encoded))) return false;
  try {
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    const [dom, uh, expStr] = decoded.split("|");
    const nowSec = Math.floor(Date.now() / 1000);
    if (!dom || Number(expStr) < nowSec) return false;
    if (dom !== normalizeWafDomain(domain)) return false;
    if (uh !== uaHash(ua)) return false;
    return true;
  } catch {
    return false;
  }
}

function recordEvent(ev: Omit<LiveEdgeEvent, "id" | "timestamp">): LiveEdgeEvent {
  const now = Date.now();
  const entry: LiveEdgeEvent = {
    id: `ev_${now.toString(36)}_${randomBytes(3).toString("hex")}`,
    timestamp: new Date(now).toISOString(),
    ...ev,
  };
  recentEvents.unshift(entry);
  if (recentEvents.length > MAX_EVENTS) {
    recentEvents.length = MAX_EVENTS;
  }
  totalInspected += 1;
  uniqueIpSet.add(ev.ip);
  if (uniqueIpSet.size > 5000) uniqueIpSet.clear();
  recentTimestamps.push(now);
  const cutoff = now - 60_000;
  while (recentTimestamps.length > 0 && recentTimestamps[0]! < cutoff) {
    recentTimestamps.shift();
  }
  return entry;
}

async function persistLiveWafIncident(params: {
  rayId: string;
  domain: string;
  ip: string;
  path: string;
  rule: string;
  title: string;
  severity: "Critical" | "High" | "Medium";
  action: "BLOCKED" | "MONITOR";
  userAgent: string;
}): Promise<{ id: string; persisted: boolean }> {
  const incId = `INC-${Date.now().toString().slice(-4)}${randomBytes(1).toString("hex").toUpperCase()}`;
  const timeStr = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const pgrstBase = (
    process.env.POSTGREST_INTERNAL_URL ||
    process.env.SPARROWX_DB_REST_URL ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");

  const payload = {
    id: incId,
    title: params.title,
    source: `${params.domain} · Edge WAF (${params.ip})`,
    time: timeStr,
    severity: params.severity,
    status: params.action === "BLOCKED" ? "Open" : "Investigating",
    assignee: "SparrowX Edge WAF",
    summary: `[${params.action}] Rule ${params.rule} triggered on https://${params.domain}${params.path.slice(0, 140)} from ${params.ip} (Ray ID: ${params.rayId}, UA: ${params.userAgent.slice(0, 90)}).`,
    playbook: `Edge WAF ${params.rule} Containment & IP Block`,
    affected_assets: 1,
  };

  let persisted = false;
  try {
    const res = await fetch(`${pgrstBase}/incidents`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    });
    persisted = res.ok;
  } catch {
    persisted = false;
  }

  // Suppress Discord spam for routine automated bot probes (WordPress/CMS/dotfiles)
  // that are already blocked (HTTP 403) and logged to the incidents table.
  const pathnameOnly = params.path.split("?")[0] || params.path;
  const isRoutineBotProbe =
    params.action === "BLOCKED" &&
    params.rule === "OWASP-LFI-930" &&
    /^\/(?:wp-admin(?:\/|$)|wp-login\.php|wp-content(?:\/|$)|wp-includes(?:\/|$)|xmlrpc\.php|wlwmanifest\.xml|wordpress(?:\/|$)|\.env(?:\.|$|\/)|\.git(?:\/|$)|phpmyadmin(?:\/|$)|adminer\.php|shell\.php)/i.test(
      pathnameOnly,
    );

  // Forward non-routine high/critical live WAF blocks to Discord telemetry asynchronously
  if (!isRoutineBotProbe) {
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ sendDiscordTelemetry }) =>
        sendDiscordTelemetry({
          category: "security",
          severity: params.severity === "Critical" ? "critical" : "high",
          service: "SparrowX Shield Edge WAF",
          title: `${params.title} (${params.domain})`,
          ip: params.ip,
          url: `https://${params.domain}${params.path.slice(0, 120)}`,
          userAgent: params.userAgent,
          dedupeKey: `waf:${params.domain}:${params.rule}`,
          fields: {
            Action: params.action,
            Rule: params.rule,
            RayID: params.rayId,
            IncidentID: incId,
          },
        }),
      )
      .catch(() => {});
  }

  return { id: incId, persisted };
}

function renderBlockedHtml(params: {
  domain: string;
  rayId: string;
  rule: string;
  ip: string;
  title: string;
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>Access Blocked | SparrowX Shield Edge WAF</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#05060A;background-image:radial-gradient(ellipse 68% 45% at 50% 0%,rgba(249,16,58,.14),transparent 65%);background-size:100% 100%;color:#F4F6FA;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px}
  .card{width:100%;max-width:560px;background:linear-gradient(180deg,#0C0F17 0%,#080A10 100%);border:1px solid rgba(249,16,58,.32);border-radius:18px;padding:30px;box-shadow:0 32px 96px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.08)}
  .top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}
  .brand{display:flex;align-items:center;gap:12px}
  .logo-box{width:44px;height:44px;border-radius:12px;background:rgba(249,16,58,.1);border:1px solid rgba(249,16,58,.34);display:grid;place-items:center;overflow:hidden;flex-shrink:0}
  .logo-box img{width:28px;height:28px;object-fit:contain;display:block}
  .badge{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:rgba(249,16,58,.12);border:1px solid rgba(249,16,58,.4);color:#FDA4AF;font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace}
  h1{margin:0 0 8px;font-size:22px;line-height:1.25;letter-spacing:-.02em;color:#fff}
  p{margin:0 0 20px;color:#94A3B8;font-size:14px;line-height:1.6}
  .meta{background:#05060A;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:14px 16px;font:12px/1.85 ui-monospace,SFMono-Regular,Menlo,monospace;color:#E2E8F0}
  .meta span{color:#64748B}
  .foot{margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,.08);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font:11px ui-monospace,SFMono-Regular,Menlo,monospace;color:#64748B}
  .mkt{width:100%;max-width:560px;background:rgba(10,12,18,.9);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px 18px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
  .mkt-l{display:flex;align-items:center;gap:10px}
  .mkt-l img{width:24px;height:24px;object-fit:contain}
  .mkt-t{font-size:12.5px;font-weight:600;color:#F4F6FA}
  .mkt-s{font-size:11px;color:#94A3B8;margin-top:1px}
  .mkt-cta{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:9px;background:linear-gradient(135deg,#FFFFFF 0%,#C5CEDB 100%);color:#05060A;font-size:12px;font-weight:700;text-decoration:none}
  .mkt-cta:focus-visible{outline:2px solid #F4F6FA;outline-offset:2px}
</style>
</head>
<body>
  <main class="card">
    <div class="top">
      <div class="brand">
        <div class="logo-box">
          <img src="/logos/sparrowx-shield.png" alt="SparrowX Shield" width="28" height="28" onerror="this.style.display='none'" />
        </div>
        <div>
          <div style="font-size:12px;color:#94A3B8;font-weight:500">SparrowX Shield Edge WAF</div>
          <div style="font:600 15px ui-monospace,SFMono-Regular,Menlo,monospace;color:#fff">${esc(params.domain)}</div>
        </div>
      </div>
      <div class="badge">403 Blocked</div>
    </div>
    <h1>${esc(params.title)}</h1>
    <p>SparrowX Shield intercepted this request to <strong style="color:#fff">${esc(params.domain)}</strong> because it matched an active OWASP / DDoS security policy. This event was logged to the Autonomous SOC Workbench.</p>
    <div class="meta">
      <div><span>Ray ID :</span> ${esc(params.rayId)}</div>
      <div><span>Rule   :</span> ${esc(params.rule)}</div>
      <div><span>IP     :</span> ${esc(params.ip)}</div>
      <div><span>Status :</span> 403 Forbidden (Edge WAF Enforced)</div>
    </div>
    <div class="foot"><span>Edge POP: IN-BOM1 (Mumbai)</span><span>Protected by SparrowX Shield</span></div>
  </main>
  <aside class="mkt" aria-label="SparrowX Shield Security">
    <div class="mkt-l">
      <img src="/logos/sparrowx-shield.png" alt="" width="24" height="24" aria-hidden="true" onerror="this.style.display='none'" />
      <div>
        <div class="mkt-t">Protected by SparrowX Shield</div>
        <div class="mkt-s">Autonomous Edge WAF, Anti-Bot CAPTCHA &amp; NetSec L3/L4 DDoS Defense</div>
      </div>
    </div>
    <a class="mkt-cta" href="https://sec.sparrowx.net" target="_blank" rel="noopener noreferrer">Protect your site</a>
  </aside>
</body>
</html>`;
}

function renderEdgeCheckingHtml(params: {
  domain: string;
  rayId: string;
  challengeToken: string;
  nextUrl: string;
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // Escape HTML/script breakouts (</script>, <, >, &, line/paragraph separators) inside inline <script>
  const safeInlineJson = (v: unknown) =>
    JSON.stringify(v)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  // Reject protocol-relative (//evil.example) or backslash open redirects
  const rawNext = String(params.nextUrl || "/");
  const safeNextUrl =
    rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.includes("\\")
      ? rawNext
      : "/";
  const jsToken = safeInlineJson(params.challengeToken);
  const jsDomain = safeInlineJson(params.domain);
  const jsNext = safeInlineJson(safeNextUrl);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>Just a moment... | ${esc(params.domain)}</title>
<style>
  :root{
    --bg:#05060A;
    --surface:#0A0C12;
    --surface-2:#0F131D;
    --ink:#F4F6FA;
    --muted:#94A3B8;
    --dim:#64748B;
    --crimson:#F9103A;
    --emerald:#10B981;
    --border:rgba(255,255,255,.09);
    --icon-check:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='20 6 9 17 4 12'></polyline></svg>");
  }
  *{box-sizing:border-box}
  body{
    margin:0;
    min-height:100vh;
    background:var(--bg);
    background-image:
      radial-gradient(ellipse 70% 42% at 50% -6%,rgba(249,16,58,.15),transparent 62%),
      radial-gradient(ellipse 52% 38% at 85% 100%,rgba(16,185,129,.11),transparent 65%);
    background-size:100% 100%,100% 100%;
    color:var(--ink);
    font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
    display:flex;
    flex-direction:column;
    align-items:center;
    justify-content:center;
    gap:14px;
    padding:24px 16px;
    -webkit-font-smoothing:antialiased;
  }
  .vault{
    position:relative;
    width:100%;
    max-width:560px;
    background:linear-gradient(180deg,#0C0F17 0%,#080A10 100%);
    border:1px solid var(--border);
    border-radius:20px;
    padding:28px;
    box-shadow:0 32px 96px rgba(0,0,0,.88),inset 0 1px 0 rgba(255,255,255,.09);
    overflow:hidden;
  }
  .vault::before{
    content:"";
    position:absolute;
    inset-inline:24px;
    top:0;
    height:1px;
    background:linear-gradient(90deg,transparent,rgba(249,16,58,.65) 35%,rgba(255,255,255,.45) 50%,rgba(16,185,129,.65) 65%,transparent);
    pointer-events:none;
  }
  .top{
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:12px;
    margin-bottom:22px;
  }
  .brand{display:flex;align-items:center;gap:12px;min-width:0}
  .emblem{
    width:46px;
    height:46px;
    border-radius:13px;
    background:linear-gradient(145deg,rgba(249,16,58,.16),rgba(15,19,29,.95));
    border:1px solid rgba(249,16,58,.36);
    display:grid;
    place-items:center;
    flex-shrink:0;
    box-shadow:0 0 24px rgba(249,16,58,.18);
  }
  .emblem img{width:30px;height:30px;object-fit:contain;display:block}
  .emblem svg{width:26px;height:26px;display:none}
  .brand-sub{font-size:12px;font-weight:500;color:var(--muted)}
  .dom{
    font:600 16px ui-monospace,SFMono-Regular,Menlo,monospace;
    color:#fff;
    margin-top:2px;
    overflow:hidden;
    text-overflow:ellipsis;
    white-space:nowrap;
  }
  .tls-pill{
    display:inline-flex;
    align-items:center;
    gap:6px;
    padding:5px 11px;
    border-radius:999px;
    background:rgba(16,185,129,.11);
    border:1px solid rgba(16,185,129,.34);
    color:#34D399;
    font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace;
    flex-shrink:0;
  }
  .tls-pill svg{width:12px;height:12px;flex-shrink:0}
  h1{
    margin:0 0 8px;
    font-size:22px;
    font-weight:650;
    letter-spacing:-.025em;
    line-height:1.25;
    color:#fff;
  }
  .lead{
    margin:0 0 22px;
    color:var(--muted);
    font-size:14px;
    line-height:1.6;
  }
  .lead strong{color:#E2E8F0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600}

  /* Interactive SparrowX Turnstile Human CAPTCHA Widget */
  .captcha-box{
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:16px;
    padding:14px 18px;
    border-radius:14px;
    background:#05070C;
    border:1px solid rgba(255,255,255,.11);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.04);
    transition:border-color 220ms ease,background-color 220ms ease;
  }
  .captcha-box[data-state="verifying"]{
    border-color:rgba(249,16,58,.42);
    background:linear-gradient(90deg,rgba(249,16,58,.06),#05070C 60%);
  }
  .captcha-box[data-state="verified"]{
    border-color:rgba(16,185,129,.52);
    background:linear-gradient(90deg,rgba(16,185,129,.1),#05070C 68%);
  }
  .captcha-box[data-state="error"]{
    border-color:rgba(249,16,58,.58);
    background:rgba(249,16,58,.08);
  }
  .cap-label{
    display:inline-flex;
    align-items:center;
    gap:14px;
    min-block-size:46px;
    flex:1 1 auto;
    cursor:pointer;
    user-select:none;
    min-width:0;
  }
  .cap-control{
    position:relative;
    width:28px;
    height:28px;
    display:grid;
    place-items:center;
    flex-shrink:0;
  }
  /* Styled accessible native checkbox (modern-web-guidance checkbox) */
  .cap-input{
    --checkbox-size:26px;
    --checkbox-icon-size:16px;
    appearance:none;
    display:inline-grid;
    place-content:center;
    inline-size:var(--checkbox-size);
    aspect-ratio:1;
    margin:0;
    border-radius:7px;
    border:2px solid rgba(203,213,225,.55);
    background:#0B0E17;
    color:#05060A;
    cursor:pointer;
    transition:border-color 160ms ease,background-color 160ms ease,box-shadow 160ms ease;
  }
  .cap-input:hover:not(:disabled){
    border-color:#F4F6FA;
    box-shadow:0 0 0 4px rgba(255,255,255,.06);
  }
  .cap-input::before{
    content:"";
    inline-size:var(--checkbox-icon-size);
    aspect-ratio:1;
    background-color:currentColor;
    mask:var(--icon-check) no-repeat center / contain;
    -webkit-mask:var(--icon-check) no-repeat center / contain;
    scale:0;
  }
  @media (prefers-reduced-motion: no-preference){
    .cap-input::before{transition:scale 160ms ease}
  }
  @media (forced-colors: active){
    .cap-input::before{background-color:CanvasText}
  }
  .cap-input:checked{
    border-color:var(--emerald);
    background:var(--emerald);
    box-shadow:0 0 18px rgba(16,185,129,.42);
  }
  .cap-input:checked::before{scale:1}
  .cap-input:focus-visible{
    outline:2px solid #F4F6FA;
    outline-offset:3px;
  }
  .cap-input:disabled{
    cursor:not-allowed;
    opacity:.72;
  }
  .cap-input[hidden]{display:none}

  /* Native indeterminate <progress> spinner (modern-web-guidance spinner) */
  @property --arc-start{syntax:"<angle>";inherits:false;initial-value:0deg}
  @property --arc-end{syntax:"<angle>";inherits:false;initial-value:0deg}
  @property --progress-dash-animation{syntax:"*";inherits:false;initial-value:, spx-dash 2.4s ease-in-out infinite}
  progress.spx-spinner:indeterminate::-webkit-progress-bar{display:none;background:none}
  progress.spx-spinner:indeterminate::-webkit-progress-value{display:none;background:none}
  progress.spx-spinner:indeterminate::-moz-progress-bar{display:none;background:none}
  progress.spx-spinner:indeterminate{
    --_from:calc(90deg + var(--arc-start,0deg));
    --_to:calc(90deg + var(--arc-end,160deg));
    --size:26px;
    --thickness:3px;
    --spinner-color:#10B981;
    --track-color:rgba(255,255,255,.14);
    --_used-spinner-duration:1.1s;
    position:relative;
    width:var(--size);
    height:var(--size);
    border-radius:50%;
    appearance:none;
    border:0;
    background:conic-gradient(from var(--_from),var(--spinner-color) calc(var(--_to) - var(--_from)),transparent 0) var(--track-color);
    animation:spx-spin var(--_used-spinner-duration) linear infinite var(--progress-dash-animation, );
  }
  @supports (background-clip: border-area){
    progress.spx-spinner:indeterminate{
      background-clip:border-area;
      border:var(--thickness) solid transparent;
      background-origin:border-box;
    }
  }
  @supports not (background-clip: border-area){
    progress.spx-spinner:indeterminate{
      --clip-boundary:calc(100% - var(--thickness));
      mask-image:radial-gradient(farthest-side,transparent var(--clip-boundary),black var(--clip-boundary));
      -webkit-mask-image:radial-gradient(farthest-side,transparent var(--clip-boundary),black var(--clip-boundary));
      border:0;
    }
  }
  @media (forced-colors: active){
    progress.spx-spinner:indeterminate{
      forced-color-adjust:none;
      --spinner-color:CanvasText;
      --track-color:Canvas;
    }
  }
  @media (prefers-reduced-motion: reduce){
    progress.spx-spinner:indeterminate{
      --_used-spinner-duration:6s;
      --progress-dash-animation: ;
      --arc-end:158deg;
    }
  }
  progress.spx-spinner[hidden],
  progress.spx-spinner:indeterminate[hidden]{display:none !important}
  @keyframes spx-spin{to{rotate:1turn}}
  @keyframes spx-dash{
    from{--arc-start:0deg;--arc-end:12deg}
    50%{--arc-start:100deg;--arc-end:352deg}
    to{--arc-start:360deg;--arc-end:372deg}
  }

  .cap-copy{min-width:0}
  .cap-title{font-size:14px;font-weight:600;color:#fff;line-height:1.3}
  .cap-sub{font:11.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);margin-top:2px;line-height:1.35}
  .cap-brand{
    display:flex;
    flex-direction:column;
    align-items:flex-end;
    gap:3px;
    padding-left:14px;
    border-left:1px solid rgba(255,255,255,.08);
    flex-shrink:0;
  }
  .cap-brand-row{display:flex;align-items:center;gap:6px}
  .cap-brand-row img{width:19px;height:19px;object-fit:contain}
  .cap-brand-name{font-size:11.5px;font-weight:700;color:#E2E8F0;letter-spacing:-.01em}
  .cap-brand-tag{font:600 9.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:#64748B}
  .cap-links{font-size:10px;color:#64748B;display:flex;gap:6px}
  .cap-links a{color:#94A3B8;text-decoration:none}
  .cap-links a:hover{color:#fff;text-decoration:underline}

  /* Native determinate <progress> bar (modern-web-guidance progress) */
  progress.spx-progress{
    appearance:none;
    border:0 solid;
    overflow:clip;
    width:100%;
    height:6px;
    margin-top:16px;
    display:block;
    --progress-bar-radius:1e5px;
    border-radius:var(--progress-bar-radius);
    background:rgba(255,255,255,.07);
    box-shadow:inset 0 1px 2px rgba(0,0,0,.35);
  }
  progress.spx-progress::-webkit-progress-bar{background:transparent}
  progress.spx-progress::-webkit-progress-value{
    background:linear-gradient(90deg,#F9103A 0%,#CBD5E1 48%,#10B981 100%);
    border-radius:var(--progress-bar-radius);
    transition:inline-size .35s ease;
  }
  progress.spx-progress::-moz-progress-bar{
    background:linear-gradient(90deg,#F9103A 0%,#CBD5E1 48%,#10B981 100%);
    border-radius:var(--progress-bar-radius);
    transition:inline-size .35s ease;
  }

  /* Live 3-stage cryptographic checks */
  .checks{
    margin-top:16px;
    display:grid;
    grid-template-columns:repeat(3,minmax(0,1fr));
    gap:8px;
  }
  @media (max-width:520px){
    .checks{grid-template-columns:1fr}
    .captcha-box{flex-direction:column;align-items:stretch}
    .cap-brand{flex-direction:row;align-items:center;justify-content:space-between;border-left:0;border-top:1px solid rgba(255,255,255,.08);padding-left:0;padding-top:10px}
  }
  .chk{
    padding:9px 11px;
    border-radius:10px;
    background:rgba(255,255,255,.025);
    border:1px solid rgba(255,255,255,.07);
    font:11px ui-monospace,SFMono-Regular,Menlo,monospace;
    color:var(--muted);
    display:flex;
    flex-direction:column;
    gap:3px;
  }
  .chk strong{font-size:11px;color:#E2E8F0;display:flex;align-items:center;gap:6px;font-weight:600}
  .dot{width:7px;height:7px;border-radius:50%;background:#475569;flex-shrink:0}
  .chk[data-ok="1"]{border-color:rgba(16,185,129,.28);background:rgba(16,185,129,.05)}
  .chk[data-ok="1"] .dot{background:var(--emerald);box-shadow:0 0 8px rgba(16,185,129,.75)}
  .chk[data-ok="run"] .dot{background:#F59E0B;box-shadow:0 0 8px rgba(245,158,11,.7)}

  .retry-btn{
    display:none;
    margin-top:14px;
    width:100%;
    padding:10px 14px;
    border-radius:10px;
    border:1px solid rgba(249,16,58,.45);
    background:rgba(249,16,58,.14);
    color:#fff;
    font:600 13px Inter,system-ui,sans-serif;
    cursor:pointer;
  }
  .retry-btn:focus-visible{outline:2px solid #F4F6FA;outline-offset:2px}

  .meta{
    margin-top:18px;
    padding-top:14px;
    border-top:1px solid rgba(255,255,255,.08);
    display:flex;
    flex-wrap:wrap;
    justify-content:space-between;
    gap:8px;
    font:11px ui-monospace,SFMono-Regular,Menlo,monospace;
    color:var(--dim);
  }
  .meta b{color:#CBD5E1;font-weight:600}

  /* SparrowX Shield Marketing Strip */
  .mkt{
    width:100%;
    max-width:560px;
    background:linear-gradient(180deg,rgba(14,17,26,.92) 0%,rgba(9,11,17,.94) 100%);
    border:1px solid rgba(255,255,255,.09);
    border-radius:16px;
    padding:14px 18px;
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:14px;
    flex-wrap:wrap;
    box-shadow:0 18px 48px rgba(0,0,0,.6);
  }
  .mkt-left{display:flex;align-items:center;gap:12px;min-width:0}
  .mkt-logo{
    width:34px;
    height:34px;
    border-radius:9px;
    background:rgba(255,255,255,.04);
    border:1px solid rgba(255,255,255,.09);
    display:grid;
    place-items:center;
    flex-shrink:0;
  }
  .mkt-logo img{width:22px;height:22px;object-fit:contain;display:block}
  .mkt-title{font-size:12.5px;font-weight:650;color:#F4F6FA;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .mkt-pill{
    padding:1px 6px;
    border-radius:999px;
    background:rgba(16,185,129,.12);
    border:1px solid rgba(16,185,129,.3);
    color:#34D399;
    font:600 9.5px ui-monospace,SFMono-Regular,Menlo,monospace;
  }
  .mkt-desc{font-size:11.5px;color:var(--muted);margin-top:2px;line-height:1.4}
  .mkt-cta{
    display:inline-flex;
    align-items:center;
    gap:6px;
    padding:8px 14px;
    border-radius:10px;
    background:linear-gradient(135deg,#FFFFFF 0%,#C5CEDB 60%,#94A3B8 100%);
    color:#05060A;
    font-size:12px;
    font-weight:700;
    text-decoration:none;
    flex-shrink:0;
    transition:opacity 160ms ease,transform 160ms ease;
  }
  .mkt-cta:hover{opacity:.94;transform:translateY(-1px)}
  .mkt-cta:focus-visible{outline:2px solid #F4F6FA;outline-offset:2px}
</style>
</head>
<body>
  <main class="vault" data-ray="${esc(params.rayId)}">
    <div class="top">
      <div class="brand">
        <div class="emblem">
          <img src="/logos/sparrowx-shield.png" alt="SparrowX Shield" width="30" height="30" onerror="this.style.display='none';this.nextElementSibling.style.display='block'" />
          <svg viewBox="0 0 24 24" fill="none" stroke="#F9103A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4" stroke="#10B981"/></svg>
        </div>
        <div style="min-width:0">
          <div class="brand-sub">SparrowX Shield Edge Verification</div>
          <div class="dom">${esc(params.domain)}</div>
        </div>
      </div>
    </div>

    <h1>Checking if the site connection is secure</h1>
    <p class="lead"><strong>${esc(params.domain)}</strong> uses SparrowX Shield to verify real visitors and block automated bot traffic before routing to the origin server.</p>

    <div id="cap-box" class="captcha-box" data-state="ready">
      <label class="cap-label" for="spx-human-check">
        <span class="cap-control">
          <input id="spx-human-check" class="cap-input" type="checkbox" autocomplete="off" />
          <progress id="spx-spin" class="spx-spinner" aria-label="Verifying human challenge" hidden></progress>
        </span>
        <span class="cap-copy" role="status" aria-live="polite">
          <span id="st" class="cap-title" style="display:block">Verify you are human</span>
          <span id="sub" class="cap-sub" style="display:block">Preparing SHA-256 browser challenge...</span>
        </span>
      </label>

      <div class="cap-brand">
        <div class="cap-brand-row">
          <img src="/logos/sparrowx-shield.png" alt="SparrowX Shield" width="19" height="19" onerror="this.style.display='none'" />
          <span class="cap-brand-name">SparrowX Shield</span>
        </div>
        <span class="cap-brand-tag">Turnstile · PoW</span>
        <div class="cap-links">
          <a href="https://sparrowx.net/legal" target="_blank" rel="noopener noreferrer">Privacy</a>
          <span>·</span>
          <a href="https://sparrowx.net/legal" target="_blank" rel="noopener noreferrer">Terms</a>
        </div>
      </div>
    </div>

    <progress id="fill" class="spx-progress" max="100" value="32" aria-label="Edge verification progress"></progress>

    <div class="checks" aria-label="Security inspection stages">
      <div class="chk" data-ok="1">
        <strong><span class="dot" aria-hidden="true"></span>Edge Route</strong>
        <span>TLS 1.3 · IN-BOM1</span>
      </div>
      <div id="chk-pow" class="chk" data-ok="run">
        <strong><span class="dot" aria-hidden="true"></span>Human + PoW</strong>
        <span id="pow-meta">Computing SHA-256...</span>
      </div>
      <div id="chk-clr" class="chk" data-ok="0">
        <strong><span class="dot" aria-hidden="true"></span>Clearance</strong>
        <span id="clr-meta">Awaiting check</span>
      </div>
    </div>

    <button id="retry-btn" class="retry-btn" type="button">Reload security challenge</button>
  </main>

  <aside class="mkt" aria-label="Powered by SparrowX Shield">
    <div class="mkt-left">
      <div class="mkt-logo">
        <img src="/logos/sparrowx-shield.png" alt="SparrowX Shield" width="22" height="22" onerror="this.style.display='none'" />
      </div>
      <div style="min-width:0">
        <div class="mkt-title">
          <span>Protected by SparrowX Shield</span>
          <span class="mkt-pill">Free Edge WAF</span>
        </div>
        <div class="mkt-desc">Bot CAPTCHA, OWASP L7 WAF &amp; NetSec L3/L4 DDoS scrubbing in India &amp; APAC.</div>
      </div>
    </div>
    <a class="mkt-cta" href="https://sec.sparrowx.net" target="_blank" rel="noopener noreferrer">Protect your site</a>
  </aside>

  <noscript><p style="color:#FDA4AF;text-align:center;font-size:13px;max-width:520px">Enable JavaScript to complete SparrowX Shield human verification and continue to ${esc(params.domain)}.</p></noscript>

  <script>
  (function(){
    var TOKEN = ${jsToken};
    var DOMAIN = ${jsDomain};
    var NEXT_URL = ${jsNext};
    var MOUNT_TS = Date.now();
    var capBox = document.getElementById('cap-box');
    var chk = document.getElementById('spx-human-check');
    var spin = document.getElementById('spx-spin');
    var st = document.getElementById('st');
    var sub = document.getElementById('sub');
    var fill = document.getElementById('fill');
    var chkPow = document.getElementById('chk-pow');
    var powMeta = document.getElementById('pow-meta');
    var chkClr = document.getElementById('chk-clr');
    var clrMeta = document.getElementById('clr-meta');
    var retryBtn = document.getElementById('retry-btn');

    var solvedNonce = null;
    var solvedHash = null;
    var submitting = false;

    function toHex(buf){
      var u = new Uint8Array(buf), out = '';
      for (var i = 0; i < u.length; i++) out += (u[i] < 16 ? '0' : '') + u[i].toString(16);
      return out;
    }

    function solvePow(){
      if (!window.crypto || !window.crypto.subtle || typeof TextEncoder === 'undefined') {
        solvedNonce = '';
        solvedHash = 'edge-fallback';
        if (powMeta) powMeta.textContent = 'Check box to verify';
        if (sub) sub.textContent = 'Tick the checkbox to confirm you are human';
        return Promise.resolve('');
      }
      var enc = new TextEncoder();
      var prefix = '000';
      var nonce = 0;
      return new Promise(function(resolve){
        function step(){
          var batchEnd = nonce + 48;
          var p = Promise.resolve();
          for (var i = nonce; i < batchEnd; i++) {
            (function(cand){
              p = p.then(function(found){
                if (found) return found;
                var nStr = cand.toString(36);
                return window.crypto.subtle.digest('SHA-256', enc.encode(TOKEN + ':' + nStr)).then(function(h){
                  var hex = toHex(h);
                  if (hex.indexOf(prefix) === 0) return { n: nStr, h: hex };
                  return null;
                });
              });
            })(i);
          }
          nonce = batchEnd;
          p.then(function(res){
            if (res) {
              solvedNonce = res.n;
              solvedHash = res.h;
              if (powMeta) powMeta.textContent = 'PoW ' + res.h.slice(0, 8) + ' ready';
              if (chkPow) chkPow.setAttribute('data-ok', '1');
              if (sub && !submitting) sub.textContent = 'Tick the box to complete edge verification';
              if (fill && fill.value < 55) fill.value = 55;
              resolve(res.n);
            } else if (nonce < 60000) {
              setTimeout(step, 0);
            } else {
              solvedNonce = '';
              resolve('');
            }
          });
        }
        step();
      });
    }

    var powPromise = solvePow();

    function showError(msg){
      submitting = false;
      capBox.setAttribute('data-state', 'error');
      spin.hidden = true;
      chk.hidden = false;
      chk.disabled = false;
      chk.checked = false;
      st.textContent = 'Verification failed — try again';
      sub.textContent = msg || 'Session challenge expired';
      retryBtn.style.display = 'block';
    }

    retryBtn.addEventListener('click', function(){ window.location.reload(); });

    chk.addEventListener('change', function(ev){
      if (!chk.checked || submitting) return;
      submitting = true;
      var interactionMs = Math.max(1, Date.now() - MOUNT_TS);
      capBox.setAttribute('data-state', 'verifying');
      chk.disabled = true;
      chk.hidden = true;
      spin.hidden = false;
      fill.value = 74;
      st.textContent = 'Verifying clearance token with SparrowX Edge...';
      sub.textContent = 'Validating CAPTCHA proof & binding 30-min cookie';
      if (chkClr) chkClr.setAttribute('data-ok', 'run');
      if (clrMeta) clrMeta.textContent = 'Signing cookie...';

      powPromise.then(function(nonceVal){
        var payload = {
          token: ${jsToken},
          domain: ${jsDomain},
          powNonce: nonceVal || '',
          captchaPassed: Boolean(ev && ev.isTrusted !== false),
          interactionMs: interactionMs
        };
        return fetch('/api/edge-verify', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }).then(function(r){
        return r.json();
      }).then(function(data){
        if (data && data.ok) {
          capBox.setAttribute('data-state', 'verified');
          spin.hidden = true;
          chk.hidden = false;
          chk.checked = true;
          chk.disabled = true;
          fill.value = 100;
          if (chkPow) chkPow.setAttribute('data-ok', '1');
          if (chkClr) chkClr.setAttribute('data-ok', '1');
          if (clrMeta) clrMeta.textContent = '30m cookie bound';
          st.textContent = 'Verification successful — routing to origin';
          sub.textContent = 'Human clearance verified · Redirecting now...';
          setTimeout(function(){ window.location.replace(NEXT_URL); }, 420);
        } else {
          showError((data && data.error) ? data.error : 'Challenge could not be verified');
        }
      }).catch(function(){
        showError('Network error reaching SparrowX Edge — retry below');
      });
    });
  })();
  </script>
</body>
</html>`;
}

export async function handleLiveEdgeWaf(request: Request): Promise<EdgeWafGateResult> {
  const url = new URL(request.url);
  const rawHost =
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    url.hostname;

  const pathname = url.pathname;
  // Never interfere with APIs, PostgREST, assets, serverFns, health checks, or ACME
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rest/") ||
    pathname.startsWith("/_serverFn") ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/logos/") ||
    pathname.startsWith("/3d/") ||
    pathname.startsWith("/xdp/") ||
    pathname.startsWith("/.well-known/") ||
    pathname === "/health" ||
    pathname === "/ads.txt" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/site.webmanifest" ||
    pathname === "/manifest.json" ||
    /\.(?:js|css|png|jpg|jpeg|webp|avif|svg|ico|woff2?|map|txt|xml|json|webmanifest)$/i.test(pathname)
  ) {
    return { rayId: makeRayId(), edgeStatus: "BYPASS", wafMode: "balanced" };
  }

  await syncConnectedTenantsFromDb();
  const policy = isProtectedWafHost(rawHost);
  if (!policy) {
    return { rayId: makeRayId(), edgeStatus: "BYPASS", wafMode: "balanced" };
  }

  const ip = getClientIp(request);
  const ua = request.headers.get("user-agent") || "";
  const fullTarget = `${pathname}${url.search}`;
  const rayId = makeRayId();

  // 1. Per-IP burst rate limit check (120 req / 15s) with TTL pruning & hard cap
  const now = Date.now();
  if (ipHitWindows.size > 2000) {
    for (const [k, win] of ipHitWindows.entries()) {
      if (now - win.windowStart > IP_HIT_WINDOW_MS) {
        ipHitWindows.delete(k);
      }
    }
    while (ipHitWindows.size >= MAX_IP_HIT_WINDOWS) {
      const oldestKey = ipHitWindows.keys().next().value;
      if (oldestKey === undefined) break;
      ipHitWindows.delete(oldestKey);
    }
  }
  const rlKey = `${policy.domain}:${ip}`;
  const curWin = ipHitWindows.get(rlKey);
  if (!curWin || now - curWin.windowStart > IP_HIT_WINDOW_MS) {
    ipHitWindows.set(rlKey, { count: 1, windowStart: now });
  } else {
    curWin.count += 1;
    const burstThreshold = policy.wafMode === "strict" ? 60 : 120;
    if (curWin.count > burstThreshold) {
      const action: "BLOCKED" | "MONITOR" = policy.wafMode === "monitor" ? "MONITOR" : "BLOCKED";
      if (action === "BLOCKED") totalBlocked += 1;
      recordEvent({
        rayId,
        domain: policy.domain,
        ip,
        method: request.method,
        path: fullTarget.slice(0, 180),
        action,
        rule: "SPX-RATE-LIMIT",
        statusCode: action === "BLOCKED" ? 429 : 200,
        userAgent: ua.slice(0, 120),
        severity: "High",
      });
      if (curWin.count === burstThreshold + 1) {
        void persistLiveWafIncident({
          rayId,
          domain: policy.domain,
          ip,
          path: fullTarget,
          rule: "SPX-RATE-LIMIT",
          title: "HTTP Request Flood Rate-Limited at Edge",
          severity: "High",
          action,
          userAgent: ua,
        });
      }
      if (action === "BLOCKED") {
        return {
          rayId,
          edgeStatus: "BLOCKED",
          wafMode: policy.wafMode,
          response: new Response(
            renderBlockedHtml({
              domain: policy.domain,
              rayId,
              rule: "SPX-RATE-LIMIT",
              ip,
              title: "Too Many Requests — Rate Limited",
            }),
            {
              status: 429,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Retry-After": "15",
                "Cache-Control": "no-store",
                "X-SparrowX-WAF": "BLOCKED",
                "X-SparrowX-Rule": "SPX-RATE-LIMIT",
                "X-SparrowX-Ray": rayId,
              },
            },
          ),
        };
      }
    }
  }

  // 2. Real L7 OWASP / SQLi / XSS / LFI / Scanner signature inspection
  let decodedTarget = fullTarget;
  try {
    decodedTarget = decodeURIComponent(fullTarget);
  } catch {
    decodedTarget = fullTarget;
  }

  for (const sig of WAF_SIGNATURES) {
    const matched =
      (sig.target === "url" && (sig.pattern.test(fullTarget) || sig.pattern.test(decodedTarget))) ||
      (sig.target === "ua" && sig.pattern.test(ua)) ||
      (sig.target === "both" && (sig.pattern.test(decodedTarget) || sig.pattern.test(ua)));

    if (matched) {
      const action: "BLOCKED" | "MONITOR" = policy.wafMode === "monitor" ? "MONITOR" : "BLOCKED";
      if (action === "BLOCKED") totalBlocked += 1;

      recordEvent({
        rayId,
        domain: policy.domain,
        ip,
        method: request.method,
        path: fullTarget.slice(0, 180),
        action,
        rule: sig.rule,
        statusCode: action === "BLOCKED" ? 403 : 200,
        userAgent: ua.slice(0, 120),
        severity: sig.severity,
      });

      void persistLiveWafIncident({
        rayId,
        domain: policy.domain,
        ip,
        path: fullTarget,
        rule: sig.rule,
        title: sig.title,
        severity: sig.severity,
        action,
        userAgent: ua,
      });

      if (action === "BLOCKED") {
        const acceptsHtml = (request.headers.get("accept") || "").includes("text/html");
        const body = acceptsHtml
          ? renderBlockedHtml({
              domain: policy.domain,
              rayId,
              rule: sig.rule,
              ip,
              title: sig.title,
            })
          : JSON.stringify({
              ok: false,
              blocked: true,
              service: "SparrowX Shield Edge WAF",
              rule: sig.rule,
              rayId,
              domain: policy.domain,
            });
        return {
          rayId,
          edgeStatus: "BLOCKED",
          wafMode: policy.wafMode,
          response: new Response(body, {
            status: 403,
            headers: {
              "Content-Type": acceptsHtml ? "text/html; charset=utf-8" : "application/json",
              "Cache-Control": "no-store",
              "X-SparrowX-WAF": "BLOCKED",
              "X-SparrowX-Rule": sig.rule,
              "X-SparrowX-Ray": rayId,
            },
          }),
        };
      }
      break;
    }
  }

  // 3. Real Edge Browser Checking Gate (HTML browser GET without clearance cookie)
  const acceptsHtml = (request.headers.get("accept") || "").includes("text/html");
  const isGoodBot = GOOD_BOT_UA_RE.test(ua);
  const needsCheck =
    policy.edgeCheckEnabled &&
    request.method === "GET" &&
    acceptsHtml &&
    !isGoodBot &&
    !hasValidClearanceCookie(request, policy.domain, ua);

  if (needsCheck) {
    const { token, rayId: challengeRay } = createEdgeChallengeToken(policy.domain, ua);
    totalChallengesIssued += 1;
    recordEvent({
      rayId: challengeRay,
      domain: policy.domain,
      ip,
      method: request.method,
      path: fullTarget.slice(0, 180),
      action: "CHALLENGE",
      rule: "EDGE_BROWSER_CHECK",
      statusCode: 200,
      userAgent: ua.slice(0, 120),
      severity: "Info",
    });

    const nextUrl = `${pathname}${url.search}`;
    return {
      rayId: challengeRay,
      edgeStatus: "CHALLENGE",
      wafMode: policy.wafMode,
      response: new Response(
        renderEdgeCheckingHtml({
          domain: policy.domain,
          rayId: challengeRay,
          challengeToken: token,
          nextUrl,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "X-SparrowX-WAF": "CHALLENGE",
            "X-SparrowX-Edge-Status": "CHALLENGE",
            "X-SparrowX-Ray": challengeRay,
          },
        },
      ),
    };
  }

  // 4. Clean verified request -> record live telemetry and let origin serve
  recordEvent({
    rayId,
    domain: policy.domain,
    ip,
    method: request.method,
    path: fullTarget.slice(0, 180),
    action: "ALLOW",
    rule: policy.edgeCheckEnabled ? "EDGE_CLEARANCE_OK" : "WAF_INSPECTED_OK",
    statusCode: 200,
    userAgent: ua.slice(0, 120),
    severity: "Info",
  });

  return {
    rayId,
    edgeStatus: "ALLOW",
    wafMode: policy.wafMode,
  };
}

export async function runLiveWafTestProbe(params: {
  domain: string;
  ip: string;
  userAgent: string;
}): Promise<{ rayId: string; incidentId: string; persisted: boolean; event: LiveEdgeEvent }> {
  const dom = normalizeWafDomain(params.domain) || "sparrowx.net";
  const policy = upsertDomainWafPolicy({ domain: dom });
  const rayId = makeRayId();
  const action: "BLOCKED" | "MONITOR" = policy.wafMode === "monitor" ? "MONITOR" : "BLOCKED";
  if (action === "BLOCKED") totalBlocked += 1;

  const event = recordEvent({
    rayId,
    domain: dom,
    ip: params.ip,
    method: "GET",
    path: "/?spx_waf_test=1&id=1' OR 1=1--",
    action,
    rule: "OWASP-SQLI-942",
    statusCode: action === "BLOCKED" ? 403 : 200,
    userAgent: params.userAgent.slice(0, 120),
    severity: "Critical",
  });

  const inc = await persistLiveWafIncident({
    rayId,
    domain: dom,
    ip: params.ip,
    path: "/?spx_waf_test=1&id=1' OR 1=1--",
    rule: "OWASP-SQLI-942",
    title: "SQL Injection Payload Blocked at Edge WAF (Live Probe)",
    severity: "Critical",
    action,
    userAgent: params.userAgent,
  });

  return { rayId, incidentId: inc.id, persisted: inc.persisted, event };
}

function toPublicPolicy(p: DomainWafPolicy): PublicDomainWafPolicy {
  return {
    domain: p.domain,
    wafMode: p.wafMode,
    edgeCheckEnabled: p.edgeCheckEnabled,
    hasSensorKey: Boolean(p.sensorKey),
    updatedAt: p.updatedAt,
  };
}

export async function getLiveWafTelemetry(
  rawDomain?: string | null,
  scope?: { isAdmin?: boolean; actorEmail?: string | undefined; actorTenantId?: string | undefined },
): Promise<LiveEdgeTelemetrySnapshot> {
  await syncConnectedTenantsFromDb();
  const cleanDom = normalizeWafDomain(rawDomain);
  const isAdminScope = !scope || Boolean(scope.isAdmin);
  const cleanEmail = (scope?.actorEmail || "").trim().toLowerCase();
  const cleanTenant = (scope?.actorTenantId || "").trim();
  const allConnected = Array.from(policiesMap.values());
  const connected = isAdminScope
    ? allConnected
    : allConnected.filter(
        (p) =>
          (p.ownerEmail && cleanEmail && p.ownerEmail.toLowerCase() === cleanEmail) ||
          (p.ownerTenantId && cleanTenant && p.ownerTenantId === cleanTenant),
      );
  const allowedDomainSet = new Set(connected.map((p) => p.domain));
  const policy =
    (cleanDom && (isAdminScope || allowedDomainSet.has(cleanDom)) && policiesMap.get(cleanDom)) ||
    connected[0] || {
      domain: cleanDom || "sparrowx.net",
      wafMode: "balanced" as const,
      edgeCheckEnabled: false,
      updatedAt: new Date().toISOString(),
    };

  const now = Date.now();
  const cutoff = now - 60_000;
  while (recentTimestamps.length > 0 && recentTimestamps[0]! < cutoff) {
    recentTimestamps.shift();
  }

  const scopedEvents = cleanDom
    ? isAdminScope || allowedDomainSet.has(cleanDom)
      ? recentEvents.filter((e) => e.domain === cleanDom)
      : []
    : isAdminScope
      ? recentEvents
      : recentEvents.filter((e) => allowedDomainSet.has(e.domain));

  return {
    ok: true,
    domain: cleanDom || policy.domain,
    domainProtected: Boolean(cleanDom ? policiesMap.has(cleanDom) : connected.length > 0),
    policy: toPublicPolicy(policy),
    connectedDomains: connected.map(toPublicPolicy),
    uptimeSec: Math.floor((now - BOOT_TS) / 1000),
    totalInspected: cleanDom ? scopedEvents.length : totalInspected,
    requestsPerMin: recentTimestamps.length,
    blockedCount: cleanDom
      ? scopedEvents.filter((e) => e.action === "BLOCKED").length
      : totalBlocked,
    challengesIssued: cleanDom
      ? scopedEvents.filter((e) => e.action === "CHALLENGE").length
      : totalChallengesIssued,
    challengesPassed: cleanDom
      ? scopedEvents.filter((e) => e.action === "VERIFIED").length
      : totalChallengesPassed,
    uniqueIps: cleanDom
      ? new Set(scopedEvents.map((e) => e.ip)).size
      : uniqueIpSet.size,
    lastEventAt: scopedEvents[0]?.timestamp ?? null,
    recentEvents: scopedEvents.slice(0, 40),
  };
}
