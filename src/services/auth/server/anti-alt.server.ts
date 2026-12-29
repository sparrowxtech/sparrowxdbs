/**
 * SparrowX Advanced Multi-Layer IP & Anti-Alt Account Detection Engine
 * Combines:
 *  - Exact IP & /24 IPv4 (/48 IPv6) subnet velocity limits
 *  - HMAC-signed HttpOnly persistent device cookie (`spx_did`)
 *  - SHA-256 browser/device fingerprint hash correlation
 *  - Canonical email normalization (blocks Gmail `+alias` & dot-trick alts)
 *  - Disposable / temp-mail domain blocking (45+ providers)
 *  - Discord snowflake account age gating (blocks freshly created alt accounts)
 *  - Tor / proxy header detection
 *  - Immediate ban-evasion detection & configurable auto-ban
 */
import crypto from "node:crypto";
import { env } from "@/services/platform/server/config.server";
import { hmacSha256Hex, timingSafeEqual } from "@/services/platform/server/crypto.server";
import { extractCookieValue } from "@/services/auth/server/master-sso.server";
import { getFreeHostingPgPool } from "@/services/game/server/free-hosting.server";

export const DEVICE_COOKIE_NAME = "spx_did";
const DISCORD_EPOCH_MS = 1420070400000n;

export const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "sharklasers.com",
  "trashmail.com",
  "dispostable.com",
  "getnada.com",
  "mohmal.com",
  "maildrop.cc",
  "fakeinbox.com",
  "throwawaymail.com",
  "emailondeck.com",
  "burnermail.io",
  "mailnesia.com",
  "tmpmail.org",
  "tmpmail.net",
  "emailfake.com",
  "mintemail.com",
  "spam4.me",
  "mytemp.email",
  "tempail.com",
  "moakt.com",
  "dropmail.me",
  "inboxbear.com",
  "harakirimail.com",
  "trashmail.me",
  "guerrillamailblock.com",
  "grr.la",
  "pokemail.net",
  "spamgourmet.com",
  "mailcatch.com",
  "mailsac.com",
  "linshi-email.com",
  "crazymailing.com",
  "tempmailo.com",
  "tempr.email",
  "discard.email",
  "anonbox.net",
  "fakemail.net",
  "internxt.com",
  "binkmail.com",
  "safetymail.info",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.de",
  "guerrillamail.biz",
  "guerrillamail.info",
  "10minutemail.net",
  "10minutemail.org",
  "temp-mail.io",
  "temp-mail.com",
  "minutemail.com",
  "yopmail.fr",
  "yopmail.net",
  "jetable.org",
  "mailtemp.info",
  "tempmail.plus",
  "tempmail.de",
  "tempmail.net",
  "emailtemp.org",
  "mail.tm",
  "mail.gw",
  "mohmal.in",
  "mohmal.im",
  "mohmal.tech",
  "getairmail.com",
  "meltmail.com",
  "spambox.us",
  "trashmail.net",
  "trashmail.org",
  "trashmail.io",
  "wegwerfmail.de",
  "wegwerfmail.net",
  "wegwerfmail.org",
  "byom.de",
  "tmail.ws",
  "1secmail.com",
  "1secmail.org",
  "1secmail.net",
  "esiix.com",
  "wwjmp.com",
  "kzccv.com",
  "qiott.com",
  "dcctb.com",
  "txcct.com",
  "laafd.com",
  "vjuum.com",
  "oosln.com",
  "dpptd.com",
  "ezztt.com",
  "icznn.com",
  "mailto.plus",
  "fexpost.com",
  "fexbox.org",
  "disposablemail.com",
  "mail-temp.com",
  "tempinbox.com",
  "tempinbox.xyz",
  "luxusmail.org",
  "emltmp.com",
  "emailnax.com",
  "tmailor.com",
  "incognitomail.org",
  "incognitomail.com",
  "mytrashmail.com",
  "trashymail.com",
  "spambog.com",
  "spambog.de",
  "spambog.ru",
  "tempemail.net",
  "tempemail.co.za",
  "tempemail.com",
]);

