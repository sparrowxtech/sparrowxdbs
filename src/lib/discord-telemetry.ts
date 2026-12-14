export type ClientTelemetryCategory =
  | "emergency"
  | "security"
  | "error"
  | "system"
  | "auth"
  | "form"
  | "account"
  | "billing"
  | "audit";

export type ClientTelemetrySeverity = "critical" | "high" | "medium" | "info";

export interface ClientDiscordEvent {
  category: ClientTelemetryCategory;
  severity?: ClientTelemetrySeverity | undefined;
  title: string;
  description?: string | undefined;
  service?: string | undefined;
  fields?: Record<string, unknown> | undefined;
  location?: string | undefined;
  whyShown?: string | undefined;
  meaning?: string | undefined;
  howToFix?: string | undefined;
  errorCode?: string | undefined;
  stackTrace?: string | undefined;
  dedupeKey?: string | undefined;
}

const CLIENT_ERROR_COOLDOWN_MS = 5 * 60_000;
const CLIENT_DEFAULT_COOLDOWN_MS = 30_000;
const clientRecentMap = new Map<string, number>();

const CLIENT_BENIGN_ERROR_RE =
  /ResizeObserver loop|Script error\.?$|AbortError|The operation was aborted|The user aborted a request|(?:chrome|moz|safari-web)-extension:\/\//i;

/**
 * Dispatches structured events, forms, auth activity, errors, and security alerts
 * through SparrowX's server-side `/api/telemetry/discord` proxy so the webhook URL
 * is never exposed in client-side JavaScript.
 */
export async function emitDiscordTelemetry(
  event: ClientDiscordEvent,
): Promise<{ ok: boolean; ticketId?: string | undefined }> {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return { ok: false };
  }

  if (
    (event.category === "error" || event.category === "system") &&
    CLIENT_BENIGN_ERROR_RE.test(
      `${event.title || ""}\n${event.description || ""}\n${event.stackTrace || ""}`,
    )
  ) {
    return { ok: true };
  }

  // Per-tab burst protection so repeated React re-renders or polling loops never flood the proxy
  if (event.category === "error" || event.category === "system" || event.category === "security") {
    const sig = `${event.category}:${event.service || ""}:${event.dedupeKey || event.title}`.slice(
      0,
      200,
    );
    const now = Date.now();
    const cooldown =
      event.category === "error" || event.category === "system"
        ? CLIENT_ERROR_COOLDOWN_MS
        : CLIENT_DEFAULT_COOLDOWN_MS;
    const prev = clientRecentMap.get(sig);
    if (prev && now - prev < cooldown) {
      return { ok: true };
    }
    clientRecentMap.set(sig, now);
  }

  try {
    const res = await fetch("/api/telemetry/discord", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        ...event,
        url: window.location.href,
      }),
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { ok?: boolean; ticketId?: string };
    return { ok: Boolean(data.ok), ticketId: data.ticketId };
  } catch {
    return { ok: false };
  }
}
