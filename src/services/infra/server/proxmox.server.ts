import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { sessionSecret } from "@/services/platform/server/config.server";
import {
  INFRA_PLANS,
  isRyzenManualDeliveryPlan,
  parsePlanHardwareSpecs,
  resolveInfraProcessorTier,
  type InfraProcessorTier,
} from "@/services/infra/lib/infra-plans";
import {
  adoptFreeIpForRegion,
  allocateOvhTunnelIp,
  bindOvhTunnelIpToDiscoveredVm,
  claimSpecificOvhTunnelIp,
  getOvhIpPoolSummary,
  getRegionNetworkDefaults,
  isValidIpv4,
  listOvhTunnelIps,
  normalizeInfraRegion,
  releaseOvhTunnelIp,
  releaseOvhTunnelIpsForServer,
  syncOvhApiAdditionalIps,
} from "@/services/infra/server/ovh-ip-pool.server";

export type ManagedServerStatus = "running" | "stopped" | "rebooting" | "provisioning";
export type ProvisioningState =
  | "ready"
  | "cloning"
  | "configuring"
  | "awaiting_ip"
  | "pending_ryzen_delivery"
  | "failed";

export interface ProxmoxTemplateSummary {
  vmid: number;
  name: string;
  osKey: string;
}

export interface ProvisioningLogEntry {
  ts: string;
  stage: "allocate" | "clone" | "configure" | "boot" | "ready" | "error";
  message: string;
}

export interface ManagedInfraServer {
  id: string;
  subscriptionStatus?: "active" | "terminated" | undefined;
  terminatedAt?: string | undefined;
  ipConflict?: boolean | undefined;
  ownerEmail?: string | undefined;
  vmid: number;
  node: string;
  name: string;
  hostname: string;
  category: "bare-metal" | "dedicated" | "vds" | "vps";
  planId: string;
  planName: string;
  region: string;
  os: string;
  osId?: string | undefined;
  sshPublicKey?: string | undefined;
  status: ManagedServerStatus;
  ipv4: string;
  tunnelPrivateIp?: string | undefined;
  tunnelGateway?: string | undefined;
  tunnelBridge?: string | undefined;
  extraIpv4s: string[];
  ipv6: string;
  rdns: string;
  sshUser: string;
  sshPort: number;
  sshKeys: Array<{ id: string; label: string; fingerprint: string; addedAt: string }>;
  wireguardEnabled: boolean;
  wireguardIp: string;
  ddosMode: "XDP/eBPF Always-On" | "NetSec L4 Strict";
  cpuCores: number;
  cpuUsagePct: number;
  ramTotalGb: number;
  ramUsedGb: number;
  diskTotalGb: number;
  diskUsedGb: number;
  bandwidthUsedTb: number;
  bandwidthQuotaTb: number;
  uptimeSeconds: number;
  monthlyPriceInr: number;
  nextDueDate: string;
  proxmoxBacked: boolean;
  telemetryLive?: boolean | undefined;
  processorTier?: InfraProcessorTier | undefined;
  estimatedDeliveryAt?: string | undefined;
  templateVmid?: number | undefined;
  provisioningState?: ProvisioningState | undefined;
  provisioningMessage?: string | undefined;
  provisioningUpid?: string | undefined;
  provisioningProgressPct?: number | undefined;
  provisioningStartedAt?: string | undefined;
  provisioningLogs?: ProvisioningLogEntry[] | undefined;
  ipQueuePriority?: number | undefined;
  ipQueuedAt?: string | undefined;
  initialRootPassword?: string | undefined;
  initialPasswordGeneratedAt?: string | undefined;
  liveMirror?:
    | {
        qmpstatus?: string | undefined;
        diskReadMb?: number | undefined;
        diskWriteMb?: number | undefined;
        netInKb?: number | undefined;
        netOutKb?: number | undefined;
      }
    | undefined;
  snapshots: Array<{ id: string; name: string; createdAt: string; sizeGb: number }>;
}

export interface ProxmoxConfigStatus {
  configured: boolean;
  mode: "live" | "unconfigured";
  url: string;
  node: string;
  tokenIdMasked: string;
  tlsPinned?: boolean;
  nodeOnline?: boolean;
  nodeCpuCores?: number;
  nodeRamTotalGb?: number;
  nodeRamUsedGb?: number;
  templates?: ProxmoxTemplateSummary[];
  lastError?: string;
}

const serverStore = new Map<string, ManagedInfraServer>();
const redeemedOrderIds = new Set<string>();
const provisioningInFlight = new Set<string>();
const drainPendingIds = new Set<string>();
let serverStoreLoadedFromDisk = false;
let proxmoxInsecureTlsWarned = false;
const INFRA_LIST_CACHE_TTL_MS = 2_500;
const GUEST_AGENT_OFFLINE_CACHE_TTL_MS = 25_000;
const VM_REAL_METADATA_TTL_MS = 60_000;
let infraListCacheGeneration = 0;
let infraListCache: { expiresAt: number; value: { proxmox: ProxmoxConfigStatus; servers: ManagedInfraServer[] } } | null = null;
let infraListInFlight: Promise<{ proxmox: ProxmoxConfigStatus; servers: ManagedInfraServer[] }> | null = null;
const guestAgentOfflineUntil = new Map<string, number>();
const vmRealMetadataCache = new Map<string, { data: ProxmoxVmRealMetadata; expiresAt: number }>();
const liveRateCounters = new Map<
  string,
  { ts: number; netin: number; netout: number; diskread: number; diskwrite: number }
>();

interface ProxmoxVmRealMetadata {
  configIp?: string;
  configCidrPrefix?: number;
  configGateway?: string;
  configBridge?: string;
  descriptionPublicIp?: string;
  descriptionTunnelIp?: string;
  descriptionTunnelCidr?: number;
  descriptionOwnerEmail?: string;
  descriptionOs?: string;
  descriptionPlan?: string;
  osPrettyName?: string;
  guestPublicIpv4?: string;
  guestPrivateIpv4?: string;
  guestPrivateCidr?: number;
  guestGlobalIpv6?: string;
  isVdsConfig?: boolean;
}

const httpKeepAliveAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 30_000,
});
const httpsStrictAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 30_000,
  rejectUnauthorized: true,
});
const httpsInsecureAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 16,
  keepAliveMsecs: 30_000,
  rejectUnauthorized: false,
});

export function invalidateInfraListCache(): void {
  infraListCacheGeneration += 1;
  infraListCache = null;
  infraListInFlight = null;
}

export function getInfraServerLifecycleSnapshot(): {
  terminatedIds: Set<string>;
  terminatedOrderIds: Set<string>;
  terminatedVmids: Set<number>;
  activeIds: Set<string>;
} {
  hydrateServerStoreFromDisk();
  const terminatedIds = new Set<string>();
  const terminatedOrderIds = new Set<string>();
  const terminatedVmids = new Set<number>();
  const activeIds = new Set<string>();
  for (const srv of serverStore.values()) {
    const idLower = srv.id.trim().toLowerCase();
    if (srv.subscriptionStatus === "terminated") {
      if (idLower) terminatedIds.add(idLower);
      if (idLower.startsWith("srv-") && idLower.length > 4) {
        terminatedOrderIds.add(idLower.slice(4));
      }
      if (Number.isInteger(srv.vmid) && srv.vmid > 0) {
        terminatedVmids.add(srv.vmid);
      }
    } else if (idLower) {
      activeIds.add(idLower);
    }
  }
  return { terminatedIds, terminatedOrderIds, terminatedVmids, activeIds };
}

function invalidateVmRealMetadataCache(node: string, vmid: number): void {
  vmRealMetadataCache.delete(getVmAgentKey(node, vmid));
}

function isPrivateIpv4(ip?: string): boolean {
  const v = (ip || "").trim();
  if (!isValidIpv4(v)) return false;
  const parts = v.split(".").map(Number);
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function mapBridgeOrIpToRegionLabel(bridge?: string, privateIp?: string): string | null {
  const b = (bridge || "").trim().toLowerCase();
  const ip = (privateIp || "").trim();
  if (b === "vmbr2" || ip.startsWith("10.10.20.")) return "Mumbai, India";
  if (b === "vmbr1" || ip.startsWith("10.10.10.")) return "Singapore";
  return null;
}

function normalizeRegionDisplayLabel(
  region?: string | null,
  bridge?: string,
  privateIp?: string,
): string | null {
  const r = (region || "").trim().toLowerCase();
  if (r === "in-mum" || r === "in-mum1" || r === "mumbai" || r === "mumbai, india") {
    return "Mumbai, India";
  }
  if (r === "sg-sin" || r === "sg-sin1" || r === "singapore") {
    return "Singapore";
  }
  if (r === "au-syd" || r === "au-syd1" || r === "sydney" || r === "sydney, australia") {
    return "Sydney, Australia";
  }
  return mapBridgeOrIpToRegionLabel(bridge, privateIp) || (region?.trim() || null);
}

function getVmAgentKey(node: string, vmid: number): string {
  return `${resolveRealProxmoxNode(node)}:${vmid}`;
}

function clearGuestAgentNegativeCache(node: string, vmid: number): void {
  guestAgentOfflineUntil.delete(getVmAgentKey(node, vmid));
}

function isGuestAgentCachedOffline(node: string, vmid: number): boolean {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return false;
  const until = guestAgentOfflineUntil.get(getVmAgentKey(node, vmid));
  if (!until) return false;
  if (Date.now() >= until) {
    guestAgentOfflineUntil.delete(getVmAgentKey(node, vmid));
    return false;
  }
  return true;
}

function markGuestAgentOffline(node: string, vmid: number): void {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  guestAgentOfflineUntil.set(getVmAgentKey(node, vmid), Date.now() + GUEST_AGENT_OFFLINE_CACHE_TTL_MS);
}

function resolveVmMtu(): number {
  const raw = Number(process.env.PROXMOX_VM_MTU || 1380);
  if (!Number.isFinite(raw)) return 1380;
  return Math.max(1280, Math.min(1500, Math.round(raw)));
}

function resolveVmFirewallFlag(): 0 | 1 {
  return process.env.PROXMOX_VM_FIREWALL === "1" ? 1 : 0;
}

function getServerRegistryPath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "infra-servers.json");
}

const ROOT_PASS_ENC_PREFIX = "spx_enc_v1:";

function deriveInfraDiskKey(): Buffer {
  return crypto.createHash("sha256").update(`${sessionSecret()}:infra-root-pass:v1`, "utf8").digest();
}

function encryptDiskSecret(plain: string): string {
  if (!plain || plain.startsWith(ROOT_PASS_ENC_PREFIX)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveInfraDiskKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ROOT_PASS_ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

function decryptDiskSecret(stored: string): string {
  if (!stored || !stored.startsWith(ROOT_PASS_ENC_PREFIX)) return stored;
  try {
    const [ivHex, tagHex, ctHex] = stored.slice(ROOT_PASS_ENC_PREFIX.length).split(":");
    if (!ivHex || !tagHex || !ctHex) return "";
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      deriveInfraDiskKey(),
      Buffer.from(ivHex, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function hydrateServerStoreFromDisk(): void {
  if (serverStoreLoadedFromDisk) return;
  serverStoreLoadedFromDisk = true;
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  const fp = getServerRegistryPath();
  try {
    if (!fs.existsSync(fp)) return;
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as {
      servers?: ManagedInfraServer[];
      redeemedOrderIds?: string[];
    };
    if (Array.isArray(raw.servers)) {
      for (const s of raw.servers) {
        if (s?.id) {
          if (s.initialRootPassword) {
            s.initialRootPassword = decryptDiskSecret(s.initialRootPassword) || undefined;
          }
          serverStore.set(s.id, s);
        }
      }
    }
    if (Array.isArray(raw.redeemedOrderIds)) {
      for (const oid of raw.redeemedOrderIds) {
        if (oid) redeemedOrderIds.add(String(oid).toUpperCase());
      }
    }
  } catch {
    // Non-fatal if file does not exist or is unreadable
  }
}

function persistServerStoreToDisk(): void {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  const fp = getServerRegistryPath();
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    // Security (H-5): Encrypt initialRootPassword at rest & enforce 0600 file permissions
    const diskServers = Array.from(serverStore.values()).map((s) =>
      s.initialRootPassword
        ? { ...s, initialRootPassword: encryptDiskSecret(s.initialRootPassword) }
        : s,
    );
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          servers: diskServers,
          redeemedOrderIds: Array.from(redeemedOrderIds.values()),
        },
        null,
        2,
      ),
      { encoding: "utf8", mode: 0o600 },
    );
    fs.renameSync(tmp, fp);
  } catch {
    // Non-fatal on read-only environments
  }
}

export function isInfraOrderProvisioned(orderId: string): boolean {
  hydrateServerStoreFromDisk();
  const clean = orderId.trim().toUpperCase();
  return Boolean(clean && redeemedOrderIds.has(clean));
}

function getSavedProxmoxCredentialsPath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "proxmox-credentials.enc.json");
}

interface SavedProxmoxCredentials {
  apiUrl: string;
  node: string;
  tokenId: string;
  tokenSecret: string;
  tlsFingerprint: string;
  updatedAt: string;
}

let savedProxmoxCredsCache: SavedProxmoxCredentials | null | undefined = undefined;

export function loadSavedProxmoxCredentials(): SavedProxmoxCredentials | null {
  if (savedProxmoxCredsCache !== undefined) return savedProxmoxCredsCache;
  const credsPath = getSavedProxmoxCredentialsPath();
  if (!fs.existsSync(credsPath)) {
    savedProxmoxCredsCache = null;
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(credsPath, "utf8")) as Partial<{
      apiUrl: string;
      node: string;
      tokenId: string;
      tokenSecretEnc: string;
      tlsFingerprint: string;
      updatedAt: string;
    }>;
    const tokenSecret = raw.tokenSecretEnc ? decryptDiskSecret(raw.tokenSecretEnc) : "";
    if (!raw.apiUrl || !raw.tokenId || !tokenSecret) {
      savedProxmoxCredsCache = null;
      return null;
    }
    savedProxmoxCredsCache = {
      apiUrl: raw.apiUrl.trim().replace(/\/+$/, ""),
      node: resolveRealProxmoxNode(raw.node, "spa"),
      tokenId: raw.tokenId.trim(),
      tokenSecret: tokenSecret.trim(),
      tlsFingerprint: (raw.tlsFingerprint || "").trim(),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
    return savedProxmoxCredsCache;
  } catch {
    savedProxmoxCredsCache = null;
    return null;
  }
}

export function saveVerifiedProxmoxCredentials(input: {
  apiUrl: string;
  node: string;
  tokenId: string;
  tokenSecret: string;
  tlsFingerprint?: string;
}): { apiUrl: string; node: string; tokenIdMasked: string; tlsPinned: boolean } {
  const apiUrl = input.apiUrl.trim().replace(/\/+$/, "");
  const node = resolveRealProxmoxNode(input.node, "spa");
  const tokenId = input.tokenId.trim();
  const tokenSecret = input.tokenSecret.trim();
  const tlsFingerprint = (input.tlsFingerprint || "").trim();
  const credsPath = getSavedProxmoxCredentialsPath();
  fs.mkdirSync(path.dirname(credsPath), { recursive: true, mode: 0o700 });
  const updatedAt = new Date().toISOString();
  const payload = {
    apiUrl,
    node,
    tokenId,
    tokenSecretEnc: encryptDiskSecret(tokenSecret),
    tlsFingerprint,
    updatedAt,
  };
  const tmpPath = `${credsPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpPath, credsPath);
  savedProxmoxCredsCache = { apiUrl, node, tokenId, tokenSecret, tlsFingerprint, updatedAt };
  invalidateInfraListCache();
  return {
    apiUrl,
    node,
    tokenIdMasked: `${tokenId.slice(0, 6)}***${tokenId.slice(-4)}`,
    tlsPinned: Boolean(tlsFingerprint),
  };
}

export function clearSavedProxmoxCredentialsForTests(): void {
  savedProxmoxCredsCache = undefined;
  try {
    fs.rmSync(getSavedProxmoxCredentialsPath(), { force: true });
  } catch {
    // ignore cleanup error
  }
}

function resolveActiveProxmoxCredentials(): {
  url: string;
  node: string;
  tokenId: string;
  tokenSecret: string;
  tlsFingerprint: string;
  source: "saved" | "env" | "none";
} {
  const saved = loadSavedProxmoxCredentials();
  if (saved && saved.apiUrl && saved.tokenId && saved.tokenSecret) {
    return {
      url: saved.apiUrl,
      node: resolveRealProxmoxNode(saved.node, "spa"),
      tokenId: saved.tokenId,
      tokenSecret: saved.tokenSecret,
      tlsFingerprint: saved.tlsFingerprint,
      source: "saved",
    };
  }
  const url = (process.env.PROXMOX_API_URL || process.env.PVE_URL || "").trim().replace(/\/+$/, "");
  const tokenId = (process.env.PROXMOX_TOKEN_ID || process.env.PVE_TOKEN_ID || "").trim();
  const tokenSecret = (process.env.PROXMOX_TOKEN_SECRET || process.env.PVE_TOKEN_SECRET || "").trim();
  const node = resolveRealProxmoxNode(process.env.PROXMOX_NODE || process.env.PVE_NODE || "spa", "spa");
  const tlsFingerprint = (process.env.PROXMOX_TLS_FINGERPRINT || process.env.PVE_TLS_FINGERPRINT || "").trim();
  return {
    url,
    node,
    tokenId,
    tokenSecret,
    tlsFingerprint,
    source: url && tokenId && tokenSecret ? "env" : "none",
  };
}

export function clearInfraServerStoreForTests(): void {
  serverStore.clear();
  redeemedOrderIds.clear();
  provisioningInFlight.clear();
  serverStoreLoadedFromDisk = true;
  savedProxmoxCredsCache = undefined;
  invalidateInfraListCache();
  guestAgentOfflineUntil.clear();
  vmRealMetadataCache.clear();
  liveRateCounters.clear();
}

function normalizeFingerprint(fp: string): string {
  // Proxmox/OpenSSL prints `sha256 Fingerprint=<hex>`. Accept that complete
  // output as well as a bare colon-separated SHA-256 value from the dashboard.
  const value = fp
    .trim()
    .replace(/^sha-?256(?:\s+fingerprint)?\s*[=:]\s*/i, "")
    .replace(/^fingerprint\s*[=:]\s*/i, "");
  const hex = value.toUpperCase().replace(/[^0-9A-F]/g, "");
  return hex.length === 64 ? hex : "";
}

function timingSafeHexMatch(a: string, b: string): boolean {
  const na = normalizeFingerprint(a);
  const nb = normalizeFingerprint(b);
  if (!na || na.length !== nb.length) return false;
  return crypto.timingSafeEqual(Buffer.from(na, "utf8"), Buffer.from(nb, "utf8"));
}

const DISPLAY_REGION_LABELS = new Set([
  "sg-sin",
  "sg-sin1",
  "in-bom",
  "in-bom1",
  "in-mum",
  "in-mum1",
  "in-maa",
  "au-syd",
  "au-syd1",
  "de-fra",
  "eu-fra",
  "us-east",
  "us-west",
  "ap-south",
  "ap-south-1",
  "ap-southeast",
  "ap-southeast-1",
  "ap-sydney",
  "singapore",
  "singapore apac",
  "mumbai",
  "mumbai apac",
  "sydney",
  "sydney apac",
  "chennai",
  "cloud",
  "ryzen-manual-queue",
]);

/**
 * Separates UI display region labels (e.g. "sg-sin", "in-mum", "au-syd") from real Proxmox node
 * hostnames (e.g. "spa") so `/api2/json/nodes/{node}/qemu/{vmid}/...` always targets the actual
 * hypervisor node.
 */
export function resolveRealProxmoxNode(candidateNode?: string, fallbackNode?: string): string {
  const cleanCandidate = (candidateNode || "").trim();
  const cleanFallback = (
    fallbackNode ||
    savedProxmoxCredsCache?.node ||
    process.env.PROXMOX_NODE ||
    process.env.PVE_NODE ||
    "spa"
  ).trim();
  if (
    cleanCandidate &&
    /^[a-zA-Z0-9._-]{1,64}$/.test(cleanCandidate) &&
    !DISPLAY_REGION_LABELS.has(cleanCandidate.toLowerCase())
  ) {
    return cleanCandidate;
  }
  if (
    cleanFallback &&
    /^[a-zA-Z0-9._-]{1,64}$/.test(cleanFallback) &&
    !DISPLAY_REGION_LABELS.has(cleanFallback.toLowerCase())
  ) {
    return cleanFallback;
  }
  return "spa";
}

export function getProxmoxConfigStatus(): ProxmoxConfigStatus {
  const active = resolveActiveProxmoxCredentials();
  const configured = Boolean(active.url && active.tokenId && active.tokenSecret);

  return {
    configured,
    mode: configured ? "live" : "unconfigured",
    url: active.url || "",
    node: active.node,
    tokenIdMasked: active.tokenId
      ? `${active.tokenId.slice(0, 6)}***${active.tokenId.slice(-4)}`
      : "Not configured",
    tlsPinned: Boolean(active.tlsFingerprint),
  };
}

export async function verifyProxmoxCredentials(input: {
  apiUrl: string;
  node: string;
  tokenId: string;
  tokenSecret: string;
  tlsFingerprint?: string;
}): Promise<{ ok: boolean; nodeOnline?: boolean; vmAuditAllowed?: boolean; error?: string }> {
  const apiUrl = input.apiUrl.trim().replace(/\/+$/, "");
  const node = input.node.trim();
  const tokenId = input.tokenId.trim();
  const tokenSecret = input.tokenSecret.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(apiUrl);
  } catch {
    return { ok: false, error: "Enter a valid Proxmox API URL." };
  }
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.pathname !== "/" ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    return { ok: false, error: "Use the HTTPS Proxmox root URL without embedded credentials, path, query, or fragment." };
  }
  if (!/^[^\s@!]+@[^\s!]+![^\s!]+$/.test(tokenId)) {
    return { ok: false, error: "Token ID must include the complete user@realm!token-name value." };
  }
  if (tokenSecret.length < 8 || tokenSecret.length > 512 || /[\r\n]/.test(tokenSecret)) {
    return { ok: false, error: "Token secret is missing or has an invalid format." };
  }
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(node)) {
    return { ok: false, error: "Enter a valid Proxmox node name." };
  }
  if (DISPLAY_REGION_LABELS.has(node.toLowerCase())) {
    return {
      ok: false,
      error: `Enter the real Proxmox host node name (for example 'spa'), not a UI region label like '${node}'.`,
    };
  }

  const headers = {
    Authorization: `PVEAPIToken=${tokenId}=${tokenSecret}`,
    Accept: "application/json",
  };
  const fingerprint = input.tlsFingerprint?.trim() || "";
  const apiRequest = async (path: string) => {
    const result = await requestViaNodeTls(
      `${apiUrl}/api2/json${path}`,
      "GET",
      headers,
      undefined,
      fingerprint,
      false,
    );
    if (result.error) {
      if (/unable to verify the first certificate|UNABLE_TO_VERIFY_LEAF_SIGNATURE|self[- ]signed certificate/i.test(result.error)) {
        return {
          ok: false as const,
          error:
            "Proxmox TLS certificate is not trusted by the app host. On the Proxmox node, run: openssl x509 -in /etc/pve/local/pve-ssl.pem -noout -fingerprint -sha256. Verify that fingerprint from the trusted Proxmox console, paste it into the TLS fingerprint field, then test again.",
        };
      }
      return { ok: false as const, error: result.error };
    }
    let body: { data?: unknown; message?: string } = {};
    try {
      body = JSON.parse(result.rawBody) as typeof body;
    } catch {
      // Keep the response generic; never expose upstream content that may contain secrets.
    }
    if (!result.ok) return { ok: false as const, error: formatProxmoxApiError(result.status, body.message) };
    return { ok: true as const, data: body.data };
  };

  const nodesResult = await apiRequest("/nodes");
  if (!nodesResult.ok) return { ok: false, error: nodesResult.error };
  if (!Array.isArray(nodesResult.data)) return { ok: false, error: "Proxmox returned an invalid node list." };
  const targetNode = (nodesResult.data as Array<Record<string, unknown>>).find((item) => item.node === node);
  if (!targetNode) {
    return { ok: false, error: `Token authenticated, but node '${node}' was not visible to this token.` };
  }
  if (targetNode.status !== "online") {
    return { ok: false, nodeOnline: false, error: `Token authenticated, but node '${node}' is ${String(targetNode.status || "unavailable")}.` };
  }

  const guestsResult = await apiRequest(`/nodes/${encodeURIComponent(node)}/qemu`);
  if (!guestsResult.ok) {
    return {
      ok: false,
      nodeOnline: true,
      vmAuditAllowed: false,
      error: guestsResult.error?.includes("HTTP 403")
        ? "Token authenticated and node is online, but VM.Audit permission is missing for this node."
        : guestsResult.error,
    };
  }
  return { ok: true, nodeOnline: true, vmAuditAllowed: true };
}

export interface ProxmoxConnectionHealth {
  configured: boolean;
  node: string;
  state: "healthy" | "degraded" | "unconfigured";
  lastSuccessAt?: string | undefined;
  lastErrorAt?: string | undefined;
  lastError?: string | undefined;
  consecutiveFailures: number;
  totalRequests: number;
  retriesSucceeded: number;
  avgLatencyMs: number;
}

const proxmoxConnStats = {
  lastSuccessAt: undefined as string | undefined,
  lastErrorAt: undefined as string | undefined,
  lastError: undefined as string | undefined,
  consecutiveFailures: 0,
  totalRequests: 0,
  retriesSucceeded: 0,
  latencySamples: [] as number[],
};

function recordProxmoxSuccess(latencyMs: number, hadRetry: boolean): void {
  proxmoxConnStats.lastSuccessAt = new Date().toISOString();
  proxmoxConnStats.consecutiveFailures = 0;
  proxmoxConnStats.lastError = undefined;
  if (hadRetry) proxmoxConnStats.retriesSucceeded += 1;
  proxmoxConnStats.latencySamples.push(Math.max(0, Math.round(latencyMs)));
  if (proxmoxConnStats.latencySamples.length > 20) {
    proxmoxConnStats.latencySamples.shift();
  }
}

function recordProxmoxFailure(error: string): void {
  proxmoxConnStats.lastErrorAt = new Date().toISOString();
  proxmoxConnStats.lastError = error.slice(0, 260);
  proxmoxConnStats.consecutiveFailures += 1;
}

export function getProxmoxConnectionHealth(): ProxmoxConnectionHealth {
  const cfg = getProxmoxConfigStatus();
  const samples = proxmoxConnStats.latencySamples;
  const avgLatencyMs =
    samples.length > 0 ? Math.round(samples.reduce((sum, n) => sum + n, 0) / samples.length) : 0;
  const state: ProxmoxConnectionHealth["state"] = !cfg.configured
    ? "unconfigured"
    : proxmoxConnStats.consecutiveFailures > 0
      ? "degraded"
      : "healthy";
  return {
    configured: cfg.configured,
    node: cfg.node || "spa",
    state,
    ...(proxmoxConnStats.lastSuccessAt ? { lastSuccessAt: proxmoxConnStats.lastSuccessAt } : {}),
    ...(proxmoxConnStats.lastErrorAt ? { lastErrorAt: proxmoxConnStats.lastErrorAt } : {}),
    ...(proxmoxConnStats.lastError ? { lastError: proxmoxConnStats.lastError } : {}),
    consecutiveFailures: proxmoxConnStats.consecutiveFailures,
    totalRequests: proxmoxConnStats.totalRequests,
    retriesSucceeded: proxmoxConnStats.retriesSucceeded,
    avgLatencyMs,
  };
}

export function resetProxmoxConnectionHealthForTests(): void {
  proxmoxConnStats.lastSuccessAt = undefined;
  proxmoxConnStats.lastErrorAt = undefined;
  proxmoxConnStats.lastError = undefined;
  proxmoxConnStats.consecutiveFailures = 0;
  proxmoxConnStats.totalRequests = 0;
  proxmoxConnStats.retriesSucceeded = 0;
  proxmoxConnStats.latencySamples = [];
}

function isTransientProxmoxTransportError(error?: string): boolean {
  if (!error) return false;
  if (/fingerprint mismatch/i.test(error)) return false;
  return /ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|timed out|socket hang up/i.test(
    error,
  );
}

function isTransientProxmoxFailure(status?: number, error?: string): boolean {
  if (error && /fingerprint mismatch/i.test(error)) return false;
  if (status === 401 || status === 403 || status === 400 || status === 404) return false;
  if (status === 429 || status === 502 || status === 503 || status === 504 || status === 595 || status === 596) {
    return true;
  }
  return isTransientProxmoxTransportError(error);
}

function proxmoxBackoffMs(attempt: number): number {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return attempt === 0 ? 20 : 40;
  }
  const base = attempt === 0 ? 250 : 600;
  return base + Math.floor(Math.random() * 120);
}

function requestViaNodeTls(
  targetUrl: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  headers: Record<string, string>,
  formBody: string | undefined,
  pinnedFingerprint: string,
  allowInsecureTls: boolean,
  timeoutMs = 10_000,
): Promise<{ ok: boolean; status: number; rawBody: string; error?: string }> {
  return new Promise((resolve) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      resolve({ ok: false, status: 0, rawBody: "", error: "Invalid PROXMOX_API_URL format" });
      return;
    }

    const isHttps = parsed.protocol === "https:";
    const transport = isHttps ? https : http;
    const useCustomTlsCheck = isHttps && (Boolean(pinnedFingerprint) || allowInsecureTls);
    const chosenAgent = pinnedFingerprint
      ? false
      : isHttps
        ? allowInsecureTls
          ? httpsInsecureAgent
          : httpsStrictAgent
        : httpKeepAliveAgent;

    const requestOptions: https.RequestOptions = {
      method,
      headers: {
        ...headers,
        ...(formBody ? { "Content-Length": String(Buffer.byteLength(formBody, "utf8")) } : {}),
      },
      timeout: timeoutMs,
      agent: chosenAgent,
      ...(isHttps ? { rejectUnauthorized: !useCustomTlsCheck } : {}),
    };

    // Security (H-4): When PROXMOX_TLS_FINGERPRINT is pinned, verify the peer certificate SHA-256
    // fingerprint on `secureConnect` BEFORE handing the socket to HTTP so Authorization tokens and
    // root passwords are NEVER transmitted over an unverified TLS connection.
    if (isHttps && pinnedFingerprint) {
      requestOptions.createConnection = (_opts, onCreate) => {
        const host = parsed.hostname;
        const port = Number(parsed.port || 443);
        const socket = tls.connect({
          host,
          port,
          ...(net.isIP(host) === 0 ? { servername: host } : {}),
          rejectUnauthorized: false,
          timeout: timeoutMs,
        });
        let settled = false;
        socket.once("secureConnect", () => {
          if (settled) return;
          settled = true;
          const peerCert = socket.getPeerCertificate();
          const actualFp = peerCert?.fingerprint256 || "";
          if (!timingSafeHexMatch(actualFp, pinnedFingerprint)) {
            const err = new Error(
              "Proxmox TLS certificate fingerprint mismatch — connection aborted before transmitting credentials.",
            );
            socket.destroy(err);
            onCreate(err, socket);
            return;
          }
          onCreate(null, socket);
        });
        socket.once("timeout", () => {
          if (settled) return;
          settled = true;
          const err = new Error("Proxmox VE TLS handshake timed out");
          socket.destroy(err);
          onCreate(err, socket);
        });
        socket.once("error", (err) => {
          if (settled) return;
          settled = true;
          onCreate(err, socket);
        });
        return socket;
      };
    }

    const req = transport.request(parsed, requestOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on("end", () => {
        const status = res.statusCode ?? 0;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          rawBody: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });

    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, status: 0, rawBody: "", error: "Proxmox VE API request timed out" });
    });

    req.on("error", (err) => {
      resolve({
        ok: false,
        status: 0,
        rawBody: "",
        error: err instanceof Error ? err.message : "Unable to reach Proxmox VE API",
      });
    });

    if (formBody) req.write(formBody);
    req.end();
  });
}

async function callProxmoxApi(
  method: "GET" | "POST" | "PUT" | "DELETE",
  apiPath: string,
  body?: Record<string, string | number | string[]>,
  options?: { timeoutMs?: number },
): Promise<{ ok: boolean; status?: number; data?: unknown; error?: string }> {
  const active = resolveActiveProxmoxCredentials();
  if (!active.url || !active.tokenId || !active.tokenSecret) {
    return { ok: false, error: "Proxmox API credentials not configured in server environment" };
  }
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const isGuestAgentOfflineResponse = (status: number, rawBody: string): boolean =>
    status === 500 && /guest agent is not running|not running/i.test(rawBody);

  const tokenId = active.tokenId;
  const tokenSecret = active.tokenSecret;
  const pinnedFingerprint = active.tlsFingerprint;
  const allowInsecureTls =
    process.env.PROXMOX_TLS_INSECURE === "true" ||
    process.env.PVE_TLS_INSECURE === "true" ||
    process.env.PROXMOX_VERIFY_TLS === "false";
  if (allowInsecureTls && !pinnedFingerprint && !proxmoxInsecureTlsWarned) {
    proxmoxInsecureTlsWarned = true;
    console.warn(
      "[SparrowX Proxmox][SECURITY WARNING] PROXMOX_TLS_INSECURE=true is active without PROXMOX_TLS_FINGERPRINT pinning — TLS certificate verification is DISABLED for hypervisor API calls. Pin PROXMOX_TLS_FINGERPRINT immediately.",
    );
  }
  const target = `${active.url}/api2/json${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;
  const headers: Record<string, string> = {
    Authorization: `PVEAPIToken=${tokenId}=${tokenSecret}`,
    Accept: "application/json",
    ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
  };
  let formBody: string | undefined;
  if (body) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) {
      if (Array.isArray(v)) {
        for (const item of v) params.append(k, String(item));
      } else {
        params.append(k, String(v));
      }
    }
    formBody = params.toString();
  }

  proxmoxConnStats.totalRequests += 1;
  const startedAt = Date.now();
  const maxAttempts = method === "GET" ? 3 : 2;

  try {
    if (typeof https?.request === "function") {
      let lastRes: { ok: boolean; status: number; rawBody: string; error?: string } = {
        ok: false,
        status: 0,
        rawBody: "",
        error: "Unable to reach Proxmox VE API",
      };
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const res = await requestViaNodeTls(
          target,
          method,
          headers,
          formBody,
          pinnedFingerprint,
          allowInsecureTls,
          timeoutMs,
        );
        lastRes = res;
        if (res.ok) {
          recordProxmoxSuccess(Date.now() - startedAt, attempt > 0);
          let json: { data?: unknown; message?: string } = {};
          try {
            json = JSON.parse(res.rawBody) as { data?: unknown; message?: string };
          } catch {
            json = {};
          }
          return { ok: true, status: res.status, data: json.data };
        }
        if (isGuestAgentOfflineResponse(res.status, res.rawBody)) break;
        const canRetry =
          attempt + 1 < maxAttempts &&
          (method === "GET"
            ? isTransientProxmoxFailure(res.status, res.error)
            : isTransientProxmoxTransportError(res.error));
        if (!canRetry) break;
        await new Promise((r) => setTimeout(r, proxmoxBackoffMs(attempt)));
      }
      if (lastRes.error) {
        recordProxmoxFailure(lastRes.error);
        return {
          ok: false,
          ...(lastRes.status ? { status: lastRes.status } : {}),
          error: lastRes.error,
        };
      }
      let json: { data?: unknown; message?: string } = {};
      try {
        json = JSON.parse(lastRes.rawBody) as { data?: unknown; message?: string };
      } catch {
        json = {};
      }
      const formatted = formatProxmoxApiError(lastRes.status, json.message);
      recordProxmoxFailure(formatted);
      return { ok: false, status: lastRes.status, error: formatted };
    }

    let lastFetchStatus = 0;
    let lastFetchErr = "";
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await fetch(target, {
          method,
          headers,
          ...(formBody ? { body: formBody } : {}),
        });
        lastFetchStatus = res.status;
        const json = (await res.json().catch(() => ({}))) as { data?: unknown; message?: string };
        if (res.ok) {
          recordProxmoxSuccess(Date.now() - startedAt, attempt > 0);
          return { ok: true, status: res.status, data: json.data };
        }
        lastFetchErr = formatProxmoxApiError(res.status, json.message);
        const canRetry =
          attempt + 1 < maxAttempts &&
          method === "GET" &&
          isTransientProxmoxFailure(res.status, lastFetchErr);
        if (!canRetry) break;
      } catch (err) {
        lastFetchErr = err instanceof Error ? err.message : "Unable to reach Proxmox VE API";
        const canRetry =
          attempt + 1 < maxAttempts &&
          (method === "GET"
            ? isTransientProxmoxFailure(undefined, lastFetchErr)
            : isTransientProxmoxTransportError(lastFetchErr));
        if (!canRetry) break;
      }
      await new Promise((r) => setTimeout(r, proxmoxBackoffMs(attempt)));
    }
    recordProxmoxFailure(lastFetchErr || "Unable to reach Proxmox VE API");
    return {
      ok: false,
      ...(lastFetchStatus ? { status: lastFetchStatus } : {}),
      error: lastFetchErr || "Unable to reach Proxmox VE API",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to reach Proxmox VE API";
    recordProxmoxFailure(message);
    return {
      ok: false,
      error: message,
    };
  }
}

