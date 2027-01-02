/**
 * SparrowX Controlled Free Hosting Engine (Discord Bot & Minecraft Only)
 * - 100% live-configurable via Master Admin UI (`free_hosting_config`, `free_hosting_nodes`, `free_hosting_plans`)
 * - Strict backend egg allowlist + defense-in-depth blocklist (Discord bots & lightweight Minecraft only; never FiveM, modded MC, Rust, ARK, Palworld, CS2, or bare OS shells)
 * - Atomic PostgreSQL advisory-lock provisioning (prevents double-click 1-per-user & slot-cap race conditions)
 * - 5-day renewal loop, Discord OAuth + guild membership check, and hourly suspend/delete lifecycle sweep
 */
import crypto from "node:crypto";
import pg from "pg";
import {
  env,
  freePanelConfig,
  freePanelUrl,
  hasDedicatedFreePanel,
  integrations,
} from "@/services/platform/server/config.server";
import { isEmailVerifiedInDb } from "@/services/auth/server/email-verification.server";
import * as ptero from "@/services/game/server/ptero.server";
import * as db from "@/services/database/server/db.server";
import { decryptText, encryptText, generatePassword, sanitizeUsername } from "@/services/platform/server/crypto.server";
import type { MasterSsoClaims } from "@/services/auth/server/master-sso.server";

const { Pool } = pg;

export const HARD_BLOCKED_FREE_EGG_REGEX =
  /\b(fivem|txadmin|redm|alt:?v|forge|fabric|neoforge|modpack|curseforge|ftb|rust|ark|palworld|cs2|csgo|counter-strike|valheim|garry'?s?\s*mod|insurgency|team\s*fortress|teamspeak|mumble|terraria|open\.?mp|sa-?mp|bash|ubuntu|debian|alpine)\b/i;

/** Hard server-side ceilings for any free-tier server regardless of request body or DB drift. */
export const HARD_FREE_TIER_RESOURCE_CAPS = {
  maxRamMb: 2048,
  maxCpuPercent: 100,
  maxDiskMb: 5120,
  maxDatabases: 1,
  maxBackups: 0,
  maxAllocations: 1,
  maxIoWeight: 200,
  swapMb: 0,
  oomDisabled: false,
} as const;

/** Strict allowlist for user-supplied free server names (no shell metacharacters or control bytes). */
export const FREE_SERVER_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,47}$/;
export const SHELL_METACHAR_REGEX = /[;&|`$<>\\'"\r\n\0{}()[\]*?!~]/;

/** Environment keys that must never be overridden on free-tier containers. */
export const BLOCKED_FREE_ENV_KEYS = new Set<string>([
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "PATH",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
  "IFS",
  "NODE_OPTIONS",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "PYTHONSTARTUP",
  "PYTHONPATH",
  "STARTUP",
  "DOCKER_IMAGE",
  "P_SERVER_UUID",
]);

export const DANGEROUS_ENV_VALUE_REGEX = /[\r\n\0]|[;&|`]|[$][(]/;

export function validateFreeServerName(
  raw: string,
): { ok: true; name: string } | { ok: false; code: "INVALID_SERVER_NAME"; error: string } {
  const trimmed = String(raw ?? "").trim();
  if (trimmed.length < 2 || trimmed.length > 48) {
    return {
      ok: false,
      code: "INVALID_SERVER_NAME",
      error: "Server name must be between 2 and 48 characters.",
    };
  }
  if (SHELL_METACHAR_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_SERVER_NAME",
      error: "Server name contains disallowed special characters.",
    };
  }
  if (!FREE_SERVER_NAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_SERVER_NAME",
      error: "Server name may only contain letters, numbers, spaces, hyphens, underscores, and dots.",
    };
  }
  return { ok: true, name: trimmed };
}

export function enforceHardFreeTierResourceCaps(
  plan: Pick<
    FreeHostingPlan,
    "ramMb" | "cpuPercent" | "diskMb" | "ioWeight" | "databasesLimit" | "backupsLimit" | "allocationsLimit"
  >,
) {
  return {
    ramMb: Math.max(128, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxRamMb, Math.floor(plan.ramMb))),
    cpuPercent: Math.max(25, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxCpuPercent, Math.floor(plan.cpuPercent))),
    diskMb: Math.max(512, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxDiskMb, Math.floor(plan.diskMb))),
    ioWeight: Math.max(10, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxIoWeight, Math.floor(plan.ioWeight))),
    databases: Math.max(0, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxDatabases, Math.floor(plan.databasesLimit))),
    backups: Math.max(0, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxBackups, Math.floor(plan.backupsLimit))),
    allocations: Math.max(1, Math.min(HARD_FREE_TIER_RESOURCE_CAPS.maxAllocations, Math.floor(plan.allocationsLimit))),
    swapMb: HARD_FREE_TIER_RESOURCE_CAPS.swapMb,
    oomDisabled: HARD_FREE_TIER_RESOURCE_CAPS.oomDisabled,
  };
}

export function isValidFreeServerIdentifier(serverId: string): boolean {
  const clean = String(serverId || "").trim();
  return (
    /^\d{1,12}$/.test(clean) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)
  );
}

/** Defense-in-depth IDOR ownership check before reading or mutating a free server record. */
export function assertFreeServerOwnership(
  server: Pick<FreeServerRecord, "clientId" | "clientEmail">,
  owner: { clientId: string; email?: string | null | undefined },
): boolean {
  if (!server.clientId || !owner.clientId || server.clientId !== owner.clientId) {
    return false;
  }
  if (
    server.clientEmail &&
    owner.email &&
    server.clientEmail.trim().toLowerCase() !== owner.email.trim().toLowerCase()
  ) {
    return false;
  }
  return true;
}

// Per-user & per-IP in-flight provisioning lock to prevent concurrent double-provisioning races
const PROVISION_LOCK_TTL_MS = 60_000;
const inFlightUserLocks = new Map<string, number>();
const inFlightIpLocks = new Map<string, number>();

function normalizeLockIp(ip: string | null | undefined): string | null {
  const clean = (ip || "").trim().replace(/^::ffff:/i, "");
  if (!clean || clean === "127.0.0.1" || clean === "::1" || clean === "unknown") return null;
  return clean;
}

export function acquireProvisionInFlightLock(
  userKey: string,
  ip?: string | null,
  nowMs = Date.now(),
):
  | { acquired: true; release: () => void }
  | { acquired: false; code: "PROVISION_IN_PROGRESS"; scope: "user" | "ip" } {
  const cleanUser = userKey.trim().toLowerCase();
  const cleanIp = normalizeLockIp(ip);

  // Purge stale entries if any previous holder crashed unexpectedly
  const userExp = inFlightUserLocks.get(cleanUser);
  if (userExp !== undefined && userExp > nowMs) {
    return { acquired: false, code: "PROVISION_IN_PROGRESS", scope: "user" };
  }
  if (cleanIp) {
    const ipExp = inFlightIpLocks.get(cleanIp);
    if (ipExp !== undefined && ipExp > nowMs) {
      return { acquired: false, code: "PROVISION_IN_PROGRESS", scope: "ip" };
    }
  }

  const expiresAt = nowMs + PROVISION_LOCK_TTL_MS;
  inFlightUserLocks.set(cleanUser, expiresAt);
  if (cleanIp) inFlightIpLocks.set(cleanIp, expiresAt);

  let released = false;
  return {
    acquired: true,
    release: () => {
      if (released) return;
      released = true;
      if (inFlightUserLocks.get(cleanUser) === expiresAt) {
        inFlightUserLocks.delete(cleanUser);
      }
      if (cleanIp && inFlightIpLocks.get(cleanIp) === expiresAt) {
        inFlightIpLocks.delete(cleanIp);
      }
    },
  };
}

export interface AllowedFreeEgg {
  nestId: number;
  eggId: number;
  label: string;
}

export interface FreeHostingConfig {
  enabled: boolean;
  batchLabel: string;
  globalSlotCap: number;
  renewalDays: number;
  graceDeleteDays: number;
  idleSleepMinutes: number;
  loginInactivityHours: number;
  inactivityDeleteDays: number;
  autoHibernateEmpty: boolean;
  hibernateAllServers: boolean;
  requireVerifiedEmail: boolean;
  requireDiscordOauth: boolean;
  requireDiscordGuild: boolean;
  discordLeaveGraceHours: number;
  discordGuildId: string;
  discordInviteUrl: string;
  motdBranding: string;
  upgradeBannerText: string;
  updatedAt: string;
}

export interface FreeHostingNode {
  pteroNodeId: number;
  pteroLocationId: number;
  name: string;
  fqdn: string;
  publicAlias: string;
  enabled: boolean;
  maxSlots: number;
  priority: number;
  updatedAt: string;
}

export interface FreeHostingPlan {
  id: string;
  name: string;
  enabled: boolean;
  ramMb: number;
  cpuPercent: number;
  diskMb: number;
  databasesLimit: number;
  backupsLimit: number;
  allocationsLimit: number;
  ioWeight: number;
  slotCap: number;
  allowedEggs: AllowedFreeEgg[];
  startupEnv: Record<string, string>;
  sortOrder: number;
  updatedAt: string;
}

export interface FreeServerRecord {
  subscriptionId: string;
  clientId: string;
  clientEmail: string | null;
  discordOauthId: string | null;
  discordUsername: string | null;
  pteroServerId: number | null;
  freePlanId: string;
  planName: string;
  pteroNodeId: number | null;
  pteroEggId: number | null;
  status: "active" | "expired" | "cancelled";
  expiresAt: string;
  graceDeleteAt: string | null;
  discordLeftAt: string | null;
  suspendedReason: string | null;
  claimedIp: string | null;
  lastUserLoginAt: string | null;
  idleEmptySince: string | null;
  hibernatedAt: string | null;
  hibernateReason: string | null;
  createdAt: string;
}

export const DEFAULT_FREE_CONFIG: FreeHostingConfig = {
  enabled: true,
  batchLabel: "Batch #1",
  globalSlotCap: 60,
  renewalDays: 5,
  graceDeleteDays: 5,
  idleSleepMinutes: 20,
  loginInactivityHours: 12,
  inactivityDeleteDays: 3,
  autoHibernateEmpty: true,
  hibernateAllServers: true,
  requireVerifiedEmail: true,
  requireDiscordOauth: true,
  requireDiscordGuild: true,
  discordLeaveGraceHours: 24,
  discordGuildId: "",
  discordInviteUrl: "https://discord.gg/JutnArETVD",
  motdBranding: "Powered by SparrowX.net",
  upgradeBannerText:
    "Want Modpacks, Backups, Zero-Lag NVMe & Mumbai, India nodes? Upgrade with Sparrow Coins or 50% OFF.",
  updatedAt: new Date(0).toISOString(),
};

export const DEFAULT_FREE_PLANS: FreeHostingPlan[] = [
  {
    id: "free-discord-bot",
    name: "Free Discord Bot",
    enabled: true,
    ramMb: 512,
    cpuPercent: 75,
    diskMb: 3072,
    databasesLimit: 1,
    backupsLimit: 0,
    allocationsLimit: 1,
    ioWeight: 100,
    slotCap: 30,
    allowedEggs: [],
    startupEnv: {},
    sortOrder: 1,
    updatedAt: new Date(0).toISOString(),
  },
  {
    id: "free-papermc",
    name: "Free Minecraft",
    enabled: true,
    ramMb: 2048,
    cpuPercent: 100,
    diskMb: 5120,
    databasesLimit: 0,
    backupsLimit: 0,
    allocationsLimit: 1,
    ioWeight: 100,
    slotCap: 30,
    allowedEggs: [],
    startupEnv: {
      VIEW_DISTANCE: "6",
      SIMULATION_DISTANCE: "4",
      MAX_PLAYERS: "8",
      SERVER_MOTD: "Powered by SparrowX.net",
      MOTD: "Powered by SparrowX.net",
    },
    sortOrder: 2,
    updatedAt: new Date(0).toISOString(),
  },
];

// Dedicated lightweight pool sharing env configuration
let freePool: pg.Pool | null = null;
let freeSchemaReady = false;