function getDeviceCookieSecret(): string {
  return (
    env("SPARROWX_MASTER_SSO_SECRET") ||
    env("SESSION_SECRET") ||
    env("SPARROWX_JWT_SECRET") ||
    "sparrowx-dev-device-cookie-key"
  );
}

/** Normalizes emails to catch `+alias` tags, zero-width tricks, and Gmail dot-trick alt accounts. */
export function normalizeCanonicalEmail(email: string): string {
  const clean = email
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .toLowerCase();
  const atIdx = clean.lastIndexOf("@");
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  const plusIdx = local.indexOf("+");
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === "gmail.com") {
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

export function isDisposableEmailDomain(email: string): boolean {
  const clean = email
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .toLowerCase();
  const atIdx = clean.lastIndexOf("@");
  if (atIdx <= 0) return false;
  const domain = clean.slice(atIdx + 1).replace(/\.$/, "");
  if (!domain) return false;
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  // Also catch any subdomain depth of disposable domains (e.g. a.b.mailinator.com, x.tempemail.co.za)
  const parts = domain.split(".");
  for (let i = 1; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join(".");
    if (DISPOSABLE_EMAIL_DOMAINS.has(suffix)) return true;
  }
  return false;
}

/** Returns IPv4 /24 or IPv6 /48 subnet prefix; returns null for loopback/private ranges. */
export function extractIpSubnet(ip: string): string | null {
  const clean = (ip || "").trim().replace(/^::ffff:/i, "");
  if (!clean) return null;

  // IPv4 check
  const v4 = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    const c = Number(v4[3]);
    if (a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
      return null;
    }
    return `${a}.${b}.${c}.0/24`;
  }

  // IPv6 check
  if (clean.includes(":")) {
    const lower = clean.toLowerCase();
    if (lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return null;
    }
    const groups = lower.split(":").filter(Boolean);
    if (groups.length >= 3) {
      return `${groups[0]}:${groups[1]}:${groups[2]}::/48`;
    }
  }
  return null;
}

/** Decodes a Discord 64-bit snowflake ID to account age in days. */
export function getDiscordAccountAgeDays(
  discordSnowflake: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!discordSnowflake || !/^\d{15,22}$/.test(discordSnowflake.trim())) return null;
  try {
    const id = BigInt(discordSnowflake.trim());
    const createdMs = Number((id >> 22n) + DISCORD_EPOCH_MS);
    if (!Number.isFinite(createdMs) || createdMs <= 0) return null;
    return Math.max(0, Math.floor((nowMs - createdMs) / 86_400_000));
  } catch {
    return null;
  }
}

export function detectProxyOrTorSignals(headers: Headers): string[] {
  const flags: string[] = [];
  const cfCountry = (headers.get("cf-ipcountry") || "").trim().toUpperCase();
  if (cfCountry === "T1") flags.push("TOR_EXIT_NODE");
  if ((headers.get("x-tor-exit") || "").trim()) flags.push("TOR_EXIT_HEADER");
  if ((headers.get("via") || "").trim()) flags.push("PROXY_VIA_HEADER");
  if ((headers.get("x-proxy-id") || "").trim()) flags.push("PROXY_ID_HEADER");
  if ((headers.get("proxy-connection") || "").trim()) flags.push("PROXY_CONNECTION_HEADER");
  return flags;
}

export async function parseSignedDeviceCookie(cookieHeader: string | null): Promise<string | null> {
  const raw = extractCookieValue(cookieHeader, DEVICE_COOKIE_NAME);
  if (!raw) return null;
  const dotIdx = raw.indexOf(".");
  if (dotIdx <= 0) return null;
  const id = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!/^[a-f0-9]{24,48}$/i.test(id) || !/^[a-f0-9]{64}$/i.test(sig)) return null;
  const expected = await hmacSha256Hex(getDeviceCookieSecret(), `spx_did:${id}`);
  if (!timingSafeEqual(sig.toLowerCase(), expected.toLowerCase())) return null;
  return id;
}

