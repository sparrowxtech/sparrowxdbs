import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const FORBIDDEN_OVERRIDE_KEYS = new Set([
  "ramMb",
  "memory",
  "cpu",
  "cpuPercent",
  "disk",
  "diskMb",
  "limits",
  "startup",
  "startupEnv",
  "env",
  "environment",
  "dockerImage",
  "docker_image",
  "nodeId",
  "locationId",
  "nestId",
  "databases",
  "databasesLimit",
  "backups",
  "backupsLimit",
  "allocations",
  "allocationsLimit",
  "ioWeight",
]);

const ProvisionSchema = z
  .object({
    planId: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{1,39}$/i, "Invalid free plan identifier."),
    eggId: z.coerce.number().int().positive(),
    serverName: z.string().trim().min(2).max(48).default("SparrowX Free Server"),
    deviceFp: z
      .string()
      .trim()
      .regex(/^[a-z0-9_-]{16,128}$/i)
      .optional(),
  })
  .strict();

export const Route = createFileRoute("/api/free-hosting/provision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const { provisionFreeServerForUser, validateFreeServerName } = await import(
          "@/services/game/server/free-hosting.server"
        );
        const { parseSignedDeviceCookie } = await import("@/services/auth/server/anti-alt.server");

        const ip = extractClientIp(request);
        const ipRate = await checkRedisRateLimit(`free-provision:ip:${ip}`, 8, 60_000);
        if (!ipRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Too many requests. Retry in ${ipRate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(ipRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims || !claims.email) {
          return Response.json(
            { ok: false, code: "UNAUTHENTICATED", error: "Please sign in to claim a free game server." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const userRate = await checkRedisRateLimit(`free-provision:user:${claims.sub}`, 5, 60_000);
        if (!userRate.allowed) {
          return Response.json(
            { ok: false, code: "RATE_LIMITED", error: `Please wait ${userRate.retryAfterSec}s before trying again.` },
            { status: 429, headers: { "Retry-After": String(userRate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        const raw = await request.json().catch(() => null);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          return Response.json(
            { ok: false, code: "INVALID_PAYLOAD", error: "Invalid free server request body." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        // Explicitly reject attempts to override server-side resource limits, startup commands, or env vars
        for (const key of Object.keys(raw as Record<string, unknown>)) {
          if (FORBIDDEN_OVERRIDE_KEYS.has(key)) {
            return Response.json(
              {
                ok: false,
                code: "FORBIDDEN_OVERRIDE",
                error: "Free-tier resource limits, node placement, and startup overrides cannot be modified.",
              },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        const parsed = ProvisionSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, code: "INVALID_PAYLOAD", error: parsed.error.issues[0]?.message || "Invalid free server request." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const nameCheck = validateFreeServerName(parsed.data.serverName);
        if (!nameCheck.ok) {
          return Response.json(
            { ok: false, code: nameCheck.code, error: nameCheck.error },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const rawHeaderFp = request.headers.get("x-sparrowx-device-fp")?.trim() || null;
        const headerFp = rawHeaderFp && /^[a-z0-9_-]{16,128}$/i.test(rawHeaderFp) ? rawHeaderFp : null;
        const deviceCookieId = await parseSignedDeviceCookie(request.headers.get("cookie"));

        const result = await provisionFreeServerForUser({
          claims,
          planId: parsed.data.planId,
          eggId: parsed.data.eggId,
          serverName: nameCheck.name,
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
