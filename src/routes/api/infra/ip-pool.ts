import { createFileRoute } from "@tanstack/react-router";

async function requireAdmin(request: Request): Promise<
  | { ok: true; email: string }
  | { ok: false; response: Response }
> {
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
    "@/services/auth/server/master-sso.server"
  );
  const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
    "@/services/database/server/db-auth.server"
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
          const { getOvhIpPoolSummary } = await import("@/services/infra/server/ovh-ip-pool.server");
          const { listProxmoxTemplates, listQueuedAwaitingIpServers } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const { getInfraMaintainerStatus } = await import(
            "@/services/infra/server/infra-maintainer.server"
          );
          const [summary, templates] = await Promise.all([
            getOvhIpPoolSummary(),
            listProxmoxTemplates().catch(() => []),
          ]);
          const queuedServers = listQueuedAwaitingIpServers();
          const maintainer = getInfraMaintainerStatus();
          return Response.json(
            { ok: true, ...summary, queuedServers, templates, maintainer },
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
          const mod = await import("@/services/infra/server/ovh-ip-pool.server");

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
              "@/services/infra/server/proxmox.server"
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

          if (body.action === "test_connections") {
            const { getProxmoxConnectionHealth, probeProxmoxClusterHealth } = await import(
              "@/services/infra/server/proxmox.server"
            );
            const { getInfraMaintainerStatus } = await import(
              "@/services/infra/server/infra-maintainer.server"
            );
            const [pveRes, ovhRes] = await Promise.all([
              probeProxmoxClusterHealth().catch((err) => ({
                ok: false,
                error: err instanceof Error ? err.message : "Proxmox probe failed",
              })),
              mod.probeOvhApiConnection().catch((err) => ({
                ok: false,
                configured: false,
                latencyMs: 0,
                error: err instanceof Error ? err.message : "OVH probe failed",
              })),
            ]);
            const proxmoxHealth = getProxmoxConnectionHealth();
            const ovhHealth = mod.getOvhConnectionHealth();
            return Response.json(
              {
                ok: true,
                proxmoxOk: pveRes.ok,
                ovhOk: ovhRes.ok,
                proxmoxHealth,
                ovhHealth,
                maintainer: getInfraMaintainerStatus(),
                ...(pveRes.error ? { proxmoxError: pveRes.error } : {}),
                ...(ovhRes.error ? { ovhError: ovhRes.error } : {}),
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "maintainer_toggle") {
            const { pauseInfraMaintainer, resumeInfraMaintainer } = await import(
              "@/services/infra/server/infra-maintainer.server"
            );
            const maintainer =
              body.paused === true ? pauseInfraMaintainer() : resumeInfraMaintainer();
            return Response.json(
              { ok: true, maintainer },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "admin_maintain") {
            const { runInfraMaintainerCycle } = await import(
              "@/services/infra/server/infra-maintainer.server"
            );
            const { listQueuedAwaitingIpServers } = await import("@/services/infra/server/proxmox.server");
            const cycle = await runInfraMaintainerCycle({
              trigger: "manual",
              forceAdoptCrossRegion: true,
              syncOvh: true,
            });
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                actions: cycle.actions,
                geoAdaptedCount: cycle.geoAdaptedCount,
                syncedCount: cycle.syncedCount,
                releasedOrphans: cycle.releasedOrphans,
                autoDeployTriggered: cycle.autoDeployTriggered,
                triggeredServerIds: cycle.triggeredServerIds,
                maintainer: cycle.status,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "geo_scan") {
            const geoRes = await mod.reconcilePoolRegionsByGeo({
              includeAssigned: body.includeAssigned === true,
            });
            let autoDeployTriggered = 0;
            let triggeredServerIds: string[] = [];
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/services/infra/server/proxmox.server"
            );
            if (geoRes.updatedCount > 0) {
              const affectedRegions = Array.from(
                new Set(geoRes.updates.map((u) => mod.normalizeInfraRegion(u.nextRegion))),
              );
              for (const reg of affectedRegions) {
                const drain = await drainAwaitingIpServers({ includeFailed: true, region: reg });
                autoDeployTriggered += drain.triggeredIds.length;
                triggeredServerIds.push(...drain.triggeredIds);
              }
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                scannedCount: geoRes.scannedCount,
                updatedCount: geoRes.updatedCount,
                updates: geoRes.updates,
                failures: geoRes.failures,
                autoDeployTriggered,
                triggeredServerIds,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "retry_queued") {
            const forceMode = body.force === true;
            const actions: string[] = [];
            let geoAdaptedCount = 0;
            if (forceMode) {
              const geoRes = await mod.reconcilePoolRegionsByGeo({ includeAssigned: false });
              geoAdaptedCount = geoRes.updatedCount;
              if (geoRes.updatedCount > 0) {
                for (const u of geoRes.updates) {
                  actions.push(`GeoIP adapted ${u.publicIpv4}: ${u.previousRegion} → ${u.nextRegion}.`);
                }
              }
            }
            const {
              drainAwaitingIpServers,
              getProxmoxConfigStatus,
              listQueuedAwaitingIpServers,
            } = await import("@/services/infra/server/proxmox.server");
            const cfg = getProxmoxConfigStatus();
            const regionFilter =
              typeof body.region === "string" && body.region.trim()
                ? body.region.trim()
                : undefined;
            const drain = await drainAwaitingIpServers({
              includeFailed: body.includeFailed === true,
              ...(regionFilter ? { region: regionFilter } : {}),
              ...(forceMode ? { forceAdoptCrossRegion: true } : {}),
            });
            if (drain.actions && drain.actions.length > 0) {
              actions.push(...drain.actions);
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                queuedCount: drain.queuedCount,
                autoDeployTriggered: drain.triggeredIds.length,
                triggeredServerIds: drain.triggeredIds,
                geoAdaptedCount,
                ...(actions.length > 0 ? { actions } : {}),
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
              "@/services/infra/server/proxmox.server"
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
              "@/services/infra/server/proxmox.server"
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
              "@/services/infra/server/proxmox.server"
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
            const { listQueuedAwaitingIpServers } = await import("@/services/infra/server/proxmox.server");
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              { ok: true, entry, queuedServers: listQueuedAwaitingIpServers(), ...summary },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "tune_network") {
            const {
              drainAwaitingIpServers,
              listQueuedAwaitingIpServers,
              tuneFleetProxmoxNetwork,
            } = await import("@/services/infra/server/proxmox.server");
            const [ovhSync, tuneResult] = await Promise.all([
              mod
                .syncOvhApiAdditionalIps({
                  region: "auto",
                  adaptRegionByGeo: true,
                  force: true,
                })
                .catch((err) => ({
                  ok: false,
                  configured: false,
                  discoveredCount: 0,
                  added: [],
                  updated: [],
                  geoAdaptedCount: 0,
                  skipped: [],
                  endpointUsed: undefined as string | undefined,
                  error: err instanceof Error ? err.message : "OVH API sync failed",
                })),
              tuneFleetProxmoxNetwork({ email: auth.email, isAdmin: true }),
            ]);
            const drain = await drainAwaitingIpServers({ includeFailed: true });
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                ovhSync: {
                  ok: ovhSync.ok,
                  discoveredCount: ovhSync.discoveredCount,
                  addedCount: ovhSync.added.length,
                  updatedCount: ovhSync.updated.length,
                  geoAdaptedCount: ovhSync.geoAdaptedCount,
                  ...(ovhSync.endpointUsed ? { endpointUsed: ovhSync.endpointUsed } : {}),
                  ...(ovhSync.error ? { error: ovhSync.error } : {}),
                },
                tuneResult,
                autoDeployTriggered: drain.triggeredIds.length,
                triggeredServerIds: drain.triggeredIds,
                queuedServers: listQueuedAwaitingIpServers(),
                ...summary,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "sync_ovh") {
            const regionFilter =
              typeof body.region === "string" && body.region.trim()
                ? body.region.trim()
                : "auto";
            const syncRes = await mod.syncOvhApiAdditionalIps({
              region: regionFilter,
              adaptRegionByGeo: body.adaptRegionByGeo !== false,
              force: body.force !== false,
            });
            let autoDeployTriggered = 0;
            let triggeredServerIds: string[] = [];
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/services/infra/server/proxmox.server"
            );
            const changedEntries = [...syncRes.added, ...syncRes.updated];
            if (changedEntries.length > 0) {
              const affectedRegions = Array.from(
                new Set(changedEntries.map((entry) => mod.normalizeInfraRegion(entry.region))),
              );
              for (const reg of affectedRegions) {
                const drain = await drainAwaitingIpServers({ includeFailed: true, region: reg });
                autoDeployTriggered += drain.triggeredIds.length;
                triggeredServerIds.push(...drain.triggeredIds);
              }
            }
            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: syncRes.ok,
                configured: syncRes.configured,
                discoveredCount: syncRes.discoveredCount,
                addedCount: syncRes.added.length,
                updatedCount: syncRes.updated.length,
                geoAdaptedCount: syncRes.geoAdaptedCount,
                ...(syncRes.endpointUsed ? { endpointUsed: syncRes.endpointUsed } : {}),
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
            ...(body.force === true ? { force: true } : {}),
            ...(body.region === "auto" || body.autoGeoRegion === true
              ? { autoGeoRegion: true }
              : {}),
          });

          if (!added.ok) {
            return Response.json(
              { ok: false, error: added.error || "Invalid IP pool entry." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const drain = await drainAwaitingIpServers(
            added.entry?.region ? { region: added.entry.region } : undefined,
          );
          const summary = await mod.getOvhIpPoolSummary();
          return Response.json(
            {
              ok: true,
              entry: added.entry,
              updated: Boolean(added.updated),
              ...(added.geoDetected ? { geoDetected: added.geoDetected } : {}),
              autoDeployTriggered: drain.triggeredIds.length,
              triggeredServerIds: drain.triggeredIds,
              queuedServers: listQueuedAwaitingIpServers(),
              ...summary,
            },
            { status: added.updated ? 200 : 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const message =
            err instanceof Error && err.message && err.message.length <= 200
              ? err.message
              : "Invalid request payload.";
          return Response.json(
            { ok: false, error: message },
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
          const mod = await import("@/services/infra/server/ovh-ip-pool.server");
          const res = await mod.deleteOvhTunnelIp(id);
          if (!res.ok) {
            return Response.json(
              { ok: false, error: res.error || "Cannot delete IP entry." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { listQueuedAwaitingIpServers } = await import("@/services/infra/server/proxmox.server");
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