export function getFreeHostingPgPool(): pg.Pool | null {
  const connStr = env("DATABASE_URL");
  const host = env("POSTGRES_HOST") || env("PGHOST");
  const pass = env("POSTGRES_PASSWORD") || env("PGPASSWORD");
  if (!connStr && !host && !pass) return null;

  if (!freePool) {
    freePool = connStr
      ? new Pool({ connectionString: connStr, max: 6, connectionTimeoutMillis: 3000 })
      : new Pool({
          host: host || (process.env.NODE_ENV === "production" ? "postgres" : "127.0.0.1"),
          port: Number(env("POSTGRES_PORT") || env("PGPORT") || 5432),
          user: env("POSTGRES_USER") || env("PGUSER") || "sparrowx",
          password: pass || "",
          database: env("POSTGRES_DB") || env("PGDATABASE") || "sparrowx_db",
          max: 6,
          connectionTimeoutMillis: 3000,
        });
  }
  return freePool;
}

const FREE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS public.free_hosting_config (
  id                         TEXT PRIMARY KEY DEFAULT 'default',
  enabled                    BOOLEAN NOT NULL DEFAULT TRUE,
  batch_label                TEXT NOT NULL DEFAULT 'Batch #1',
  global_slot_cap            INTEGER NOT NULL DEFAULT 60,
  renewal_days               INTEGER NOT NULL DEFAULT 5,
  grace_delete_days          INTEGER NOT NULL DEFAULT 5,
  idle_sleep_minutes         INTEGER NOT NULL DEFAULT 20,
  login_inactivity_hours     INTEGER NOT NULL DEFAULT 12,
  inactivity_delete_days     INTEGER NOT NULL DEFAULT 3,
  auto_hibernate_empty       BOOLEAN NOT NULL DEFAULT TRUE,
  hibernate_all_servers      BOOLEAN NOT NULL DEFAULT TRUE,
  require_verified_email     BOOLEAN NOT NULL DEFAULT TRUE,
  require_discord_oauth      BOOLEAN NOT NULL DEFAULT TRUE,
  require_discord_guild      BOOLEAN NOT NULL DEFAULT TRUE,
  discord_leave_grace_hours  INTEGER NOT NULL DEFAULT 24,
  discord_guild_id           TEXT,
  discord_invite_url         TEXT,
  motd_branding              TEXT NOT NULL DEFAULT 'Powered by SparrowX.net',
  upgrade_banner_text        TEXT NOT NULL DEFAULT 'Want Modpacks, Backups, Zero-Lag NVMe & Mumbai, India nodes? Upgrade with Sparrow Coins or 50% OFF.',
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.free_hosting_nodes (
  ptero_node_id      INTEGER PRIMARY KEY,
  ptero_location_id  INTEGER NOT NULL,
  name               TEXT NOT NULL,
  fqdn               TEXT,
  public_alias       TEXT,
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  max_slots          INTEGER NOT NULL DEFAULT 60,
  priority           INTEGER NOT NULL DEFAULT 10,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.free_hosting_plans (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  ram_mb             INTEGER NOT NULL,
  cpu_percent        INTEGER NOT NULL,
  disk_mb            INTEGER NOT NULL,
  databases_limit    INTEGER NOT NULL DEFAULT 0,
  backups_limit      INTEGER NOT NULL DEFAULT 0,
  allocations_limit  INTEGER NOT NULL DEFAULT 1,
  io_weight          INTEGER NOT NULL DEFAULT 100,
  slot_cap           INTEGER NOT NULL,
  allowed_egg_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
  startup_env        JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.free_hosting_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.free_hosting_config ADD COLUMN IF NOT EXISTS login_inactivity_hours INTEGER NOT NULL DEFAULT 12;
ALTER TABLE public.free_hosting_config ADD COLUMN IF NOT EXISTS inactivity_delete_days INTEGER NOT NULL DEFAULT 3;
ALTER TABLE public.free_hosting_config ADD COLUMN IF NOT EXISTS auto_hibernate_empty BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.free_hosting_config ADD COLUMN IF NOT EXISTS hibernate_all_servers BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS last_user_login_at TIMESTAMPTZ;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS idle_empty_since TIMESTAMPTZ;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS hibernated_at TIMESTAMPTZ;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS hibernate_reason TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS free_ptero_user_id INTEGER;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS free_ptero_username TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS free_ptero_password_enc TEXT;
INSERT INTO public.free_hosting_nodes (ptero_node_id, ptero_location_id, name, fqdn, public_alias, enabled, max_slots, priority)
VALUES (1, 1, 'free.node SG', 'free.node.sparrowx.net', NULL, TRUE, 60, 10)
ON CONFLICT (ptero_node_id) DO NOTHING;
INSERT INTO public.free_hosting_plans (id, name, enabled, ram_mb, cpu_percent, disk_mb, databases_limit, backups_limit, allocations_limit, io_weight, slot_cap, allowed_egg_ids, startup_env, sort_order)
VALUES
  ('free-discord-bot', 'Free Discord Bot', TRUE, 512, 75, 3072, 1, 0, 1, 100, 30, '[]'::jsonb, '{}'::jsonb, 1),
  ('free-papermc', 'Free Minecraft', TRUE, 2048, 100, 5120, 0, 0, 1, 100, 30, '[{"nestId":1,"eggId":4,"label":"Paper"}]'::jsonb, '{"VIEW_DISTANCE":"6","SIMULATION_DISTANCE":"4","MAX_PLAYERS":"8","SERVER_MOTD":"Powered by SparrowX.net","MOTD":"Powered by SparrowX.net"}'::jsonb, 2)
ON CONFLICT (id) DO NOTHING;
UPDATE public.free_hosting_plans SET enabled = FALSE WHERE id IN ('free-lite', 'free-bedrock');
UPDATE public.free_hosting_plans
SET name = 'Free Minecraft',
    slot_cap = CASE WHEN slot_cap = 15 THEN 30 ELSE slot_cap END,
    sort_order = 2,
    allowed_egg_ids = CASE
      WHEN allowed_egg_ids = '[]'::jsonb THEN '[{"nestId":1,"eggId":4,"label":"Paper"}]'::jsonb
      ELSE allowed_egg_ids
    END
WHERE id = 'free-papermc' AND name = 'Free PaperMC';
`;

export async function ensureFreeHostingSchema(): Promise<pg.Pool | null> {
  const pool = getFreeHostingPgPool();
  if (!pool) return null;
  if (!freeSchemaReady) {
    await pool.query(FREE_SCHEMA_SQL).catch(() => {});
    freeSchemaReady = true;
  }
  return pool;
}

function parseNestEggEnv(varName: string, label: string): AllowedFreeEgg | null {
  const raw = env(varName);
  if (!raw) return null;
  const pair = raw.match(/^(\d+):(\d+)$/);
  if (pair) return { nestId: Number(pair[1]), eggId: Number(pair[2]), label };
  // Pelican Panel v1 eggs do not use nest IDs — allow plain numeric egg IDs (normalized to nestId=1)
  const single = raw.match(/^(\d+)$/);
  if (single) return { nestId: 1, eggId: Number(single[1]), label };
  return null;
}

function getEnvFallbackEggsForPlan(planId: string): AllowedFreeEgg[] {
  if (planId === "free-discord-bot") {
    return [
      parseNestEggEnv("PTERO_FREE_EGG_DISCORD_NODE", "Node.js Discord Bot"),
      parseNestEggEnv("PTERO_FREE_EGG_DISCORD_PYTHON", "Python Discord Bot"),
      parseNestEggEnv("PTERO_FREE_EGG_DISCORD_BOT", "Discord Bot"),
    ].filter((x): x is AllowedFreeEgg => Boolean(x));
  }
  if (planId === "free-papermc") {
    const configured = [
      parseNestEggEnv("PTERO_FREE_EGG_PAPERMC", "Paper"),
      parseNestEggEnv("PTERO_FREE_EGG_VANILLA", "Vanilla Minecraft"),
      parseNestEggEnv("PTERO_FREE_EGG_PURPUR", "Purpur"),
    ].filter((x): x is AllowedFreeEgg => Boolean(x));
    if (configured.length > 0) return configured;
    if (freePanelConfig().configured) {
      return [{ nestId: 1, eggId: 4, label: "Paper" }];
    }
    return [];
  }
  return [];
}

/** Strict allowlist + defense-in-depth blocklist check for free game tier. */
export function isHardBlockedFreeEggName(name: string): boolean {
  return HARD_BLOCKED_FREE_EGG_REGEX.test(name);
}

export function assertAllowedFreePlanAndEgg(
  plans: FreeHostingPlan[],
  planId: string,
  eggId: number,
): { plan: FreeHostingPlan; egg: AllowedFreeEgg } {
  const cleanPlanId = String(planId || "").trim().toLowerCase();
  const plan = plans.find((p) => p.id === cleanPlanId && p.enabled);
  if (!plan) {
    throw new Error(`Free plan "${cleanPlanId}" is not available or disabled.`);
  }
  const egg = plan.allowedEggs.find((e) => e.eggId === Number(eggId));
  if (!egg) {
    throw new Error(
      `Egg #${eggId} is blocked on ${plan.name}. Only admin-approved game eggs are permitted on the free tier.`,
    );
  }
  if (isHardBlockedFreeEggName(egg.label)) {
    throw new Error(
      `Egg "${egg.label}" is strictly blocked on the free tier (reserved for Paid NVMe plans).`,
    );
  }
  return { plan, egg };
}