function formatProxmoxApiError(status: number, message?: string): string {
  if (status === 401) {
    return "Proxmox API HTTP 401 — token authentication failed. Verify PROXMOX_TOKEN_ID and the matching PROXMOX_TOKEN_SECRET; the token must be enabled.";
  }
  if (status === 403) {
    return "Proxmox API HTTP 403 — the API token is valid but lacks permission for this operation.";
  }
  if (status === 595 || status === 596) {
    return `Proxmox VE node bridge temporarily busy (HTTP ${status}) — auto-retrying.`;
  }
  return message || `Proxmox API HTTP ${status}`;
}

export async function probeProxmoxClusterHealth(): Promise<{
  ok: boolean;
  proxmox: ProxmoxConfigStatus;
  nodes: Array<{
    node: string;
    status: string;
    maxcpu: number;
    maxmemGb: number;
    memUsedGb: number;
    uptime: number;
  }>;
  error?: string;
}> {
  const proxmox = getProxmoxConfigStatus();
  if (!proxmox.configured) {
    return { ok: false, proxmox, nodes: [], error: "Proxmox VE credentials not configured" };
  }

  const res = await callProxmoxApi("GET", "/nodes");
  if (!res.ok || !Array.isArray(res.data)) {
    return {
      ok: false,
      proxmox: { ...proxmox, nodeOnline: false, lastError: res.error || "Failed to reach Proxmox VE" },
      nodes: [],
      error: res.error || "Failed to reach Proxmox VE",
    };
  }

  const nodes = (res.data as Array<Record<string, unknown>>).map((n) => ({
    node: String(n.node || ""),
    status: String(n.status || "unknown"),
    maxcpu: Number(n.maxcpu || 0),
    maxmemGb: Math.round(Number(n.maxmem || 0) / 1073741824),
    memUsedGb: Number((Number(n.mem || 0) / 1073741824).toFixed(1)),
    uptime: Number(n.uptime || 0),
  }));

  const targetNode = nodes.find((n) => n.node === proxmox.node) || nodes[0];
  return {
    ok: true,
    proxmox: {
      ...proxmox,
      ...(targetNode
        ? {
            nodeOnline: targetNode.status === "online",
            nodeCpuCores: targetNode.maxcpu,
            nodeRamTotalGb: targetNode.maxmemGb,
            nodeRamUsedGb: targetNode.memUsedGb,
          }
        : {}),
    },
    nodes,
  };
}

export function isProxmoxTemplateVm(
  vm: Record<string, unknown>,
  configuredTemplateVmid?: number,
): boolean {
  if (vm.template === 1 || vm.template === "1" || vm.template === true) {
    return true;
  }
  const vmid = Number(vm.vmid || 0);
  if (configuredTemplateVmid && configuredTemplateVmid > 0 && vmid === configuredTemplateVmid) {
    return true;
  }
  const name = String(vm.name || "").trim();
  if (/^(tpl|template)[-_]/i.test(name)) {
    return true;
  }
  return false;
}

export function inferOsKeyFromTemplateName(name: string): string {
  const lower = name.toLowerCase().replace(/^(?:tpl|template)[-_]+/, "");
  if (lower.includes("docker")) return "docker-ubuntu";
  if (lower.includes("ubuntu") || lower.includes("noble") || lower.includes("jammy") || lower.includes("focal")) {
    if (lower.includes("24") || lower.includes("noble")) return "ubuntu-24-04";
    if (lower.includes("22") || lower.includes("jammy")) return "ubuntu-22-04";
    if (lower.includes("20") || lower.includes("focal")) return "ubuntu-20-04";
    return "ubuntu-24-04";
  }
  if (lower.includes("debian") || lower.includes("bookworm") || lower.includes("bullseye") || lower.includes("trixie")) {
    if (lower.includes("11") || lower.includes("bullseye")) return "debian-11";
    if (lower.includes("13") || lower.includes("trixie")) return "debian-13";
    return "debian-12";
  }
  if (lower.includes("oracle")) {
    if (lower.includes("8")) return "oracle-8";
    return "oracle-9";
  }
  if (lower.includes("alma")) {
    if (lower.includes("8")) return "almalinux-8";
    return "almalinux-9";
  }
  if (lower.includes("rocky")) {
    if (lower.includes("8")) return "rocky-8";
    return "rocky-9";
  }
  if (lower.includes("opensuse") || lower.includes("tumbleweed") || lower.includes("suse")) {
    return "opensuse-tumbleweed";
  }
  if (lower.includes("gentoo")) return "gentoo";
  if (lower.includes("kali")) return "kali-latest";
  if (lower.includes("arch")) return "arch-latest";
  if (lower.includes("alpine")) return "alpine-3-21";
  if (lower.includes("freebsd")) return "freebsd-14";
  if (lower.includes("fedora")) return "fedora-41";
  if (lower.includes("centos")) return "centos-9";
  if (lower.includes("windows") || lower.startsWith("win-")) {
    if (lower.includes("2025")) return "windows-2025";
    return "windows-2022";
  }
  return lower.replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "linux";
}

export function normalizeRequestedOsKey(osId?: string, osLabel?: string): string {
  const combined = (osId || osLabel || "").trim();
  if (!combined) return "ubuntu-24-04";
  const inferred = inferOsKeyFromTemplateName(combined);
  return inferred && inferred !== "linux" ? inferred : "ubuntu-24-04";
}

export function matchTemplateVmidForOs(
  templates: ProxmoxTemplateSummary[],
  osId?: string,
  osLabel?: string,
): number | null {
  const key = normalizeRequestedOsKey(osId, osLabel);
  const exact = templates.find((t) => t.osKey === key);
  return exact?.vmid ?? null;
}

export async function listProxmoxTemplates(node?: string): Promise<ProxmoxTemplateSummary[]> {
  const cfg = getProxmoxConfigStatus();
  if (!cfg.configured) return [];
  const targetNode = (node || cfg.node || "spa").trim();
  const configuredTemplateVmid = Number(
    (process.env.PROXMOX_TEMPLATE_VMID || process.env.PVE_TEMPLATE_VMID || "").trim() || 0,
  );
  const res = await callProxmoxApi("GET", `/nodes/${encodeURIComponent(targetNode)}/qemu`);
  if (!res.ok || !Array.isArray(res.data)) return [];

  return (res.data as Array<Record<string, unknown>>)
    .filter((vm) => Number(vm.vmid || 0) > 0 && isProxmoxTemplateVm(vm, configuredTemplateVmid))
    .map((vm) => {
      const vmid = Number(vm.vmid);
      const name = String(vm.name || `template-${vmid}`);
      return { vmid, name, osKey: inferOsKeyFromTemplateName(name) };
    })
    .sort((a, b) => a.vmid - b.vmid);
}

function sanitizeProvisioningLogText(msg: string): string {
  return msg
    .replace(/[\r\n\t]+/g, " ")
    .replace(/OVH\s+Tunnel\s+1:1\s+NAT/gi, "SparrowX Cloud")
    .replace(/OVH\s+Tunnel/gi, "SparrowX Cloud")
    .replace(/\bOVH\b/gi, "SparrowX Cloud")
    .replace(/\bProxmox\s+(?:VE|Cloud-Init|API)?/gi, "Cloud Platform")
    .replace(/\bWireGuard\b/gi, "Private VLAN")
    .replace(/\bvmbr\d+\b/gi, "cloud-net")
    .replace(/\bQEMU\b/gi, "Hypervisor")
    .replace(/\bcloning\b/gi, "deploying")
    .replace(/\bclone\b/gi, "deployment")
    .replace(/\btunnel\b/gi, "private network")
    .trim()
    .slice(0, 240);
}

function appendProvisioningLog(
  server: ManagedInfraServer,
  stage: ProvisioningLogEntry["stage"],
  rawMessage: string,
): void {
  const message = sanitizeProvisioningLogText(rawMessage);
  if (!message) return;
  const logs = server.provisioningLogs ?? (server.provisioningLogs = []);
  const last = logs[logs.length - 1];
  if (last && last.stage === stage && last.message === message) return;
  logs.push({
    ts: new Date().toISOString(),
    stage,
    message,
  });
  if (logs.length > 40) {
    logs.splice(0, logs.length - 40);
  }
}

async function fetchProxmoxTaskLogLines(node: string, upid: string): Promise<string[]> {
  const res = await callProxmoxApi(
    "GET",
    `/nodes/${encodeURIComponent(node)}/tasks/${encodeURIComponent(upid)}/log?start=0&limit=50`,
  ).catch(() => ({ ok: false, data: undefined }));
  if (!res.ok || !Array.isArray(res.data)) return [];
  const lines: string[] = [];
  for (const item of res.data as Array<Record<string, unknown>>) {
    const t = typeof item?.t === "string" ? item.t.trim() : "";
    if (t) lines.push(t);
  }
  return lines;
}

function extractPercentFromLogLines(lines: string[]): number | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i]?.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    if (match?.[1]) {
      const pct = Math.round(Number(match[1]));
      if (Number.isFinite(pct)) {
        return Math.min(100, Math.max(0, pct));
      }
    }
  }
  return null;
}

function probeSshHandshake(host: string, port: number, timeoutMs = 3500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    let received = "";
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => socket.write("SSH-2.0-SparrowX-readiness-check\r\n"));
    socket.on("data", (chunk: Buffer) => {
      received = `${received}${chunk.toString("utf8")}`.slice(-1024);
      if (received.split(/\r?\n/).some((line) => /^SSH-2\.[01]-[\x21-\x7e]+/.test(line))) {
        done(true);
      }
    });
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
  });
}

async function healVmSshViaGuestAgent(
  node: string,
  vmid: number,
  options?: {
    rootPassword?: string | undefined;
    tunnelPrivateIp?: string | undefined;
    cidrPrefix?: number | undefined;
    gateway?: string | undefined;
    mtu?: number | undefined;
  },
): Promise<{ ok: boolean; detail: string }> {
  if (!node || !Number.isInteger(vmid) || vmid <= 0) {
    return { ok: false, detail: "Invalid VM target for guest-agent SSH heal." };
  }
  const realNode = resolveRealProxmoxNode(node);
  try {
    const agentOnline = await pingProxmoxGuestAgent(realNode, vmid, { force: true });
    if (!agentOnline) {
      return { ok: false, detail: "QEMU Guest Agent is offline inside VM." };
    }
    clearGuestAgentNegativeCache(realNode, vmid);

    const targetMtu =
      typeof options?.mtu === "number" && Number.isFinite(options.mtu)
        ? Math.max(1280, Math.min(1500, Math.round(options.mtu)))
        : resolveVmMtu();

    const netHealBlock = [
      `NIC=$(ip -o link show | awk -F': ' '$2 !~ /^(lo|docker|veth|br-|tun|wg)/ {print $2; exit}')`,
      `if [ -n "$NIC" ]; then`,
      `  ip link set dev "$NIC" up 2>/dev/null || true`,
      `  ip link set dev "$NIC" mtu ${targetMtu} 2>/dev/null || true`,
      options?.tunnelPrivateIp &&
      hasRealIpv4(options.tunnelPrivateIp) &&
      options?.gateway &&
      hasRealIpv4(options.gateway)
        ? [
            `  if ! ip route show default 2>/dev/null | grep -q default; then`,
            `    ip addr replace ${options.tunnelPrivateIp}/${options.cidrPrefix || 24} dev "$NIC" 2>/dev/null || true`,
            `    ip route replace default via ${options.gateway} dev "$NIC" 2>/dev/null || true`,
            `  fi`,
          ].join("\n")
        : "",
      `fi`,
    ]
      .filter(Boolean)
      .join("\n");

    const script = [
      "set -e",
      "mkdir -p /etc/ssh/sshd_config.d",
      "ssh-keygen -A >/dev/null 2>&1 || true",
      // OpenSSH uses FIRST-MATCH-WINS: 00-sparrowx-ssh.conf overrides cloud-init defaults
      "cat > /etc/ssh/sshd_config.d/00-sparrowx-ssh.conf <<'EOF'",
      "PermitRootLogin yes",
      "PasswordAuthentication yes",
      "PubkeyAuthentication yes",
      "KbdInteractiveAuthentication yes",
      "UseDNS no",
      "EOF",
      "for f in /etc/ssh/sshd_config.d/50-cloud-init.conf /etc/ssh/sshd_config.d/60-cloudimg-settings.conf; do",
      "  if [ -f \"$f\" ]; then",
      "    sed -i -E 's/^#?[[:space:]]*PasswordAuthentication[[:space:]]+no/PasswordAuthentication yes/i' \"$f\" 2>/dev/null || true",
      "    sed -i -E 's/^#?[[:space:]]*PermitRootLogin[[:space:]]+(no|prohibit-password|without-password)/PermitRootLogin yes/i' \"$f\" 2>/dev/null || true",
      "  fi",
      "done",
      "passwd -u root >/dev/null 2>&1 || true",
      "if command -v systemctl >/dev/null 2>&1; then",
      "  if systemctl list-unit-files 2>/dev/null | grep -q '^ssh\\.socket'; then",
      "    systemctl enable --now ssh.socket >/dev/null 2>&1 || true",
      "    systemctl restart ssh.socket >/dev/null 2>&1 || true",
      "  fi",
      "  systemctl enable --now ssh >/dev/null 2>&1 || systemctl enable --now sshd >/dev/null 2>&1 || true",
      "  systemctl restart ssh >/dev/null 2>&1 || systemctl restart sshd >/dev/null 2>&1 || true",
      "  systemctl enable --now qemu-guest-agent >/dev/null 2>&1 || true",
      "else",
      "  service ssh restart >/dev/null 2>&1 || service sshd restart >/dev/null 2>&1 || true",
      "fi",
      "if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi 'Status: active'; then ufw allow 22/tcp >/dev/null 2>&1 || true; fi",
      "if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --permanent --add-service=ssh >/dev/null 2>&1 || true; firewall-cmd --reload >/dev/null 2>&1 || true; fi",
      netHealBlock,
      "(ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null || true) | grep -q ':22 ' && echo SPX_SSH_OK || echo SPX_SSH_PENDING",
    ]
      .filter(Boolean)
      .join("\n");

    const execRes = await execProxmoxGuestAgent(realNode, vmid, ["sh", "-c", script]);
    if (!execRes.ok) {
      return { ok: false, detail: execRes.error || "Guest-agent SSH heal command failed." };
    }
    if (options?.rootPassword) {
      const pwRes = await setProxmoxGuestUserPassword(realNode, vmid, "root", options.rootPassword);
      if (!pwRes.ok) {
        await execProxmoxGuestAgent(
          realNode,
          vmid,
          ["/bin/sh", "-c", "chpasswd"],
          `root:${options.rootPassword}\n`,
          10_000,
        ).catch(() => {});
      }
    }
    const out = String(execRes.stdout || "");
    if (out.includes("SPX_SSH_OK")) {
      return {
        ok: true,
        detail: `Guest Agent wrote 00-sparrowx-ssh.conf, clamped MTU=${targetMtu}, restarted SSH, and verified port 22 listening.`,
      };
    }
    return { ok: true, detail: `Guest Agent applied SSH, firewall, and MTU=${targetMtu} repair.` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : "Guest-agent SSH heal failed." };
  }
}

export async function recoverRunningFailedSshServers(options?: {
  probeFn?: (host: string, port: number) => Promise<boolean>;
}): Promise<{
  checkedCount: number;
  recoveredIds: string[];
  actions: string[];
}> {
  hydrateServerStoreFromDisk();
  const candidates = Array.from(serverStore.values()).filter(
    (s) =>
      s.subscriptionStatus !== "terminated" &&
      s.status === "running" &&
      s.provisioningState === "failed" &&
      hasRealIpv4(s.ipv4) &&
      !provisioningInFlight.has(s.id),
  );
  const recoveredIds: string[] = [];
  const actions: string[] = [];
  const probe =
    options?.probeFn ??
    ((host: string, port: number) => probeSshHandshake(host, port, 3500));

  for (const srv of candidates) {
    const port = srv.sshPort || 22;
    const targets = [srv.ipv4, srv.tunnelPrivateIp].filter((h): h is string => Boolean(h && hasRealIpv4(h)));
    if (targets.length === 0) continue;

    let sshReady = false;
    for (const host of targets) {
      if (await probe(host, port).catch(() => false)) {
        sshReady = true;
        break;
      }
    }

    if (!sshReady && !/windows|win\d+|rdp/i.test(srv.os || "") && srv.vmid > 0) {
      const node = srv.node || getProxmoxConfigStatus().node || "spa";
      const heal = await healVmSshViaGuestAgent(node, srv.vmid, {
        tunnelPrivateIp: srv.tunnelPrivateIp,
        cidrPrefix: 24,
        gateway: srv.tunnelGateway,
      });
      if (heal.ok) {
        actions.push(`SSH self-heal attempted on ${srv.hostname} (VMID ${srv.vmid}): ${heal.detail}`);
        for (const host of targets) {
          if (await probe(host, port).catch(() => false)) {
            sshReady = true;
            break;
          }
        }
      }
    }

    if (sshReady) {
      srv.provisioningState = "ready";
      srv.provisioningProgressPct = 100;
      srv.provisioningMessage = `Your high-performance server is live at ${srv.ipv4}; SSH verified and recovered automatically.`;
      appendProvisioningLog(
        srv,
        "ready",
        `SSH service verified online at ${srv.ipv4}:${port} and status promoted to ready.`,
      );
      serverStore.set(srv.id, srv);
      persistServerStoreToDisk();
      invalidateInfraListCache();
      recoveredIds.push(srv.id);
      actions.push(`Recovered SSH status for ${srv.hostname} (${srv.ipv4}:${port}) → ready.`);
    }
  }

  return { checkedCount: candidates.length, recoveredIds, actions };
}

async function waitForSshPortReady(
  hosts: Array<string | undefined>,
  port: number,
  timeoutMs = 90_000,
): Promise<boolean> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return true;
  }
  const targets = hosts
    .map((h) => (h || "").trim())
    .filter((h) => hasRealIpv4(h));
  if (targets.length === 0) return false;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    for (const host of targets) {
      if (await probeSshHandshake(host, port, 3500)) {
        return true;
      }
    }
    if (Date.now() - started + 3500 >= timeoutMs) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  return false;
}

