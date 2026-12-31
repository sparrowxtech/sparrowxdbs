import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

async function requireAdmin(request: Request) {
  const { extractClientIp, hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");

  const ip = extractClientIp(request);
  const ipRate = await checkRedisRateLimit(`admin-free:ip:${ip}`, 45, 60_000);
  if (!ipRate.allowed) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, code: "RATE_LIMITED", error: `Rate limit exceeded. Retry in ${ipRate.retryAfterSec}s.` },
        { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
      ),
    };
  }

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

const ConfigPatchSchema = z.object({
  action: z.literal("update_config"),
  enabled: z.boolean().optional(),
  batchLabel: z.string().trim().min(1).max(60).optional(),
  globalSlotCap: z.coerce.number().int().min(0).max(5000).optional(),
  renewalDays: z.coerce.number().int().min(1).max(90).optional(),
  graceDeleteDays: z.coerce.number().int().min(1).max(60).optional(),
  idleSleepMinutes: z.coerce.number().int().min(5).max(240).optional(),
  loginInactivityHours: z.coerce.number().int().min(1).max(168).optional(),
  inactivityDeleteDays: z.coerce.number().int().min(1).max(30).optional(),
  autoHibernateEmpty: z.boolean().optional(),
  hibernateAllServers: z.boolean().optional(),
  requireVerifiedEmail: z.boolean().optional(),
  requireDiscordOauth: z.boolean().optional(),
  requireDiscordGuild: z.boolean().optional(),
  discordLeaveGraceHours: z.coerce.number().int().min(1).max(168).optional(),
  discordGuildId: z.string().trim().max(64).optional(),
  discordInviteUrl: z.string().trim().max(240).optional(),
  motdBranding: z.string().trim().max(120).optional(),
  upgradeBannerText: z.string().trim().max(320).optional(),
});

const NodeUpsertSchema = z.object({
  action: z.literal("upsert_node"),
  pteroNodeId: z.coerce.number().int().positive(),
  pteroLocationId: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(100),
  fqdn: z.string().trim().max(200).default(""),
  publicAlias: z.string().trim().max(200).default(""),
  enabled: z.boolean().default(true),
  maxSlots: z.coerce.number().int().min(0).max(2000).default(60),
  priority: z.coerce.number().int().min(1).max(1000).default(10),
});

const PlanUpsertSchema = z.object({
  action: z.literal("upsert_plan"),
  id: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(80),
  enabled: z.boolean().default(true),
  ramMb: z.coerce.number().int().min(128).max(8192),
  cpuPercent: z.coerce.number().int().min(25).max(400),
  diskMb: z.coerce.number().int().min(512).max(51200),
  databasesLimit: z.coerce.number().int().min(0).max(10).default(0),
  backupsLimit: z.coerce.number().int().min(0).max(10).default(0),
  allocationsLimit: z.coerce.number().int().min(1).max(5).default(1),
  ioWeight: z.coerce.number().int().min(10).max(1000).default(100),
  slotCap: z.coerce.number().int().min(0).max(2000),
  allowedEggs: z
    .array(
      z.object({
        nestId: z.coerce.number().int().positive(),
        eggId: z.coerce.number().int().positive(),
        label: z.string().trim().min(1).max(100),
      }),
    )
    .default([]),
  startupEnv: z.record(z.string(), z.string()).default({}),
  sortOrder: z.coerce.number().int().min(0).max(100).default(0),
});

const ServerActionSchema = z.object({
  action: z.literal("server_action"),
  subscriptionId: z.string().uuid(),
  serverAction: z.enum(["renew", "suspend", "unsuspend", "delete"]),
});

const CleanupSchema = z.object({ action: z.literal("run_cleanup") });

const AdminFreeActionSchema = z.discriminatedUnion("action", [
  ConfigPatchSchema,
  NodeUpsertSchema,
  PlanUpsertSchema,
  ServerActionSchema,
  CleanupSchema,
]);