/** Merges plan startup env defaults with SparrowX MOTD branding safely, stripping dangerous keys/values. */
export function buildSafeFreeStartupEnv(
  plan: FreeHostingPlan,
  motdBranding: string,
): Record<string, string> {
  const safeMotd = String(motdBranding || "Powered by SparrowX.net")
    .replace(/[\r\n\0;|&`$<>\\]/g, "")
    .trim()
    .slice(0, 120);
  const merged: Record<string, string> = {};
  if (plan.id === "free-papermc") {
    merged.VIEW_DISTANCE = "6";
    merged.SIMULATION_DISTANCE = "4";
    merged.MAX_PLAYERS = "8";
    merged.SERVER_MOTD = safeMotd;
    merged.MOTD = safeMotd;
  }
  for (const [k, v] of Object.entries(plan.startupEnv ?? {})) {
    const cleanKey = k.trim().toUpperCase();
    const rawVal = String(v ?? "");
    if (
      /^[A-Z][A-Z0-9_]{1,40}$/.test(cleanKey) &&
      !BLOCKED_FREE_ENV_KEYS.has(cleanKey) &&
      !DANGEROUS_ENV_VALUE_REGEX.test(rawVal)
    ) {
      merged[cleanKey] = rawVal.slice(0, 200);
    }
  }
  if (plan.id === "free-papermc" && safeMotd) {
    merged.SERVER_MOTD = merged.SERVER_MOTD || safeMotd;
    merged.MOTD = merged.MOTD || safeMotd;
  }
  return merged;
}

export function checkSlotAvailability(params: {
  globalCap: number;
  usedGlobal: number;
  planCap: number;
  usedPlan: number;
}): { allowed: boolean; reason?: "SLOTS_FULL" | "PLAN_SLOTS_FULL" } {
  if (params.usedGlobal >= params.globalCap) {
    return { allowed: false, reason: "SLOTS_FULL" };
  }
  if (params.usedPlan >= params.planCap) {
    return { allowed: false, reason: "PLAN_SLOTS_FULL" };
  }
  return { allowed: true };
}

export async function getFreeHostingConfig(): Promise<FreeHostingConfig> {
  const fallback: FreeHostingConfig = {
    ...DEFAULT_FREE_CONFIG,
    discordGuildId: env("DISCORD_GUILD_ID") || "",
    discordInviteUrl: env("DISCORD_INVITE_URL") || DEFAULT_FREE_CONFIG.discordInviteUrl,
  };
  const pool = await ensureFreeHostingSchema();
  if (!pool) return fallback;
  try {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT * FROM public.free_hosting_config WHERE id = 'default' LIMIT 1`,
    );
    const row = res.rows[0];
    if (!row) return fallback;
    return {
      enabled: Boolean(row.enabled),
      batchLabel: String(row.batch_label || "Batch #1"),
      globalSlotCap: Number(row.global_slot_cap ?? 60),
      renewalDays: Number(row.renewal_days ?? 5),
      graceDeleteDays: Number(row.grace_delete_days ?? 5),
      idleSleepMinutes: Number(row.idle_sleep_minutes ?? 20),
      loginInactivityHours: Number(row.login_inactivity_hours ?? 12),
      inactivityDeleteDays: Number(row.inactivity_delete_days ?? 3),
      autoHibernateEmpty: row.auto_hibernate_empty === undefined ? true : Boolean(row.auto_hibernate_empty),
      hibernateAllServers: row.hibernate_all_servers === undefined ? true : Boolean(row.hibernate_all_servers),
      requireVerifiedEmail: Boolean(row.require_verified_email),
      requireDiscordOauth: Boolean(row.require_discord_oauth),
      requireDiscordGuild: Boolean(row.require_discord_guild),
      discordLeaveGraceHours: Number(row.discord_leave_grace_hours ?? 24),
      discordGuildId: String(row.discord_guild_id || env("DISCORD_GUILD_ID") || ""),
      discordInviteUrl: String(
        row.discord_invite_url || env("DISCORD_INVITE_URL") || DEFAULT_FREE_CONFIG.discordInviteUrl,
      ),
      motdBranding: String(row.motd_branding || "Powered by SparrowX.net"),
      upgradeBannerText: String(row.upgrade_banner_text || DEFAULT_FREE_CONFIG.upgradeBannerText),
      updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

export async function updateFreeHostingConfig(
  patch: { [K in keyof Omit<FreeHostingConfig, "updatedAt">]?: FreeHostingConfig[K] | undefined },
): Promise<FreeHostingConfig> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) throw new Error("PostgreSQL is required to save Free Hosting configuration.");
  const current = await getFreeHostingConfig();
  const next: FreeHostingConfig = {
    enabled: patch.enabled ?? current.enabled,
    batchLabel: (patch.batchLabel ?? current.batchLabel).trim().slice(0, 60) || "Batch #1",
    globalSlotCap: Math.max(0, Math.min(5000, Math.floor(patch.globalSlotCap ?? current.globalSlotCap))),
    renewalDays: Math.max(1, Math.min(90, Math.floor(patch.renewalDays ?? current.renewalDays))),
    graceDeleteDays: Math.max(1, Math.min(60, Math.floor(patch.graceDeleteDays ?? current.graceDeleteDays))),
    idleSleepMinutes: Math.max(5, Math.min(240, Math.floor(patch.idleSleepMinutes ?? current.idleSleepMinutes))),
    loginInactivityHours: Math.max(
      1,
      Math.min(168, Math.floor(patch.loginInactivityHours ?? current.loginInactivityHours)),
    ),
    inactivityDeleteDays: Math.max(
      1,
      Math.min(30, Math.floor(patch.inactivityDeleteDays ?? current.inactivityDeleteDays)),
    ),
    autoHibernateEmpty: patch.autoHibernateEmpty ?? current.autoHibernateEmpty,
    hibernateAllServers: patch.hibernateAllServers ?? current.hibernateAllServers,
    requireVerifiedEmail: patch.requireVerifiedEmail ?? current.requireVerifiedEmail,
    requireDiscordOauth: patch.requireDiscordOauth ?? current.requireDiscordOauth,
    requireDiscordGuild: patch.requireDiscordGuild ?? current.requireDiscordGuild,
    discordLeaveGraceHours: Math.max(
      1,
      Math.min(168, Math.floor(patch.discordLeaveGraceHours ?? current.discordLeaveGraceHours)),
    ),
    discordGuildId: (patch.discordGuildId ?? current.discordGuildId).trim().slice(0, 64),
    discordInviteUrl: (patch.discordInviteUrl ?? current.discordInviteUrl).trim().slice(0, 240),
    motdBranding: (patch.motdBranding ?? current.motdBranding).trim().slice(0, 120) || "Powered by SparrowX.net",
    upgradeBannerText:
      (patch.upgradeBannerText ?? current.upgradeBannerText).trim().slice(0, 320) ||
      DEFAULT_FREE_CONFIG.upgradeBannerText,
    updatedAt: new Date().toISOString(),
  };

  await pool.query(
    `INSERT INTO public.free_hosting_config (
       id, enabled, batch_label, global_slot_cap, renewal_days, grace_delete_days,
       idle_sleep_minutes, login_inactivity_hours, inactivity_delete_days, auto_hibernate_empty, hibernate_all_servers,
       require_verified_email, require_discord_oauth, require_discord_guild,
       discord_leave_grace_hours, discord_guild_id, discord_invite_url, motd_branding,
       upgrade_banner_text, updated_at
     ) VALUES ('default',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW())
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       batch_label = EXCLUDED.batch_label,
       global_slot_cap = EXCLUDED.global_slot_cap,
       renewal_days = EXCLUDED.renewal_days,
       grace_delete_days = EXCLUDED.grace_delete_days,
       idle_sleep_minutes = EXCLUDED.idle_sleep_minutes,
       login_inactivity_hours = EXCLUDED.login_inactivity_hours,
       inactivity_delete_days = EXCLUDED.inactivity_delete_days,
       auto_hibernate_empty = EXCLUDED.auto_hibernate_empty,
       hibernate_all_servers = EXCLUDED.hibernate_all_servers,
       require_verified_email = EXCLUDED.require_verified_email,
       require_discord_oauth = EXCLUDED.require_discord_oauth,
       require_discord_guild = EXCLUDED.require_discord_guild,
       discord_leave_grace_hours = EXCLUDED.discord_leave_grace_hours,
       discord_guild_id = EXCLUDED.discord_guild_id,
       discord_invite_url = EXCLUDED.discord_invite_url,
       motd_branding = EXCLUDED.motd_branding,
       upgrade_banner_text = EXCLUDED.upgrade_banner_text,
       updated_at = NOW()`,
    [
      next.enabled,
      next.batchLabel,
      next.globalSlotCap,
      next.renewalDays,
      next.graceDeleteDays,
      next.idleSleepMinutes,
      next.loginInactivityHours,
      next.inactivityDeleteDays,
      next.autoHibernateEmpty,
      next.hibernateAllServers,
      next.requireVerifiedEmail,
      next.requireDiscordOauth,
      next.requireDiscordGuild,
      next.discordLeaveGraceHours,
      next.discordGuildId || null,
      next.discordInviteUrl || null,
      next.motdBranding,
      next.upgradeBannerText,
    ],
  );
  return getFreeHostingConfig();
}

export async function listFreeHostingNodes(): Promise<FreeHostingNode[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) {
    const envNode = Number(env("PTERO_FREE_NODE_ID") || 0);
    const envLoc = Number(env("PTERO_FREE_LOCATION_ID") || 1);
    if (envNode > 0) {
      return [
        {
          pteroNodeId: envNode,
          pteroLocationId: envLoc,
          name: "India — Free Game Node",
          fqdn: "",
          publicAlias: "",
          enabled: true,
          maxSlots: 60,
          priority: 10,
          updatedAt: new Date().toISOString(),
        },
      ];
    }
    return [];
  }
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM public.free_hosting_nodes ORDER BY priority ASC, ptero_node_id ASC`,
  );
  return res.rows.map((r) => ({
    pteroNodeId: Number(r.ptero_node_id),
    pteroLocationId: Number(r.ptero_location_id),
    name: String(r.name || `Node #${r.ptero_node_id}`),
    fqdn: String(r.fqdn || ""),
    publicAlias: String(r.public_alias || ""),
    enabled: Boolean(r.enabled),
    maxSlots: Number(r.max_slots ?? 60),
    priority: Number(r.priority ?? 10),
    updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
  }));
}

export async function upsertFreeHostingNode(node: Omit<FreeHostingNode, "updatedAt">): Promise<FreeHostingNode[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) throw new Error("PostgreSQL is required to manage Free Hosting nodes.");
  await pool.query(
    `INSERT INTO public.free_hosting_nodes (ptero_node_id, ptero_location_id, name, fqdn, public_alias, enabled, max_slots, priority, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
     ON CONFLICT (ptero_node_id) DO UPDATE SET
       ptero_location_id = EXCLUDED.ptero_location_id,
       name = EXCLUDED.name,
       fqdn = EXCLUDED.fqdn,
       public_alias = EXCLUDED.public_alias,
       enabled = EXCLUDED.enabled,
       max_slots = EXCLUDED.max_slots,
       priority = EXCLUDED.priority,
       updated_at = NOW()`,
    [
      Math.floor(node.pteroNodeId),
      Math.floor(node.pteroLocationId),
      node.name.trim().slice(0, 100),
      node.fqdn.trim().slice(0, 200) || null,
      node.publicAlias.trim().slice(0, 200) || null,
      Boolean(node.enabled),
      Math.max(0, Math.min(2000, Math.floor(node.maxSlots))),
      Math.max(1, Math.min(1000, Math.floor(node.priority))),
    ],
  );
  return listFreeHostingNodes();
}

export async function deleteFreeHostingNode(nodeId: number): Promise<FreeHostingNode[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) throw new Error("PostgreSQL is required to delete Free Hosting nodes.");
  await pool.query(`DELETE FROM public.free_hosting_nodes WHERE ptero_node_id = $1`, [nodeId]);
  return listFreeHostingNodes();
}

export async function listFreeHostingPlans(): Promise<FreeHostingPlan[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) {
    return DEFAULT_FREE_PLANS.map((p) => ({
      ...p,
      allowedEggs: getEnvFallbackEggsForPlan(p.id),
    }));
  }
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM public.free_hosting_plans ORDER BY sort_order ASC, id ASC`,
  );
  if (res.rows.length === 0) {
    return DEFAULT_FREE_PLANS.map((p) => ({
      ...p,
      allowedEggs: getEnvFallbackEggsForPlan(p.id),
    }));
  }
  return res.rows.map((r) => {
    const id = String(r.id);
    const dbEggs = Array.isArray(r.allowed_egg_ids) ? (r.allowed_egg_ids as AllowedFreeEgg[]) : [];
    const envFallback = dbEggs.length === 0 ? getEnvFallbackEggsForPlan(id) : dbEggs;
    return {
      id,
      name: String(r.name),
      enabled: Boolean(r.enabled),
      ramMb: Number(r.ram_mb),
      cpuPercent: Number(r.cpu_percent),
      diskMb: Number(r.disk_mb),
      databasesLimit: Number(r.databases_limit ?? 0),
      backupsLimit: Number(r.backups_limit ?? 0),
      allocationsLimit: Number(r.allocations_limit ?? 1),
      ioWeight: Number(r.io_weight ?? 100),
      slotCap: Number(r.slot_cap ?? 15),
      allowedEggs: envFallback.filter((e) => e && Number.isInteger(e.eggId) && Number.isInteger(e.nestId)),
      startupEnv:
        r.startup_env && typeof r.startup_env === "object" && !Array.isArray(r.startup_env)
          ? (r.startup_env as Record<string, string>)
          : {},
      sortOrder: Number(r.sort_order ?? 0),
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
    };
  });
}

export async function upsertFreeHostingPlan(
  plan: Omit<FreeHostingPlan, "updatedAt">,
): Promise<FreeHostingPlan[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) throw new Error("PostgreSQL is required to update Free Hosting plans.");

  // Reject any hard-blocked egg from being saved into a free plan allowlist
  const safeEggs = plan.allowedEggs.filter((e) => {
    if (!Number.isInteger(e.nestId) || !Number.isInteger(e.eggId)) return false;
    return !isHardBlockedFreeEggName(e.label || "");
  });
  const capped = enforceHardFreeTierResourceCaps(plan);

  await pool.query(
    `INSERT INTO public.free_hosting_plans (
       id, name, enabled, ram_mb, cpu_percent, disk_mb, databases_limit, backups_limit,
       allocations_limit, io_weight, slot_cap, allowed_egg_ids, startup_env, sort_order, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       enabled = EXCLUDED.enabled,
       ram_mb = EXCLUDED.ram_mb,
       cpu_percent = EXCLUDED.cpu_percent,
       disk_mb = EXCLUDED.disk_mb,
       databases_limit = EXCLUDED.databases_limit,
       backups_limit = EXCLUDED.backups_limit,
       allocations_limit = EXCLUDED.allocations_limit,
       io_weight = EXCLUDED.io_weight,
       slot_cap = EXCLUDED.slot_cap,
       allowed_egg_ids = EXCLUDED.allowed_egg_ids,
       startup_env = EXCLUDED.startup_env,
       sort_order = EXCLUDED.sort_order,
       updated_at = NOW()`,
    [
      plan.id.trim().toLowerCase().slice(0, 40),
      plan.name.trim().slice(0, 80),
      Boolean(plan.enabled),
      capped.ramMb,
      capped.cpuPercent,
      capped.diskMb,
      capped.databases,
      capped.backups,
      capped.allocations,
      capped.ioWeight,
      Math.max(0, Math.min(2000, Math.floor(plan.slotCap))),
      JSON.stringify(safeEggs),
      JSON.stringify(plan.startupEnv ?? {}),
      Math.floor(plan.sortOrder ?? 0),
    ],
  );
  return listFreeHostingPlans();
}

export async function checkDiscordGuildMembership(
  discordUserId: string,
  guildId: string,
): Promise<{ checked: boolean; inGuild: boolean; skipped?: boolean }> {
  const botToken = env("DISCORD_BOT_TOKEN");
  const cleanGuild = guildId.trim();
  if (!botToken || !cleanGuild || !/^\d{15,22}$/.test(discordUserId)) {
    return { checked: false, inGuild: true, skipped: true };
  }
  try {
    const res = await fetch(
      `https://discord.com/api/v10/guilds/${encodeURIComponent(cleanGuild)}/members/${encodeURIComponent(discordUserId)}`,
      {
        headers: { Authorization: `Bot ${botToken}` },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (res.status === 200) return { checked: true, inGuild: true };
    if (res.status === 404) return { checked: true, inGuild: false };
    return { checked: false, inGuild: true, skipped: true };
  } catch {
    return { checked: false, inGuild: true, skipped: true };
  }
}

