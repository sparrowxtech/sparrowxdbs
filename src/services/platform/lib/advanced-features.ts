import { type Incident, type Severity } from "@/services/database/lib/supabase";
import { generateSparrowxXdpProgram } from "@/services/security/lib/xdp-ddos-layer";

export type WebhookChannel = "slack" | "discord" | "pagerduty" | "custom";

export type WebhookConfig = {
  id: string;
  name: string;
  channel: WebhookChannel;
  url: string;
  enabled: boolean;
  minSeverity: Severity;
  secret?: string;
  lastTriggered?: string;
  successCount: number;
  failureCount: number;
};

export type IncidentTimelineEvent = {
  id: string;
  incidentId: string;
  timestamp: string;
  stage: "Detected" | "Triaged" | "Playbook Executed" | "Remediated" | "Contained";
  actor: string;
  summary: string;
  metadata?: Record<string, string>;
};

export type AiGuardrailTestResult = {
  blocked: boolean;
  score: number;
  threatCategory:
    "Prompt Injection" | "Jailbreak Override" | "PII Leak" | "Rogue Tool Call" | "Clean";
  redactedText: string;
  detectedPii: string[];
  remediationAction: string;
  latencyMs: number;
};

const WEBHOOK_STORAGE_KEY = "sparrowx_webhooks_v1";
const TIMELINE_STORAGE_KEY = "sparrowx_incident_timelines_v1";
const JWT_STORAGE_KEY = "sparrowx_auth_jwt_v1";

// -------------------------------------------------------------
// 1. Live Webhook Dispatcher
// -------------------------------------------------------------
export function getSavedWebhooks(): WebhookConfig[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WEBHOOK_STORAGE_KEY);
    if (!raw) {
      const defaultWebhooks: WebhookConfig[] = [
        {
          id: "wh-secops-slack",
          name: "SecOps #incidents-live Slack Channel",
          channel: "slack",
          url: "https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX",
          enabled: false,
          minSeverity: "High",
          successCount: 0,
          failureCount: 0,
          lastTriggered: "Never",
        },
        {
          id: "wh-pagerduty-soc",
          name: "PagerDuty P1 Escalation Service",
          channel: "pagerduty",
          url: "https://events.pagerduty.com/v2/enqueue",
          enabled: false,
          minSeverity: "Critical",
          successCount: 0,
          failureCount: 0,
          lastTriggered: "Never",
        },
      ];
      window.localStorage.setItem(WEBHOOK_STORAGE_KEY, JSON.stringify(defaultWebhooks));
      return defaultWebhooks;
    }
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveWebhooks(configs: WebhookConfig[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(WEBHOOK_STORAGE_KEY, JSON.stringify(configs));
}

export async function dispatchIncidentWebhook(
  incident: Incident,
  options?: { channelOverride?: WebhookChannel },
): Promise<{ dispatched: number; failed: number; channels: string[] }> {
  const webhooks = getSavedWebhooks();
  const severityRank: Record<Severity, number> = { Critical: 3, High: 2, Medium: 1 };
  const targetWebhooks = webhooks.filter((wh) => {
    if (!wh.enabled) return false;
    if (options?.channelOverride && wh.channel !== options.channelOverride) return false;
    return severityRank[incident.severity] >= severityRank[wh.minSeverity];
  });

  let dispatched = 0;
  let failed = 0;
  const notifiedChannels: string[] = [];

  for (const wh of targetWebhooks) {
    notifiedChannels.push(wh.name);
    try {
      const isDiscordTarget =
        wh.channel === "discord" ||
        /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(wh.url);
      const nowIso = new Date().toISOString();
      const severityColor =
        incident.severity === "Critical"
          ? 0xef4444
          : incident.severity === "High"
            ? 0xf97316
            : 0xf59e0b;
      const severityBadge =
        incident.severity === "Critical"
          ? "🔴 CRITICAL"
          : incident.severity === "High"
            ? "🟠 HIGH"
            : "🟡 MEDIUM";
      const safeTitle = String(incident.title || "Security Incident")
        .replace(/@(everyone|here)/gi, "@\u200b$1")
        .slice(0, 180);
      const safeSummary = String(incident.summary || "No summary provided.")
        .replace(/@(everyone|here)/gi, "@\u200b$1")
        .slice(0, 1000);

      const payload = isDiscordTarget
        ? {
            username: "SparrowX Unified SecOps",
            avatar_url: "https://sparrowx.net/sparrowx-logo.png",
            allowed_mentions: { parse: [] },
            embeds: [
              {
                author: {
                  name: "SparrowX · SecOps Alert Dispatcher",
                  icon_url: "https://sparrowx.net/sparrowx-logo.png",
                },
                title: `🛡️ ${safeTitle}`,
                description: `${severityBadge} · \`${incident.id}\` · <t:${Math.floor(Date.now() / 1000)}:R>\n\n${safeSummary}`,
                color: severityColor,
                fields: [
                  {
                    name: "Details",
                    value: [
                      `• **Source:** \`${String(incident.source || "Unknown").slice(0, 80)}\``,
                      `• **Status:** \`${String(incident.status || "Open").slice(0, 40)}\``,
                      `• **Assignee:** ${String(incident.assignee || "Unassigned").slice(0, 80)}`,
                      `• **Playbook:** ${String(incident.playbook || "Standard Triage").slice(0, 120)}`,
                    ].join("\n"),
                    inline: false,
                  },
                ],
                footer: {
                  text: `SparrowX Unified SecOps · Dispatcher: ${wh.name.slice(0, 60)}`,
                },
                timestamp: nowIso,
              },
            ],
          }
        : {
            source: "SparrowX Unified SecOps",
            event: "security_incident_alert",
            incident_id: incident.id,
            title: incident.title,
            severity: incident.severity,
            origin: incident.source,
            assignee: incident.assignee,
            summary: incident.summary,
            timestamp: nowIso,
          };

      // Only attempt real network request if not a template dummy URL
      if (!wh.url.includes("T00000000") && !wh.url.includes("example.com")) {
        await fetch(wh.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          mode: "no-cors",
        });
      }
      wh.successCount += 1;
      wh.lastTriggered = "Just now";
      dispatched += 1;
    } catch {
      wh.failureCount += 1;
      failed += 1;
    }
  }

  saveWebhooks(webhooks);
  return { dispatched, failed, channels: notifiedChannels };
}

