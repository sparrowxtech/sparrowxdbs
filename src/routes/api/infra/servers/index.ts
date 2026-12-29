import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/services/database/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-list:${ip}`, 60, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          if (!isAdmin) {
            const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
            const ent = await hasServiceEntitlement(request, "infra");
            if (!ent.allowed) {
              return Response.json(
                {
                  ok: false,
                  code: "SUBSCRIPTION_REQUIRED",
                  error:
                    "Active SparrowX Cloud Infra plan required. Select a plan and complete payment to access the dashboard.",
                },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
          }
          const url = new URL(request.url);
          const requestedScope = url.searchParams.get("scope");
          const reconcileIpAssignments = url.searchParams.get("reconcile") === "ip";
          if (reconcileIpAssignments && !isAdmin) {
            return Response.json(
              { ok: false, error: "Admin authorization required." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { listManagedInfraServers } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const bypassCache = url.searchParams.get("fresh") === "1";
          const data = await listManagedInfraServers({
            suppressQueueDrain: reconcileIpAssignments,
            reconcileIpAssignments,
            bypassCache,
          });
          const callerEmail = claims?.email?.trim().toLowerCase() || "";
          const ownedServers = data.servers.filter(
            (s) => Boolean(callerEmail) && (s.ownerEmail || "").toLowerCase() === callerEmail,
          );
          const scope: "mine" | "fleet" =
            isAdmin && (requestedScope === "fleet" || (isAdminKey && !callerEmail))
              ? "fleet"
              : "mine";
          const rawVisibleServers = isAdmin && scope === "fleet" ? data.servers : ownedServers;
          const visibleServers = isAdmin
            ? rawVisibleServers
            : rawVisibleServers.map((s) => {
                const {
                  tunnelPrivateIp: _tp,
                  tunnelGateway: _tg,
                  tunnelBridge: _tb,
                  templateVmid: _tv,
                  provisioningUpid: _pu,
                  liveMirror: _lm,
                  ...rest
                } = s;
                return {
                  ...rest,
                  node: s.region || "cloud",
                  wireguardIp: s.wireguardEnabled ? "Private VLAN" : "Disabled",
                };
              });
          return Response.json(
            {
              ok: true,
              viewerRole: isAdmin ? "admin" : "client",
              scope: isAdmin ? scope : "mine",
              ownedCount: ownedServers.length,
              fleetCount: isAdmin ? data.servers.length : ownedServers.length,
              proxmox: isAdmin
                ? data.proxmox
                : {
                    configured: data.proxmox.configured,
                    mode: data.proxmox.mode,
                    url: "",
                    node: "",
                    tokenIdMasked: "",
                  },
              servers: visibleServers,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to list servers" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
