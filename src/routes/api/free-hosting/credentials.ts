import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const CredentialsActionSchema = z
  .object({
    action: z.enum(["reveal", "reset"]).default("reveal"),
  })
  .strict();

export const Route = createFileRoute("/api/free-hosting/credentials")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const { getOrResetFreePanelCredentialsForUser } = await import(
          "@/services/game/server/free-hosting.server"
        );

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-creds:ip:${ip}`, 20, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Too many requests. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims || !claims.email) {
          return Response.json(
            { ok: false, code: "UNAUTHENTICATED", error: "Please sign in to view your Free Panel credentials." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const userRate = await checkRedisRateLimit(`free-creds:user:${claims.sub}`, 12, 60_000);
        if (!userRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Please wait ${userRate.retryAfterSec}s before trying again.` },
            { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const raw = await request.json().catch(() => ({}));
        const parsed = CredentialsActionSchema.safeParse(raw ?? {});
        if (!parsed.success) {
          return Response.json(
            { ok: false, code: "INVALID_PAYLOAD", error: "Invalid credentials action." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const result = await getOrResetFreePanelCredentialsForUser({
          claims,
          reset: parsed.data.action === "reset",
        });
        if (!result.ok) {
          return Response.json(result, {
            status: result.status,
            headers: { "Cache-Control": "no-store" },
          });
        }

        return Response.json(result, {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        });
      },
    },
  },
});