export async function buildSignedDeviceCookieHeader(
  request: Request,
  existingId?: string | null,
): Promise<{ deviceCookieId: string; setCookieHeader: string | null }> {
  const parsed = existingId ?? (await parseSignedDeviceCookie(request.headers.get("cookie")));
  if (parsed) {
    return { deviceCookieId: parsed, setCookieHeader: null };
  }
  const newId = crypto.randomBytes(16).toString("hex");
  const sig = await hmacSha256Hex(getDeviceCookieSecret(), `spx_did:${newId}`);
  const fwdProto = (request.headers.get("x-forwarded-proto") || "").split(",")[0]?.trim().toLowerCase();
  const isHttps = fwdProto === "https" || request.url.startsWith("https://");
  const attrs = [
    `${DEVICE_COOKIE_NAME}=${newId}.${sig}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${60 * 60 * 24 * 365}`,
  ];
  if (isHttps) attrs.push("Secure");
  return { deviceCookieId: newId, setCookieHeader: attrs.join("; ") };
}

export interface AntiAltPolicyInput {
  antiAltAutoBan: boolean;
  blockDisposableEmails: boolean;
  blockDeviceFingerprintAlts: boolean;
  blockMultiAccountIp: boolean;
  maxFreePerIp: number;
  maxFreePerSubnet: number;
  minDiscordAccountAgeDays: number;
  blockVpnProxy: boolean;
}

export interface AntiAltSignalsInput {
  email: string;
  discordAccountAgeDays: number | null;
  proxyFlags: string[];
  bannedMatchClientIds: string[];
  deviceOrCookieMatchClientIds: string[];
  canonicalEmailMatchClientIds: string[];
  exactIpClientCount: number;
  exactIpMatchClientIds: string[];
  subnetRecentClientCount: number;
  policy: AntiAltPolicyInput;
}

export interface AntiAltDecision {
  allowed: boolean;
  shouldAutoBan: boolean;
  riskScore: number;
  code: string;
  reason: string;
  flags: string[];
  matchedClientIds: string[];
}

