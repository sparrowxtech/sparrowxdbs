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

export const Route = createFileRoute("/api/db/lifecycle")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          authorizeDbRequest,
          checkDbRateLimit,
          extractClientIp,
        } = await import("@/lib/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`lifecycle:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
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
            { status: 400 },
          );
        }

        const action = body.action;
        const dbName = String(body.dbName || "").trim();
        const email = body.email ? String(body.email).trim().toLowerCase() : undefined;

        if (!action) {
          return Response.json(
            { ok: false, error: "action is required" },
            { status: 400 },
          );
        }

        if (action !== "list_audit" && !dbName) {
          return Response.json(
            { ok: false, error: `dbName is required for action "${action}"` },
            { status: 400 },
          );
        }

        const auth = await authorizeDbRequest(request, {
          requireAdmin: action === "list_audit" && !dbName,
          ...(email ? { targetEmail: email } : {}),
        });
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401 },
          );
        }

        const actor =
          auth.actorEmail ||
          (auth.actorId === "studio-user" || auth.isAdmin ? email || auth.actorId : auth.actorId);

        try {
          const provisioner = await import("@/lib/server/pg-provisioner.server");

          switch (action) {
            case "rotate_password": {
              const creds = await provisioner.rotateProvisionedDbPassword(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, ...creds });
            }
            case "backup": {
              const snapshot = await provisioner.createDatabaseSnapshot(
                dbName,
                actor,
                body.label || "Manual Snapshot",
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, snapshot });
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
              return Response.json({ ok: true, snapshots });
            }
            case "upgrade_plan": {
              if (!body.planId) {
                return Response.json(
                  { ok: false, error: "planId is required for upgrade_plan" },
                  { status: 400 },
                );
              }
              const targetPlan = body.planId.trim().toLowerCase();
              const isFreePlan =
                targetPlan === "db-free" || targetPlan === "free" || targetPlan === "sandbox";
              if (!auth.isAdmin && !isFreePlan) {
                const { hasServiceEntitlement } = await import("@/lib/server/entitlements.server");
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
                { planId: body.planId },
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");
              emitServerTelemetry({
                category: "billing",
                severity: "info",
                service: "SparrowX Cloud DB",
                title: `DB Plan Updated · ${dbName} -> ${body.planId}`,
                ip,
                fields: { Database: dbName, Plan: body.planId, Actor: actor },
              });
              return Response.json({ ok: true, database: updated });
            }
            case "suspend": {
              const updated = await provisioner.updateDatabasePlanOrStatus(
                dbName,
                { status: "Suspended" },
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, database: updated });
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
              return Response.json({ ok: true, database: updated });
            }
            case "deprovision": {
              const result = await provisioner.deprovisionDatabase(
                dbName,
                actor,
                auth.isAdmin,
                auth.tenantId,
              );
              const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "medium",
                service: "SparrowX Cloud DB",
                title: `DB Deprovisioned · ${dbName}`,
                ip,
                fields: { Database: dbName, Actor: actor },
              });
              return Response.json({ ok: true, ...result });
            }
            case "list_audit": {
              const logs = await provisioner.listDbAuditLogs(
                dbName || undefined,
                50,
                auth.actorEmail,
                auth.isAdmin,
                auth.tenantId,
              );
              return Response.json({ ok: true, logs });
            }
            default:
              return Response.json(
                { ok: false, error: `Unsupported action: ${String(action)}` },
                { status: 400 },
              );
          }
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/lib/server/tenant-security.server");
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
