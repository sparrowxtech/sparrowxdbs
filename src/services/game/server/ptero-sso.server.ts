import { createHmac, timingSafeEqual } from "node:crypto";
import { env, panelUrl } from "@/services/platform/server/config.server";
import { randomToken } from "@/services/platform/server/crypto.server";
import {
  assertValidPteroIntId,
  resolveSafePanelOrigin,
  sanitizePteroNextPath,
} from "@/services/security/server/tenant-security.server";

export const PTERO_SSO_TOKEN_TTL_SECONDS = 45;
const PTERO_SSO_MAX_TOKEN_TTL_SECONDS = 60;

export type PteroSsoPayload = {
  uid: number;
  email: string;
  username: string;
  next: string;
  iat: number;
  exp: number;
  nonce: string;
};

export function pteroSsoSecret(): string | null {
  const configured = env("PTERO_SSO_SECRET");
  return configured && configured.length >= 16 ? configured : null;
}

function resolveSigningSecret(secretOverride?: string): string {
  const secret = secretOverride ?? pteroSsoSecret();
  if (!secret || secret.length < 16) {
    throw new Error("Game Panel SSO signing key is not configured.");
  }
  return secret;
}

export function createPteroSsoToken(
  input: {
    userId: number;
    email: string;
    username: string;
    nextPath?: string | null;
    allowAdminPath?: boolean;
  },
  secretOverride?: string,
): string {
  const secret = resolveSigningSecret(secretOverride);
  const uid = assertValidPteroIntId(input.userId, "pteroUserId");
  const email = input.email.trim().toLowerCase();
  const username = input.username.trim();
  if (!email || !username) {
    throw new Error("Valid user email and username are required for SSO.");
  }
  const now = Math.floor(Date.now() / 1000);
  const payload: PteroSsoPayload = {
    uid,
    email,
    username,
    next: sanitizePteroNextPath(input.nextPath, { allowAdmin: Boolean(input.allowAdminPath) }),
    iat: now,
    exp: now + PTERO_SSO_TOKEN_TTL_SECONDS,
    nonce: randomToken(16),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyPteroSsoToken(
  token: string,
  secretOverride?: string,
  options?: { allowAdminPath?: boolean },
): PteroSsoPayload | null {
  let secret: string;
  try {
    secret = resolveSigningSecret(secretOverride);
  } catch {
    return null;
  }
  if (typeof token !== "string" || token.length > 2048) return null;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || token.indexOf(".", dotIdx + 1) !== -1) return null;
  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = createHmac("sha256", secret).update(encoded).digest("base64url");
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<PteroSsoPayload>;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof parsed.uid !== "number" ||
      !Number.isSafeInteger(parsed.uid) ||
      parsed.uid <= 0 ||
      typeof parsed.email !== "string" ||
      !parsed.email.trim() ||
      typeof parsed.username !== "string" ||
      !parsed.username.trim() ||
      typeof parsed.exp !== "number" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.nonce !== "string" ||
      parsed.nonce.length < 16 ||
      parsed.exp <= now ||
      parsed.iat > now + 15 ||
      parsed.exp - parsed.iat > PTERO_SSO_MAX_TOKEN_TTL_SECONDS ||
      parsed.exp <= parsed.iat
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      email: parsed.email.trim().toLowerCase(),
      username: parsed.username.trim(),
      next: sanitizePteroNextPath(parsed.next, { allowAdmin: Boolean(options?.allowAdminPath) }),
      iat: parsed.iat,
      exp: parsed.exp,
      nonce: parsed.nonce,
    };
  } catch {
    return null;
  }
}

/**
 * Builds a validated SSO redirect URL strictly anchored to an allowlisted SparrowX Panel origin.
 * Throws if `baseOverride` / `panelUrl()` is not an allowed first-party panel origin.
 */
export function buildPteroSsoRedirectUrl(token: string, baseOverride?: string): string {
  const safeBase = resolveSafePanelOrigin(baseOverride ?? panelUrl());
  if (!safeBase) {
    throw new Error("Game Panel origin is not allowlisted.");
  }
  return `${safeBase}/sparrowx-sso.php?token=${encodeURIComponent(token)}`;
}

type ProbeCacheEntry = { ok: boolean; checkedAt: number };
const probeCache = new Map<string, ProbeCacheEntry>();
const PROBE_OK_TTL_MS = 45_000;
const PROBE_FAIL_TTL_MS = 10_000;

export function resetPteroSsoProbeCacheForTests(): void {
  probeCache.clear();
}

async function probeSsoEndpoint(
  probeUrl: string,
  hostHeader?: string,
): Promise<boolean> {
  try {
    const res = await fetch(probeUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(hostHeader ? { Host: hostHeader } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.includes("application/json")) return false;
    const json = (await res.json()) as { ok?: boolean; sso?: string; configured?: boolean };
    return json?.ok === true && json?.sso === "sparrowx" && json?.configured === true;
  } catch {
    return false;
  }
}

export async function isPteroSsoReady(baseOverride?: string): Promise<boolean> {
  if (!pteroSsoSecret()) return false;
  const safeBase = resolveSafePanelOrigin(baseOverride ?? panelUrl());
  if (!safeBase) return false;

  const cached = probeCache.get(safeBase);
  if (cached) {
    const ttl = cached.ok ? PROBE_OK_TTL_MS : PROBE_FAIL_TTL_MS;
    if (Date.now() - cached.checkedAt < ttl) {
      return cached.ok;
    }
  }

  // 1. Try public allowlisted panel URL first
  let ready = await probeSsoEndpoint(`${safeBase}/sparrowx-sso.php?health=1`);

  // 2. Fallback for Docker hairpin NAT (container -> sparrowx-nginx or host gateway)
  if (!ready) {
    const panelHost = new URL(safeBase).host;
    const rawPort = env("PTERO_PORT") || "8090";
    const pteroPort = /^\d{2,5}$/.test(rawPort) ? rawPort : "8090";
    for (const [internalUrl, hdr] of [
      ["http://sparrowx-nginx/sparrowx-sso.php?health=1", panelHost],
      [`http://host.docker.internal:${pteroPort}/sparrowx-sso.php?health=1`, panelHost],
      [`http://127.0.0.1:${pteroPort}/sparrowx-sso.php?health=1`, panelHost],
    ] as const) {
      if (await probeSsoEndpoint(internalUrl, hdr)) {
        ready = true;
        break;
      }
    }
  }

  probeCache.set(safeBase, { ok: ready, checkedAt: Date.now() });
  return ready;
}
