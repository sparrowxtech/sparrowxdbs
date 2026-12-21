import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const ProvisionSchema = z.object({
  planId: z.string().trim().min(2).max(40),
  eggId: z.coerce.number().int().positive(),
  serverName: z.string().trim().min(2).max(48).default("SparrowX Free Server"),
  deviceFp: z.string().trim().regex(/^[a-z0-9_-]{16,128}$/i).optional(),
});

export const Route = createFileRoute("/api/free-hosting/provision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { extractClientIp } = await import("@/lib/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/lib/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
        const { provisionFreeServerForUser } = await import("@/lib/server/free-hosting.server");
        const { parseSignedDeviceCookie } = await import("@/lib/server/anti-alt.server");

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-provision:ip:${ip}`, 8, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims) {
          return Response.json(
            { ok: false, code: "UNAUTHENTICATED", error: "Please sign in to claim a free game server." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const userRate = await checkRedisRateLimit(`free-provision:user:${claims.sub}`, 5, 60_000);
        if (!userRate.allowed) {
          return Response.json(
            { ok: false, error: `Please wait ${userRate.retryAfterSec}s before trying again.` },
            { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const raw = await request.json().catch(() => null);
        const parsed = ProvisionSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid free server request." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const headerFp = request.headers.get("x-sparrowx-device-fp")?.trim() || null;
        const deviceCookieId = await parseSignedDeviceCookie(request.headers.get("cookie"));

        const result = await provisionFreeServerForUser({
          claims,
          planId: parsed.data.planId,
          eggId: parsed.data.eggId,
          serverName: parsed.data.serverName,
          clientIp: ip,
          deviceFpHash: parsed.data.deviceFp ?? headerFp,
          deviceCookieId,
          headers: request.headers,
        });

        if (!result.ok) {
          return Response.json(result, {
            status: result.status,
            headers: { "Cache-Control": "no-store" },
          });
        }
        return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
