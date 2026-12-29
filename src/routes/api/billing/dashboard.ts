import { createFileRoute } from "@tanstack/react-router";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export const Route = createFileRoute("/api/billing/dashboard")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-dashboard:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json(
            { ok: false, error: "Authentication required." },
            { status: 401, headers: NO_STORE },
          );
        }

        try {
          const { getClientBillingDashboard, getPaymenterRemoteConfig } = await import(
            "@/services/billing/server/paymenter-engine.server"
          );
          const [dashboard, isAdmin] = await Promise.all([
            getClientBillingDashboard(claims.email),
            isActiveAdminClaims(claims),
          ]);
          return Response.json(
            {
              ok: true,
              isAdmin,
              source: dashboard.source ?? "native",
              remoteConfigured: dashboard.remoteConfigured ?? getPaymenterRemoteConfig() !== null,
              ...dashboard,
            },
            { headers: NO_STORE },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Unable to load billing dashboard." },
            { status: 500, headers: NO_STORE },
          );
        }
      },
    },
  },
});
