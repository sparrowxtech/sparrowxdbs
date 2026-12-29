import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { env } from "@/services/platform/server/config.server";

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
  geoCountryCode?: string | undefined;
  geoCountry?: string | undefined;
  geoCity?: string | undefined;
  geoIsp?: string | undefined;
  geoDetectedRegion?: string | undefined;
  geoScannedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface IpGeoScanResult {
  ok: boolean;
  ip: string;
  region: string;
  countryCode?: string | undefined;
  country?: string | undefined;
  city?: string | undefined;
  isp?: string | undefined;
  source: "ip-api" | "ipwho" | "cache" | "fallback";
}

interface GeoCacheItem {
  value: IpGeoScanResult;
  expiresAt: number;
}

const GEO_CACHE_TTL_MS = 5 * 60 * 1000;
const geoScanCache = new Map<string, GeoCacheItem>();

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
  if (raw === "au-syd" || raw === "sydney" || raw === "au" || raw === "nz") {
    return "au-syd";
  }
  if (
    raw === "eu-fra" ||
    raw === "de-fra" ||
    raw === "frankfurt" ||
    raw === "europe" ||
    raw === "eu" ||
    raw === "fr" ||
    raw === "de" ||
    raw === "uk" ||
    raw === "gb"
  ) {
    return "eu-fra";
  }
  if (
    raw === "us-east" ||
    raw === "us-west" ||
    raw === "usa" ||
    raw === "us" ||
    raw === "ca" ||
    raw === "north-america"
  ) {
    return "us-east";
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
    return ["au-syd", "sydney", "au", "nz"];
  }
  if (canonicalRegion === "eu-fra") {
    return ["eu-fra", "de-fra", "frankfurt", "europe", "eu", "fr", "de", "uk", "gb"];
  }
  if (canonicalRegion === "us-east") {
    return ["us-east", "us-west", "usa", "us", "ca", "north-america"];
  }
  return [canonicalRegion];
}

export function mapCountryToInfraRegion(countryCode?: string): string {
  const cc = (countryCode || "").trim().toUpperCase();
  if (!cc) return "sg-sin";
  if (["IN", "LK", "BD", "NP", "BT", "MV", "PK"].includes(cc)) return "in-mum";
  if (["SG", "MY", "ID", "TH", "VN", "PH", "HK", "JP", "KR", "TW"].includes(cc)) return "sg-sin";
  if (["AU", "NZ"].includes(cc)) return "au-syd";
  if (
    [
      "DE",
      "FR",
      "GB",
      "NL",
      "PL",
      "IT",
      "ES",
      "SE",
      "FI",
      "CH",
      "AT",
      "BE",
      "IE",
      "CZ",
      "PT",
      "NO",
      "DK",
      "RO",
      "BG",
    ].includes(cc)
  ) {
    return "eu-fra";
  }
  if (["US", "CA", "MX"].includes(cc)) return "us-east";
  return "sg-sin";
}

/**
 * Authoritatively maps OVHcloud datacenter / zone identifiers (e.g. "os-bom1", "bom1",
 * "sgp1", "syd1", "gra7", "bhs5") to canonical SparrowX infra regions.
 */
export function mapOvhDatacenterToInfraRegion(zoneOrDc?: string): string | null {
  const clean = (zoneOrDc || "").trim().toLowerCase();
  if (!clean) return null;
  if (/(?:^|[-_\s])(bom|mum|ind|india)\d*(?:$|[-_\s])/.test(clean)) return "in-mum";
  if (/(?:^|[-_\s])(sgp|sin|singapore)\d*(?:$|[-_\s])/.test(clean)) return "sg-sin";
  if (/(?:^|[-_\s])(syd|sydney)\d*(?:$|[-_\s])/.test(clean)) return "au-syd";
  if (/(?:^|[-_\s])(fra|gra|rbx|sbg|lim|eri|lon|waw|de|fr|uk|gb|eu)\d*(?:$|[-_\s])/.test(clean)) {
    return "eu-fra";
  }
  if (/(?:^|[-_\s])(bhs|vin|hil|us|ca)\d*(?:$|[-_\s])/.test(clean)) return "us-east";
  return null;
}