async function fetchGuestAgentRootDiskUsedGb(
  node: string,
  vmid: number,
): Promise<number | null> {
  if (isGuestAgentCachedOffline(node, vmid)) return null;
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "GET",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/agent/get-fsinfo`,
    undefined,
    { timeoutMs: 3_000 },
  ).catch(() => ({ ok: false, data: undefined }));
  if (!res.ok || !res.data) {
    markGuestAgentOffline(realNode, vmid);
    return null;
  }
  clearGuestAgentNegativeCache(realNode, vmid);
  const rawList = Array.isArray((res.data as { result?: unknown })?.result)
    ? ((res.data as { result: Array<Record<string, unknown>> }).result)
    : Array.isArray(res.data)
      ? (res.data as Array<Record<string, unknown>>)
      : [];
  if (rawList.length === 0) return null;

  const rootEntry = rawList.find((fsItem) => String(fsItem?.mountpoint || "") === "/");
  const candidates = rootEntry
    ? [rootEntry]
    : rawList.filter((fsItem) => {
        const fsType = String(fsItem?.type || "").toLowerCase();
        return fsType !== "tmpfs" && fsType !== "devtmpfs" && fsType !== "squashfs";
      });

  let bestUsedBytes = 0;
  for (const item of candidates) {
    const used = Number(item?.["used-bytes"] ?? item?.used ?? 0);
    if (Number.isFinite(used) && used > bestUsedBytes) {
      bestUsedBytes = used;
    }
  }
  return bestUsedBytes > 0 ? Number((bestUsedBytes / 1073741824).toFixed(2)) : null;
}

async function fetchProxmoxVmRealMetadata(
  node: string,
  vmid: number,
  isRunning: boolean,
  forceRefresh = false,
): Promise<ProxmoxVmRealMetadata | null> {
  const realNode = resolveRealProxmoxNode(node);
  const cacheKey = getVmAgentKey(realNode, vmid);
  const cached = vmRealMetadataCache.get(cacheKey);
  if (!forceRefresh && !process.env.VITEST && cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const encNode = encodeURIComponent(realNode);
  const encVmid = encodeURIComponent(String(vmid));
  const meta: ProxmoxVmRealMetadata = {};
  let gotAnyData = false;

  const cfgRes = await callProxmoxApi(
    "GET",
    `/nodes/${encNode}/qemu/${encVmid}/config`,
    undefined,
    { timeoutMs: 3_500 },
  ).catch(() => ({ ok: false, data: undefined }));

  if (cfgRes.ok && cfgRes.data && typeof cfgRes.data === "object") {
    gotAnyData = true;
    const cfg = cfgRes.data as Record<string, unknown>;
    const ipconfigRaw = String(cfg.ipconfig0 || cfg.ipconfig1 || "").trim();
    if (ipconfigRaw) {
      const ipMatch = ipconfigRaw.match(/\bip=(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?/);
      if (ipMatch?.[1] && isValidIpv4(ipMatch[1]) && ipMatch[1] !== "0.0.0.0" && !ipMatch[1].startsWith("127.")) {
        meta.configIp = ipMatch[1];
        if (ipMatch[2]) {
          const p = Number(ipMatch[2]);
          if (Number.isInteger(p) && p >= 1 && p <= 32) meta.configCidrPrefix = p;
        }
      }
      const gwMatch = ipconfigRaw.match(/\bgw=(\d{1,3}(?:\.\d{1,3}){3})/);
      if (gwMatch?.[1] && isValidIpv4(gwMatch[1])) {
        meta.configGateway = gwMatch[1];
      }
    }

    const net0Raw = String(cfg.net0 || "").trim();
    if (net0Raw) {
      const bridgeMatch = net0Raw.match(/\bbridge=([a-zA-Z0-9._-]+)/);
      if (bridgeMatch?.[1]) meta.configBridge = bridgeMatch[1];
    }

    const descRaw = String(cfg.description || "").trim();
    if (descRaw) {
      let descDecoded = descRaw;
      try {
        descDecoded = decodeURIComponent(descRaw);
      } catch {
        descDecoded = descRaw;
      }
      const pubMatch = descDecoded.match(/Public\s+IP\s*:\s*(\d{1,3}(?:\.\d{1,3}){3})/i);
      if (pubMatch?.[1] && isValidIpv4(pubMatch[1]) && pubMatch[1] !== "0.0.0.0") {
        meta.descriptionPublicIp = pubMatch[1];
      }
      const tunMatch = descDecoded.match(/Tunnel\s+IP\s*:\s*(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?/i);
      if (tunMatch?.[1] && isValidIpv4(tunMatch[1])) {
        meta.descriptionTunnelIp = tunMatch[1];
        if (tunMatch[2]) {
          const p = Number(tunMatch[2]);
          if (Number.isInteger(p) && p >= 1 && p <= 32) meta.descriptionTunnelCidr = p;
        }
      }
      const ownerMatch = descDecoded.match(/Owner\s*:\s*([^\s|,;]+@[^\s|,;]+)/i);
      if (ownerMatch?.[1]) meta.descriptionOwnerEmail = ownerMatch[1].trim().toLowerCase();
      const osDescMatch = descDecoded.match(/\bOS\s*:\s*([^|\r\n]+)/i);
      if (osDescMatch?.[1]) meta.descriptionOs = osDescMatch[1].trim();
      const planMatch = descDecoded.match(/\bPlan\s*:\s*([^|\r\n]+)/i);
      if (planMatch?.[1]) meta.descriptionPlan = planMatch[1].trim();
    }

    const ostype = String(cfg.ostype || "").trim().toLowerCase();
    if (ostype.startsWith("win") || ostype.startsWith("w2k")) {
      meta.osPrettyName = "Windows Server";
    }
    if (Number(cfg.balloon) === 0 && Number(cfg.numa) === 1) {
      meta.isVdsConfig = true;
    }
  }

  if (isRunning && !isGuestAgentCachedOffline(realNode, vmid)) {
    const [ifacesRes, osRes] = await Promise.all([
      callProxmoxApi(
        "GET",
        `/nodes/${encNode}/qemu/${encVmid}/agent/network-get-interfaces`,
        undefined,
        { timeoutMs: 2_500 },
      ).catch(() => ({ ok: false, data: undefined })),
      callProxmoxApi(
        "GET",
        `/nodes/${encNode}/qemu/${encVmid}/agent/get-osinfo`,
        undefined,
        { timeoutMs: 2_500 },
      ).catch(() => ({ ok: false, data: undefined })),
    ]);

    if (!ifacesRes.ok && !osRes.ok) {
      markGuestAgentOffline(realNode, vmid);
    } else {
      clearGuestAgentNegativeCache(realNode, vmid);
      gotAnyData = true;
    }

    if (ifacesRes.ok && ifacesRes.data) {
      const rawIfaces = Array.isArray((ifacesRes.data as { result?: unknown })?.result)
        ? ((ifacesRes.data as { result: Array<Record<string, unknown>> }).result)
        : Array.isArray(ifacesRes.data)
          ? (ifacesRes.data as Array<Record<string, unknown>>)
          : [];
      for (const iface of rawIfaces) {
        const name = String(iface?.name || "").trim();
        if (/^(lo|docker|veth|br-|virbr|cni|flannel|cali|kube|tun|tap)/i.test(name)) continue;
        const addrs = Array.isArray(iface?.["ip-addresses"])
          ? (iface["ip-addresses"] as Array<Record<string, unknown>>)
          : [];
        for (const addr of addrs) {
          const type = String(addr?.["ip-address-type"] || "").toLowerCase();
          const ipVal = String(addr?.["ip-address"] || "").trim();
          const prefixNum = Number(addr?.prefix || 0);
          if (type === "ipv4" && isValidIpv4(ipVal)) {
            if (ipVal === "0.0.0.0" || ipVal.startsWith("127.") || ipVal.startsWith("169.254.")) continue;
            if (!isPrivateIpv4(ipVal)) {
              if (!meta.guestPublicIpv4) meta.guestPublicIpv4 = ipVal;
            } else if (!meta.guestPrivateIpv4) {
              meta.guestPrivateIpv4 = ipVal;
              if (Number.isInteger(prefixNum) && prefixNum >= 1 && prefixNum <= 32) {
                meta.guestPrivateCidr = prefixNum;
              }
            }
          } else if (type === "ipv6" && ipVal && ipVal.includes(":")) {
            const lower = ipVal.toLowerCase();
            if (lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
              continue;
            }
            if (!meta.guestGlobalIpv6) meta.guestGlobalIpv6 = ipVal;
          }
        }
      }
    }

    if (osRes.ok && osRes.data && typeof osRes.data === "object") {
      const osObj =
        ((osRes.data as { result?: Record<string, unknown> })?.result &&
        typeof (osRes.data as { result?: unknown }).result === "object"
          ? (osRes.data as { result: Record<string, unknown> }).result
          : (osRes.data as Record<string, unknown>));
      const pretty = String(osObj["pretty-name"] || "").trim();
      const combined = [String(osObj.name || "").trim(), String(osObj["version-id"] || osObj.version || "").trim()]
        .filter(Boolean)
        .join(" ")
        .trim();
      if (pretty || combined) {
        meta.osPrettyName = pretty || combined;
      }
    }
  }

  if (!gotAnyData) return null;
  if (!process.env.VITEST) {
    vmRealMetadataCache.set(cacheKey, { data: meta, expiresAt: Date.now() + VM_REAL_METADATA_TTL_MS });
  }
  return meta;
}

function isProxmoxVmMissingError(res: { status?: number; error?: string }): boolean {
  if (res.status === 404) return true;
  const msg = (res.error || "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("no such") ||
    msg.includes("not found") ||
    /\bhttp\s*404\b/.test(msg)
  );
}

async function waitForProxmoxTask(
  node: string,
  upid: string,
  timeoutMs = 90_000,
  onLogLines?: (lines: string[]) => void,
): Promise<{ ok: boolean; exitstatus?: string; error?: string; timedOut?: boolean }> {
  const started = Date.now();
  const realNode = resolveRealProxmoxNode(node);
  const encNode = encodeURIComponent(realNode);
  const encUpid = encodeURIComponent(upid);
  const pollIntervalMs = timeoutMs <= 20_000 ? 750 : 1500;

  while (Date.now() - started < timeoutMs) {
    const res = await callProxmoxApi("GET", `/nodes/${encNode}/tasks/${encUpid}/status`);
    if (onLogLines) {
      const lines = await fetchProxmoxTaskLogLines(realNode, upid);
      if (lines.length > 0) onLogLines(lines);
    }
    if (res.ok && res.data && typeof res.data === "object") {
      const d = res.data as { status?: string; exitstatus?: string };
      if (d.status === "stopped") {
        if (d.exitstatus === "OK") {
          return { ok: true, exitstatus: d.exitstatus };
        }
        return {
          ok: false,
          ...(d.exitstatus ? { exitstatus: d.exitstatus } : {}),
          error: `Proxmox task failed: ${d.exitstatus || "unknown error"}`,
        };
      }
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
  return { ok: false, timedOut: true, error: "Proxmox task timed out waiting for completion." };
}

async function allocateNextProxmoxVmid(): Promise<number> {
  const nextRes = await callProxmoxApi("GET", "/cluster/nextid");
  const suggested = Number(nextRes.data || 0);
  if (nextRes.ok && Number.isInteger(suggested) && suggested >= 100 && suggested < 9000) {
    return suggested;
  }
  const existingIds = new Set(Array.from(serverStore.values()).map((s) => s.vmid));
  for (let candidate = 200; candidate < 8999; candidate++) {
    if (!existingIds.has(candidate)) return candidate;
  }
  return 200 + Math.floor(Math.random() * 5000);
}

export async function listManagedInfraServers(options?: {
  suppressQueueDrain?: boolean;
  reconcileIpAssignments?: boolean;
  bypassCache?: boolean;
}): Promise<{
  proxmox: ProxmoxConfigStatus;
  servers: ManagedInfraServer[];
}> {
  const bypassCache =
    Boolean(options?.bypassCache) ||
    Boolean(options?.reconcileIpAssignments) ||
    Boolean(process.env.VITEST);
  if (!bypassCache && infraListCache && Date.now() < infraListCache.expiresAt) {
    return infraListCache.value;
  }
  if (!bypassCache && infraListInFlight) {
    return infraListInFlight;
  }

  const runFetch = async (): Promise<{
    proxmox: ProxmoxConfigStatus;
    servers: ManagedInfraServer[];
  }> => {
    hydrateServerStoreFromDisk();
  const proxmox = getProxmoxConfigStatus();
  const configuredTemplateVmid = Number(
    (process.env.PROXMOX_TEMPLATE_VMID || process.env.PVE_TEMPLATE_VMID || "").trim() || 0,
  );
  const ipEntries = await listOvhTunnelIps().catch(() => []);
  const ipByVmid = buildUniqueAssignedIpMap(ipEntries);

  let enrichedProxmox: ProxmoxConfigStatus = proxmox;
  let proxmoxLiveOk = false;
  let serverRegistryChanged = false;
  if (proxmox.configured) {
    let activeNode = resolveRealProxmoxNode(proxmox.node, "spa");
    let [health, live] = await Promise.all([
      probeProxmoxClusterHealth(),
      callProxmoxApi("GET", `/nodes/${encodeURIComponent(activeNode)}/qemu`),
    ]);
    enrichedProxmox = health.proxmox;

    // If configured node name failed (e.g. defaulted to "pve" while real node is "spa"), retry discovered online node once
    const discoveredNode = resolveRealProxmoxNode(health.proxmox.node, activeNode);
    if ((!live.ok || !Array.isArray(live.data)) && discoveredNode && discoveredNode !== activeNode) {
      console.warn(
        `[SparrowX Proxmox] /nodes/${activeNode}/qemu failed (${live.error || "API error"}); retrying discovered node '${discoveredNode}'.`,
      );
      activeNode = discoveredNode;
      live = await callProxmoxApi("GET", `/nodes/${encodeURIComponent(activeNode)}/qemu`);
    } else if (!live.ok) {
      console.warn(
        `[SparrowX Proxmox] /nodes/${activeNode}/qemu failed: ${live.error || "API error"}`,
      );
    }

    const discoveredTemplates: ProxmoxTemplateSummary[] = [];
    const liveVmids = new Set<number>();

    if (live.ok && Array.isArray(live.data)) {
      proxmoxLiveOk = true;
      const taskLogRefreshJobs: Array<Promise<void>> = [];

      for (const vm of live.data as Array<Record<string, unknown>>) {
        const vmid = Number(vm.vmid || 0);
        if (!vmid) continue;
        const pveId = `pve-${activeNode}-${vmid}`;

        // Never expose Proxmox VM templates (e.g. tpl-debian-12 / template=1) as active tenant servers
        if (isProxmoxTemplateVm(vm, configuredTemplateVmid)) {
          const tplName = String(vm.name || `template-${vmid}`);
          discoveredTemplates.push({
            vmid,
            name: tplName,
            osKey: inferOsKeyFromTemplateName(tplName),
          });
          serverStore.delete(pveId);
          continue;
        }

        liveVmids.add(vmid);
        const existingByVmid = Array.from(serverStore.values()).find((s) => s.vmid === vmid);
        const candidateIp = ipByVmid.get(vmid);
        const mappedIp = candidateIp &&
          (!candidateIp.assignedServerId || candidateIp.assignedServerId === existingByVmid?.id)
          ? candidateIp
          : undefined;
        if (existingByVmid?.subscriptionStatus === "terminated") {
          // Keep terminated service records as durable tombstones so discovery cannot
          // make a canceled subscription active again if the VM reappears briefly.
          continue;
        }
        const id = existingByVmid?.id || pveId;
        const existing = existingByVmid || serverStore.get(id);

        // On an explicit admin reconciliation, remove a stale duplicate IP
        // from a VM only when the pool has exactly one assignment for that IP,
        // it maps to a different live VMID, and that VMID's unique mapping is
        // the same pool row. Keep the unassigned VM blocked from IP-dependent
        // actions until an address is provisioned for it.
        const existingIp = existing?.ipv4.trim() || "";
        const competingAssignments = options?.reconcileIpAssignments && existing && hasRealIpv4(existingIp)
          ? ipEntries.filter((entry) => entry.status === "assigned" && entry.publicIpv4.trim() === existingIp)
          : [];
        const assignedElsewhere = competingAssignments.length === 1
          ? competingAssignments[0]
          : undefined;
        const assignedVmid = Number(assignedElsewhere?.assignedVmid || 0);
        const assignedServer = Array.from(serverStore.values()).find((server) => server.vmid === assignedVmid);
        const staleDuplicateIp = Boolean(
          assignedElsewhere &&
          assignedVmid > 0 &&
          assignedVmid !== vmid &&
          live.data instanceof Array &&
          live.data.some((guest) => Number((guest as Record<string, unknown>).vmid || 0) === assignedVmid) &&
          ipByVmid.get(assignedVmid)?.id === assignedElsewhere.id &&
          (!assignedElsewhere.assignedServerId || assignedElsewhere.assignedServerId === assignedServer?.id),
        );

        const isActivelyProvisioning =
          existing?.provisioningState === "cloning" ||
          existing?.provisioningState === "configuring";

        const cpuPct = Math.min(100, Math.max(0, Math.round(Number(vm.cpu || 0) * 100)));
        const ramTotalGb =
          isActivelyProvisioning && existing?.ramTotalGb
            ? existing.ramTotalGb
            : Math.max(1, Math.round(Number(vm.maxmem || 0) / 1073741824));
        const ramUsedGb = Number((Number(vm.mem || 0) / 1073741824).toFixed(2));
        const diskTotalGb =
          isActivelyProvisioning && existing?.diskTotalGb
            ? existing.diskTotalGb
            : Math.max(1, Math.round(Number(vm.maxdisk || 0) / 1073741824));
        const diskUsedGb = Number((Number(vm.disk || 0) / 1073741824).toFixed(2));
        const statusRaw = String(vm.status || "stopped").toLowerCase();
        const status: ManagedServerStatus = isActivelyProvisioning
          ? "provisioning"
          : statusRaw === "running"
            ? "running"
            : "stopped";

        const qmpstatus =
          typeof vm.qmpstatus === "string" && vm.qmpstatus.trim()
            ? vm.qmpstatus.trim()
            : statusRaw;
        const liveMirror: NonNullable<ManagedInfraServer["liveMirror"]> = {
          qmpstatus,
          diskReadMb: Number((Number(vm.diskread || 0) / (1024 * 1024)).toFixed(1)),
          diskWriteMb: Number((Number(vm.diskwrite || 0) / (1024 * 1024)).toFixed(1)),
          netInKb: Number((Number(vm.netin || 0) / 1024).toFixed(1)),
          netOutKb: Number((Number(vm.netout || 0) / 1024).toFixed(1)),
        };

        const updatedServer: ManagedInfraServer = {
          id,
          ...(existing?.ownerEmail ? { ownerEmail: existing.ownerEmail } : {}),
          vmid,
          node: activeNode,
          name: existing?.name || String(vm.name || `vm-${vmid}`),
          hostname: existing?.hostname || `${String(vm.name || `vm-${vmid}`)}.sparrowx.net`,
          category: existing?.category || "vps",
          planId: existing?.planId || "proxmox-vm",
          planName: existing?.planName || "SparrowX KVM Instance",
          region:
            normalizeRegionDisplayLabel(
              existing?.region || mappedIp?.region,
              existing?.tunnelBridge || mappedIp?.bridge,
              existing?.tunnelPrivateIp || mappedIp?.tunnelPrivateIp,
            ) || "Mumbai, India",
          os: existing?.os || "Linux (Cloud-Init)",
          ...(existing?.osId ? { osId: existing.osId } : {}),
          status,
          ipv4: mappedIp?.publicIpv4 || (staleDuplicateIp ? "Unassigned" : existing?.ipv4) || "Unassigned",
          ...(existing?.tunnelPrivateIp || mappedIp?.tunnelPrivateIp
            ? { tunnelPrivateIp: existing?.tunnelPrivateIp || mappedIp?.tunnelPrivateIp }
            : {}),
          ...(existing?.tunnelGateway || mappedIp?.gateway
            ? { tunnelGateway: existing?.tunnelGateway || mappedIp?.gateway }
            : {}),
          ...(existing?.tunnelBridge || mappedIp?.bridge
            ? { tunnelBridge: existing?.tunnelBridge || mappedIp?.bridge }
            : {}),
          extraIpv4s: existing?.extraIpv4s || [],
          ipv6: existing?.ipv6 || "—",
          rdns: existing?.rdns || `${String(vm.name || `vm-${vmid}`)}.sparrowx.net`,
          sshUser: existing?.sshUser || "root",
          sshPort: existing?.sshPort || 22,
          sshKeys: existing?.sshKeys || [],
          wireguardEnabled: existing?.wireguardEnabled ?? Boolean(mappedIp),
          wireguardIp:
            existing?.wireguardIp ||
            (mappedIp ? `${mappedIp.tunnelPrivateIp}/${mappedIp.cidrPrefix}` : "—"),
          ddosMode: existing?.ddosMode || "XDP/eBPF Always-On",
          cpuCores:
            isActivelyProvisioning && existing?.cpuCores
              ? existing.cpuCores
              : Number(vm.cpus || existing?.cpuCores || 1),
          cpuUsagePct: cpuPct,
          ramTotalGb,
          ramUsedGb,
          diskTotalGb,
          diskUsedGb,
          bandwidthUsedTb: Math.max(
            existing?.bandwidthUsedTb ?? 0,
            Number(((Number(vm.netin || 0) + Number(vm.netout || 0)) / 1024 ** 4).toFixed(3)),
          ),
          bandwidthQuotaTb: existing?.bandwidthQuotaTb ?? 10,
          uptimeSeconds: Number(vm.uptime || 0),
          monthlyPriceInr: existing?.monthlyPriceInr ?? 0,
          nextDueDate: existing?.nextDueDate ?? "—",
          proxmoxBacked: true,
          telemetryLive: true,
          ...(existing?.templateVmid ? { templateVmid: existing.templateVmid } : {}),
          provisioningState: existing?.provisioningState || "ready",
          ...(existing?.provisioningMessage
            ? { provisioningMessage: existing.provisioningMessage }
            : {}),
          ...(existing?.provisioningUpid
            ? { provisioningUpid: existing.provisioningUpid }
            : {}),
          ...(existing?.provisioningProgressPct !== undefined
            ? { provisioningProgressPct: existing.provisioningProgressPct }
            : {}),
          ...(existing?.provisioningStartedAt
            ? { provisioningStartedAt: existing.provisioningStartedAt }
            : {}),
          ...(existing?.provisioningLogs
            ? { provisioningLogs: existing.provisioningLogs }
            : {}),
          ...(existing?.initialRootPassword
            ? { initialRootPassword: existing.initialRootPassword }
            : {}),
          ...(existing?.initialPasswordGeneratedAt
            ? { initialPasswordGeneratedAt: existing.initialPasswordGeneratedAt }
            : {}),
          liveMirror,
          snapshots: existing?.snapshots || [],
        };

        serverStore.set(id, updatedServer);
        if ((mappedIp && existing?.ipv4 !== mappedIp.publicIpv4) || (staleDuplicateIp && existing?.ipv4 !== "Unassigned")) {
          serverRegistryChanged = true;
        }

        if (isActivelyProvisioning && updatedServer.provisioningUpid) {
          const activeUpid = updatedServer.provisioningUpid;
          const stage: ProvisioningLogEntry["stage"] =
            updatedServer.provisioningState === "configuring" ? "configure" : "clone";
          taskLogRefreshJobs.push(
            fetchProxmoxTaskLogLines(activeNode, activeUpid)
              .then((lines) => {
                if (lines.length === 0) return;
                const pct = extractPercentFromLogLines(lines);
                if (pct !== null && stage === "clone") {
                  updatedServer.provisioningProgressPct = Math.max(
                    updatedServer.provisioningProgressPct ?? 20,
                    Math.min(72, 20 + Math.round(pct * 0.52)),
                  );
                  updatedServer.provisioningMessage = `Installing ${updatedServer.os} on your high-performance server (${pct}%)...`;
                  appendProvisioningLog(
                    updatedServer,
                    "clone",
                    `Installing ${updatedServer.os} system image (${pct}% complete)`,
                  );
                }
              })
              .catch(() => {}),
          );
        }

        if (status === "running" && !isActivelyProvisioning && (updatedServer.uptimeSeconds === 0 || updatedServer.ramUsedGb === 0 || updatedServer.cpuUsagePct === 0)) {
          taskLogRefreshJobs.push(
            getProxmoxVmLiveStatus(activeNode, vmid)
              .then((detail) => {
                if (detail.ok && detail.status) {
                  updatedServer.cpuUsagePct = detail.status.cpuPct;
                  if (detail.status.ramTotalGb > 0) updatedServer.ramTotalGb = Math.max(1, Math.round(detail.status.ramTotalGb));
                  updatedServer.ramUsedGb = detail.status.ramUsedGb;
                  if (detail.status.diskTotalGb > 0) updatedServer.diskTotalGb = Math.max(1, Math.round(detail.status.diskTotalGb));
                  if (detail.status.diskUsedGb > 0) updatedServer.diskUsedGb = detail.status.diskUsedGb;
                  if (detail.status.uptimeSeconds > 0) updatedServer.uptimeSeconds = detail.status.uptimeSeconds;
                  updatedServer.status = detail.status.status === "running" ? "running" : updatedServer.status;
                } else if (detail.error) {
                  console.warn(`[SparrowX Proxmox] Live telemetry /nodes/${activeNode}/qemu/${vmid}/status/current failed: ${detail.error}`);
                }
              })
              .catch((err) => {
                console.warn(`[SparrowX Proxmox] Live telemetry error for VMID ${vmid} on node '${activeNode}':`, err instanceof Error ? err.message : err);
              }),
          );
        }

        if (status === "running" && diskUsedGb === 0 && !isActivelyProvisioning) {
          taskLogRefreshJobs.push(
            fetchGuestAgentRootDiskUsedGb(activeNode, vmid)
              .then((usedGb) => {
                if (usedGb !== null) {
                  updatedServer.diskUsedGb = usedGb;
                }
              })
              .catch(() => {}),
          );
        }

        const needsMetadataHydration =
          !staleDuplicateIp &&
          !isActivelyProvisioning &&
          updatedServer.provisioningState !== "awaiting_ip" &&
          (!hasRealIpv4(updatedServer.ipv4) ||
            isPrivateIpv4(updatedServer.ipv4) ||
            !updatedServer.tunnelPrivateIp ||
            updatedServer.os === "Linux (Cloud-Init)" ||
            updatedServer.ipv6 === "—");

        if (needsMetadataHydration) {
          taskLogRefreshJobs.push(
            fetchProxmoxVmRealMetadata(activeNode, vmid, status === "running", Boolean(options?.bypassCache))
              .then(async (meta) => {
                if (!meta) return;
                const effectiveBridge = meta.configBridge || updatedServer.tunnelBridge;
                const effectivePrivateIp =
                  meta.descriptionTunnelIp ||
                  (meta.configIp && isPrivateIpv4(meta.configIp) ? meta.configIp : undefined) ||
                  meta.guestPrivateIpv4 ||
                  updatedServer.tunnelPrivateIp;
                const effectiveGateway = meta.configGateway || updatedServer.tunnelGateway;
                const effectiveCidr =
                  meta.descriptionTunnelCidr || meta.configCidrPrefix || meta.guestPrivateCidr || 24;

                const isOwnedByOtherLiveVm = (entry: (typeof ipEntries)[number]) =>
                  entry.status === "assigned" &&
                  typeof entry.assignedVmid === "number" &&
                  entry.assignedVmid > 0 &&
                  entry.assignedVmid !== vmid &&
                  liveVmids.has(entry.assignedVmid);

                const publicCandidates = [
                  meta.descriptionPublicIp,
                  meta.configIp && !isPrivateIpv4(meta.configIp) ? meta.configIp : undefined,
                  meta.guestPublicIpv4,
                ].filter((ip): ip is string => Boolean(ip && isValidIpv4(ip)));

                const poolMatch =
                  (effectivePrivateIp
                    ? ipEntries.find(
                        (e) => !isOwnedByOtherLiveVm(e) && e.tunnelPrivateIp.trim() === effectivePrivateIp,
                      )
                    : undefined) ||
                  (publicCandidates.length > 0
                    ? ipEntries.find(
                        (e) => !isOwnedByOtherLiveVm(e) && publicCandidates.includes(e.publicIpv4.trim()),
                      )
                    : undefined);

                let changed = false;

                if (poolMatch) {
                  if (updatedServer.ipv4 !== poolMatch.publicIpv4) {
                    updatedServer.ipv4 = poolMatch.publicIpv4;
                    changed = true;
                  }
                  if (poolMatch.tunnelPrivateIp && updatedServer.tunnelPrivateIp !== poolMatch.tunnelPrivateIp) {
                    updatedServer.tunnelPrivateIp = poolMatch.tunnelPrivateIp;
                    changed = true;
                  }
                  if (poolMatch.gateway && updatedServer.tunnelGateway !== poolMatch.gateway) {
                    updatedServer.tunnelGateway = poolMatch.gateway;
                    changed = true;
                  }
                  if (poolMatch.bridge && updatedServer.tunnelBridge !== poolMatch.bridge) {
                    updatedServer.tunnelBridge = poolMatch.bridge;
                    changed = true;
                  }
                  if (poolMatch.assignedVmid !== vmid || poolMatch.assignedServerId !== updatedServer.id) {
                    const bound = await bindOvhTunnelIpToDiscoveredVm(poolMatch.id, {
                      serverId: updatedServer.id,
                      vmid,
                      ownerEmail: updatedServer.ownerEmail || meta.descriptionOwnerEmail,
                    }).catch(() => null);
                    if (bound) {
                      poolMatch.status = bound.status;
                      if (bound.assignedVmid !== undefined) poolMatch.assignedVmid = bound.assignedVmid;
                      if (bound.assignedServerId !== undefined) poolMatch.assignedServerId = bound.assignedServerId;
                      if (bound.assignedOwnerEmail) poolMatch.assignedOwnerEmail = bound.assignedOwnerEmail;
                    }
                  }
                } else {
                  const directPublicIp = publicCandidates.find(
                    (cand) => !ipEntries.some((e) => e.publicIpv4.trim() === cand && isOwnedByOtherLiveVm(e)),
                  );
                  if (directPublicIp && (!hasRealIpv4(updatedServer.ipv4) || isPrivateIpv4(updatedServer.ipv4))) {
                    updatedServer.ipv4 = directPublicIp;
                    changed = true;
                  } else if (
                    !hasRealIpv4(updatedServer.ipv4) &&
                    effectivePrivateIp &&
                    isValidIpv4(effectivePrivateIp)
                  ) {
                    updatedServer.ipv4 = effectivePrivateIp;
                    changed = true;
                  }
                }

                if (effectivePrivateIp && !updatedServer.tunnelPrivateIp) {
                  updatedServer.tunnelPrivateIp = effectivePrivateIp;
                  changed = true;
                }
                if (effectiveGateway && !updatedServer.tunnelGateway) {
                  updatedServer.tunnelGateway = effectiveGateway;
                  changed = true;
                }
                if (effectiveBridge && !updatedServer.tunnelBridge) {
                  updatedServer.tunnelBridge = effectiveBridge;
                  changed = true;
                }
                const finalPriv = updatedServer.tunnelPrivateIp || effectivePrivateIp;
                if (poolMatch || finalPriv) {
                  updatedServer.wireguardEnabled = true;
                  if (updatedServer.wireguardIp === "—" && finalPriv) {
                    updatedServer.wireguardIp = `${finalPriv}/${poolMatch?.cidrPrefix || effectiveCidr}`;
                    changed = true;
                  }
                }

                const inferredRegion = normalizeRegionDisplayLabel(
                  poolMatch?.region,
                  updatedServer.tunnelBridge || effectiveBridge,
                  finalPriv,
                );
                if (
                  inferredRegion &&
                  (!existing?.region || updatedServer.id.startsWith("pve-")) &&
                  updatedServer.region !== inferredRegion
                ) {
                  updatedServer.region = inferredRegion;
                  changed = true;
                }

                const realOs = meta.osPrettyName || meta.descriptionOs;
                if (
                  realOs &&
                  (!existing?.os ||
                    updatedServer.os === "Linux (Cloud-Init)" ||
                    updatedServer.os === "Linux (KVM)") &&
                  updatedServer.os !== realOs
                ) {
                  updatedServer.os = realOs;
                  changed = true;
                }

                if (meta.guestGlobalIpv6 && updatedServer.ipv6 === "—") {
                  updatedServer.ipv6 = meta.guestGlobalIpv6;
                  changed = true;
                }
                if (!updatedServer.ownerEmail && meta.descriptionOwnerEmail) {
                  updatedServer.ownerEmail = meta.descriptionOwnerEmail;
                  changed = true;
                }
                if (!existing?.category && meta.isVdsConfig && updatedServer.category !== "vds") {
                  updatedServer.category = "vds";
                  changed = true;
                }

                if (changed) {
                  serverRegistryChanged = true;
                }
              })
              .catch(() => {}),
          );
        }
      }

      if (taskLogRefreshJobs.length > 0) {
        await Promise.all(taskLogRefreshJobs);
      }

      if (serverRegistryChanged) persistServerStoreToDisk();

      for (const [key, srv] of serverStore.entries()) {
        if (
          (key.startsWith(`pve-${activeNode}-`) || key.startsWith(`pve-${proxmox.node}-`)) &&
          !liveVmids.has(srv.vmid) &&
          srv.subscriptionStatus !== "terminated"
        ) {
          serverStore.delete(key);
        }
      }
    }

    enrichedProxmox = {
      ...enrichedProxmox,
      templates: discoveredTemplates.sort((a, b) => a.vmid - b.vmid),
    };

    if (
      !options?.suppressQueueDrain &&
      enrichedProxmox.nodeOnline &&
      Array.from(serverStore.values()).some(
        (s) => {
          if (
            s.provisioningState !== "awaiting_ip" ||
            isRyzenManualDeliveryPlan(s.planId, s.planName) ||
            provisioningInFlight.has(s.id) ||
            drainPendingIds.has(s.id)
          ) {
            return false;
          }
          const targetRegion = normalizeInfraRegion(s.region);
          return ipEntries.some(
            (e) => e.status === "free" && normalizeInfraRegion(e.region) === targetRegion,
          );
        },
      )
    ) {
      void drainAwaitingIpServers().catch(() => {});
    }
  }

  const activeServers = Array.from(serverStore.values()).filter(
    (s) => s.subscriptionStatus !== "terminated",
  );
  const conflictingIps = findInfraPublicIpConflicts(activeServers);
  const servers = activeServers.map((server) => {
    const visibleServer =
      proxmox.configured && !proxmoxLiveOk && server.proxmoxBacked
        ? { ...server, telemetryLive: false }
        : server;
    const ipConflict = conflictingIps.has(server.ipv4.trim());
    return { ...visibleServer, ipConflict };
  });

    return {
      proxmox: enrichedProxmox,
      servers,
    };
  };

  if (bypassCache) {
    return runFetch();
  }

  const fetchGeneration = infraListCacheGeneration;
  infraListInFlight = runFetch()
    .then((result) => {
      if (fetchGeneration === infraListCacheGeneration) {
        infraListCache = {
          value: result,
          expiresAt: Date.now() + INFRA_LIST_CACHE_TTL_MS,
        };
      }
      return result;
    })
    .finally(() => {
      if (fetchGeneration === infraListCacheGeneration) {
        infraListInFlight = null;
      }
    });

  return infraListInFlight;
}

function detectPrimaryDiskFromConfig(vmCfg?: Record<string, unknown> | null): {
  diskKey: string;
  currentSizeGb: number;
  hasCloudInitDrive: boolean;
  existingBridge?: string;
} {
  let diskKey = "scsi0";
  let currentSizeGb = 0;
  let hasCloudInitDrive = false;
  let existingBridge: string | undefined;

  if (vmCfg && typeof vmCfg === "object") {
    for (const [k, rawVal] of Object.entries(vmCfg)) {
      const val = String(rawVal ?? "");
      if (val.toLowerCase().includes("cloudinit")) {
        hasCloudInitDrive = true;
      }
      if (k === "net0") {
        const bMatch = val.match(/\bbridge=([a-zA-Z0-9._-]+)/);
        if (bMatch?.[1]) existingBridge = bMatch[1];
      }
    }
    for (const candidate of ["scsi0", "virtio0", "sata0", "ide0"]) {
      const spec = String(vmCfg[candidate] ?? "");
      if (spec && !spec.toLowerCase().includes("cloudinit") && !spec.toLowerCase().includes("media=cdrom")) {
        diskKey = candidate;
        const gMatch = spec.match(/\bsize=(\d+(?:\.\d+)?)([GMTK])\b/i);
        if (gMatch?.[1] && gMatch?.[2]) {
          const num = Number(gMatch[1]);
          const unit = gMatch[2].toUpperCase();
          currentSizeGb =
            unit === "T"
              ? num * 1024
              : unit === "G"
                ? num
                : unit === "M"
                  ? num / 1024
                  : num / (1024 * 1024);
        }
        break;
      }
    }
  }

  return {
    diskKey,
    currentSizeGb,
    hasCloudInitDrive,
    ...(existingBridge ? { existingBridge } : {}),
  };
}

export async function setupProxmoxVmNetworkAndBridge(
  node: string,
  vmid: number,
  server: ManagedInfraServer,
  options?: {
    rootPassword?: string;
    sshPublicKey?: string;
    tunnelPrivateIp?: string;
    tunnelCidrPrefix?: number;
    tunnelGateway?: string;
    bridge?: string;
    onProgress?: (
      stage: "configure" | "boot",
      message: string,
      progressPct?: number,
      upid?: string,
    ) => void;
  },
): Promise<{ ok: boolean; error?: string }> {
  const encNode = encodeURIComponent(node);
  const encVmid = encodeURIComponent(String(vmid));

  // Inspect cloned template hardware layout (boot disk bus, current size, cloudinit drive, bridge)
  const existingCfgRes = await callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/config`).catch(
    () => ({ ok: false, data: undefined }),
  );
  const hw = detectPrimaryDiskFromConfig(
    existingCfgRes.ok && existingCfgRes.data && typeof existingCfgRes.data === "object"
      ? (existingCfgRes.data as Record<string, unknown>)
      : null,
  );

  const bridge =
    options?.bridge ||
    server.tunnelBridge ||
    process.env.PROXMOX_BRIDGE ||
    process.env.PVE_BRIDGE ||
    hw.existingBridge ||
    "vmbr1";
  const gateway =
    options?.tunnelGateway ||
    server.tunnelGateway ||
    process.env.PROXMOX_GATEWAY ||
    process.env.PVE_GATEWAY ||
    "10.10.10.1";
  const vmIp = options?.tunnelPrivateIp || server.tunnelPrivateIp || server.ipv4;
  const cidrPrefix = options?.tunnelCidrPrefix || 24;
  const storagePool = (process.env.PROXMOX_STORAGE || process.env.PVE_STORAGE || "local-lvm").trim();

  options?.onProgress?.(
    "configure",
    "Configuring dedicated CPU, memory, network & SSH security...",
    76,
  );

  const vmMtu = resolveVmMtu();
  const vmFirewall = resolveVmFirewallFlag();
  const existingCfgObj =
    existingCfgRes.ok && existingCfgRes.data && typeof existingCfgRes.data === "object"
      ? (existingCfgRes.data as Record<string, unknown>)
      : null;
  const isDedicatedTier =
    server.category === "vds" ||
    server.category === "dedicated" ||
    server.category === "bare-metal";

  const configPayload: Record<string, string | number> = {
    cores: server.cpuCores,
    memory: server.ramTotalGb * 1024,
    cpu: (process.env.PROXMOX_VM_CPU_TYPE || "host").trim() || "host",
    cpuunits: isDedicatedTier ? 2048 : 1024,
    net0: `virtio,bridge=${bridge},mtu=${vmMtu},firewall=${vmFirewall}`,
    ipconfig0: `ip=${vmIp}/${cidrPrefix},gw=${gateway}`,
    nameserver: process.env.PROXMOX_NAMESERVERS || process.env.PVE_NAMESERVERS || "1.1.1.1 8.8.8.8",
    searchdomain: "sparrowx.net",
    onboot: 1,
    agent: "enabled=1,fstrim_cloned_disks=1",
    ciuser: "root",
    description: `SparrowX VPS | Order: ${server.id} | Owner: ${server.ownerEmail || "admin"} | Public IP: ${server.ipv4} | Tunnel IP: ${vmIp}/${cidrPrefix} (${bridge})`,
  };
  if (isDedicatedTier) {
    configPayload.balloon = 0;
    configPayload.numa = 1;
  }
  if (!existingCfgObj?.serial0) {
    configPayload.serial0 = "socket";
  }

  if (!hw.hasCloudInitDrive && existingCfgRes.ok) {
    configPayload.ide2 = `${storagePool}:cloudinit`;
  }
  const snippetsRes = await callProxmoxApi(
    "GET",
    `/nodes/${encNode}/storage/local/content?content=snippets`,
  ).catch(() => ({ ok: false, data: undefined }));
  let snippetAttached = false;
  if (snippetsRes.ok && Array.isArray(snippetsRes.data)) {
    const preferredSnippet =
      process.env.PROXMOX_CLOUDINIT_VENDOR_SNIPPET?.trim() || "local:snippets/sparrowx-ssh.yaml";
    const match = (snippetsRes.data as Array<Record<string, unknown>>).find(
      (item) => String(item?.volid || "").trim() === preferredSnippet,
    );
    if (match?.volid) {
      const existingCiCustom = existingCfgObj ? String(existingCfgObj.cicustom || "") : "";
      const preservedCiCustomFields = existingCiCustom
        .split(",")
        .map((field) => field.trim())
        .filter((field) => field && !field.startsWith("vendor="));
      configPayload.cicustom = [
        ...preservedCiCustomFields,
        `vendor=${String(match.volid).trim()}`,
      ].join(",");
      snippetAttached = true;
    } else {
      options?.onProgress?.(
        "configure",
        "Note: Cloud-Init vendor snippet missing on compute host — run scripts/proxmox-host-setup.sh --install-snippet for instant SSH & Guest Agent.",
        80,
      );
    }
  }
  if (snippetAttached) {
    clearGuestAgentNegativeCache(node, vmid);
  }
  if (options?.rootPassword) {
    configPayload.cipassword = options.rootPassword;
  }
  if (options?.sshPublicKey?.trim()) {
    configPayload.sshkeys = encodeURIComponent(options.sshPublicKey.trim());
  }

  const configRes = await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/config`, configPayload);
  if (!configRes.ok) {
    return { ok: false, error: configRes.error || "Failed to apply Proxmox Cloud-Init VM configuration." };
  }

  // Only grow the disk if the plan quota exceeds the template's current disk size (Proxmox forbids shrinking)
  if (server.diskTotalGb > 10 && server.diskTotalGb > Math.ceil(hw.currentSizeGb)) {
    options?.onProgress?.(
      "configure",
      `Provisioning ${server.diskTotalGb} GB NVMe Gen4 storage volume...`,
      82,
    );
    const resizeRes = await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/resize`, {
      disk: hw.diskKey,
      size: `${server.diskTotalGb}G`,
    });
    if (!resizeRes.ok) {
      console.warn(
        `[SparrowX Infra] Resize ${hw.diskKey} to ${server.diskTotalGb}G warning:`,
        resizeRes.error,
      );
    }
  }

  options?.onProgress?.("configure", "Applying first-boot security & root SSH credentials...", 88);
  await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/cloudinit`).catch(() => {});

  options?.onProgress?.("boot", "Booting your high-performance server & verifying network...", 92);
  const startRes = await callProxmoxApi("POST", `/nodes/${encNode}/qemu/${encVmid}/status/start`);
  if (!startRes.ok) {
    return { ok: false, error: startRes.error || "VM configured but failed to start on Proxmox." };
  }
  if (typeof startRes.data === "string" && startRes.data.startsWith("UPID:")) {
    await waitForProxmoxTask(node, startRes.data, 30_000);
  }

  return { ok: true };
}

export interface ProvisionServerInput {
  orderId: string;
  ownerEmail?: string | undefined;
  planId: string;
  planName: string;
  category: "bare-metal" | "dedicated" | "vds" | "vps";
  hostname: string;
  region: string;
  os: string;
  osId?: string | undefined;
  sshPublicKey?: string | undefined;
  preferredIpId?: string | undefined;
  monthlyPriceInr: number;
  cpuCores?: number;
  ramTotalGb?: number;
  diskTotalGb?: number;
  bandwidthQuotaTb?: number;
}

async function runAutomatedProxmoxDeployment(
  server: ManagedInfraServer,
  input: ProvisionServerInput,
): Promise<ManagedInfraServer> {
  if (isRyzenManualDeliveryPlan(input.planId, input.planName)) {
    return server;
  }
  const cfg = getProxmoxConfigStatus();
  if (!cfg.configured) return server;
  if (provisioningInFlight.has(server.id)) return server;
  provisioningInFlight.add(server.id);

  const node = cfg.node || server.node || "spa";
  const storagePool = (process.env.PROXMOX_STORAGE || process.env.PVE_STORAGE || "local-lvm").trim();
  let allocatedIpId: string | null = null;
  let vmCloned = false;

  console.info(
    `[SparrowX Infra] Starting automated Proxmox deployment for ${server.id} (${server.hostname}) on node ${node}`,
  );
  server.provisioningStartedAt = server.provisioningStartedAt || new Date().toISOString();
  server.provisioningProgressPct = 8;
  server.provisioningLogs = server.provisioningLogs ?? [];
  appendProvisioningLog(
    server,
    "allocate",
    `Preparing your high-performance ${server.os} server (${server.planName})`,
  );
  serverStore.set(server.id, server);
  persistServerStoreToDisk();

  try {
    const vmid = await allocateNextProxmoxVmid();
    const regionDefaults = getRegionNetworkDefaults(server.region);
    let allocated = null;
    if (input.preferredIpId?.trim()) {
      const claimed = await claimSpecificOvhTunnelIp({
        id: input.preferredIpId.trim(),
        serverId: server.id,
        vmid,
        ownerEmail: server.ownerEmail,
      });
      if (claimed.ok && claimed.entry) {
        allocated = claimed.entry;
      } else {
        appendProvisioningLog(
          server,
          "allocate",
          `Preferred IP unavailable (${claimed.error || "already claimed"}) — selecting next free ${regionDefaults.label} IP.`,
        );
      }
    }
    if (!allocated) {
      allocated = await allocateOvhTunnelIp({
        serverId: server.id,
        vmid,
        ownerEmail: server.ownerEmail,
        region: regionDefaults.region,
      });
    }
    // If pool appears empty and OVH API keys exist in prod, run a fast bounded sync & retry once
    if (
      !allocated &&
      !process.env.VITEST &&
      process.env.NODE_ENV !== "test" &&
      process.env.OVH_APP_KEY?.trim() &&
      process.env.OVH_APP_SECRET?.trim() &&
      process.env.OVH_CONSUMER_KEY?.trim()
    ) {
      appendProvisioningLog(
        server,
        "allocate",
        `Checking OVHcloud API for free ${regionDefaults.label} IPv4 addresses...`,
      );
      serverStore.set(server.id, server);
      persistServerStoreToDisk();
      await Promise.race([
        syncOvhApiAdditionalIps({
          region: regionDefaults.region,
          adaptRegionByGeo: true,
          force: true,
        }).catch(() => null),
        new Promise((r) => setTimeout(r, 6_000)),
      ]);
      allocated = await allocateOvhTunnelIp({
        serverId: server.id,
        vmid,
        ownerEmail: server.ownerEmail,
        region: regionDefaults.region,
      });
    }

    if (!allocated) {
      server.ipQueuedAt = server.ipQueuedAt || new Date().toISOString();
      server.ipQueuePriority = server.ipQueuePriority ?? computeDefaultIpQueuePriority(server);
      server.status = "provisioning";
      server.provisioningState = "awaiting_ip";
      server.provisioningProgressPct = 10;
      serverStore.set(server.id, server);
      const regionQueue = listQueuedAwaitingIpServers(regionDefaults.region);
      const queuePos =
        regionQueue.find((q) => q.id === server.id)?.queuePosition ?? regionQueue.length;
      console.warn(
        `[SparrowX Infra] No free IPv4 in ${regionDefaults.region} pool for ${server.id} (${server.hostname}); queued #${queuePos} (priority ${server.ipQueuePriority})`,
      );
      server.provisioningMessage = `Waiting for a dedicated IPv4 address in ${regionDefaults.label}. Your server is queued (#${queuePos}) and will deploy automatically once assigned.`;
      appendProvisioningLog(
        server,
        "allocate",
        `Queued in ${regionDefaults.label} (#${queuePos}, priority ${server.ipQueuePriority}) awaiting dedicated IPv4 assignment`,
      );
      serverStore.set(server.id, server);
      persistServerStoreToDisk();
      void notifyIpPoolExhaustedWebhook(server);
      return server;
    }

    allocatedIpId = allocated.id;
    delete server.ipQueuedAt;
    console.info(
      `[SparrowX Infra] Allocated ${allocated.publicIpv4} (${allocated.tunnelPrivateIp}) -> ${server.id} VMID ${vmid}`,
    );
    // Clear VMID from any prior terminated tombstone so a recycled Proxmox VMID is never hidden
    for (const [k, s] of serverStore.entries()) {
      if (k !== server.id && s.subscriptionStatus === "terminated" && s.vmid === vmid) {
        s.vmid = 0;
        serverStore.set(k, s);
      }
    }
    invalidateVmRealMetadataCache(node, vmid);
    server.vmid = vmid;
    server.node = node;
    server.status = "provisioning";
    server.ipv4 = allocated.publicIpv4;
    server.tunnelPrivateIp = allocated.tunnelPrivateIp;
    server.tunnelGateway = allocated.gateway;
    server.tunnelBridge = allocated.bridge;
    server.wireguardEnabled = true;
    server.wireguardIp = `${allocated.tunnelPrivateIp}/${allocated.cidrPrefix}`;
    server.provisioningState = "cloning";
    server.provisioningProgressPct = 14;
    server.provisioningMessage = `Installing ${server.os} on your high-performance server...`;
    appendProvisioningLog(
      server,
      "allocate",
      `Assigned dedicated Public IPv4 ${allocated.publicIpv4} & activated L3/L4 DDoS shield`,
    );
    serverStore.set(server.id, server);
    persistServerStoreToDisk();

    const templates = await listProxmoxTemplates(node);
    const templateVmid = matchTemplateVmidForOs(templates, input.osId, input.os);
    if (!templateVmid) {
      throw new Error(
        `No OS image currently available for "${input.os}". Please contact SparrowX support or verify compute node images.`,
      );
    }
    server.templateVmid = templateVmid;
    server.provisioningProgressPct = 18;
    appendProvisioningLog(
      server,
      "clone",
      `Deploying ${server.os} onto dedicated NVMe Gen4 storage...`,
    );
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    console.info(
      `[SparrowX Infra] Cloning template VMID ${templateVmid} -> ${vmid} for ${server.id}`,
    );

    const cleanVmName =
      server.hostname
        .replace(/[^a-zA-Z0-9-]/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || `spx-vm-${vmid}`;

    const cloneRes = await callProxmoxApi(
      "POST",
      `/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(String(templateVmid))}/clone`,
      {
        newid: vmid,
        name: cleanVmName,
        full: 1,
        storage: storagePool,
      },
    );
    if (!cloneRes.ok) {
      throw new Error(cloneRes.error || `Failed to deploy ${server.os} image.`);
    }
    if (typeof cloneRes.data === "string" && cloneRes.data.startsWith("UPID:")) {
      server.provisioningUpid = cloneRes.data;
      serverStore.set(server.id, server);
      persistServerStoreToDisk();

      const wait = await waitForProxmoxTask(node, cloneRes.data, 90_000, (lines) => {
        const clonePct = extractPercentFromLogLines(lines);
        if (clonePct !== null) {
          server.provisioningProgressPct = Math.max(
            server.provisioningProgressPct ?? 20,
            Math.min(72, 20 + Math.round(clonePct * 0.52)),
          );
          server.provisioningMessage = `Installing ${server.os} on your high-performance server (${clonePct}%)...`;
          appendProvisioningLog(
            server,
            "clone",
            `Installing ${server.os} system image (${clonePct}% complete)`,
          );
        }
        serverStore.set(server.id, server);
        persistServerStoreToDisk();
      });
      if (!wait.ok) {
        throw new Error(wait.error || "OS deployment task failed.");
      }
    }
    vmCloned = true;
    delete server.provisioningUpid;

    server.provisioningState = "configuring";
    server.provisioningProgressPct = 75;
    server.provisioningMessage = `Configuring ${server.cpuCores} vCPU, ${server.ramTotalGb} GB ECC RAM & ${server.diskTotalGb} GB NVMe storage...`;
    appendProvisioningLog(
      server,
      "configure",
      `Applying ${server.cpuCores} vCPU, ${server.ramTotalGb} GB DDR5 ECC RAM & ${server.diskTotalGb} GB NVMe storage`,
    );
    serverStore.set(server.id, server);
    persistServerStoreToDisk();

    const rootPassword = `Spx!${crypto.randomBytes(12).toString("base64url")}9`;
    const setupRes = await setupProxmoxVmNetworkAndBridge(node, vmid, server, {
      rootPassword,
      ...(input.sshPublicKey ? { sshPublicKey: input.sshPublicKey } : {}),
      tunnelPrivateIp: allocated.tunnelPrivateIp,
      tunnelCidrPrefix: allocated.cidrPrefix,
      tunnelGateway: allocated.gateway,
      bridge: allocated.bridge,
      onProgress: (stage, message, progressPct, upid) => {
        appendProvisioningLog(server, stage, message);
        if (typeof progressPct === "number") {
          server.provisioningProgressPct = Math.max(
            server.provisioningProgressPct ?? 75,
            progressPct,
          );
        }
        if (upid) {
          server.provisioningUpid = upid;
        }
        if (stage === "boot" && !upid) {
          server.provisioningMessage = message;
        }
        serverStore.set(server.id, server);
        persistServerStoreToDisk();
      },
    });
    if (!setupRes.ok) {
      throw new Error(setupRes.error || "Failed to configure and boot your cloud server.");
    }

    server.provisioningProgressPct = 96;
    server.provisioningMessage = `Waiting for SSH service on ${allocated.publicIpv4}:22...`;
    appendProvisioningLog(
      server,
      "boot",
      `Waiting for SSH service on ${allocated.publicIpv4}:22...`,
    );
    serverStore.set(server.id, server);
    persistServerStoreToDisk();

    const sshPort = server.sshPort || 22;
    const isWinOs = /windows|win\d+|rdp/i.test(server.os || "");
    const vmMtu = resolveVmMtu();
    let sshReady = false;
    let agentCameOnline = false;

    if (process.env.VITEST || process.env.NODE_ENV === "test") {
      sshReady = true;
    } else {
      const waitStarted = Date.now();
      const maxWaitMs = 140_000;
      let healAttempts = 0;

      while (Date.now() - waitStarted < maxWaitMs) {
        const [sshOk, agentOk] = await Promise.all([
          probeSshHandshake(allocated.publicIpv4, sshPort, 3000)
            .then((ok) =>
              ok || !allocated.tunnelPrivateIp
                ? ok
                : probeSshHandshake(allocated.tunnelPrivateIp, sshPort, 2500),
            )
            .catch(() => false),
          pingProxmoxGuestAgent(node, vmid, { force: true }).catch(() => false),
        ]);

        if (agentOk) {
          agentCameOnline = true;
          clearGuestAgentNegativeCache(node, vmid);
        }
        if (sshOk) {
          sshReady = true;
          break;
        }

        const elapsedMs = Date.now() - waitStarted;
        if (!isWinOs && agentOk && elapsedMs >= 12_000 && healAttempts < 2) {
          healAttempts += 1;
          appendProvisioningLog(
            server,
            "boot",
            `Guest Agent online — applying live SSH, firewall & MTU=${vmMtu} configuration (attempt ${healAttempts})...`,
          );
          serverStore.set(server.id, server);
          persistServerStoreToDisk();
          invalidateInfraListCache();

          const healRes = await healVmSshViaGuestAgent(node, vmid, {
            rootPassword,
            tunnelPrivateIp: allocated.tunnelPrivateIp,
            cidrPrefix: allocated.cidrPrefix,
            gateway: allocated.gateway,
            mtu: vmMtu,
          });
          appendProvisioningLog(server, healRes.ok ? "configure" : "boot", healRes.detail);
          serverStore.set(server.id, server);
          persistServerStoreToDisk();
          invalidateInfraListCache();
        }

        if (Date.now() - waitStarted + 2500 >= maxWaitMs) break;
        await new Promise((r) => setTimeout(r, 2500));
      }
    }

    if ((sshReady || agentCameOnline) && !isWinOs) {
      const llRes = await applyProxmoxVmLowLatencyProfile(node, vmid).catch(() => null);
      if (llRes?.ok) {
        appendProvisioningLog(
          server,
          "ready",
          "Applied low-latency TCP BBR, FQ pacing & 6h auto-maintenance timer.",
        );
      }
    }

    delete server.provisioningUpid;
    server.status = "running";
    server.provisioningState = sshReady ? "ready" : "failed";
    server.provisioningProgressPct = 100;
    server.initialRootPassword = rootPassword;
    server.initialPasswordGeneratedAt = new Date().toISOString();
    server.provisioningMessage = sshReady
      ? `Your high-performance server is live at ${allocated.publicIpv4}; its SSH service answered the readiness handshake.`
      : `The VM is running at ${allocated.publicIpv4}, but SSH did not answer within 140 seconds. Use 1-click Fix SSH & Agent or open the console.`;
    appendProvisioningLog(
      server,
      sshReady ? "ready" : "error",
      sshReady
        ? `SSH service responded to its protocol handshake at ${allocated.publicIpv4}:${server.sshPort || 22}.`
        : `SSH did not respond to its protocol handshake at ${allocated.publicIpv4}:${server.sshPort || 22} or the tunnel address within 140 seconds. The VM remains running for diagnosis.`,
    );
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    console.info(
      `[SparrowX Infra] Provisioning complete: ${server.id} (VMID ${vmid}) live at ${allocated.publicIpv4}`,
    );

    void import("@/services/platform/server/discord-webhook.server")
      .then(({ sendDiscordTelemetry }) =>
        sendDiscordTelemetry({
          category: "deploy",
          severity: sshReady ? "info" : "medium",
          service: "SparrowX Cloud Auto-Deploy",
          title: sshReady
            ? `VPS Live — ${server.hostname} (VMID ${vmid})`
            : `VPS SSH Needs Attention — ${server.hostname} (VMID ${vmid})`,
          fields: {
            "Order ID": input.orderId,
            Owner: server.ownerEmail || "admin",
            Node: node,
            VMID: String(vmid),
            Template: String(templateVmid),
            OS: server.os,
            Specs: `${server.cpuCores} vCPU · ${server.ramTotalGb} GB RAM · ${server.diskTotalGb} GB NVMe`,
            Region: `${getRegionNetworkDefaults(allocated.region).label} (${normalizeInfraRegion(allocated.region)})`,
            "Public IPv4": allocated.publicIpv4,
            [`Tunnel IP (${allocated.bridge})`]: `${allocated.tunnelPrivateIp}/${allocated.cidrPrefix} (gw ${allocated.gateway})`,
          },
        }),
      )
      .catch(() => {});

    return server;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Automated Proxmox provisioning failed.";
    console.warn(`[SparrowX Infra] Provisioning failed for ${server.id}: ${message}`);
    if (allocatedIpId && !vmCloned) {
      await releaseOvhTunnelIp(allocatedIpId).catch(() => {});
      server.ipv4 = "Unassigned";
      delete server.tunnelPrivateIp;
    }
    delete server.provisioningUpid;
    server.status = "stopped";
    server.provisioningState = "failed";
    server.provisioningMessage = message;
    appendProvisioningLog(server, "error", message);
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();

    void import("@/services/platform/server/discord-webhook.server")
      .then(({ sendDiscordTelemetry }) =>
        sendDiscordTelemetry({
          category: "deploy",
          severity: "high",
          service: "SparrowX Auto-Deploy (Proxmox)",
          title: `VPS Provisioning Failed — ${server.hostname}`,
          description: message,
          location: `src/services/infra/server/proxmox.server.ts · Node: ${node} · Storage: ${storagePool}`,
          fields: {
            "Order ID": input.orderId,
            Owner: server.ownerEmail || "admin",
            Node: node,
            "Requested OS": `${input.os}${input.osId ? ` (${input.osId})` : ""}`,
            Error: message,
          },
        }),
      )
      .catch(() => {});

    return server;
  } finally {
    provisioningInFlight.delete(server.id);
  }
}

