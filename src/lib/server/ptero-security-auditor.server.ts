/**
 * SparrowX Pterodactyl Real-Time Security Audit & Auto-Ban Engine
 * Inspects live Panel servers against configurable abuse rules:
 * - BLOCKED_EGG: disallowed egg or dangerous startup script on Free Pool nodes
 * - MINER_SIGNATURE: known crypto-miner, tunnel, or DDoS binary names in root files
 * - CPU_PEG / DISK_ABUSE: sustained CPU saturation (with strike counter) or disk ceiling abuse
 * - ALT_FARM_IP: multi-account free-tier farming from the same IP
 * Executes Master Admin policy: `audit_only` | `auto_suspend` | `auto_ban`.
 */
import * as ptero from "./ptero.server";
import { integrations } from "./config.server";
import {
  getFreeHostingPgPool,
  isHardBlockedFreeEggName,
  listFreeHostingNodes,
  listFreeHostingPlans,
} from "./free-hosting.server";
import { delRedisKey, incrRedisCounter } from "./redis-rate-limit.server";

export type EnforcementMode = "audit_only" | "auto_suspend" | "auto_ban";

export interface PteroSecurityPolicy {
  enabled: boolean;
  scanIntervalMinutes: number;
  enforcementMode: EnforcementMode;
  cpuAbuseThresholdPct: number;
  cpuAbuseStrikes: number;
  diskAbuseThresholdPct: number;
  blockDisallowedEggs: boolean;
  detectMinerSignatures: boolean;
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
  /\bxmrig\b/i,
  /\bminerd\b/i,
  /\bcpuminer\b/i,
  /\bt-?rex\b/i,
  /\bgminer\b/i,
  /\blolminer\b/i,
  /\bnbminer\b/i,
  /\bphoenixminer\b/i,
  /\bfrpc\b/i,
  /\bngrok\b/i,
  /\bchisel\b/i,
  /\bgost\b/i,
  /\bmasscan\b/i,
  /\bzmap\b/i,
  /\bhping3\b/i,
  /\bmhddos\b/i,
  /\bslowloris\b/i,
];

export const SUSPICIOUS_STARTUP_PATTERNS = [
  /stratum\+tcp/i,
  /curl\s+[^|]+\|\s*(ba)?sh/i,
  /wget\s+[^|]+\|\s*(ba)?sh/i,
  /\bxmrig\b/i,
  /\bngrok\b/i,
  /\bfrpc\b/i,
  /\bmasscan\b/i,
  /\bhping3\b/i,
  /\bchisel\b/i,
];

export const DEFAULT_SECURITY_POLICY: PteroSecurityPolicy = {
  enabled: true,
  scanIntervalMinutes: 5,
  enforcementMode: "auto_suspend",
  cpuAbuseThresholdPct: 95,
  cpuAbuseStrikes: 3,
  diskAbuseThresholdPct: 98,
  blockDisallowedEggs: true,
  detectMinerSignatures: true,
  blockMultiAccountIp: true,
  maxFreePerIp: 1,
  whitelistedServerIds: [],
  updatedAt: new Date(0).toISOString(),
};

