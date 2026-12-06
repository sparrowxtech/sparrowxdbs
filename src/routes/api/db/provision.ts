import { createFileRoute } from "@tanstack/react-router";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const Route = createFileRoute("/api/db/provision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          authorizeDbRequest,
          checkDbRateLimit,
          extractClientIp,
        } = await import("@/lib/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`provision:${ip}`, 12, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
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
            { status: 400 },
          );
        }

        const email = String(body.email || "").trim().toLowerCase();
        const tenantId = String(body.tenantId || "").trim();
        const userId = String(body.userId || "").trim();
        const projectName = body.projectName ? String(body.projectName).trim() : undefined;
        const planId = body.planId ? String(body.planId).trim() : undefined;

        if (!EMAIL_RE.test(email) || !tenantId || !userId) {
          return Response.json(
            { ok: false, error: "tenantId, userId, and valid email are required" },
            { status: 400 },
          );
        }

        const auth = await authorizeDbRequest(request, {
          targetTenantId: tenantId,
          targetEmail: email,
        });
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401 },
          );
        }

        try {
          const { provisionSeparateUserDatabase } = await import(
            "@/lib/server/pg-provisioner.server"
          );
          const { hasServiceEntitlement } = await import("@/lib/server/entitlements.server");
          const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");

          // Security (C-08): never fall back to client-supplied email/tenantId for non-admins
          if (!auth.isAdmin && (!auth.actorEmail || !auth.tenantId)) {
            return Response.json(
              { ok: false, error: "Verified Master SSO tenant identity required." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          // Security (H-04): Paid DB plans require a verified `db` entitlement (admin & free tier allowed)
          const normalizedPlan = (planId || "db-free").toLowerCase();
          const isFreeTier =
            normalizedPlan === "db-free" || normalizedPlan === "free" || normalizedPlan === "sandbox";
          if (!auth.isAdmin && !isFreeTier) {
            const ent = await hasServiceEntitlement(request, "db");
            if (!ent.allowed) {
              emitServerTelemetry({
                category: "security",
                severity: "medium",
                service: "PostgreSQL Provisioner",
                title: `Blocked unentitled paid DB provision attempt (${normalizedPlan})`,
                ip,
                fields: { Email: auth.actorEmail, Plan: normalizedPlan },
              });
              return Response.json(
                {
                  ok: false,
                  error:
                    "Active Cloud DB subscription required for paid tiers. Contact SparrowX on Discord or WhatsApp for a demo and activation.",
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
            category: isFreeTier ? "deploy" : "billing",
            severity: "info",
            service: "SparrowX Cloud DB",
            title: `PostgreSQL Database Provisioned · ${database.dbName}`,
            ip,
            fields: {
              Database: database.dbName,
              Email: scopedEmail,
              Tenant: scopedTenantId,
              Plan: planId || "db-free",
            },
          });
          return Response.json({ ok: true, database });
        } catch (err) {
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 503;
          const message = err instanceof Error ? err.message : "Database provisioning failed";
          const { sendDiscordTelemetry } = await import("@/lib/server/discord-webhook.server");
          void sendDiscordTelemetry({
            category: "error",
            severity: status >= 500 ? "critical" : "medium",
            service: "PostgreSQL Provisioner",
            title: `DB Provisioning Failed (${status})`,
            description: message,
            ip,
            fields: { Email: email, TenantId: tenantId, Plan: planId || "free" },
          });
          const clientMessage =
            status < 500 && err instanceof Error
              ? err.message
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