function isProtectedIndiaBridgeEntry(entry: Pick<OvhTunnelIpEntry, "region" | "bridge" | "gateway">): boolean {
  return (
    normalizeInfraRegion(entry.region) === "in-mum" &&
    (entry.bridge === "vmbr2" || entry.gateway.startsWith("10.10.20."))
  );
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
  const labelMap: Record<string, string> = {
    "au-syd": "Sydney, Australia",
    "eu-fra": "Frankfurt, EU",
    "us-east": "US East",
  };
  return {
    region: canonical,
    label: labelMap[canonical] || canonical,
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
        geo_country_code TEXT,
        geo_country TEXT,
        geo_city TEXT,
        geo_isp TEXT,
        geo_detected_region TEXT,
        geo_scanned_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS nat_bound_at TIMESTAMPTZ;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_country_code TEXT;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_country TEXT;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_city TEXT;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_isp TEXT;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_detected_region TEXT;
      ALTER TABLE public.infra_ip_pool ADD COLUMN IF NOT EXISTS geo_scanned_at TIMESTAMPTZ;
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
    ...(row.geo_country_code ? { geoCountryCode: String(row.geo_country_code) } : {}),
    ...(row.geo_country ? { geoCountry: String(row.geo_country) } : {}),
    ...(row.geo_city ? { geoCity: String(row.geo_city) } : {}),
    ...(row.geo_isp ? { geoIsp: String(row.geo_isp) } : {}),
    ...(row.geo_detected_region ? { geoDetectedRegion: String(row.geo_detected_region) } : {}),
    ...(row.geo_scanned_at ? { geoScannedAt: new Date(String(row.geo_scanned_at)).toISOString() } : {}),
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
        status, assigned_server_id, assigned_vmid, assigned_owner_email, notes,
        nat_bound, nat_bound_at,
        geo_country_code, geo_country, geo_city, geo_isp, geo_detected_region, geo_scanned_at,
        created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      ON CONFLICT (id) DO UPDATE SET
        tunnel_private_ip = EXCLUDED.tunnel_private_ip,
        cidr_prefix = EXCLUDED.cidr_prefix,
        gateway = EXCLUDED.gateway,
        bridge = EXCLUDED.bridge,
        region = EXCLUDED.region,
        status = EXCLUDED.status,
        assigned_server_id = EXCLUDED.assigned_server_id,
        assigned_vmid = EXCLUDED.assigned_vmid,
        assigned_owner_email = EXCLUDED.assigned_owner_email,
        notes = EXCLUDED.notes,
        nat_bound = EXCLUDED.nat_bound,
        nat_bound_at = EXCLUDED.nat_bound_at,
        geo_country_code = EXCLUDED.geo_country_code,
        geo_country = EXCLUDED.geo_country,
        geo_city = EXCLUDED.geo_city,
        geo_isp = EXCLUDED.geo_isp,
        geo_detected_region = EXCLUDED.geo_detected_region,
        geo_scanned_at = EXCLUDED.geo_scanned_at,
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
        entry.natBound ?? false,
        entry.natBoundAt ?? null,
        entry.geoCountryCode ?? null,
        entry.geoCountry ?? null,
        entry.geoCity ?? null,
        entry.geoIsp ?? null,
        entry.geoDetectedRegion ?? null,
        entry.geoScannedAt ?? null,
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
      nat_bound, nat_bound_at,
      geo_country_code, geo_country, geo_city, geo_isp, geo_detected_region, geo_scanned_at,
      created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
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
      entry.geoCountryCode ?? null,
      entry.geoCountry ?? null,
      entry.geoCity ?? null,
      entry.geoIsp ?? null,
      entry.geoDetectedRegion ?? null,
      entry.geoScannedAt ?? null,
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
  geoScanCache.clear();
  rememberedOvhEndpoint = undefined;
  ovhTimeDeltaCache = null;
  ovhConnStats.activeEndpoint = undefined;
  ovhConnStats.lastSuccessAt = undefined;
  ovhConnStats.lastErrorAt = undefined;
  ovhConnStats.lastError = undefined;
  ovhConnStats.consecutiveFailures = 0;
  ovhConnStats.lastDiscoveredCount = 0;
  ovhConnStats.retriesSucceeded = 0;
  const fp = getDiskPath();
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

export interface OvhConnectionHealth {
  configured: boolean;
  state: "healthy" | "degraded" | "unconfigured";
  activeEndpoint?: string | undefined;
  lastSuccessAt?: string | undefined;
  lastErrorAt?: string | undefined;
  lastError?: string | undefined;
  consecutiveFailures: number;
  lastDiscoveredCount: number;
  retriesSucceeded: number;
}

const OVH_ENDPOINT_BASES: Record<string, string> = {
  eu: "https://eu.api.ovh.com/1.0",
  ca: "https://ca.api.ovh.com/1.0",
  ap: "https://ca.api.ovh.com/1.0",
  in: "https://ca.api.ovh.com/1.0",
  us: "https://api.us.ovhcloud.com/1.0",
};

let rememberedOvhEndpoint: string | undefined;
let ovhTimeDeltaCache: { endpoint: string; deltaSec: number; expiresAt: number } | null = null;
const ovhConnStats = {
  activeEndpoint: undefined as string | undefined,
  lastSuccessAt: undefined as string | undefined,
  lastErrorAt: undefined as string | undefined,
  lastError: undefined as string | undefined,
  consecutiveFailures: 0,
  lastDiscoveredCount: 0,
  retriesSucceeded: 0,
};

function hasOvhCredentials(): boolean {
  return Boolean(
    (env("OVH_APP_KEY") || "").trim() &&
      (env("OVH_APP_SECRET") || "").trim() &&
      (env("OVH_CONSUMER_KEY") || "").trim(),
  );
}

export function getOvhConnectionHealth(): OvhConnectionHealth {
  const configured = hasOvhCredentials();
  const state: OvhConnectionHealth["state"] = !configured
    ? "unconfigured"
    : ovhConnStats.consecutiveFailures > 0
      ? "degraded"
      : "healthy";
  return {
    configured,
    state,
    ...(ovhConnStats.activeEndpoint ? { activeEndpoint: ovhConnStats.activeEndpoint } : {}),
    ...(ovhConnStats.lastSuccessAt ? { lastSuccessAt: ovhConnStats.lastSuccessAt } : {}),
    ...(ovhConnStats.lastErrorAt ? { lastErrorAt: ovhConnStats.lastErrorAt } : {}),
    ...(ovhConnStats.lastError ? { lastError: ovhConnStats.lastError } : {}),
    consecutiveFailures: ovhConnStats.consecutiveFailures,
    lastDiscoveredCount: ovhConnStats.lastDiscoveredCount,
    retriesSucceeded: ovhConnStats.retriesSucceeded,
  };
}

function getOvhCandidateEndpoints(): string[] {
  const explicit = (env("OVH_ENDPOINT") || "").trim().toLowerCase();
  const canonicalExplicit =
    explicit === "ap" || explicit === "in" ? "ca" : explicit;
  const order: string[] = [];
  if (canonicalExplicit && OVH_ENDPOINT_BASES[canonicalExplicit]) order.push(canonicalExplicit);
  if (rememberedOvhEndpoint && OVH_ENDPOINT_BASES[rememberedOvhEndpoint]) {
    order.push(rememberedOvhEndpoint);
  }
  order.push("ca", "eu", "us");
  return Array.from(new Set(order));
}

function ovhBackoffMs(attempt: number): number {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return attempt === 0 ? 15 : 30;
  }
  const base = attempt === 0 ? 250 : 600;
  return base + Math.floor(Math.random() * 100);
}

async function fetchOvhJsonWithRetry(
  fetchFn: typeof fetch,
  url: string,
  headers?: Record<string, string>,
): Promise<unknown> {
  const maxAttempts = 3;
  let lastErr: Error = new Error("OVH API request failed");
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await fetchFn(url, {
        ...(headers ? { headers } : {}),
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        if (attempt > 0) ovhConnStats.retriesSucceeded += 1;
        return await res.json();
      }
      lastErr = new Error(`OVH API HTTP ${res.status}`);
      // Do NOT retry auth errors on the same endpoint; fail over to next endpoint immediately.
      if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404) {
        throw lastErr;
      }
      const isTransientHttp = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
      if (!isTransientHttp || attempt + 1 >= maxAttempts) {
        throw lastErr;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErr = err instanceof Error ? err : new Error(msg);
      if (/HTTP 40[0134]\b/i.test(msg)) throw lastErr;
      const isTransientNet = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|AbortError|timed out|timeout/i.test(
        msg,
      );
      if (!isTransientNet || attempt + 1 >= maxAttempts) {
        throw lastErr;
      }
    }
    await new Promise((r) => setTimeout(r, ovhBackoffMs(attempt)));
  }
  throw lastErr;
}