/** Pure risk evaluator used by both runtime anti-alt guard and unit tests. */
export function evaluateAntiAltSignals(input: AntiAltSignalsInput): AntiAltDecision {
  const flags: string[] = [...input.proxyFlags];
  let riskScore = 0;
  const matchedSet = new Set<string>([
    ...input.bannedMatchClientIds,
    ...input.deviceOrCookieMatchClientIds,
    ...input.canonicalEmailMatchClientIds,
    ...input.exactIpMatchClientIds,
  ]);
  const matchedClientIds = Array.from(matchedSet);

  const disposable = input.policy.blockDisposableEmails && isDisposableEmailDomain(input.email);
  if (disposable) {
    flags.push("DISPOSABLE_EMAIL");
    riskScore += 60;
  }

  const tooNewDiscord =
    input.discordAccountAgeDays !== null &&
    input.policy.minDiscordAccountAgeDays > 0 &&
    input.discordAccountAgeDays < input.policy.minDiscordAccountAgeDays;
  if (tooNewDiscord) {
    flags.push(`NEW_DISCORD_${input.discordAccountAgeDays}D`);
    riskScore += 55;
  }

  const proxyBlocked = input.policy.blockVpnProxy && input.proxyFlags.length > 0;
  if (proxyBlocked) {
    riskScore += 50;
  }

  if (input.bannedMatchClientIds.length > 0) {
    flags.push("BANNED_ALT_EVASION");
    riskScore += 100;
    return {
      allowed: false,
      shouldAutoBan: true,
      riskScore,
      code: "BANNED_ALT_EVASION",
      reason: "This device, IP, or email is linked to a previously banned account.",
      flags,
      matchedClientIds,
    };
  }

  if (input.canonicalEmailMatchClientIds.length > 0) {
    flags.push("ALT_EMAIL_ALIAS");
    riskScore += 95;
    return {
      allowed: false,
      shouldAutoBan: input.policy.antiAltAutoBan,
      riskScore,
      code: "ALT_EMAIL_ALIAS",
      reason: "An alias of this email address already holds a free game server.",
      flags,
      matchedClientIds,
    };
  }

  if (input.policy.blockDeviceFingerprintAlts && input.deviceOrCookieMatchClientIds.length > 0) {
    flags.push("ALT_DEVICE_MATCH");
    riskScore += 90;
    return {
      allowed: false,
      shouldAutoBan: input.policy.antiAltAutoBan,
      riskScore,
      code: "ALT_DEVICE_MATCH",
      reason: "Another account on this device has already claimed a free game server (limit: 1 per user).",
      flags,
      matchedClientIds,
    };
  }

  if (disposable) {
    return {
      allowed: false,
      shouldAutoBan: false,
      riskScore,
      code: "DISPOSABLE_EMAIL",
      reason: "Disposable or temporary email addresses are not permitted for free game hosting.",
      flags,
      matchedClientIds,
    };
  }

  if (tooNewDiscord) {
    return {
      allowed: false,
      shouldAutoBan: false,
      riskScore,
      code: "NEW_DISCORD_ALT",
      reason: `Your Discord account must be at least ${input.policy.minDiscordAccountAgeDays} days old to claim a free server.`,
      flags,
      matchedClientIds,
    };
  }

  if (proxyBlocked) {
    return {
      allowed: false,
      shouldAutoBan: false,
      riskScore,
      code: "VPN_PROXY_BLOCKED",
      reason: "Free game hosting cannot be claimed over Tor or detected proxy connections. Disable your VPN/proxy and retry.",
      flags,
      matchedClientIds,
    };
  }

  if (input.policy.blockMultiAccountIp && input.exactIpClientCount >= input.policy.maxFreePerIp) {
    flags.push("IP_LIMIT_REACHED");
    riskScore += 75;
    const sameSubnetOrDevice =
      input.deviceOrCookieMatchClientIds.length > 0 || input.subnetRecentClientCount > 1;
    return {
      allowed: false,
      shouldAutoBan: input.policy.antiAltAutoBan && sameSubnetOrDevice,
      riskScore,
      code: "IP_LIMIT_REACHED",
      reason: "Maximum free game servers per network/IP reached (limit: 1 per user).",
      flags,
      matchedClientIds,
    };
  }

  if (
    input.policy.blockMultiAccountIp &&
    input.policy.maxFreePerSubnet > 0 &&
    input.subnetRecentClientCount >= input.policy.maxFreePerSubnet
  ) {
    flags.push("SUBNET_FLOOD_BLOCKED");
    riskScore += 65;
    return {
      allowed: false,
      shouldAutoBan: false,
      riskScore,
      code: "SUBNET_FLOOD_BLOCKED",
      reason: "Too many free game server claims from your network range in the last 24 hours.",
      flags,
      matchedClientIds,
    };
  }

  return {
    allowed: true,
    shouldAutoBan: false,
    riskScore,
    code: "OK",
    reason: "Clean",
    flags,
    matchedClientIds,
  };
}

let fpSchemaReady = false;

async function ensureFingerprintPool() {
  const pool = getFreeHostingPgPool();
  if (!pool) return null;
  if (!fpSchemaReady) {
    await pool
      .query(`
        CREATE TABLE IF NOT EXISTS public.client_security_fingerprints (
          id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          client_id                 UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
          ip_address                TEXT,
          ip_subnet                 TEXT,
          device_fp_hash            TEXT,
          device_cookie_id          TEXT,
          canonical_email           TEXT,
          discord_oauth_id          TEXT,
          discord_account_age_days  INTEGER,
          user_agent_hash           TEXT,
          risk_score                INTEGER NOT NULL DEFAULT 0,
          flags                     JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `)
      .catch(() => {});
    fpSchemaReady = true;
  }
  return pool;
}

