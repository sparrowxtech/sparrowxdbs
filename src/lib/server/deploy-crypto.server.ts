import crypto from "node:crypto";
import { z } from "zod";

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

let ephemeralKey: Buffer | null = null;

function resolveCandidateEncryptionKeys(): Buffer[] {
  const rawCandidates = [
    process.env.SPARROWX_ENCRYPTION_KEY?.trim(),
    process.env.ENCRYPTION_KEY?.trim(),
    process.env.SPARROWX_JWT_SECRET?.trim(),
    process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY?.trim(),
    process.env.SESSION_SECRET?.trim(),
  ].filter((v): v is string => Boolean(v));

  if (rawCandidates.length === 0) {
    if (!ephemeralKey) {
      ephemeralKey = crypto.randomBytes(32);
    }
    return [ephemeralKey];
  }

  const seen = new Set<string>();
  const keys: Buffer[] = [];
  for (const raw of rawCandidates) {
    if (seen.has(raw)) continue;
    seen.add(raw);
    keys.push(crypto.createHash("sha256").update(raw, "utf8").digest());
  }
  return keys;
}

function resolveEncryptionKey(): Buffer {
  return resolveCandidateEncryptionKeys()[0]!;
}

/**
 * Encrypts a plaintext secret using AES-256-GCM with a random 12-byte IV.
 * Output format: `v1:<ivHex>:<authTagHex>:<cipherHex>`
 */
export function encryptSecret(plaintext: string): string {
  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts a `v1:<ivHex>:<authTagHex>:<cipherHex>` AES-256-GCM ciphertext.
 */
export function decryptSecret(encoded: string): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format.");
  }
  const [, ivHex, tagHex, cipherHex] = parts as [string, string, string, string];
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(cipherHex, "hex");
  if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Corrupted secret envelope.");
  }
  const candidateKeys = resolveCandidateEncryptionKeys();
  let lastError: unknown;
  for (const key of candidateKeys) {
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, {
        authTagLength: AUTH_TAG_LENGTH,
      });
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Failed to decrypt secret.");
}

/**
 * Redacts all known secret values from build/runtime log lines before storage or SSE streaming.
 */
export function redactSecretsFromLog(line: string, secretValues: string[]): string {
  let out = line;
  for (const secret of secretValues) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  // Redact embedded credentials in URLs (https://user:token@github.com)
  out = out.replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, "$1$2:[REDACTED]@");
  // Redact raw GitHub personal/OAuth access tokens even if not explicitly passed in secretValues
  out = out.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED]");
  return out;
}

export const MASKED_ENV_VALUE = "••••••••••••";

/**
 * Returns a consistent masked placeholder for stored environment variable values.
 */
export function maskEnvValue(value: string): string {
  return value.length > 0 ? MASKED_ENV_VALUE : "";
}

export interface ParsedDotEnvEntry {
  key: string;
  value: string;
  target: "Production" | "Preview" | "Development";
}

export interface ParsedDotEnvResult {
  entries: ParsedDotEnvEntry[];
  skipped: Array<{ line: number; key?: string; reason: string }>;
}

/**
 * Safely parses `.env` bulk text into validated environment variable entries.
 * - Ignores blank lines and `#` comments
 * - Supports optional `export ` prefix, single/double quotes, and unquoted inline `#` comments
 * - Rejects malformed keys and restricted system keys (`BLOCKED_DEPLOY_ENV_KEYS`)
 * - Deduplicates repeated keys (last occurrence wins)
 */