/**
 * Automatically adds an OAuth-authorized Discord user to the configured SparrowX Discord server
 * using the `guilds.join` OAuth2 scope and the bot's `CREATE_INSTANT_INVITE` permission.
 * Discord responds with 201 Created (newly joined) or 204 No Content (already a member).
 */
export async function addDiscordUserToGuild(
  discordUserId: string,
  oauthAccessToken: string,
  guildId: string,
): Promise<{ attempted: boolean; joined: boolean; alreadyMember?: boolean; status?: number }> {
  const botToken = env("DISCORD_BOT_TOKEN");
  const cleanGuild = guildId.trim();
  const cleanToken = oauthAccessToken.trim();
  if (!botToken || !cleanGuild || !cleanToken || !/^\d{15,22}$/.test(discordUserId)) {
    return { attempted: false, joined: false };
  }
  try {
    const res = await fetch(
      `https://discord.com/api/v10/guilds/${encodeURIComponent(cleanGuild)}/members/${encodeURIComponent(discordUserId)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ access_token: cleanToken }),
        signal: AbortSignal.timeout(6000),
      },
    );
    if (res.status === 201) {
      return { attempted: true, joined: true, alreadyMember: false, status: 201 };
    }
    if (res.status === 204) {
      return { attempted: true, joined: true, alreadyMember: true, status: 204 };
    }
    return { attempted: true, joined: false, status: res.status };
  } catch {
    return { attempted: true, joined: false };
  }
}

export async function getClientFreeTierProfile(clientId: string): Promise<{
  discordOauthId: string | null;
  discordOauthUsername: string | null;
  isBanned: boolean;
  banReason: string | null;
  bannedAt: string | null;
}> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) {
    return { discordOauthId: null, discordOauthUsername: null, isBanned: false, banReason: null, bannedAt: null };
  }
  const res = await pool.query<{
    discord_oauth_id: string | null;
    discord_oauth_username: string | null;
    is_banned: boolean;
    ban_reason: string | null;
    banned_at: string | null;
  }>(
    `SELECT discord_oauth_id, discord_oauth_username, is_banned, ban_reason, banned_at
       FROM public.clients WHERE id = $1 LIMIT 1`,
    [clientId],
  );
  const r = res.rows[0];
  return {
    discordOauthId: r?.discord_oauth_id ?? null,
    discordOauthUsername: r?.discord_oauth_username ?? null,
    isBanned: Boolean(r?.is_banned),
    banReason: r?.ban_reason ?? null,
    bannedAt: r?.banned_at ? new Date(String(r.banned_at)).toISOString() : null,
  };
}

export async function linkDiscordOAuthToClient(params: {
  claims: MasterSsoClaims;
  discordUserId: string;
  discordUsername: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) return { ok: false, error: "Database unavailable to link Discord account." };

  const { resolveLiveClient } = await import("@/services/game/server/portal.server");
  const client = await resolveLiveClient(params.claims);
  if (!client) return { ok: false, error: "Could not resolve your SparrowX account." };

  // Anti-alt: reject if this Discord ID is already linked to a different client
  const conflict = await pool.query<{ id: string }>(
    `SELECT id FROM public.clients WHERE discord_oauth_id = $1 AND id <> $2 LIMIT 1`,
    [params.discordUserId, client.id],
  );
  if (conflict.rows.length > 0) {
    return {
      ok: false,
      error: "This Discord account is already linked to another SparrowX account.",
    };
  }

  await pool.query(
    `UPDATE public.clients
        SET discord_oauth_id = $2,
            discord_oauth_username = $3,
            discord_linked_at = NOW()
      WHERE id = $1`,
    [client.id, params.discordUserId, params.discordUsername.slice(0, 80)],
  );
  return { ok: true };
}

function mapFreeServerRow(r: Record<string, unknown>): FreeServerRecord {
  return {
    subscriptionId: String(r.id),
    clientId: String(r.client_id),
    clientEmail: r.email ? String(r.email) : null,
    discordOauthId: r.discord_oauth_id ? String(r.discord_oauth_id) : null,
    discordUsername: r.discord_oauth_username ? String(r.discord_oauth_username) : null,
    pteroServerId: r.ptero_server_id == null ? null : Number(r.ptero_server_id),
    freePlanId: String(r.free_plan_id || "free-discord-bot"),
    planName: String(r.plan_name || "Free Server"),
    pteroNodeId: r.ptero_node_id == null ? null : Number(r.ptero_node_id),
    pteroEggId: r.ptero_egg_id == null ? null : Number(r.ptero_egg_id),
    status: String(r.status) as FreeServerRecord["status"],
    expiresAt: new Date(String(r.expires_at)).toISOString(),
    graceDeleteAt: r.grace_delete_at ? new Date(String(r.grace_delete_at)).toISOString() : null,
    discordLeftAt: r.discord_left_at ? new Date(String(r.discord_left_at)).toISOString() : null,
    suspendedReason: r.suspended_reason ? String(r.suspended_reason) : null,
    claimedIp: r.claimed_ip ? String(r.claimed_ip) : null,
    lastUserLoginAt: r.last_user_login_at ? new Date(String(r.last_user_login_at)).toISOString() : null,
    idleEmptySince: r.idle_empty_since ? new Date(String(r.idle_empty_since)).toISOString() : null,
    hibernatedAt: r.hibernated_at ? new Date(String(r.hibernated_at)).toISOString() : null,
    hibernateReason: r.hibernate_reason ? String(r.hibernate_reason) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

/**
 * Pure decision helper: returns true when a free-tier user has not logged in/checked in
 * within `loginInactivityHours` (default 12h).
 */
export function shouldAutoStopForLoginInactivity(params: {
  lastLoginAt: string | null | undefined;
  createdAt: string;
  loginInactivityHours: number;
  nowMs?: number;
}): boolean {
  const thresholdMs = Math.max(1, params.loginInactivityHours) * 3600_000;
  const refRaw = params.lastLoginAt || params.createdAt;
  const refMs = Date.parse(refRaw);
  if (!Number.isFinite(refMs)) return false;
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - refMs >= thresholdMs;
}

/**
 * Pure decision helper: returns true when a free-tier user has not logged into
 * the SparrowX dashboard for `inactivityDeleteDays` (default 3 days).
 */
export function shouldAutoDeleteForInactivity(params: {
  lastLoginAt: string | null | undefined;
  createdAt: string;
  inactivityDeleteDays: number;
  nowMs?: number;
}): boolean {
  const thresholdMs = Math.max(1, params.inactivityDeleteDays) * 86_400_000;
  const refRaw = params.lastLoginAt || params.createdAt;
  const refMs = Date.parse(refRaw);
  if (!Number.isFinite(refMs)) return false;
  const nowMs = params.nowMs ?? Date.now();
  return nowMs - refMs >= thresholdMs;
}

/**
 * Pure decision helper for 0-player empty game server hibernation.
 */
export function evaluateEmptyServerHibernate(params: {
  playersOnline: number | null;
  idleEmptySince: string | null | undefined;
  idleSleepMinutes: number;
  nowMs?: number;
}): "active" | "mark_idle" | "hibernate" | "skip" {
  if (params.playersOnline === null || !Number.isFinite(params.playersOnline)) {
    return "skip";
  }
  if (params.playersOnline > 0) {
    return "active";
  }
  if (!params.idleEmptySince) {
    return "mark_idle";
  }
  const idleSinceMs = Date.parse(params.idleEmptySince);
  if (!Number.isFinite(idleSinceMs)) {
    return "mark_idle";
  }
  const nowMs = params.nowMs ?? Date.now();
  const thresholdMs = Math.max(5, params.idleSleepMinutes) * 60_000;
  return nowMs - idleSinceMs >= thresholdMs ? "hibernate" : "skip";
}

export async function touchFreeUserActivity(clientId: string): Promise<void> {
  if (!clientId) return;
  const pool = await ensureFreeHostingSchema();
  if (!pool) return;
  await pool
    .query(
      `UPDATE public.subscriptions
          SET last_user_login_at = NOW()
        WHERE client_id = $1 AND is_free_tier = TRUE AND status = 'active'`,
      [clientId],
    )
    .catch(() => {});
}

export async function touchFreeUserActivityByEmail(email: string): Promise<void> {
  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail) return;
  const pool = await ensureFreeHostingSchema();
  if (!pool) return;
  await pool
    .query(
      `UPDATE public.subscriptions s
          SET last_user_login_at = NOW()
         FROM public.clients c
        WHERE s.client_id = c.id
          AND LOWER(c.email) = $1
          AND s.is_free_tier = TRUE
          AND s.status = 'active'`,
      [cleanEmail],
    )
    .catch(() => {});
}

export async function getFreeHostingPublicStatus(claims: MasterSsoClaims | null) {
  const [config, plans, nodes] = await Promise.all([
    getFreeHostingConfig(),
    listFreeHostingPlans(),
    listFreeHostingNodes(),
  ]);

  const pool = await ensureFreeHostingSchema();
  let usedGlobal = 0;
  const usedByPlan: Record<string, number> = {};
  let existingFreeServer: FreeServerRecord | null = null;
  let emailVerified = false;
  let discordLinked = false;
  let discordUsername: string | null = null;
  let inDiscordGuild = false;
  let isBanned = false;
  let banReason: string | null = null;
  let bannedAt: string | null = null;
  let freePanelAccount: { username: string | null; hasPassword: boolean } | null = null;

  if (pool) {
    const countsRes = await pool.query<{ free_plan_id: string | null; cnt: string }>(
      `SELECT free_plan_id, COUNT(*)::text AS cnt
         FROM public.subscriptions
        WHERE is_free_tier = TRUE AND status IN ('active', 'expired')
        GROUP BY free_plan_id`,
    );
    for (const row of countsRes.rows) {
      const cnt = Number(row.cnt || 0);
      usedGlobal += cnt;
      if (row.free_plan_id) usedByPlan[row.free_plan_id] = cnt;
    }

    if (claims) {
      emailVerified = await isEmailVerifiedInDb(claims.email);
      const client = await db.findClientByEmail(claims.email).catch(() => null);
      if (client) {
        const profile = await getClientFreeTierProfile(client.id);
        discordLinked = Boolean(profile.discordOauthId);
        discordUsername = profile.discordOauthUsername;
        isBanned = profile.isBanned;
        banReason = profile.banReason;
        bannedAt = profile.bannedAt;
        if (profile.discordOauthId) {
          if (config.discordGuildId) {
            const check = await checkDiscordGuildMembership(profile.discordOauthId, config.discordGuildId);
            inDiscordGuild = check.inGuild;
          } else {
            inDiscordGuild = true;
          }
        }

        await touchFreeUserActivity(client.id);
        const srvRes = await pool.query<Record<string, unknown>>(
          `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
             FROM public.subscriptions s
             JOIN public.clients c ON c.id = s.client_id
            WHERE s.client_id = $1 AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
            ORDER BY s.created_at DESC
            LIMIT 1`,
          [client.id],
        );
        if (srvRes.rows[0]) {
          const mapped = mapFreeServerRow(srvRes.rows[0]);
          if (assertFreeServerOwnership(mapped, { clientId: client.id, email: claims.email })) {
            // Do not expose raw claimedIp in public/user status payload
            existingFreeServer = { ...mapped, claimedIp: null };
          }
        }

        const credRes = await pool
          .query<{
            ptero_username: string | null;
            ptero_password_enc: string | null;
            free_ptero_username: string | null;
            free_ptero_password_enc: string | null;
          }>(
            `SELECT ptero_username, ptero_password_enc, free_ptero_username, free_ptero_password_enc
               FROM public.clients
              WHERE id = $1
              LIMIT 1`,
            [client.id],
          )
          .catch(() => null);
        const credRow = credRes?.rows[0];
        if (hasDedicatedFreePanel()) {
          freePanelAccount = {
            username: credRow?.free_ptero_username ?? null,
            hasPassword: Boolean(credRow?.free_ptero_password_enc),
          };
        } else {
          freePanelAccount = {
            username: credRow?.ptero_username ?? client.ptero_username ?? null,
            hasPassword: Boolean(credRow?.ptero_password_enc ?? client.ptero_password_enc),
          };
        }
      }
    }
  }

  const enabledNodes = nodes.filter((n) => n.enabled);
  const availableSlots = Math.max(0, config.globalSlotCap - usedGlobal);

  return {
    ok: true as const,
    enabled: config.enabled,
    batchLabel: config.batchLabel,
    globalCap: config.globalSlotCap,
    usedSlots: usedGlobal,
    availableSlots,
    slotsFull: !config.enabled || availableSlots <= 0,
    renewalDays: config.renewalDays,
    graceDeleteDays: config.graceDeleteDays,
    idleSleepMinutes: config.idleSleepMinutes,
    loginInactivityHours: config.loginInactivityHours,
    inactivityDeleteDays: config.inactivityDeleteDays,
    autoHibernateEmpty: config.autoHibernateEmpty,
    discordInviteUrl: config.discordInviteUrl,
    discordOAuthConfigured: integrations().discordOAuth,
    panelUrl: freePanelUrl(),
    upgradeBannerText: config.upgradeBannerText,
    motdBranding: config.motdBranding,
    nodeCount: enabledNodes.length,
    plans: plans
      .filter((p) => p.enabled)
      .map((p) => {
      const used = usedByPlan[p.id] ?? 0;
      const remaining = Math.max(0, p.slotCap - used);
      return {
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        ramMb: p.ramMb,
        cpuPercent: p.cpuPercent,
        diskMb: p.diskMb,
        databasesLimit: p.databasesLimit,
        backupsLimit: p.backupsLimit,
        allocationsLimit: p.allocationsLimit,
        ioWeight: p.ioWeight,
        slotCap: p.slotCap,
        usedSlots: used,
        availableSlots: remaining,
        slotsFull: !p.enabled || remaining <= 0 || availableSlots <= 0,
        allowedEggs: p.allowedEggs,
      };
    }),
    user: claims
      ? {
          email: claims.email,
          emailVerified,
          discordLinked,
          discordUsername,
          inDiscordGuild,
          isBanned,
          banReason,
          bannedAt,
          requireVerifiedEmail: config.requireVerifiedEmail,
          requireDiscordOauth: config.requireDiscordOauth,
          requireDiscordGuild: config.requireDiscordGuild,
          freePanelAccount,
          existingFreeServer,
        }
      : null,
  };
}

async function resolveOrCreateFreeClientRow(
  pool: pg.Pool,
  claims: MasterSsoClaims,
): Promise<{
  id: string;
  email: string;
  ptero_user_id: number | null;
  ptero_username: string | null;
  ptero_password_enc: string | null;
  free_ptero_user_id: number | null;
  free_ptero_username: string | null;
  free_ptero_password_enc: string | null;
} | null> {
  const { resolveLiveClient } = await import("@/services/game/server/portal.server");
  const liveClient = await resolveLiveClient(claims).catch(() => null);
  const cleanEmail = claims.email.trim().toLowerCase();
  const displayName = (claims.fullName || cleanEmail.split("@")[0] || "player").slice(0, 80);

  if (!liveClient) {
    const existingRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.clients WHERE lower(email) = $1 OR discord_id = $2 LIMIT 1`,
      [cleanEmail, `google:${claims.sub}`],
    );
    let clientId = existingRes.rows[0]?.id ?? null;
    if (!clientId) {
      clientId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO public.clients (id, discord_id, discord_username, email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (discord_id) DO UPDATE SET email = EXCLUDED.email, discord_username = EXCLUDED.discord_username`,
        [clientId, `google:${claims.sub}`, displayName, cleanEmail],
      );
      const refetch = await pool.query<{ id: string }>(
        `SELECT id FROM public.clients WHERE lower(email) = $1 OR discord_id = $2 LIMIT 1`,
        [cleanEmail, `google:${claims.sub}`],
      );
      clientId = refetch.rows[0]?.id ?? clientId;
    }
    const rowRes = await pool.query<{
      id: string;
      email: string | null;
      ptero_user_id: number | null;
      ptero_username: string | null;
      ptero_password_enc: string | null;
      free_ptero_user_id: number | null;
      free_ptero_username: string | null;
      free_ptero_password_enc: string | null;
    }>(
      `SELECT id, email, ptero_user_id, ptero_username, ptero_password_enc,
              free_ptero_user_id, free_ptero_username, free_ptero_password_enc
         FROM public.clients WHERE id = $1 LIMIT 1`,
      [clientId],
    );
    const r = rowRes.rows[0];
    if (!r) return null;
    return {
      ...r,
      email: r.email || cleanEmail,
    };
  }

  const extraRes = await pool
    .query<{
      free_ptero_user_id: number | null;
      free_ptero_username: string | null;
      free_ptero_password_enc: string | null;
    }>(
      `SELECT free_ptero_user_id, free_ptero_username, free_ptero_password_enc
         FROM public.clients WHERE id = $1 LIMIT 1`,
      [liveClient.id],
    )
    .catch(() => null);
  const extra = extraRes?.rows[0];
  return {
    id: liveClient.id,
    email: liveClient.email || cleanEmail,
    ptero_user_id: liveClient.ptero_user_id,
    ptero_username: liveClient.ptero_username,
    ptero_password_enc: liveClient.ptero_password_enc,
    free_ptero_user_id: extra?.free_ptero_user_id ?? null,
    free_ptero_username: extra?.free_ptero_username ?? null,
    free_ptero_password_enc: extra?.free_ptero_password_enc ?? null,
  };
}

async function ensureFreePanelUserAccount(
  pool: pg.Pool,
  client: NonNullable<Awaited<ReturnType<typeof resolveOrCreateFreeClientRow>>>,
  claims: MasterSsoClaims,
): Promise<
  | {
      ok: true;
      userId: number;
      username: string;
      email: string;
      passwordEnc: string | null;
      dedicated: boolean;
    }
  | { ok: false; error: string }
> {
  const freeTarget = ptero.getFreePteroTarget();
  const cleanEmail = (client.email || claims.email).trim().toLowerCase();

  if (!hasDedicatedFreePanel()) {
    if (!client.ptero_user_id) {
      return { ok: false, error: "Could not sync your game panel user account. Please sign in again." };
    }
    return {
      ok: true,
      userId: client.ptero_user_id,
      username: client.ptero_username || cleanEmail.split("@")[0] || "player",
      email: cleanEmail,
      passwordEnc: client.ptero_password_enc,
      dedicated: false,
    };
  }

  try {
    let liveUser: ptero.PteroUserAttributes | null = null;
    if (client.free_ptero_user_id) {
      const byId = await ptero.getUserById(client.free_ptero_user_id, freeTarget).catch(() => null);
      if (byId && byId.email.trim().toLowerCase() === cleanEmail) {
        liveUser = byId;
      }
    }
    if (!liveUser) {
      liveUser = await ptero.findUserByEmail(cleanEmail, freeTarget);
    }

    let passwordEnc: string | null = client.free_ptero_password_enc ?? null;
    if (passwordEnc) {
      try {
        await decryptText(passwordEnc);
      } catch {
        passwordEnc = null;
      }
    }

    if (!liveUser) {
      const freshPassword = generatePassword();
      const baseName = claims.fullName || cleanEmail.split("@")[0] || "player";
      const firstName = baseName.replace(/[^a-zA-Z0-9 ._-]/g, "").slice(0, 40) || "Sparrow";
      liveUser = await ptero.createUser(
        {
          email: cleanEmail,
          username: sanitizeUsername(baseName, claims.sub),
          firstName,
          password: freshPassword,
          rootAdmin: false,
        },
        freeTarget,
      );
      passwordEnc = await encryptText(freshPassword);
    }

    if (
      client.free_ptero_user_id !== liveUser.id ||
      client.free_ptero_username !== liveUser.username ||
      (passwordEnc && client.free_ptero_password_enc !== passwordEnc)
    ) {
      await pool
        .query(
          `UPDATE public.clients
              SET free_ptero_user_id = $2,
                  free_ptero_username = $3,
                  free_ptero_password_enc = COALESCE($4, free_ptero_password_enc)
            WHERE id = $1`,
          [client.id, liveUser.id, liveUser.username, passwordEnc],
        )
        .catch(() => {});
    }

    return {
      ok: true,
      userId: liveUser.id,
      username: liveUser.username,
      email: liveUser.email || cleanEmail,
      passwordEnc,
      dedicated: true,
    };
  } catch (err) {
    const { sanitizeSecurityError } = await import("@/services/game/server/ptero-security-auditor.server");
    return {
      ok: false,
      error: sanitizeSecurityError(
        ptero.formatPteroError(err),
        "Could not sync your free game panel user account. Please try again shortly.",
      ),
    };
  }
}

export async function getOrResetFreePanelCredentialsForUser(params: {
  claims: MasterSsoClaims;
  reset?: boolean;
}): Promise<
  | {
      ok: true;
      panelUrl: string;
      email: string;
      username: string;
      password: string;
      resetApplied: boolean;
    }
  | { ok: false; code: string; status: number; error: string }
> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) return { ok: false, code: "DB_UNAVAILABLE", status: 503, error: "Database unavailable." };
  if (!integrations().freePterodactyl) {
    return {
      ok: false,
      code: "PANEL_UNAVAILABLE",
      status: 503,
      error: "Free game panel API is not configured on this server yet.",
    };
  }

  const client = await resolveOrCreateFreeClientRow(pool, params.claims);
  if (!client) {
    return { ok: false, code: "CLIENT_SYNC_FAILED", status: 502, error: "Could not load your account record." };
  }

  const ensured = await ensureFreePanelUserAccount(pool, client, params.claims);
  if (!ensured.ok) {
    return { ok: false, code: "PANEL_USER_SYNC_FAILED", status: 502, error: ensured.error };
  }

  const freeTarget = ptero.getFreePteroTarget();
  let plainPassword: string | null = null;
  if (!params.reset && ensured.passwordEnc) {
    plainPassword = await decryptText(ensured.passwordEnc).catch(() => null);
  }

  let resetApplied = false;
  if (!plainPassword || params.reset) {
    const newPassword = generatePassword();
    await ptero.setUserPassword(ensured.userId, newPassword, freeTarget);
    const nextEnc = await encryptText(newPassword);
    if (ensured.dedicated) {
      await pool.query(
        `UPDATE public.clients
            SET free_ptero_user_id = $2,
                free_ptero_username = $3,
                free_ptero_password_enc = $4
          WHERE id = $1`,
        [client.id, ensured.userId, ensured.username, nextEnc],
      );
    } else {
      await db
        .updateClient(client.id, { ptero_password_enc: nextEnc })
        .catch(() => null);
    }
    plainPassword = newPassword;
    resetApplied = true;
  }

  return {
    ok: true,
    panelUrl: freePanelUrl(),
    email: ensured.email,
    username: ensured.username,
    password: plainPassword,
    resetApplied,
  };
}

export async function provisionFreeServerForUser(params: {
  claims: MasterSsoClaims;
  planId: string;
  eggId: number;
  serverName: string;
  clientIp: string;
  deviceFpHash?: string | null | undefined;
  deviceCookieId?: string | null | undefined;
  headers?: Headers | undefined;
}): Promise<
  | { ok: true; server: FreeServerRecord; identifier: string }
  | { ok: false; code: string; status: number; error: string; discordInviteUrl?: string }
> {
  const nameCheck = validateFreeServerName(params.serverName);
  if (!nameCheck.ok) {
    return {
      ok: false,
      code: nameCheck.code,
      status: 400,
      error: nameCheck.error,
    };
  }

  const cleanClientIp = (params.clientIp || "").trim().replace(/^::ffff:/i, "");
  const isLocalIp = !cleanClientIp || cleanClientIp === "127.0.0.1" || cleanClientIp === "::1";

  const lock = acquireProvisionInFlightLock(params.claims.sub || params.claims.email, cleanClientIp);
  if (!lock.acquired) {
    return {
      ok: false,
      code: lock.code,
      status: 409,
      error:
        lock.scope === "ip"
          ? "A free server deployment is already in progress from your network. Please wait a moment."
          : "Your free server deployment is already in progress. Please wait a moment.",
    };
  }

  try {
    const pool = await ensureFreeHostingSchema();
    if (!pool) {
      return { ok: false, code: "DB_UNAVAILABLE", status: 503, error: "Database is temporarily unavailable." };
    }
    if (!integrations().freePterodactyl) {
      return {
        ok: false,
        code: "PANEL_UNAVAILABLE",
        status: 503,
        error: "Free game panel API is not configured on this server yet.",
      };
    }

    const [config, plans, nodes] = await Promise.all([
      getFreeHostingConfig(),
      listFreeHostingPlans(),
      listFreeHostingNodes(),
    ]);

    if (!config.enabled) {
      return {
        ok: false,
        code: "FREE_TIER_PAUSED",
        status: 403,
        error: `${config.batchLabel} free slots are temporarily paused. Join Discord for the next drop!`,
        discordInviteUrl: config.discordInviteUrl,
      };
    }

    let validatedPlan: FreeHostingPlan;
    let validatedEgg: AllowedFreeEgg;
    try {
      const res = assertAllowedFreePlanAndEgg(plans, params.planId, params.eggId);
      validatedPlan = res.plan;
      validatedEgg = res.egg;
    } catch (err) {
      return {
        ok: false,
        code: "EGG_NOT_ALLOWED",
        status: 400,
        error: err instanceof Error ? err.message : "Invalid free plan or blocked game egg.",
      };
    }

    const enabledNodes = nodes.filter((n) => n.enabled);
    if (enabledNodes.length === 0) {
      return {
        ok: false,
        code: "NO_FREE_NODES",
        status: 503,
        error: "No free game server nodes are currently enabled in Master Admin. Please check back shortly.",
      };
    }

    const client = await resolveOrCreateFreeClientRow(pool, params.claims);
    if (!client) {
      return {
        ok: false,
        code: "PANEL_USER_SYNC_FAILED",
        status: 502,
        error: "Could not initialize your client account record. Please sign in again.",
      };
    }

    const freeTarget = ptero.getFreePteroTarget();
    const freeUserSync = await ensureFreePanelUserAccount(pool, client, params.claims);
    if (!freeUserSync.ok) {
      return {
        ok: false,
        code: "PANEL_USER_SYNC_FAILED",
        status: 502,
        error: freeUserSync.error,
      };
    }
    const freePteroUserId = freeUserSync.userId;

    const profile = await getClientFreeTierProfile(client.id);
    if (profile.isBanned) {
      return {
        ok: false,
        code: "ACCOUNT_BANNED",
        status: 403,
        error: profile.banReason
          ? `Account suspended from free hosting: ${profile.banReason}`
          : "Your account is restricted from free hosting.",
      };
    }

    if (config.requireVerifiedEmail) {
      const verified = await isEmailVerifiedInDb(params.claims.email);
      if (!verified) {
        return {
          ok: false,
          code: "EMAIL_NOT_VERIFIED",
          status: 403,
          error: "Please verify your email address before claiming a free game server.",
        };
      }
    }

    if (config.requireDiscordOauth && !profile.discordOauthId) {
      return {
        ok: false,
        code: "DISCORD_NOT_LINKED",
        status: 403,
        error: "Please link your Discord account to claim your free game server.",
      };
    }

    if (config.requireDiscordGuild && profile.discordOauthId && config.discordGuildId) {
      const member = await checkDiscordGuildMembership(profile.discordOauthId, config.discordGuildId);
      if (member.checked && !member.inGuild) {
        return {
          ok: false,
          code: "DISCORD_GUILD_REQUIRED",
          status: 403,
          error: "Please join the SparrowX Discord server before claiming a free game server.",
          discordInviteUrl: config.discordInviteUrl,
        };
      }
    }

    // Advanced Multi-Layer IP, Subnet, Device Fingerprint, Cookie, Email Alias & Discord Age Anti-Alt Shield
    const { runAntiAltCheckAndRecord } = await import("@/services/auth/server/anti-alt.server");
    const antiAlt = await runAntiAltCheckAndRecord({
      clientId: client.id,
      email: params.claims.email,
      discordOauthId: profile.discordOauthId,
      clientIp: cleanClientIp,
      deviceFpHash: params.deviceFpHash ?? null,
      deviceCookieId: params.deviceCookieId ?? null,
      headers: params.headers ?? new Headers(),
    });
    if (!antiAlt.allowed) {
      return {
        ok: false,
        code: antiAlt.code,
        status: antiAlt.code === "IP_LIMIT_REACHED" || antiAlt.code === "SUBNET_FLOOD_BLOCKED" ? 429 : 403,
        error: antiAlt.shouldAutoBan
          ? `${antiAlt.reason} This account has been flagged and restricted.`
          : antiAlt.reason,
      };
    }

    // Atomic transaction with advisory lock so concurrent requests cannot race past 1-per-user or slot caps
    const txClient = await pool.connect();
    let reservedSubId: string | null = null;
    let chosenNode: FreeHostingNode | null = null;

    try {
      await txClient.query("BEGIN");
      await txClient.query("SELECT pg_advisory_xact_lock(789456123)");

      // 1. Check existing free server for this user
      const existing = await txClient.query<{ id: string }>(
        `SELECT id FROM public.subscriptions
          WHERE client_id = $1 AND is_free_tier = TRUE AND status IN ('active', 'expired')
          LIMIT 1`,
        [client.id],
      );
      if (existing.rows.length > 0) {
        await txClient.query("ROLLBACK");
        return {
          ok: false,
          code: "ALREADY_CLAIMED",
          status: 409,
          error: "You already have an active or suspended free game server (limit: 1 per user).",
        };
      }

      // 2. Check IP alt-account cap from security policy
      const secPolicyRes = await txClient
        .query<{ block_multi_account_ip: boolean; max_free_per_ip: number }>(
          `SELECT block_multi_account_ip, max_free_per_ip FROM public.ptero_security_policy WHERE id = 'default' LIMIT 1`,
        )
        .catch(() => ({ rows: [] }));
      const blockIp = secPolicyRes.rows[0]?.block_multi_account_ip ?? true;
      const maxPerIp = Math.max(1, Number(secPolicyRes.rows[0]?.max_free_per_ip ?? 1));
      if (blockIp && !isLocalIp) {
        const ipRes = await txClient.query<{ cnt: string }>(
          `SELECT COUNT(DISTINCT client_id)::text AS cnt
             FROM public.subscriptions
            WHERE is_free_tier = TRUE AND status IN ('active', 'expired')
              AND REPLACE(COALESCE(claimed_ip, ''), '::ffff:', '') = $1`,
          [cleanClientIp],
        );
        if (Number(ipRes.rows[0]?.cnt ?? 0) >= maxPerIp) {
          await txClient.query("ROLLBACK");
          return {
            ok: false,
            code: "IP_LIMIT_REACHED",
            status: 429,
            error: "Maximum free servers per network/IP reached.",
          };
        }
      }

      // 3. Check global & plan slot caps
      const globalRes = await txClient.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM public.subscriptions WHERE is_free_tier = TRUE AND status IN ('active', 'expired')`,
      );
      const planRes = await txClient.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM public.subscriptions WHERE is_free_tier = TRUE AND status IN ('active', 'expired') AND free_plan_id = $1`,
        [validatedPlan.id],
      );
      const slotCheck = checkSlotAvailability({
        globalCap: config.globalSlotCap,
        usedGlobal: Number(globalRes.rows[0]?.cnt ?? 0),
        planCap: validatedPlan.slotCap,
        usedPlan: Number(planRes.rows[0]?.cnt ?? 0),
      });
      if (!slotCheck.allowed) {
        await txClient.query("ROLLBACK");
        return {
          ok: false,
          code: slotCheck.reason || "SLOTS_FULL",
          status: 409,
          error:
            slotCheck.reason === "PLAN_SLOTS_FULL"
              ? `All ${validatedPlan.name} slots are currently full. Try another free plan or join our Discord waitlist.`
              : `${config.batchLabel} free slots are full (${config.globalSlotCap}/${config.globalSlotCap}). Join our Discord waitlist for Batch #2!`,
          discordInviteUrl: config.discordInviteUrl,
        };
      }

      // 4. Select least-loaded enabled node under its max_slots cap
      const nodeCountsRes = await txClient.query<{ ptero_node_id: number; cnt: string }>(
        `SELECT ptero_node_id, COUNT(*)::text AS cnt
           FROM public.subscriptions
          WHERE is_free_tier = TRUE AND status IN ('active', 'expired') AND ptero_node_id IS NOT NULL
          GROUP BY ptero_node_id`,
      );
      const nodeCounts = new Map<number, number>();
      for (const r of nodeCountsRes.rows) {
        nodeCounts.set(Number(r.ptero_node_id), Number(r.cnt || 0));
      }

      const candidates = enabledNodes
        .filter((n) => (nodeCounts.get(n.pteroNodeId) ?? 0) < n.maxSlots)
        .sort((a, b) => {
          const diff = (nodeCounts.get(a.pteroNodeId) ?? 0) - (nodeCounts.get(b.pteroNodeId) ?? 0);
          return diff !== 0 ? diff : a.priority - b.priority;
        });
      chosenNode = candidates[0] ?? null;
      if (!chosenNode) {
        await txClient.query("ROLLBACK");
        return {
          ok: false,
          code: "SLOTS_FULL",
          status: 409,
          error: "All free game server nodes are at full capacity. Join our Discord waitlist!",
          discordInviteUrl: config.discordInviteUrl,
        };
      }

      // 5. Reserve slot row before calling Panel API
      reservedSubId = crypto.randomUUID();
      const serviceType =
        validatedPlan.id === "free-discord-bot" ||
        /discord|bot|node\.?js|python|lavalink/i.test(validatedEgg.label)
          ? "discord"
          : "minecraft";

      await txClient.query(
        `INSERT INTO public.subscriptions (
           id, client_id, ptero_server_id, service_type, plan_name, price_coins, status,
           expires_at, is_free_tier, free_plan_id, ptero_node_id, ptero_egg_id, claimed_ip, last_user_login_at
         ) VALUES ($1,$2,NULL,$3,$4,0,'active', NOW() + make_interval(days => $5), TRUE, $6, $7, $8, $9, NOW())`,
        [
          reservedSubId,
          client.id,
          serviceType,
          `${validatedPlan.name} · ${validatedEgg.label}`,
          config.renewalDays,
          validatedPlan.id,
          chosenNode.pteroNodeId,
          validatedEgg.eggId,
          isLocalIp ? null : cleanClientIp,
        ],
      );
      await txClient.query("COMMIT");
    } catch (err) {
      await txClient.query("ROLLBACK").catch(() => {});
      const msg = err instanceof Error ? err.message : "Database reservation failed.";
      if (/idx_one_free_server_per_client|duplicate key/i.test(msg)) {
        return {
          ok: false,
          code: "ALREADY_CLAIMED",
          status: 409,
          error: "You already own a free game server (limit: 1 per user).",
        };
      }
      return { ok: false, code: "PROVISION_DB_ERROR", status: 500, error: "Could not reserve free server slot." };
    } finally {
      txClient.release();
    }

    // 6. Provision on Pterodactyl strictly targeting chosen free node, hard resource caps & safe startup env
    const forcedEnv = buildSafeFreeStartupEnv(validatedPlan, config.motdBranding);
    const cappedLimits = enforceHardFreeTierResourceCaps(validatedPlan);

    try {
      const created = await ptero.createFreeServer({
        userId: freePteroUserId,
        name: nameCheck.name,
        nodeId: chosenNode.pteroNodeId,
        locationId: chosenNode.pteroLocationId,
        nestId: validatedEgg.nestId,
        eggId: validatedEgg.eggId,
        limits: cappedLimits,
        forcedEnv,
        motdBranding: config.motdBranding,
        target: freeTarget,
      });

      const updated = await pool.query<Record<string, unknown>>(
        `UPDATE public.subscriptions s
            SET ptero_server_id = $2
           FROM public.clients c
          WHERE s.id = $1 AND c.id = s.client_id
          RETURNING s.*, c.email, c.discord_oauth_id, c.discord_oauth_username`,
        [reservedSubId, created.id],
      );

      void import("@/services/game/server/ptero-security-auditor.server")
        .then(({ logStrictFreeServerMonitoringStart }) =>
          logStrictFreeServerMonitoringStart({
            pteroServerId: created.id,
            serverIdent: created.identifier,
            clientId: client.id,
            clientEmail: params.claims.email,
            limits: cappedLimits,
          }),
        )
        .catch(() => {});

      void import("@/services/platform/server/discord-webhook.server")
        .then(({ emitServerTelemetry }) =>
          emitServerTelemetry({
            category: "billing",
            severity: "info",
            service: "SparrowX Free Hosting",
            title: `Free Server Deployed · ${validatedPlan.name} (${validatedEgg.label})`,
            fields: {
              User: params.claims.email,
              Discord: profile.discordOauthUsername || "Linked",
              Node: chosenNode!.name,
              ServerID: created.id,
              Batch: config.batchLabel,
              Limits: `${cappedLimits.ramMb}MB RAM · ${cappedLimits.cpuPercent}% CPU · ${cappedLimits.diskMb}MB Disk · IO ${cappedLimits.ioWeight} · Swap 0MB · OOM Enforced`,
              Monitoring: "Strict (Active)",
            },
          }),
        )
        .catch(() => {});

      const mapped = mapFreeServerRow(updated.rows[0]!);
      return {
        ok: true,
        server: { ...mapped, claimedIp: null },
        identifier: created.identifier,
      };
    } catch (err) {
      // Roll back slot reservation so it is immediately released
      await pool.query(`DELETE FROM public.subscriptions WHERE id = $1`, [reservedSubId]).catch(() => {});
      const { sanitizeSecurityError } = await import("@/services/game/server/ptero-security-auditor.server");
      return {
        ok: false,
        code: "PTERO_PROVISION_FAILED",
        status: 502,
        error: sanitizeSecurityError(
          ptero.formatPteroError(err),
          "Game server provisioning failed. Please try again shortly.",
        ),
      };
    }
  } finally {
    lock.release();
  }
}