function hasRealIpv4(ip: string | undefined): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test((ip || "").trim());
}

export function findInfraPublicIpConflicts(
  servers: Array<Pick<ManagedInfraServer, "ipv4" | "subscriptionStatus">>,
): Set<string> {
  const counts = new Map<string, number>();
  for (const server of servers) {
    if (server.subscriptionStatus === "terminated" || !hasRealIpv4(server.ipv4)) continue;
    const ip = server.ipv4.trim();
    counts.set(ip, (counts.get(ip) ?? 0) + 1);
  }
  return new Set(Array.from(counts).filter(([, count]) => count > 1).map(([ip]) => ip));
}

export function buildUniqueAssignedIpMap(
  entries: Awaited<ReturnType<typeof listOvhTunnelIps>>,
): Map<number, (typeof entries)[number]> {
  const entriesByVmid = new Map<number, (typeof entries)[number][]>();
  for (const entry of entries) {
    if (entry.status !== "assigned" || !entry.assignedVmid) continue;
    const vmid = Number(entry.assignedVmid);
    entriesByVmid.set(vmid, [...(entriesByVmid.get(vmid) ?? []), entry]);
  }
  return new Map(
    Array.from(entriesByVmid).flatMap(([vmid, assignedEntries]) =>
      assignedEntries.length === 1 ? [[vmid, assignedEntries[0]!] as const] : [],
    ),
  );
}

export function computeDefaultIpQueuePriority(
  server: Pick<ManagedInfraServer, "category" | "monthlyPriceInr">,
): number {
  const base =
    server.category === "bare-metal"
      ? 400
      : server.category === "dedicated"
        ? 300
        : server.category === "vds"
          ? 200
          : 100;
  const tierWeight = Math.min(99, Math.floor(Math.max(0, server.monthlyPriceInr || 0) / 250));
  return base + tierWeight;
}

function compareQueuedServers(a: ManagedInfraServer, b: ManagedInfraServer): number {
  const prioA = a.ipQueuePriority ?? computeDefaultIpQueuePriority(a);
  const prioB = b.ipQueuePriority ?? computeDefaultIpQueuePriority(b);
  if (prioB !== prioA) return prioB - prioA;
  const tsA = Date.parse(a.ipQueuedAt || a.provisioningStartedAt || "") || 0;
  const tsB = Date.parse(b.ipQueuedAt || b.provisioningStartedAt || "") || 0;
  if (tsA !== tsB) return tsA - tsB;
  return a.id.localeCompare(b.id);
}

export interface QueuedAwaitingIpServer extends ManagedInfraServer {
  queuePosition: number;
  effectivePriority: number;
  normalizedRegion: string;
}

export function listQueuedAwaitingIpServers(region?: string): QueuedAwaitingIpServer[] {
  hydrateServerStoreFromDisk();
  const filterRegion = region?.trim() ? normalizeInfraRegion(region) : "";
  const matching = Array.from(serverStore.values())
    .filter((s) => {
      if (s.subscriptionStatus === "terminated") return false;
      if (isRyzenManualDeliveryPlan(s.planId, s.planName)) return false;
      if (s.provisioningState !== "awaiting_ip") return false;
      if (filterRegion && normalizeInfraRegion(s.region) !== filterRegion) return false;
      return true;
    })
    .sort(compareQueuedServers);

  const regionCounters = new Map<string, number>();
  return matching.map((srv) => {
    const norm = normalizeInfraRegion(srv.region);
    const pos = (regionCounters.get(norm) ?? 0) + 1;
    regionCounters.set(norm, pos);
    return {
      ...srv,
      queuePosition: pos,
      effectivePriority: srv.ipQueuePriority ?? computeDefaultIpQueuePriority(srv),
      normalizedRegion: norm,
    };
  });
}

export function setQueuedServerPriority(
  serverId: string,
  priority: number,
): ManagedInfraServer | null {
  hydrateServerStoreFromDisk();
  const srv = serverStore.get(serverId.trim());
  if (!srv) return null;
  const clamped = Math.max(0, Math.min(10000, Math.round(Number(priority) || 0)));
  srv.ipQueuePriority = clamped;
  serverStore.set(srv.id, srv);
  persistServerStoreToDisk();
  return srv;
}

