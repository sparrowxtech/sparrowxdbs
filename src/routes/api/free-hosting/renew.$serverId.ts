import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/free-hosting/renew/$serverId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const { extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const { isValidFreeServerIdentifier, renewFreeServerForUser, wakeFreeServerForUser } = await import(
          "@/services/game/server/free-hosting.server"
        );

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-renew:ip:${ip}`, 15, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Rate limit exceeded. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims || !claims.email) {
          return Response.json(
            { ok: false, code: "UNAUTHENTICATED", error: "Sign in to renew your free server." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const userRate = await checkRedisRateLimit(`free-renew:user:${claims.sub}`, 6, 60_000);
        if (!userRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Please wait ${userRate.retryAfterSec}s before renewing again.` },
            { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const serverId = String(params.serverId || "").trim();
        if (!isValidFreeServerIdentifier(serverId)) {
          return Response.json(
            { ok: false, code: "INVALID_SERVER_ID", error: "Invalid free server identifier." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        let requestedAction: "renew" | "wake" = "renew";
        try {
          const rawBody = await request.text();
          if (rawBody.trim()) {
            const parsed = JSON.parse(rawBody) as { action?: unknown };
            if (parsed.action === "wake") requestedAction = "wake";
          }
        } catch {
          // Empty or non-JSON body defaults to renew
        }

        const result =
          requestedAction === "wake"
            ? await wakeFreeServerForUser({ claims, serverId })
            : await renewFreeServerForUser({ claims, serverId });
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
