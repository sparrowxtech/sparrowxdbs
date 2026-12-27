/**
 * Client-safe sanitizer for public UI error messages.
 * Preserves user-actionable messages (validation, rate-limits, insufficient balance, refunds)
 * while stripping raw backend/upstream errors, HTTP status dumps, CLI commands, and env var names.
 */

const INTERNAL_ERROR_PATTERN =
  /(?:pterodactyl(?:\s+panel)?\s*(?:\[?\d{3}\]?|request\s+failed|is\s+temporarily)|proxmox(?:\s+ve)?\s*(?:\[?\d{3}\]?|request\s+failed|api)|http\s*(?:401|403|500|502|503|504)|\[(?:401|403|500|502|503|504)\]|sudo\s+sparrowx-|\/etc\/sparrowx|\.env(?:\.local)?\b|RAZORPAY_KEY_|PTERO_APPLICATION_API_KEY|PTERO_URL|PTERO_CLIENT_API_KEY|PTERO_SSO_SECRET|PROXMOX_TOKEN|PROXMOX_API_URL|POSTGRES_PASSWORD|DATABASE_URL|SPARROWX_UPI_|SQLITE_|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EACCES|ENOENT|fetch failed|Unexpected token|JSON\.parse|SyntaxError|TypeError|stack\s*trace)/i;

export function sanitizePublicUiError(
  err: unknown,
  fallback = "Something went wrong. Please try again or contact support.",
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";

  const stripped = raw
    .replace(/^[A-Z0-9_]+:\s*/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!stripped) return fallback;

  // Unwrap validation detail from upstream 422 responses without exposing vendor/status prefix
  const validationMatch = stripped.match(/^Pterodactyl\s+Panel\s*\[422\]:\s*(.+)$/i);
  if (validationMatch?.[1]) {
    const detail = validationMatch[1].trim();
    if (detail && !INTERNAL_ERROR_PATTERN.test(detail)) {
      return detail;
    }
  }

  if (INTERNAL_ERROR_PATTERN.test(stripped)) {
    return fallback;
  }

  return stripped
    .replace(/\bPterodactyl\s+Panel\b/gi, "Game Control Panel")
    .replace(/\bPterodactyl\b/gi, "Game Control Panel")
    .replace(/\bProxmox\s+VE\b/gi, "Cloud Platform")
    .replace(/\bProxmox\b/gi, "Cloud Platform")
    .replace(/\bOVHcloud\b/gi, "SparrowX Cloud")
    .replace(/\bOVH\b/gi, "SparrowX Cloud")
    .replace(/\bRazorpay\b/gi, "SparrowX Pay");
}
