import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/free-hosting/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { extractClientIp } = await import("@/lib/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/lib/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
        const { getFreeHostingPublicStatus } = await import("@/lib/server/free-hosting.server");
        const { buildSignedDeviceCookieHeader } = await import("@/lib/server/anti-alt.server");

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-status:ip:${ip}`, 60, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Too many requests. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        // Strictly derive identity from verified session claims only; never trust query params
        const claims = await readMasterSsoFromRequest(request);
        if (claims) {
          const userRate = await checkRedisRateLimit(`free-status:user:${claims.sub}`, 40, 60_000);
          if (!userRate.allowed) {
            return Response.json(
              { ok: false, code: "RATE_LIMITED", error: `Too many requests. Retry in ${userRate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
            );
          }
        }

        const [status, cookieInfo] = await Promise.all([
          getFreeHostingPublicStatus(claims),
          buildSignedDeviceCookieHeader(request),
        ]);
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (cookieInfo.setCookieHeader) {
          headers.append("Set-Cookie", cookieInfo.setCookieHeader);
        }
        return Response.json(status, { status: 200, headers });
      },
    },
  },
});
