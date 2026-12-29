import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "@/services/platform/server/crypto.server";

export type GatewayKeyScope = "read" | "write";

export interface StoredGatewayApiKey {
  id: string;
  ownerEmail: string;
  tenantId: string | null;
  dbName: string;
  label: string;
  prefix: string;
  keyHash: string;
  scopes: GatewayKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  requestCount: number;
}

export interface PublicGatewayApiKey {
  id: string;
  dbName: string;
  label: string;
  prefix: string;
  scopes: GatewayKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  requestCount: number;
}

interface GatewayKeyDisk {
  keys: StoredGatewayApiKey[];
}

let keyMutex: Promise<void> = Promise.resolve();
async function withKeyLock<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  const prev = keyMutex;
  keyMutex = prev.then(() => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function getStorePath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "gateway-api-keys.json");
}

function readDisk(): GatewayKeyDisk {
  const fp = getStorePath();
  try {
    if (!fs.existsSync(fp)) return { keys: [] };
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<GatewayKeyDisk>;
    return { keys: Array.isArray(parsed.keys) ? parsed.keys : [] };
  } catch {
    return { keys: [] };
  }
}

function writeDisk(data: GatewayKeyDisk): void {
  const fp = getStorePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, fp);
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function toPublicKey(k: StoredGatewayApiKey): PublicGatewayApiKey {
  return {
    id: k.id,
    dbName: k.dbName,
    label: k.label,
    prefix: k.prefix,
    scopes: k.scopes,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
    requestCount: k.requestCount,
  };
}

export async function createGatewayApiKey(input: {
  ownerEmail: string;
  tenantId: string | null;
  dbName: string;
  label?: string | undefined;
  scopes?: GatewayKeyScope[] | undefined;
}): Promise<{ key: PublicGatewayApiKey; rawSecret: string }> {
  const cleanEmail = input.ownerEmail.trim().toLowerCase();
  const cleanDb = input.dbName.trim();
  const scopes: GatewayKeyScope[] =
    input.scopes && input.scopes.length > 0
      ? Array.from(new Set(input.scopes.filter((s) => s === "read" || s === "write")))
      : ["read", "write"];

  const secretBody = crypto.randomBytes(24).toString("hex");
  const rawSecret = `spx_gw_${secretBody}`;
  const prefix = rawSecret.slice(0, 15);
  const keyHash = sha256Hex(rawSecret);

  const stored: StoredGatewayApiKey = {
    id: `gwk_${crypto.randomBytes(6).toString("hex")}`,
    ownerEmail: cleanEmail,
    tenantId: input.tenantId,
    dbName: cleanDb,
    label: (input.label || "Default API Key").trim().slice(0, 64),
    prefix,
    keyHash,
    scopes,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
    requestCount: 0,
  };

  await withKeyLock(async () => {
    const disk = readDisk();
    const ownActive = disk.keys.filter((k) => k.ownerEmail === cleanEmail && !k.revokedAt);
    if (ownActive.length >= 20) {
      throw new Error("Maximum 20 active Gateway API keys per account. Revoke an unused key first.");
    }
    disk.keys.unshift(stored);
    writeDisk(disk);
  });

  return { key: toPublicKey(stored), rawSecret };
}

export function listGatewayApiKeysForOwner(
  ownerEmail: string,
  isAdmin = false,
): PublicGatewayApiKey[] {
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const disk = readDisk();
  return disk.keys
    .filter((k) => !k.revokedAt && (isAdmin || k.ownerEmail === cleanEmail))
    .map(toPublicKey);
}

export async function revokeGatewayApiKey(
  id: string,
  ownerEmail: string,
  isAdmin = false,
): Promise<boolean> {
  const cleanEmail = ownerEmail.trim().toLowerCase();
  return withKeyLock(async () => {
    const disk = readDisk();
    const target = disk.keys.find((k) => k.id === id && !k.revokedAt);
    if (!target) return false;
    if (!isAdmin && target.ownerEmail !== cleanEmail) {
      throw new Error("Forbidden: API key belongs to another account.");
    }
    target.revokedAt = new Date().toISOString();
    writeDisk(disk);
    return true;
  });
}

export async function authenticateGatewayApiKey(
  rawKey: string | null | undefined,
): Promise<StoredGatewayApiKey | null> {
  const cleaned = String(rawKey || "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (!cleaned.startsWith("spx_gw_") || cleaned.length < 24) return null;
  const incomingHash = sha256Hex(cleaned);
  const disk = readDisk();
  const match = disk.keys.find(
    (k) => !k.revokedAt && timingSafeEqual(incomingHash, k.keyHash),
  );
  if (!match) return null;

  void withKeyLock(async () => {
    const fresh = readDisk();
    const row = fresh.keys.find((k) => k.id === match.id && !k.revokedAt);
    if (row) {
      row.lastUsedAt = new Date().toISOString();
      row.requestCount = (row.requestCount || 0) + 1;
      writeDisk(fresh);
    }
  }).catch(() => {});

  return match;
}

export function clearGatewayKeysForTests(): void {
  const fp = getStorePath();
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
}
