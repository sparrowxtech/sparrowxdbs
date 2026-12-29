import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/system/config-status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const [{ isActiveAdminClaims, readMasterSsoFromRequest }, { checkDbRateLimit, extractClientIp, hasValidAdminKey }, { getSystemConfigStatus }] =
          await Promise.all([
            import("@/services/auth/server/master-sso.server"),
            import("@/services/database/server/db-auth.server"),
            import("@/services/platform/server/system-config-status.server"),
          ]);
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`system-config-status:${ip}`, 40, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }
        const isAdminKey = hasValidAdminKey(request);
        const claims = isAdminKey ? null : await readMasterSsoFromRequest(request);
        const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
        return Response.json(getSystemConfigStatus({ isAdmin }), {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            Pragma: "no-cache",
          },
        });
      },
    },
  },
});
