import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

async function requireAdmin(request: Request) {
  const { extractClientIp, hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
  const ip = extractClientIp(request);
  const rate = await checkRedisRateLimit(`admin-ptero-sec:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, code: "RATE_LIMITED", error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
        },
      ),
    };
  }
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");

  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);
  if (!isAdminKey && !claims) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Authentication required." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  if (!isAdmin) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Forbidden: Master Administrator privileges required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true as const, actor: claims?.email || "master-admin-key" };
}

const PolicyUpdateSchema = z.object({
  action: z.literal("update_policy"),
  enabled: z.boolean().optional(),
  scanIntervalMinutes: z.coerce.number().int().min(1).max(60).optional(),
  enforcementMode: z.enum(["audit_only", "auto_suspend", "auto_ban", "auto_purge"]).optional(),
  cpuAbuseThresholdPct: z.coerce.number().int().min(50).max(100).optional(),
  cpuAbuseStrikes: z.coerce.number().int().min(1).max(20).optional(),
  diskAbuseThresholdPct: z.coerce.number().int().min(70).max(100).optional(),
  blockDisallowedEggs: z.boolean().optional(),
  detectMinerSignatures: z.boolean().optional(),
  detectGhostRunners: z.boolean().optional(),
  autoPurgeGhostRunners: z.boolean().optional(),
  antiAltAutoBan: z.boolean().optional(),
  blockDisposableEmails: z.boolean().optional(),
  blockDeviceFingerprintAlts: z.boolean().optional(),
  minDiscordAccountAgeDays: z.coerce.number().int().min(0).max(365).optional(),
  maxFreePerSubnet: z.coerce.number().int().min(1).max(50).optional(),
  blockVpnProxy: z.boolean().optional(),
  blockMultiAccountIp: z.boolean().optional(),
  maxFreePerIp: z.coerce.number().int().min(1).max(10).optional(),
  whitelistedServerIds: z.array(z.coerce.number().int().positive()).optional(),
});

const ScanNowSchema = z.object({
  action: z.literal("scan_now"),
  dryRun: z.boolean().default(false),
});

const BanSchema = z.object({
  action: z.literal("ban_client"),
  clientId: z.string().uuid().optional(),
  email: z.string().trim().email().optional(),
  reason: z.string().trim().min(3).max(240),
  suspendAllServers: z.boolean().default(true),
});

const UnbanSchema = z.object({
  action: z.literal("unban_client"),
  clientId: z.string().uuid(),
  unsuspendServers: z.boolean().default(true),
});

const ServerModerationSchema = z.object({
  action: z.literal("moderate_server"),
  pteroServerId: z.coerce.number().int().positive(),
  operation: z.enum(["suspend", "unsuspend", "purge"]),
  serverIdent: z.string().trim().max(32).optional(),
  reason: z.string().trim().max(240).optional(),
  banOwner: z.boolean().default(false),
});

const SecurityActionSchema = z.discriminatedUnion("action", [
  PolicyUpdateSchema,
  ScanNowSchema,
  BanSchema,
  UnbanSchema,
  ServerModerationSchema,
]);

export const Route = createFileRoute("/api/admin/ptero-security")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const sec = await import("@/services/game/server/ptero-security-auditor.server");
        const { integrations } = await import("@/services/platform/server/config.server");
        const [policy, logs, bannedClients, unbannedHistory] = await Promise.all([
          sec.getPteroSecurityPolicy(),
          sec.listPteroSecurityAuditLogs(120),
          sec.listBannedClients(),
          sec.listUnbannedHistory(60),
        ]);
        return Response.json(
          {
            ok: true,
            policy,
            logs,
            bannedClients,
            unbannedHistory,
            panelConfigured: integrations().pterodactyl,
            clientApiConfigured: integrations().pteroLiveUsage,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const raw = await request.json().catch(() => null);
        const parsed = SecurityActionSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid security request." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const sec = await import("@/services/game/server/ptero-security-auditor.server");
        const ptero = await import("@/services/game/server/ptero.server");
        try {
          const d = parsed.data;
          if (d.action === "update_policy") {
            const { action: _a, ...rawPatch } = d;
            const patch = Object.fromEntries(
              Object.entries(rawPatch).filter(([, v]) => v !== undefined),
            );
            const policy = await sec.updatePteroSecurityPolicy(patch);
            return Response.json({ ok: true, policy }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "scan_now") {
            const summary = await sec.runPteroSecurityAuditScan({
              dryRun: d.dryRun,
              ignoreDisabled: true,
            });
            const logs = await sec.listPteroSecurityAuditLogs(120);
            return Response.json({ ...summary, logs }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "ban_client") {
            if (!d.clientId && !d.email) {
              return Response.json(
                { ok: false, error: "Provide a client ID or email address to ban." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const res = await sec.banClientAccount({
              clientId: d.clientId,
              email: d.email,
              reason: d.reason,
              suspendAllServers: d.suspendAllServers,
              actor: auth.actor,
            });
            const [bannedClients, logs] = await Promise.all([
              sec.listBannedClients(),
              sec.listPteroSecurityAuditLogs(120),
            ]);
            const targetEmail =
              d.email || bannedClients.find((c) => c.id === res.clientId)?.email || null;
            if (targetEmail) {
              const eng = await import("@/services/billing/server/paymenter-engine.server");
              await eng.setMemberStatus(targetEmail, "banned", d.reason).catch(() => {});
            }
            return Response.json({ ...res, bannedClients, logs }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "unban_client") {
            const res = await sec.unbanClientAccount({
              clientId: d.clientId,
              unsuspendServers: d.unsuspendServers,
              actor: auth.actor,
            });
            const [bannedClients, unbannedHistory, logs] = await Promise.all([
              sec.listBannedClients(),
              sec.listUnbannedHistory(60),
              sec.listPteroSecurityAuditLogs(120),
            ]);
            const unbannedEmail =
              unbannedHistory.find((u) => u.clientId === d.clientId)?.email || null;
            if (unbannedEmail) {
              const eng = await import("@/services/billing/server/paymenter-engine.server");
              await eng.setMemberStatus(unbannedEmail, "active").catch(() => {});
            }
            return Response.json(
              { ...res, bannedClients, unbannedHistory, logs },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
          if (d.action === "moderate_server") {
            if (d.operation === "purge") {
              const res = await sec.purgeSuspiciousServer({
                pteroServerId: d.pteroServerId,
                serverIdent: d.serverIdent ?? null,
                ruleCode: "MANUAL_PURGE",
                reason: d.reason || "Purged by Master Admin",
                actor: auth.actor,
                banOwner: d.banOwner,
              });
              const [logs, bannedClients] = await Promise.all([
                sec.listPteroSecurityAuditLogs(120),
                sec.listBannedClients(),
              ]);
              return Response.json(
                { ...res, pteroServerId: d.pteroServerId, operation: d.operation, logs, bannedClients },
                { headers: { "Cache-Control": "no-store" } },
              );
            }
            if (d.operation === "suspend") await ptero.suspendServer(d.pteroServerId);
            else await ptero.unsuspendServer(d.pteroServerId);
            return Response.json(
              { ok: true, pteroServerId: d.pteroServerId, operation: d.operation },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
          return Response.json({ ok: false, error: "Unsupported action." }, { status: 400 });
        } catch (err) {
          return Response.json(
            { ok: false, error: sec.sanitizeSecurityError(err, "Security operation failed.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
