import { createFileRoute } from "@tanstack/react-router";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export const Route = createFileRoute("/api/client/entitlements")({
  server: {
    handlers: {
      /**
       * GET → caller's own server-verified entitlements (401 when signed out).
       * GET ?email=<user> → admin-only inspection of another user's entitlements + grants.
       */
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`entitlements:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        try {
          const ent = await import("@/services/billing/server/entitlements.server");
          const self = await ent.getEntitlementsForRequest(request);
          if (!self.authenticated) {
            return Response.json(self, { status: 401, headers: NO_STORE });
          }
          const target = new URL(request.url).searchParams.get("email")?.trim().toLowerCase();
          if (target && target !== self.email) {
            if (!self.isAdmin) {
              return Response.json({ error: "Admin access required." }, { status: 403, headers: NO_STORE });
            }
            const services = await ent.resolveEntitlementsForEmail(target);
            return Response.json(
              { email: target, services, grants: ent.listGrantsForEmail(target) },
              { headers: NO_STORE },
            );
          }
          return Response.json(self, { headers: NO_STORE });
        } catch {
          return Response.json(
            { error: "Unable to verify subscriptions right now." },
            { status: 503, headers: NO_STORE },
          );
        }
      },

      /** Admin-only: grant or revoke service access (demo / trial / manual activation). */
      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`entitlements-admin:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json({ error: "Too many requests." }, { status: 429, headers: NO_STORE });
        }
        const ent = await import("@/services/billing/server/entitlements.server");
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
        const claims = await readMasterSsoFromRequest(request).catch(() => null);
        if (!claims) {
          return Response.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }
        if (!(await ent.isVerifiedAdmin(claims))) {
          emitServerTelemetry({
            category: "security",
            severity: "high",
            title: "Non-admin attempted to grant service entitlements",
            service: "SparrowX Entitlements",
            ip,
            fields: { Actor: claims.email },
          });
          return Response.json({ error: "Admin access required." }, { status: 403, headers: NO_STORE });
        }

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
        }
        if (!ent.isEntitledService(body.service)) {
          return Response.json(
            { error: `service must be one of: ${ent.ENTITLED_SERVICES.join(", ")}` },
            { status: 400, headers: NO_STORE },
          );
        }
        try {
          const grant = ent.upsertEntitlementGrant({
            email: String(body.email ?? ""),
            service: body.service,
            active: body.active !== false,
            plan: typeof body.plan === "string" ? body.plan : undefined,
            expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : undefined,
            note: typeof body.note === "string" ? body.note : undefined,
            grantedBy: claims.email,
          });
          emitServerTelemetry({
            category: "audit",
            severity: "medium",
            title: `Entitlement ${grant.active ? "granted" : "revoked"} · ${grant.service}`,
            service: "SparrowX Entitlements",
            fields: {
              User: grant.email,
              Service: grant.service,
              Plan: grant.plan ?? "—",
              Expires: grant.expiresAt ?? "no expiry",
              "Granted By": claims.email,
              Note: grant.note ?? "—",
            },
          });
          if (grant.active) {
            emitServerTelemetry({
              category: "billing",
              severity: "info",
              title: `Service activated by admin · ${grant.service}`,
              service: `SparrowX ${grant.service}`,
              fields: { Customer: grant.email, Plan: grant.plan ?? "Manual activation", Expires: grant.expiresAt ?? "no expiry" },
            });
          }
          return Response.json({ ok: true, grant }, { headers: NO_STORE });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { error: sanitizePublicErrorMessage(err, "Unable to save grant.") },
            { status: 400, headers: NO_STORE },
          );
        }
      },
    },
  },
});
