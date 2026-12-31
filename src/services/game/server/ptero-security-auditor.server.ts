/**
 * SparrowX Pterodactyl Real-Time Security Audit & Auto-Ban Engine
 * Inspects live Panel servers against configurable abuse rules:
 * - BLOCKED_EGG: disallowed egg or dangerous startup script on Free Pool nodes
 * - MINER_SIGNATURE: known crypto-miner, tunnel, or DDoS binary names in root files
 * - GHOST_RUNNER: confirmed CI/CD runners, stealth tunnels, detached persistence, or servers owned by banned accounts
 * - UNLINKED_MANUAL_SERVER: informational-only notice for manually created/unlinked panel servers (never auto-enforced)
 * - CPU_PEG / DISK_ABUSE: sustained CPU saturation (with strike counter) or disk ceiling abuse
 * - ALT_FARM_IP: multi-account free-tier farming from the same IP
 * Executes Master Admin policy: `audit_only` | `auto_suspend` | `auto_ban` | `auto_purge`.
 */
import * as ptero from "@/services/game/server/ptero.server";
import { env, hasDedicatedFreePanel, integrations } from "@/services/platform/server/config.server";
import { getBootstrapAdminEmails, listAppointedAdminEmailsInDb } from "@/services/auth/server/master-sso.server";
import {
  HARD_FREE_TIER_RESOURCE_CAPS,
  getFreeHostingPgPool,
  isHardBlockedFreeEggName,
  listFreeHostingNodes,
  listFreeHostingPlans,
} from "@/services/game/server/free-hosting.server";
import { delRedisKey, incrRedisCounter } from "@/services/platform/server/redis-rate-limit.server";

export type EnforcementMode = "audit_only" | "auto_suspend" | "auto_ban" | "auto_purge";

export interface PteroSecurityPolicy {
  enabled: boolean;
  scanIntervalMinutes: number;
  enforcementMode: EnforcementMode;
  cpuAbuseThresholdPct: number;
  cpuAbuseStrikes: number;
  diskAbuseThresholdPct: number;
  blockDisallowedEggs: boolean;
  detectMinerSignatures: boolean;
  detectGhostRunners: boolean;
  autoPurgeGhostRunners: boolean;
  antiAltAutoBan: boolean;
  blockDisposableEmails: boolean;
  blockDeviceFingerprintAlts: boolean;
  minDiscordAccountAgeDays: number;
  maxFreePerSubnet: number;
  blockVpnProxy: boolean;
  blockMultiAccountIp: boolean;
  maxFreePerIp: number;
  whitelistedServerIds: number[];
  updatedAt: string;
}

export interface PteroSecurityAuditLog {
  id: string;
  pteroServerId: number | null;
  serverIdent: string | null;
  clientId: string | null;
  clientEmail: string | null;
  ruleCode: string;
  severity: "low" | "medium" | "high" | "critical";
  actionTaken: string;
  evidence: Record<string, unknown>;
  createdAt: string;
}

export interface BannedClientRecord {
  id: string;
  email: string | null;
  discordUsername: string;
  discordOauthId: string | null;
  banReason: string | null;
  bannedAt: string | null;
}

export const SUSPICIOUS_FILE_PATTERNS = [
  // Crypto-miners
  /\bxmrig\b/i,
  /\bxmr-?stak\b/i,
  /\bminerd\b/i,
  /\bcpuminer\b/i,
  /\bethminer\b/i,
  /\bnanominer\b/i,
  /\bsrbminer\b/i,
  /\bteamredminer\b/i,
  /\bccminer\b/i,
  /\bcgminer\b/i,
  /\bbfgminer\b/i,
  /\bbminer\b/i,
  /\bexcavator\b/i,
  /\brigel\b/i,
  /\bbzminer\b/i,
  /\bwildrig\b/i,
  /\bt-?rex\b/i,
  /\bgminer\b/i,
  /\blolminer\b/i,
  /\bnbminer\b/i,
  /\bphoenixminer\b/i,
  // Reverse tunnels & proxies
  /\bfrpc\b/i,
  /\bfrps\b/i,
  /\bngrok\b/i,
  /\bchisel\b/i,
  /\bgost\b/i,
  /\bligolo\b/i,
  /\blocaltunnel\b/i,
  /\bpagekite\b/i,
  /\bplayit\b/i,
  // Port scanners & recon tools
  /\bmasscan\b/i,
  /\bzmap\b/i,
  /\bnmap\b/i,
  /\brustscan\b/i,
  /\bnaabu\b/i,
  /\bzgrab\b/i,
  /\bunicornscan\b/i,
  /\bnikto\b/i,
  /\bgobuster\b/i,
  /\bffuf\b/i,
  /\bnuclei\b/i,
  /\bhydra\b/i,
  /\bsqlmap\b/i,
  // DDoS / flood scripts
  /\bhping3\b/i,
  /\bmhddos\b/i,
  /\bslowloris\b/i,
  /\bloic\b/i,
  /\bhoic\b/i,
  /\bxerxes\b/i,
  /\bgoldeneye\b/i,
  /\bhulk\.py\b/i,
  /\btorshammer\b/i,
  /\bufonet\b/i,
  /\budpflood\b/i,
  /\bsynflood\b/i,
  /\bhttpflood\b/i,
  /\bstress-ng\b/i,
];

export const SUSPICIOUS_STARTUP_PATTERNS = [
  /stratum\+(tcp|ssl)/i,
  /stratum2\+tcp/i,
  /curl\s+[^|]+\|\s*(ba)?sh/i,
  /wget\s+[^|]+\|\s*(ba)?sh/i,
  /\bxmrig\b/i,
  /\bxmr-?stak\b/i,
  /\bcpuminer\b/i,
  /\bminerd\b/i,
  /\brandomx\b/i,
  /\b(nicehash|minexmr|supportxmr|herominers|2miners|f2pool)\b/i,
  /\bngrok\b/i,
  /\bfrp[cs]?\b/i,
  /\blocaltunnel\b/i,
  /\bmasscan\b/i,
  /\bzmap\b/i,
  /\bnmap\b/i,
  /\brustscan\b/i,
  /\bnaabu\b/i,
  /\bhping3\b/i,
  /\bmhddos\b/i,
  /\bslowloris\b/i,
  /\b(udpflood|synflood|httpflood)\b/i,
  /\bchisel\b/i,
  /\bsocat\b/i,
  /\bmkfifo\b/i,
  /python[23]?\s+-c\s+.*socket/i,
  /perl\s+-e\s+.*socket/i,
  /php\s+-r\s+.*fsockopen/i,
  /ruby\s+-rsocket/i,
  /\bncat\b.*-e\b/i,
  /\bssh\s+-[RD]\s+/i,
  /\bautossh\b/i,
];

export const GHOST_RUNNER_FILE_PATTERNS = [
  /actions-runner/i,
  /runner\.listener/i,
  /runner\.worker/i,
  /gitlab-runner/i,
  /act_runner/i,
  /^\.runner$/i,
  /woodpecker/i,
  /drone-runner/i,
  /\bcloudflared\b/i,
  /\btmate\b/i,
  /\bttyd\b/i,
  /\bgotty\b/i,
  /\brathole\b/i,
  /\bbore\b/i,
  /\btailscaled\b/i,
  /\bnohup\.out\b/i,
  /\bkdevtmpfsi\b/i,
  /\bkinsing\b/i,
  /\bwatchbog\b/i,
  /\b3proxy\b/i,
  /\bsockd\b/i,
  /\btorsocks\b/i,
  /\btorrc\b/i,
  /\bproxychains\b/i,
];