export async function runAntiAltCheckAndRecord(params: {
  clientId: string;
  email: string;
  discordOauthId: string | null;
  clientIp: string;
  deviceFpHash: string | null;
  deviceCookieId: string | null;
  headers: Headers;
}): Promise<AntiAltDecision> {
  const pool = await ensureFingerprintPool();
  const { banClientAccount, getPteroSecurityPolicy } = await import(
    "@/services/game/server/ptero-security-auditor.server"
  );
  const policy = await getPteroSecurityPolicy();

  const cleanIp = (params.clientIp || "").trim().replace(/^::ffff:/i, "");
  const isLocalIp = cleanIp === "127.0.0.1" || cleanIp === "::1" || !cleanIp;
  const ipSubnet = extractIpSubnet(cleanIp);
  const canonicalEmail = normalizeCanonicalEmail(params.email);
  const discordAccountAgeDays = getDiscordAccountAgeDays(params.discordOauthId);
  const proxyFlags = detectProxyOrTorSignals(params.headers);
  const ua = params.headers.get("user-agent") || "";
  const userAgentHash = ua
    ? crypto.createHash("sha256").update(ua).digest("hex").slice(0, 32)
    : null;
  const cleanFp =
    params.deviceFpHash && /^[a-z0-9_-]{16,128}$/i.test(params.deviceFpHash)
      ? params.deviceFpHash.toLowerCase()
      : null;

  let bannedMatchClientIds: string[] = [];
  let deviceOrCookieMatchClientIds: string[] = [];
  let canonicalEmailMatchClientIds: string[] = [];
  let exactIpMatchClientIds: string[] = [];
  let subnetRecentClientCount = 0;

  if (pool) {
    // 1. Check banned account linkage across IP / device FP / cookie / canonical email
    const bannedRes = await pool
      .query<{ client_id: string }>(
        `SELECT DISTINCT f.client_id
           FROM public.client_security_fingerprints f
           JOIN public.clients c ON c.id = f.client_id
          WHERE c.is_banned = TRUE AND f.client_id <> $1
            AND (
              ($2::text IS NOT NULL AND f.canonical_email = $2)
              OR ($3::text IS NOT NULL AND f.device_fp_hash = $3)
              OR ($4::text IS NOT NULL AND f.device_cookie_id = $4)
              OR ($5::text IS NOT NULL AND f.ip_address = $5)
            )
          LIMIT 10`,
        [
          params.clientId,
          canonicalEmail || null,
          cleanFp,
          params.deviceCookieId,
          isLocalIp ? null : cleanIp,
        ],
      )
      .catch(() => ({ rows: [] as Array<{ client_id: string }> }));
    bannedMatchClientIds = bannedRes.rows.map((r) => r.client_id);

    // 2. Canonical email alias match against other clients holding free servers
    //    Check both recorded fingerprints AND live client emails (catches pre-fingerprint accounts too).
    if (canonicalEmail) {
      const [fpEmailRes, clientEmailRes] = await Promise.all([
        pool
          .query<{ client_id: string }>(
            `SELECT DISTINCT f.client_id
               FROM public.client_security_fingerprints f
               JOIN public.subscriptions s ON s.client_id = f.client_id
              WHERE f.client_id <> $1
                AND f.canonical_email = $2
                AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
              LIMIT 10`,
            [params.clientId, canonicalEmail],
          )
          .catch(() => ({ rows: [] as Array<{ client_id: string }> })),
        pool
          .query<{ client_id: string; email: string | null }>(
            `SELECT DISTINCT s.client_id, c.email
               FROM public.subscriptions s
               JOIN public.clients c ON c.id = s.client_id
              WHERE s.client_id <> $1
                AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
                AND c.email IS NOT NULL`,
            [params.clientId],
          )
          .catch(() => ({ rows: [] as Array<{ client_id: string; email: string | null }> })),
      ]);
      const emailMatches = new Set<string>(fpEmailRes.rows.map((r) => r.client_id));
      for (const r of clientEmailRes.rows) {
        if (r.email && normalizeCanonicalEmail(r.email) === canonicalEmail) {
          emailMatches.add(r.client_id);
        }
      }
      canonicalEmailMatchClientIds = Array.from(emailMatches);
    }

    // 3. Same device fingerprint or signed HttpOnly cookie across other free-server owners
    if (cleanFp || params.deviceCookieId) {
      const devRes = await pool
        .query<{ client_id: string }>(
          `SELECT DISTINCT f.client_id
             FROM public.client_security_fingerprints f
             JOIN public.subscriptions s ON s.client_id = f.client_id
            WHERE f.client_id <> $1
              AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
              AND (
                ($2::text IS NOT NULL AND f.device_fp_hash = $2)
                OR ($3::text IS NOT NULL AND f.device_cookie_id = $3)
              )
            LIMIT 10`,
          [params.clientId, cleanFp, params.deviceCookieId],
        )
        .catch(() => ({ rows: [] as Array<{ client_id: string }> }));
      deviceOrCookieMatchClientIds = devRes.rows.map((r) => r.client_id);
    }

    // 4. Exact IP matches against active/expired free servers (both subscriptions.claimed_ip & fingerprints)
    if (!isLocalIp) {
      const ipRes = await pool
        .query<{ client_id: string }>(
          `SELECT DISTINCT s.client_id
             FROM public.subscriptions s
             LEFT JOIN public.client_security_fingerprints f ON f.client_id = s.client_id
            WHERE s.client_id <> $1
              AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
              AND (
                REPLACE(COALESCE(s.claimed_ip, ''), '::ffff:', '') = $2
                OR f.ip_address = $2
              )
            LIMIT 20`,
          [params.clientId, cleanIp],
        )
        .catch(() => ({ rows: [] as Array<{ client_id: string }> }));
      exactIpMatchClientIds = ipRes.rows.map((r) => r.client_id);
    }

    // 5. Subnet (/24 or /48) flood velocity in the last 24 hours
    if (ipSubnet) {
      const subRes = await pool
        .query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT client_id)::text AS cnt
             FROM public.client_security_fingerprints
            WHERE client_id <> $1
              AND ip_subnet = $2
              AND created_at >= NOW() - INTERVAL '24 hours'`,
          [params.clientId, ipSubnet],
        )
        .catch(() => ({ rows: [] as Array<{ cnt: string }> }));
      subnetRecentClientCount = Number(subRes.rows[0]?.cnt ?? 0);
    }
  }

  const decision = evaluateAntiAltSignals({
    email: params.email,
    discordAccountAgeDays,
    proxyFlags,
    bannedMatchClientIds,
    deviceOrCookieMatchClientIds,
    canonicalEmailMatchClientIds,
    exactIpClientCount: exactIpMatchClientIds.length,
    exactIpMatchClientIds,
    subnetRecentClientCount,
    policy: {
      antiAltAutoBan: policy.antiAltAutoBan,
      blockDisposableEmails: policy.blockDisposableEmails,
      blockDeviceFingerprintAlts: policy.blockDeviceFingerprintAlts,
      blockMultiAccountIp: policy.blockMultiAccountIp,
      maxFreePerIp: policy.maxFreePerIp,
      maxFreePerSubnet: policy.maxFreePerSubnet,
      minDiscordAccountAgeDays: policy.minDiscordAccountAgeDays,
      blockVpnProxy: policy.blockVpnProxy,
    },
  });

  // Persist fingerprint telemetry regardless of pass/block
  if (pool) {
    await pool
      .query(
        `INSERT INTO public.client_security_fingerprints (
           client_id, ip_address, ip_subnet, device_fp_hash, device_cookie_id,
           canonical_email, discord_oauth_id, discord_account_age_days,
           user_agent_hash, risk_score, flags
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
        [
          params.clientId,
          isLocalIp ? null : cleanIp,
          ipSubnet,
          cleanFp,
          params.deviceCookieId,
          canonicalEmail || null,
          params.discordOauthId,
          discordAccountAgeDays,
          userAgentHash,
          decision.riskScore,
          JSON.stringify(decision.flags),
        ],
      )
      .catch(() => {});

    if (!decision.allowed) {
      await pool
        .query(
          `INSERT INTO public.ptero_security_audit_logs
             (ptero_server_id, server_ident, client_id, client_email, rule_code, severity, action_taken, evidence)
           VALUES (NULL, NULL, $1, $2, $3, $4, $5, $6::jsonb)`,
          [
            params.clientId,
            params.email,
            decision.code,
            decision.riskScore >= 85 ? "critical" : "high",
            decision.shouldAutoBan ? "auto_banned_alt" : "blocked",
            JSON.stringify({
              ip: isLocalIp ? "local" : cleanIp,
              subnet: ipSubnet,
              flags: decision.flags,
              riskScore: decision.riskScore,
              matchedClientIds: decision.matchedClientIds.slice(0, 5),
              discordAccountAgeDays,
            }),
          ],
        )
        .catch(() => {});

      void import("@/services/platform/server/discord-webhook.server")
        .then(({ emitServerTelemetry }) =>
          emitServerTelemetry({
            category: "security",
            severity: decision.riskScore >= 85 ? "critical" : "high",
            service: "SparrowX Anti-Alt Shield",
            title: `[${decision.code}] ${decision.shouldAutoBan ? "ALT AUTO-BANNED" : "ALT BLOCKED"}`,
            fields: {
              Email: params.email,
              IP: isLocalIp ? "local" : cleanIp,
              RiskScore: decision.riskScore,
              Flags: decision.flags.join(", ") || decision.code,
            },
          }),
        )
        .catch(() => {});

      if (decision.shouldAutoBan) {
        await banClientAccount({
          clientId: params.clientId,
          reason: `Auto-banned alt account (${decision.code}): ${decision.reason}`,
          suspendAllServers: true,
          actor: "sparrowx-anti-alt-shield",
        }).catch(() => {});
      }
    }
  }

  return decision;
}