export async function renewFreeServerForUser(params: {
  claims: MasterSsoClaims;
  serverId: string;
}): Promise<
  | { ok: true; server: FreeServerRecord }
  | { ok: false; code: string; status: number; error: string }
> {
  if (!isValidFreeServerIdentifier(params.serverId)) {
    return { ok: false, code: "INVALID_SERVER_ID", status: 400, error: "Invalid server identifier." };
  }

  const pool = await ensureFreeHostingSchema();
  if (!pool) return { ok: false, code: "DB_UNAVAILABLE", status: 503, error: "Database unavailable." };

  const client = await db.findClientByEmail(params.claims.email).catch(() => null);
  if (!client) return { ok: false, code: "NOT_FOUND", status: 404, error: "Client account not found." };

  const profile = await getClientFreeTierProfile(client.id);
  if (profile.isBanned) {
    return {
      ok: false,
      code: "ACCOUNT_BANNED",
      status: 403,
      error: profile.banReason ? `Account banned: ${profile.banReason}` : "Account restricted.",
    };
  }

  const config = await getFreeHostingConfig();
  if (config.requireDiscordGuild && profile.discordOauthId && config.discordGuildId) {
    const check = await checkDiscordGuildMembership(profile.discordOauthId, config.discordGuildId);
    if (check.checked && !check.inGuild) {
      return {
        ok: false,
        code: "DISCORD_GUILD_REQUIRED",
        status: 403,
        error: "You must stay in the SparrowX Discord server to renew your free server.",
      };
    }
  }

  const cleanServerId = params.serverId.trim();
  const isNumeric = /^\d+$/.test(cleanServerId);
  const findRes = await pool.query<Record<string, unknown>>(
    isNumeric
      ? `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
           FROM public.subscriptions s JOIN public.clients c ON c.id = s.client_id
          WHERE s.client_id = $1 AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired') AND s.ptero_server_id = $2
          LIMIT 1`
      : `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
           FROM public.subscriptions s JOIN public.clients c ON c.id = s.client_id
          WHERE s.client_id = $1 AND s.is_free_tier = TRUE AND s.status IN ('active', 'expired') AND s.id::text = $2
          LIMIT 1`,
    [client.id, isNumeric ? Number(cleanServerId) : cleanServerId],
  );
  const row = findRes.rows[0];
  if (!row) {
    return { ok: false, code: "NOT_FOUND", status: 404, error: "Free game server not found for your account." };
  }

  const current = mapFreeServerRow(row);
  if (!assertFreeServerOwnership(current, { clientId: client.id, email: params.claims.email })) {
    return {
      ok: false,
      code: "FORBIDDEN_SERVER_OWNERSHIP",
      status: 403,
      error: "You do not have permission to renew this server.",
    };
  }

  if (current.pteroServerId && current.status === "expired" && integrations().freePterodactyl) {
    await ptero.unsuspendServer(current.pteroServerId, ptero.getFreePteroTarget()).catch(() => {});
  }

  const updated = await pool.query<Record<string, unknown>>(
    `UPDATE public.subscriptions s
        SET status = 'active',
            expires_at = NOW() + make_interval(days => $2),
            grace_delete_at = NULL,
            discord_left_at = NULL,
            suspended_reason = NULL,
            last_user_login_at = NOW()
       FROM public.clients c
      WHERE s.id = $1 AND s.client_id = $3 AND c.id = s.client_id
      RETURNING s.*, c.email, c.discord_oauth_id, c.discord_oauth_username`,
    [current.subscriptionId, config.renewalDays, client.id],
  );

  const renewed = mapFreeServerRow(updated.rows[0]!);
  return { ok: true, server: { ...renewed, claimedIp: null } };
}

