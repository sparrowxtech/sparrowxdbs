import nodeCrypto from "node:crypto";
import { sessionSecret } from "@/services/platform/server/config.server";

/**
 * Cryptographic per-password salted scrypt KDF (`scrypt$N$r$p$saltHex$keyHex`).
 * Used for all newly created and migrated server-side password hashes.
 */
export function hashPasswordScrypt(password: string): string {
  if (typeof password !== "string" || password.length === 0 || password.length > 256) {
    throw new Error("Password must be between 1 and 256 characters.");
  }
  const salt = nodeCrypto.randomBytes(16);
  const N = 16384;
  const r = 8;
  const p = 1;
  const key = nodeCrypto.scryptSync(password, salt, 32, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${key.toString("hex")}`;
}

export function isScryptHash(stored: string): boolean {
  return /^scrypt\$\d+\$\d+\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/i.test(stored.trim());
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  if (!password || password.length > 256 || !isScryptHash(stored)) return false;
  const parts = stored.trim().split("$");
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const expectedHex = parts[5];
  if (
    !saltHex ||
    !expectedHex ||
    !Number.isFinite(N) ||
    N < 1024 ||
    N > 65536 ||
    !Number.isFinite(r) ||
    r < 1 ||
    r > 16 ||
    !Number.isFinite(p) ||
    p < 1 ||
    p > 4
  ) {
    return false;
  }
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(expectedHex, "hex");
    const actual = nodeCrypto.scryptSync(password, salt, expected.length, { N, r, p });
    return actual.length === expected.length && nodeCrypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function aesKey(): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`${sessionSecret()}:ptero-password:v1`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toB64 = (buf: Uint8Array) => btoa(String.fromCharCode(...buf));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encryptText(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(), enc.encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toB64(out);
}

export async function decryptText(stored: string): Promise<string> {
  const buf = fromB64(stored);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, await aesKey(), buf.slice(12));
  return dec.decode(pt);
}

export function randomToken(bytes = 24): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Strong panel password: 20 chars mixing upper, lower, digits and symbols. */
export function generatePassword(length = 20): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "!@#$%^&*-_+="];
  const all = sets.join("");
  const rnd = crypto.getRandomValues(new Uint32Array(length));
  const chars = Array.from(rnd, (n, i) => {
    const s = sets[i];
    return s && i < sets.length ? (s[n % s.length] ?? all[0]!) : (all[n % all.length] ?? all[0]!);
  });
  // shuffle
  const sh = crypto.getRandomValues(new Uint32Array(length));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = (sh[i] ?? 0) % (i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}

export async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
  return Array.from(sig, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a: string, b: string): boolean {
  // Compare fixed-length SHA-256 digests so secret length is never leaked by early return
  const hashA = nodeCrypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = nodeCrypto.createHash("sha256").update(b, "utf8").digest();
  return nodeCrypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

/** Pterodactyl usernames: lowercase letters, digits, dot, dash, underscore; must start & end alphanumeric. */
export function sanitizeUsername(name: string, seed: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[^a-z0-9]+$/, "")
    .slice(0, 18);
  const cleanSeed = seed
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(-4);
  const suffix = cleanSeed.length >= 2 ? cleanSeed : randomToken(2);
  return `${base || "player"}_${suffix}`;
}