const memCpuStrikes = new Map<number, number>();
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
          block_multi_account_ip    BOOLEAN NOT NULL DEFAULT TRUE,
          max_free_per_ip           INTEGER NOT NULL DEFAULT 1,
          whitelisted_server_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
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
      patch.enforcementMode && ["audit_only", "auto_suspend", "auto_ban"].includes(patch.enforcementMode)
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
       block_multi_account_ip, max_free_per_ip, whitelisted_server_ids, updated_at
     ) VALUES ('default',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       scan_interval_minutes = EXCLUDED.scan_interval_minutes,
       enforcement_mode = EXCLUDED.enforcement_mode,
       cpu_abuse_threshold_pct = EXCLUDED.cpu_abuse_threshold_pct,
       cpu_abuse_strikes = EXCLUDED.cpu_abuse_strikes,
       disk_abuse_threshold_pct = EXCLUDED.disk_abuse_threshold_pct,
       block_disallowed_eggs = EXCLUDED.block_disallowed_eggs,
       detect_miner_signatures = EXCLUDED.detect_miner_signatures,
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
  void import("./discord-webhook.server")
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
    const subs = await pool.query<{ id: string; ptero_server_id: number | null }>(
      `SELECT id, ptero_server_id FROM public.subscriptions
        WHERE client_id = $1 AND status = 'active'`,
      [client.id],
    );
    for (const s of subs.rows) {
      if (s.ptero_server_id && integrations().pterodactyl) {
        await ptero.suspendServer(s.ptero_server_id).catch(() => {});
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

export async function unbanClientAccount(params: {
  clientId: string;
  unsuspendServers?: boolean;
  actor: string;
}): Promise<{ ok: true; restoredCount: number }> {
  const pool = await ensureSecurityPool();
  if (!pool) throw new Error("PostgreSQL is unavailable.");
  await pool.query(
    `UPDATE public.clients SET is_banned = FALSE, ban_reason = NULL, banned_at = NULL WHERE id = $1`,
    [params.clientId],
  );
  let restoredCount = 0;
  if (params.unsuspendServers) {
    const subs = await pool.query<{ id: string; ptero_server_id: number | null }>(
      `SELECT id, ptero_server_id FROM public.subscriptions
        WHERE client_id = $1 AND status = 'expired' AND suspended_reason LIKE 'Account banned%'`,
      [params.clientId],
    );
    for (const s of subs.rows) {
      if (s.ptero_server_id && integrations().pterodactyl) {
        await ptero.unsuspendServer(s.ptero_server_id).catch(() => {});
      }
      await pool.query(
        `UPDATE public.subscriptions SET status = 'active', suspended_reason = NULL WHERE id = $1`,
        [s.id],
      );
      restoredCount++;
    }
  }
  return { ok: true, restoredCount };
}

/** Pure rule detector for a single server (used by live scanner + unit tests). */
export function evaluateServerStaticAbuse(params: {
  isFreePoolServer: boolean;
  allowedEggIds: Set<number>;
  eggId: number | null;
  eggName: string | null;
  startup: string | null;
  rootFileNames: string[];
  policy: Pick<PteroSecurityPolicy, "blockDisallowedEggs" | "detectMinerSignatures">;
}): Array<{ ruleCode: string; severity: "medium" | "high" | "critical"; evidence: Record<string, unknown> }> {
  const hits: Array<{ ruleCode: string; severity: "medium" | "high" | "critical"; evidence: Record<string, unknown> }> = [];

  if (params.policy.blockDisallowedEggs && params.isFreePoolServer) {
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

  return hits;
}

export interface AuditScanSummary {
  ok: true;
  dryRun: boolean;
  scannedServers: number;
  findingsCount: number;
  actionsTaken: number;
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

export async function runPteroSecurityAuditScan(options: {
  dryRun?: boolean;
  ignoreDisabled?: boolean;
} = {}): Promise<AuditScanSummary> {
  const dryRun = Boolean(options.dryRun);
  const policy = await getPteroSecurityPolicy();
  if (!policy.enabled && !options.ignoreDisabled) {
    return { ok: true, dryRun, scannedServers: 0, findingsCount: 0, actionsTaken: 0, findings: [], skippedReason: "Policy disabled" };
  }
  if (!integrations().pterodactyl) {
    return { ok: true, dryRun, scannedServers: 0, findingsCount: 0, actionsTaken: 0, findings: [], skippedReason: "Pterodactyl API not configured" };
  }

  const [servers, freeNodes, freePlans] = await Promise.all([
    ptero.listAllServers(),
    listFreeHostingNodes(),
    listFreeHostingPlans(),
  ]);
  const freeNodeIds = new Set(freeNodes.map((n) => n.pteroNodeId));
  const allowedEggIds = new Set<number>();
  for (const p of freePlans) {
    for (const e of p.allowedEggs) allowedEggIds.add(e.eggId);
  }
  const whitelist = new Set(policy.whitelistedServerIds);

  const pool = await ensureSecurityPool();
  const subByServerId = new Map<number, { subId: string; clientId: string; email: string | null; isFree: boolean; claimedIp: string | null }>();
  if (pool) {
    const subRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      client_id: string;
      email: string | null;
      is_free_tier: boolean;
      claimed_ip: string | null;
    }>(
      `SELECT s.id, s.ptero_server_id, s.client_id, c.email, COALESCE(s.is_free_tier, FALSE) AS is_free_tier, s.claimed_ip
         FROM public.subscriptions s
         JOIN public.clients c ON c.id = s.client_id
        WHERE s.status IN ('active', 'expired') AND s.ptero_server_id IS NOT NULL`,
    );
    for (const r of subRes.rows) {
      if (r.ptero_server_id) {
        subByServerId.set(Number(r.ptero_server_id), {
          subId: r.id,
          clientId: r.client_id,
          email: r.email,
          isFree: r.is_free_tier,
          claimedIp: r.claimed_ip,
        });
      }
    }
  }

  const findings: AuditScanSummary["findings"] = [];
  let actionsTaken = 0;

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

  for (const srv of servers) {
    if (srv.suspended || whitelist.has(srv.id)) continue;

    const sub = subByServerId.get(srv.id);
    const isFreePoolServer = Boolean(sub?.isFree || (srv.nodeId && freeNodeIds.has(srv.nodeId)));

    let rootFileNames: string[] = [];
    if (policy.detectMinerSignatures && integrations().pteroLiveUsage) {
      const files = await ptero.listServerFiles(srv.identifier, "/").catch(() => null);
      if (files) rootFileNames = files.map((f) => f.name);
    }

    const staticHits = evaluateServerStaticAbuse({
      isFreePoolServer,
      allowedEggIds,
      eggId: srv.eggId,
      eggName: srv.eggName,
      startup: srv.startup,
      rootFileNames,
      policy,
    });

    // Live resource check (CPU peg strikes & disk saturation)
    if (integrations().pteroLiveUsage && srv.limits.cpu > 0) {
      const live = await ptero.getClientServerResources(srv.identifier).catch(() => null);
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

    // Take the highest-severity hit for enforcement
    const worst = staticHits[0]!;
    let actionTaken = "logged";

    if (!dryRun) {
      if (policy.enforcementMode === "auto_suspend") {
        await ptero.suspendServer(srv.id).catch(() => {});
        actionTaken = "suspended";
        actionsTaken++;
        if (pool && sub) {
          await pool.query(
            `UPDATE public.subscriptions SET status = 'expired', suspended_reason = $2 WHERE id = $1`,
            [sub.subId, `Auto-suspended by Security Auditor (${worst.ruleCode})`],
          );
        }
      } else if (policy.enforcementMode === "auto_ban") {
        await ptero.suspendServer(srv.id).catch(() => {});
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
      const rec = {
        pteroServerId: srv.id,
        serverIdent: srv.identifier,
        ruleCode: hit.ruleCode,
        severity: hit.severity,
        actionTaken: dryRun ? `dry_run:${policy.enforcementMode}` : actionTaken,
        evidence: { ...hit.evidence, serverName: srv.name, nodeId: srv.nodeId },
      };
      findings.push(rec);
      if (!dryRun) {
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
    findings,
  };
}
