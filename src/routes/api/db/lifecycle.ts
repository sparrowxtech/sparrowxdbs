import { createFileRoute } from "@tanstack/react-router";

type LifecycleAction =
  | "rotate_password"
  | "backup"
  | "export_sql"
  | "list_backups"
  | "upgrade_plan"
  | "suspend"
  | "resume"
  | "deprovision"
  | "list_audit";

const ALLOWED_ACTIONS = new Set<LifecycleAction>([
  "rotate_password",
  "backup",
  "export_sql",
  "list_backups",
  "upgrade_plan",
  "suspend",
  "resume",
  "deprovision",
  "list_audit",
]);

export const Route = createFileRoute("/api/db/lifecycle")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          authorizeDbRequest,
          extractClientIp,
        } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const ip = extractClientIp(request);
        const rate = await checkRedisRateLimit(`lifecycle:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        let body: {
          action?: LifecycleAction;
          dbName?: string;
          email?: string;
          planId?: string;
          label?: string;
        };
        try {
          body = await request.json();
        } catch {
          return Response.json(
            { ok: false, error: "Invalid JSON payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const action = typeof body.action === "string" ? (body.action.trim() as LifecycleAction) : undefined;
        const dbName = typeof body.dbName === "string" ? body.dbName.trim() : "";
        const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : undefined;
        const safeLabel =
          typeof body.label === "string" && body.label.trim()
            ? body.label.trim().slice(0, 64)
            : "Manual Snapshot";
        const safePlanId =
          typeof body.planId === "string" ? body.planId.trim().slice(0, 32) : "";

        if (!action) {
          return Response.json(
            { ok: false, error: "action is required" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        if (!ALLOWED_ACTIONS.has(action)) {
          return Response.json(
            { ok: false, error: `Unsupported action: ${action.slice(0, 40)}` },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        if (action !== "list_audit" && !dbName) {
          return Response.json(
            { ok: false, error: `dbName is required for action "${action}"` },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const auth = await authorizeDbRequest(request, {
          requireAdmin: action === "list_audit" && !dbName,
          ...(email ? { targetEmail: email } : {}),
        });
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const actor =
          auth.actorEmail ||
          (auth.actorId === "studio-user" || auth.isAdmin ? email || auth.actorId : auth.actorId);

        try {
          const provisioner = await import("@/services/database/server/pg-provisioner.server");

          switch (action) {
            case "rotate_password": {
              const creds = await provisioner.rotateProvisionedDbPassword(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, ...creds }, { headers: { "Cache-Control": "no-store" } });
            }
            case "backup": {
              const snapshot = await provisioner.createDatabaseSnapshot(
                dbName,
                actor,
                safeLabel,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, snapshot }, { headers: { "Cache-Control": "no-store" } });
            }
            case "export_sql": {
              const dump = await provisioner.exportTenantDatabaseSql(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json(
                { ok: true, ...dump },
                { headers: { "Cache-Control": "no-store" } },
              );
            }
            case "list_backups": {
              const snapshots = await provisioner.listDatabaseSnapshots(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, snapshots }, { headers: { "Cache-Control": "no-store" } });
            }
            case "upgrade_plan": {
              if (!safePlanId) {
                return Response.json(
                  { ok: false, error: "planId is required for upgrade_plan" },
                  { status: 400, headers: { "Cache-Control": "no-store" } },
                );
              }
              const targetPlan = safePlanId.toLowerCase();
              const isFreePlan =
                targetPlan === "db-free" || targetPlan === "free" || targetPlan === "sandbox";
              if (!auth.isAdmin && !isFreePlan) {
                const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
                const ent = await hasServiceEntitlement(request, "db");
                if (!ent.allowed) {
                  return Response.json(
                    {
                      ok: false,
                      error:
                        "Active Cloud DB subscription required to upgrade plans. Contact SparrowX on Discord or WhatsApp to activate.",
                    },
                    { status: 402, headers: { "Cache-Control": "no-store" } },
                  );
                }
              }
              const updated = await provisioner.updateDatabasePlanOrStatus(
                dbName,
                { planId: safePlanId },
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "billing",
                severity: "info",
                service: "SparrowX Cloud DB",
                title: `DB Plan Updated · ${dbName} -> ${safePlanId}`,
                ip,
                fields: { Database: dbName, Plan: safePlanId, Actor: actor },
              });
              return Response.json({ ok: true, database: updated }, { headers: { "Cache-Control": "no-store" } });
            }
            case "suspend": {
              const updated = await provisioner.updateDatabasePlanOrStatus(
                dbName,
                { status: "Suspended" },
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, database: updated }, { headers: { "Cache-Control": "no-store" } });
            }
            case "resume": {
              if (!auth.isAdmin) {
                return Response.json(
                  {
                    ok: false,
                    error: "Resuming a suspended database requires administrator review.",
                  },
                  { status: 403, headers: { "Cache-Control": "no-store" } },
                );
              }
              const updated = await provisioner.updateDatabasePlanOrStatus(
                dbName,
                { status: "Active" },
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, database: updated }, { headers: { "Cache-Control": "no-store" } });
            }
            case "deprovision": {
              const result = await provisioner.deprovisionDatabase(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "medium",
                service: "SparrowX Cloud DB",
                title: `DB Deprovisioned · ${dbName}`,
                ip,
                fields: { Database: dbName, Actor: actor },
              });
              return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
            }
            case "list_audit": {
              const logs = await provisioner.listDbAuditLogs(
                dbName || undefined,
                50,
                auth.actorEmail,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, logs }, { headers: { "Cache-Control": "no-store" } });
            }
            default:
              return Response.json(
                { ok: false, error: `Unsupported action: ${String(action)}` },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
          }
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 503;
          const message =
            status < 500
              ? sanitizePublicErrorMessage(
                  err,
                  "We ran into an error with your database request. Please try again or contact support.",
                )
              : "Database lifecycle service temporarily unavailable.";
          return Response.json(
            { ok: false, error: message },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