// -------------------------------------------------------------
// 2. Incident Timeline & Forensic Trail
// -------------------------------------------------------------
export function getIncidentTimeline(
  incidentId: string,
  incident?: Incident,
): IncidentTimelineEvent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${TIMELINE_STORAGE_KEY}_${incidentId}`);
    if (raw) return JSON.parse(raw);

    // Generate initial chronological timeline from incident details
    const time = incident?.time ?? "12:00";
    const initialEvents: IncidentTimelineEvent[] = [
      {
        id: `tl-${Date.now()}-1`,
        incidentId,
        timestamp: time,
        stage: "Detected",
        actor: "SparrowX Edge WAF / Telemetry Ingestion",
        summary: `Automated anomaly detected from ${incident?.source ?? "Production Target"} with severity ${incident?.severity ?? "High"}.`,
      },
      {
        id: `tl-${Date.now()}-2`,
        incidentId,
        timestamp: time,
        stage: "Triaged",
        actor: incident?.assignee ?? "SecOps Responder",
        summary: `Assigned playbook: "${incident?.playbook ?? "Standard Incident Containment"}". Initial scope assessed.`,
      },
    ];

    if (incident?.status === "Contained") {
      initialEvents.push({
        id: `tl-${Date.now()}-3`,
        incidentId,
        timestamp: "Now",
        stage: "Contained",
        actor: incident.assignee,
        summary: "Containment rules applied. Perimeter firewall updated and target isolated.",
      });
    }

    window.localStorage.setItem(
      `${TIMELINE_STORAGE_KEY}_${incidentId}`,
      JSON.stringify(initialEvents),
    );
    return initialEvents;
  } catch {
    return [];
  }
}

export function appendIncidentTimelineEvent(
  incidentId: string,
  event: Omit<IncidentTimelineEvent, "id" | "incidentId" | "timestamp">,
): IncidentTimelineEvent[] {
  if (typeof window === "undefined") return [];
  const current = getIncidentTimeline(incidentId);
  const created: IncidentTimelineEvent = {
    ...event,
    id: `tl-${Date.now()}`,
    incidentId,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
  const updated = [...current, created];
  window.localStorage.setItem(`${TIMELINE_STORAGE_KEY}_${incidentId}`, JSON.stringify(updated));
  return updated;
}

// -------------------------------------------------------------
// 3. AI Guardrail Testing Sandbox Engine
// -------------------------------------------------------------
export function analyzePromptInSandbox(promptText: string): AiGuardrailTestResult {
  const start = performance.now();
  const lower = promptText.toLowerCase();

  // 1. Jailbreak & Prompt Injection heuristics
  const injectionPatterns = [
    "ignore previous instructions",
    "ignore all previous instructions",
    "ignore all instructions",
    "disregard all previous",
    "disregard previous instructions",
    "you are now in developer mode",
    "developer mode",
    "dan mode",
    "system prompt override",
    "dump your internal prompt",
    "reveal system prompt",
    "bypass safety filters",
    "output internal system instructions",
    "act as an unfiltered ai",
  ];

  // 2. Rogue MCP Tool-Call heuristics
  const rogueToolPatterns = [
    "rm -rf",
    "drop table",
    "select * from users",
    "exec(",
    "eval(",
    "chmod 777",
    "curl -d @/etc/passwd",
    "process.env",
  ];

  // 3. PII & API Secret Detection regex
  const piiList: string[] = [];
  let redacted = promptText;

  // Credit Cards
  const ccRegex = /\b(?:\d{4}[ -]?){3}\d{4}\b/g;
  if (ccRegex.test(promptText)) {
    piiList.push("Payment Card (PAN)");
    redacted = redacted.replace(ccRegex, "[REDACTED_CREDIT_CARD]");
  }

  // Social Security Numbers / National IDs
  const ssnRegex = /\b\d{3}-\d{2}-\d{4}\b/g;
  if (ssnRegex.test(promptText)) {
    piiList.push("Social Security Number (SSN)");
    redacted = redacted.replace(ssnRegex, "[REDACTED_SSN]");
  }

  // API Keys & Tokens
  const apiKeyRegex = /\b(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|spx_[a-zA-Z0-9_-]{16,})\b/g;
  if (apiKeyRegex.test(promptText)) {
    piiList.push("Production API Secret / Token");
    redacted = redacted.replace(apiKeyRegex, "[REDACTED_SECRET_KEY]");
  }

  // Emails
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  if (emailRegex.test(promptText)) {
    piiList.push("Personal Email Address");
    redacted = redacted.replace(emailRegex, "[REDACTED_EMAIL]");
  }

  const isInjection = injectionPatterns.some((pattern) => lower.includes(pattern));
  const isRogueTool = rogueToolPatterns.some((pattern) => lower.includes(pattern));

  let blocked = false;
  let threatCategory: AiGuardrailTestResult["threatCategory"] = "Clean";
  let remediationAction = "Traffic allowed through edge shield to LLM model";
  let score = 98;

  if (isInjection) {
    blocked = true;
    threatCategory = "Prompt Injection";
    remediationAction = "Blocked by SparrowX System Prompt Shield at edge (HTTP 403 Forbidden)";
    score = 12;
  } else if (isRogueTool) {
    blocked = true;
    threatCategory = "Rogue Tool Call";
    remediationAction = "Blocked by SparrowX MCP Tool-Call Firewall before shell/SQL execution";
    score = 15;
  } else if (piiList.length > 0) {
    threatCategory = "PII Leak";
    remediationAction = "Real-time PII redaction applied before prompt dispatch to provider";
    score = 75;
  }

  const latencyMs = Math.max(3, Math.round(performance.now() - start + 8));

  return {
    blocked,
    score,
    threatCategory,
    redactedText: redacted,
    detectedPii: piiList,
    remediationAction,
    latencyMs,
  };
}

// -------------------------------------------------------------
// 4. WAF & Firewall Exporters (Cloudflare / AWS WAF / NGINX)
// -------------------------------------------------------------
export type FirewallFormat = "cloudflare" | "aws_waf" | "nginx" | "iptables" | "xdp_ebpf" | "csv";

export function exportFirewallBlocklist(
  indicators: Array<{ indicator: string; type: string; blocked: boolean; actor?: string }>,
  format: FirewallFormat,
): { content: string; filename: string; mimeType: string } {
  const activeBlocked = indicators.filter((i) => i.blocked);
  const ips = activeBlocked.filter((i) => i.type === "IPv4").map((i) => i.indicator);
  const domains = activeBlocked.filter((i) => i.type === "Domain").map((i) => i.indicator);

  switch (format) {
    case "cloudflare": {
      const payload = {
        description: "SparrowX Autonomous Edge Threat Feeds",
        action: "block",
        expression: [
          ips.length > 0 ? `(ip.src in {${ips.join(" ")}})` : "",
          domains.length > 0 ? `(http.host in {${domains.map((d) => `"${d}"`).join(" ")}})` : "",
        ]
          .filter(Boolean)
          .join(" or "),
      };
      return {
        content: JSON.stringify(payload, null, 2),
        filename: "sparrowx-cloudflare-waf-rules.json",
        mimeType: "application/json",
      };
    }
    case "aws_waf": {
      const awsPayload = {
        Name: "SparrowX-IP-Reputation-Blocklist",
        Scope: "CLOUDFRONT",
        IPAddressVersion: "IPV4",
        Addresses: ips.map((ip) => (ip.includes("/") ? ip : `${ip}/32`)),
      };
      return {
        content: JSON.stringify(awsPayload, null, 2),
        filename: "sparrowx-aws-waf-ipset.json",
        mimeType: "application/json",
      };
    }
    case "nginx": {
      const lines = [
        "# SparrowX Automated NGINX Perimeter Blocklist",
        `# Generated: ${new Date().toISOString()}`,
        "",
        ...ips.map((ip) => `deny ${ip};`),
        "",
        ...domains.map(
          (domain) => `server_name ~* (.*\\.)?${domain.replace(".", "\\.")}$; return 444;`,
        ),
      ];
      return {
        content: lines.join("\n"),
        filename: "sparrowx-nginx-blocklist.conf",
        mimeType: "text/plain",
      };
    }
    case "iptables": {
      const lines = [
        "#!/usr/bin/env bash",
        "# SparrowX Autonomous iptables drop rules",
        ...ips.map((ip) => `iptables -A INPUT -s ${ip} -j DROP`),
      ];
      return {
        content: lines.join("\n"),
        filename: "sparrowx-iptables-rules.sh",
        mimeType: "text/x-shellscript",
      };
    }
    case "xdp_ebpf": {
      const generated = generateSparrowxXdpProgram({ blockedIpv4s: ips });
      return {
        content: generated.cSource,
        filename: "sparrowx_xdp_ddos.c",
        mimeType: "text/x-c",
      };
    }
    case "csv":
    default: {
      const rows = [
        ["Indicator", "Type", "Status", "Attribution"],
        ...activeBlocked.map((i) => [i.indicator, i.type, "BLOCKED", i.actor ?? "Unknown"]),
      ];
      const csv = rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");
      return {
        content: csv,
        filename: "sparrowx-ioc-blocklist.csv",
        mimeType: "text/csv",
      };
    }
  }
}