async function notifyIpPoolExhaustedWebhook(server: ManagedInfraServer): Promise<void> {
  const defaults = getRegionNetworkDefaults(server.region);
  const regionQueue = listQueuedAwaitingIpServers(defaults.region);
  const queueEntry = regionQueue.find((q) => q.id === server.id);
  const priority = server.ipQueuePriority ?? computeDefaultIpQueuePriority(server);
  const queuePosition = queueEntry?.queuePosition ?? Math.max(1, regionQueue.length);
  const queuedInRegionCount = Math.max(queuePosition, regionQueue.length);

  void import("@/services/platform/server/discord-webhook.server")
    .then(({ sendDiscordTelemetry }) =>
      sendDiscordTelemetry({
        category: "deploy",
        severity: "high",
        errorCode: "SPX_OVH_IP_POOL_EMPTY",
        dedupeKey: `ip-request:${defaults.region}:${server.id}`,
        service: "SparrowX Cloud IP Request Queue",
        title: `IP Needed (${defaults.label}) — ${server.hostname} [#${queuePosition}]`,
        description: `A paid ${defaults.label} deployment is queued because no free ${defaults.region} IPv4 pair is available.`,
        howToFix: `Order/generate an OVH Additional IPv4 for ${defaults.label} and add it to the Infra IP Pool with region=${defaults.region}, bridge=${defaults.bridge}, gateway=${defaults.gateway}. Queued servers will auto-attach one by one by priority.`,
        fields: {
          Region: `${defaults.label} (${defaults.region})`,
          "Required Bridge/Subnet": `${defaults.bridge} · ${defaults.subnetPrefix}.x / gw ${defaults.gateway}`,
          "Server ID": server.id,
          Hostname: server.hostname,
          Owner: server.ownerEmail || "client",
          Plan: `${server.planName} (₹${server.monthlyPriceInr})`,
          Priority: String(priority),
          "Queue Position": `#${queuePosition} of ${queuedInRegionCount}`,
        },
      }),
    )
    .catch(() => {});

  const customWebhookUrl = (process.env.SPARROWX_IP_REQUEST_WEBHOOK_URL || "").trim();
  if (customWebhookUrl && /^https?:\/\//i.test(customWebhookUrl)) {
    try {
      await fetch(customWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "ip_pool_exhausted",
          region: defaults.region,
          regionLabel: defaults.label,
          bridge: defaults.bridge,
          gateway: defaults.gateway,
          subnet: `${defaults.subnetPrefix}.0/${defaults.cidrPrefix}`,
          wgInterface: defaults.wgInterface,
          serverId: server.id,
          hostname: server.hostname,
          ownerEmail: server.ownerEmail || null,
          planId: server.planId,
          planName: server.planName,
          monthlyPriceInr: server.monthlyPriceInr,
          priority,
          queuePosition,
          queuedInRegionCount,
          timestamp: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      console.warn(
        `[SparrowX Infra] Custom IP request webhook failed for ${server.id}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

/**
 * Automatically resumes any VPS orders waiting in `awaiting_ip` state
 * strictly within their requested region, one by one in priority order
 * (highest `ipQueuePriority` first, then FIFO by `ipQueuedAt`).
 */
export async function drainAwaitingIpServers(options?: {
  awaitCompletion?: boolean;
  includeFailed?: boolean;
  region?: string;
  forceAdoptCrossRegion?: boolean;
}): Promise<{
  queuedCount: number;
  triggeredIds: string[];
  completed: ManagedInfraServer[];
  actions?: string[];
  reason?: string;
}> {
  hydrateServerStoreFromDisk();
  if (!getProxmoxConfigStatus().configured) {
    return {
      queuedCount: 0,
      triggeredIds: [],
      completed: [],
      reason: "Proxmox API credentials are not configured in server environment.",
    };
  }

  const filterRegion = options?.region?.trim() ? normalizeInfraRegion(options.region) : "";
  const summary = await getOvhIpPoolSummary();
  const queued = Array.from(serverStore.values())
    .filter(
      (s) =>
        s.subscriptionStatus !== "terminated" &&
        !isRyzenManualDeliveryPlan(s.planId, s.planName) &&
        !provisioningInFlight.has(s.id) &&
        !drainPendingIds.has(s.id) &&
        (!filterRegion || normalizeInfraRegion(s.region) === filterRegion) &&
        (s.provisioningState === "awaiting_ip" ||
          (Boolean(options?.includeFailed) &&
            s.provisioningState === "failed" &&
            !hasRealIpv4(s.ipv4))),
    )
    .sort(compareQueuedServers);

  if (queued.length === 0) {
    return {
      queuedCount: 0,
      triggeredIds: [],
      completed: [],
      reason: filterRegion
        ? `No Intel Xeon servers currently waiting for IP allocation in ${filterRegion}.`
        : "No Intel Xeon servers currently waiting for IP allocation.",
    };
  }

  const remainingFreeByRegion = new Map<string, number>();
  for (const [reg, counts] of Object.entries(summary.byRegion)) {
    remainingFreeByRegion.set(normalizeInfraRegion(reg), counts.free);
  }

  const actions: string[] = [];
  const toRun: ManagedInfraServer[] = [];
  for (const srv of queued) {
    const normReg = normalizeInfraRegion(srv.region);
    const available = remainingFreeByRegion.get(normReg) ?? 0;
    if (available > 0) {
      remainingFreeByRegion.set(normReg, available - 1);
      toRun.push(srv);
      drainPendingIds.add(srv.id);
    } else if (options?.forceAdoptCrossRegion) {
      const adopted = await adoptFreeIpForRegion(normReg);
      if (adopted.ok && adopted.entry) {
        const prevReg = adopted.previousRegion || adopted.entry.region;
        actions.push(
          `Adapted free ${adopted.entry.natBound ? "NAT-ready " : ""}IP ${adopted.entry.publicIpv4} (${adopted.entry.tunnelPrivateIp}/${adopted.entry.cidrPrefix} on ${adopted.entry.bridge}) from ${prevReg} → ${normReg} for ${srv.hostname}.`,
        );
        toRun.push(srv);
        drainPendingIds.add(srv.id);
      }
    }
  }

  if (toRun.length === 0) {
    return {
      queuedCount: queued.length,
      triggeredIds: [],
      completed: [],
      ...(actions.length > 0 ? { actions } : {}),
      reason: filterRegion
        ? `No free IPv4 pairs available in the ${filterRegion} IP Pool.`
        : "No free IPv4 pairs available in matching regional SparrowX Cloud IP Pools.",
    };
  }

  const triggeredIds = toRun.map((s) => s.id);
  const runSequential = async (): Promise<ManagedInfraServer[]> => {
    const completedList: ManagedInfraServer[] = [];
    for (const srv of toRun) {
      const resumeInput: ProvisionServerInput = {
        orderId: srv.id.replace(/^srv-/i, "").toUpperCase() || srv.id,
        ...(srv.ownerEmail ? { ownerEmail: srv.ownerEmail } : {}),
        planId: srv.planId,
        planName: srv.planName,
        category: srv.category,
        hostname: srv.hostname,
        region: normalizeInfraRegion(srv.region),
        os: srv.os,
        ...(srv.osId ? { osId: srv.osId } : {}),
        ...(srv.sshPublicKey ? { sshPublicKey: srv.sshPublicKey } : {}),
        monthlyPriceInr: srv.monthlyPriceInr,
        cpuCores: srv.cpuCores,
        ramTotalGb: srv.ramTotalGb,
        diskTotalGb: srv.diskTotalGb,
        bandwidthQuotaTb: srv.bandwidthQuotaTb,
      };
      try {
        const res = await runAutomatedProxmoxDeployment(srv, resumeInput);
        completedList.push(res);
      } finally {
        drainPendingIds.delete(srv.id);
      }
    }
    return completedList;
  };

  if (options?.awaitCompletion) {
    const completed = await runSequential();
    return {
      queuedCount: queued.length,
      triggeredIds,
      completed,
      ...(actions.length > 0 ? { actions } : {}),
    };
  }

  void runSequential().catch(() => {});
  return {
    queuedCount: queued.length,
    triggeredIds,
    completed: [],
    ...(actions.length > 0 ? { actions } : {}),
  };
}

export function provisionServerFromPaidOrder(input: ProvisionServerInput): ManagedInfraServer {
  hydrateServerStoreFromDisk();
  const cleanOrderId = input.orderId.trim().toUpperCase();
  const matchedPlan = INFRA_PLANS.find((p) => p.id === input.planId);
  const parsedPlanSpecs = matchedPlan ? parsePlanHardwareSpecs(matchedPlan) : null;

  const cpuCores =
    input.cpuCores ??
    parsedPlanSpecs?.cpuCores ??
    (input.category === "bare-metal" ? 16 : input.category === "vds" ? 4 : input.category === "dedicated" ? 12 : 4);
  const ramTotalGb =
    input.ramTotalGb ??
    parsedPlanSpecs?.ramTotalGb ??
    (input.category === "bare-metal" ? 128 : input.category === "vds" ? 12 : input.category === "dedicated" ? 64 : 8);
  const diskTotalGb =
    input.diskTotalGb ??
    parsedPlanSpecs?.diskTotalGb ??
    (input.category === "bare-metal" ? 1920 : input.category === "vds" ? 300 : input.category === "dedicated" ? 960 : 100);
  const bandwidthQuotaTb =
    input.bandwidthQuotaTb ?? parsedPlanSpecs?.bandwidthQuotaTb ?? (input.category === "vps" ? 5 : 20);

  const provisionalVmid = 400 + serverStore.size + 1;
  const id = `srv-${cleanOrderId.toLowerCase().replace(/[^a-z0-9-]/g, "")}`;
  const cleanHost = input.hostname.trim() || `${input.planId}-${provisionalVmid}.sparrowx.net`;
  const processorTier = resolveInfraProcessorTier(input.planId, input.planName);
  const isRyzenManual = processorTier === "ryzen-9950x";
  const proxmoxLive = !isRyzenManual && getProxmoxConfigStatus().configured;
  const estimatedDeliveryAt = isRyzenManual
    ? new Date(Date.now() + 24 * 3600_000).toISOString()
    : undefined;

  const created: ManagedInfraServer = {
    id,
    ...(input.ownerEmail ? { ownerEmail: input.ownerEmail.trim().toLowerCase() } : {}),
    vmid: provisionalVmid,
    node: isRyzenManual ? "ryzen-manual-queue" : getProxmoxConfigStatus().node || "spa",
    name: `${input.planName} (${cleanHost})`,
    hostname: cleanHost,
    category: input.category,
    planId: input.planId,
    planName: input.planName,
    region: input.region,
    os: input.os,
    ...(input.osId ? { osId: input.osId } : {}),
    ...(input.sshPublicKey?.trim() ? { sshPublicKey: input.sshPublicKey.trim() } : {}),
    status: isRyzenManual || proxmoxLive ? "provisioning" : "running",
    ipv4: isRyzenManual
      ? "Assigned within 24h"
      : proxmoxLive
        ? "Allocating IP..."
        : `103.189.45.${120 + (serverStore.size % 120)}`,
    extraIpv4s: [],
    ipv6: "—",
    rdns: cleanHost,
    sshUser: "root",
    sshPort: 22,
    sshKeys: input.sshPublicKey?.trim()
      ? [
          {
            id: `key-${Date.now()}`,
            label: "Deploy SSH Key",
            fingerprint: `SHA256:${crypto.createHash("sha256").update(input.sshPublicKey.trim()).digest("base64").slice(0, 32)}`,
            addedAt: new Date().toISOString().slice(0, 10),
          },
        ]
      : [],
    wireguardEnabled: !isRyzenManual,
    wireguardIp: isRyzenManual
      ? "Pending manual provisioning"
      : proxmoxLive
        ? `Allocating ${getRegionNetworkDefaults(input.region).bridge}...`
        : `${getRegionNetworkDefaults(input.region).subnetPrefix}.${10 + (serverStore.size % 200)}/24`,
    ddosMode: input.category === "dedicated" || input.category === "vds" ? "NetSec L4 Strict" : "XDP/eBPF Always-On",
    cpuCores,
    cpuUsagePct: 0,
    ramTotalGb,
    ramUsedGb: 0,
    diskTotalGb,
    diskUsedGb: 0,
    bandwidthUsedTb: 0,
    bandwidthQuotaTb,
    uptimeSeconds: 0,
    monthlyPriceInr: input.monthlyPriceInr,
    nextDueDate: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
    proxmoxBacked: proxmoxLive,
    processorTier,
    ...(estimatedDeliveryAt ? { estimatedDeliveryAt } : {}),
    provisioningState: isRyzenManual
      ? "pending_ryzen_delivery"
      : proxmoxLive
        ? "cloning"
        : "ready",
    provisioningMessage: isRyzenManual
      ? "AMD Ryzen server requested & payment confirmed. Automated instant deployment is for Intel Xeon servers only — our engineers will provision and deliver your Ryzen server within 24 hours."
      : proxmoxLive
        ? `Preparing your high-performance ${input.os} server (${cpuCores} vCPU, ${ramTotalGb} GB RAM, ${diskTotalGb} GB NVMe)...`
        : "Provisioned",
    snapshots: [],
  };

  serverStore.set(id, created);
  if (cleanOrderId) redeemedOrderIds.add(cleanOrderId);
  persistServerStoreToDisk();
  invalidateInfraListCache();

  if (isRyzenManual) {
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ sendDiscordTelemetry }) =>
        sendDiscordTelemetry({
          category: "deploy",
          severity: "medium",
          service: "SparrowX Ryzen Manual Queue",
          title: `Ryzen Server Requested (24h Delivery) — ${cleanHost}`,
          description:
            "Paid AMD Ryzen 9 9950X order queued for manual provisioning within 24 hours (automated Proxmox cooking is Intel Xeon only).",
          fields: {
            "Order ID": cleanOrderId || id,
            Owner: created.ownerEmail || "client",
            Plan: `${input.planName} (${input.planId})`,
            Specs: `${cpuCores} vCPU · ${ramTotalGb} GB DDR5 · ${diskTotalGb} GB NVMe`,
            OS: input.os,
            Region: input.region,
            "Delivery SLA": "Within 24 hours after payment",
          },
        }),
      )
      .catch(() => {});
  } else if (proxmoxLive) {
    void runAutomatedProxmoxDeployment(created, input);
  }

  return created;
}

export async function provisionServerFromPaidOrderAsync(
  input: ProvisionServerInput,
): Promise<ManagedInfraServer> {
  const created = provisionServerFromPaidOrder(input);
  if (!getProxmoxConfigStatus().configured) return created;
  const started = Date.now();
  while (Date.now() - started < 95_000) {
    const latest = serverStore.get(created.id);
    if (
      latest &&
      latest.provisioningState !== "cloning" &&
      latest.provisioningState !== "configuring"
    ) {
      return latest;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return serverStore.get(created.id) ?? created;
}

export interface ServerPasswordResetCredentials {
  username: string;
  password: string;
  ipv4: string;
  privateIp: string | null;
  hostname: string;
  sshPort: number;
  sshCommand: string;
  rdpCommand: string | null;
  appliedVia: "guest_agent_and_cloud_init" | "cloud_init";
  appliedUsers: string[];
  requiresReboot: boolean;
  guestAgentOnline: boolean;
  rebootTriggered?: boolean;
  resetAt: string;
}

function isWindowsInfraServer(server: Pick<ManagedInfraServer, "os" | "osId">): boolean {
  return /windows/i.test(server.os || "") || /windows/i.test(server.osId || "");
}

function isServerUnprovisionedForRuntimeOps(server: ManagedInfraServer): boolean {
  return (
    server.provisioningState === "awaiting_ip" ||
    server.provisioningState === "cloning" ||
    server.provisioningState === "configuring" ||
    server.provisioningState === "pending_ryzen_delivery" ||
    (server.provisioningState === "failed" && !hasRealIpv4(server.ipv4))
  );
}

export async function executeServerAction(
  input: {
    serverId: string;
    action:
      | "start"
      | "stop"
      | "shutdown"
      | "reboot"
      | "rebuild"
      | "reinstall"
      | "snapshot"
      | "delete-snapshot"
      | "add-ssh-key"
      | "set-rdns"
      | "toggle-wireguard"
      | "reset-password"
      | "reset_password"
      | "dismiss-initial-password"
      | "terminate";
    os?: string;
    snapshotName?: string;
    snapshotId?: string;
    sshKeyLabel?: string;
    sshPublicKey?: string;
    rdns?: string;
    customPassword?: string;
    username?: string;
    rebootToApply?: boolean;
    force?: boolean;
  },
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<{
  ok: boolean;
  message: string;
  error?: string;
  statusCode?: number;
  server?: ManagedInfraServer;
  credentials?: ServerPasswordResetCredentials;
  generatedPassword?: string;
  sshUser?: string;
  appliedLive?: boolean;
  rebootRequired?: boolean;
  appliedVia?: "guest_agent_and_cloud_init" | "cloud_init";
  appliedUsers?: string[];
  requiresReboot?: boolean;
  guestAgentOnline?: boolean;
  rebootTriggered?: boolean;
  proxmoxTask?: string;
}> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(input.serverId);
  if (!server) {
    return { ok: false, statusCode: 404, message: "Server instance not found." };
  }
  if (server.subscriptionStatus === "terminated") {
    return { ok: false, statusCode: 410, message: "This infrastructure subscription has already been terminated." };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        message: "Forbidden: server belongs to another account.",
      };
    }
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const node = encodeURIComponent(realNode);
  const vmid = encodeURIComponent(String(server.vmid));
  let proxmoxTask: string | undefined;

  if (input.action === "terminate") {
    const allowForceTerminate = Boolean(actor?.isAdmin && input.force);
    const finalizeServerTermination = async (note?: string) => {
      const sharedPublicIp =
        hasRealIpv4(server.ipv4) &&
        Array.from(serverStore.values()).some(
          (other) =>
            other.id !== server.id &&
            other.subscriptionStatus !== "terminated" &&
            other.ipv4.trim() === server.ipv4.trim(),
        );
      if (!sharedPublicIp) {
        await releaseOvhTunnelIpsForServer({
          serverId: server.id,
          vmid: hasValidVmid ? server.vmid : undefined,
          publicIpv4: hasRealIpv4(server.ipv4) ? server.ipv4.trim() : undefined,
          tunnelPrivateIp: server.tunnelPrivateIp,
          preservePublicIp: false,
        }).catch((err) => {
          console.warn(`[SparrowX Infra] Could not release IP(s) for terminated server ${server.id}:`, err);
        });
      } else {
        await releaseOvhTunnelIpsForServer({
          serverId: server.id,
          vmid: hasValidVmid ? server.vmid : undefined,
          preservePublicIp: true,
        }).catch((err) => {
          console.warn(`[SparrowX Infra] Could not release server binding for terminated server ${server.id}:`, err);
        });
      }
      provisioningInFlight.delete(server.id);
      drainPendingIds.delete(server.id);
      invalidateVmRealMetadataCache(realNode, server.vmid);
      clearGuestAgentNegativeCache(realNode, server.vmid);
      liveRateCounters.delete(server.id);
      liveRateCounters.delete(getVmAgentKey(realNode, server.vmid));
      const terminatedAtIso = new Date().toISOString();
      server.subscriptionStatus = "terminated";
      server.terminatedAt = terminatedAtIso;
      server.status = "stopped";
      server.uptimeSeconds = 0;
      server.sshKeys = [];
      delete server.sshPublicKey;
      delete server.initialRootPassword;
      delete server.initialPasswordGeneratedAt;
      serverStore.set(server.id, server);
      if (hasValidVmid) {
        for (const [otherKey, otherSrv] of serverStore.entries()) {
          if (otherKey === server.id || otherSrv.vmid !== server.vmid) continue;
          if (otherKey.startsWith("pve-")) {
            otherSrv.subscriptionStatus = "terminated";
            otherSrv.terminatedAt = otherSrv.terminatedAt || terminatedAtIso;
            otherSrv.status = "stopped";
            otherSrv.uptimeSeconds = 0;
            otherSrv.sshKeys = [];
            delete otherSrv.sshPublicKey;
            delete otherSrv.initialRootPassword;
            delete otherSrv.initialPasswordGeneratedAt;
            serverStore.set(otherKey, otherSrv);
          }
        }
      }
      invalidateInfraListCache();
      persistServerStoreToDisk();
      await import("@/services/billing/server/paymenter-engine.server")
        .then(({ markInfraPaymenterServicesTerminated }) =>
          markInfraPaymenterServicesTerminated({
            serverId: server.id,
            ownerEmail: server.ownerEmail,
            vmid: hasValidVmid ? server.vmid : undefined,
            reason: note || `Server ${server.name} terminated from Cloud Infra`,
          }),
        )
        .catch((err) => {
          console.warn(
            `[SparrowX Infra] Could not sync termination to Paymenter for ${server.id}:`,
            err,
          );
        });
      return {
        ok: true,
        message:
          note ||
          (sharedPublicIp
            ? `Subscription terminated and ${server.name} permanently deleted. Shared IP ${server.ipv4} remains reserved because another active server still uses it; reconcile the IP Pool before reassigning it.`
            : `Subscription terminated and server ${server.name} permanently deleted.`),
        ...(proxmoxTask ? { proxmoxTask } : {}),
      };
    };

    const hasValidVmid = Number.isInteger(server.vmid) && server.vmid > 0;
    const isUnprovisionedNoVm =
      !hasValidVmid ||
      !server.proxmoxBacked ||
      server.provisioningState === "awaiting_ip" ||
      server.provisioningState === "pending_ryzen_delivery" ||
      (server.provisioningState === "failed" && !hasRealIpv4(server.ipv4));

    if (isUnprovisionedNoVm) {
      return finalizeServerTermination();
    }

    if (!getProxmoxConfigStatus().configured) {
      if (allowForceTerminate) {
        return finalizeServerTermination(
          `Force-removed ${server.name} from the panel (compute connection is not configured).`,
        );
      }
      return {
        ok: false,
        statusCode: 503,
        message: "Server deletion is unavailable until the live compute connection is configured.",
      };
    }

    const statusRes = await callProxmoxApi("GET", `/nodes/${node}/qemu/${vmid}/status/current`);
    if (!statusRes.ok) {
      if (isProxmoxVmMissingError(statusRes)) {
        return finalizeServerTermination();
      }
      if (allowForceTerminate) {
        return finalizeServerTermination(
          `Force-removed ${server.name} from the panel (compute node was unreachable: ${statusRes.error || "status check failed"}).`,
        );
      }
      return {
        ok: false,
        statusCode: 502,
        message: statusRes.error || "Could not verify the live server state. Nothing was deleted.",
      };
    }
    if (!statusRes.data || typeof statusRes.data !== "object") {
      if (allowForceTerminate) {
        return finalizeServerTermination(
          `Force-removed ${server.name} from the panel (could not verify live server state).`,
        );
      }
      return {
        ok: false,
        statusCode: 502,
        message: "Could not verify the live server state. Nothing was deleted.",
      };
    }

    const statusData = statusRes.data as { status?: unknown; lock?: unknown };
    if (typeof statusData.lock === "string" && statusData.lock.trim()) {
      await unlockProxmoxVm(realNode, server.vmid).catch(() => {});
    }

    const liveStatus = String(statusData.status || "");
    if (liveStatus && liveStatus !== "stopped") {
      let stopRes = await callProxmoxApi("POST", `/nodes/${node}/qemu/${vmid}/status/stop`);
      if (!stopRes.ok && /lock/i.test(stopRes.error || "")) {
        await unlockProxmoxVm(realNode, server.vmid).catch(() => {});
        stopRes = await callProxmoxApi("POST", `/nodes/${node}/qemu/${vmid}/status/stop`);
      }
      if (!stopRes.ok) {
        if (isProxmoxVmMissingError(stopRes)) {
          return finalizeServerTermination();
        }
        if (allowForceTerminate) {
          return finalizeServerTermination(
            `Force-removed ${server.name} from the panel (stop failed on compute node: ${stopRes.error || "unknown error"}).`,
          );
        }
        return {
          ok: false,
          statusCode: 502,
          message: stopRes.error || "Could not stop the server. Nothing was deleted.",
        };
      }
      if (typeof stopRes.data === "string" && stopRes.data.startsWith("UPID:")) {
        const stopped = await waitForProxmoxTask(realNode, stopRes.data, 20_000);
        if (!stopped.ok) {
          if (isProxmoxVmMissingError(stopped)) {
            return finalizeServerTermination();
          }
          if (stopped.timedOut) {
            const recheck = await callProxmoxApi("GET", `/nodes/${node}/qemu/${vmid}/status/current`);
            if (!recheck.ok && isProxmoxVmMissingError(recheck)) {
              return finalizeServerTermination();
            }
            const recheckStatus =
              recheck.ok && recheck.data && typeof recheck.data === "object"
                ? String((recheck.data as { status?: unknown }).status || "")
                : "";
            if (recheckStatus !== "stopped") {
              if (allowForceTerminate) {
                return finalizeServerTermination(
                  `Force-removed ${server.name} from the panel (stop timed out on compute node).`,
                );
              }
              return {
                ok: false,
                statusCode: 504,
                message: "Server is still stopping. Please retry termination in a few seconds.",
              };
            }
          } else {
            if (allowForceTerminate) {
              return finalizeServerTermination(
                `Force-removed ${server.name} from the panel (shutdown did not finish: ${stopped.error || "unknown error"}).`,
              );
            }
            return {
              ok: false,
              statusCode: 502,
              message: stopped.error || "Server shutdown did not finish. Nothing was deleted.",
            };
          }
        }
      }
    }

    let deleteRes = await callProxmoxApi(
      "DELETE",
      `/nodes/${node}/qemu/${vmid}?purge=1&destroy-unreferenced-disks=1`,
    );
    if (!deleteRes.ok && /lock/i.test(deleteRes.error || "")) {
      await unlockProxmoxVm(realNode, server.vmid).catch(() => {});
      deleteRes = await callProxmoxApi(
        "DELETE",
        `/nodes/${node}/qemu/${vmid}?purge=1&destroy-unreferenced-disks=1`,
      );
    }
    if (!deleteRes.ok) {
      if (isProxmoxVmMissingError(deleteRes)) {
        return finalizeServerTermination();
      }
      if (allowForceTerminate) {
        return finalizeServerTermination(
          `Force-removed ${server.name} from the panel (compute node rejected deletion: ${deleteRes.error || "unknown error"}).`,
        );
      }
      return {
        ok: false,
        statusCode: 502,
        message: deleteRes.error || "Compute platform rejected the server deletion.",
      };
    }
    if (typeof deleteRes.data === "string" && deleteRes.data.startsWith("UPID:")) {
      proxmoxTask = deleteRes.data;
      const deleted = await waitForProxmoxTask(realNode, deleteRes.data, 20_000);
      if (!deleted.ok && !deleted.timedOut && !isProxmoxVmMissingError(deleted)) {
        if (allowForceTerminate) {
          return finalizeServerTermination(
            `Force-removed ${server.name} from the panel (deletion task failed: ${deleted.error || "unknown error"}).`,
          );
        }
        return {
          ok: false,
          statusCode: 502,
          message: deleted.error || "Server deletion did not finish successfully.",
        };
      }
    }

    return finalizeServerTermination();
  }

  if (["start", "stop", "shutdown", "reboot"].includes(input.action)) {
    if (
      input.action === "start" &&
      hasRealIpv4(server.ipv4) &&
      Array.from(serverStore.values()).some(
        (other) =>
          other.id !== server.id &&
          other.subscriptionStatus !== "terminated" &&
          other.ipv4.trim() === server.ipv4.trim(),
      )
    ) {
      return {
        ok: false,
        statusCode: 409,
        message: `Cannot start this server: ${server.ipv4} is also assigned to another active server. Resolve the IP conflict in Infra Setup first.`,
      };
    }

    const isUnprovisioned =
      server.provisioningState === "awaiting_ip" ||
      server.provisioningState === "cloning" ||
      server.provisioningState === "configuring" ||
      server.provisioningState === "pending_ryzen_delivery" ||
      (server.provisioningState === "failed" && !hasRealIpv4(server.ipv4));

    if (isUnprovisioned) {
      if (
        input.action === "start" &&
        (server.provisioningState === "awaiting_ip" || server.provisioningState === "failed") &&
        !isRyzenManualDeliveryPlan(server.planId, server.planName)
      ) {
        const drain = await drainAwaitingIpServers({ includeFailed: true });
        if (drain.triggeredIds.includes(server.id)) {
          return {
            ok: true,
            message: "Dedicated IPv4 allocated — automated SparrowX Cloud provisioning started.",
            server: serverStore.get(server.id) ?? server,
          };
        }
        return {
          ok: false,
          statusCode: 409,
          message:
            drain.reason ||
            "Server is still waiting for IPv4 allocation before it can start.",
        };
      }
      return {
        ok: false,
        statusCode: 409,
        message: "Server has not finished provisioning on the compute node yet.",
      };
    }

    if (!getProxmoxConfigStatus().configured) {
      const msg =
        "Compute power controls are temporarily unavailable. Please try again or contact support.";
      return {
        ok: false,
        statusCode: 503,
        message: msg,
        error: msg,
      };
    }
    const pveRes = await callProxmoxApi("POST", `/nodes/${node}/qemu/${vmid}/status/${input.action}`);
    if (!pveRes.ok) {
      const msg = `Failed to execute '${input.action}' on ${server.name}. Please try again or contact support.`;
      return {
        ok: false,
        statusCode: 502,
        message: msg,
        error: msg,
      };
    }
    if (typeof pveRes.data === "string") {
      proxmoxTask = pveRes.data;
    }
    if (input.action === "start") {
      clearGuestAgentNegativeCache(realNode, server.vmid);
      server.status = "running";
      server.uptimeSeconds = Math.max(server.uptimeSeconds, 1);
    } else if (input.action === "stop" || input.action === "shutdown") {
      clearGuestAgentNegativeCache(realNode, server.vmid);
      server.status = "stopped";
      server.cpuUsagePct = 0;
      server.uptimeSeconds = 0;
    } else if (input.action === "reboot") {
      clearGuestAgentNegativeCache(realNode, server.vmid);
      server.status = "running";
      server.uptimeSeconds = 5;
    }
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return {
      ok: true,
      message: `Executed '${input.action}' on ${server.name}.`,
      server,
      ...(proxmoxTask ? { proxmoxTask } : {}),
    };
  }

  if (input.action === "rebuild" || input.action === "reinstall") {
    if (isServerUnprovisionedForRuntimeOps(server)) {
      const msg = "Server has not finished provisioning on the compute node yet.";
      return { ok: false, statusCode: 409, message: msg, error: msg };
    }
    if (!getProxmoxConfigStatus().configured) {
      const msg =
        "Server reinstall is temporarily unavailable. Please try again or contact support.";
      return {
        ok: false,
        statusCode: 503,
        message: msg,
        error: msg,
      };
    }
    const nextOs = (input.os || "Ubuntu 24.04 LTS (Hardened)").trim();
    const regenRes = await regenerateProxmoxCloudInit(realNode, server.vmid);
    if (!regenRes.ok) {
      const msg = "Failed to prepare Cloud-Init configuration for reinstall. Please try again or contact support.";
      return {
        ok: false,
        statusCode: 502,
        message: msg,
        error: msg,
      };
    }
    const statusRes = await callProxmoxApi("GET", `/nodes/${node}/qemu/${vmid}/status/current`).catch(
      () => ({ ok: false, data: undefined }),
    );
    const vmRunning =
      statusRes.ok &&
      statusRes.data &&
      typeof statusRes.data === "object" &&
      String((statusRes.data as { status?: unknown }).status || "").toLowerCase() === "running";
    const powerRes = vmRunning
      ? await rebootProxmoxVm(realNode, server.vmid)
      : await startProxmoxVm(realNode, server.vmid);
    if (!powerRes.ok) {
      const msg = powerRes.error || "Failed to boot VM for OS reinstall on Proxmox.";
      return {
        ok: false,
        statusCode: 502,
        message: msg,
        error: msg,
      };
    }
    clearGuestAgentNegativeCache(realNode, server.vmid);
    invalidateVmRealMetadataCache(realNode, server.vmid);
    server.os = nextOs;
    server.status = "running";
    server.uptimeSeconds = 1;
    server.diskUsedGb = 6.8;
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return {
      ok: true,
      message: `Cloud-Init OS reinstall queued & booted: ${nextOs}.`,
      server,
    };
  }

  if (input.action === "snapshot") {
    const rawSnapName = (input.snapshotName || `snap-${Date.now().toString(36)}`)
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .slice(0, 32);
    const snapName = /^[a-zA-Z]/.test(rawSnapName)
      ? rawSnapName
      : `snap-${rawSnapName}`.slice(0, 32);
    if (getProxmoxConfigStatus().configured) {
      const snapRes = await callProxmoxApi("POST", `/nodes/${node}/qemu/${vmid}/snapshot`, {
        snapname: snapName,
        description: "Created via SparrowX Cloud Panel",
      });
      if (!snapRes.ok) {
        const msg = snapRes.error || `Failed to create snapshot '${snapName}' on Proxmox.`;
        return { ok: false, statusCode: 502, message: msg, error: msg };
      }
    }
    server.snapshots.unshift({
      id: `snap-${crypto.randomBytes(4).toString("hex")}`,
      name: snapName,
      createdAt: new Date().toISOString(),
      sizeGb: Number(Math.max(2.4, server.diskUsedGb * 0.14).toFixed(1)),
    });
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return { ok: true, message: `Snapshot '${snapName}' created cleanly.`, server };
  }

  if (input.action === "delete-snapshot") {
    if (!input.snapshotId) {
      const msg = "Snapshot ID is required.";
      return { ok: false, statusCode: 400, message: msg, error: msg };
    }
    const targetSnap = server.snapshots.find((s) => s.id === input.snapshotId);
    if (targetSnap && getProxmoxConfigStatus().configured) {
      const delRes = await callProxmoxApi(
        "DELETE",
        `/nodes/${node}/qemu/${vmid}/snapshot/${encodeURIComponent(targetSnap.name)}`,
      );
      if (!delRes.ok) {
        const msg = delRes.error || `Failed to delete snapshot '${targetSnap.name}' on Proxmox.`;
        return { ok: false, statusCode: 502, message: msg, error: msg };
      }
    }
    server.snapshots = server.snapshots.filter((s) => s.id !== input.snapshotId);
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return { ok: true, message: "Snapshot removed from compute node.", server };
  }

  if (input.action === "add-ssh-key") {
    const rawKey = (input.sshPublicKey || "").trim();
    if (!rawKey || (!rawKey.startsWith("ssh-") && !rawKey.startsWith("ecdsa-"))) {
      return { ok: false, statusCode: 400, message: "Provide a valid OpenSSH public key (ssh-ed25519 or ssh-rsa)." };
    }
    const digest = crypto.createHash("sha256").update(rawKey).digest("base64").replace(/=+$/, "");
    const label = (input.sshKeyLabel || rawKey.split(/\s+/)[2] || "operator-key").slice(0, 40);
    if (getProxmoxConfigStatus().configured) {
      // Preserve existing SSH keys in Proxmox Cloud-Init config rather than wiping prior keys
      let mergedKeys = rawKey;
      const curCfg = await callProxmoxApi("GET", `/nodes/${node}/qemu/${vmid}/config`).catch(() => ({
        ok: false,
        data: undefined,
      }));
      const existingRaw =
        curCfg.ok && curCfg.data && typeof curCfg.data === "object"
          ? String((curCfg.data as Record<string, unknown>).sshkeys || "")
          : "";
      if (existingRaw) {
        let decoded = existingRaw;
        try {
          decoded = decodeURIComponent(existingRaw);
        } catch {
          // keep raw
        }
        const keyLines = decoded
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (!keyLines.includes(rawKey)) keyLines.push(rawKey);
        mergedKeys = keyLines.join("\n");
      }
      const sshCfgRes = await callProxmoxApi("PUT", `/nodes/${node}/qemu/${vmid}/config`, {
        sshkeys: encodeURIComponent(mergedKeys),
      });
      if (!sshCfgRes.ok) {
        const msg = sshCfgRes.error || "Proxmox rejected SSH key update.";
        return { ok: false, statusCode: 502, message: msg, error: msg };
      }
      await regenerateProxmoxCloudInit(realNode, server.vmid).catch(() => {});
      // Also inject the SSH key live into authorized_keys when the guest agent is reachable
      const agentAlive = await pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false);
      if (agentAlive) {
        await execProxmoxGuestAgent(
          realNode,
          server.vmid,
          [
            "/bin/sh",
            "-c",
            "umask 077; mkdir -p /root/.ssh; KEY=$(cat); [ -n \"$KEY\" ] && (grep -qxF \"$KEY\" /root/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' \"$KEY\" >> /root/.ssh/authorized_keys); chmod 700 /root/.ssh; chmod 600 /root/.ssh/authorized_keys",
          ],
          `${rawKey}\n`,
        ).catch(() => {});
      }
    }
    server.sshKeys.unshift({
      id: `key-${crypto.randomBytes(4).toString("hex")}`,
      label,
      fingerprint: `SHA256:${digest}`,
      addedAt: new Date().toISOString(),
    });
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return { ok: true, message: `SSH public key '${label}' added via Cloud-Init.`, server };
  }

  if (input.action === "set-rdns") {
    const rdns = (input.rdns || "").trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(rdns)) {
      return { ok: false, message: "Enter a valid FQDN hostname for Reverse DNS (e.g. node1.yourdomain.com)." };
    }
    server.rdns = rdns;
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return { ok: true, message: `PTR Reverse DNS updated to ${rdns}.`, server };
  }

  if (input.action === "toggle-wireguard") {
    server.wireguardEnabled = !server.wireguardEnabled;
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return {
      ok: true,
      message: server.wireguardEnabled
        ? `SparrowXNet WireGuard Private VLAN active (${server.wireguardIp}).`
        : "SparrowXNet WireGuard tunnel paused.",
      server,
    };
  }

  if (input.action === "reset-password" || input.action === "reset_password") {
    if (isServerUnprovisionedForRuntimeOps(server)) {
      const msg = "Server has not finished provisioning on the compute node yet.";
      return { ok: false, statusCode: 409, message: msg, error: msg };
    }

    const requestedCustom = typeof input.customPassword === "string" ? input.customPassword : "";
    let newPassword: string;
    if (requestedCustom.length > 0) {
      if (
        requestedCustom.length < 10 ||
        requestedCustom.length > 72 ||
        /[\r\n\0]/.test(requestedCustom)
      ) {
        const msg = "Custom password must be 10–72 characters with no line breaks.";
        return {
          ok: false,
          statusCode: 400,
          message: msg,
          error: msg,
        };
      }
      newPassword = requestedCustom;
    } else {
      newPassword = `Spx!${crypto.randomBytes(12).toString("base64url")}9`;
    }

    const isWindows = isWindowsInfraServer(server);
    const defaultUser = isWindows
      ? server.sshUser && server.sshUser.trim() && server.sshUser.trim().toLowerCase() !== "root"
        ? server.sshUser.trim()
        : "Administrator"
      : (server.sshUser || "root").trim() || "root";

    const requestedUser =
      typeof input.username === "string" && input.username.trim()
        ? input.username.trim()
        : defaultUser;
    if (!/^[a-z_][a-z0-9._-]{0,31}$/i.test(requestedUser)) {
      const msg = "Invalid username format for password reset.";
      return { ok: false, statusCode: 400, message: msg, error: msg };
    }
    const sshUser = requestedUser;

    if (!getProxmoxConfigStatus().configured) {
      const msg =
        "Password reset is temporarily unavailable. Please try again or contact support.";
      return {
        ok: false,
        statusCode: 503,
        message: msg,
        error: msg,
      };
    }

    // 1. Update Cloud-Init config on the real Proxmox node (persists across reboots & rebuilds)
    const configRes = await callProxmoxApi("PUT", `/nodes/${node}/qemu/${vmid}/config`, {
      cipassword: newPassword,
      ciuser: sshUser,
    });
    if (!configRes.ok) {
      const msg =
        configRes.error ||
        "Compute node rejected the Cloud-Init password update. Please verify the VM state and try again.";
      return {
        ok: false,
        statusCode: 502,
        message: msg,
        error: msg,
      };
    }
    if (typeof configRes.data === "string" && configRes.data.startsWith("UPID:")) {
      const waited = await waitForProxmoxTask(realNode, configRes.data, 20_000);
      if (!waited.ok) {
        const msg = waited.error || "Proxmox Cloud-Init password update task failed.";
        return {
          ok: false,
          statusCode: 502,
          message: msg,
          error: msg,
        };
      }
    }
    await regenerateProxmoxCloudInit(realNode, server.vmid).catch(() => {});

    // 2. Check live VM status & verify QEMU Guest Agent reachability via agent/ping BEFORE set-user-password
    let appliedVia: "guest_agent_and_cloud_init" | "cloud_init" = "cloud_init";
    let requiresReboot = true;
    let appliedUsers: string[] = [];
    let guestAgentOnline = false;
    let rebootTriggered = false;
    let rebootError: string | undefined;

    const statusRes = await callProxmoxApi("GET", `/nodes/${node}/qemu/${vmid}/status/current`).catch(
      () => ({ ok: false, data: undefined }),
    );
    const vmRunning =
      statusRes.ok &&
      statusRes.data &&
      typeof statusRes.data === "object" &&
      String((statusRes.data as { status?: unknown }).status || "").toLowerCase() === "running";

    if (vmRunning) {
      guestAgentOnline = await pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false);
    }

    if (vmRunning && guestAgentOnline) {
      const candidateUsers = isWindows
        ? Array.from(new Set([sshUser, "Administrator"]))
        : Array.from(new Set([sshUser, "root"]));

      for (const targetUser of candidateUsers) {
        const setRes = await setProxmoxGuestUserPassword(realNode, server.vmid, targetUser, newPassword);
        if (setRes.ok) {
          appliedUsers.push(targetUser);
          continue;
        }
        // Fallback for Linux VMs where guest-set-user-password is disabled/unsupported in qemu-ga
        if (!isWindows) {
          const chpasswdRes = await execProxmoxGuestAgent(
            realNode,
            server.vmid,
            ["/bin/sh", "-c", "chpasswd"],
            `${targetUser}:${newPassword}\n`,
            10_000,
          ).catch(() => ({ ok: false, exitcode: 1 }));
          if (chpasswdRes.ok && chpasswdRes.exitcode === 0) {
            appliedUsers.push(targetUser);
          }
        }
      }

      if (appliedUsers.length > 0) {
        appliedVia = "guest_agent_and_cloud_init";
        requiresReboot = false;
        if (!isWindows) {
          // Best-effort Linux SSH password auth enablement & account unlock (never fails the reset if exec is disabled).
          // Use 00-sparrowx-password.conf so OpenSSH first-match-wins overrides 50-cloud-init.conf / 60-cloudimg-settings.conf.
          const sshFixScript = [
            "set -e",
            "for u in " + appliedUsers.join(" ") + "; do passwd -u \"$u\" 2>/dev/null || true; done",
            "mkdir -p /etc/ssh/sshd_config.d",
            "printf 'PasswordAuthentication yes\\nPermitRootLogin yes\\nKbdInteractiveAuthentication yes\\n' > /etc/ssh/sshd_config.d/00-sparrowx-password.conf",
            "for f in /etc/ssh/sshd_config.d/50-cloud-init.conf /etc/ssh/sshd_config.d/60-cloudimg-settings.conf; do if [ -f \"$f\" ]; then sed -i 's/^PasswordAuthentication[[:space:]]*no/PasswordAuthentication yes/i' \"$f\"; fi; done",
            "systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || service ssh reload 2>/dev/null || true",
          ].join("; ");
          await execProxmoxGuestAgent(realNode, server.vmid, ["/bin/sh", "-c", sshFixScript]).catch(
            () => {},
          );
        }
      }
    }

    if (requiresReboot) {
      appliedUsers = [sshUser];
      if (input.rebootToApply === true) {
        const powerRes = vmRunning
          ? await rebootProxmoxVm(realNode, server.vmid)
          : await startProxmoxVm(realNode, server.vmid);
        if (powerRes.ok) {
          rebootTriggered = true;
          server.status = vmRunning ? "rebooting" : "running";
          if (!vmRunning) {
            server.uptimeSeconds = Math.max(server.uptimeSeconds, 1);
          }
        } else {
          rebootError = powerRes.error || "Automatic reboot request was rejected by the compute node.";
        }
      }
    }

    const resetAt = new Date().toISOString();
    server.sshUser = sshUser;
    server.node = realNode;
    server.initialRootPassword = newPassword;
    server.initialPasswordGeneratedAt = resetAt;
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateVmRealMetadataCache(realNode, server.vmid);
    invalidateInfraListCache();

    const sshPort = Number(server.sshPort || 22);
    const connectHost = hasRealIpv4(server.ipv4) ? server.ipv4.trim() : server.hostname;
    const sshCommand =
      sshPort !== 22
        ? `ssh -p ${sshPort} ${sshUser}@${connectHost}`
        : `ssh ${sshUser}@${connectHost}`;
    const rdpCommand = isWindows ? `mstsc /v:${connectHost}` : null;
    const privateIp =
      server.tunnelPrivateIp?.trim() ||
      (server.wireguardEnabled && server.wireguardIp ? server.wireguardIp.trim() : null);

    const credentials: ServerPasswordResetCredentials = {
      username: sshUser,
      password: newPassword,
      ipv4: server.ipv4,
      privateIp,
      hostname: server.hostname,
      sshPort,
      sshCommand,
      rdpCommand,
      appliedVia,
      appliedUsers,
      requiresReboot,
      guestAgentOnline,
      ...(rebootTriggered ? { rebootTriggered: true } : {}),
      resetAt,
    };

    const appliedLive = appliedVia === "guest_agent_and_cloud_init";
    const usersLabel = appliedUsers.join(", ");
    const accessProto = isWindows ? "RDP" : "SSH";
    const message = appliedLive
      ? `Password reset live for ${usersLabel} via Guest Agent and Cloud-Init — ready for ${accessProto} immediately.`
      : rebootTriggered
        ? vmRunning
          ? `Password updated in Cloud-Init for '${sshUser}' and automatic reboot triggered to apply it immediately.`
          : `Password updated in Cloud-Init for '${sshUser}' and server start triggered to apply it immediately.`
        : rebootError
          ? `Password updated in Cloud-Init for '${sshUser}', but automatic reboot failed (${rebootError}). Click Reboot to apply it.`
          : vmRunning
            ? guestAgentOnline
              ? `Password updated in Cloud-Init for '${sshUser}', but the live Guest Agent password call failed. Reboot your server to apply it.`
              : `Password updated in Cloud-Init for '${sshUser}', but the QEMU Guest Agent was unavailable. Reboot your server to apply it.`
            : `Password updated in Cloud-Init for '${sshUser}' while the server is stopped. Start or reboot your server to apply it.`;

    return {
      ok: true,
      message,
      server,
      credentials,
      generatedPassword: newPassword,
      sshUser,
      appliedLive,
      rebootRequired: requiresReboot,
      appliedVia,
      appliedUsers,
      requiresReboot,
      guestAgentOnline,
      rebootTriggered,
    };
  }

  if (input.action === "dismiss-initial-password") {
    delete server.initialRootPassword;
    delete server.initialPasswordGeneratedAt;
    serverStore.set(server.id, server);
    persistServerStoreToDisk();
    invalidateInfraListCache();
    return {
      ok: true,
      message: "Saved initial root password cleared from dashboard.",
      server,
    };
  }

  return { ok: false, message: "Unsupported server action." };
}

export async function createServerConsoleSession(
  serverId: string,
  actor?: { email?: string | undefined; isAdmin?: boolean },
  options?: { probeOnly?: boolean },
): Promise<{
  ok: boolean;
  statusCode?: number;
  code?: string;
  sshCommand?: string;
  rdpCommand?: string | null;
  isWindows?: boolean;
  mode: "live" | "ssh-only" | "offline" | "unconfigured";
  agentOnline: boolean;
  guestAgentOnline: boolean;
  canResetPasswordLive: boolean;
  vmStatus?: string;
  hostname?: string;
  user?: string;
  cwd?: string;
  kernel?: string;
  uptime?: string;
  osPretty?: string;
  loadAvg?: string;
  hint?: string;
  error?: string;
}> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return {
      ok: false,
      statusCode: 404,
      code: "SERVER_NOT_FOUND",
      mode: "unconfigured",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      error: "Server instance not found.",
    };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        code: "SERVER_FORBIDDEN",
        mode: "unconfigured",
        agentOnline: false,
        guestAgentOnline: false,
        canResetPasswordLive: false,
        error: "Forbidden: server belongs to another account.",
      };
    }
  }
  if (server.subscriptionStatus === "terminated") {
    return {
      ok: false,
      statusCode: 410,
      code: "SERVER_TERMINATED",
      mode: "offline",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      error: "This infrastructure subscription has already been terminated.",
    };
  }
  if (isServerUnprovisionedForRuntimeOps(server)) {
    return {
      ok: false,
      statusCode: 409,
      code: "SERVER_PROVISIONING",
      mode: "offline",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      error: "Server has not finished provisioning on the compute node yet.",
    };
  }

  const cfg = getProxmoxConfigStatus();
  const isWindows = isWindowsInfraServer(server);
  const connectHost = hasRealIpv4(server.ipv4) ? server.ipv4.trim() : server.hostname;
  const sshUser = isWindows
    ? server.sshUser && server.sshUser.trim().toLowerCase() !== "root"
      ? server.sshUser.trim()
      : "Administrator"
    : (server.sshUser || "root").trim() || "root";
  const sshCommand = `ssh ${sshUser}@${connectHost}${server.sshPort !== 22 ? ` -p ${server.sshPort}` : ""}`;
  const rdpCommand = isWindows ? `mstsc /v:${connectHost}` : null;

  if (!cfg.configured) {
    return {
      ok: false,
      statusCode: 503,
      code: "PROXMOX_UNCONFIGURED",
      sshCommand,
      rdpCommand,
      isWindows,
      mode: "unconfigured",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      error: "Compute node control link is not configured.",
    };
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const [statusRes, agentOnline] = await Promise.all([
    getProxmoxVmLiveStatus(realNode, server.vmid).catch(() => ({
      ok: false,
      status: undefined,
    })),
    pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false),
  ]);

  const vmStatus = statusRes.ok && statusRes.status ? statusRes.status.status : server.status;
  if (vmStatus !== "running") {
    return {
      ok: true,
      code: "VM_STOPPED",
      mode: "offline",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      vmStatus,
      isWindows,
      sshCommand,
      rdpCommand,
      hint: "Server is currently stopped. Start the server to open a live terminal.",
    };
  }

  if (!agentOnline) {
    return {
      ok: true,
      code: "GUEST_AGENT_OFFLINE",
      mode: "ssh-only",
      agentOnline: false,
      guestAgentOnline: false,
      canResetPasswordLive: false,
      vmStatus: "running",
      isWindows,
      sshCommand,
      rdpCommand,
      hint: isWindows
        ? "Live web terminal agent is not responding on this Windows server yet. Connect over RDP or ensure the QEMU Guest Agent service is running, then click Reconnect."
        : "Live web terminal agent is not responding on this server yet. Connect over direct SSH or run 'apt install -y qemu-guest-agent && systemctl enable --now qemu-guest-agent' on your server, then click Reconnect.",
    };
  }

  const fallbackHost = server.hostname.split(".")[0] || "server";
  if (options?.probeOnly) {
    return {
      ok: true,
      mode: "live",
      agentOnline: true,
      guestAgentOnline: true,
      canResetPasswordLive: true,
      vmStatus: "running",
      isWindows,
      sshCommand,
      rdpCommand,
      hostname: fallbackHost,
      user: sshUser,
      cwd: isWindows ? "C:\\Users\\Administrator" : "/root",
      osPretty: server.os || (isWindows ? "Windows Server" : "Linux"),
    };
  }

  if (isWindows) {
    const winProbe = await execProxmoxGuestAgent(
      realNode,
      server.vmid,
      [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Write-Output ('HOST=' + $env:COMPUTERNAME); Write-Output ('USER=' + $env:USERNAME); Write-Output ('CWD=' + (Get-Location).Path)",
      ],
      undefined,
      8_000,
    ).catch(() => ({ ok: false, stdout: "" }));
    const parsedWin: Record<string, string> = {};
    if (winProbe.stdout) {
      for (const rawLine of winProbe.stdout.split(/\r?\n/)) {
        const idx = rawLine.indexOf("=");
        if (idx > 0) {
          const key = rawLine.slice(0, idx).trim();
          const val = rawLine.slice(idx + 1).trim();
          if (val) parsedWin[key] = val;
        }
      }
    }
    return {
      ok: true,
      mode: "live",
      agentOnline: true,
      guestAgentOnline: true,
      canResetPasswordLive: true,
      vmStatus: "running",
      isWindows: true,
      sshCommand,
      rdpCommand,
      hostname: parsedWin.HOST || fallbackHost,
      user: parsedWin.USER || sshUser,
      cwd: parsedWin.CWD || "C:\\Users\\Administrator",
      kernel: "Windows",
      osPretty: server.os || "Windows Server",
    };
  }

  const probeScript = [
    "printf 'HOST=%s\\n' \"$(hostname 2>/dev/null || echo server)\"",
    "printf 'USER=%s\\n' \"$(whoami 2>/dev/null || echo root)\"",
    "printf 'CWD=%s\\n' \"${HOME:-$(pwd 2>/dev/null || echo /root)}\"",
    "printf 'KERNEL=%s\\n' \"$(uname -sr 2>/dev/null || echo Linux)\"",
    "printf 'UPTIME=%s\\n' \"$(uptime -p 2>/dev/null || uptime 2>/dev/null || true)\"",
    "if [ -f /etc/os-release ]; then . /etc/os-release 2>/dev/null || true; printf 'OS=%s\\n' \"${PRETTY_NAME:-Linux}\"; else printf 'OS=Linux\\n'; fi",
    "if [ -f /proc/loadavg ]; then printf 'LOAD=%s\\n' \"$(awk '{print $1, $2, $3}' /proc/loadavg 2>/dev/null)\"; fi",
  ].join("; ");

  const probe = await execProxmoxGuestAgent(
    realNode,
    server.vmid,
    ["/bin/sh", "-c", probeScript],
    undefined,
    8_000,
  ).catch(() => ({ ok: false, stdout: "" }));

  const parsed: Record<string, string> = {};
  if (probe.stdout) {
    for (const rawLine of probe.stdout.split(/\r?\n/)) {
      const idx = rawLine.indexOf("=");
      if (idx > 0) {
        const key = rawLine.slice(0, idx).trim();
        const val = rawLine.slice(idx + 1).trim();
        if (val) parsed[key] = val;
      }
    }
  }

  const rawCwd = parsed.CWD && parsed.CWD.startsWith("/") ? parsed.CWD : "/root";
  return {
    ok: true,
    mode: "live",
    agentOnline: true,
    guestAgentOnline: true,
    canResetPasswordLive: true,
    vmStatus: "running",
    isWindows: false,
    sshCommand,
    rdpCommand: null,
    hostname: parsed.HOST || fallbackHost,
    user: parsed.USER || sshUser,
    cwd: rawCwd,
    kernel: parsed.KERNEL || "Linux",
    ...(parsed.UPTIME ? { uptime: parsed.UPTIME } : {}),
    osPretty: parsed.OS || server.os || "Linux",
    ...(parsed.LOAD ? { loadAvg: parsed.LOAD } : {}),
  };
}

export async function createProxmoxConsoleTicket(
  serverId: string,
  ticketType: "vnc" | "term" = "vnc",
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<{
  ok: boolean;
  statusCode?: number;
  code?: string;
  mode: "ticket" | "offline" | "unconfigured";
  ticketType: "vnc" | "term";
  vmStatus?: string;
  agentOnline: boolean;
  guestAgentOnline: boolean;
  port?: number;
  ticket?: string;
  user?: string;
  cert?: string;
  expiresInSec?: number;
  sshCommand?: string;
  rdpCommand?: string | null;
  error?: string;
}> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return {
      ok: false,
      statusCode: 404,
      code: "SERVER_NOT_FOUND",
      mode: "unconfigured",
      ticketType,
      agentOnline: false,
      guestAgentOnline: false,
      error: "Server instance not found.",
    };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        code: "SERVER_FORBIDDEN",
        mode: "unconfigured",
        ticketType,
        agentOnline: false,
        guestAgentOnline: false,
        error: "Forbidden: server belongs to another account.",
      };
    }
  }
  if (server.subscriptionStatus === "terminated") {
    return {
      ok: false,
      statusCode: 410,
      code: "SERVER_TERMINATED",
      mode: "offline",
      ticketType,
      agentOnline: false,
      guestAgentOnline: false,
      error: "This infrastructure subscription has already been terminated.",
    };
  }
  if (isServerUnprovisionedForRuntimeOps(server)) {
    return {
      ok: false,
      statusCode: 409,
      code: "SERVER_PROVISIONING",
      mode: "offline",
      ticketType,
      agentOnline: false,
      guestAgentOnline: false,
      error: "Server has not finished provisioning on the compute node yet.",
    };
  }

  const isWindows = isWindowsInfraServer(server);
  const connectHost = hasRealIpv4(server.ipv4) ? server.ipv4.trim() : server.hostname;
  const sshUser = isWindows
    ? server.sshUser && server.sshUser.trim().toLowerCase() !== "root"
      ? server.sshUser.trim()
      : "Administrator"
    : (server.sshUser || "root").trim() || "root";
  const sshCommand = `ssh ${sshUser}@${connectHost}${server.sshPort !== 22 ? ` -p ${server.sshPort}` : ""}`;
  const rdpCommand = isWindows ? `mstsc /v:${connectHost}` : null;

  if (!getProxmoxConfigStatus().configured) {
    return {
      ok: false,
      statusCode: 503,
      code: "PROXMOX_UNCONFIGURED",
      mode: "unconfigured",
      ticketType,
      agentOnline: false,
      guestAgentOnline: false,
      sshCommand,
      rdpCommand,
      error: "Compute node control link is not configured.",
    };
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const encNode = encodeURIComponent(realNode);
  const encVmid = encodeURIComponent(String(server.vmid));

  const [statusRes, agentOnline] = await Promise.all([
    getProxmoxVmLiveStatus(realNode, server.vmid).catch(() => ({ ok: false, status: undefined })),
    pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false),
  ]);
  const vmStatus = statusRes.ok && statusRes.status ? statusRes.status.status : server.status;
  if (vmStatus !== "running") {
    return {
      ok: false,
      statusCode: 409,
      code: "VM_STOPPED",
      mode: "offline",
      ticketType,
      vmStatus,
      agentOnline: false,
      guestAgentOnline: false,
      sshCommand,
      rdpCommand,
      error: `Server is currently ${vmStatus || "stopped"}. Start the server before requesting a console ticket.`,
    };
  }

  const endpoint = ticketType === "term" ? "termproxy" : "vncproxy";
  const proxyRes = await callProxmoxApi(
    "POST",
    `/nodes/${encNode}/qemu/${encVmid}/${endpoint}`,
    ticketType === "vnc" ? { websocket: 1 } : undefined,
  );
  if (!proxyRes.ok || !proxyRes.data || typeof proxyRes.data !== "object") {
    return {
      ok: false,
      statusCode: 502,
      code: "CONSOLE_TICKET_FAILED",
      mode: "offline",
      ticketType,
      vmStatus: "running",
      agentOnline,
      guestAgentOnline: agentOnline,
      sshCommand,
      rdpCommand,
      error:
        proxyRes.error ||
        `Compute node could not issue a ${ticketType === "term" ? "serial terminal" : "VNC"} console ticket.`,
    };
  }

  const data = proxyRes.data as Record<string, unknown>;
  const port = Number(data.port || 0);
  const ticket = typeof data.ticket === "string" ? data.ticket.trim() : "";
  const user = typeof data.user === "string" ? data.user.trim() : undefined;
  const cert = typeof data.cert === "string" ? data.cert.trim() : undefined;

  if (!port || !ticket) {
    return {
      ok: false,
      statusCode: 502,
      code: "CONSOLE_TICKET_INCOMPLETE",
      mode: "offline",
      ticketType,
      vmStatus: "running",
      agentOnline,
      guestAgentOnline: agentOnline,
      sshCommand,
      rdpCommand,
      error: "Compute node returned an incomplete console ticket payload.",
    };
  }

  return {
    ok: true,
    mode: "ticket",
    ticketType,
    vmStatus: "running",
    agentOnline,
    guestAgentOnline: agentOnline,
    port,
    ticket,
    ...(user ? { user } : {}),
    ...(cert ? { cert } : {}),
    expiresInSec: 40,
    sshCommand,
    rdpCommand,
  };
}

export interface ProxmoxVmLiveStatus {
  status: string;
  qmpstatus?: string;
  lock?: string;
  cpuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPct: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskPct: number;
  uptimeSeconds: number;
  agentConfigured: boolean;
}

export async function getManagedInfraServerById(
  serverId: string,
): Promise<ManagedInfraServer | null> {
  hydrateServerStoreFromDisk();
  const existing = serverStore.get(serverId);
  if (existing) return existing;
  const listed = await listManagedInfraServers();
  return listed.servers.find((s) => s.id === serverId) ?? null;
}

export async function getProxmoxVmLiveStatus(
  node: string,
  vmid: number,
): Promise<{ ok: boolean; status?: ProxmoxVmLiveStatus; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "GET",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/status/current`,
  );
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return { ok: false, error: res.error || "Unable to fetch live VM status." };
  }
  const d = res.data as Record<string, unknown>;
  const mem = Number(d.mem || 0);
  const maxmem = Number(d.maxmem || 0);
  const disk = Number(d.disk || 0);
  const maxdisk = Number(d.maxdisk || 0);
  return {
    ok: true,
    status: {
      status: String(d.status || "unknown"),
      ...(typeof d.qmpstatus === "string" ? { qmpstatus: d.qmpstatus } : {}),
      ...(typeof d.lock === "string" && d.lock.trim() ? { lock: d.lock.trim() } : {}),
      cpuPct: Math.min(100, Math.max(0, Math.round(Number(d.cpu || 0) * 100))),
      ramUsedGb: Number((mem / 1024 ** 3).toFixed(2)),
      ramTotalGb: Number((maxmem / 1024 ** 3).toFixed(2)),
      ramPct: maxmem > 0 ? Math.min(100, Math.round((mem / maxmem) * 100)) : 0,
      diskUsedGb: Number((disk / 1024 ** 3).toFixed(2)),
      diskTotalGb: Number((maxdisk / 1024 ** 3).toFixed(2)),
      diskPct: maxdisk > 0 ? Math.min(100, Math.round((disk / maxdisk) * 100)) : 0,
      uptimeSeconds: Number(d.uptime || 0),
      agentConfigured: Boolean(d.agent),
    },
  };
}

export async function getProxmoxVmLiveConfig(
  node: string,
  vmid: number,
): Promise<{ ok: boolean; config?: Record<string, unknown>; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "GET",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/config`,
  );
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return { ok: false, error: res.error || "Unable to read VM configuration." };
  }
  return { ok: true, config: res.data as Record<string, unknown> };
}

export async function pingProxmoxGuestAgent(
  node: string,
  vmid: number,
  options?: { force?: boolean },
): Promise<boolean> {
  const realNode = resolveRealProxmoxNode(node);
  if (!options?.force && isGuestAgentCachedOffline(realNode, vmid)) {
    return false;
  }
  const res = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/agent/ping`,
    undefined,
    { timeoutMs: 3_000 },
  );
  if (res.ok) {
    clearGuestAgentNegativeCache(realNode, vmid);
    return true;
  }
  markGuestAgentOffline(realNode, vmid);
  return false;
}

export async function setProxmoxGuestUserPassword(
  node: string,
  vmid: number,
  username: string,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/agent/set-user-password`,
    { username, password, crypted: 0 },
  );
  return res.ok
    ? { ok: true }
    : { ok: false, error: res.error || "Guest agent set-user-password failed." };
}

export async function execProxmoxGuestAgent(
  node: string,
  vmid: number,
  command: string | string[],
  inputData?: string,
  timeoutMs = 15_000,
): Promise<{
  ok: boolean;
  exitcode?: number;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  error?: string;
}> {
  const realNode = resolveRealProxmoxNode(node);
  const body: Record<string, string | number | string[]> = { command };
  if (inputData !== undefined) {
    body["input-data"] = inputData;
  }
  const execRes = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/agent/exec`,
    body,
  );
  if (!execRes.ok || !execRes.data || typeof execRes.data !== "object") {
    return { ok: false, error: execRes.error || "Guest agent exec failed." };
  }
  const pid = Number((execRes.data as { pid?: number }).pid || 0);
  if (!pid) {
    return { ok: false, error: "Guest agent did not return a process ID." };
  }

  const deadline = Date.now() + Math.max(1_000, timeoutMs);
  let attempt = 0;
  while (Date.now() < deadline) {
    const delayMs = attempt < 8 ? 250 : 500;
    attempt += 1;
    await new Promise((r) => setTimeout(r, delayMs));
    const st = await callProxmoxApi(
      "GET",
      `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/agent/exec-status?pid=${pid}`,
    );
    if (!st.ok || !st.data || typeof st.data !== "object") continue;
    const data = st.data as {
      exited?: number;
      exitcode?: number;
      "out-data"?: string;
      "err-data"?: string;
    };
    if (data.exited === 1) {
      return {
        ok: Number(data.exitcode ?? 1) === 0,
        exitcode: Number(data.exitcode ?? 0),
        stdout: String(data["out-data"] ?? ""),
        stderr: String(data["err-data"] ?? ""),
      };
    }
  }

  return {
    ok: false,
    timedOut: true,
    error:
      "Command timed out waiting for exit (interactive/streaming commands like 'top' or 'tail -f' need non-interactive flags such as 'top -bn1' or 'tail -n 50').",
  };
}