export async function wakeFreeServerForUser(params: {
  claims: MasterSsoClaims;
  serverId: string;
}): Promise<
  | { ok: true; server: FreeServerRecord; started: boolean }
  | { ok: false; code: string; status: number; error: string }
> {
  if (!isValidFreeServerIdentifier(params.serverId)) {
    return { ok: false, code: "INVALID_SERVER_ID", status: 400, error: "Invalid server identifier." };
  }
  const pool = await ensureFreeHostingSchema();
  if (!pool) return { ok: false, code: "DB_UNAVAILABLE", status: 503, error: "Database unavailable." };

  const client = await db.findClientByEmail(params.claims.email).catch(() => null);
  if (!client) return { ok: false, code: "NOT_FOUND", status: 404, error: "Client account not found." };

  const cleanServerId = params.serverId.trim();
  const isNumeric = /^\d+$/.test(cleanServerId);
  const findRes = await pool.query<Record<string, unknown>>(
    isNumeric
      ? `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
           FROM public.subscriptions s JOIN public.clients c ON c.id = s.client_id
          WHERE s.client_id = $1 AND s.is_free_tier = TRUE AND s.status = 'active' AND s.ptero_server_id = $2
          LIMIT 1`
      : `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
           FROM public.subscriptions s JOIN public.clients c ON c.id = s.client_id
          WHERE s.client_id = $1 AND s.is_free_tier = TRUE AND s.status = 'active' AND s.id::text = $2
          LIMIT 1`,
    [client.id, isNumeric ? Number(cleanServerId) : cleanServerId],
  );
  const row = findRes.rows[0];
  if (!row) {
    return { ok: false, code: "NOT_FOUND", status: 404, error: "Active free server not found." };
  }
  const current = mapFreeServerRow(row);
  if (!assertFreeServerOwnership(current, { clientId: client.id, email: params.claims.email })) {
    return {
      ok: false,
      code: "FORBIDDEN_SERVER_OWNERSHIP",
      status: 403,
      error: "You do not have permission to wake this server.",
    };
  }

  let started = false;
  if (current.pteroServerId && integrations().freePterodactyl) {
    const freeTarget = ptero.getFreePteroTarget();
    try {
      const cfg = await ptero.getServerConfig(current.pteroServerId, freeTarget);
      if (cfg.identifier) {
        await ptero.sendServerPowerSignal(cfg.identifier, "start", freeTarget);
        started = true;
      }
    } catch {
      started = false;
    }
  }

  const updated = await pool.query<Record<string, unknown>>(
    `UPDATE public.subscriptions s
        SET hibernated_at = NULL,
            hibernate_reason = NULL,
            idle_empty_since = NULL,
            last_user_login_at = NOW()
       FROM public.clients c
      WHERE s.id = $1 AND s.client_id = $2 AND c.id = s.client_id
      RETURNING s.*, c.email, c.discord_oauth_id, c.discord_oauth_username`,
    [current.subscriptionId, client.id],
  );
  const woke = mapFreeServerRow(updated.rows[0]!);
  return { ok: true, server: { ...woke, claimedIp: null }, started };
}