export async function runDeploySecurityGate(params: {
  request: Request;
  actorEmail: string;
  actorRole: "admin" | "client";
  clientIp: string;
}): Promise<{ allowed: boolean; code?: string; error?: string; setCookieHeader?: string }> {
  if (params.actorRole === "admin") {
    return { allowed: true };
  }

  const { deviceCookieId, setCookieHeader } = await buildSignedDeviceCookieHeader(params.request);
  const attachCookie = (res: { allowed: boolean; code?: string; error?: string }) =>
    setCookieHeader ? { ...res, setCookieHeader } : res;

  const cleanIp = (params.clientIp || "").trim().replace(/^::ffff:/i, "");
  const isLocalIp = cleanIp === "127.0.0.1" || cleanIp === "::1" || !cleanIp;
  const canonicalEmail = normalizeCanonicalEmail(params.actorEmail);

  const recordBlock = async (code: string, reason: string, flags: string[]) => {
    const pool = await ensureFingerprintPool();
    if (pool) {
      await pool
        .query(
          `INSERT INTO public.ptero_security_audit_logs
             (ptero_server_id, server_ident, client_id, client_email, rule_code, severity, action_taken, evidence)
           VALUES (NULL, NULL, NULL, $1, $2, 'high', 'deploy_blocked', $3::jsonb)`,
          [
            params.actorEmail,
            code,
            JSON.stringify({
              service: "sparrowx-deploy",
              ip: isLocalIp ? "local" : cleanIp,
              deviceCookieId,
              flags,
              reason,
            }),
          ],
        )
        .catch(() => {});
    }
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "security",
          severity: "high",
          service: "SparrowX Deploy Anti-Alt Shield",
          title: `[${code}] DEPLOY BLOCKED`,
          fields: {
            Email: params.actorEmail,
            IP: isLocalIp ? "local" : cleanIp,
            Flags: flags.join(", ") || code,
            Reason: reason,
          },
        }),
      )
      .catch(() => {});
  };

  if (isDisposableEmailDomain(params.actorEmail)) {
    const error = "Disposable or temporary email addresses are not allowed on SparrowX Deploy.";
    await recordBlock("DISPOSABLE_EMAIL_BLOCKED", error, ["DISPOSABLE_EMAIL"]);
    return attachCookie({ allowed: false, code: "DISPOSABLE_EMAIL_BLOCKED", error });
  }

  const proxyFlags = detectProxyOrTorSignals(params.request.headers);
  if (proxyFlags.length > 0) {
    const error =
      "VPN, Proxy, or Tor connections are not allowed on SparrowX Deploy. Please disable your VPN/proxy and try again.";
    await recordBlock("VPN_PROXY_BLOCKED", error, proxyFlags);
    return attachCookie({ allowed: false, code: "VPN_PROXY_BLOCKED", error });
  }

  const pool = await ensureFingerprintPool();
  if (pool) {
    const bannedSelf = await pool
      .query<{ id: string }>(
        `SELECT id FROM public.clients WHERE LOWER(email) = LOWER($1) AND is_banned = TRUE LIMIT 1`,
        [params.actorEmail],
      )
      .catch(() => ({ rows: [] as Array<{ id: string }> }));
    if (bannedSelf.rows.length > 0) {
      const error = "This account is suspended from SparrowX Deploy.";
      await recordBlock("ACCOUNT_BANNED", error, ["SELF_BANNED"]);
      return attachCookie({ allowed: false, code: "ACCOUNT_BANNED", error });
    }

    const bannedLink = await pool
      .query<{ client_id: string }>(
        `SELECT DISTINCT f.client_id
           FROM public.client_security_fingerprints f
           JOIN public.clients c ON c.id = f.client_id
          WHERE c.is_banned = TRUE
            AND (
              ($1::text IS NOT NULL AND f.canonical_email = $1)
              OR ($2::text IS NOT NULL AND f.device_cookie_id = $2)
              OR ($3::text IS NOT NULL AND f.ip_address = $3)
            )
          LIMIT 5`,
        [canonicalEmail || null, deviceCookieId || null, isLocalIp ? null : cleanIp],
      )
      .catch(() => ({ rows: [] as Array<{ client_id: string }> }));
    if (bannedLink.rows.length > 0) {
      const error = "Deployment blocked: device, IP, or email is linked to a banned account.";
      await recordBlock("BAN_EVASION_DETECTED", error, ["BANNED_ALT_LINK"]);
      return attachCookie({ allowed: false, code: "BAN_EVASION_DETECTED", error });
    }

    // Alt-account farming check (>2 distinct non-admin emails deploying from same IP or device cookie)
    if (!isLocalIp || deviceCookieId) {
      const altCheck = await pool
        .query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT LOWER(f.canonical_email))::text AS cnt
             FROM public.client_security_fingerprints f
            WHERE LOWER(f.canonical_email) <> LOWER($1)
              AND (
                ($2::text IS NOT NULL AND f.ip_address = $2)
                OR ($3::text IS NOT NULL AND f.device_cookie_id = $3)
              )`,
          [canonicalEmail, isLocalIp ? null : cleanIp, deviceCookieId || null],
        )
        .catch(() => ({ rows: [] as Array<{ cnt: string }> }));
      if (Number(altCheck.rows[0]?.cnt ?? 0) >= 2) {
        const error =
          "Deployment blocked: too many distinct accounts detected on this IP or device.";
        await recordBlock("ALT_ACCOUNT_BLOCKED", error, ["MULTI_ACCOUNT_IP_OR_DEVICE"]);
        return attachCookie({ allowed: false, code: "ALT_ACCOUNT_BLOCKED", error });
      }
    }
  }

  return attachCookie({ allowed: true });
}