export function parseDotEnvBulk(
  raw: string,
  target: "Production" | "Preview" | "Development" = "Production",
): ParsedDotEnvResult {
  const skipped: ParsedDotEnvResult["skipped"] = [];
  const byKey = new Map<string, ParsedDotEnvEntry>();
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let line = (lines[i] ?? "").trim();
    if (!line || line.startsWith("#")) continue;

    if (/^export\s+/.test(line)) {
      line = line.replace(/^export\s+/, "").trim();
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) {
      skipped.push({ line: lineNum, reason: "Missing '=' separator" });
      continue;
    }

    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();

    if (!SAFE_ENV_KEY_RE.test(key)) {
      skipped.push({ line: lineNum, key, reason: "Invalid environment variable key" });
      continue;
    }
    if (BLOCKED_DEPLOY_ENV_KEYS.test(key)) {
      skipped.push({ line: lineNum, key, reason: "Restricted system environment variable key" });
      continue;
    }

    if (value.startsWith('"')) {
      const closing = findClosingDoubleQuote(value);
      if (closing !== -1) {
        value = value
          .slice(1, closing)
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      } else {
        value = value.slice(1);
      }
    } else if (value.startsWith("'")) {
      const closing = value.indexOf("'", 1);
      value = closing !== -1 ? value.slice(1, closing) : value.slice(1);
    } else {
      const hashIdx = value.search(/\s+#/);
      if (hashIdx !== -1) {
        value = value.slice(0, hashIdx).trimEnd();
      }
    }

    if (value.length > 16_384) {
      skipped.push({ line: lineNum, key, reason: "Value exceeds 16KB limit" });
      continue;
    }

    byKey.set(key, { key, value, target });
  }

  return {
    entries: Array.from(byKey.values()),
    skipped,
  };
}

function findClosingDoubleQuote(raw: string): number {
  let escaped = false;
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') return i;
  }
  return -1;
}

/**
 * Strictly verifies GitHub's `X-Hub-Signature-256` HMAC-SHA256 webhook signature.
 */
export function verifyGithubWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith("sha256=")) return false;
  const providedHex = trimmed.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;

  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  const a = Buffer.from(providedHex.toLowerCase(), "hex");
  const b = Buffer.from(expectedHex.toLowerCase(), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ============================================================================
// STRICT ZOD VALIDATION SCHEMAS (Zero Shell Injection)
// ============================================================================

const SAFE_SHELL_FREE_CMD_RE = /^[a-zA-Z0-9._:/@\-=+\s]*$/;
const SAFE_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,120}$/;
const SAFE_ROOT_DIR_RE = /^\.?\/?[a-zA-Z0-9._/-]{0,120}$/;
export const SAFE_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

export const BLOCKED_DEPLOY_ENV_KEYS =
  /^(PATH|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|BASH_ENV|ENV|SHELL|GIT_.*|NPM_CONFIG_.*|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|POSTGRES_.*|PG.*|PVE_.*|PTERO_.*|RAZORPAY_.*|GOOGLE_.*|SPARROWX_.*|JWT_SECRET|SESSION_SECRET|SUPABASE_.*)$/i;

export const DEPLOY_FRAMEWORKS = [
  "nextjs",
  "vite",
  "tanstack",
  "node",
  "python",
  "static",
  "docker",
] as const;

export const DEPLOY_TIERS = {
  starter: {
    id: "starter",
    label: "Starter",
    vcpu: 1,
    ramMb: 1024,
    bandwidthMbps: 100,
    monthlyTransferGb: 100,
    priceInr: 0,
    badge: "Free Tier (Up to 3 Projects)",
  },
  growth: {
    id: "growth",
    label: "Growth",
    vcpu: 2,
    ramMb: 4096,
    bandwidthMbps: 200,
    monthlyTransferGb: 500,
    priceInr: 799,
    badge: "Production Apps",
  },
  scale: {
    id: "scale",
    label: "Scale",
    vcpu: 4,
    ramMb: 8192,
    bandwidthMbps: 300,
    monthlyTransferGb: 2000,
    priceInr: 1999,
    badge: "High Throughput",
  },
} as const;

export type DeployTierId = keyof typeof DEPLOY_TIERS;