/**
 * Safely expands single IPs, /32 entries, and small failover CIDR blocks (/30, /29, /28)
 * capped at 16 IPs per block so large subnets can never flood the pool.
 */
export function expandOvhIpEntry(raw: string): { ips: string[]; skippedNote?: string } {
  const clean = String(raw || "").trim();
  if (!clean) return { ips: [] };
  if (!clean.includes("/")) {
    return isPublicIpv4(clean) ? { ips: [clean] } : { ips: [] };
  }
  const [ipPart = "", prefixPart = ""] = clean.split("/");
  const baseIp = ipPart.trim();
  const prefix = Number(prefixPart.trim());
  if (!isValidIpv4(baseIp) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return { ips: [] };
  }
  if (prefix === 32) {
    return isPublicIpv4(baseIp) ? { ips: [baseIp] } : { ips: [] };
  }
  if (prefix < 28) {
    return { ips: [], skippedNote: `Skipped wide CIDR block ${clean} (> /28)` };
  }
  const octets = baseIp.split(".").map((n) => Number(n));
  const ipInt =
    (((octets[0] ?? 0) << 24) |
      ((octets[1] ?? 0) << 16) |
      ((octets[2] ?? 0) << 8) |
      (octets[3] ?? 0)) >>>
    0;
  const count = Math.min(16, 1 << (32 - prefix));
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  const network = (ipInt & mask) >>> 0;
  const ips: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const val = (network + i) >>> 0;
    const candidate = `${(val >>> 24) & 255}.${(val >>> 16) & 255}.${(val >>> 8) & 255}.${val & 255}`;
    if (isPublicIpv4(candidate)) ips.push(candidate);
  }
  return { ips };
}

