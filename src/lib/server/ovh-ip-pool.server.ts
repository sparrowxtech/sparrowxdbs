import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "./config.server";

const { Pool } = pg;

export type OvhIpStatus = "free" | "assigned" | "reserved";

export interface OvhTunnelIpEntry {
  id: string;
  publicIpv4: string;
  tunnelPrivateIp: string;
  cidrPrefix: number;
  gateway: string;
  bridge: string;
  region: string;
  status: OvhIpStatus;
  assignedServerId?: string | undefined;
  assignedVmid?: number | undefined;
  assignedOwnerEmail?: string | undefined;
  notes?: string | undefined;
  natBound?: boolean | undefined;
  natBoundAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

interface IpPoolDiskState {
  entries: OvhTunnelIpEntry[];
}

const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const BRIDGE_REGEX = /^[a-z][a-z0-9._-]{1,24}$/i;

let pgPoolInstance: pg.Pool | null = null;
let pgSchemaReady = false;
let envSeedApplied = false;

function getDefaultBridge(): string {
  return (env("PROXMOX_BRIDGE") || env("PVE_BRIDGE") || "vmbr1").trim();
}

function getDefaultGateway(): string {
  return (env("PROXMOX_GATEWAY") || env("PVE_GATEWAY") || "10.10.10.1").trim();
}

function getDefaultCidrPrefix(): number {
  const n = Number(env("PROXMOX_TUNNEL_CIDR_PREFIX") || 24);
  return Number.isInteger(n) && n >= 8 && n <= 32 ? n : 24;
}

export interface RegionNetworkDefaults {
  region: string;
  label: string;
  bridge: string;
  gateway: string;
  subnetPrefix: string;
  cidrPrefix: number;
  wgInterface: string;
}

export function normalizeInfraRegion(region?: string): string {
  const raw = (region || "").trim().toLowerCase();
  if (!raw) return "in-mum";
  if (
    raw === "in-bom" ||
    raw === "in-bom1" ||
    raw === "in-mum" ||
    raw === "in-mum1" ||
    raw === "india" ||
    raw === "mumbai" ||
    raw === "in"
  ) {
    return "in-mum";
  }
  if (raw === "sg-sin" || raw === "sg-sin1" || raw === "singapore" || raw === "sg") {
    return "sg-sin";
  }
  if (raw === "au-syd" || raw === "sydney" || raw === "au") {
    return "au-syd";
  }
  return raw.slice(0, 32);
}

function getRegionAliases(canonicalRegion: string): string[] {
  if (canonicalRegion === "in-mum") {
    return ["in-mum", "in-mum1", "in-bom", "in-bom1", "india", "mumbai", "in"];
  }
  if (canonicalRegion === "sg-sin") {
    return ["sg-sin", "sg-sin1", "singapore", "sg"];
  }
  if (canonicalRegion === "au-syd") {
    return ["au-syd", "sydney", "au"];
  }
  return [canonicalRegion];
}

export function getRegionNetworkDefaults(region?: string): RegionNetworkDefaults {
  const canonical = normalizeInfraRegion(region);
  if (canonical === "in-mum") {
    const gateway = (env("PROXMOX_INDIA_GATEWAY") || "10.10.20.1").trim();
    const bridge = (env("PROXMOX_INDIA_BRIDGE") || "vmbr2").trim();
    const subnetPrefix = gateway.replace(/\.\d+$/, "") || "10.10.20";
    return {
      region: "in-mum",
      label: "Mumbai, India",
      bridge,
      gateway,
      subnetPrefix,
      cidrPrefix: 24,
      wgInterface: (env("PROXMOX_INDIA_WG_IF") || "wg-in").trim(),
    };
  }
  if (canonical === "sg-sin") {
    const gateway = getDefaultGateway();
    const bridge = getDefaultBridge();
    const subnetPrefix = gateway.replace(/\.\d+$/, "") || "10.10.10";
    return {
      region: "sg-sin",
      label: "Singapore",
      bridge,
      gateway,
      subnetPrefix,
      cidrPrefix: getDefaultCidrPrefix(),
      wgInterface: (env("PROXMOX_SG_WG_IF") || "wg0").trim(),
    };
  }
  const gateway = getDefaultGateway();
  const bridge = getDefaultBridge();
  const subnetPrefix = gateway.replace(/\.\d+$/, "") || "10.10.10";
  return {
    region: canonical,
    label: canonical === "au-syd" ? "Sydney, Australia" : canonical,
    bridge,
    gateway,
    subnetPrefix,
    cidrPrefix: getDefaultCidrPrefix(),
    wgInterface: "wg0",
  };
}

function getDiskPath(): string {
  const dir = env("SPARROWX_DATA_DIR") || path.join(process.cwd(), "data");
  return path.join(dir, "ovh-ip-pool.json");
}

export function isValidIpv4(ip: string): boolean {
  return IPV4_REGEX.test(ip.trim());
}

function isValidBridge(bridge: string): boolean {
  return BRIDGE_REGEX.test(bridge.trim());
}

function getPgPool(): pg.Pool | null {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return null;
  if (pgPoolInstance) return pgPoolInstance;

  const rawConnStr = env("DATABASE_URL");
  const pgHost = env("POSTGRES_HOST") || env("PGHOST");
  const pgPassword = env("POSTGRES_PASSWORD") || env("PGPASSWORD");

  let useConnStr = rawConnStr;
  if (rawConnStr && pgHost && !/^(127\.0\.0\.1|localhost)$/i.test(pgHost)) {
    try {
      const parsed = new URL(rawConnStr);
      if (/^(127\.0\.0\.1|localhost|::1)$/i.test(parsed.hostname)) {
        useConnStr = undefined;
      }
    } catch {
      // keep rawConnStr if unparseable
    }
  }

  if (!useConnStr && (!pgHost || !pgPassword)) return null;

  pgPoolInstance = useConnStr
    ? new Pool({
        connectionString: useConnStr,
        max: 4,
        connectionTimeoutMillis: 2500,
        query_timeout: 5000,
        statement_timeout: 5000,
      })
    : new Pool({
        host: pgHost,
        port: Number(env("POSTGRES_PORT") || env("PGPORT") || 5432),
        user: env("POSTGRES_USER") || env("PGUSER") || "sparrowx",
        password: pgPassword,
        database: env("POSTGRES_DB") || env("PGDATABASE") || "sparrowx_db",
        max: 4,
        connectionTimeoutMillis: 2500,
        query_timeout: 5000,
        statement_timeout: 5000,
      });
  pgPoolInstance.on("error", () => {
    // Fallback to disk store transparently on transient DB disconnect
  });
  return pgPoolInstance;
}

async function ensurePgTable(pool: pg.Pool): Promise<boolean> {
  if (pgSchemaReady) return true;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.infra_ip_pool (
        id TEXT PRIMARY KEY,
        public_ipv4 TEXT NOT NULL UNIQUE,
        tunnel_private_ip TEXT NOT NULL UNIQUE,
        cidr_prefix INTEGER NOT NULL DEFAULT 24,
        gateway TEXT NOT NULL DEFAULT '10.10.10.1',
        bridge TEXT NOT NULL DEFAULT 'vmbr1',
        region TEXT NOT NULL DEFAULT 'in-mum',
        status TEXT NOT NULL DEFAULT 'free',
        assigned_server_id TEXT,
        assigned_vmid INTEGER,
        assigned_owner_email TEXT,
        notes TEXT,
        nat_bound BOOLEAN NOT NULL DEFAULT FALSE,
        nat_bound_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound_at TIMESTAMPTZ;
    `);
    pgSchemaReady = true;
    return true;
  } catch {
    return false;
  }
}

function readDiskPool(): OvhTunnelIpEntry[] {
  const fp = getDiskPath();
  try {
    if (!fs.existsSync(fp)) return [];
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<IpPoolDiskState>;
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeDiskPool(entries: OvhTunnelIpEntry[]): void {
  const fp = getDiskPath();
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ entries }, null, 2), "utf8");
    fs.renameSync(tmp, fp);
  } catch {
    // Non-fatal in read-only test/sandbox environments
  }
}

function mapPgRow(row: Record<string, unknown>): OvhTunnelIpEntry {
  return {
    id: String(row.id),
    publicIpv4: String(row.public_ipv4),
    tunnelPrivateIp: String(row.tunnel_private_ip),
    cidrPrefix: Number(row.cidr_prefix || 24),
    gateway: String(row.gateway || getDefaultGateway()),
    bridge: String(row.bridge || getDefaultBridge()),
    region: String(row.region || "in-mum"),
    status:
      row.status === "assigned" || row.status === "reserved" ? row.status : "free",
    ...(row.assigned_server_id ? { assignedServerId: String(row.assigned_server_id) } : {}),
    ...(row.assigned_vmid ? { assignedVmid: Number(row.assigned_vmid) } : {}),
    ...(row.assigned_owner_email ? { assignedOwnerEmail: String(row.assigned_owner_email) } : {}),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    ...(row.nat_bound !== undefined ? { natBound: Boolean(row.nat_bound) } : {}),
    ...(row.nat_bound_at ? { natBoundAt: new Date(String(row.nat_bound_at)).toISOString() } : {}),
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

async function syncEntryToPg(entry: OvhTunnelIpEntry): Promise<void> {
  const pool = getPgPool();
  if (!pool || !(await ensurePgTable(pool))) return;
  try {
    await pool.query(
      `
      INSERT INTO public.infra_ip_pool (
        id, public_ipv4, tunnel_private_ip, cidr_prefix, gateway, bridge, region,
        status, assigned_server_id, assigned_vmid, assigned_owner_email, notes, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        assigned_server_id = EXCLUDED.assigned_server_id,
        assigned_vmid = EXCLUDED.assigned_vmid,
        assigned_owner_email = EXCLUDED.assigned_owner_email,
        notes = EXCLUDED.notes,
        updated_at = EXCLUDED.updated_at
      `,
      [
        entry.id,
        entry.publicIpv4,
        entry.tunnelPrivateIp,
        entry.cidrPrefix,
        entry.gateway,
        entry.bridge,
        entry.region,
        entry.status,
        entry.assignedServerId ?? null,
        entry.assignedVmid ?? null,
        entry.assignedOwnerEmail ?? null,
        entry.notes ?? null,
        entry.createdAt,
        entry.updatedAt,
      ],
    );
  } catch {
    // Disk store remains authoritative fallback
  }
}

async function insertDiskEntryToPg(
  pool: pg.Pool,
  entry: OvhTunnelIpEntry,
): Promise<void> {
  await pool.query(
    `
    INSERT INTO public.infra_ip_pool (
      id, public_ipv4, tunnel_private_ip, cidr_prefix, gateway, bridge, region,
      status, assigned_server_id, assigned_vmid, assigned_owner_email, notes,
      nat_bound, nat_bound_at, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
    ON CONFLICT DO NOTHING
    `,
    [
      entry.id,
      entry.publicIpv4,
      entry.tunnelPrivateIp,
      entry.cidrPrefix,
      entry.gateway,
      entry.bridge,
      entry.region,
      entry.status,
      entry.assignedServerId ?? null,
      entry.assignedVmid ?? null,
      entry.assignedOwnerEmail ?? null,
      entry.notes ?? null,
      entry.natBound ?? false,
      entry.natBoundAt ?? null,
      entry.createdAt,
      entry.updatedAt,
    ],
  );
}

/**
 * Parses bulk IP pair lines such as:
 *   51.79.10.11=10.10.20.11
 *   51.79.10.12,10.10.20.12,10.10.20.1,vmbr2,in-mum
 *   51.79.10.13:10.10.20.13
 */
export function parseOvhIpPoolLines(raw: string): Array<{
  publicIpv4: string;
  tunnelPrivateIp: string;
  gateway?: string;
  bridge?: string;
  region?: string;
  notes?: string;
}> {
  const results: Array<{
    publicIpv4: string;
    tunnelPrivateIp: string;
    gateway?: string;
    bridge?: string;
    region?: string;
    notes?: string;
  }> = [];

  const tokens = raw
    .split(/[\r\n;]+/)
    .flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return [];
      // Support comma-separated list of `pub=priv` pairs on a single env line
      if (trimmed.includes("=") && trimmed.includes(",")) {
        return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
      }
      return [trimmed];
    });

  for (const line of tokens) {
    const clean = line.trim();
    if (!clean || clean.startsWith("#")) continue;

    let parts: string[] = [];
    if (clean.includes("=")) {
      parts = clean.split(/[=\s]+/).filter(Boolean);
    } else if (clean.includes("->")) {
      parts = clean.split(/->/).map((s) => s.trim()).filter(Boolean);
    } else if (clean.includes(":")) {
      parts = clean.split(":").map((s) => s.trim()).filter(Boolean);
    } else if (clean.includes(",")) {
      parts = clean.split(",").map((s) => s.trim()).filter(Boolean);
    } else {
      parts = clean.split(/\s+/).filter(Boolean);
    }

    const [publicIpv4, tunnelPrivateIp, gateway, bridge, region, ...restNotes] = parts;
    if (!publicIpv4 || !tunnelPrivateIp) continue;
    if (!isValidIpv4(publicIpv4) || !isValidIpv4(tunnelPrivateIp)) continue;

    results.push({
      publicIpv4: publicIpv4.trim(),
      tunnelPrivateIp: tunnelPrivateIp.trim(),
      ...(gateway && isValidIpv4(gateway) ? { gateway: gateway.trim() } : {}),
      ...(bridge && isValidBridge(bridge) ? { bridge: bridge.trim() } : {}),
      ...(region ? { region: region.trim().slice(0, 32) } : {}),
      ...(restNotes.length > 0 ? { notes: restNotes.join(" ").slice(0, 120) } : {}),
    });
  }

  return results;
}

async function seedFromEnvIfNeeded(): Promise<void> {
  if (envSeedApplied) return;
  envSeedApplied = true;
  const rawSeed = env("SPARROWX_CLOUD_IP_POOL") || env("SPARROWX_OVH_IP_POOL");
  if (!rawSeed) return;
  const parsed = parseOvhIpPoolLines(rawSeed);
  for (const item of parsed) {
    await addOvhTunnelIp({
      ...item,
      notes: item.notes || "Seeded from IP Pool env",
    }).catch(() => {
      // Ignore duplicates when re-seeding
    });
  }
}

export function resetOvhIpPoolForTests(): void {
  envSeedApplied = false;
  pgSchemaReady = false;
  const fp = getDiskPath();
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

export async function listOvhTunnelIps(): Promise<OvhTunnelIpEntry[]> {
  await seedFromEnvIfNeeded();
  const pool = getPgPool();
  if (pool && (await ensurePgTable(pool))) {
    try {
      const res = await pool.query(
        `SELECT * FROM public.infra_ip_pool ORDER BY status ASC, created_at ASC`,
      );
      const rows = res.rows.map((r) => mapPgRow(r as Record<string, unknown>));
      // Mirror PostgreSQL state to disk cache for fast reads
      if (rows.length > 0) {
        writeDiskPool(rows);
        return rows;
      }
      // If Postgres is empty but disk has entries, migrate them with
      // conflict-safe inserts so a stale cache cannot overwrite a concurrent
      // assignment made by another app instance.
      const disk = readDiskPool();
      for (const entry of disk) {
        await insertDiskEntryToPg(pool, entry);
      }
      const migrated = await pool.query(
        `SELECT * FROM public.infra_ip_pool ORDER BY status ASC, created_at ASC`,
      );
      const migratedRows = migrated.rows.map((r) => mapPgRow(r as Record<string, unknown>));
      if (migratedRows.length > 0) writeDiskPool(migratedRows);
      return migratedRows;
    } catch {
      return readDiskPool();
    }
  }
  return readDiskPool();
}

export interface RegionIpPoolCounts {
  total: number;
  free: number;
  natReady: number;
  assigned: number;
  reserved: number;
}

export async function getOvhIpPoolSummary(): Promise<{
  total: number;
  free: number;
  readyToBind: number;
  natReady: number;
  assigned: number;
  reserved: number;
  byRegion: Record<string, RegionIpPoolCounts>;
  entries: OvhTunnelIpEntry[];
}> {
  const entries = await listOvhTunnelIps();
  const freeEntries = entries.filter((e) => e.status === "free");
  const byRegion: Record<string, RegionIpPoolCounts> = {};
  for (const entry of entries) {
    const key = normalizeInfraRegion(entry.region);
    const bucket = byRegion[key] ?? { total: 0, free: 0, natReady: 0, assigned: 0, reserved: 0 };
    bucket.total += 1;
    if (entry.status === "free") {
      bucket.free += 1;
      if (entry.natBound) bucket.natReady += 1;
    } else if (entry.status === "assigned") {
      bucket.assigned += 1;
    } else if (entry.status === "reserved") {
      bucket.reserved += 1;
    }
    byRegion[key] = bucket;
  }
  return {
    total: entries.length,
    free: freeEntries.length,
    readyToBind: freeEntries.length,
    natReady: freeEntries.filter((e) => Boolean(e.natBound)).length,
    assigned: entries.filter((e) => e.status === "assigned").length,
    reserved: entries.filter((e) => e.status === "reserved").length,
    byRegion,
    entries,
  };
}

function isPublicIpv4(ip: string): boolean {
  const clean = ip.trim();
  if (!isValidIpv4(clean)) return false;
  const [o1 = 0, o2 = 0] = clean.split(".").map((part) => Number(part));
  if (o1 === 0 || o1 === 10 || o1 === 127 || o1 >= 224) return false;
  if (o1 === 169 && o2 === 254) return false;
  if (o1 === 192 && o2 === 168) return false;
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return false;
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return false;
  return true;
}

export async function allocateNextTunnelPrivateIp(region?: string): Promise<string | null> {
  const defaults = getRegionNetworkDefaults(region);
  const entries = await listOvhTunnelIps();
  const used = new Set(entries.map((e) => e.tunnelPrivateIp.trim()));
  for (let octet = 10; octet <= 250; octet += 1) {
    const candidate = `${defaults.subnetPrefix}.${octet}`;
    if (!used.has(candidate)) return candidate;
  }
  return null;
}

export async function addOvhTunnelIp(input: {
  publicIpv4: string;
  tunnelPrivateIp?: string;
  cidrPrefix?: number;
  gateway?: string;
  bridge?: string;
  region?: string;
  notes?: string;
}): Promise<{ ok: boolean; entry?: OvhTunnelIpEntry; error?: string }> {
  const publicIpv4 = input.publicIpv4.trim();
  const region = normalizeInfraRegion(input.region);
  const defaults = getRegionNetworkDefaults(region);
  const gateway = (input.gateway?.trim() || defaults.gateway).trim();
  const bridge = (input.bridge?.trim() || defaults.bridge).trim();
  const cidrPrefix =
    typeof input.cidrPrefix === "number" && input.cidrPrefix >= 8 && input.cidrPrefix <= 32
      ? Math.round(input.cidrPrefix)
      : defaults.cidrPrefix;

  if (!isValidIpv4(publicIpv4)) {
    return { ok: false, error: `Invalid Public IPv4 address: ${publicIpv4}` };
  }
  if (!isValidIpv4(gateway)) {
    return { ok: false, error: `Invalid Tunnel Gateway IPv4 address: ${gateway}` };
  }
  if (!isValidBridge(bridge)) {
    return { ok: false, error: `Invalid Proxmox bridge name: ${bridge}` };
  }

  const entries = await listOvhTunnelIps();
  if (entries.some((e) => e.publicIpv4 === publicIpv4)) {
    return { ok: false, error: `Public IPv4 ${publicIpv4} already exists in the SparrowX Cloud IP pool.` };
  }

  let tunnelPrivateIp = (input.tunnelPrivateIp || "").trim();
  if (!tunnelPrivateIp) {
    const used = new Set(entries.map((e) => e.tunnelPrivateIp.trim()));
    for (let octet = 10; octet <= 250; octet += 1) {
      const candidate = `${defaults.subnetPrefix}.${octet}`;
      if (!used.has(candidate)) {
        tunnelPrivateIp = candidate;
        break;
      }
    }
    if (!tunnelPrivateIp) {
      return {
        ok: false,
        error: `No free ${defaults.subnetPrefix}.10..250 tunnel private IPs left for ${region}.`,
      };
    }
  } else if (!isValidIpv4(tunnelPrivateIp)) {
    return { ok: false, error: `Invalid Proxmox Tunnel Private IPv4 address: ${tunnelPrivateIp}` };
  }

  if (entries.some((e) => e.tunnelPrivateIp === tunnelPrivateIp)) {
    return {
      ok: false,
      error: `Tunnel IP ${tunnelPrivateIp} is already mapped to another Public IPv4.`,
    };
  }

  const now = new Date().toISOString();
  const entry: OvhTunnelIpEntry = {
    id: `ovhip_${crypto.randomBytes(6).toString("hex")}`,
    publicIpv4,
    tunnelPrivateIp,
    cidrPrefix,
    gateway,
    bridge,
    region,
    status: "free",
    ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 140) } : {}),
    createdAt: now,
    updatedAt: now,
  };

  entries.push(entry);
  writeDiskPool(entries);
  await syncEntryToPg(entry);
  return { ok: true, entry };
}

export async function markOvhTunnelIpNatBound(
  publicIpv4: string,
): Promise<OvhTunnelIpEntry | null> {
  const cleanIp = publicIpv4.trim();
  if (!isValidIpv4(cleanIp)) return null;
  const entries = await listOvhTunnelIps();
  const target = entries.find((e) => e.publicIpv4 === cleanIp);
  if (!target) return null;

  const now = new Date().toISOString();
  target.natBound = true;
  if (!target.natBoundAt) target.natBoundAt = now;
  target.updatedAt = now;
  writeDiskPool(entries);

  const pool = getPgPool();
  if (pool && (await ensurePgTable(pool))) {
    await pool
      .query(
        `UPDATE public.infra_ip_pool
         SET nat_bound = TRUE,
             nat_bound_at = COALESCE(nat_bound_at, NOW()),
             updated_at = NOW()
         WHERE public_ipv4 = $1`,
        [cleanIp],
      )
      .catch(() => {});
  }
  return target;
}

export async function syncOvhApiAdditionalIps(options?: {
  region?: string;
  primaryExcludeIps?: string[];
}): Promise<{
  ok: boolean;
  configured: boolean;
  discoveredCount: number;
  added: OvhTunnelIpEntry[];
  skipped: string[];
  error?: string;
}> {
  const appKey = (env("OVH_APP_KEY") || "").trim();
  const appSecret = (env("OVH_APP_SECRET") || "").trim();
  const consumerKey = (env("OVH_CONSUMER_KEY") || "").trim();
  if (!appKey || !appSecret || !consumerKey) {
    return {
      ok: false,
      configured: false,
      discoveredCount: 0,
      added: [],
      skipped: [],
      error:
        "OVH API credentials (OVH_APP_KEY, OVH_APP_SECRET, OVH_CONSUMER_KEY) are not configured on the server.",
    };
  }

  const region = normalizeInfraRegion(options?.region || "in-mum");
  const endpointKey = (env("OVH_ENDPOINT") || (region === "in-mum" ? "ca" : "eu"))
    .trim()
    .toLowerCase();
  const endpointBases: Record<string, string> = {
    eu: "https://eu.api.ovh.com/1.0",
    ca: "https://ca.api.ovh.com/1.0",
    ap: "https://ca.api.ovh.com/1.0",
    in: "https://ca.api.ovh.com/1.0",
    us: "https://api.us.ovhcloud.com/1.0",
  };
  const baseUrl = endpointBases[endpointKey] || endpointBases.ca!;

  const fetchJson = async (url: string, headers?: Record<string, string>): Promise<unknown> => {
    const res = await fetch(url, {
      ...(headers ? { headers } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`OVH API HTTP ${res.status}`);
    return res.json();
  };

  let deltaSec = 0;
  try {
    const ovhTime = Number(await fetchJson(`${baseUrl}/auth/time`));
    if (Number.isFinite(ovhTime)) {
      deltaSec = Math.round(ovhTime - Date.now() / 1000);
    }
  } catch {
    deltaSec = 0;
  }

  const ovhGet = async (apiPath: string): Promise<unknown> => {
    const ts = String(Math.floor(Date.now() / 1000) + deltaSec);
    const url = `${baseUrl}${apiPath}`;
    const sigRaw = `${appSecret}+${consumerKey}+GET+${url}++${ts}`;
    const sig = `$1$${crypto.createHash("sha1").update(sigRaw, "utf8").digest("hex")}`;
    return fetchJson(url, {
      "X-Ovh-Application": appKey,
      "X-Ovh-Timestamp": ts,
      "X-Ovh-Signature": sig,
      "X-Ovh-Consumer": consumerKey,
    });
  };

  const discovered = new Set<string>();
  const excluded = new Set(
    [
      env("SPARROWX_PUBLIC_IP"),
      env("OVH_INDIA_GATEWAY_IP"),
      env("OVH_IN_GATEWAY_IP"),
      ...(options?.primaryExcludeIps ?? []),
    ]
      .map((s) => (s || "").trim())
      .filter((s) => isValidIpv4(s)),
  );

  const configuredSvc =
    region === "in-mum"
      ? (env("OVH_INDIA_SERVICE_NAME") || env("OVH_SERVICE_NAME") || "").trim()
      : (env("OVH_SERVICE_NAME") || "").trim();

  let hadSuccess = false;
  try {
    const services = configuredSvc
      ? [configuredSvc]
      : ((await ovhGet("/vps").catch(() => [])) as unknown[]);
    if (Array.isArray(services)) {
      for (const svc of services) {
        const svcName = String(svc || "").trim();
        if (!svcName) continue;
        try {
          const ips = await ovhGet(`/vps/${encodeURIComponent(svcName)}/ips`);
          hadSuccess = true;
          if (Array.isArray(ips)) {
            for (const entry of ips) {
              const ip = String(entry || "").split("/")[0]?.trim() || "";
              if (isPublicIpv4(ip) && !excluded.has(ip)) discovered.add(ip);
            }
          }
        } catch {
          // continue checking remaining services and /ip
        }
      }
    }
  } catch {
    // continue to /ip
  }

  // Always query /ip as well so standalone Additional/Failover IPs are never skipped.
  try {
    const extraIps = await ovhGet("/ip");
    hadSuccess = true;
    if (Array.isArray(extraIps)) {
      for (const entry of extraIps) {
        const ip = String(entry || "").split("/")[0]?.trim() || "";
        if (isPublicIpv4(ip) && !excluded.has(ip)) discovered.add(ip);
      }
    }
  } catch {
    // ignore if /ip scope wasn't granted
  }

  if (!hadSuccess) {
    return {
      ok: false,
      configured: true,
      discoveredCount: 0,
      added: [],
      skipped: [],
      error: "Failed to query OVHcloud API. Verify API keys, endpoint, and read scopes (/vps, /ip).",
    };
  }

  const added: OvhTunnelIpEntry[] = [];
  const skipped: string[] = [];
  for (const publicIpv4 of Array.from(discovered).sort()) {
    const res = await addOvhTunnelIp({
      publicIpv4,
      region,
      notes: "Synced via OVHcloud API",
    });
    if (res.ok && res.entry) {
      added.push(res.entry);
    } else {
      skipped.push(`${publicIpv4} (${res.error || "skipped"})`);
    }
  }

  return {
    ok: true,
    configured: true,
    discoveredCount: discovered.size,
    added,
    skipped,
  };
}

export async function bulkImportOvhTunnelIps(rawText: string, defaults?: {
  gateway?: string;
  bridge?: string;
  region?: string;
}): Promise<{ added: OvhTunnelIpEntry[]; skipped: string[] }> {
  const parsed = parseOvhIpPoolLines(rawText);
  const added: OvhTunnelIpEntry[] = [];
  const skipped: string[] = [];

  for (const item of parsed) {
    const region = normalizeInfraRegion(item.region || defaults?.region || "in-mum");
    const regionDefaults = getRegionNetworkDefaults(region);
    const res = await addOvhTunnelIp({
      publicIpv4: item.publicIpv4,
      tunnelPrivateIp: item.tunnelPrivateIp,
      gateway: item.gateway || defaults?.gateway || regionDefaults.gateway,
      bridge: item.bridge || defaults?.bridge || regionDefaults.bridge,
      region,
      ...(item.notes ? { notes: item.notes } : {}),
    });
    if (res.ok && res.entry) {
      added.push(res.entry);
    } else {
      skipped.push(`${item.publicIpv4} (${res.error || "skipped"})`);
    }
  }

  return { added, skipped };
}

/**
 * Atomically allocates the next free Public IPv4 <-> Proxmox Tunnel IP pair.
 * Strictly matches the requested region (no cross-region fallback) so India VMs
 * always receive Mumbai, India (in-mum / vmbr2) IPs.
 */
export async function allocateOvhTunnelIp(input: {
  serverId: string;
  vmid: number;
  ownerEmail?: string | undefined;
  region?: string | undefined;
}): Promise<OvhTunnelIpEntry | null> {
  await seedFromEnvIfNeeded();
  const now = new Date().toISOString();
  const cleanOwner = input.ownerEmail?.trim().toLowerCase() || undefined;
  const rawRegion = input.region?.trim() || "";
  const targetRegion = rawRegion ? normalizeInfraRegion(rawRegion) : "";
  const regionAliases = targetRegion ? getRegionAliases(targetRegion) : [];

  // PostgreSQL is the authoritative, shared allocator whenever configured.
  // Never fall back to a potentially stale per-host JSON cache after a DB
  // error: two app instances could otherwise allocate the same public IP.
  const pool = getPgPool();
  if (pool) {
    if (!(await ensurePgTable(pool))) return null;
    try {
      // If PostgreSQL was just enabled and is empty, migrate the local pool
      // cache first. listOvhTunnelIps uses conflict-safe inserts for this case.
      await listOvhTunnelIps();
      const res = targetRegion
        ? await pool.query(
            `
            WITH candidate AS (
              SELECT id FROM public.infra_ip_pool
              WHERE status = 'free'
                AND LOWER(region) = ANY($4::text[])
              ORDER BY (CASE WHEN nat_bound IS TRUE THEN 0 ELSE 1 END), created_at ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED
            )
            UPDATE public.infra_ip_pool p
            SET status = 'assigned',
                assigned_server_id = $1,
                assigned_vmid = $2,
                assigned_owner_email = $3,
                updated_at = NOW()
            FROM candidate
            WHERE p.id = candidate.id
            RETURNING p.*
            `,
            [input.serverId, input.vmid, cleanOwner ?? null, regionAliases],
          )
        : await pool.query(
            `
            WITH candidate AS (
              SELECT id FROM public.infra_ip_pool
              WHERE status = 'free'
              ORDER BY (CASE WHEN nat_bound IS TRUE THEN 0 ELSE 1 END), created_at ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED
            )
            UPDATE public.infra_ip_pool p
            SET status = 'assigned',
                assigned_server_id = $1,
                assigned_vmid = $2,
                assigned_owner_email = $3,
                updated_at = NOW()
            FROM candidate
            WHERE p.id = candidate.id
            RETURNING p.*
            `,
            [input.serverId, input.vmid, cleanOwner ?? null],
          );
      if (res.rows[0]) {
        const allocated = mapPgRow(res.rows[0] as Record<string, unknown>);
        const all = await listOvhTunnelIps();
        writeDiskPool(all);
        return allocated;
      }
      return null;
    } catch {
      // Fail closed. A database outage must not enable stale-cache allocation.
      return null;
    }
  }

  const entries = readDiskPool();
  const matchingFree = entries
    .filter(
      (e) =>
        e.status === "free" &&
        (!targetRegion || normalizeInfraRegion(e.region) === targetRegion),
    )
    .sort((a, b) => {
      const natDiff = (b.natBound ? 1 : 0) - (a.natBound ? 1 : 0);
      if (natDiff !== 0) return natDiff;
      return Date.parse(a.createdAt || "") - Date.parse(b.createdAt || "");
    });
  const candidate = matchingFree[0];

  if (!candidate) return null;

  candidate.status = "assigned";
  candidate.assignedServerId = input.serverId;
  candidate.assignedVmid = input.vmid;
  if (cleanOwner) candidate.assignedOwnerEmail = cleanOwner;
  candidate.updatedAt = now;

  writeDiskPool(entries);
  await syncEntryToPg(candidate);
  return candidate;
}

/**
 * Atomically claims a specific free IP pool row (by id or publicIpv4) for a target VM/server.
 * Used by Admin IP Swap / Cross-Region Migration so two requests cannot claim the same IP.
 */
export async function claimSpecificOvhTunnelIp(input: {
  id: string;
  serverId: string;
  vmid: number;
  ownerEmail?: string | undefined;
}): Promise<{ ok: boolean; entry?: OvhTunnelIpEntry; error?: string }> {
  await seedFromEnvIfNeeded();
  const key = input.id.trim();
  if (!key) return { ok: false, error: "Target IP id is required." };
  const cleanOwner = input.ownerEmail?.trim().toLowerCase() || undefined;

  const pool = getPgPool();
  if (pool) {
    if (!(await ensurePgTable(pool))) {
      return { ok: false, error: "IP pool database is temporarily unavailable." };
    }
    try {
      await listOvhTunnelIps();
      const res = await pool.query(
        `
        UPDATE public.infra_ip_pool
        SET status = 'assigned',
            assigned_server_id = $1,
            assigned_vmid = $2,
            assigned_owner_email = $3,
            updated_at = NOW()
        WHERE (id = $4 OR public_ipv4 = $4)
          AND status = 'free'
        RETURNING *
        `,
        [input.serverId, input.vmid, cleanOwner ?? null, key],
      );
      if (res.rows[0]) {
        const claimed = mapPgRow(res.rows[0] as Record<string, unknown>);
        const all = await listOvhTunnelIps();
        writeDiskPool(all);
        return { ok: true, entry: claimed };
      }
      const existing = await pool.query(
        `SELECT status, assigned_vmid, public_ipv4 FROM public.infra_ip_pool WHERE id = $1 OR public_ipv4 = $1 LIMIT 1`,
        [key],
      );
      if (!existing.rows[0]) {
        return { ok: false, error: "Target IP entry not found in IP pool." };
      }
      const row = existing.rows[0] as { status?: string; assigned_vmid?: number; public_ipv4?: string };
      return {
        ok: false,
        error: `Target IP ${row.public_ipv4 || key} is not free (status: ${row.status || "assigned"}${row.assigned_vmid ? `, VMID ${row.assigned_vmid}` : ""}).`,
      };
    } catch {
      return { ok: false, error: "Failed to claim target IP atomically." };
    }
  }

  const entries = readDiskPool();
  const target = entries.find((e) => e.id === key || e.publicIpv4 === key);
  if (!target) {
    return { ok: false, error: "Target IP entry not found in IP pool." };
  }
  if (target.status !== "free") {
    return {
      ok: false,
      error: `Target IP ${target.publicIpv4} is not free (status: ${target.status}${target.assignedVmid ? `, VMID ${target.assignedVmid}` : ""}).`,
    };
  }

  target.status = "assigned";
  target.assignedServerId = input.serverId;
  target.assignedVmid = input.vmid;
  if (cleanOwner) target.assignedOwnerEmail = cleanOwner;
  target.updatedAt = new Date().toISOString();

  writeDiskPool(entries);
  await syncEntryToPg(target);
  return { ok: true, entry: target };
}

export async function releaseOvhTunnelIp(idOrServerId: string): Promise<OvhTunnelIpEntry | null> {
  const key = idOrServerId.trim();
  const entries = await listOvhTunnelIps();
  const target = entries.find(
    (e) => e.id === key || e.assignedServerId === key || e.publicIpv4 === key,
  );
  if (!target) return null;

  target.status = "free";
  delete target.assignedServerId;
  delete target.assignedVmid;
  delete target.assignedOwnerEmail;
  target.updatedAt = new Date().toISOString();

  writeDiskPool(entries);
  await syncEntryToPg(target);
  return target;
}

export async function deleteOvhTunnelIp(id: string): Promise<{ ok: boolean; error?: string }> {
  const entries = await listOvhTunnelIps();
  const target = entries.find((e) => e.id === id);
  if (!target) return { ok: false, error: "IP entry not found." };
  if (target.status !== "free") {
    return {
      ok: false,
      error: `Cannot delete ${target.publicIpv4} while assigned to VMID ${target.assignedVmid ?? "active server"}. Release it first.`,
    };
  }

  const remaining = entries.filter((e) => e.id !== id);
  writeDiskPool(remaining);

  const pool = getPgPool();
  if (pool && (await ensurePgTable(pool))) {
    await pool.query(`DELETE FROM public.infra_ip_pool WHERE id = $1`, [id]).catch(() => {});
  }
  return { ok: true };
}
