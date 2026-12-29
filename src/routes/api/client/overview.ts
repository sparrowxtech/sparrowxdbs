import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/client/overview")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`client-overview:${ip}`, 45, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          if (!claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { getUnifiedClientOverview } = await import(
            "@/services/platform/server/unified-client-services.server"
          );
          const overview = await getUnifiedClientOverview(claims);
          return Response.json(overview, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          console.error("[SparrowX Unified Client Overview]", err);
          return Response.json(
            { ok: false, error: "Unable to fetch unified client services." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