export async function probeOvhApiConnection(options?: {
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  configured: boolean;
  endpoint?: string;
  latencyMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  const appKey = (env("OVH_APP_KEY") || "").trim();
  const appSecret = (env("OVH_APP_SECRET") || "").trim();
  const consumerKey = (env("OVH_CONSUMER_KEY") || "").trim();
  if (!appKey || !appSecret || !consumerKey) {
    return {
      ok: false,
      configured: false,
      latencyMs: Date.now() - startedAt,
      error: "OVH API credentials (OVH_APP_KEY, OVH_APP_SECRET, OVH_CONSUMER_KEY) are not configured.",
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  let lastError = "";
  for (const epKey of getOvhCandidateEndpoints()) {
    const baseUrl = OVH_ENDPOINT_BASES[epKey] || OVH_ENDPOINT_BASES.ca!;
    try {
      let deltaSec = 0;
      if (ovhTimeDeltaCache && ovhTimeDeltaCache.endpoint === epKey && ovhTimeDeltaCache.expiresAt > Date.now()) {
        deltaSec = ovhTimeDeltaCache.deltaSec;
      } else {
        try {
          const ovhTime = Number(await fetchOvhJsonWithRetry(fetchFn, `${baseUrl}/auth/time`));
          if (Number.isFinite(ovhTime)) {
            deltaSec = Math.round(ovhTime - Date.now() / 1000);
            ovhTimeDeltaCache = { endpoint: epKey, deltaSec, expiresAt: Date.now() + 10 * 60_000 };
          }
        } catch {
          deltaSec = 0;
        }
      }
      const ts = String(Math.floor(Date.now() / 1000) + deltaSec);
      const url = `${baseUrl}/ip`;
      const sigRaw = `${appSecret}+${consumerKey}+GET+${url}++${ts}`;
      const sig = `$1$${crypto.createHash("sha1").update(sigRaw, "utf8").digest("hex")}`;
      await fetchOvhJsonWithRetry(fetchFn, url, {
        "X-Ovh-Application": appKey,
        "X-Ovh-Timestamp": ts,
        "X-Ovh-Signature": sig,
        "X-Ovh-Consumer": consumerKey,
      });
      rememberedOvhEndpoint = epKey;
      ovhConnStats.activeEndpoint = epKey;
      ovhConnStats.lastSuccessAt = new Date().toISOString();
      ovhConnStats.consecutiveFailures = 0;
      ovhConnStats.lastError = undefined;
      return { ok: true, configured: true, endpoint: epKey, latencyMs: Date.now() - startedAt };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  ovhConnStats.lastErrorAt = new Date().toISOString();
  ovhConnStats.lastError = (lastError || "OVH API unreachable").slice(0, 240);
  ovhConnStats.consecutiveFailures += 1;
  return {
    ok: false,
    configured: true,
    latencyMs: Date.now() - startedAt,
    error: lastError || "Unable to reach OVHcloud API across configured endpoints.",
  };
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

function parseIpAndCidr(raw?: string): { ip: string; cidr?: number } {
  const clean = (raw || "").trim();
  if (!clean) return { ip: "" };
  const [ipPart = "", cidrPart] = clean.split("/");
  const ip = ipPart.trim();
  if (cidrPart !== undefined && cidrPart.trim() !== "") {
    const n = Number(cidrPart.trim());
    if (Number.isInteger(n) && n >= 8 && n <= 32) {
      return { ip, cidr: n };
    }
  }
  return { ip };
}

function applyGeoToEntry(entry: OvhTunnelIpEntry, geo: IpGeoScanResult): void {
  const now = new Date().toISOString();
  if (geo.countryCode) entry.geoCountryCode = geo.countryCode;
  if (geo.country) entry.geoCountry = geo.country;
  if (geo.city) entry.geoCity = geo.city;
  if (geo.isp) entry.geoIsp = geo.isp;
  if (geo.ok) entry.geoDetectedRegion = geo.region;
  entry.geoScannedAt = now;
}

export async function detectInfraRegionByIpGeo(
  ip: string,
  options?: { fallbackRegion?: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<IpGeoScanResult> {
  const { ip: cleanIp } = parseIpAndCidr(ip);
  const fallback = normalizeInfraRegion(options?.fallbackRegion || "in-mum");
  if (!isPublicIpv4(cleanIp)) {
    return { ok: false, ip: cleanIp, region: fallback, source: "fallback" };
  }

  if (
    (Boolean(process.env.VITEST) || process.env.NODE_ENV === "test") &&
    !options?.fetchImpl &&
    process.env.SPARROWX_ENABLE_TEST_GEOIP !== "1"
  ) {
    return { ok: false, ip: cleanIp, region: fallback, source: "fallback" };
  }

  if (!options?.fetchImpl) {
    const cached = geoScanCache.get(cleanIp);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.value, source: "cache" };
    }
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 2500;

  // Provider 1: ip-api.com
  try {
    const res = await fetchFn(
      `http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,country,countryCode,city,isp,org`,
      { signal: AbortSignal.timeout(timeoutMs) },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        status?: string;
        country?: string;
        countryCode?: string;
        city?: string;
        isp?: string;
        org?: string;
      };
      if (data.status === "success" && data.countryCode) {
        const result: IpGeoScanResult = {
          ok: true,
          ip: cleanIp,
          region: mapCountryToInfraRegion(data.countryCode),
          countryCode: String(data.countryCode).trim().toUpperCase(),
          ...(data.country ? { country: String(data.country).trim().slice(0, 80) } : {}),
          ...(data.city ? { city: String(data.city).trim().slice(0, 80) } : {}),
          ...(data.isp || data.org
            ? { isp: String(data.isp || data.org).trim().slice(0, 120) }
            : {}),
          source: "ip-api",
        };
        if (!options?.fetchImpl) {
          geoScanCache.set(cleanIp, { value: result, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
        }
        return result;
      }
    }
  } catch {
    // fall through to secondary GeoIP provider
  }

  // Provider 2: ipwho.is fallback
  try {
    const res = await fetchFn(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        success?: boolean;
        country?: string;
        country_code?: string;
        city?: string;
        connection?: { isp?: string; org?: string };
      };
      if (data.success === true && data.country_code) {
        const ispRaw = data.connection?.isp || data.connection?.org;
        const result: IpGeoScanResult = {
          ok: true,
          ip: cleanIp,
          region: mapCountryToInfraRegion(data.country_code),
          countryCode: String(data.country_code).trim().toUpperCase(),
          ...(data.country ? { country: String(data.country).trim().slice(0, 80) } : {}),
          ...(data.city ? { city: String(data.city).trim().slice(0, 80) } : {}),
          ...(ispRaw ? { isp: String(ispRaw).trim().slice(0, 120) } : {}),
          source: "ipwho",
        };
        if (!options?.fetchImpl) {
          geoScanCache.set(cleanIp, { value: result, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
        }
        return result;
      }
    }
  } catch {
    // fallback below
  }

  return { ok: false, ip: cleanIp, region: fallback, source: "fallback" };
}

export async function reconcilePoolRegionsByGeo(options?: {
  includeAssigned?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  scannedCount: number;
  updatedCount: number;
  updates: Array<{
    id: string;
    publicIpv4: string;
    previousRegion: string;
    nextRegion: string;
    geoCountryCode?: string;
    geoCity?: string;
    geoIsp?: string;
  }>;
  failures: string[];
}> {
  const entries = await listOvhTunnelIps();
  const targets = entries.filter((e) => (options?.includeAssigned ? true : e.status === "free"));
  const updates: Array<{
    id: string;
    publicIpv4: string;
    previousRegion: string;
    nextRegion: string;
    geoCountryCode?: string;
    geoCity?: string;
    geoIsp?: string;
  }> = [];
  const failures: string[] = [];
  const modifiedEntries: OvhTunnelIpEntry[] = [];
  const BATCH_SIZE = 5;

  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (entry) => ({
        entry,
        geo: await detectInfraRegionByIpGeo(entry.publicIpv4, {
          fallbackRegion: entry.region,
          ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        }),
      })),
    );
    for (const { entry, geo } of results) {
      const previousRegion = normalizeInfraRegion(entry.region);
      let changed = false;
      if (geo.ok) {
        const hadSameMeta =
          entry.geoCountryCode === geo.countryCode &&
          entry.geoCity === geo.city &&
          entry.geoIsp === geo.isp &&
          entry.geoDetectedRegion === geo.region;
        applyGeoToEntry(entry, geo);
        if (!hadSameMeta) changed = true;
        if (previousRegion !== geo.region) {
          // Protect Mumbai India (vmbr2 / 10.10.20.x) entries from being re-tagged away
          // solely by third-party GeoIP (OVH WHOIS often lists Indian IPs under FR/CA).
          if (isProtectedIndiaBridgeEntry(entry) && geo.region !== "in-mum") {
            entry.updatedAt = new Date().toISOString();
            changed = true;
          } else {
            // Preserve tunnelPrivateIp, gateway, bridge, and natBound so existing NAT rules never break.
            entry.region = geo.region;
            entry.updatedAt = new Date().toISOString();
            changed = true;
            updates.push({
              id: entry.id,
              publicIpv4: entry.publicIpv4,
              previousRegion,
              nextRegion: geo.region,
              ...(geo.countryCode ? { geoCountryCode: geo.countryCode } : {}),
              ...(geo.city ? { geoCity: geo.city } : {}),
              ...(geo.isp ? { geoIsp: geo.isp } : {}),
            });
          }
        }
      } else {
        failures.push(entry.publicIpv4);
      }
      if (changed) modifiedEntries.push(entry);
    }
  }

  if (modifiedEntries.length > 0) {
    writeDiskPool(entries);
    for (const entry of modifiedEntries) {
      await syncEntryToPg(entry);
    }
  }

  return {
    scannedCount: targets.length,
    updatedCount: updates.length,
    updates,
    failures,
  };
}

export async function adoptFreeIpForRegion(targetRegion: string): Promise<{
  ok: boolean;
  entry?: OvhTunnelIpEntry;
  previousRegion?: string;
  error?: string;
}> {
  const normTarget = normalizeInfraRegion(targetRegion);
  const entries = await listOvhTunnelIps();
  const candidates = entries
    .filter((e) => e.status === "free")
    .sort((a, b) => {
      const natDiff = (b.natBound ? 1 : 0) - (a.natBound ? 1 : 0);
      if (natDiff !== 0) return natDiff;
      return Date.parse(a.createdAt || "") - Date.parse(b.createdAt || "");
    });
  const target = candidates[0];
  if (!target) {
    return { ok: false, error: "No free IPv4 addresses available in any region." };
  }

  const previousRegion = normalizeInfraRegion(target.region);
  if (previousRegion !== normTarget) {
    target.region = normTarget;
    const tag = "Admin force-adapted region";
    const nextNotes = target.notes
      ? target.notes.includes(tag)
        ? target.notes
        : `${target.notes} · ${tag}`
      : tag;
    target.notes = nextNotes.slice(0, 140);
    target.updatedAt = new Date().toISOString();
    writeDiskPool(entries);
    await syncEntryToPg(target);
  }

  return { ok: true, entry: target, previousRegion };
}

export async function addOvhTunnelIp(input: {
  publicIpv4: string;
  tunnelPrivateIp?: string;
  cidrPrefix?: number;
  gateway?: string;
  bridge?: string;
  region?: string;
  notes?: string;
  force?: boolean;
  autoGeoRegion?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  entry?: OvhTunnelIpEntry;
  updated?: boolean;
  geoDetected?: IpGeoScanResult;
  error?: string;
}> {
  const publicIpv4 = parseIpAndCidr(input.publicIpv4).ip;
  if (!isValidIpv4(publicIpv4)) {
    return { ok: false, error: `Invalid Public IPv4 address: ${publicIpv4}` };
  }

  const rawTunnel = parseIpAndCidr(input.tunnelPrivateIp);
  const rawGateway = parseIpAndCidr(input.gateway);
  let explicitTunnelIp = rawTunnel.ip;
  let explicitGatewayIp = rawGateway.ip;
  let gatewayWasReassignedToTunnel = false;

  // Smart recovery: if admin pasted a host IP like `10.10.10.11/24` in Gateway while leaving Tunnel IP blank,
  // treat it as the tunnel private IP and derive the `.1` gateway automatically.
  if (!explicitTunnelIp && isValidIpv4(explicitGatewayIp)) {
    const octets = explicitGatewayIp.split(".").map((n) => Number(n));
    const lastOctet = octets[3] ?? 0;
    if (lastOctet >= 10 && lastOctet <= 250) {
      explicitTunnelIp = explicitGatewayIp;
      explicitGatewayIp = `${octets[0]}.${octets[1]}.${octets[2]}.1`;
      gatewayWasReassignedToTunnel = true;
    }
  }

  const rawRegionInput = (input.region || "").trim().toLowerCase();
  const shouldAutoGeo = rawRegionInput === "auto" || input.autoGeoRegion === true;
  let geoDetected: IpGeoScanResult | undefined;
  let region: string;
  if (shouldAutoGeo) {
    geoDetected = await detectInfraRegionByIpGeo(publicIpv4, {
      fallbackRegion: "in-mum",
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    });
    region = geoDetected.region;
  } else {
    region = normalizeInfraRegion(input.region);
  }

  const defaults = getRegionNetworkDefaults(region);
  const gateway = (explicitGatewayIp || defaults.gateway).trim();
  const bridge = (input.bridge?.trim() || defaults.bridge).trim();
  const parsedCidr = rawTunnel.cidr ?? rawGateway.cidr;
  const cidrPrefix =
    typeof input.cidrPrefix === "number" &&
    Number.isFinite(input.cidrPrefix) &&
    input.cidrPrefix >= 8 &&
    input.cidrPrefix <= 32
      ? Math.round(input.cidrPrefix)
      : parsedCidr ?? defaults.cidrPrefix;

  if (!isValidIpv4(gateway)) {
    return { ok: false, error: `Invalid Tunnel Gateway IPv4 address: ${gateway}` };
  }
  if (!isValidBridge(bridge)) {
    return { ok: false, error: `Invalid Proxmox bridge name: ${bridge}` };
  }

  const entries = await listOvhTunnelIps();
  const existing = entries.find((e) => e.publicIpv4 === publicIpv4);
  if (existing) {
    if (!input.force) {
      return {
        ok: false,
        error: `Public IPv4 ${publicIpv4} already exists in the SparrowX Cloud IP pool.`,
      };
    }
    if (existing.status === "assigned") {
      return {
        ok: false,
        error: `Public IPv4 ${publicIpv4} is currently assigned to VMID ${existing.assignedVmid ?? "active server"}. Swap or release it first.`,
      };
    }

    let nextTunnelIp = existing.tunnelPrivateIp;
    if (explicitTunnelIp) {
      if (!isValidIpv4(explicitTunnelIp)) {
        return {
          ok: false,
          error: `Invalid Proxmox Tunnel Private IPv4 address: ${explicitTunnelIp}`,
        };
      }
      if (entries.some((e) => e.id !== existing.id && e.tunnelPrivateIp === explicitTunnelIp)) {
        return {
          ok: false,
          error: `Tunnel IP ${explicitTunnelIp} is already mapped to another Public IPv4.`,
        };
      }
      nextTunnelIp = explicitTunnelIp;
    }

    const tunnelChanged = nextTunnelIp !== existing.tunnelPrivateIp;
    existing.region = region;
    existing.tunnelPrivateIp = nextTunnelIp;
    if (tunnelChanged) {
      existing.natBound = false;
      delete existing.natBoundAt;
    }
    if (typeof input.cidrPrefix === "number" || parsedCidr !== undefined) {
      existing.cidrPrefix = cidrPrefix;
    }
    if (explicitGatewayIp && !gatewayWasReassignedToTunnel) {
      existing.gateway = explicitGatewayIp;
    } else if (!existing.natBound) {
      existing.gateway = gateway;
    }
    if (input.bridge?.trim()) {
      existing.bridge = input.bridge.trim();
    } else if (!existing.natBound) {
      existing.bridge = bridge;
    }
    if (geoDetected) applyGeoToEntry(existing, geoDetected);
    if (input.notes?.trim()) existing.notes = input.notes.trim().slice(0, 140);
    existing.updatedAt = new Date().toISOString();

    writeDiskPool(entries);
    await syncEntryToPg(existing);
    return {
      ok: true,
      entry: existing,
      updated: true,
      ...(geoDetected ? { geoDetected } : {}),
    };
  }

  let tunnelPrivateIp = explicitTunnelIp;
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
  if (geoDetected) applyGeoToEntry(entry, geoDetected);

  entries.push(entry);
  writeDiskPool(entries);
  await syncEntryToPg(entry);
  return {
    ok: true,
    entry,
    updated: false,
    ...(geoDetected ? { geoDetected } : {}),
  };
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
  adaptRegionByGeo?: boolean;
  primaryExcludeIps?: string[];
  fetchImpl?: typeof fetch;
  force?: boolean;
}): Promise<{
  ok: boolean;
  configured: boolean;
  discoveredCount: number;
  added: OvhTunnelIpEntry[];
  updated: OvhTunnelIpEntry[];
  geoAdaptedCount: number;
  skipped: string[];
  endpointUsed?: string;
  warning?: string;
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
      updated: [],
      geoAdaptedCount: 0,
      skipped: [],
      error:
        "OVH API credentials (OVH_APP_KEY, OVH_APP_SECRET, OVH_CONSUMER_KEY) are not configured on the server.",
    };
  }

  const rawRegionOpt = (options?.region || "").trim().toLowerCase();
  const fallbackRegion =
    rawRegionOpt && rawRegionOpt !== "auto" ? normalizeInfraRegion(rawRegionOpt) : "in-mum";
  const adaptRegionByGeo = options?.adaptRegionByGeo !== false;
  const fetchFn = options?.fetchImpl ?? fetch;
  const candidateEndpoints = getOvhCandidateEndpoints();

  const excluded = new Set(
    [
      env("SPARROWX_PUBLIC_IP"),
      env("OVH_INDIA_GATEWAY_IP"),
      env("OVH_IN_GATEWAY_IP"),
      env("OVH_SG_GATEWAY_IP"),
      ...(options?.primaryExcludeIps ?? []),
    ]
      .map((s) => (s || "").trim())
      .filter((s) => isValidIpv4(s)),
  );

  const configuredSvc =
    fallbackRegion === "in-mum"
      ? (env("OVH_INDIA_SERVICE_NAME") || env("OVH_SERVICE_NAME") || "").trim()
      : (env("OVH_SERVICE_NAME") || "").trim();

  const discovered = new Set<string>();
  const ovhRegionByIp = new Map<string, string>();
  const rawCidrByIp = new Map<string, string>();
  const cidrSkipped: string[] = [];
  let hadSuccess = false;
  let endpointUsed: string | undefined;
  let lastError = "";

  for (const epKey of candidateEndpoints) {
    const baseUrl = OVH_ENDPOINT_BASES[epKey] || OVH_ENDPOINT_BASES.ca!;
    let deltaSec = 0;
    if (
      ovhTimeDeltaCache &&
      ovhTimeDeltaCache.endpoint === epKey &&
      ovhTimeDeltaCache.expiresAt > Date.now()
    ) {
      deltaSec = ovhTimeDeltaCache.deltaSec;
    } else {
      try {
        const ovhTime = Number(await fetchOvhJsonWithRetry(fetchFn, `${baseUrl}/auth/time`));
        if (Number.isFinite(ovhTime)) {
          deltaSec = Math.round(ovhTime - Date.now() / 1000);
          ovhTimeDeltaCache = { endpoint: epKey, deltaSec, expiresAt: Date.now() + 10 * 60_000 };
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        deltaSec = 0;
      }
    }

    const ovhGet = async (apiPath: string): Promise<unknown> => {
      const ts = String(Math.floor(Date.now() / 1000) + deltaSec);
      const url = `${baseUrl}${apiPath}`;
      const sigRaw = `${appSecret}+${consumerKey}+GET+${url}++${ts}`;
      const sig = `$1$${crypto.createHash("sha1").update(sigRaw, "utf8").digest("hex")}`;
      return fetchOvhJsonWithRetry(fetchFn, url, {
        "X-Ovh-Application": appKey,
        "X-Ovh-Timestamp": ts,
        "X-Ovh-Signature": sig,
        "X-Ovh-Consumer": consumerKey,
      });
    };

    const collectIps = (payload: unknown, authoritativeRegion?: string | null): void => {
      if (!Array.isArray(payload)) return;
      for (const entry of payload) {
        const rawEntry = String(entry || "").trim();
        const expanded = expandOvhIpEntry(rawEntry);
        if (expanded.skippedNote) cidrSkipped.push(expanded.skippedNote);
        for (const ip of expanded.ips) {
          if (!excluded.has(ip)) {
            discovered.add(ip);
            if (rawEntry && !rawCidrByIp.has(ip)) rawCidrByIp.set(ip, rawEntry);
            if (authoritativeRegion && !ovhRegionByIp.has(ip)) {
              ovhRegionByIp.set(ip, authoritativeRegion);
            }
          }
        }
      }
    };

    let epHadSuccess = false;
    const [vpsListRes, dedicatedListRes, extraIpRes] = await Promise.allSettled([
      ovhGet("/vps"),
      ovhGet("/dedicated/server"),
      ovhGet("/ip"),
    ]);

    if (extraIpRes.status === "fulfilled") {
      epHadSuccess = true;
      collectIps(extraIpRes.value);
    } else if (extraIpRes.reason) {
      lastError = extraIpRes.reason instanceof Error ? extraIpRes.reason.message : String(extraIpRes.reason);
    }

    const vpsServices = new Set<string>();
    if (configuredSvc) vpsServices.add(configuredSvc);
    if (vpsListRes.status === "fulfilled" && Array.isArray(vpsListRes.value)) {
      epHadSuccess = true;
      for (const svc of vpsListRes.value.slice(0, 12)) {
        const svcName = String(svc || "").trim();
        if (svcName) vpsServices.add(svcName);
      }
    } else if (vpsListRes.status === "rejected" && vpsListRes.reason) {
      lastError = vpsListRes.reason instanceof Error ? vpsListRes.reason.message : String(vpsListRes.reason);
    }

    const serviceZoneTasks: Promise<void>[] = [];
    for (const svcName of Array.from(vpsServices).slice(0, 12)) {
      serviceZoneTasks.push(
        (async () => {
          const [metaRes, ipsRes] = await Promise.allSettled([
            ovhGet(`/vps/${encodeURIComponent(svcName)}`),
            ovhGet(`/vps/${encodeURIComponent(svcName)}/ips`),
          ]);
          let svcRegion: string | null = null;
          if (metaRes.status === "fulfilled" && metaRes.value && typeof metaRes.value === "object") {
            const meta = metaRes.value as { zone?: unknown; model?: { datacenter?: unknown } };
            svcRegion =
              mapOvhDatacenterToInfraRegion(typeof meta.zone === "string" ? meta.zone : undefined) ||
              mapOvhDatacenterToInfraRegion(
                typeof meta.model?.datacenter === "string" ? meta.model.datacenter : undefined,
              );
          }
          if (ipsRes.status === "fulfilled") {
            epHadSuccess = true;
            collectIps(ipsRes.value, svcRegion);
          }
        })(),
      );
    }

    if (dedicatedListRes.status === "fulfilled" && Array.isArray(dedicatedListRes.value)) {
      epHadSuccess = true;
      for (const svc of dedicatedListRes.value.slice(0, 12)) {
        const svcName = String(svc || "").trim();
        if (!svcName) continue;
        serviceZoneTasks.push(
          (async () => {
            const [metaRes, ipsRes] = await Promise.allSettled([
              ovhGet(`/dedicated/server/${encodeURIComponent(svcName)}`),
              ovhGet(`/dedicated/server/${encodeURIComponent(svcName)}/ips`),
            ]);
            let svcRegion: string | null = null;
            if (metaRes.status === "fulfilled" && metaRes.value && typeof metaRes.value === "object") {
              const meta = metaRes.value as { datacenter?: unknown };
              svcRegion = mapOvhDatacenterToInfraRegion(
                typeof meta.datacenter === "string" ? meta.datacenter : undefined,
              );
            }
            if (ipsRes.status === "fulfilled") {
              epHadSuccess = true;
              collectIps(ipsRes.value, svcRegion);
            }
          })(),
        );
      }
    }

    if (serviceZoneTasks.length > 0) {
      await Promise.allSettled(serviceZoneTasks);
    }

    // Best-effort /ip/{ip} metadata lookup for standalone failover IPs lacking service zone
    const ipsNeedingMeta = Array.from(discovered)
      .filter((ip) => !ovhRegionByIp.has(ip))
      .slice(0, 24);
    if (ipsNeedingMeta.length > 0) {
      await Promise.allSettled(
        ipsNeedingMeta.map(async (ip) => {
          const rawCidr = rawCidrByIp.get(ip) || `${ip}/32`;
          const detail = await ovhGet(`/ip/${encodeURIComponent(rawCidr)}`);
          if (!detail || typeof detail !== "object") return;
          const d = detail as { country?: unknown; routedTo?: { serviceName?: unknown } };
          if (typeof d.country !== "string" && !d.routedTo) return;
          const mappedCountry =
            typeof d.country === "string" && d.country.trim().length === 2
              ? mapCountryToInfraRegion(d.country.trim().toUpperCase())
              : null;
          const mappedRouted =
            typeof d.routedTo?.serviceName === "string"
              ? mapOvhDatacenterToInfraRegion(d.routedTo.serviceName)
              : null;
          const resolved = mappedRouted || mappedCountry;
          if (resolved) ovhRegionByIp.set(ip, resolved);
        }),
      );
    }

    if (epHadSuccess) {
      hadSuccess = true;
      endpointUsed = epKey;
      break;
    }
  }

  if (!hadSuccess) {
    ovhConnStats.lastErrorAt = new Date().toISOString();
    ovhConnStats.lastError = (lastError || "Failed to query OVHcloud API").slice(0, 240);
    ovhConnStats.consecutiveFailures += 1;
    return {
      ok: false,
      configured: true,
      discoveredCount: 0,
      added: [],
      updated: [],
      geoAdaptedCount: 0,
      skipped: [],
      error: lastError
        ? `OVHcloud API sync failed (${lastError}). Verify API keys, endpoint, and read scopes (/vps, /dedicated/server, /ip).`
        : "Failed to query OVHcloud API. Verify API keys, endpoint, and read scopes (/vps, /dedicated/server, /ip).",
    };
  }

  rememberedOvhEndpoint = endpointUsed;
  ovhConnStats.activeEndpoint = endpointUsed;
  ovhConnStats.lastSuccessAt = new Date().toISOString();
  ovhConnStats.consecutiveFailures = 0;
  ovhConnStats.lastError = undefined;
  ovhConnStats.lastDiscoveredCount = discovered.size;

  const added: OvhTunnelIpEntry[] = [];
  const updated: OvhTunnelIpEntry[] = [];
  const skipped: string[] = [...cidrSkipped];
  let geoAdaptedCount = 0;

  const sortedIps = Array.from(discovered).sort();
  const geoResults = new Map<string, IpGeoScanResult>();
  if (adaptRegionByGeo && sortedIps.length > 0) {
    const BATCH_SIZE = 5;
    for (let i = 0; i < sortedIps.length; i += BATCH_SIZE) {
      const batch = sortedIps.slice(i, i + BATCH_SIZE);
      const scanned = await Promise.all(
        batch.map(async (ip) => ({
          ip,
          geo: await detectInfraRegionByIpGeo(ip, {
            fallbackRegion,
            ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          }),
        })),
      );
      for (const { ip, geo } of scanned) {
        geoResults.set(ip, geo);
      }
    }
  }

  const currentEntries = await listOvhTunnelIps();
  const existingByIp = new Map(currentEntries.map((e) => [e.publicIpv4, e]));

  for (const publicIpv4 of sortedIps) {
    const ovhDcRegion = ovhRegionByIp.get(publicIpv4);
    const geo = geoResults.get(publicIpv4);
    const targetRegion = ovhDcRegion || (geo?.ok ? geo.region : fallbackRegion);
    const existing = existingByIp.get(publicIpv4);

    if (existing) {
      if (existing.status === "free" && (ovhDcRegion || geo?.ok)) {
        const prevRegion = normalizeInfraRegion(existing.region);
        const sameMeta =
          !geo?.ok ||
          (existing.geoCountryCode === geo.countryCode &&
            existing.geoCity === geo.city &&
            existing.geoIsp === geo.isp &&
            existing.geoDetectedRegion === geo.region);
        if (geo?.ok) applyGeoToEntry(existing, geo);
        const allowRegionChange =
          prevRegion !== targetRegion &&
          (Boolean(ovhDcRegion) || !isProtectedIndiaBridgeEntry(existing) || targetRegion === "in-mum");
        if (allowRegionChange) {
          existing.region = targetRegion;
          existing.updatedAt = new Date().toISOString();
          geoAdaptedCount += 1;
          updated.push(existing);
          writeDiskPool(currentEntries);
          await syncEntryToPg(existing);
          continue;
        } else if (!sameMeta) {
          writeDiskPool(currentEntries);
          await syncEntryToPg(existing);
        }
      }
      skipped.push(`${publicIpv4} (already in pool)`);
      continue;
    }

    const res = await addOvhTunnelIp({
      publicIpv4,
      region: targetRegion,
      notes: ovhDcRegion
        ? `Synced via OVH API (DC: ${ovhDcRegion})`
        : geo?.ok
          ? `Synced via OVH API (${geo.countryCode || targetRegion}${geo.city ? ` · ${geo.city}` : ""})`
          : "Synced via OVHcloud API",
      ...(options?.force ? { force: true } : {}),
      ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    if (res.ok && res.entry) {
      if (geo) {
        applyGeoToEntry(res.entry, geo);
        const refreshed = await listOvhTunnelIps();
        const match = refreshed.find((e) => e.id === res.entry!.id);
        if (match) {
          applyGeoToEntry(match, geo);
          writeDiskPool(refreshed);
          await syncEntryToPg(match);
          res.entry = match;
        }
      }
      added.push(res.entry);
      existingByIp.set(publicIpv4, res.entry);
    } else {
      skipped.push(`${publicIpv4} (${res.error || "skipped"})`);
    }
  }

  return {
    ok: true,
    configured: true,
    discoveredCount: discovered.size,
    added,
    updated,
    geoAdaptedCount,
    skipped,
    ...(endpointUsed ? { endpointUsed } : {}),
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

export async function bindOvhTunnelIpToDiscoveredVm(
  id: string,
  input: { serverId: string; vmid: number; ownerEmail?: string | undefined },
): Promise<OvhTunnelIpEntry | null> {
  const entries = await listOvhTunnelIps();
  const target = entries.find((e) => e.id === id);
  if (!target) return null;

  if (
    target.status === "assigned" &&
    typeof target.assignedVmid === "number" &&
    target.assignedVmid > 0 &&
    target.assignedVmid !== input.vmid
  ) {
    return null;
  }

  if (
    target.status === "assigned" &&
    target.assignedVmid === input.vmid &&
    target.assignedServerId === input.serverId
  ) {
    return target;
  }

  target.status = "assigned";
  target.assignedServerId = input.serverId;
  target.assignedVmid = input.vmid;
  if (input.ownerEmail && !target.assignedOwnerEmail) {
    target.assignedOwnerEmail = input.ownerEmail;
  }
  target.updatedAt = new Date().toISOString();

  writeDiskPool(entries);
  await syncEntryToPg(target);
  return target;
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

export async function releaseOvhTunnelIpsForServer(input: {
  serverId: string;
  vmid?: number | undefined;
  publicIpv4?: string | undefined;
  tunnelPrivateIp?: string | undefined;
  preservePublicIp?: boolean | undefined;
}): Promise<OvhTunnelIpEntry[]> {
  const entries = await listOvhTunnelIps();
  const serverId = input.serverId.trim();
  const pubIp = input.publicIpv4?.trim() || "";
  const privIp = input.tunnelPrivateIp?.trim() || "";
  const hasVmid = typeof input.vmid === "number" && Number.isInteger(input.vmid) && input.vmid > 0;
  const now = new Date().toISOString();
  const released: OvhTunnelIpEntry[] = [];

  for (const entry of entries) {
    const matchServer = Boolean(serverId && entry.assignedServerId === serverId);
    const matchVmid = hasVmid && entry.assignedVmid === input.vmid;
    const matchPub = Boolean(
      !input.preservePublicIp &&
        pubIp &&
        entry.status === "assigned" &&
        entry.publicIpv4.trim() === pubIp,
    );
    const matchPriv = Boolean(
      !input.preservePublicIp &&
        privIp &&
        entry.status === "assigned" &&
        entry.tunnelPrivateIp.trim() === privIp,
    );
    if (!matchServer && !matchVmid && !matchPub && !matchPriv) continue;

    entry.status = "free";
    delete entry.assignedServerId;
    delete entry.assignedVmid;
    delete entry.assignedOwnerEmail;
    entry.updatedAt = now;
    released.push(entry);
  }

  if (released.length === 0) return [];
  writeDiskPool(entries);
  await Promise.all(released.map((r) => syncEntryToPg(r)));
  return released;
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

/**
 * Releases any `assigned` IP pool entries whose owning server/VMID is no longer active.
 */
export async function reconcileOrphanedOvhPoolIps(
  activeServerIds: Set<string>,
  activeVmids: Set<number>,
  activePublicIps: Set<string>,
): Promise<OvhTunnelIpEntry[]> {
  const entries = await listOvhTunnelIps();
  const released: OvhTunnelIpEntry[] = [];
  for (const entry of entries) {
    if (entry.status !== "assigned") continue;
    const heldByServer = Boolean(entry.assignedServerId && activeServerIds.has(entry.assignedServerId));
    const heldByVmid = Boolean(typeof entry.assignedVmid === "number" && entry.assignedVmid > 0 && activeVmids.has(entry.assignedVmid));
    const heldByIp = activePublicIps.has(entry.publicIpv4);
    if (!heldByServer && !heldByVmid && !heldByIp) {
      const r = await releaseOvhTunnelIp(entry.id);
      if (r) released.push(r);
    }
  }
  return released;
}