export const Route = createFileRoute("/api/admin/free-hosting")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const {
          adminListFreeServers,
          getFreeHostingConfig,
          listFreeHostingNodes,
          listFreeHostingPlans,
        } = await import("@/services/game/server/free-hosting.server");
        const { freePanelUrl, integrations } = await import("@/services/platform/server/config.server");
        const ptero = await import("@/services/game/server/ptero.server");

        const [config, nodes, plans, freeServers] = await Promise.all([
          getFreeHostingConfig(),
          listFreeHostingNodes(),
          listFreeHostingPlans(),
          adminListFreeServers(),
        ]);

        let liveNodes: Awaited<ReturnType<typeof ptero.listNodes>> = [];
        let liveEggs: Awaited<ReturnType<typeof ptero.listLiveEggsCached>> = [];
        let panelError: string | null = null;
        const { sanitizeSecurityError } = await import("@/services/game/server/ptero-security-auditor.server");
        const freeTarget = ptero.getFreePteroTarget();
        if (integrations().freePterodactyl) {
          const [nRes, eRes] = await Promise.allSettled([
            ptero.listNodes(freeTarget),
            ptero.listLiveEggsCached(freeTarget),
          ]);
          if (nRes.status === "fulfilled") liveNodes = nRes.value;
          else panelError = sanitizeSecurityError(ptero.formatPteroError(nRes.reason), "Unable to query free game panel nodes.");
          if (eRes.status === "fulfilled") liveEggs = eRes.value;
        } else {
          panelError = `Free game panel integration is not configured (${freePanelUrl()}).`;
        }

        return Response.json(
          {
            ok: true,
            config,
            nodes,
            plans,
            freeServers,
            liveNodes,
            liveEggs,
            freePanelUrl: freePanelUrl(),
            panelConfigured: integrations().freePterodactyl,
            panelError,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const rate = await checkRedisRateLimit(`admin-free:${auth.actor}`, 40, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const raw = await request.json().catch(() => null);
        const parsed = AdminFreeActionSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid payload." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const fh = await import("@/services/game/server/free-hosting.server");
        try {
          const d = parsed.data;
          if (d.action === "update_config") {
            const { action: _a, ...rawPatch } = d;
            const patch = Object.fromEntries(
              Object.entries(rawPatch).filter(([, v]) => v !== undefined),
            );
            const config = await fh.updateFreeHostingConfig(patch);
            return Response.json({ ok: true, config }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "upsert_node") {
            const { action: _a, ...node } = d;
            const nodes = await fh.upsertFreeHostingNode(node);
            return Response.json({ ok: true, nodes }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "upsert_plan") {
            const { action: _a, ...plan } = d;
            const plans = await fh.upsertFreeHostingPlan(plan);
            return Response.json({ ok: true, plans }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "server_action") {
            const res = await fh.adminActionFreeServer(d.subscriptionId, d.serverAction);
            const freeServers = await fh.adminListFreeServers();
            return Response.json({ ...res, freeServers }, { headers: { "Cache-Control": "no-store" } });
          }
          if (d.action === "run_cleanup") {
            const summary = await fh.runFreeHostingLifecycleSweep();
            const freeServers = await fh.adminListFreeServers();
            return Response.json({ ...summary, freeServers }, { headers: { "Cache-Control": "no-store" } });
          }
          return Response.json({ ok: false, error: "Unsupported action." }, { status: 400 });
        } catch (err) {
          const { sanitizeSecurityError } = await import("@/services/game/server/ptero-security-auditor.server");
          return Response.json(
            { ok: false, error: sanitizeSecurityError(err, "Operation failed.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const url = new URL(request.url);
        const nodeId = Number(url.searchParams.get("nodeId"));
        if (!Number.isInteger(nodeId) || nodeId <= 0) {
          return Response.json(
            { ok: false, error: "Valid nodeId query parameter is required." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { deleteFreeHostingNode } = await import("@/services/game/server/free-hosting.server");
        try {
          const nodes = await deleteFreeHostingNode(nodeId);
          return Response.json({ ok: true, nodes }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const { sanitizeSecurityError } = await import("@/services/game/server/ptero-security-auditor.server");
          return Response.json(
            { ok: false, error: sanitizeSecurityError(err, "Failed to remove node.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
