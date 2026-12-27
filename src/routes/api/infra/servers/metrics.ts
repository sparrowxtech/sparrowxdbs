import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/metrics")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/lib/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/lib/server/db-auth.server"
          );

          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-metrics:${ip}`, 60, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          const url = new URL(request.url);
          const serverId = url.searchParams.get("serverId")?.trim() || "";
          const rawTf = url.searchParams.get("timeframe")?.trim() || "hour";
          const timeframe: "hour" | "day" | "week" =
            rawTf === "day" || rawTf === "week" ? rawTf : "hour";

          if (!serverId) {
            return Response.json(
              { ok: false, error: "Missing serverId parameter." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { getProxmoxVmRrdMetrics } = await import("@/lib/server/proxmox.server");
          const result = await getProxmoxVmRrdMetrics(serverId, timeframe, {
            email: claims?.email,
            isAdmin,
          });
          let safePayload = result;
          if (!isAdmin && !result.ok && result.error) {
            const { sanitizePublicErrorMessage } = await import(
              "@/lib/server/tenant-security.server"
            );
            safePayload = {
              ...result,
              error: sanitizePublicErrorMessage(
                result.error,
                "Failed to fetch live compute telemetry.",
              ),
            };
          }

          return Response.json(safePayload, {
            status: safePayload.ok ? 200 : safePayload.statusCode || 400,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to fetch live telemetry." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