export const envVarInputSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "Key is required")
    .max(128)
    .regex(SAFE_ENV_KEY_RE, "Key must be valid UPPER_SNAKE_CASE identifier")
    .refine((k) => !BLOCKED_DEPLOY_ENV_KEYS.test(k), "Restricted system environment variable key"),
  value: z.string().max(16_384),
  target: z.enum(["Production", "Preview", "Development"]).default("Production"),
});

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Project name must be at least 2 characters")
    .max(64)
    .regex(/^[a-zA-Z0-9 ._-]+$/, "Project name contains invalid characters")
    .optional(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,31}$/, "Subdomain slug must be lowercase alphanumeric and hyphens")
    .optional(),
  repoUrl: z
    .string()
    .trim()
    .url("Must be a valid HTTPS Git repository URL")
    .refine((u) => {
      try {
        const parsed = new URL(u);
        if (parsed.protocol !== "https:") return false;
        if (parsed.username || parsed.password) return false;
        const h = parsed.hostname.toLowerCase();
        if (
          !h ||
          !h.includes(".") ||
          h === "localhost" ||
          h.endsWith(".local") ||
          h.endsWith(".internal") ||
          h.endsWith(".lan") ||
          /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?f[cd]|\[?fe80)/i.test(h)
        ) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    }, "Only public HTTPS Git repositories without credentials or private hosts are allowed"),
  branch: z
    .string()
    .trim()
    .regex(SAFE_BRANCH_RE, "Invalid git branch name")
    .refine((b) => !b.startsWith("-") && !b.includes(".."), "Unsafe git branch name")
    .default("main"),
  framework: z.enum(DEPLOY_FRAMEWORKS).default("nextjs"),
  buildMethod: z.enum(["railpack", "dockerfile"]).default("railpack"),
  buildCommand: z
    .string()
    .trim()
    .max(200)
    .refine(
      (c) => SAFE_SHELL_FREE_CMD_RE.test(c),
      "Build command contains disallowed shell metacharacters",
    )
    .default(""),
  startCommand: z
    .string()
    .trim()
    .max(200)
    .refine(
      (c) => SAFE_SHELL_FREE_CMD_RE.test(c),
      "Start command contains disallowed shell metacharacters",
    )
    .default(""),
  outputDir: z
    .string()
    .trim()
    .max(120)
    .refine((d) => !d.includes(".."), "Output directory cannot traverse parent directories")
    .default("dist"),
  rootDir: z
    .string()
    .trim()
    .regex(SAFE_ROOT_DIR_RE, "Invalid root directory")
    .refine((d) => !d.includes(".."), "Root directory cannot traverse parent directories")
    .default("./"),
  port: z.coerce.number().int().min(80).max(65535).default(3000),
  healthcheckPath: z.string().trim().startsWith("/").max(120).default("/"),
  region: z.enum(["Mumbai IN-1", "Chennai IN-2", "Singapore SG-1"]).default("Mumbai IN-1"),
  tier: z.enum(["starter", "growth", "scale"]).default("starter"),
  attachManagedPostgres: z.boolean().default(false),
  autoDeploy: z.boolean().default(true),
  envVars: z.array(envVarInputSchema).max(64).default([]),
});

export const updateProjectSettingsSchema = z.object({
  branch: z
    .string()
    .trim()
    .regex(SAFE_BRANCH_RE)
    .refine((b) => !b.startsWith("-") && !b.includes(".."))
    .optional(),
  rootDir: z
    .string()
    .trim()
    .regex(SAFE_ROOT_DIR_RE)
    .refine((d) => !d.includes(".."))
    .optional(),
  buildMethod: z.enum(["railpack", "dockerfile"]).optional(),
  buildCommand: z
    .string()
    .trim()
    .max(200)
    .refine((c) => SAFE_SHELL_FREE_CMD_RE.test(c))
    .optional(),
  startCommand: z
    .string()
    .trim()
    .max(200)
    .refine((c) => SAFE_SHELL_FREE_CMD_RE.test(c))
    .optional(),
  outputDir: z
    .string()
    .trim()
    .max(120)
    .refine((d) => !d.includes(".."))
    .optional(),
  port: z.coerce.number().int().min(80).max(65535).optional(),
  healthcheckPath: z.string().trim().startsWith("/").max(120).optional(),
  autoDeploy: z.boolean().optional(),
  tier: z.enum(["starter", "growth", "scale"]).optional(),
});

export const attachDomainSchema = z.object({
  projectId: z.string().trim().min(1),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .transform((d) => d.replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .refine((d) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d), {
      message: "Enter a valid domain name (e.g. app.yourdomain.in)",
    }),
});
