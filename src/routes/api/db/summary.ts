import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/db/summary")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const queryEmail = url.searchParams.get("email")?.trim().toLowerCase() || undefined;
        const queryTenant = url.searchParams.get("tenantId")?.trim() || undefined;

        const { authorizeDbRequest, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const ip = extractClientIp(request);
        const rate = await checkRedisRateLimit(`db-summary:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            {
              ok: false,
              error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.`,
              totalUsers: 0,
              totalProvisionedDbs: 0,
              totalStorageBytes: 0,
              databases: [],
            },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const auth = await authorizeDbRequest(request, {
          ...(queryEmail ? { targetEmail: queryEmail } : {}),
          ...(queryTenant ? { targetTenantId: queryTenant } : {}),
        });

        if (!auth.authorized) {
          return Response.json(
            {
              ok: false,
              error: auth.reason || "Unauthorized",
              totalUsers: 0,
              totalProvisionedDbs: 0,
              totalStorageBytes: 0,
              databases: [],
            },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        // Strict tenant & account scoping: non-admin callers are pinned to verified identity
        const verifiedEmail = auth.actorEmail?.trim().toLowerCase() || "";
        const verifiedTenant = auth.tenantId?.trim() || "";

        if (!auth.isAdmin) {
          if (queryEmail && verifiedEmail && queryEmail.toLowerCase() !== verifiedEmail) {
            return Response.json(
              {
                ok: false,
                error: "Forbidden: cannot inspect databases belonging to another account.",
              },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (queryTenant && verifiedTenant && queryTenant !== verifiedTenant) {
            return Response.json(
              {
                ok: false,
                error: "Forbidden: cannot inspect databases belonging to another tenant.",
              },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (!verifiedEmail && !verifiedTenant && !queryEmail && !queryTenant) {
            return Response.json(
              {
                ok: false,
                error: "Unauthorized: authenticated session or tenant scope required.",
              },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        const effectiveEmail = auth.isAdmin
          ? queryEmail
          : verifiedEmail || (!verifiedTenant ? queryEmail : "");
        const effectiveTenant = auth.isAdmin
          ? queryTenant
          : verifiedTenant || (!verifiedEmail ? queryTenant : "");

        try {
          const { listProvisionedDatabases } = await import(
            "@/services/database/server/pg-provisioner.server"
          );
          const summary = await listProvisionedDatabases({
            isAdmin: Boolean(auth.isAdmin),
            ...(effectiveEmail ? { userEmail: effectiveEmail } : {}),
            ...(effectiveTenant ? { tenantId: effectiveTenant } : {}),
          });
          return Response.json({ ok: true, ...summary }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json(
            {
              ok: false,
              error: "Unable to inspect databases right now.",
              totalUsers: 0,
              totalProvisionedDbs: 0,
              totalStorageBytes: 0,
              databases: [],
            },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
