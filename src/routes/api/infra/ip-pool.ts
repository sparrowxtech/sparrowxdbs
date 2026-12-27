import { createFileRoute } from "@tanstack/react-router";

async function requireAdmin(request: Request): Promise<
  | { ok: true; email: string }
  | { ok: false; response: Response }
> {
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
    "@/lib/server/master-sso.server"
  );
  const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
    "@/lib/server/db-auth.server"
  );
  const ip = extractClientIp(request);
  const rate = checkDbRateLimit(`infra-ip-pool:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
        },
      ),
    };
  }
  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);
  const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  if (!isAdmin) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Admin authorization required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true, email: claims?.email || "admin@sparrowx.net" };
}

export const Route = createFileRoute("/api/infra/ip-pool")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const { getOvhIpPoolSummary } = await import("@/lib/server/ovh-ip-pool.server");
          const { listProxmoxTemplates, listQueuedAwaitingIpServers } = await import(
            "@/lib/server/proxmox.server"
          );
          const [summary, templates] = await Promise.all([
            getOvhIpPoolSummary(),
            listProxmoxTemplates().catch(() => []),
          ]);
          const queuedServers = listQueuedAwaitingIpServers();
          return Response.json(
            { ok: true, ...summary, queuedServers, templates },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to load SparrowX Cloud IP pool." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const body = (await request.json()) as Record<string, unknown>;
          const mod = await import("@/lib/server/ovh-ip-pool.server");

          if (body.action === "set_priority") {
            const serverId = String(body.serverId || "").trim();
            const priority = Number(body.priority);
            if (!serverId || !Number.isFinite(priority)) {
              return Response.json(
                { ok: false, error: "Valid serverId and numeric priority are required." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { setQueuedServerPriority, listQueuedAwaitingIpServers } = await import(
              "@/lib/server/proxmox.server"
            );
            const updated = setQueuedServerPriority(serverId, priority);
            if (!updated) {
              return Response.json(
                { ok: false, error: "Queued server not found." },
                { status: 404, headers: { "Cache-Control": "no-store" } },
              );
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                server: updated,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "retry_queued") {
            const {
              drainAwaitingIpServers,
              getProxmoxConfigStatus,
              listQueuedAwaitingIpServers,
            } = await import("@/lib/server/proxmox.server");
            const cfg = getProxmoxConfigStatus();
            const regionFilter =
              typeof body.region === "string" && body.region.trim()
                ? body.region.trim()
                : undefined;
            const drain = await drainAwaitingIpServers({
              includeFailed: body.includeFailed === true,
              ...(regionFilter ? { region: regionFilter } : {}),
            });
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                queuedCount: drain.queuedCount,
                autoDeployTriggered: drain.triggeredIds.length,
                triggeredServerIds: drain.triggeredIds,
                ...(drain.reason ? { reason: drain.reason } : {}),
                proxmoxConfigured: cfg.configured,
                proxmoxNode: cfg.node,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "release") {
            const id = String(body.id || "").trim();
            if (!id) {
              return Response.json({ ok: false, error: "Missing IP entry id." }, { status: 400 });
            }
            const released = await mod.releaseOvhTunnelIp(id);
            if (!released) {
              return Response.json({ ok: false, error: "IP entry not found." }, { status: 404 });
            }
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/lib/server/proxmox.server"
            );
            const drain = await drainAwaitingIpServers({ region: released.region });
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                released,
                autoDeployTriggered: drain.triggeredIds.length,
                triggeredServerIds: drain.triggeredIds,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "bulk" && typeof body.lines === "string") {
            const result = await mod.bulkImportOvhTunnelIps(body.lines, {
              ...(typeof body.gateway === "string" && body.gateway.trim()
                ? { gateway: body.gateway.trim() }
                : {}),
              ...(typeof body.bridge === "string" && body.bridge.trim()
                ? { bridge: body.bridge.trim() }
                : {}),
              ...(typeof body.region === "string" && body.region.trim()
                ? { region: body.region.trim() }
                : {}),
            });
            let autoDeployTriggered = 0;
            let triggeredServerIds: string[] = [];
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/lib/server/proxmox.server"
            );
            if (result.added.length > 0) {
              const affectedRegions = Array.from(
                new Set(result.added.map((entry) => mod.normalizeInfraRegion(entry.region))),
              );
              for (const reg of affectedRegions) {
                const drain = await drainAwaitingIpServers({ region: reg });
                autoDeployTriggered += drain.triggeredIds.length;
                triggeredServerIds.push(...drain.triggeredIds);
              }
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                addedCount: result.added.length,
                skipped: result.skipped,
                autoDeployTriggered,
                triggeredServerIds,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { status: 201, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "swap_ip") {
            const serverId = String(body.serverId || "").trim();
            const targetIpId =
              typeof body.targetIpId === "string" && body.targetIpId.trim()
                ? body.targetIpId.trim()
                : undefined;
            const targetRegion =
              typeof body.targetRegion === "string" && body.targetRegion.trim()
                ? body.targetRegion.trim()
                : undefined;
            if (!serverId || (!targetIpId && !targetRegion)) {
              return Response.json(
                { ok: false, error: "serverId and targetIpId (or targetRegion) are required." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { listQueuedAwaitingIpServers, swapServerIp } = await import(
              "@/lib/server/proxmox.server"
            );
            const swapRes = await swapServerIp({
              serverId,
              ...(targetIpId ? { targetIpId } : {}),
              ...(targetRegion ? { targetRegion } : {}),
              forceReboot: body.forceReboot === true,
            });
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ...swapRes,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              {
                status: swapRes.ok ? 200 : swapRes.statusCode || 400,
                headers: { "Cache-Control": "no-store" },
              },
            );
          }

          if (body.action === "mark_nat_bound") {
            const publicIpv4 = String(body.publicIpv4 || "").trim();
            if (!publicIpv4) {
              return Response.json(
                { ok: false, error: "Missing publicIpv4." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const entry = await mod.markOvhTunnelIpNatBound(publicIpv4);
            if (!entry) {
              return Response.json(
                { ok: false, error: "IP entry not found." },
                { status: 404, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { listQueuedAwaitingIpServers } = await import("@/lib/server/proxmox.server");
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              { ok: true, entry, queuedServers: listQueuedAwaitingIpServers(), ...summary },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "sync_ovh") {
            const regionFilter =
              typeof body.region === "string" && body.region.trim()
                ? body.region.trim()
                : "in-mum";
            const syncRes = await mod.syncOvhApiAdditionalIps({ region: regionFilter });
            let autoDeployTriggered = 0;
            let triggeredServerIds: string[] = [];
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/lib/server/proxmox.server"
            );
            if (syncRes.added.length > 0) {
              const drain = await drainAwaitingIpServers({ region: regionFilter });
              autoDeployTriggered = drain.triggeredIds.length;
              triggeredServerIds = drain.triggeredIds;
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: syncRes.ok,
                configured: syncRes.configured,
                discoveredCount: syncRes.discoveredCount,
                addedCount: syncRes.added.length,
                skipped: syncRes.skipped,
                autoDeployTriggered,
                triggeredServerIds,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
                ...(syncRes.error ? { error: syncRes.error } : {}),
              },
              { status: syncRes.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const added = await mod.addOvhTunnelIp({
            publicIpv4: String(body.publicIpv4 || ""),
            ...(typeof body.tunnelPrivateIp === "string" && body.tunnelPrivateIp.trim()
              ? { tunnelPrivateIp: body.tunnelPrivateIp.trim() }
              : {}),
            ...(body.cidrPrefix !== undefined ? { cidrPrefix: Number(body.cidrPrefix) } : {}),
            ...(typeof body.gateway === "string" && body.gateway.trim()
              ? { gateway: body.gateway.trim() }
              : {}),
            ...(typeof body.bridge === "string" && body.bridge.trim()
              ? { bridge: body.bridge.trim() }
              : {}),
            ...(typeof body.region === "string" && body.region.trim()
              ? { region: body.region.trim() }
              : {}),
            ...(typeof body.notes === "string" && body.notes.trim()
              ? { notes: body.notes.trim() }
              : {}),
          });

          if (!added.ok) {
            return Response.json(
              { ok: false, error: added.error || "Invalid IP pool entry." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
            "@/lib/server/proxmox.server"
          );
          const drain = await drainAwaitingIpServers(
            added.entry?.region ? { region: added.entry.region } : undefined,
          );
          const summary = await mod.getOvhIpPoolSummary();
          return Response.json(
            {
              ok: true,
              entry: added.entry,
              autoDeployTriggered: drain.triggeredIds.length,
              triggeredServerIds: drain.triggeredIds,
              queuedServers: listQueuedAwaitingIpServers(),
              ...summary,
            },
            { status: 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Invalid request payload." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const url = new URL(request.url);
          const id = url.searchParams.get("id")?.trim() || "";
          if (!id) {
            return Response.json({ ok: false, error: "Missing id query parameter." }, { status: 400 });
          }
          const mod = await import("@/lib/server/ovh-ip-pool.server");
          const res = await mod.deleteOvhTunnelIp(id);
          if (!res.ok) {
            return Response.json(
              { ok: false, error: res.error || "Cannot delete IP entry." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { listQueuedAwaitingIpServers } = await import("@/lib/server/proxmox.server");
          const summary = await mod.getOvhIpPoolSummary();
          return Response.json(
            { ok: true, queuedServers: listQueuedAwaitingIpServers(), ...summary },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to delete IP entry." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