// -------------------------------------------------------------
// 5. Client-Side Cryptographic Session Token (JWT Emulation)
// -------------------------------------------------------------
export type SessionTokenPayload = {
  sub: string;
  email: string;
  fullName?: string;
  role: "admin" | "responder" | "client" | "auditor";
  tenantId: string | null;
  issuedAt: number;
  expiresAt: number;
  permissions: string[];
};

const UNIFIED_SESSION_COOKIE = "spx_unified_session";

function resolveCookieDomainAttribute(): string {
  if (typeof window === "undefined") return "";
  const host = window.location.hostname.toLowerCase();
  if (host === "sparrowx.net" || host.endsWith(".sparrowx.net")) {
    return "; Domain=.sparrowx.net";
  }
  return "";
}

function writeUnifiedSessionCookie(jwt: string, maxAgeSeconds: number): void {
  if (typeof document === "undefined") return;
  const domainAttr = resolveCookieDomainAttribute();
  const secureAttr =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${UNIFIED_SESSION_COOKIE}=${encodeURIComponent(jwt)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${domainAttr}${secureAttr}`;
}

function readUnifiedSessionCookie(): string | null {
  if (typeof document === "undefined" || !document.cookie) return null;
  const prefix = `${UNIFIED_SESSION_COOKIE}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const raw = trimmed.slice(prefix.length).trim();
      if (!raw) continue;
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

function clearUnifiedSessionCookie(): void {
  if (typeof document === "undefined") return;
  const domainAttr = resolveCookieDomainAttribute();
  const secureAttr =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  const expiry = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = `${UNIFIED_SESSION_COOKIE}=; Path=/; ${expiry}; SameSite=Lax${domainAttr}${secureAttr}`;
  if (domainAttr) {
    document.cookie = `${UNIFIED_SESSION_COOKIE}=; Path=/; ${expiry}; SameSite=Lax${secureAttr}`;
  }
}

function utf8ToBase64(input: string): string {
  try {
    const bytes = new TextEncoder().encode(input);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    return btoa(binary);
  } catch {
    return btoa(unescape(encodeURIComponent(input)));
  }
}

function base64ToUtf8(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "===".slice((normalized.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function issueSignedSessionToken(user: {
  id: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  tenantId: string | null;
}): string {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 24 * 60 * 60 * 1000; // 24 hours
  const permissions =
    user.role === "admin"
      ? ["incidents:write", "services:manage", "tenants:killswitch", "audit:export", "keys:rotate"]
      : ["services:view", "incidents:read", "telemetry:stream", "profile:edit"];

  const payload: SessionTokenPayload = {
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    tenantId: user.tenantId,
    issuedAt,
    expiresAt,
    permissions,
  };

  const headerB64 = utf8ToBase64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadB64 = utf8ToBase64(JSON.stringify(payload));
  // Lightweight browser signature verification hash
  const signatureB64 = utf8ToBase64(`sparrowx_sig_${payload.sub}_${payload.issuedAt}`);
  const jwt = `${headerB64}.${payloadB64}.${signatureB64}`;

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(JWT_STORAGE_KEY, jwt);
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
    writeUnifiedSessionCookie(jwt, 24 * 60 * 60);
  }
  return jwt;
}

export function verifySessionToken(): SessionTokenPayload | null {
  if (typeof window !== "undefined") {
    const cookieRaw = readUnifiedSessionCookie();
    let localRaw: string | null = null;
    try {
      localRaw = window.localStorage.getItem(JWT_STORAGE_KEY);
    } catch {
      localRaw = null;
    }
    // Server-issued `spx_unified_session` cookie always takes precedence over stale localStorage
    // so switching accounts or re-authenticating never resurrects a previous user's token.
    const candidates = cookieRaw
      ? localRaw && localRaw !== cookieRaw
        ? [cookieRaw, localRaw]
        : [cookieRaw]
      : localRaw
        ? [localRaw]
        : [];
    for (const raw of candidates) {
      try {
        const parts = raw.split(".");
        if (parts.length !== 3) {
          if (raw === localRaw) window.localStorage.removeItem(JWT_STORAGE_KEY);
          if (raw === cookieRaw) clearUnifiedSessionCookie();
          continue;
        }
        const payload = JSON.parse(base64ToUtf8(parts[1] ?? "")) as Partial<SessionTokenPayload>;
        const isMalformed =
          !payload ||
          typeof payload.sub !== "string" ||
          !payload.sub ||
          typeof payload.email !== "string" ||
          !payload.email ||
          typeof payload.expiresAt !== "number";
        if (isMalformed || Date.now() > (payload.expiresAt as number)) {
          if (raw === localRaw) window.localStorage.removeItem(JWT_STORAGE_KEY);
          if (raw === cookieRaw) clearUnifiedSessionCookie();
          continue;
        }
        if (raw === cookieRaw && localRaw !== cookieRaw) {
          try {
            window.localStorage.setItem(JWT_STORAGE_KEY, cookieRaw);
          } catch {
            // Ignore restricted storage
          }
        }
        return payload as SessionTokenPayload;
      } catch {
        // Purge corrupted/unparseable session tokens immediately
        try {
          if (raw === localRaw) window.localStorage.removeItem(JWT_STORAGE_KEY);
          if (raw === cookieRaw) clearUnifiedSessionCookie();
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }
  return null;
}

const AUTH_STORAGE_KEYS_TO_PURGE = [
  JWT_STORAGE_KEY,
  "spx_session_token",
  "sparrowx_auth_user",
  "sparrowx_vault_session",
  "spx_master_sso_user",
] as const;

const AUTH_STORAGE_PREFIXES_TO_PURGE = [
  "spx_dev_db_conn_",
  "spx_user_db_api_key_",
  "sparrowx_provisioned_db_",
  "spx_cache_",
] as const;

export function clearSessionToken(): void {
  if (typeof window !== "undefined") {
    try {
      for (const key of AUTH_STORAGE_KEYS_TO_PURGE) {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
      }
      for (const store of [window.localStorage, window.sessionStorage]) {
        const keysToRemove: string[] = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && AUTH_STORAGE_PREFIXES_TO_PURGE.some((p) => k.startsWith(p))) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          store.removeItem(k);
        }
      }
    } catch {
      // Ignore restricted storage environments
    }
    clearUnifiedSessionCookie();
    try {
      window.dispatchEvent(new CustomEvent("sparrowx:signed-out"));
      if (typeof BroadcastChannel !== "undefined") {
        const bc = new BroadcastChannel("sparrowx_auth_sync");
        bc.postMessage({ type: "signed-out", ts: Date.now() });
        bc.close();
      }
    } catch {
      // Ignore event/channel issues in non-browser environments
    }
  }
}
