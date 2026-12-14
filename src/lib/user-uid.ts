/**
 * SparrowX 5-Digit Numeric User UID Utility (10000 - 99999)
 * ---------------------------------------------------------
 * Assigns every SparrowX account a clean, deterministic 5-digit numeric UID
 * across Master SSO, PostgreSQL (`app_users` & `clients`), Wallet API,
 * all product dashboards, and the SSH `sparrowx-coins` CLI.
 */

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * Deterministically derives a 5-digit numeric UID (`10000`–`99999`) from an email
 * or account identifier using portable 32-bit FNV-1a hashing.
 */
export function deriveFiveDigitUid(seed: string): string {
  const normalized = seed.trim().toLowerCase();
  if (!normalized) return "10000";

  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  const num = 10000 + (hash % 90000);
  return String(num);
}

/**
 * Extracts a valid 5-digit numeric UID from user input (e.g. "48291", "#48291", "UID #48291").
 */
export function normalizeFiveDigitUid(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .trim()
    .replace(/^uid\s*[:#-]?\s*/i, "")
    .replace(/^#/, "")
    .trim();
  return /^\d{5}$/.test(cleaned) ? cleaned : null;
}

/**
 * Allocates a collision-free 5-digit UID starting from `deriveFiveDigitUid(email)`
 * and linearly probing within `10000`–`99999` if the candidate is already taken.
 */
export function allocateUniqueFiveDigitUid(email: string, takenUids: Set<string>): string {
  const base = Number(deriveFiveDigitUid(email));
  for (let offset = 0; offset < 90000; offset++) {
    const candidate = String(10000 + ((base - 10000 + offset) % 90000));
    if (!takenUids.has(candidate)) {
      return candidate;
    }
  }
  return String(base);
}

/**
 * Formats a 5-digit UID for display across dashboards and profile badges.
 */
export function formatUserUid(uid: string | null | undefined): string {
  const normalized = normalizeFiveDigitUid(uid);
  return normalized ? `UID #${normalized}` : "UID #-----";
}
