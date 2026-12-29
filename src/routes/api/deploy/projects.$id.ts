import { createFileRoute } from "@tanstack/react-router";
import { ZodError } from "zod";

const NO_STORE = { "Cache-Control": "no-store" };

function parseObjectBody(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export const Route = createFileRoute("/api/deploy/projects/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }

          const { getProjectControlPlane } = await import("@/services/deploy/server/deploy-store.server");
          const data = await getProjectControlPlane(params.id, auth.actor);
          if (!data) {
            return Response.json(
              { ok: false, error: "Project not found." },
              { status: 404, headers: NO_STORE },
            );
          }
          return Response.json({ ok: true, ...data }, { headers: NO_STORE });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to load project." },
            { status: 500, headers: NO_STORE },
          );
        }
      },

      POST: async ({ request, params }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }

          let body: Record<string, unknown> | null = null;
          try {
            body = parseObjectBody(await request.json());
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: NO_STORE },
            );
          }
          if (!body) {
            return Response.json(
              { ok: false, error: "Request body must be a JSON object." },
              { status: 400, headers: NO_STORE },
            );
          }
          const action = String(body.action || "");
          const store = await import("@/services/deploy/server/deploy-store.server");

          if (
            action === "redeploy" ||
            action === "rollback" ||
            action === "start" ||
            action === "stop" ||
            action === "restart" ||
            action === "cancel"
          ) {
            const res = await store.runProjectLifecycleAction(
              params.id,
              action,
              auth.actor,
              typeof body.targetDeploymentId === "string" ? body.targetDeploymentId : undefined,
            );
            const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
            const { extractClientIp } = await import("@/services/database/server/db-auth.server");
            emitServerTelemetry({
              category: "deploy",
              severity: "info",
              service: "SparrowX Deploy",
              title: `Deployment action: ${action}`,
              ip: extractClientIp(request),
              fields: {
                "Project ID": params.id,
                Action: action,
                Actor: auth.actor.email,
              },
            });
            return Response.json(res, { headers: NO_STORE });
          }

          if (action === "bulk-env" && Array.isArray(body.envVars)) {
            const envVars = await store.upsertEnvVarsForProject(
              params.id,
              body.envVars,
              auth.actor,
            );
            return Response.json({ ok: true, envVars }, { headers: NO_STORE });
          }

          if (action === "reveal-env" && typeof body.envId === "string") {
            const revealed = await store.revealEnvVarForProject(params.id, body.envId, auth.actor);
            if (!revealed) {
              return Response.json(
                { ok: false, error: "Environment variable not found." },
                { status: 404, headers: NO_STORE },
              );
            }
            return Response.json({ ok: true, envVar: revealed }, { headers: NO_STORE });
          }

          if (action === "remove-env" && typeof body.envId === "string") {
            await store.removeEnvVarForProject(params.id, body.envId, auth.actor);
            return Response.json({ ok: true }, { headers: NO_STORE });
          }

          return Response.json(
            { ok: false, error: "Unsupported project action." },
            { status: 400, headers: NO_STORE },
          );
        } catch (err) {
          if (err instanceof ZodError) {
            return Response.json(
              { ok: false, error: err.issues[0]?.message || "Validation failed." },
              { status: 400, headers: NO_STORE },
            );
          }
          const code =
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code || "")
              : "";
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const msg = sanitizePublicErrorMessage(
            err,
            "We ran into an error performing this action. Please try again or contact support.",
          );
          return Response.json(
            { ok: false, ...(code ? { code } : {}), error: msg },
            { status: code === "FORBIDDEN" ? 403 : 400, headers: NO_STORE },
          );
        }
      },

      PATCH: async ({ request, params }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }
          let body: Record<string, unknown> | null = null;
          try {
            body = parseObjectBody(await request.json());
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: NO_STORE },
            );
          }
          if (!body) {
            return Response.json(
              { ok: false, error: "Request body must be a JSON object." },
              { status: 400, headers: NO_STORE },
            );
          }
          const { updateProjectSettingsForActor } =
            await import("@/services/deploy/server/deploy-store.server");
          const project = await updateProjectSettingsForActor(params.id, body, auth.actor);
          return Response.json({ ok: true, project }, { headers: NO_STORE });
        } catch (err) {
          if (err instanceof ZodError) {
            return Response.json(
              { ok: false, error: err.issues[0]?.message || "Invalid settings." },
              { status: 400, headers: NO_STORE },
            );
          }
          const code =
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code || "")
              : "";
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            {
              ok: false,
              ...(code ? { code } : {}),
              error: sanitizePublicErrorMessage(
                err,
                "We ran into an error updating settings. Please try again or contact support.",
              ),
            },
            { status: code === "FORBIDDEN" ? 403 : 400, headers: NO_STORE },
          );
        }
      },

      DELETE: async ({ request, params }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }
          const { deleteProjectForActor } = await import("@/services/deploy/server/deploy-store.server");
          const result = await deleteProjectForActor(params.id, auth.actor);
          if (result.deleted) {
            const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
            const { extractClientIp } = await import("@/services/database/server/db-auth.server");
            emitServerTelemetry({
              category: "deploy",
              severity: "medium",
              service: "SparrowX Deploy",
              title: `Project deleted · ${params.id}`,
              ip: extractClientIp(request),
              fields: { "Project ID": params.id, Actor: auth.actor.email },
            });
          }
          return Response.json({ ok: true, ...result }, { headers: NO_STORE });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to delete project." },
            { status: 500, headers: NO_STORE },
          );
        }
      },
    },
  },
});
