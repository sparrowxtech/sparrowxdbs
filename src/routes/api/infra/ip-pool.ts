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

          if (body.action === "admin_maintain") {
            const actions: string[] = [];
            let geoAdaptedCount = 0;
            let syncedCount = 0;
            let releasedOrphans = 0;

            // Phase 1: GeoIP scan & automatic region adaptation on free IPs
            const geoRes = await mod.reconcilePoolRegionsByGeo({ includeAssigned: false });
            geoAdaptedCount += geoRes.updatedCount;
            if (geoRes.updatedCount > 0) {
              for (const u of geoRes.updates) {
                actions.push(
                  `GeoIP adapted ${u.publicIpv4}: ${u.previousRegion} → ${u.nextRegion}${u.geoCountryCode ? ` (${u.geoCountryCode}${u.geoCity ? ` · ${u.geoCity}` : ""})` : ""}.`,
                );
              }
            } else {
              actions.push(`GeoIP scan checked ${geoRes.scannedCount} free IP(s).`);
            }

            // Phase 2: Sync upstream OVHcloud Additional IPs if configured (non-fatal)
            const hasOvhKeys = Boolean(
              process.env.OVH_APP_KEY?.trim() &&
                process.env.OVH_APP_SECRET?.trim() &&
                process.env.OVH_CONSUMER_KEY?.trim(),
            );
            if (hasOvhKeys) {
              const syncRes = await mod.syncOvhApiAdditionalIps({
                region: "auto",
                adaptRegionByGeo: true,
                force: true,
              });
              if (syncRes.ok) {
                syncedCount = syncRes.added.length;
                geoAdaptedCount += syncRes.geoAdaptedCount;
                actions.push(
                  `OVH API sync complete (${syncRes.endpointUsed || "auto"}): ${syncRes.discoveredCount} discovered, ${syncRes.added.length} added, ${syncRes.geoAdaptedCount} region-adapted.`,
                );
              } else {
                actions.push(
                  `OVH API sync skipped: ${syncRes.error || "upstream unreachable"} (continuing local self-heal).`,
                );
              }
            }

            // Phase 3: Reconcile duplicate / orphaned IP assignments
            const {
              drainAwaitingIpServers,
              listManagedInfraServers,
              listQueuedAwaitingIpServers,
            } = await import("@/lib/server/proxmox.server");
            const { servers: liveServers } = await listManagedInfraServers({
              reconcileIpAssignments: true,
            });
            const liveById = new Map(liveServers.map((s) => [s.id, s]));
            const liveByIp = new Set(liveServers.map((s) => s.ipv4).filter(Boolean));
            const liveByVmid = new Set(
              liveServers
                .filter((s) => s.subscriptionStatus !== "terminated" && typeof s.vmid === "number" && s.vmid > 0)
                .map((s) => s.vmid),
            );
            const poolEntries = await mod.listOvhTunnelIps();
            for (const entry of poolEntries) {
              if (entry.status !== "assigned") continue;
              const serverMatch = entry.assignedServerId ? liveById.get(entry.assignedServerId) : undefined;
              const isTerminated = serverMatch?.subscriptionStatus === "terminated";
              const stillHeldByLiveVm =
                liveByIp.has(entry.publicIpv4) ||
                (typeof entry.assignedVmid === "number" && liveByVmid.has(entry.assignedVmid));
              if ((entry.assignedServerId && !serverMatch && !stillHeldByLiveVm) || (isTerminated && !stillHeldByLiveVm)) {
                const released = await mod.releaseOvhTunnelIp(entry.id);
                if (released) {
                  releasedOrphans += 1;
                  actions.push(
                    `Released orphaned IP ${entry.publicIpv4} back to free pool (${entry.assignedServerId || "missing server"}).`,
                  );
                }
              }
            }

            // Phase 4: Force-deploy stuck/queued VMs (adapting a free NAT-ready IP if needed)
            const drain = await drainAwaitingIpServers({
              includeFailed: true,
              forceAdoptCrossRegion: true,
            });
            if (drain.actions && drain.actions.length > 0) {
              actions.push(...drain.actions);
            }
            if (drain.triggeredIds.length > 0) {
              actions.push(
                `Force-triggered Proxmox deployment for ${drain.triggeredIds.length} queued/failed server(s).`,
              );
            } else if (drain.reason) {
              actions.push(drain.reason);
            }

            const summary = await mod.getOvhIpPoolSummary();
            return Response.json(
              {
                ok: true,
                actions,
                geoAdaptedCount,
                syncedCount,
                releasedOrphans,
                autoDeployTriggered: drain.triggeredIds.length,
                triggeredServerIds: drain.triggeredIds,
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
              "@/lib/server/proxmox.server"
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
            } = await import("@/lib/server/proxmox.server");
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
                : "auto";
            const syncRes = await mod.syncOvhApiAdditionalIps({
              region: regionFilter,
              adaptRegionByGeo: body.adaptRegionByGeo !== false,
              force: body.force !== false,
            });
            let autoDeployTriggered = 0;
            let triggeredServerIds: string[] = [];
            const { drainAwaitingIpServers, listQueuedAwaitingIpServers } = await import(
              "@/lib/server/proxmox.server"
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
