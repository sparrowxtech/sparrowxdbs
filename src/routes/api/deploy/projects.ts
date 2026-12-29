import { createFileRoute } from "@tanstack/react-router";
import { ZodError } from "zod";

export const Route = createFileRoute("/api/deploy/projects")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const url = new URL(request.url);
          const checkSlug = url.searchParams.get("checkSlug");
          const store = await import("@/services/deploy/server/deploy-store.server");
          if (checkSlug !== null) {
            const available = await store.isSlugAvailable(checkSlug);
            return Response.json(
              { ok: true, slug: checkSlug, available },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const data = await store.listProjectsForActor(auth.actor);
          return Response.json({ ok: true, ...data }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to list deploy projects" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`deploy-post:${ip}`, 15, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required to deploy projects." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (auth.actor.role !== "admin") {
            const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
            const ent = await hasServiceEntitlement(request, "deploy");
            if (!ent.allowed) {
              return Response.json(
                {
                  ok: false,
                  code: "SUBSCRIPTION_REQUIRED",
                  error:
                    "Active SparrowX Deploy PaaS plan required. Select a plan and complete payment to deploy projects.",
                },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          const { runDeploySecurityGate } = await import("@/services/auth/server/anti-alt.server");
          const secGate = await runDeploySecurityGate({
            request,
            actorEmail: auth.actor.email,
            actorRole: auth.actor.role,
            clientIp: ip,
          });
          const secHeaders: Record<string, string> = { "Cache-Control": "no-store" };
          if (secGate.setCookieHeader) secHeaders["Set-Cookie"] = secGate.setCookieHeader;
          if (!secGate.allowed) {
            return Response.json(
              { ok: false, code: secGate.code, error: secGate.error },
              { status: 403, headers: secHeaders },
            );
          }

          let body: Record<string, unknown>;
          try {
            const rawBody = await request.json();
            if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
              return Response.json(
                { ok: false, error: "Request body must be a JSON object." },
                { status: 400, headers: secHeaders },
              );
            }
            body = rawBody as Record<string, unknown>;
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: secHeaders },
            );
          }
          const store = await import("@/services/deploy/server/deploy-store.server");

          if (body.action === "redeploy" && typeof body.id === "string") {
            const result = await store.runProjectLifecycleAction(body.id, "redeploy", auth.actor);
            if (result && (result as { ok?: boolean }).ok !== false) {
              void import("@/services/platform/server/discord-webhook.server")
                .then(({ emitServerTelemetry }) =>
                  emitServerTelemetry({
                    category: "deploy",
                    severity: "info",
                    service: "SparrowX Deploy PaaS",
                    title: `Project Redeployed — ${body.id}`,
                    ip,
                    fields: {
                      "Project ID": body.id,
                      Action: "redeploy",
                      Source: auth.actor.role === "admin" ? "Admin / Manual" : "Dashboard",
                      Actor: auth.actor.email,
                    },
                    dedupeKey: `paas-redeploy:${body.id}:${Date.now()}`,
                  }),
                )
                .catch(() => {});
            }
            return Response.json({ ...result }, { headers: secHeaders });
          }

          const created = await store.createProjectForActor(body, auth.actor);
          const createdProject = (created as { project?: { id?: string; name?: string; slug?: string } }).project;
          void import("@/services/platform/server/discord-webhook.server")
            .then(({ emitServerTelemetry }) =>
              emitServerTelemetry({
                category: "deploy",
                severity: "info",
                service: "SparrowX Deploy PaaS",
                title: `Project Deployed — ${createdProject?.name || String(body.name || "New Project")}`,
                ip,
                fields: {
                  "Project ID": createdProject?.id || "pending",
                  Project: createdProject?.name || String(body.name || "New Project"),
                  Slug: createdProject?.slug || "—",
                  Action: "create",
                  Source: auth.actor.role === "admin" ? "Admin / Manual" : "Dashboard",
                  Actor: auth.actor.email,
                },
                dedupeKey: `paas-deploy:${createdProject?.id || createdProject?.name || Date.now()}`,
              }),
            )
            .catch(() => {});
          return Response.json({ ok: true, ...created }, { status: 201, headers: secHeaders });
        } catch (err) {
          if (err instanceof ZodError) {
            return Response.json(
              { ok: false, error: err.issues[0]?.message || "Invalid project configuration." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const message = sanitizePublicErrorMessage(
            err,
            "We ran into an error creating this deployment. Please try again or contact support.",
          );
          if (
            err &&
            typeof err === "object" &&
            "code" in err &&
            (err as { code?: string }).code === "FREE_DEPLOY_SLOTS_FULL"
          ) {
            const q = err as { used?: number; cap?: number };
            return Response.json(
              {
                ok: false,
                code: "FREE_DEPLOY_SLOTS_FULL",
                used: q.used ?? 60,
                cap: q.cap ?? 60,
                error: message,
              },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (
            err &&
            typeof err === "object" &&
            "code" in err &&
            (err as { code?: string }).code === "FREE_PROJECT_LIMIT_REACHED"
          ) {
            const q = err as { used?: number; limit?: number };
            return Response.json(
              {
                ok: false,
                code: "FREE_PROJECT_LIMIT_REACHED",
                projectLimit: q.limit ?? 3,
                projectsUsed: q.used ?? 3,
                error: message,
              },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          return Response.json(
            { ok: false, error: message },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      PATCH: async ({ request }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (auth.actor.role !== "admin") {
            const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
            const ent = await hasServiceEntitlement(request, "deploy");
            if (!ent.allowed) {
              return Response.json(
                {
                  ok: false,
                  code: "SUBSCRIPTION_REQUIRED",
                  error:
                    "Active SparrowX Deploy PaaS plan required. Select a plan and complete payment to manage projects.",
                },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          let body: Record<string, unknown>;
          try {
            const rawBody = await request.json();
            if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
              return Response.json(
                { ok: false, error: "Request body must be a JSON object." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            body = rawBody as Record<string, unknown>;
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const id = typeof body.id === "string" ? body.id.trim() : "";
          if (!id) {
            return Response.json(
              { ok: false, error: "Project id is required" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const store = await import("@/services/deploy/server/deploy-store.server");

          if (body.action === "attach-domain" && typeof body.domain === "string") {
            const domain = await store.attachDomainForActor(id, body.domain, auth.actor);
            return Response.json(
              { ok: true, domain },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "add-env" && typeof body.key === "string") {
            const envVars = await store.upsertEnvVarsForProject(
              id,
              [
                {
                  key: body.key,
                  value: typeof body.value === "string" ? body.value : "",
                  target: typeof body.target === "string" ? body.target : "Production",
                },
              ],
              auth.actor,
            );
            return Response.json(
              { ok: true, envVars },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.action === "remove-env" && typeof body.envId === "string") {
            await store.removeEnvVarForProject(id, body.envId, auth.actor);
            return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
          }

          return Response.json(
            { ok: false, error: "Unsupported patch action" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          if (err instanceof ZodError) {
            return Response.json(
              { ok: false, error: err.issues[0]?.message || "Invalid project update." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const message = sanitizePublicErrorMessage(
            err,
            "We ran into an error updating this project. Please try again or contact support.",
          );
          const code =
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code || "")
              : "";
          if (code === "CUSTOM_DOMAIN_PAID_ONLY") {
            return Response.json(
              { ok: false, code: "CUSTOM_DOMAIN_PAID_ONLY", error: message },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (code === "DOMAIN_ALREADY_EXISTS") {
            return Response.json(
              { ok: false, code: "DOMAIN_ALREADY_EXISTS", error: message },
              { status: 409, headers: { "Cache-Control": "no-store" } },
            );
          }
          return Response.json(
            { ok: false, error: message },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const url = new URL(request.url);
          const id = (url.searchParams.get("id") || "").trim();
          if (!id) {
            return Response.json(
              { ok: false, error: "Project id is required" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { deleteProjectForActor } = await import("@/services/deploy/server/deploy-store.server");
          const result = await deleteProjectForActor(id, auth.actor);
          return Response.json(
            { ok: true, ...result },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to delete project" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
