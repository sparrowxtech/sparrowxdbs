/**
 * Legacy password digest helpers (used only for verifying pre-scrypt `spx_digest$` hashes
 * during server-side login migration).
 *
 * Security invariants:
 * - NEVER accepts a submitted `spx_digest$...` string directly (no Pass-the-Hash).
 * - NEVER matches plaintext password === storedPassword.
 * - NEVER accepts placeholder `"spx_digest"` / `"sparrowx"` / `"admin"` backdoors.
 * - All new server-side password storage uses per-password salted scrypt in `crypto.server.ts`.
 */

function constantTimeStrEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function hashSecretPassword(password: string): string {
  if (!password) return "";
  const salted = `sparrowx_zero_trust_salt_v1::${password}`;
  let h1 = 0xdeadbeef ^ salted.length;
  let h2 = 0x41c6ce57 ^ salted.length;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const digest =
    (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  return `spx_digest$${digest}`;
}

/**
 * Verifies a plaintext candidate password against a legacy `spx_digest$<16hex>` hash.
 * Rejects pass-the-hash attempts and malformed/placeholder stored values.
 */
export function verifyPasswordMatch(inputPassword: string, storedPassword: string): boolean {
  if (!inputPassword || !storedPassword) return false;
  const cleanStored = storedPassword.trim();
  // Reject non-legacy hashes, placeholders, and pass-the-hash submissions
  if (!/^spx_digest\$[0-9a-f]{16}$/i.test(cleanStored)) return false;
  if (inputPassword.startsWith("spx_digest$") || inputPassword.startsWith("scrypt$")) return false;

  const hashedInput = hashSecretPassword(inputPassword);
  const hashedCleanInput = hashSecretPassword(inputPassword.trim());

  return (
    constantTimeStrEqual(cleanStored.toLowerCase(), hashedInput.toLowerCase()) ||
    constantTimeStrEqual(cleanStored.toLowerCase(), hashedCleanInput.toLowerCase())
  );
}