export async function unlockProxmoxVm(node: string, vmid: number): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "PUT",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/config`,
    { delete: "lock" },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || "Failed to clear VM lock." };
}

export async function resumeProxmoxVm(node: string, vmid: number): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/status/resume`,
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || "Failed to resume VM." };
}

export async function startProxmoxVm(node: string, vmid: number): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/status/start`,
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || "Failed to start VM." };
}

export async function rebootProxmoxVm(node: string, vmid: number): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "POST",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/status/reboot`,
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error || "Failed to reboot VM." };
}

export async function regenerateProxmoxCloudInit(
  node: string,
  vmid: number,
): Promise<{ ok: boolean; error?: string }> {
  const realNode = resolveRealProxmoxNode(node);
  const res = await callProxmoxApi(
    "PUT",
    `/nodes/${encodeURIComponent(realNode)}/qemu/${encodeURIComponent(String(vmid))}/cloudinit`,
  );
  return res.ok
    ? { ok: true }
    : { ok: false, error: res.error || "Failed to regenerate Cloud-Init image." };
}

export interface InfraTelemetryPoint {
  ts: number;
  label: string;
  cpuPct: number;
  ramUsedGb: number;
  ramPct: number;
  netInMbps: number;
  netOutMbps: number;
  diskReadMBps: number;
  diskWriteMBps: number;
}

