import { createFileRoute } from "@tanstack/react-router";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const Route = createFileRoute("/api/db/provision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          authorizeDbRequest,
          extractClientIp,
        } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const ip = extractClientIp(request);
        const rate = await checkRedisRateLimit(`provision:${ip}`, 12, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        let body: {
          tenantId?: string;
          userId?: string;
          email?: string;
          projectName?: string;
          planId?: string;
        };
        try {
          body = await request.json();
        } catch {
          return Response.json(
            { ok: false, error: "Invalid JSON payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
        const userId = typeof body.userId === "string" ? body.userId.trim() : "";
        const projectName =
          typeof body.projectName === "string" ? body.projectName.trim().slice(0, 64) || undefined : undefined;
        const planId =
          typeof body.planId === "string" ? body.planId.trim().slice(0, 32) || undefined : undefined;

        if (!EMAIL_RE.test(email) || !tenantId || !userId) {
          return Response.json(
            { ok: false, error: "tenantId, userId, and valid email are required" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const auth = await authorizeDbRequest(request, {
          targetTenantId: tenantId,
          targetEmail: email,
        });
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          const { provisionSeparateUserDatabase } = await import(
            "@/services/database/server/pg-provisioner.server"
          );
          const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");

          // Security (C-08): never fall back to client-supplied email/tenantId for non-admins
          if (!auth.isAdmin && (!auth.actorEmail || !auth.tenantId)) {
            return Response.json(
              { ok: false, error: "Verified Master SSO tenant identity required." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          // Strict launch policy: only file/passwd/game have free access.
          // Cloud DB requires a verified active `db` entitlement for all non-admin callers.
          const normalizedPlan = (planId || "db-pro").toLowerCase();
          if (!auth.isAdmin) {
            const ent = await hasServiceEntitlement(request, "db");
            if (!ent.allowed) {
              emitServerTelemetry({
                category: "security",
                severity: "medium",
                service: "PostgreSQL Provisioner",
                title: `Blocked unentitled DB provision attempt (${normalizedPlan})`,
                ip,
                fields: { Email: auth.actorEmail, Plan: normalizedPlan },
              });
              return Response.json(
                {
                  ok: false,
                  code: "SUBSCRIPTION_REQUIRED",
                  error:
                    "Active Cloud DB plan required. Select a plan and complete payment to access Cloud DB.",
                },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          const scopedEmail = auth.isAdmin ? email : auth.actorEmail!;
          const scopedTenantId = auth.isAdmin ? tenantId : auth.tenantId!;
          const scopedUserId =
            !auth.isAdmin && auth.actorId && auth.actorId !== "studio-user"
              ? auth.actorId
              : userId;
          const database = await provisionSeparateUserDatabase({
            tenantId: scopedTenantId,
            userId: scopedUserId,
            email: scopedEmail,
            projectName,
            planId,
            isAdminOverride: auth.isAdmin,
            actorIp: ip,
          });
          emitServerTelemetry({
            category: "billing",
            severity: "info",
            service: "SparrowX Cloud DB",
            title: `PostgreSQL Database Provisioned · ${database.dbName}`,
            ip,
            fields: {
              Database: database.dbName,
              Email: scopedEmail,
              Tenant: scopedTenantId,
              Plan: normalizedPlan,
            },
          });
          return Response.json({ ok: true, database }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 503;
          const message = err instanceof Error ? err.message : "Database provisioning failed";
          const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          void sendDiscordTelemetry({
            category: "error",
            severity: status >= 500 ? "critical" : "medium",
            service: "PostgreSQL Provisioner",
            title: `DB Provisioning Failed (${status})`,
            description: message,
            ip,
            fields: { Email: email, TenantId: tenantId, Plan: planId || "free" },
          });
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const clientMessage =
            status < 500
              ? sanitizePublicErrorMessage(
                  err,
                  "We ran into an error provisioning your database. Please try again or contact support.",
                )
              : "Database provisioning temporarily unavailable.";
          return Response.json(
            { ok: false, error: clientMessage },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
