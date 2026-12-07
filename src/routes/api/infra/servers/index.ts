import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
          const { hasValidAdminKey } = await import("@/lib/server/db-auth.server");
          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { listManagedInfraServers } = await import(
            "@/lib/server/proxmox.server"
          );
          const data = await listManagedInfraServers();
          const isAdmin = isAdminKey || claims?.role === "admin";
          const callerEmail = claims?.email?.trim().toLowerCase() || "";
          const url = new URL(request.url);
          const requestedScope = url.searchParams.get("scope");
          const ownedServers = data.servers.filter(
            (s) => Boolean(callerEmail) && (s.ownerEmail || "").toLowerCase() === callerEmail,
          );
          const scope: "mine" | "fleet" =
            isAdmin && (requestedScope === "fleet" || (isAdminKey && !callerEmail))
              ? "fleet"
              : "mine";
          const visibleServers = isAdmin && scope === "fleet" ? data.servers : ownedServers;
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