export interface InfraTelemetrySnapshot {
  status: string;
  cpuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPct: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskPct: number;
  netInTotalGb: number;
  netOutTotalGb: number;
  uptimeSeconds: number;
  agentOnline: boolean;
  telemetryLive: boolean;
  sampledAt: string;
}

function formatTelemetryLabel(tsMs: number, timeframe: "hour" | "day" | "week"): string {
  const d = new Date(tsMs);
  if (timeframe === "week") {
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export async function getProxmoxVmRrdMetrics(
  serverId: string,
  timeframe: "hour" | "day" | "week" = "hour",
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<{
  ok: boolean;
  statusCode?: number;
  error?: string;
  timeframe: "hour" | "day" | "week";
  current: InfraTelemetrySnapshot | null;
  points: InfraTelemetryPoint[];
}> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return { ok: false, statusCode: 404, error: "Server instance not found.", timeframe, current: null, points: [] };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        error: "Forbidden: server belongs to another account.",
        timeframe,
        current: null,
        points: [],
      };
    }
  }

  let activeNode = resolveRealProxmoxNode(server.node);
  let encNode = encodeURIComponent(activeNode);
  const encVmid = encodeURIComponent(String(server.vmid));
  const safeTf = timeframe === "day" || timeframe === "week" ? timeframe : "hour";

  if (!getProxmoxConfigStatus().configured) {
    return {
      ok: false,
      statusCode: 503,
      error: "Live compute telemetry is temporarily unavailable.",
      timeframe: safeTf,
      current: null,
      points: [],
    };
  }

  let [rrdRes, statusRes, agentOnline, diskUsedFromAgent] = await Promise.all([
    callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/rrddata?timeframe=${safeTf}&cf=AVERAGE`),
    callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/status/current`),
    pingProxmoxGuestAgent(activeNode, server.vmid).catch(() => false),
    fetchGuestAgentRootDiskUsedGb(activeNode, server.vmid).catch(() => null),
  ]);

  if (!statusRes.ok && !rrdRes.ok) {
    const health = await probeProxmoxClusterHealth().catch(() => null);
    const discoveredNode = health
      ? resolveRealProxmoxNode(health.proxmox.node, activeNode)
      : activeNode;
    if (discoveredNode && discoveredNode !== activeNode) {
      activeNode = discoveredNode;
      encNode = encodeURIComponent(activeNode);
      [rrdRes, statusRes, agentOnline, diskUsedFromAgent] = await Promise.all([
        callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/rrddata?timeframe=${safeTf}&cf=AVERAGE`),
        callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/status/current`),
        pingProxmoxGuestAgent(activeNode, server.vmid).catch(() => false),
        fetchGuestAgentRootDiskUsedGb(activeNode, server.vmid).catch(() => null),
      ]);
      if (statusRes.ok || rrdRes.ok) {
        server.node = activeNode;
      }
    }
  }

  if (!statusRes.ok && !rrdRes.ok) {
    return {
      ok: false,
      statusCode: 502,
      error: "Failed to fetch live compute metrics.",
      timeframe: safeTf,
      current: null,
      points: [],
    };
  }

  const points: InfraTelemetryPoint[] = [];
  if (rrdRes.ok && Array.isArray(rrdRes.data)) {
    for (const raw of rrdRes.data as Array<Record<string, unknown>>) {
      const timeSec = Number(raw?.time || 0);
      if (!Number.isFinite(timeSec) || timeSec <= 0) continue;
      // Skip empty placeholder buckets returned by Proxmox when the VM had no samples
      if (raw.cpu == null && raw.mem == null && raw.netin == null && raw.netout == null) continue;
      const cpuRaw = Number(raw.cpu ?? 0);
      const memBytes = Number(raw.mem ?? 0);
      const maxMemBytes = Number(raw.maxmem ?? server.ramTotalGb * 1024 ** 3);
      const netInBps = Math.max(0, Number(raw.netin ?? 0));
      const netOutBps = Math.max(0, Number(raw.netout ?? 0));
      const diskReadBps = Math.max(0, Number(raw.diskread ?? 0));
      const diskWriteBps = Math.max(0, Number(raw.diskwrite ?? 0));
      const ts = timeSec * 1000;
      const ramUsedGb = Number((memBytes / 1024 ** 3).toFixed(2));
      const ramPct = maxMemBytes > 0 ? Math.min(100, Number(((memBytes / maxMemBytes) * 100).toFixed(1))) : 0;
      points.push({
        ts,
        label: formatTelemetryLabel(ts, safeTf),
        cpuPct: Math.min(100, Math.max(0, Number((cpuRaw * 100).toFixed(1)))),
        ramUsedGb,
        ramPct,
        netInMbps: Number(((netInBps * 8) / 1_000_000).toFixed(2)),
        netOutMbps: Number(((netOutBps * 8) / 1_000_000).toFixed(2)),
        diskReadMBps: Number((diskReadBps / 1_048_576).toFixed(2)),
        diskWriteMBps: Number((diskWriteBps / 1_048_576).toFixed(2)),
      });
    }
  }

  let current: InfraTelemetrySnapshot;
  if (statusRes.ok && statusRes.data && typeof statusRes.data === "object") {
    const d = statusRes.data as Record<string, unknown>;
    const mem = Number(d.mem || 0);
    const maxmem = Number(d.maxmem || server.ramTotalGb * 1024 ** 3);
    const diskBytes = Number(d.disk || 0);
    const maxdisk = Number(d.maxdisk || server.diskTotalGb * 1024 ** 3);
    const lastPoint = points.length > 0 ? points[points.length - 1] : undefined;
    const rawRamUsedGb = Number((mem / 1024 ** 3).toFixed(2));
    const ramUsedGb =
      rawRamUsedGb > 0 ? rawRamUsedGb : lastPoint && lastPoint.ramUsedGb > 0 ? lastPoint.ramUsedGb : 0;
    const ramTotalGb = Number((maxmem / 1024 ** 3).toFixed(2)) || server.ramTotalGb;
    const diskTotalGb = Number((maxdisk / 1024 ** 3).toFixed(2)) || server.diskTotalGb;
    const diskUsedGb =
      diskUsedFromAgent !== null
        ? diskUsedFromAgent
        : diskBytes > 0
          ? Number((diskBytes / 1024 ** 3).toFixed(2))
          : server.diskUsedGb;
    const rawCpuPct = Math.min(100, Math.max(0, Number((Number(d.cpu || 0) * 100).toFixed(1))));
    const cpuPct =
      rawCpuPct > 0 ? rawCpuPct : lastPoint && lastPoint.cpuPct > 0 ? lastPoint.cpuPct : 0;
    const netInTotalGb = Number((Number(d.netin || 0) / 1024 ** 3).toFixed(2));
    const netOutTotalGb = Number((Number(d.netout || 0) / 1024 ** 3).toFixed(2));
    const uptimeSeconds = Number(d.uptime || 0);

    // Keep in-memory server record synchronized with live Proxmox telemetry
    server.cpuUsagePct = cpuPct;
    server.ramUsedGb = ramUsedGb;
    if (diskUsedGb > 0) server.diskUsedGb = diskUsedGb;
    if (uptimeSeconds > 0) server.uptimeSeconds = uptimeSeconds;
    server.bandwidthUsedTb = Math.max(
      server.bandwidthUsedTb,
      Number(((netInTotalGb + netOutTotalGb) / 1024).toFixed(3)),
    );
    server.telemetryLive = true;

    current = {
      status: String(d.status || server.status || "unknown"),
      cpuPct,
      ramUsedGb,
      ramTotalGb,
      ramPct: ramTotalGb > 0 ? Math.min(100, Math.round((ramUsedGb / ramTotalGb) * 100)) : 0,
      diskUsedGb,
      diskTotalGb,
      diskPct: diskTotalGb > 0 ? Math.min(100, Math.round((diskUsedGb / diskTotalGb) * 100)) : 0,
      netInTotalGb,
      netOutTotalGb,
      uptimeSeconds,
      agentOnline: Boolean(agentOnline),
      telemetryLive: true,
      sampledAt: new Date().toISOString(),
    };
  } else {
    current = {
      status: server.status,
      cpuPct: 0,
      ramUsedGb: 0,
      ramTotalGb: server.ramTotalGb,
      ramPct: 0,
      diskUsedGb: server.diskUsedGb,
      diskTotalGb: server.diskTotalGb,
      diskPct: server.diskTotalGb > 0 ? Math.min(100, Math.round((server.diskUsedGb / server.diskTotalGb) * 100)) : 0,
      netInTotalGb: 0,
      netOutTotalGb: 0,
      uptimeSeconds: 0,
      agentOnline: false,
      telemetryLive: false,
      sampledAt: new Date().toISOString(),
    };
  }

  return {
    ok: true,
    timeframe: safeTf,
    current,
    points,
  };
}

const MAX_TERMINAL_OUTPUT_BYTES = 64 * 1024;
const CWD_SENTINEL = "__SPX_CWD__:";

function sanitizeTerminalCwd(raw?: string, isWindows = false): string {
  if (isWindows) {
    if (typeof raw !== "string") return "C:\\Users\\Administrator";
    const trimmed = raw.trim();
    if (
      !trimmed ||
      !/^[A-Za-z]:\\/.test(trimmed) ||
      trimmed.length > 256 ||
      /[\0\r\n"']/.test(trimmed)
    ) {
      return "C:\\Users\\Administrator";
    }
    return trimmed;
  }
  if (typeof raw !== "string") return "/root";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.length > 256 ||
    /[\0\r\n]/.test(trimmed)
  ) {
    return "/root";
  }
  return trimmed;
}

function capTerminalOutput(text: string): string {
  if (text.length <= MAX_TERMINAL_OUTPUT_BYTES) return text;
  return `${text.slice(0, MAX_TERMINAL_OUTPUT_BYTES)}\n[output truncated at 64 KB]`;
}

export async function runServerGuestCommand(
  serverId: string,
  command: string,
  actor?: { email?: string | undefined; isAdmin?: boolean },
  options?: { cwd?: string | undefined },
): Promise<{
  ok: boolean;
  statusCode?: number;
  code?: string;
  agentOnline: boolean;
  guestAgentOnline: boolean;
  vmStatus?: string;
  exitcode?: number;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  cwd?: string;
  durationMs?: number;
  timedOut?: boolean;
  error?: string;
}> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return {
      ok: false,
      statusCode: 404,
      code: "SERVER_NOT_FOUND",
      agentOnline: false,
      guestAgentOnline: false,
      error: "Server instance not found.",
    };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        code: "SERVER_FORBIDDEN",
        agentOnline: false,
        guestAgentOnline: false,
        error: "Forbidden: server belongs to another account.",
      };
    }
  }
  if (server.subscriptionStatus === "terminated") {
    return {
      ok: false,
      statusCode: 410,
      code: "SERVER_TERMINATED",
      agentOnline: false,
      guestAgentOnline: false,
      error: "This infrastructure subscription has already been terminated.",
    };
  }
  if (isServerUnprovisionedForRuntimeOps(server)) {
    return {
      ok: false,
      statusCode: 409,
      code: "SERVER_PROVISIONING",
      agentOnline: false,
      guestAgentOnline: false,
      error: "Server has not finished provisioning on the compute node yet.",
    };
  }

  const cleanCmd = command.trim();
  if (!cleanCmd || cleanCmd.length > 1000) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_COMMAND",
      agentOnline: false,
      guestAgentOnline: false,
      error: "Command must be between 1 and 1000 characters.",
    };
  }

  const isWindows = isWindowsInfraServer(server);
  const safeCwd = sanitizeTerminalCwd(options?.cwd, isWindows);

  if (!getProxmoxConfigStatus().configured) {
    return {
      ok: false,
      statusCode: 503,
      code: "PROXMOX_UNCONFIGURED",
      agentOnline: false,
      guestAgentOnline: false,
      cwd: safeCwd,
      error: "Compute node control link is not configured.",
    };
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const agentOnline = await pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false);
  if (!agentOnline) {
    const statusRes = await getProxmoxVmLiveStatus(realNode, server.vmid).catch(() => ({
      ok: false,
      status: undefined,
    }));
    const vmStatus = statusRes.ok && statusRes.status ? statusRes.status.status : server.status;
    if (vmStatus !== "running") {
      return {
        ok: false,
        statusCode: 409,
        code: "VM_STOPPED",
        vmStatus,
        agentOnline: false,
        guestAgentOnline: false,
        cwd: safeCwd,
        error: `Server is currently ${vmStatus || "stopped"}. Start the server before running shell commands.`,
      };
    }
    return {
      ok: false,
      statusCode: 503,
      code: "GUEST_AGENT_OFFLINE",
      vmStatus: "running",
      agentOnline: false,
      guestAgentOnline: false,
      cwd: safeCwd,
      error: isWindows
        ? "Guest agent is not responding on this Windows server. Connect via RDP or start the QEMU Guest Agent service."
        : "Guest agent is not responding on this server. Connect via direct SSH or install/start qemu-guest-agent.",
    };
  }

  const startedAt = Date.now();
  let execRes: Awaited<ReturnType<typeof execProxmoxGuestAgent>>;
  if (isWindows) {
    const escapedCwd = safeCwd.replace(/'/g, "''");
    const psScript = `try { Set-Location -LiteralPath '${escapedCwd}' -ErrorAction SilentlyContinue } catch {}; ${cleanCmd}; $ec = if ($LASTEXITCODE -ne $null) { $LASTEXITCODE } elseif ($?) { 0 } else { 1 }; Write-Output ('__SPX_CWD__:' + (Get-Location).Path); exit $ec`;
    execRes = await execProxmoxGuestAgent(
      realNode,
      server.vmid,
      ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", psScript],
      undefined,
      20_000,
    );
  } else {
    const wrapperScript =
      'export TERM=xterm-256color HOME="${HOME:-/root}" PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"; cd -- "$1" 2>/dev/null || cd /root 2>/dev/null || true; eval "$2"; __spx_ec=$?; printf "\\n__SPX_CWD__:%s\\n" "$PWD"; exit "$__spx_ec"';
    execRes = await execProxmoxGuestAgent(
      realNode,
      server.vmid,
      ["/bin/sh", "-c", wrapperScript, "spx-sh", safeCwd, cleanCmd],
      undefined,
      20_000,
    );
  }
  const durationMs = Math.max(0, Date.now() - startedAt);

  if (execRes.timedOut) {
    return {
      ok: false,
      code: "COMMAND_TIMEOUT",
      vmStatus: "running",
      agentOnline: true,
      guestAgentOnline: true,
      timedOut: true,
      cwd: safeCwd,
      durationMs,
      error:
        execRes.error ||
        "Command timed out waiting for exit (interactive/streaming commands like 'top' or 'tail -f' need non-interactive flags such as 'top -bn1' or 'tail -n 50').",
    };
  }

  if (execRes.exitcode === undefined) {
    return {
      ok: false,
      code: "EXEC_FAILED",
      vmStatus: "running",
      agentOnline: true,
      guestAgentOnline: true,
      cwd: safeCwd,
      durationMs,
      error: execRes.error || "Unable to execute command on server.",
    };
  }

  let stdout = execRes.stdout ?? "";
  let nextCwd = safeCwd;
  const sentinelIdx = stdout.lastIndexOf(CWD_SENTINEL);
  if (sentinelIdx >= 0) {
    const after = stdout.slice(sentinelIdx + CWD_SENTINEL.length);
    const firstNewline = after.indexOf("\n");
    const extracted = (firstNewline >= 0 ? after.slice(0, firstNewline) : after).trim();
    const validNextCwd = isWindows
      ? /^[A-Za-z]:\\/.test(extracted) && extracted.length <= 256 && !/[\0\r\n"']/.test(extracted)
      : extracted.startsWith("/") && extracted.length <= 256 && !/[\0\r\n]/.test(extracted);
    if (validNextCwd) {
      nextCwd = extracted;
    }
    const before = stdout.slice(0, sentinelIdx);
    stdout = before.endsWith("\n") ? before.slice(0, -1) : before;
  }

  return {
    ok: true,
    vmStatus: "running",
    agentOnline: true,
    guestAgentOnline: true,
    exitcode: execRes.exitcode,
    exitCode: execRes.exitcode,
    stdout: capTerminalOutput(stdout),
    stderr: capTerminalOutput(execRes.stderr ?? ""),
    cwd: nextCwd,
    durationMs,
  };
}

export interface VpsLowLatencyResult {
  ok: boolean;
  statusCode?: number;
  serverId?: string;
  congestionControl?: string;
  qdisc?: string;
  slowStartAfterIdle?: boolean;
  maintenanceTimerActive?: boolean;
  detail: string;
  error?: string;
}

const VPS_LOW_LATENCY_GUEST_SCRIPT = [
  "modprobe tcp_bbr 2>/dev/null || true",
  "modprobe sch_fq 2>/dev/null || true",
  "cat > /etc/sysctl.d/99-sparrowx-lowlatency.conf <<'SPX_LL_EOF'",
  "net.core.default_qdisc = fq",
  "net.ipv4.tcp_congestion_control = bbr",
  "net.ipv4.tcp_fastopen = 3",
  "net.ipv4.tcp_slow_start_after_idle = 0",
  "net.ipv4.tcp_notsent_lowat = 16384",
  "net.ipv4.tcp_mtu_probing = 1",
  "net.ipv4.tcp_sack = 1",
  "net.ipv4.tcp_timestamps = 1",
  "net.ipv4.tcp_window_scaling = 1",
  "net.core.somaxconn = 8192",
  "net.core.netdev_max_backlog = 16384",
  "net.ipv4.tcp_max_syn_backlog = 8192",
  "net.ipv4.tcp_tw_reuse = 1",
  "net.ipv4.tcp_fin_timeout = 15",
  "net.ipv4.tcp_keepalive_time = 60",
  "net.ipv4.tcp_keepalive_intvl = 10",
  "net.ipv4.tcp_keepalive_probes = 6",
  "net.core.rmem_max = 16777216",
  "net.core.wmem_max = 16777216",
  "net.ipv4.tcp_rmem = 4096 87380 16777216",
  "net.ipv4.tcp_wmem = 4096 65536 16777216",
  "net.ipv4.udp_rmem_min = 16384",
  "net.ipv4.udp_wmem_min = 16384",
  "fs.file-max = 524288",
  "vm.swappiness = 10",
  "vm.dirty_ratio = 10",
  "vm.dirty_background_ratio = 3",
  "SPX_LL_EOF",
  "sysctl -p /etc/sysctl.d/99-sparrowx-lowlatency.conf >/dev/null 2>&1 || true",
  'if command -v tc >/dev/null 2>&1; then WAN_IF=$(ip -4 route show default 2>/dev/null | awk \'{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}\'); [ -n "$WAN_IF" ] && tc qdisc replace dev "$WAN_IF" root fq >/dev/null 2>&1 || true; fi',
  "mkdir -p /etc/systemd/journald.conf.d 2>/dev/null || true",
  "cat > /etc/systemd/journald.conf.d/99-sparrowx-vps.conf <<'SPX_J_EOF'",
  "[Journal]",
  "SystemMaxUse=150M",
  "RuntimeMaxUse=48M",
  "RateLimitIntervalSec=30s",
  "RateLimitBurst=1000",
  "SPX_J_EOF",
  "systemctl restart systemd-journald >/dev/null 2>&1 || true",
  "systemctl enable --now fstrim.timer >/dev/null 2>&1 || true",
  "systemctl enable --now systemd-timesyncd >/dev/null 2>&1 || systemctl enable --now chrony >/dev/null 2>&1 || true",
  "mkdir -p /usr/local/sbin",
  "cat > /usr/local/sbin/sparrowx-vps-maintain.sh <<'SPX_M_EOF'",
  "#!/usr/bin/env bash",
  "set -u",
  'CC=$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo "")',
  'QD=$(sysctl -n net.core.default_qdisc 2>/dev/null || echo "")',
  'ID=$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo "")',
  'if [ "$CC" != "bbr" ] || [ "$QD" != "fq" ] || [ "$ID" != "0" ]; then modprobe tcp_bbr 2>/dev/null || true; modprobe sch_fq 2>/dev/null || true; [ -f /etc/sysctl.d/99-sparrowx-lowlatency.conf ] && sysctl -p /etc/sysctl.d/99-sparrowx-lowlatency.conf >/dev/null 2>&1 || true; if command -v tc >/dev/null 2>&1; then WAN_IF=$(ip -4 route show default 2>/dev/null | awk \'{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}\'); [ -n "$WAN_IF" ] && tc qdisc replace dev "$WAN_IF" root fq >/dev/null 2>&1 || true; fi; fi',
  'for s in qemu-guest-agent ssh sshd; do if systemctl is-enabled --quiet "$s.service" 2>/dev/null && ! systemctl is-active --quiet "$s"; then systemctl restart "$s" >/dev/null 2>&1 || true; fi; done',
  'DP=$(df / --output=pcent 2>/dev/null | tail -n 1 | tr -dc "0-9" || echo 0)',
  'if [ "${DP:-0}" -ge 85 ]; then journalctl --vacuum-time=3d >/dev/null 2>&1 || true; (apt-get clean 2>/dev/null || dnf clean all 2>/dev/null || true); find /tmp -xdev -type f -mtime +2 -delete >/dev/null 2>&1 || true; fi',
  "SPX_M_EOF",
  "chmod 755 /usr/local/sbin/sparrowx-vps-maintain.sh",
  "cat > /etc/systemd/system/sparrowx-vps-maintain.service <<'SPX_SVC_EOF'",
  "[Unit]",
  "Description=SparrowX Low-Latency VPS Auto-Maintenance",
  "After=network-online.target",
  "[Service]",
  "Type=oneshot",
  "ExecStart=/usr/local/sbin/sparrowx-vps-maintain.sh",
  "Nice=15",
  "IOSchedulingClass=idle",
  "SPX_SVC_EOF",
  "cat > /etc/systemd/system/sparrowx-vps-maintain.timer <<'SPX_TMR_EOF'",
  "[Unit]",
  "Description=Run SparrowX Low-Latency VPS Auto-Maintenance every 6 hours",
  "[Timer]",
  "OnBootSec=5min",
  "OnUnitActiveSec=6h",
  "Persistent=true",
  "Unit=sparrowx-vps-maintain.service",
  "[Install]",
  "WantedBy=timers.target",
  "SPX_TMR_EOF",
  "systemctl daemon-reload >/dev/null 2>&1 || true",
  "systemctl enable --now sparrowx-vps-maintain.timer >/dev/null 2>&1 || true",
  'echo "BBR=$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo unknown) QDISC=$(sysctl -n net.core.default_qdisc 2>/dev/null || echo unknown) IDLE=$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo unknown) TIMER=$(systemctl is-active sparrowx-vps-maintain.timer 2>/dev/null || echo inactive)"',
].join("\n");

export async function applyProxmoxVmLowLatencyProfile(
  node: string,
  vmid: number,
): Promise<VpsLowLatencyResult> {
  const realNode = resolveRealProxmoxNode(node);
  const execRes = await execProxmoxGuestAgent(
    realNode,
    vmid,
    ["/bin/sh", "-c", VPS_LOW_LATENCY_GUEST_SCRIPT],
    undefined,
    25_000,
  );
  if (!execRes.ok) {
    return {
      ok: false,
      detail: execRes.error || execRes.stderr || "Low-latency profile execution failed.",
      error: execRes.error || execRes.stderr || "Low-latency profile execution failed.",
    };
  }
  const out = execRes.stdout || "";
  const ccMatch = out.match(/BBR=([^\s]+)/);
  const qdMatch = out.match(/QDISC=([^\s]+)/);
  const idleMatch = out.match(/IDLE=([^\s]+)/);
  const timerMatch = out.match(/TIMER=([^\s]+)/);
  const congestionControl = ccMatch?.[1] || "unknown";
  const qdisc = qdMatch?.[1] || "unknown";
  const slowStartAfterIdle = idleMatch?.[1] === "0" ? false : idleMatch?.[1] === "1" ? true : undefined;
  const maintenanceTimerActive = timerMatch?.[1] === "active";

  return {
    ok: true,
    congestionControl,
    qdisc,
    ...(slowStartAfterIdle !== undefined ? { slowStartAfterIdle } : {}),
    maintenanceTimerActive,
    detail: `Applied low-latency profile (TCP=${congestionControl}, qdisc=${qdisc}, slow_start_after_idle=${idleMatch?.[1] ?? "unknown"}, timer=${maintenanceTimerActive ? "active" : "inactive"}).`,
  };
}

export async function applyVpsLowLatencyMaintenance(
  serverId: string,
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<VpsLowLatencyResult> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return { ok: false, statusCode: 404, serverId, detail: "Server instance not found.", error: "Server instance not found." };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        serverId,
        detail: "Forbidden: server belongs to another account.",
        error: "Forbidden: server belongs to another account.",
      };
    }
  }
  const realNode = resolveRealProxmoxNode(server.node);
  const agentOnline = await pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false);
  if (!agentOnline) {
    return {
      ok: false,
      statusCode: 503,
      serverId,
      detail: "Guest agent is offline on this VPS. Start qemu-guest-agent to apply live low-latency tuning.",
      error: "Guest agent is offline on this VPS.",
    };
  }
  const result = await applyProxmoxVmLowLatencyProfile(realNode, server.vmid);
  return { ...result, serverId };
}

export interface FleetLowLatencyResult {
  ok: boolean;
  statusCode?: number;
  total: number;
  tuned: number;
  skipped: number;
  failed: number;
  results: Array<{
    serverId: string;
    name: string;
    hostname: string;
    status: "tuned" | "skipped" | "failed";
    detail: string;
  }>;
  error?: string;
}

export async function applyFleetLowLatencyMaintenance(
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<FleetLowLatencyResult> {
  if (!actor?.isAdmin) {
    return {
      ok: false,
      statusCode: 403,
      total: 0,
      tuned: 0,
      skipped: 0,
      failed: 0,
      results: [],
      error: "Admin privileges required for fleet-wide low-latency maintenance.",
    };
  }
  const { servers } = await listManagedInfraServers();
  const results: FleetLowLatencyResult["results"] = [];
  let tuned = 0;
  let skipped = 0;
  let failed = 0;

  const concurrency = 3;
  for (let i = 0; i < servers.length; i += concurrency) {
    const batch = servers.slice(i, i + concurrency);
    const settled = await Promise.all(
      batch.map(async (srv) => {
        if (srv.status !== "running") {
          return {
            serverId: srv.id,
            name: srv.name,
            hostname: srv.hostname,
            status: "skipped" as const,
            detail: `Skipped (status: ${srv.status}).`,
          };
        }
        if (/windows|win\d+/i.test(srv.os || "")) {
          return {
            serverId: srv.id,
            name: srv.name,
            hostname: srv.hostname,
            status: "skipped" as const,
            detail: "Skipped Windows OS (use per-server diagnostics for Windows TCP tuning).",
          };
        }
        const realNode = resolveRealProxmoxNode(srv.node);
        const agentOnline = await pingProxmoxGuestAgent(realNode, srv.vmid).catch(() => false);
        if (!agentOnline) {
          return {
            serverId: srv.id,
            name: srv.name,
            hostname: srv.hostname,
            status: "skipped" as const,
            detail: "Guest agent offline.",
          };
        }
        const r = await applyProxmoxVmLowLatencyProfile(realNode, srv.vmid).catch((err) => ({
          ok: false,
          detail: err instanceof Error ? err.message : "Failed to apply low-latency profile.",
        }));
        return {
          serverId: srv.id,
          name: srv.name,
          hostname: srv.hostname,
          status: r.ok ? ("tuned" as const) : ("failed" as const),
          detail: r.detail,
        };
      }),
    );

    for (const item of settled) {
      results.push(item);
      if (item.status === "tuned") tuned += 1;
      else if (item.status === "skipped") skipped += 1;
      else failed += 1;
    }
  }

  return {
    ok: failed === 0,
    total: servers.length,
    tuned,
    skipped,
    failed,
    results,
  };
}

/**
 * Rewrites the `bridge=` token inside a Proxmox `net0` string while preserving the exact
 * VM MAC address and NIC options (e.g. firewall=1) so guest netplan/cloud-init matches stay intact.
 */
export function rewriteNet0Bridge(existingNet0: string | undefined, newBridge: string): string {
  const cleanBridge = newBridge.trim() || "vmbr1";
  const raw = (existingNet0 || "").trim();
  if (!raw) return `virtio,bridge=${cleanBridge},firewall=1`;
  if (/bridge=[^,]+/i.test(raw)) {
    return raw.replace(/bridge=[^,]+/i, `bridge=${cleanBridge}`);
  }
  return `${raw},bridge=${cleanBridge}`;
}

export interface SwapServerIpInput {
  serverId: string;
  targetIpId?: string | undefined;
  targetRegion?: string | undefined;
  forceReboot?: boolean | undefined;
}

export interface SwapServerIpResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  server?: ManagedInfraServer;
  previousIp?: string;
  previousRegion?: string;
  newIp?: string;
  newRegion?: string;
  releasedOldIp?: boolean;
  applyMethod?: "guest_agent_hot" | "reboot" | "config_only" | "registry_only";
  warning?: string;
}