export const GHOST_RUNNER_STARTUP_PATTERNS = [
  /\bnohup\s+/i,
  /\bsetsid\s+/i,
  /\bdisown\b/i,
  /\bscreen\s+-dm/i,
  /\btmux\s+new/i,
  /actions-runner|runner\.listener|gitlab-runner|act_runner/i,
  /\bcloudflared\b/i,
  /\btmate\b/i,
  /\/dev\/tcp\//i,
  /\bnc\s+-[a-z]*e\b/i,
  /\bncat\s+-[a-z]*e\b/i,
  /\bbash\s+-i\b/i,
  /base64\s+-d\s*\|/i,
  /\bsocat\b.*exec/i,
  /\bmkfifo\b/i,
  /\bssh\s+-[RD]\s+/i,
  /\bautossh\b/i,
  /python[23]?\s+-c\s+.*socket/i,
];

/** Sanitizes error messages before returning them to HTTP clients so tokens/DB URLs/stack traces never leak. */
export function sanitizeSecurityError(
  err: unknown,
  fallback = "Operation failed. Please check server logs.",
): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (!raw) return fallback;
  // Strip stack traces if accidentally embedded in message
  const firstLine = raw.split(/\r?\n/)[0]?.trim() || "";
  if (!firstLine) return fallback;
  // Redact sensitive tokens, credentials, connection strings, and internal paths
  const redacted = firstLine
    .replace(/\b(ptla|ptlc|sk|pk|ghp|gho|ghs|ghu)_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_TOKEN]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, "Bearer [REDACTED]")
    .replace(/\b(postgres(?:ql)?|redis|mysql|mongodb):\/\/[^\s"'`]+/gi, "$1://[REDACTED]")
    .replace(/(password|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")
    .replace(/[A-Za-z]:\\[^\s]+|\/(?:opt|etc|var|home|root|usr)\/[^\s]+/g, "[REDACTED_PATH]");
  if (redacted.length > 220) return `${redacted.slice(0, 217)}...`;
  return redacted || fallback;
}

export const DEFAULT_SECURITY_POLICY: PteroSecurityPolicy = {
  enabled: true,
  scanIntervalMinutes: 5,
  enforcementMode: "auto_suspend",
  cpuAbuseThresholdPct: 90,
  cpuAbuseStrikes: 2,
  diskAbuseThresholdPct: 95,
  blockDisallowedEggs: true,
  detectMinerSignatures: true,
  detectGhostRunners: true,
  autoPurgeGhostRunners: true,
  antiAltAutoBan: true,
  blockDisposableEmails: true,
  blockDeviceFingerprintAlts: true,
  minDiscordAccountAgeDays: 14,
  maxFreePerSubnet: 3,
  blockVpnProxy: true,
  blockMultiAccountIp: true,
  maxFreePerIp: 1,
  whitelistedServerIds: [],
  updatedAt: new Date(0).toISOString(),
};

const memCpuStrikes = new Map<number, number>();
const memRamStrikes = new Map<number, number>();
let secSchemaReady = false;

async function ensureSecurityPool() {
  const pool = getFreeHostingPgPool();
  if (!pool) return null;
  if (!secSchemaReady) {
    await pool
      .query(`
        CREATE TABLE IF NOT EXISTS public.ptero_security_policy (
          id                        TEXT PRIMARY KEY DEFAULT 'default',
          enabled                   BOOLEAN NOT NULL DEFAULT TRUE,
          scan_interval_minutes     INTEGER NOT NULL DEFAULT 5,
          enforcement_mode          TEXT NOT NULL DEFAULT 'auto_suspend',
          cpu_abuse_threshold_pct   INTEGER NOT NULL DEFAULT 95,
          cpu_abuse_strikes         INTEGER NOT NULL DEFAULT 3,
          disk_abuse_threshold_pct  INTEGER NOT NULL DEFAULT 98,
          block_disallowed_eggs     BOOLEAN NOT NULL DEFAULT TRUE,
          detect_miner_signatures   BOOLEAN NOT NULL DEFAULT TRUE,
          detect_ghost_runners      BOOLEAN NOT NULL DEFAULT TRUE,
          auto_purge_ghost_runners  BOOLEAN NOT NULL DEFAULT TRUE,
          block_multi_account_ip    BOOLEAN NOT NULL DEFAULT TRUE,
          max_free_per_ip           INTEGER NOT NULL DEFAULT 1,
          whitelisted_server_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE public.ptero_security_policy DROP CONSTRAINT IF EXISTS ptero_security_policy_enforcement_mode_check;
        ALTER TABLE public.ptero_security_policy ADD CONSTRAINT ptero_security_policy_enforcement_mode_check
          CHECK (enforcement_mode IN ('audit_only', 'auto_suspend', 'auto_ban', 'auto_purge'));
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS detect_ghost_runners BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS auto_purge_ghost_runners BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS anti_alt_auto_ban BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_disposable_emails BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_device_fingerprint_alts BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS min_discord_account_age_days INTEGER NOT NULL DEFAULT 14;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS max_free_per_subnet INTEGER NOT NULL DEFAULT 3;
        ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_vpn_proxy BOOLEAN NOT NULL DEFAULT TRUE;
        CREATE TABLE IF NOT EXISTS public.ptero_security_audit_logs (
          id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ptero_server_id  INTEGER,
          server_ident     TEXT,
          client_id        UUID REFERENCES public.clients(id) ON DELETE SET NULL,
          client_email     TEXT,
          rule_code        TEXT NOT NULL,
          severity         TEXT NOT NULL,
          action_taken     TEXT NOT NULL,
          evidence         JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        INSERT INTO public.ptero_security_policy (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
      `)
      .catch(() => {});
    secSchemaReady = true;
  }
  return pool;
}

export async function getPteroSecurityPolicy(): Promise<PteroSecurityPolicy> {
  const pool = await ensureSecurityPool();
  if (!pool) return DEFAULT_SECURITY_POLICY;
  try {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT * FROM public.ptero_security_policy WHERE id = 'default' LIMIT 1`,
    );
    const r = res.rows[0];
    if (!r) return DEFAULT_SECURITY_POLICY;
    return {
      enabled: Boolean(r.enabled),
      scanIntervalMinutes: Number(r.scan_interval_minutes ?? 5),
      enforcementMode: String(r.enforcement_mode || "auto_suspend") as EnforcementMode,
      cpuAbuseThresholdPct: Number(r.cpu_abuse_threshold_pct ?? 95),
      cpuAbuseStrikes: Number(r.cpu_abuse_strikes ?? 3),
      diskAbuseThresholdPct: Number(r.disk_abuse_threshold_pct ?? 98),
      blockDisallowedEggs: Boolean(r.block_disallowed_eggs),
      detectMinerSignatures: Boolean(r.detect_miner_signatures),
      detectGhostRunners: r.detect_ghost_runners === undefined ? true : Boolean(r.detect_ghost_runners),
      autoPurgeGhostRunners: r.auto_purge_ghost_runners === undefined ? true : Boolean(r.auto_purge_ghost_runners),
      antiAltAutoBan: r.anti_alt_auto_ban === undefined ? true : Boolean(r.anti_alt_auto_ban),
      blockDisposableEmails: r.block_disposable_emails === undefined ? true : Boolean(r.block_disposable_emails),
      blockDeviceFingerprintAlts:
        r.block_device_fingerprint_alts === undefined ? true : Boolean(r.block_device_fingerprint_alts),
      minDiscordAccountAgeDays: Number(r.min_discord_account_age_days ?? 14),
      maxFreePerSubnet: Number(r.max_free_per_subnet ?? 3),
      blockVpnProxy: r.block_vpn_proxy === undefined ? true : Boolean(r.block_vpn_proxy),
      blockMultiAccountIp: Boolean(r.block_multi_account_ip),
      maxFreePerIp: Number(r.max_free_per_ip ?? 1),
      whitelistedServerIds: Array.isArray(r.whitelisted_server_ids)
        ? (r.whitelisted_server_ids as unknown[]).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)
        : [],
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
    };
  } catch {
    return DEFAULT_SECURITY_POLICY;
  }
}

export async function updatePteroSecurityPolicy(
  patch: { [K in keyof Omit<PteroSecurityPolicy, "updatedAt">]?: PteroSecurityPolicy[K] | undefined },
): Promise<PteroSecurityPolicy> {
  const pool = await ensureSecurityPool();
  if (!pool) throw new Error("PostgreSQL is required to save security policy.");
  const cur = await getPteroSecurityPolicy();
  const next: PteroSecurityPolicy = {
    enabled: patch.enabled ?? cur.enabled,
    scanIntervalMinutes: Math.max(1, Math.min(60, Math.floor(patch.scanIntervalMinutes ?? cur.scanIntervalMinutes))),
    enforcementMode:
      patch.enforcementMode && ["audit_only", "auto_suspend", "auto_ban", "auto_purge"].includes(patch.enforcementMode)
        ? patch.enforcementMode
        : cur.enforcementMode,
    cpuAbuseThresholdPct: Math.max(
      50,
      Math.min(100, Math.floor(patch.cpuAbuseThresholdPct ?? cur.cpuAbuseThresholdPct)),
    ),
    cpuAbuseStrikes: Math.max(1, Math.min(20, Math.floor(patch.cpuAbuseStrikes ?? cur.cpuAbuseStrikes))),
    diskAbuseThresholdPct: Math.max(
      70,
      Math.min(100, Math.floor(patch.diskAbuseThresholdPct ?? cur.diskAbuseThresholdPct)),
    ),
    blockDisallowedEggs: patch.blockDisallowedEggs ?? cur.blockDisallowedEggs,
    detectMinerSignatures: patch.detectMinerSignatures ?? cur.detectMinerSignatures,
    detectGhostRunners: patch.detectGhostRunners ?? cur.detectGhostRunners,
    autoPurgeGhostRunners: patch.autoPurgeGhostRunners ?? cur.autoPurgeGhostRunners,
    antiAltAutoBan: patch.antiAltAutoBan ?? cur.antiAltAutoBan,
    blockDisposableEmails: patch.blockDisposableEmails ?? cur.blockDisposableEmails,
    blockDeviceFingerprintAlts: patch.blockDeviceFingerprintAlts ?? cur.blockDeviceFingerprintAlts,
    minDiscordAccountAgeDays: Math.max(
      0,
      Math.min(365, Math.floor(patch.minDiscordAccountAgeDays ?? cur.minDiscordAccountAgeDays)),
    ),
    maxFreePerSubnet: Math.max(
      1,
      Math.min(50, Math.floor(patch.maxFreePerSubnet ?? cur.maxFreePerSubnet)),
    ),
    blockVpnProxy: patch.blockVpnProxy ?? cur.blockVpnProxy,
    blockMultiAccountIp: patch.blockMultiAccountIp ?? cur.blockMultiAccountIp,
    maxFreePerIp: Math.max(1, Math.min(10, Math.floor(patch.maxFreePerIp ?? cur.maxFreePerIp))),
    whitelistedServerIds: (patch.whitelistedServerIds ?? cur.whitelistedServerIds)
      .map((n) => Math.floor(Number(n)))
      .filter((n) => Number.isInteger(n) && n > 0),
    updatedAt: new Date().toISOString(),
  };

  await pool.query(
    `INSERT INTO public.ptero_security_policy (
       id, enabled, scan_interval_minutes, enforcement_mode, cpu_abuse_threshold_pct,
       cpu_abuse_strikes, disk_abuse_threshold_pct, block_disallowed_eggs, detect_miner_signatures,
       detect_ghost_runners, auto_purge_ghost_runners,
       anti_alt_auto_ban, block_disposable_emails, block_device_fingerprint_alts,
       min_discord_account_age_days, max_free_per_subnet, block_vpn_proxy,
       block_multi_account_ip, max_free_per_ip, whitelisted_server_ids, updated_at
     ) VALUES ('default',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       scan_interval_minutes = EXCLUDED.scan_interval_minutes,
       enforcement_mode = EXCLUDED.enforcement_mode,
       cpu_abuse_threshold_pct = EXCLUDED.cpu_abuse_threshold_pct,
       cpu_abuse_strikes = EXCLUDED.cpu_abuse_strikes,
       disk_abuse_threshold_pct = EXCLUDED.disk_abuse_threshold_pct,
       block_disallowed_eggs = EXCLUDED.block_disallowed_eggs,
       detect_miner_signatures = EXCLUDED.detect_miner_signatures,
       detect_ghost_runners = EXCLUDED.detect_ghost_runners,
       auto_purge_ghost_runners = EXCLUDED.auto_purge_ghost_runners,
       anti_alt_auto_ban = EXCLUDED.anti_alt_auto_ban,
       block_disposable_emails = EXCLUDED.block_disposable_emails,
       block_device_fingerprint_alts = EXCLUDED.block_device_fingerprint_alts,
       min_discord_account_age_days = EXCLUDED.min_discord_account_age_days,
       max_free_per_subnet = EXCLUDED.max_free_per_subnet,
       block_vpn_proxy = EXCLUDED.block_vpn_proxy,
       block_multi_account_ip = EXCLUDED.block_multi_account_ip,
       max_free_per_ip = EXCLUDED.max_free_per_ip,
       whitelisted_server_ids = EXCLUDED.whitelisted_server_ids,
       updated_at = NOW()`,
    [
      next.enabled,
      next.scanIntervalMinutes,
      next.enforcementMode,
      next.cpuAbuseThresholdPct,
      next.cpuAbuseStrikes,
      next.diskAbuseThresholdPct,
      next.blockDisallowedEggs,
      next.detectMinerSignatures,
      next.detectGhostRunners,
      next.autoPurgeGhostRunners,
      next.antiAltAutoBan,
      next.blockDisposableEmails,
      next.blockDeviceFingerprintAlts,
      next.minDiscordAccountAgeDays,
      next.maxFreePerSubnet,
      next.blockVpnProxy,
      next.blockMultiAccountIp,
      next.maxFreePerIp,
      JSON.stringify(next.whitelistedServerIds),
    ],
  );
  return getPteroSecurityPolicy();
}

export async function listPteroSecurityAuditLogs(limit = 100): Promise<PteroSecurityAuditLog[]> {
  const pool = await ensureSecurityPool();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM public.ptero_security_audit_logs ORDER BY created_at DESC LIMIT $1`,
    [Math.max(1, Math.min(300, limit))],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    pteroServerId: r.ptero_server_id == null ? null : Number(r.ptero_server_id),
    serverIdent: r.server_ident ? String(r.server_ident) : null,
    clientId: r.client_id ? String(r.client_id) : null,
    clientEmail: r.client_email ? String(r.client_email) : null,
    ruleCode: String(r.rule_code),
    severity: String(r.severity) as PteroSecurityAuditLog["severity"],
    actionTaken: String(r.action_taken),
    evidence: (r.evidence && typeof r.evidence === "object" ? r.evidence : {}) as Record<string, unknown>,
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function listBannedClients(): Promise<BannedClientRecord[]> {
  const pool = await ensureSecurityPool();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT id, email, discord_username, discord_oauth_id, ban_reason, banned_at
       FROM public.clients
      WHERE is_banned = TRUE
      ORDER BY banned_at DESC NULLS LAST`,
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    email: r.email ? String(r.email) : null,
    discordUsername: String(r.discord_username || "Unknown"),
    discordOauthId: r.discord_oauth_id ? String(r.discord_oauth_id) : null,
    banReason: r.ban_reason ? String(r.ban_reason) : null,
    bannedAt: r.banned_at ? new Date(String(r.banned_at)).toISOString() : null,
  }));
}

async function logAuditFinding(finding: {
  pteroServerId: number | null;
  serverIdent: string | null;
  clientId: string | null;
  clientEmail: string | null;
  ruleCode: string;
  severity: "low" | "medium" | "high" | "critical";
  actionTaken: string;
  evidence: Record<string, unknown>;
}) {
  const pool = await ensureSecurityPool();
  if (pool) {
    await pool
      .query(
        `INSERT INTO public.ptero_security_audit_logs
           (ptero_server_id, server_ident, client_id, client_email, rule_code, severity, action_taken, evidence)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
        [
          finding.pteroServerId,
          finding.serverIdent,
          finding.clientId,
          finding.clientEmail,
          finding.ruleCode,
          finding.severity,
          finding.actionTaken,
          JSON.stringify(finding.evidence),
        ],
      )
      .catch(() => {});
  }
  void import("@/services/platform/server/discord-webhook.server")
    .then(({ emitServerTelemetry }) =>
      emitServerTelemetry({
        category: "security",
        severity: finding.severity === "critical" ? "critical" : finding.severity === "high" ? "high" : "medium",
        service: "SparrowX Ptero Security Auditor",
        title: `[${finding.ruleCode}] ${finding.actionTaken.toUpperCase()}`,
        fields: {
          Server: finding.pteroServerId ? `#${finding.pteroServerId} (${finding.serverIdent || "?"})` : "N/A",
          Owner: finding.clientEmail || "Unknown",
          Action: finding.actionTaken,
          Detail: JSON.stringify(finding.evidence).slice(0, 200),
        },
      }),
    )
    .catch(() => {});
}

export async function banClientAccount(params: {
  clientId?: string | undefined;
  email?: string | undefined;
  reason: string;
  suspendAllServers?: boolean;
  actor: string;
}): Promise<{ ok: true; clientId: string; suspendedCount: number }> {
  const pool = await ensureSecurityPool();
  if (!pool) throw new Error("PostgreSQL is unavailable.");

  const lookup = params.clientId
    ? await pool.query<{ id: string; email: string | null }>(
        `SELECT id, email FROM public.clients WHERE id = $1 LIMIT 1`,
        [params.clientId],
      )
    : await pool.query<{ id: string; email: string | null }>(
        `SELECT id, email FROM public.clients WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [params.email || ""],
      );

  const client = lookup.rows[0];
  if (!client) throw new Error("Client account not found.");

  await pool.query(
    `UPDATE public.clients SET is_banned = TRUE, ban_reason = $2, banned_at = NOW() WHERE id = $1`,
    [client.id, params.reason.slice(0, 240)],
  );

  let suspendedCount = 0;
  if (params.suspendAllServers !== false) {
    const subs = await pool.query<{ id: string; ptero_server_id: number | null; is_free_tier: boolean }>(
      `SELECT id, ptero_server_id, COALESCE(is_free_tier, FALSE) AS is_free_tier FROM public.subscriptions
        WHERE client_id = $1 AND status = 'active'`,
      [client.id],
    );
    const paidTarget = ptero.getPaidPteroTarget();
    const freeTarget = ptero.getFreePteroTarget();
    for (const s of subs.rows) {
      const canContact = s.is_free_tier ? integrations().freePterodactyl : integrations().pterodactyl;
      if (s.ptero_server_id && canContact) {
        await ptero.suspendServer(s.ptero_server_id, s.is_free_tier ? freeTarget : paidTarget).catch(() => {});
      }
      await pool.query(
        `UPDATE public.subscriptions SET status = 'expired', suspended_reason = $2 WHERE id = $1`,
        [s.id, `Account banned: ${params.reason.slice(0, 120)}`],
      );
      suspendedCount++;
    }
  }

  await logAuditFinding({
    pteroServerId: null,
    serverIdent: null,
    clientId: client.id,
    clientEmail: client.email,
    ruleCode: "MANUAL_BAN",
    severity: "high",
    actionTaken: "banned_and_suspended",
    evidence: { reason: params.reason, actor: params.actor, suspendedCount },
  });

  return { ok: true, clientId: client.id, suspendedCount };
}

export interface UnbannedClientRecord {
  id: string;
  clientId: string | null;
  email: string | null;
  actor: string;
  restoredCount: number;
  unbannedAt: string;
}

export async function listUnbannedHistory(limit = 50): Promise<UnbannedClientRecord[]> {
  const pool = await ensureSecurityPool();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT id, client_id, client_email, evidence, created_at
       FROM public.ptero_security_audit_logs
      WHERE rule_code = 'MANUAL_UNBAN'
      ORDER BY created_at DESC
      LIMIT $1`,
    [Math.max(1, Math.min(200, limit))],
  );
  return res.rows.map((r) => {
    const ev = (r.evidence && typeof r.evidence === "object" ? r.evidence : {}) as Record<string, unknown>;
    return {
      id: String(r.id),
      clientId: r.client_id ? String(r.client_id) : null,
      email: r.client_email ? String(r.client_email) : null,
      actor: String(ev.actor || "admin"),
      restoredCount: Number(ev.restoredCount ?? 0),
      unbannedAt: new Date(String(r.created_at)).toISOString(),
    };
  });
}

export async function unbanClientAccount(params: {
  clientId: string;
  unsuspendServers?: boolean;
  actor: string;
}): Promise<{ ok: true; restoredCount: number }> {
  const pool = await ensureSecurityPool();
  if (!pool) throw new Error("PostgreSQL is unavailable.");
  const lookup = await pool.query<{ email: string | null }>(
    `SELECT email FROM public.clients WHERE id = $1 LIMIT 1`,
    [params.clientId],
  );
  const clientEmail = lookup.rows[0]?.email ?? null;
  await pool.query(
    `UPDATE public.clients SET is_banned = FALSE, ban_reason = NULL, banned_at = NULL WHERE id = $1`,
    [params.clientId],
  );
  let restoredCount = 0;
  if (params.unsuspendServers) {
    const subs = await pool.query<{ id: string; ptero_server_id: number | null; is_free_tier: boolean }>(
      `SELECT id, ptero_server_id, COALESCE(is_free_tier, FALSE) AS is_free_tier FROM public.subscriptions
        WHERE client_id = $1 AND status = 'expired' AND suspended_reason LIKE 'Account banned%'`,
      [params.clientId],
    );
    const paidTarget = ptero.getPaidPteroTarget();
    const freeTarget = ptero.getFreePteroTarget();
    for (const s of subs.rows) {
      const canContact = s.is_free_tier ? integrations().freePterodactyl : integrations().pterodactyl;
      if (s.ptero_server_id && canContact) {
        await ptero.unsuspendServer(s.ptero_server_id, s.is_free_tier ? freeTarget : paidTarget).catch(() => {});
      }
      await pool.query(
        `UPDATE public.subscriptions SET status = 'active', suspended_reason = NULL WHERE id = $1`,
        [s.id],
      );
      restoredCount++;
    }
  }
  await logAuditFinding({
    pteroServerId: null,
    serverIdent: null,
    clientId: params.clientId,
    clientEmail,
    ruleCode: "MANUAL_UNBAN",
    severity: "low",
    actionTaken: "unbanned",
    evidence: { actor: params.actor, restoredCount },
  });
  return { ok: true, restoredCount };
}

/**
 * Terminates any running process, force-deletes the server container & volumes from
 * Pterodactyl, cancels its subscription record, optionally bans the owner, and logs the purge.
 */
export async function purgeSuspiciousServer(params: {
  pteroServerId: number;
  serverIdent?: string | null | undefined;
  subscriptionId?: string | null | undefined;
  clientId?: string | null | undefined;
  clientEmail?: string | null | undefined;
  ruleCode: string;
  reason: string;
  actor: string;
  banOwner?: boolean | undefined;
  target?: ptero.PteroTarget | undefined;
  isFreePool?: boolean | undefined;
}): Promise<{ ok: true; actionTaken: "purged" | "purged_and_banned" }> {
  const pool = await ensureSecurityPool();

  const resolvedTarget =
    params.target ?? (params.isFreePool ? ptero.getFreePteroTarget() : ptero.getPaidPteroTarget());
  const canForceDelete = params.target
    ? Boolean(params.target.appKey)
    : params.isFreePool
      ? integrations().freePterodactyl
      : integrations().pterodactyl;

  if (canForceDelete) {
    await ptero.forceDeleteServer(params.pteroServerId, params.serverIdent ?? null, resolvedTarget).catch(() => {});
  }

  if (pool) {
    if (params.subscriptionId) {
      await pool
        .query(
          `UPDATE public.subscriptions SET status = 'cancelled', suspended_reason = $2 WHERE id = $1`,
          [params.subscriptionId, `Purged: ${params.reason.slice(0, 140)}`],
        )
        .catch(() => {});
    } else {
      await pool
        .query(
          `UPDATE public.subscriptions SET status = 'cancelled', suspended_reason = $2 WHERE ptero_server_id = $1 AND status IN ('active', 'expired')`,
          [params.pteroServerId, `Purged: ${params.reason.slice(0, 140)}`],
        )
        .catch(() => {});
    }
  }

  let actionTaken: "purged" | "purged_and_banned" = "purged";
  if (params.banOwner && params.clientId) {
    await banClientAccount({
      clientId: params.clientId,
      reason: `Auto-purged & banned (${params.ruleCode}): ${params.reason.slice(0, 140)}`,
      suspendAllServers: true,
      actor: params.actor,
    }).catch(() => {});
    actionTaken = "purged_and_banned";
  }

  await logAuditFinding({
    pteroServerId: params.pteroServerId,
    serverIdent: params.serverIdent ?? null,
    clientId: params.clientId ?? null,
    clientEmail: params.clientEmail ?? null,
    ruleCode: params.ruleCode,
    severity: "critical",
    actionTaken,
    evidence: { reason: params.reason, actor: params.actor },
  });

  return { ok: true, actionTaken };
}

export function evaluateFreeServerResourceCapViolation(limits: {
  memory: number;
  cpu: number;
  disk: number;
  io: number;
  swap?: number;
}): { violations: string[] } | null {
  const violations: string[] = [];
  if (limits.memory <= 0 || limits.memory > HARD_FREE_TIER_RESOURCE_CAPS.maxRamMb) {
    violations.push(`memory=${limits.memory}MB (cap ${HARD_FREE_TIER_RESOURCE_CAPS.maxRamMb}MB)`);
  }
  if (limits.cpu <= 0 || limits.cpu > HARD_FREE_TIER_RESOURCE_CAPS.maxCpuPercent) {
    violations.push(`cpu=${limits.cpu}% (cap ${HARD_FREE_TIER_RESOURCE_CAPS.maxCpuPercent}%)`);
  }
  if (limits.disk <= 0 || limits.disk > HARD_FREE_TIER_RESOURCE_CAPS.maxDiskMb) {
    violations.push(`disk=${limits.disk}MB (cap ${HARD_FREE_TIER_RESOURCE_CAPS.maxDiskMb}MB)`);
  }
  if (limits.io <= 0 || limits.io > HARD_FREE_TIER_RESOURCE_CAPS.maxIoWeight) {
    violations.push(`io=${limits.io} (cap ${HARD_FREE_TIER_RESOURCE_CAPS.maxIoWeight})`);
  }
  if (limits.swap !== undefined && limits.swap !== HARD_FREE_TIER_RESOURCE_CAPS.swapMb) {
    violations.push(`swap=${limits.swap}MB (must be ${HARD_FREE_TIER_RESOURCE_CAPS.swapMb}MB)`);
  }
  return violations.length > 0 ? { violations } : null;
}

export async function logStrictFreeServerMonitoringStart(params: {
  pteroServerId: number;
  serverIdent: string;
  clientId: string;
  clientEmail: string;
  limits: {
    ramMb: number;
    cpuPercent: number;
    diskMb: number;
    ioWeight: number;
    swapMb: number;
    oomDisabled: boolean;
  };
}): Promise<void> {
  await logAuditFinding({
    pteroServerId: params.pteroServerId,
    serverIdent: params.serverIdent,
    clientId: params.clientId,
    clientEmail: params.clientEmail,
    ruleCode: "STRICT_MONITORING_ACTIVE",
    severity: "low",
    actionTaken: "logged",
    evidence: {
      mode: "strict",
      ramMb: params.limits.ramMb,
      cpuPercent: params.limits.cpuPercent,
      diskMb: params.limits.diskMb,
      ioWeight: params.limits.ioWeight,
      swapMb: params.limits.swapMb,
      oomDisabled: params.limits.oomDisabled,
    },
  });
}

/** Pure rule detector for a single server (used by live scanner + unit tests). */
export function evaluateServerStaticAbuse(params: {
  isFreePoolServer: boolean;
  isOrphanFreeServer?: boolean | undefined;
  ownerIsBanned?: boolean | undefined;
  ownerIsAdmin?: boolean | undefined;
  allowedEggIds: Set<number>;
  eggId: number | null;
  eggName: string | null;
  startup: string | null;
  rootFileNames: string[];
  policy: Pick<PteroSecurityPolicy, "blockDisallowedEggs" | "detectMinerSignatures"> & {
    detectGhostRunners?: boolean | undefined;
  };
}): Array<{ ruleCode: string; severity: "low" | "medium" | "high" | "critical"; evidence: Record<string, unknown> }> {
  const hits: Array<{ ruleCode: string; severity: "low" | "medium" | "high" | "critical"; evidence: Record<string, unknown> }> = [];
  const checkGhost = params.policy.detectGhostRunners !== false;

  // Explicitly banned client accounts are still enforced as GHOST_RUNNER
  if (checkGhost && params.ownerIsBanned) {
    hits.push({
      ruleCode: "GHOST_RUNNER",
      severity: "critical",
      evidence: {
        reason: "Server owned by an explicitly banned client account",
        ownerIsBanned: true,
      },
    });
  }

  // Manually created / unlinked servers (!sub) are NEVER flagged as GHOST_RUNNER or auto-enforced.
  // Skip admin-owned servers completely; otherwise record an informational low-severity notice only.
  if (params.isOrphanFreeServer && !params.ownerIsAdmin && !params.ownerIsBanned) {
    hits.push({
      ruleCode: "UNLINKED_MANUAL_SERVER",
      severity: "low",
      evidence: {
        reason: "Manually created or unlinked panel server without a matching subscription record (informational only; never auto-enforced)",
        isOrphanFreeServer: true,
      },
    });
  }

  if (params.policy.blockDisallowedEggs && params.isFreePoolServer && !params.isOrphanFreeServer) {
    if (params.eggName && isHardBlockedFreeEggName(params.eggName)) {
      hits.push({
        ruleCode: "BLOCKED_EGG",
        severity: "critical",
        evidence: { reason: "Hard-blocked egg on free tier", eggId: params.eggId, eggName: params.eggName },
      });
    } else if (params.allowedEggIds.size > 0 && params.eggId && !params.allowedEggIds.has(params.eggId)) {
      hits.push({
        ruleCode: "BLOCKED_EGG",
        severity: "critical",
        evidence: { reason: "Egg not in free plan allowlist", eggId: params.eggId, eggName: params.eggName },
      });
    }

    if (params.startup) {
      const matchedStartup = SUSPICIOUS_STARTUP_PATTERNS.find((rx) => rx.test(params.startup!));
      if (matchedStartup) {
        hits.push({
          ruleCode: "BLOCKED_EGG",
          severity: "critical",
          evidence: { reason: "Suspicious startup command pattern", pattern: matchedStartup.source },
        });
      }
    }
  }

  if (checkGhost && params.startup) {
    const matchedGhostStartup = GHOST_RUNNER_STARTUP_PATTERNS.find((rx) => rx.test(params.startup!));
    if (matchedGhostStartup) {
      hits.push({
        ruleCode: "GHOST_RUNNER",
        severity: "critical",
        evidence: {
          reason: "Ghost runner / detached persistence startup detected",
          pattern: matchedGhostStartup.source,
        },
      });
    }
  }

  if (checkGhost && params.rootFileNames.length > 0) {
    const matchedGhostFiles = params.rootFileNames.filter((fname) =>
      GHOST_RUNNER_FILE_PATTERNS.some((rx) => rx.test(fname)),
    );
    if (matchedGhostFiles.length > 0) {
      hits.push({
        ruleCode: "GHOST_RUNNER",
        severity: "critical",
        evidence: {
          reason: "Ghost runner / stealth persistence files detected",
          matchedFiles: matchedGhostFiles.slice(0, 10),
        },
      });
    }
  }

  if (params.policy.detectMinerSignatures && params.rootFileNames.length > 0) {
    const matchedFiles = params.rootFileNames.filter((fname) =>
      SUSPICIOUS_FILE_PATTERNS.some((rx) => rx.test(fname)),
    );
    if (matchedFiles.length > 0) {
      hits.push({
        ruleCode: "MINER_SIGNATURE",
        severity: "critical",
        evidence: { matchedFiles: matchedFiles.slice(0, 10) },
      });
    }
  }

  // Catch miner/DDoS/tunnel/scanner startup commands even on non-free-pool servers
  if (
    params.policy.detectMinerSignatures &&
    params.startup &&
    !hits.some((h) => h.ruleCode === "BLOCKED_EGG" || h.ruleCode === "MINER_SIGNATURE")
  ) {
    const matchedStartup = SUSPICIOUS_STARTUP_PATTERNS.find((rx) => rx.test(params.startup!));
    if (matchedStartup) {
      hits.push({
        ruleCode: "MINER_SIGNATURE",
        severity: "critical",
        evidence: { reason: "Abusive startup command signature detected", pattern: matchedStartup.source },
      });
    }
  }

  return hits;
}

export interface AuditScanSummary {
  ok: true;
  dryRun: boolean;
  scannedServers: number;
  findingsCount: number;
  actionsTaken: number;
  purgedCount: number;
  findings: Array<{
    pteroServerId: number | null;
    serverIdent: string | null;
    ruleCode: string;
    severity: string;
    actionTaken: string;
    evidence: Record<string, unknown>;
  }>;
  skippedReason?: string;
}

async function getConfiguredAdminEmails(): Promise<Set<string>> {
  const admins = new Set<string>();
  const rawLists = [
    env("SPARROWX_ADMIN_EMAIL"),
    env("SPARROWX_ADMIN_EMAILS"),
    env("SPARROWX_BOOTSTRAP_ADMIN_EMAILS"),
    env("SPARROWX_GAME_ADMIN_EMAILS"),
  ];
  for (const raw of rawLists) {
    if (!raw) continue;
    for (const part of raw.split(",")) {
      const clean = part.trim().toLowerCase();
      if (clean) admins.add(clean);
    }
  }
  for (const em of getBootstrapAdminEmails()) {
    const clean = em.trim().toLowerCase();
    if (clean) admins.add(clean);
  }
  const dbAdmins = await listAppointedAdminEmailsInDb().catch((): string[] => []);
  for (const em of dbAdmins) {
    const clean = em.trim().toLowerCase();
    if (clean) admins.add(clean);
  }
  return admins;
}

export async function runPteroSecurityAuditScan(options: {
  dryRun?: boolean;
  ignoreDisabled?: boolean;
} = {}): Promise<AuditScanSummary> {
  const dryRun = Boolean(options.dryRun);
  const policy = await getPteroSecurityPolicy();
  if (!policy.enabled && !options.ignoreDisabled) {
    return { ok: true, dryRun, scannedServers: 0, findingsCount: 0, actionsTaken: 0, purgedCount: 0, findings: [], skippedReason: "Policy disabled" };
  }
  const hasPaid = integrations().pterodactyl;
  const hasFree = integrations().freePterodactyl;
  if (!hasPaid && !hasFree) {
    return { ok: true, dryRun, scannedServers: 0, findingsCount: 0, actionsTaken: 0, purgedCount: 0, findings: [], skippedReason: "Pterodactyl API not configured" };
  }

  const paidTarget = ptero.getPaidPteroTarget();
  const freeTarget = ptero.getFreePteroTarget();
  const dedicatedFree = hasDedicatedFreePanel();

  type TaggedServer = ptero.PteroAuditServerSummary & { _target: ptero.PteroTarget; _isFreePanel: boolean };
  const [paidServersRaw, freeServersRaw, freeNodes, freePlans, adminEmails] = await Promise.all([
    hasPaid ? ptero.listAllServers(20, paidTarget) : Promise.resolve([]),
    dedicatedFree && hasFree ? ptero.listAllServers(20, freeTarget).catch(() => []) : Promise.resolve([]),
    listFreeHostingNodes(),
    listFreeHostingPlans(),
    getConfiguredAdminEmails(),
  ]);
  const servers: TaggedServer[] = [
    ...paidServersRaw.map((s) => ({ ...s, _target: paidTarget, _isFreePanel: false })),
    ...freeServersRaw.map((s) => ({ ...s, _target: freeTarget, _isFreePanel: true })),
  ];
  const freeNodeIds = new Set(freeNodes.map((n) => n.pteroNodeId));
  const allowedEggIds = new Set<number>();
  for (const p of freePlans) {
    for (const e of p.allowedEggs) allowedEggIds.add(e.eggId);
  }
  const whitelist = new Set(policy.whitelistedServerIds);

  const pool = await ensureSecurityPool();
  type SubAuditMeta = {
    subId: string;
    clientId: string;
    email: string | null;
    isFree: boolean;
    claimedIp: string | null;
    isBanned: boolean;
  };
  const paidSubByServerId = new Map<number, SubAuditMeta>();
  const freeSubByServerId = new Map<number, SubAuditMeta>();
  if (pool) {
    const subRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      client_id: string;
      email: string | null;
      is_free_tier: boolean;
      claimed_ip: string | null;
      is_banned: boolean;
    }>(
      `SELECT s.id, s.ptero_server_id, s.client_id, c.email,
              COALESCE(s.is_free_tier, FALSE) AS is_free_tier,
              s.claimed_ip,
              COALESCE(c.is_banned, FALSE) AS is_banned
         FROM public.subscriptions s
         JOIN public.clients c ON c.id = s.client_id
        WHERE s.status IN ('active', 'expired') AND s.ptero_server_id IS NOT NULL`,
    );
    for (const r of subRes.rows) {
      if (r.ptero_server_id) {
        const meta: SubAuditMeta = {
          subId: r.id,
          clientId: r.client_id,
          email: r.email,
          isFree: Boolean(r.is_free_tier),
          claimedIp: r.claimed_ip,
          isBanned: Boolean(r.is_banned),
        };
        if (dedicatedFree && meta.isFree) {
          freeSubByServerId.set(Number(r.ptero_server_id), meta);
        } else {
          paidSubByServerId.set(Number(r.ptero_server_id), meta);
        }
      }
    }
  }

  const findings: AuditScanSummary["findings"] = [];
  let actionsTaken = 0;
  let purgedCount = 0;

  // Check multi-account IP abuse across active free servers
  if (policy.blockMultiAccountIp && pool) {
    const ipRes = await pool.query<{ claimed_ip: string; cnt: string; emails: string[] }>(
      `SELECT s.claimed_ip, COUNT(DISTINCT s.client_id)::text AS cnt, ARRAY_AGG(DISTINCT COALESCE(c.email, s.client_id::text)) AS emails
         FROM public.subscriptions s
         JOIN public.clients c ON c.id = s.client_id
        WHERE s.is_free_tier = TRUE AND s.status = 'active' AND s.claimed_ip IS NOT NULL
        GROUP BY s.claimed_ip
       HAVING COUNT(DISTINCT s.client_id) > $1`,
      [policy.maxFreePerIp],
    );
    for (const row of ipRes.rows) {
      const f = {
        pteroServerId: null,
        serverIdent: null,
        ruleCode: "ALT_FARM_IP",
        severity: "high" as const,
        actionTaken: "logged",
        evidence: { ip: row.claimed_ip, distinctAccounts: Number(row.cnt), accounts: row.emails.slice(0, 10) },
      };
      findings.push(f);
      if (!dryRun) await logAuditFinding({ ...f, clientId: null, clientEmail: row.emails[0] ?? null });
    }
  }

  // Cross-check active free servers sharing device fingerprint, signed cookie, or canonical email alias
  if (policy.blockDeviceFingerprintAlts && pool) {
    const devAltRes = await pool
      .query<{ kind: string; sig: string; cnt: string; emails: string[] }>(
        `SELECT 'device_fp' AS kind, f.device_fp_hash AS sig, COUNT(DISTINCT s.client_id)::text AS cnt,
                ARRAY_AGG(DISTINCT COALESCE(c.email, s.client_id::text)) AS emails
           FROM public.client_security_fingerprints f
           JOIN public.subscriptions s ON s.client_id = f.client_id
           JOIN public.clients c ON c.id = f.client_id
          WHERE s.is_free_tier = TRUE AND s.status = 'active' AND f.device_fp_hash IS NOT NULL
          GROUP BY f.device_fp_hash
         HAVING COUNT(DISTINCT s.client_id) > 1
         UNION ALL
         SELECT 'device_cookie' AS kind, f.device_cookie_id AS sig, COUNT(DISTINCT s.client_id)::text AS cnt,
                ARRAY_AGG(DISTINCT COALESCE(c.email, s.client_id::text)) AS emails
           FROM public.client_security_fingerprints f
           JOIN public.subscriptions s ON s.client_id = f.client_id
           JOIN public.clients c ON c.id = f.client_id
          WHERE s.is_free_tier = TRUE AND s.status = 'active' AND f.device_cookie_id IS NOT NULL
          GROUP BY f.device_cookie_id
         HAVING COUNT(DISTINCT s.client_id) > 1
         UNION ALL
         SELECT 'canonical_email' AS kind, f.canonical_email AS sig, COUNT(DISTINCT s.client_id)::text AS cnt,
                ARRAY_AGG(DISTINCT COALESCE(c.email, s.client_id::text)) AS emails
           FROM public.client_security_fingerprints f
           JOIN public.subscriptions s ON s.client_id = f.client_id
           JOIN public.clients c ON c.id = f.client_id
          WHERE s.is_free_tier = TRUE AND s.status = 'active' AND f.canonical_email IS NOT NULL
          GROUP BY f.canonical_email
         HAVING COUNT(DISTINCT s.client_id) > 1`,
      )
      .catch(() => ({ rows: [] as Array<{ kind: string; sig: string; cnt: string; emails: string[] }> }));
    for (const row of devAltRes.rows) {
      const f = {
        pteroServerId: null,
        serverIdent: null,
        ruleCode: "ALT_DEVICE_MATCH",
        severity: "critical" as const,
        actionTaken: "logged",
        evidence: {
          signal: row.kind,
          signature: row.sig.slice(0, 12),
          distinctAccounts: Number(row.cnt),
          accounts: row.emails.slice(0, 10),
        },
      };
      findings.push(f);
      if (!dryRun) await logAuditFinding({ ...f, clientId: null, clientEmail: row.emails[0] ?? null });
    }
  }

  for (const srv of servers) {
    if (!srv._isFreePanel && whitelist.has(srv.id)) continue;

    const sub = srv._isFreePanel ? freeSubByServerId.get(srv.id) : paidSubByServerId.get(srv.id);
    const ownerEmailClean = (srv.ownerEmail ?? sub?.email ?? "").trim().toLowerCase();
    const ownerIsAdmin = Boolean(ownerEmailClean && adminEmails.has(ownerEmailClean));
    const isUnlinkedManualServer = !sub;
    const isFreePoolServer = Boolean(
      srv._isFreePanel || sub?.isFree || (srv.nodeId && freeNodeIds.has(srv.nodeId)),
    );
    const isOrphanFreeServer = Boolean(isFreePoolServer && !sub);
    const ownerIsBanned = Boolean(sub?.isBanned);
    const canReadClientFiles = srv._isFreePanel
      ? integrations().freePteroLiveUsage
      : integrations().pteroLiveUsage;

    // Skip already-suspended servers unless owned by an explicitly banned client
    if (srv.suspended && !ownerIsBanned) continue;

    let rootFileNames: string[] = [];
    if ((policy.detectMinerSignatures || policy.detectGhostRunners) && canReadClientFiles) {
      const scanDirs = policy.detectGhostRunners ? ["/", "/.config", "/.local"] : ["/"];
      const fileSets = await Promise.all(
        scanDirs.map((dir) => ptero.listServerFiles(srv.identifier, dir, srv._target).catch(() => null)),
      );
      const seen = new Set<string>();
      for (const list of fileSets) {
        if (!list) continue;
        for (const f of list) seen.add(f.name);
      }
      rootFileNames = Array.from(seen);
    }

    const staticHits = evaluateServerStaticAbuse({
      isFreePoolServer,
      isOrphanFreeServer,
      ownerIsBanned,
      ownerIsAdmin,
      allowedEggIds,
      eggId: srv.eggId,
      eggName: srv.eggName,
      startup: srv.startup,
      rootFileNames,
      policy,
    });

    // Strict free-tier resource cap drift check (no unlimited or over-cap free containers)
    if (isFreePoolServer && !isOrphanFreeServer) {
      const capViolation = evaluateFreeServerResourceCapViolation(srv.limits);
      if (capViolation) {
        staticHits.push({
          ruleCode: "RESOURCE_CAP_EXCEEDED",
          severity: "high",
          evidence: {
            reason: "Free-tier server exceeds strict resource ceiling",
            violations: capViolation.violations,
            limits: srv.limits,
          },
        });
      }
    }

    // Live resource check (CPU peg strikes, RAM ceiling abuse & disk saturation)
    if (canReadClientFiles && srv.limits.cpu > 0) {
      const live = await ptero.getClientServerResources(srv.identifier, srv._target).catch(() => null);
      if (live && live.state === "running") {
        const cpuLimit = srv.limits.cpu;
        const cpuPctOfLimit = (live.cpuAbsolute / cpuLimit) * 100;
        if (cpuPctOfLimit >= policy.cpuAbuseThresholdPct) {
          const strikeKey = `spx:sec:cpu_strikes:${srv.id}`;
          const strikes =
            (await incrRedisCounter(strikeKey, 3600)) ??
            ((memCpuStrikes.get(srv.id) ?? 0) + 1);
          memCpuStrikes.set(srv.id, strikes);
          if (strikes >= policy.cpuAbuseStrikes) {
            staticHits.push({
              ruleCode: "CPU_PEG",
              severity: "high",
              evidence: {
                cpuAbsolute: live.cpuAbsolute,
                cpuLimit,
                pctOfLimit: Math.round(cpuPctOfLimit),
                strikes,
              },
            });
          }
        } else {
          memCpuStrikes.delete(srv.id);
          void delRedisKey(`spx:sec:cpu_strikes:${srv.id}`);
        }

        if (srv.limits.memory > 0) {
          const memPct = (live.memoryMb / srv.limits.memory) * 100;
          if (memPct >= 95) {
            const ramStrikeKey = `spx:sec:ram_strikes:${srv.id}`;
            const ramStrikes =
              (await incrRedisCounter(ramStrikeKey, 3600)) ??
              ((memRamStrikes.get(srv.id) ?? 0) + 1);
            memRamStrikes.set(srv.id, ramStrikes);
            if (ramStrikes >= policy.cpuAbuseStrikes) {
              staticHits.push({
                ruleCode: "MEMORY_ABUSE",
                severity: "high",
                evidence: {
                  memoryMb: live.memoryMb,
                  memoryLimitMb: srv.limits.memory,
                  pct: Math.round(memPct),
                  strikes: ramStrikes,
                },
              });
            }
          } else {
            memRamStrikes.delete(srv.id);
            void delRedisKey(`spx:sec:ram_strikes:${srv.id}`);
          }
        }

        if (srv.limits.disk > 0) {
          const diskPct = (live.diskMb / srv.limits.disk) * 100;
          if (diskPct >= policy.diskAbuseThresholdPct) {
            staticHits.push({
              ruleCode: "DISK_ABUSE",
              severity: "medium",
              evidence: { diskMb: live.diskMb, diskLimitMb: srv.limits.disk, pct: Math.round(diskPct) },
            });
          }
        }
      }
    }

    if (staticHits.length === 0) continue;

    // Separate informational-only UNLINKED_MANUAL_SERVER findings from actionable abuse hits.
    // Manually created / unlinked servers (!sub) are NEVER auto-suspended or auto-deleted
    // unless they have a confirmed malicious payload (GHOST_RUNNER or MINER_SIGNATURE).
    const enforceableHits = staticHits.filter((h) => h.ruleCode !== "UNLINKED_MANUAL_SERVER");
    const confirmedMaliciousHits = enforceableHits.filter(
      (h) => h.ruleCode === "GHOST_RUNNER" || h.ruleCode === "MINER_SIGNATURE",
    );
    const activeEnforceableHits = isUnlinkedManualServer ? confirmedMaliciousHits : enforceableHits;

    const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    const sortedEnforceable = [...activeEnforceableHits].sort(
      (a, b) => (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0),
    );
    const hasEnforceableHit = sortedEnforceable.length > 0;
    const worst = sortedEnforceable[0] ?? staticHits[0]!;
    const hasGhostRunnerHit = activeEnforceableHits.some((h) => h.ruleCode === "GHOST_RUNNER");
    const shouldPurge =
      hasEnforceableHit &&
      (policy.enforcementMode === "auto_purge" ||
        (hasGhostRunnerHit && policy.autoPurgeGhostRunners));
    let actionTaken = "logged";
    let alreadyLoggedByPurge = false;

    if (!dryRun && hasEnforceableHit) {
      if (shouldPurge) {
        const purgeRes = await purgeSuspiciousServer({
          pteroServerId: srv.id,
          serverIdent: srv.identifier,
          subscriptionId: sub?.subId ?? null,
          clientId: sub?.clientId ?? null,
          clientEmail: sub?.email ?? srv.ownerEmail ?? null,
          ruleCode: hasGhostRunnerHit ? "GHOST_RUNNER" : worst.ruleCode,
          reason: String(
            (hasGhostRunnerHit ? activeEnforceableHits.find((h) => h.ruleCode === "GHOST_RUNNER")?.evidence.reason : worst.evidence.reason) ||
              `Auto-purged by Security Auditor (${worst.ruleCode})`,
          ),
          actor: "ptero-security-auditor",
          banOwner: Boolean(sub?.clientId),
          target: srv._target,
          isFreePool: isFreePoolServer,
        });
        actionTaken = purgeRes.actionTaken;
        actionsTaken++;
        purgedCount++;
        alreadyLoggedByPurge = true;
      } else if (policy.enforcementMode === "auto_suspend") {
        await ptero.suspendServer(srv.id, srv._target).catch(() => {});
        actionTaken = "suspended";
        actionsTaken++;
        if (pool && sub) {
          await pool.query(
            `UPDATE public.subscriptions SET status = 'expired', suspended_reason = $2 WHERE id = $1`,
            [sub.subId, `Auto-suspended by Security Auditor (${worst.ruleCode})`],
          );
        }
      } else if (policy.enforcementMode === "auto_ban") {
        await ptero.suspendServer(srv.id, srv._target).catch(() => {});
        actionTaken = "banned_and_suspended";
        actionsTaken++;
        if (sub?.clientId) {
          await banClientAccount({
            clientId: sub.clientId,
            reason: `Auto-banned by Ptero Security Auditor (${worst.ruleCode})`,
            suspendAllServers: true,
            actor: "ptero-security-auditor",
          }).catch(() => {});
        }
      }
    }

    for (const hit of staticHits) {
      const hitActionTaken =
        hit.ruleCode === "UNLINKED_MANUAL_SERVER"
          ? dryRun
            ? "dry_run:logged"
            : "logged"
          : dryRun
            ? `dry_run:${hasEnforceableHit ? (shouldPurge ? "auto_purge" : policy.enforcementMode) : "logged"}`
            : actionTaken;
      const rec = {
        pteroServerId: srv.id,
        serverIdent: srv.identifier,
        ruleCode: hit.ruleCode,
        severity: hit.severity,
        actionTaken: hitActionTaken,
        evidence: { ...hit.evidence, serverName: srv.name, nodeId: srv.nodeId },
      };
      findings.push(rec);
      if (!dryRun && !(alreadyLoggedByPurge && hit.ruleCode === (hasGhostRunnerHit ? "GHOST_RUNNER" : worst.ruleCode))) {
        await logAuditFinding({
          ...rec,
          clientId: sub?.clientId ?? null,
          clientEmail: sub?.email ?? srv.ownerEmail ?? null,
        });
      }
    }
  }

  return {
    ok: true,
    dryRun,
    scannedServers: servers.length,
    findingsCount: findings.length,
    actionsTaken,
    purgedCount,
    findings,
  };
}
