import { createFileRoute } from "@tanstack/react-router";

async function requireAdmin(request: Request): Promise<
  | { ok: true; email: string }
  | { ok: false; response: Response }
> {
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
    "@/services/auth/server/master-sso.server"
  );
  const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
    "@/services/database/server/db-auth.server"
  );
  const ip = extractClientIp(request);
  const rate = checkDbRateLimit(`infra-net-pulse:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
        },
      ),
    };
  }
  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);
  const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  if (!isAdmin) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Admin authorization required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true, email: claims?.email || "admin@sparrowx.net" };
}

export const Route = createFileRoute("/api/infra/network-pulse")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const { collectNetworkPulseReport } = await import(
            "@/services/infra/server/network-telemetry-reporter.server"
          );
          const report = await collectNetworkPulseReport();
          return Response.json(
            { ok: true, report },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to collect network pulse report." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const { dispatchNetworkPulseToDiscord } = await import(
            "@/services/infra/server/network-telemetry-reporter.server"
          );
          const result = await dispatchNetworkPulseToDiscord({ force: true });
          return Response.json(
            result,
            {
              status: result.ok ? 200 : 502,
              headers: { "Cache-Control": "no-store" },
            },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to dispatch network pulse webhook." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