function buildGuestHotIpSwapScript(params: {
  tunnelPrivateIp: string;
  cidrPrefix: number;
  gateway: string;
}): string {
  const nameservers = (process.env.PROXMOX_NAMESERVERS || process.env.PVE_NAMESERVERS || "1.1.1.1 8.8.8.8")
    .trim()
    .split(/\s+/)
    .filter((s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s));
  const dnsList = nameservers.length > 0 ? nameservers : ["1.1.1.1", "8.8.8.8"];
  const dnsYaml = dnsList.join(", ");
  const dnsSpace = dnsList.join(" ");

  return `#!/bin/bash
set -euo pipefail
NEW_IP="${params.tunnelPrivateIp}"
CIDR="${params.cidrPrefix}"
GW="${params.gateway}"

NIC="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
if [ -z "$NIC" ] || [ "$NIC" = "lo" ]; then
  NIC="$(ip -o link show | awk -F': ' '$2 != "lo" && $2 !~ /^(docker|br-|veth|virbr|tun|wg)/ {print $2; exit}' || true)"
fi
if [ -z "$NIC" ]; then
  echo "ERR: Could not detect primary network interface" >&2
  exit 2
fi
MAC="$(cat "/sys/class/net/$NIC/address" 2>/dev/null || true)"

if command -v netplan >/dev/null 2>&1 && [ -d /etc/netplan ]; then
  TARGET_YAML="/etc/netplan/50-cloud-init.yaml"
  rm -f /etc/netplan/99-sparrowx-ip.yaml 2>/dev/null || true
  if [ -n "$MAC" ]; then
    cat > "$TARGET_YAML" <<EOF
network:
  version: 2
  ethernets:
    $NIC:
      match:
        macaddress: $MAC
      set-name: $NIC
      dhcp4: false
      addresses:
        - $NEW_IP/$CIDR
      routes:
        - to: default
          via: $GW
      nameservers:
        addresses: [${dnsYaml}]
EOF
  else
    cat > "$TARGET_YAML" <<EOF
network:
  version: 2
  ethernets:
    $NIC:
      dhcp4: false
      addresses:
        - $NEW_IP/$CIDR
      routes:
        - to: default
          via: $GW
      nameservers:
        addresses: [${dnsYaml}]
EOF
  fi
  chmod 600 "$TARGET_YAML"
  netplan apply
elif [ -f /etc/network/interfaces.d/50-cloud-init ] || [ -d /etc/network/interfaces.d ]; then
  cat > /etc/network/interfaces.d/50-cloud-init <<EOF
auto $NIC
iface $NIC inet static
    address $NEW_IP/$CIDR
    gateway $GW
    dns-nameservers ${dnsSpace}
EOF
  ip addr flush dev "$NIC" scope global || true
  ip addr add "$NEW_IP/$CIDR" dev "$NIC"
  ip link set "$NIC" up
  ip route replace default via "$GW" dev "$NIC"
elif command -v nmcli >/dev/null 2>&1 && systemctl is-active --quiet NetworkManager 2>/dev/null; then
  CON="$(nmcli -t -f NAME,DEVICE con show --active | awk -F: -v d="$NIC" '$2==d{print $1; exit}' || true)"
  if [ -z "$CON" ]; then
    CON="$(nmcli -t -f NAME,DEVICE con show | awk -F: -v d="$NIC" '$2==d{print $1; exit}' || true)"
  fi
  if [ -n "$CON" ]; then
    nmcli con mod "$CON" ipv4.method manual ipv4.addresses "$NEW_IP/$CIDR" ipv4.gateway "$GW" ipv4.dns "${dnsSpace}" ipv6.ignore-auto-dns yes || true
    nmcli con up "$CON" || true
  fi
  ip addr show dev "$NIC" | grep -qF "$NEW_IP/" || {
    ip addr flush dev "$NIC" scope global || true
    ip addr add "$NEW_IP/$CIDR" dev "$NIC"
    ip route replace default via "$GW" dev "$NIC"
  }
else
  ip addr flush dev "$NIC" scope global || true
  ip addr add "$NEW_IP/$CIDR" dev "$NIC"
  ip link set "$NIC" up
  ip route replace default via "$GW" dev "$NIC"
fi

ip -4 addr show dev "$NIC" | grep -qF "$NEW_IP/"
echo "OK: $NIC configured with $NEW_IP/$CIDR gw $GW"
`;
}

/**
 * Atomically swaps an existing VPS onto a free IP from the pool (supporting cross-region swaps
 * such as sg-sin/vmbr1 -> in-mum/vmbr2), updates Proxmox net0/ipconfig0 + Cloud-Init, applies
 * live via QEMU Guest Agent (with clean reboot fallback), and releases the old IP back to free.
 * Rolls back the newly claimed IP if Proxmox refuses the config update.
 */
export async function swapServerIp(input: SwapServerIpInput): Promise<SwapServerIpResult> {
  hydrateServerStoreFromDisk();
  const serverId = (input.serverId || "").trim();
  const targetIpId = (input.targetIpId || "").trim();
  const targetRegionRaw = (input.targetRegion || "").trim();

  if (!serverId) {
    return { ok: false, statusCode: 400, error: "serverId is required." };
  }
  if (!targetIpId && !targetRegionRaw) {
    return {
      ok: false,
      statusCode: 400,
      error: "Select a free target IP or target region to swap into.",
    };
  }

  const server = serverStore.get(serverId);
  if (!server) {
    return { ok: false, statusCode: 404, error: "Target server not found." };
  }
  if (server.provisioningState === "cloning" || server.provisioningState === "configuring") {
    return {
      ok: false,
      statusCode: 409,
      error: "Cannot swap IP while the server is actively provisioning.",
    };
  }
  if (!server.vmid || server.vmid <= 0) {
    return {
      ok: false,
      statusCode: 400,
      error: "Server does not have an assigned VMID yet. Deploy it from the queue instead.",
    };
  }

  const previousIp = server.ipv4;
  const previousRegion = server.region;

  // Locate the old pool row (if any) before claiming the new IP
  const allBefore = await listOvhTunnelIps();
  const oldEntry =
    allBefore.find(
      (e) =>
        e.status === "assigned" &&
        (e.assignedServerId === server.id ||
          e.assignedVmid === server.vmid ||
          (previousIp && previousIp !== "Unassigned" && e.publicIpv4 === previousIp)),
    ) ?? null;

  // Atomically claim the new free IP
  let newEntry = null;
  if (targetIpId) {
    const claim = await claimSpecificOvhTunnelIp({
      id: targetIpId,
      serverId: server.id,
      vmid: server.vmid,
      ownerEmail: server.ownerEmail,
    });
    if (!claim.ok || !claim.entry) {
      return { ok: false, statusCode: 400, error: claim.error || "Target IP is unavailable." };
    }
    newEntry = claim.entry;
  } else {
    const allocated = await allocateOvhTunnelIp({
      serverId: server.id,
      vmid: server.vmid,
      ownerEmail: server.ownerEmail,
      region: targetRegionRaw,
    });
    if (!allocated) {
      return {
        ok: false,
        statusCode: 400,
        error: `No free IP addresses available in region '${normalizeInfraRegion(targetRegionRaw)}'.`,
      };
    }
    newEntry = allocated;
  }

  if (oldEntry && newEntry.id === oldEntry.id) {
    return {
      ok: false,
      statusCode: 400,
      error: "Server is already assigned to that IP address.",
    };
  }
  if (previousIp && newEntry.publicIpv4 === previousIp) {
    await releaseOvhTunnelIp(newEntry.id);
    return {
      ok: false,
      statusCode: 400,
      error: "Target IP matches the server's current IP address.",
    };
  }

  let applyMethod: SwapServerIpResult["applyMethod"] = "registry_only";
  let activeNode = resolveRealProxmoxNode(server.node, "spa");

  if (getProxmoxConfigStatus().configured) {
    let encNode = encodeURIComponent(activeNode);
    const encVmid = encodeURIComponent(String(server.vmid));

    let existingCfgRes = await callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/config`).catch(
      () => ({ ok: false, data: undefined, error: "Unable to read VM config" }),
    );
    if (!existingCfgRes.ok) {
      const health = await probeProxmoxClusterHealth().catch(() => null);
      const discovered = health
        ? resolveRealProxmoxNode(health.proxmox.node, activeNode)
        : activeNode;
      if (discovered && discovered !== activeNode) {
        activeNode = discovered;
        encNode = encodeURIComponent(activeNode);
        existingCfgRes = await callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/config`).catch(
          () => ({ ok: false, data: undefined, error: "Unable to read VM config" }),
        );
      }
    }

    const existingCfg =
      existingCfgRes.ok && existingCfgRes.data && typeof existingCfgRes.data === "object"
        ? (existingCfgRes.data as Record<string, unknown>)
        : {};
    const existingNet0 = typeof existingCfg.net0 === "string" ? existingCfg.net0 : undefined;
    const nextNet0 = rewriteNet0Bridge(existingNet0, newEntry.bridge);
    const nameservers =
      (process.env.PROXMOX_NAMESERVERS || process.env.PVE_NAMESERVERS || "1.1.1.1 8.8.8.8").trim();

    const cfgPayload: Record<string, string | number> = {
      net0: nextNet0,
      ipconfig0: `ip=${newEntry.tunnelPrivateIp}/${newEntry.cidrPrefix},gw=${newEntry.gateway}`,
      nameserver: nameservers,
      description: `SparrowX VPS | Order: ${server.id} | Owner: ${server.ownerEmail || "admin"} | Public IP: ${newEntry.publicIpv4} | Tunnel IP: ${newEntry.tunnelPrivateIp}/${newEntry.cidrPrefix} (${newEntry.bridge})`,
    };

    const putRes = await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/config`, cfgPayload);
    if (!putRes.ok) {
      // Roll back the claimed IP cleanly so the pool and server stay consistent
      await releaseOvhTunnelIp(newEntry.id).catch(() => {});
      return {
        ok: false,
        statusCode: 502,
        error: putRes.error || "Failed to update VM network configuration. Rolled back IP swap.",
      };
    }

    // Regenerate Cloud-Init drive so the new IP persists across all future reboots
    await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/cloudinit`).catch(() => {});

    const statusRes = await callProxmoxApi(
      "GET",
      `/nodes/${encNode}/qemu/${encVmid}/status/current`,
    ).catch(() => ({ ok: false, data: undefined }));
    const vmRunning =
      statusRes.ok &&
      statusRes.data &&
      typeof statusRes.data === "object" &&
      String((statusRes.data as Record<string, unknown>).status || "").toLowerCase() === "running";

    if (!vmRunning) {
      applyMethod = "config_only";
    } else {
      const isWindows = (server.os || "").toLowerCase().includes("windows");
      let hotApplied = false;
      if (!input.forceReboot && !isWindows) {
        const agentAlive = await pingProxmoxGuestAgent(activeNode, server.vmid).catch(() => false);
        if (agentAlive) {
          const script = buildGuestHotIpSwapScript({
            tunnelPrivateIp: newEntry.tunnelPrivateIp,
            cidrPrefix: newEntry.cidrPrefix,
            gateway: newEntry.gateway,
          });
          const execRes = await execProxmoxGuestAgent(
            activeNode,
            server.vmid,
            ["/bin/bash", "-s"],
            script,
            15_000,
          ).catch(() => ({ ok: false, exitcode: 1 }));
          if (execRes.ok && (execRes.exitcode ?? 0) === 0) {
            hotApplied = true;
            applyMethod = "guest_agent_hot";
          }
        }
      }

      if (!hotApplied) {
        const rebootRes = await callProxmoxApi(
          "POST",
          `/nodes/${encNode}/qemu/${encVmid}/status/reboot`,
        ).catch(() => ({ ok: false }));
        if (!rebootRes.ok) {
          await callProxmoxApi(
            "POST",
            `/nodes/${encNode}/qemu/${encVmid}/status/reset`,
          ).catch(() => {});
        }
        applyMethod = "reboot";
      }
    }
  }

  // Commit updated server record
  const canonicalNewRegion = normalizeInfraRegion(newEntry.region);
  server.node = activeNode;
  server.ipv4 = newEntry.publicIpv4;
  server.tunnelPrivateIp = newEntry.tunnelPrivateIp;
  server.tunnelGateway = newEntry.gateway;
  server.tunnelBridge = newEntry.bridge;
  server.region = canonicalNewRegion;
  server.wireguardEnabled = true;
  server.wireguardIp = `${newEntry.tunnelPrivateIp}/${newEntry.cidrPrefix}`;
  server.ipConflict = false;
  serverStore.set(server.id, server);
  persistServerStoreToDisk();
  invalidateInfraListCache();

  // Safely release old IP back to free pool only if no other active server references it
  let releasedOldIp = false;
  if (oldEntry && oldEntry.id !== newEntry.id) {
    const stillUsedElsewhere = Array.from(serverStore.values()).some(
      (s) => s.id !== server.id && s.ipv4 === oldEntry.publicIpv4,
    );
    if (!stillUsedElsewhere) {
      const released = await releaseOvhTunnelIp(oldEntry.id).catch(() => null);
      releasedOldIp = Boolean(released);
    }
  }

  const warning = !newEntry.natBound
    ? `New IP ${newEntry.publicIpv4} is syncing 1:1 NAT on the ${canonicalNewRegion} gateway daemon (usually ready within 5s).`
    : undefined;

  return {
    ok: true,
    server,
    previousIp,
    previousRegion,
    newIp: newEntry.publicIpv4,
    newRegion: canonicalNewRegion,
    releasedOldIp,
    applyMethod,
    ...(warning ? { warning } : {}),
  };
}

export interface InfraLiveFastSample {
  ok: boolean;
  statusCode?: number;
  error?: string;
  serverId: string;
  ts: number;
  label: string;
  status: string;
  cpuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPct: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskPct: number;
  netInMbps: number;
  netOutMbps: number;
  netInTotalGb: number;
  netOutTotalGb: number;
  diskReadMBps: number;
  diskWriteMBps: number;
  uptimeSeconds: number;
  agentOnline: boolean;
  telemetryLive: boolean;
  ipv4: string;
  provisioningState?: ProvisioningState | undefined;
  provisioningProgressPct?: number | undefined;
  provisioningMessage?: string | undefined;
  provisioningLogs?: ProvisioningLogEntry[] | undefined;
  sampledAt: string;
}

/**
 * Lightweight single-VM live telemetry sampler for SSE streaming (2.5s cadence).
 * Tracks cumulative byte counters per server to emit instantaneous Mbps / MB/s deltas.
 */
export async function getProxmoxVmLiveFastSample(
  serverId: string,
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<InfraLiveFastSample> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const baseEmpty: InfraLiveFastSample = {
    ok: false,
    serverId,
    ts: nowMs,
    label: formatTelemetryLabel(nowMs, "hour"),
    status: server?.status || "unknown",
    cpuPct: 0,
    ramUsedGb: 0,
    ramTotalGb: server?.ramTotalGb || 0,
    ramPct: 0,
    diskUsedGb: server?.diskUsedGb || 0,
    diskTotalGb: server?.diskTotalGb || 0,
    diskPct: 0,
    netInMbps: 0,
    netOutMbps: 0,
    netInTotalGb: 0,
    netOutTotalGb: 0,
    diskReadMBps: 0,
    diskWriteMBps: 0,
    uptimeSeconds: server?.uptimeSeconds || 0,
    agentOnline: false,
    telemetryLive: false,
    ipv4: server?.ipv4 || "Unassigned",
    sampledAt: nowIso,
  };
  if (!server) {
    return { ...baseEmpty, statusCode: 404, error: "Server instance not found." };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return { ...baseEmpty, statusCode: 403, error: "Forbidden: server belongs to another account." };
    }
  }
  if (!getProxmoxConfigStatus().configured) {
    return {
      ...baseEmpty,
      statusCode: 503,
      error: "Live compute telemetry is temporarily unavailable.",
      provisioningState: server.provisioningState,
      provisioningProgressPct: server.provisioningProgressPct,
      provisioningMessage: server.provisioningMessage,
      provisioningLogs: server.provisioningLogs,
    };
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const encNode = encodeURIComponent(realNode);
  const encVmid = encodeURIComponent(String(server.vmid));
  const [statusRes, agentOnline] = await Promise.all([
    callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/status/current`, undefined, {
      timeoutMs: 4_000,
    }),
    pingProxmoxGuestAgent(realNode, server.vmid).catch(() => false),
  ]);

  if (!statusRes.ok || !statusRes.data || typeof statusRes.data !== "object") {
    return {
      ...baseEmpty,
      statusCode: 502,
      error: statusRes.error || "Failed to sample live VM status.",
      provisioningState: server.provisioningState,
      provisioningProgressPct: server.provisioningProgressPct,
      provisioningMessage: server.provisioningMessage,
      provisioningLogs: server.provisioningLogs,
    };
  }

  const d = statusRes.data as Record<string, unknown>;
  const netin = Math.max(0, Number(d.netin || 0));
  const netout = Math.max(0, Number(d.netout || 0));
  const diskread = Math.max(0, Number(d.diskread || 0));
  const diskwrite = Math.max(0, Number(d.diskwrite || 0));
  const prev = liveRateCounters.get(server.id);
  let netInMbps = 0;
  let netOutMbps = 0;
  let diskReadMBps = 0;
  let diskWriteMBps = 0;
  if (prev && nowMs > prev.ts) {
    const dtSec = (nowMs - prev.ts) / 1000;
    if (dtSec >= 0.4) {
      netInMbps = Number(((Math.max(0, netin - prev.netin) * 8) / (dtSec * 1_000_000)).toFixed(2));
      netOutMbps = Number(((Math.max(0, netout - prev.netout) * 8) / (dtSec * 1_000_000)).toFixed(2));
      diskReadMBps = Number((Math.max(0, diskread - prev.diskread) / (dtSec * 1_048_576)).toFixed(2));
      diskWriteMBps = Number((Math.max(0, diskwrite - prev.diskwrite) / (dtSec * 1_048_576)).toFixed(2));
    }
  }
  liveRateCounters.set(server.id, { ts: nowMs, netin, netout, diskread, diskwrite });

  const mem = Number(d.mem || 0);
  const maxmem = Number(d.maxmem || server.ramTotalGb * 1024 ** 3);
  const diskBytes = Number(d.disk || 0);
  const maxdisk = Number(d.maxdisk || server.diskTotalGb * 1024 ** 3);
  const cpuPct = Math.min(100, Math.max(0, Number((Number(d.cpu || 0) * 100).toFixed(1))));
  const ramUsedGb = Number((mem / 1024 ** 3).toFixed(2));
  const ramTotalGb = Number((maxmem / 1024 ** 3).toFixed(2)) || server.ramTotalGb;
  const ramPct = ramTotalGb > 0 ? Math.min(100, Number(((ramUsedGb / ramTotalGb) * 100).toFixed(1))) : 0;
  const diskTotalGb = Number((maxdisk / 1024 ** 3).toFixed(2)) || server.diskTotalGb;
  const diskUsedGb = diskBytes > 0 ? Number((diskBytes / 1024 ** 3).toFixed(2)) : server.diskUsedGb;
  const diskPct = diskTotalGb > 0 ? Math.min(100, Math.round((diskUsedGb / diskTotalGb) * 100)) : 0;
  const uptimeSeconds = Number(d.uptime || 0);
  const netInTotalGb = Number((netin / 1024 ** 3).toFixed(2));
  const netOutTotalGb = Number((netout / 1024 ** 3).toFixed(2));
  const liveStatus = String(d.status || server.status || "unknown");

  server.cpuUsagePct = cpuPct;
  server.ramUsedGb = ramUsedGb;
  if (diskUsedGb > 0) server.diskUsedGb = diskUsedGb;
  if (uptimeSeconds > 0) server.uptimeSeconds = uptimeSeconds;
  server.telemetryLive = true;

  return {
    ok: true,
    serverId: server.id,
    ts: nowMs,
    label: formatTelemetryLabel(nowMs, "hour"),
    status: liveStatus,
    cpuPct,
    ramUsedGb,
    ramTotalGb,
    ramPct,
    diskUsedGb,
    diskTotalGb,
    diskPct,
    netInMbps,
    netOutMbps,
    netInTotalGb,
    netOutTotalGb,
    diskReadMBps,
    diskWriteMBps,
    uptimeSeconds,
    agentOnline: Boolean(agentOnline),
    telemetryLive: true,
    ipv4: server.ipv4,
    provisioningState: server.provisioningState,
    provisioningProgressPct: server.provisioningProgressPct,
    provisioningMessage: server.provisioningMessage,
    provisioningLogs: server.provisioningLogs,
    sampledAt: nowIso,
  };
}

export interface VmNetworkTuneResult {
  ok: boolean;
  statusCode?: number;
  serverId: string;
  vmid: number;
  hostname: string;
  appliedConfigChanges: string[];
  guestAgentOnline: boolean;
  sshHealed: boolean;
  lowLatencyApplied: boolean;
  detail: string;
  error?: string;
}

/**
 * Applies Proxmox API + live guest-agent tuning to a single VM:
 * - enables QEMU Guest Agent + fstrim_cloned_disks
 * - preserves existing MAC & bridge while adding mtu=1380 if missing
 * - attaches local:snippets/sparrowx-ssh.yaml vendor snippet if available
 * - sets balloon=0 for dedicated VDS / bare-metal tiers
 * - regenerates Cloud-Init drive
 * - runs 00-sparrowx-ssh.conf repair & TCP BBR/FQ tuning when Guest Agent is online
 */
export async function tuneProxmoxVmAndNetwork(
  serverId: string,
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<VmNetworkTuneResult> {
  hydrateServerStoreFromDisk();
  const server = serverStore.get(serverId);
  if (!server) {
    return {
      ok: false,
      statusCode: 404,
      serverId,
      vmid: 0,
      hostname: "",
      appliedConfigChanges: [],
      guestAgentOnline: false,
      sshHealed: false,
      lowLatencyApplied: false,
      detail: "Server instance not found.",
      error: "Server instance not found.",
    };
  }
  if (actor && !actor.isAdmin) {
    const actorEmail = (actor.email || "").trim().toLowerCase();
    const ownerEmail = (server.ownerEmail || "").trim().toLowerCase();
    if (!actorEmail || !ownerEmail || ownerEmail !== actorEmail) {
      return {
        ok: false,
        statusCode: 403,
        serverId,
        vmid: server.vmid,
        hostname: server.hostname,
        appliedConfigChanges: [],
        guestAgentOnline: false,
        sshHealed: false,
        lowLatencyApplied: false,
        detail: "Forbidden: server belongs to another account.",
        error: "Forbidden: server belongs to another account.",
      };
    }
  }
  if (!getProxmoxConfigStatus().configured) {
    return {
      ok: false,
      statusCode: 503,
      serverId,
      vmid: server.vmid,
      hostname: server.hostname,
      appliedConfigChanges: [],
      guestAgentOnline: false,
      sshHealed: false,
      lowLatencyApplied: false,
      detail: "Proxmox API credentials are not configured.",
      error: "Proxmox API credentials are not configured.",
    };
  }

  const realNode = resolveRealProxmoxNode(server.node);
  const encNode = encodeURIComponent(realNode);
  const encVmid = encodeURIComponent(String(server.vmid));
  const vmMtu = resolveVmMtu();
  const appliedConfigChanges: string[] = [];

  const [cfgRes, snippetsRes] = await Promise.all([
    callProxmoxApi("GET", `/nodes/${encNode}/qemu/${encVmid}/config`),
    callProxmoxApi("GET", `/nodes/${encNode}/storage/local/content?content=snippets`).catch(() => ({
      ok: false,
      data: undefined,
    })),
  ]);
  const cfgObj =
    cfgRes.ok && cfgRes.data && typeof cfgRes.data === "object"
      ? (cfgRes.data as Record<string, unknown>)
      : {};
  const patch: Record<string, string | number> = {};

  if (String(cfgObj.agent || "") !== "enabled=1,fstrim_cloned_disks=1") {
    patch.agent = "enabled=1,fstrim_cloned_disks=1";
    appliedConfigChanges.push("agent=enabled=1,fstrim_cloned_disks=1");
  }

  const rawNet0 = typeof cfgObj.net0 === "string" ? cfgObj.net0.trim() : "";
  if (rawNet0) {
    let nextNet0 = rawNet0;
    if (!/\bmtu=\d+/i.test(nextNet0)) {
      nextNet0 = `${nextNet0},mtu=${vmMtu}`;
    }
    if (process.env.PROXMOX_VM_FIREWALL !== "1" && /\bfirewall=1\b/i.test(nextNet0)) {
      nextNet0 = nextNet0.replace(/\bfirewall=1\b/i, "firewall=0");
    }
    if (nextNet0 !== rawNet0) {
      patch.net0 = nextNet0;
      appliedConfigChanges.push(`net0(mtu=${vmMtu})`);
    }
  }

  if (snippetsRes.ok && Array.isArray(snippetsRes.data)) {
    const preferredSnippet =
      process.env.PROXMOX_CLOUDINIT_VENDOR_SNIPPET?.trim() || "local:snippets/sparrowx-ssh.yaml";
    const found = (snippetsRes.data as Array<Record<string, unknown>>).find(
      (item) => String(item?.volid || "").trim() === preferredSnippet,
    );
    if (found?.volid) {
      const existingCi = String(cfgObj.cicustom || "");
      const parts = existingCi
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p && !p.startsWith("vendor="));
      const desiredCi = [...parts, `vendor=${String(found.volid).trim()}`].join(",");
      if (desiredCi !== existingCi) {
        patch.cicustom = desiredCi;
        appliedConfigChanges.push(`cicustom(${preferredSnippet})`);
      }
    }
  }

  const isDedicated =
    server.category === "vds" ||
    server.category === "dedicated" ||
    server.category === "bare-metal";
  if (isDedicated && Number(cfgObj.balloon) !== 0) {
    patch.balloon = 0;
    appliedConfigChanges.push("balloon=0");
  }

  if (Object.keys(patch).length > 0) {
    const putRes = await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/config`, patch);
    if (!putRes.ok) {
      return {
        ok: false,
        statusCode: 502,
        serverId,
        vmid: server.vmid,
        hostname: server.hostname,
        appliedConfigChanges: [],
        guestAgentOnline: false,
        sshHealed: false,
        lowLatencyApplied: false,
        detail: putRes.error || "Failed to update Proxmox VM config.",
        error: putRes.error || "Failed to update Proxmox VM config.",
      };
    }
    await callProxmoxApi("PUT", `/nodes/${encNode}/qemu/${encVmid}/cloudinit`).catch(() => {});
  }

  clearGuestAgentNegativeCache(realNode, server.vmid);
  const agentOnline = await pingProxmoxGuestAgent(realNode, server.vmid, { force: true }).catch(
    () => false,
  );
  let sshHealed = false;
  let lowLatencyApplied = false;
  const isWinOs = isWindowsInfraServer(server);

  if (agentOnline && !isWinOs) {
    const sshRes = await healVmSshViaGuestAgent(realNode, server.vmid, {
      rootPassword: server.initialRootPassword,
      tunnelPrivateIp: server.tunnelPrivateIp,
      cidrPrefix: 24,
      gateway: server.tunnelGateway,
      mtu: vmMtu,
    }).catch(() => ({ ok: false, detail: "SSH heal failed" }));
    sshHealed = sshRes.ok;

    const llRes = await applyProxmoxVmLowLatencyProfile(realNode, server.vmid).catch(() => ({
      ok: false,
      detail: "Low-latency tune failed",
    }));
    lowLatencyApplied = llRes.ok;
  }

  invalidateVmRealMetadataCache(realNode, server.vmid);
  invalidateInfraListCache();
  const detailParts: string[] = [];
  if (appliedConfigChanges.length > 0) detailParts.push(`config: ${appliedConfigChanges.join(", ")}`);
  else detailParts.push("config already optimal");
  if (agentOnline) {
    if (sshHealed) detailParts.push("SSH healed (00-sparrowx-ssh.conf)");
    if (lowLatencyApplied) detailParts.push("BBR/FQ low-latency active");
  } else {
    detailParts.push("guest agent offline (run scripts/proxmox-host-setup.sh --bake-templates)");
  }

  return {
    ok: true,
    serverId: server.id,
    vmid: server.vmid,
    hostname: server.hostname,
    appliedConfigChanges,
    guestAgentOnline: agentOnline,
    sshHealed,
    lowLatencyApplied,
    detail: detailParts.join(" · "),
  };
}

export async function tuneFleetProxmoxNetwork(
  actor?: { email?: string | undefined; isAdmin?: boolean },
): Promise<{
  ok: boolean;
  statusCode?: number;
  total: number;
  tuned: number;
  failed: number;
  results: VmNetworkTuneResult[];
  error?: string;
}> {
  if (!actor?.isAdmin) {
    return {
      ok: false,
      statusCode: 403,
      total: 0,
      tuned: 0,
      failed: 0,
      results: [],
      error: "Admin privileges required for fleet network tuning.",
    };
  }
  const { servers } = await listManagedInfraServers({ bypassCache: true });
  const results: VmNetworkTuneResult[] = [];
  let tuned = 0;
  let failed = 0;
  const targets = servers.filter((s) => s.vmid > 0 && s.subscriptionStatus !== "terminated");
  for (let i = 0; i < targets.length; i += 3) {
    const batch = targets.slice(i, i + 3);
    const settled = await Promise.all(
      batch.map((srv) => tuneProxmoxVmAndNetwork(srv.id, { email: actor.email, isAdmin: true })),
    );
    for (const r of settled) {
      results.push(r);
      if (r.ok) tuned += 1;
      else failed += 1;
    }
  }
  return {
    ok: failed === 0,
    total: targets.length,
    tuned,
    failed,
    results,
  };
}
