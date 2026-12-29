import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/db/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { authorizeDbRequest, extractClientIp } = await import(
            "@/services/database/server/db-auth.server"
          );
          const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
          const ip = extractClientIp(request);
          const rate = await checkRedisRateLimit(`db-health:${ip}`, 40, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
            );
          }
          const auth = await authorizeDbRequest(request);
          const { getDbClusterHealth } = await import("@/services/database/server/pg-provisioner.server");
          const health = await getDbClusterHealth();
          // Security (L-1): Restrict host CPU/RAM/WAL/database counts to authenticated Studio users & admins
          if (!auth.authorized) {
            return Response.json(
              {
                ok: health.ok,
                status: health.ok ? "healthy" : "degraded",
                engine: health.engine,
                pgvectorAvailable: health.pgvectorAvailable,
                pgcryptoAvailable: health.pgcryptoAvailable,
                realtimeAvailable: health.realtimeAvailable,
                originRegion: health.originRegion,
                originLocation: health.originLocation,
                checkedAt: health.checkedAt,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
          return Response.json(health, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const message = err instanceof Error ? err.message : "PostgreSQL cluster unreachable";
          const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          void sendDiscordTelemetry({
            category: "error",
            severity: "critical",
            service: "PostgreSQL Sovereign Cluster",
            title: "Database Cluster Health Failure",
            description: message,
          });
          return Response.json(
            {
              ok: false,
              engine: "PostgreSQL Sovereign Cluster",
              error: "Database cluster temporarily unavailable",
              checkedAt: new Date().toISOString(),
            },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