export async function runFreeHostingLifecycleSweep(): Promise<{
  ok: true;
  suspendedExpired: number;
  discordFlagged: number;
  suspendedDiscord: number;
  deletedPastGrace: number;
  deletedInactive: number;
  stoppedInactiveLogin: number;
  hibernatedEmpty: number;
  markedIdleEmpty: number;
}> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) {
    return {
      ok: true,
      suspendedExpired: 0,
      discordFlagged: 0,
      suspendedDiscord: 0,
      deletedPastGrace: 0,
      deletedInactive: 0,
      stoppedInactiveLogin: 0,
      hibernatedEmpty: 0,
      markedIdleEmpty: 0,
    };
  }
  const config = await getFreeHostingConfig();
  let suspendedExpired = 0;
  let discordFlagged = 0;
  let suspendedDiscord = 0;
  let deletedPastGrace = 0;
  let deletedInactive = 0;
  let stoppedInactiveLogin = 0;
  let hibernatedEmpty = 0;
  let markedIdleEmpty = 0;

  const freeTarget = ptero.getFreePteroTarget();
  const hasFreePanel = integrations().freePterodactyl;

  // Stage A: Suspend expired active free servers & start grace countdown
  const expiredRes = await pool.query<{ id: string; ptero_server_id: number | null; client_id: string }>(
    `SELECT id, ptero_server_id, client_id
       FROM public.subscriptions
      WHERE is_free_tier = TRUE AND status = 'active' AND expires_at < NOW()`,
  );
  for (const srv of expiredRes.rows) {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.suspendServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions
          SET status = 'expired',
              grace_delete_at = NOW() + make_interval(days => $2),
              suspended_reason = 'Renewal expired'
        WHERE id = $1`,
      [srv.id, config.graceDeleteDays],
    );
    suspendedExpired++;
  }

  // Stage B: Discord guild membership check (if bot token + guild ID configured)
  if (config.requireDiscordGuild && env("DISCORD_BOT_TOKEN") && config.discordGuildId) {
    const activeRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      discord_oauth_id: string | null;
      discord_left_at: string | null;
    }>(
      `SELECT s.id, s.ptero_server_id, c.discord_oauth_id, s.discord_left_at
         FROM public.subscriptions s
         JOIN public.clients c ON c.id = s.client_id
        WHERE s.is_free_tier = TRUE AND s.status = 'active' AND c.discord_oauth_id IS NOT NULL`,
    );
    for (const row of activeRes.rows) {
      if (!row.discord_oauth_id) continue;
      const check = await checkDiscordGuildMembership(row.discord_oauth_id, config.discordGuildId);
      if (!check.checked) continue;
      if (check.inGuild) {
        if (row.discord_left_at) {
          await pool.query(`UPDATE public.subscriptions SET discord_left_at = NULL WHERE id = $1`, [row.id]);
        }
        continue;
      }
      if (!row.discord_left_at) {
        await pool.query(`UPDATE public.subscriptions SET discord_left_at = NOW() WHERE id = $1`, [row.id]);
        discordFlagged++;
      } else {
        const leftMs = new Date(row.discord_left_at).getTime();
        if (Date.now() - leftMs >= config.discordLeaveGraceHours * 3600_000) {
          if (row.ptero_server_id && hasFreePanel) {
            await ptero.suspendServer(row.ptero_server_id, freeTarget).catch(() => {});
          }
          await pool.query(
            `UPDATE public.subscriptions
                SET status = 'expired',
                    grace_delete_at = NOW() + make_interval(days => $2),
                    suspended_reason = 'Left SparrowX Discord server'
              WHERE id = $1`,
            [row.id, config.graceDeleteDays],
          );
          suspendedDiscord++;
        }
      }
    }
  }

  // Stage C: Permanently delete free servers past Day-10 grace deadline to recycle slots
  const deleteRes = await pool.query<{ id: string; ptero_server_id: number | null; client_id: string }>(
    `SELECT id, ptero_server_id, client_id
       FROM public.subscriptions
      WHERE is_free_tier = TRUE AND status = 'expired' AND grace_delete_at IS NOT NULL AND grace_delete_at < NOW()`,
  );
  for (const srv of deleteRes.rows) {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.deleteServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions SET status = 'cancelled', suspended_reason = 'Auto-deleted after grace period' WHERE id = $1`,
      [srv.id],
    );
    deletedPastGrace++;
  }

  // Stage D-0 (Free Hosting Only): Auto-delete servers inactive for >= inactivityDeleteDays (default 3 days)
  const stoppedSubIds = new Set<string>();
  if (config.inactivityDeleteDays > 0) {
    const inactiveDelRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      last_user_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, ptero_server_id, last_user_login_at, created_at
         FROM public.subscriptions
        WHERE is_free_tier = TRUE AND status IN ('active', 'expired')`,
    );
    for (const row of inactiveDelRes.rows) {
      if (
        !shouldAutoDeleteForInactivity({
          lastLoginAt: row.last_user_login_at,
          createdAt: row.created_at,
          inactivityDeleteDays: config.inactivityDeleteDays,
        })
      ) {
        continue;
      }
      if (row.ptero_server_id && hasFreePanel) {
        await ptero.deleteServer(row.ptero_server_id, freeTarget).catch(() => {});
      }
      await pool.query(
        `UPDATE public.subscriptions
            SET status = 'cancelled',
                hibernated_at = NULL,
                hibernate_reason = NULL,
                idle_empty_since = NULL,
                suspended_reason = $2
          WHERE id = $1`,
        [
          row.id,
          `Auto-deleted: inactive for ${config.inactivityDeleteDays} days (no dashboard login)`,
        ],
      );
      stoppedSubIds.add(row.id);
      deletedInactive++;
    }
  }

  // Stage D: Free Hosting 12-hour login inactivity auto-stop (graceful stop -> hibernated)
  if (hasFreePanel && config.loginInactivityHours > 0) {
    const inactiveRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      last_user_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, ptero_server_id, last_user_login_at, created_at
         FROM public.subscriptions
        WHERE is_free_tier = TRUE AND status = 'active' AND ptero_server_id IS NOT NULL`,
    );
    for (const row of inactiveRes.rows) {
      if (!row.ptero_server_id || stoppedSubIds.has(row.id)) continue;
      if (
        !shouldAutoStopForLoginInactivity({
          lastLoginAt: row.last_user_login_at,
          createdAt: row.created_at,
          loginInactivityHours: config.loginInactivityHours,
        })
      ) {
        continue;
      }
      try {
        const cfg = await ptero.getServerConfig(row.ptero_server_id, freeTarget);
        if (!cfg.identifier) continue;
        const resources = await ptero.getClientServerResources(cfg.identifier, freeTarget).catch(() => null);
        if (!resources || (resources.state !== "running" && resources.state !== "starting")) continue;
        await ptero.sendServerPowerSignal(cfg.identifier, "stop", freeTarget);
        await pool.query(
          `UPDATE public.subscriptions
              SET hibernated_at = NOW(),
                  hibernate_reason = $2,
                  idle_empty_since = NULL
            WHERE id = $1`,
          [row.id, `Auto-stopped: no login for ${config.loginInactivityHours}h`],
        );
        stoppedSubIds.add(row.id);
        stoppedInactiveLogin++;
      } catch {
        // Skip unreachable server cleanly
      }
    }
  }

  // Stage E: 0-Player Empty Game Server Auto-Hibernate (free tier + optional all game servers)
  if ((hasFreePanel || integrations().pterodactyl) && config.autoHibernateEmpty) {
    const { probeGameServerPlayers } = await import("@/services/game/server/game-player-probe.server");
    const candidatesRes = await pool.query<{
      id: string;
      ptero_server_id: number | null;
      idle_empty_since: string | null;
      is_free_tier: boolean;
    }>(
      config.hibernateAllServers
        ? `SELECT id, ptero_server_id, idle_empty_since, COALESCE(is_free_tier, FALSE) AS is_free_tier
             FROM public.subscriptions
            WHERE status = 'active' AND ptero_server_id IS NOT NULL`
        : `SELECT id, ptero_server_id, idle_empty_since, COALESCE(is_free_tier, FALSE) AS is_free_tier
             FROM public.subscriptions
            WHERE is_free_tier = TRUE AND status = 'active' AND ptero_server_id IS NOT NULL`,
    );
    const paidTarget = ptero.getPaidPteroTarget();
    for (const row of candidatesRes.rows) {
      if (!row.ptero_server_id || stoppedSubIds.has(row.id)) continue;
      if (row.is_free_tier && !hasFreePanel) continue;
      if (!row.is_free_tier && !integrations().pterodactyl) continue;
      const rowTarget = row.is_free_tier ? freeTarget : paidTarget;
      try {
        const cfg = await ptero.getServerConfig(row.ptero_server_id, rowTarget);
        if (!cfg.identifier || !cfg.address) continue;
        const resources = await ptero.getClientServerResources(cfg.identifier, rowTarget).catch(() => null);
        if (!resources || resources.state !== "running") continue;

        const lastColon = cfg.address.lastIndexOf(":");
        if (lastColon <= 0) continue;
        const host = cfg.address.slice(0, lastColon).trim();
        const port = Number(cfg.address.slice(lastColon + 1).trim());
        if (!host || !Number.isInteger(port) || port <= 0) continue;

        const probe = await probeGameServerPlayers({
          host,
          port,
          hint: cfg.eggName,
          timeoutMs: 2000,
        });
        const decision = evaluateEmptyServerHibernate({
          playersOnline: probe.playersOnline,
          idleEmptySince: row.idle_empty_since,
          idleSleepMinutes: config.idleSleepMinutes,
        });

        if (decision === "active") {
          if (row.idle_empty_since) {
            await pool.query(
              `UPDATE public.subscriptions
                  SET idle_empty_since = NULL,
                      hibernated_at = NULL,
                      hibernate_reason = NULL
                WHERE id = $1`,
              [row.id],
            );
          }
        } else if (decision === "mark_idle") {
          await pool.query(
            `UPDATE public.subscriptions SET idle_empty_since = NOW() WHERE id = $1`,
            [row.id],
          );
          markedIdleEmpty++;
        } else if (decision === "hibernate") {
          await ptero.sendServerPowerSignal(cfg.identifier, "stop", rowTarget);
          await pool.query(
            `UPDATE public.subscriptions
                SET hibernated_at = NOW(),
                    hibernate_reason = $2,
                    idle_empty_since = NULL
              WHERE id = $1`,
            [row.id, `Hibernate mode: 0 players for ${config.idleSleepMinutes}m`],
          );
          hibernatedEmpty++;
        }
      } catch {
        // Skip unreachable server cleanly
      }
    }
  }

  return {
    ok: true,
    suspendedExpired,
    discordFlagged,
    suspendedDiscord,
    deletedPastGrace,
    deletedInactive,
    stoppedInactiveLogin,
    hibernatedEmpty,
    markedIdleEmpty,
  };
}

