import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/free-hosting/renew/$serverId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const { extractClientIp } = await import("@/lib/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/lib/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
        const { renewFreeServerForUser } = await import("@/lib/server/free-hosting.server");

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-renew:ip:${ip}`, 15, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims) {
          return Response.json(
            { ok: false, code: "UNAUTHENTICATED", error: "Sign in to renew your free server." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const userRate = await checkRedisRateLimit(`free-renew:user:${claims.sub}`, 6, 60_000);
        if (!userRate.allowed) {
          return Response.json(
            { ok: false, error: `Please wait ${userRate.retryAfterSec}s before renewing again.` },
            { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const result = await renewFreeServerForUser({
          claims,
          serverId: String(params.serverId || "").trim(),
        });
        if (!result.ok) {
          return Response.json(result, {
            status: result.status,
            headers: { "Cache-Control": "no-store" },
          });
        }
        return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
