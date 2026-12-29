import { createFileRoute } from "@tanstack/react-router";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export const Route = createFileRoute("/api/health/self-care")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
          "@/services/database/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`health-self-care:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const isAdminKey = hasValidAdminKey(request);
        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const claims = await readMasterSsoFromRequest(request);
        if (!isAdminKey && !claims) {
          return Response.json(
            { ok: false, error: "Authentication required." },
            { status: 401, headers: NO_STORE },
          );
        }
        if (!isAdminKey && !(await isActiveAdminClaims(claims))) {
          return Response.json(
            { ok: false, error: "Admin privileges required." },
            { status: 403, headers: NO_STORE },
          );
        }

        const { getSelfCareStatus } = await import("@/services/platform/server/self-care.server");
        return Response.json(getSelfCareStatus(), { headers: NO_STORE });
      },
    },
  },
});