export async function adminListFreeServers(): Promise<FreeServerRecord[]> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT s.*, c.email, c.discord_oauth_id, c.discord_oauth_username
       FROM public.subscriptions s
       JOIN public.clients c ON c.id = s.client_id
      WHERE s.is_free_tier = TRUE AND s.status IN ('active', 'expired')
      ORDER BY s.created_at DESC
      LIMIT 300`,
  );
  return res.rows.map(mapFreeServerRow);
}

export async function adminActionFreeServer(
  subscriptionId: string,
  action: "renew" | "suspend" | "unsuspend" | "delete",
): Promise<{ ok: true; action: string }> {
  const pool = await ensureFreeHostingSchema();
  if (!pool) throw new Error("PostgreSQL is unavailable.");
  const config = await getFreeHostingConfig();

  const res = await pool.query<{ id: string; ptero_server_id: number | null }>(
    `SELECT id, ptero_server_id FROM public.subscriptions WHERE id = $1 AND is_free_tier = TRUE LIMIT 1`,
    [subscriptionId],
  );
  const srv = res.rows[0];
  if (!srv) throw new Error("Free server subscription not found.");

  const freeTarget = ptero.getFreePteroTarget();
  const hasFreePanel = integrations().freePterodactyl;

  if (action === "renew") {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.unsuspendServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions
          SET status = 'active', expires_at = NOW() + make_interval(days => $2),
              grace_delete_at = NULL, discord_left_at = NULL, suspended_reason = NULL
        WHERE id = $1`,
      [srv.id, config.renewalDays],
    );
  } else if (action === "suspend") {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.suspendServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions
          SET status = 'expired', grace_delete_at = NOW() + make_interval(days => $2),
              suspended_reason = 'Suspended by Master Admin'
        WHERE id = $1`,
      [srv.id, config.graceDeleteDays],
    );
  } else if (action === "unsuspend") {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.unsuspendServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions
          SET status = 'active', grace_delete_at = NULL, suspended_reason = NULL
        WHERE id = $1`,
      [srv.id],
    );
  } else if (action === "delete") {
    if (srv.ptero_server_id && hasFreePanel) {
      await ptero.deleteServer(srv.ptero_server_id, freeTarget).catch(() => {});
    }
    await pool.query(
      `UPDATE public.subscriptions SET status = 'cancelled', suspended_reason = 'Deleted by Master Admin' WHERE id = $1`,
      [srv.id],
    );
  }
  return { ok: true, action };
}
