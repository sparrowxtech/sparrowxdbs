import { createFileRoute } from "@tanstack/react-router";
import { ZodError } from "zod";
import { attachDomainSchema } from "@/services/deploy/server/deploy-crypto.server";

const NO_STORE = { "Cache-Control": "no-store" };

export const Route = createFileRoute("/api/deploy/domains")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }
          const { listDomainsForActor, getDeployHostDomain, DEPLOY_TXT_VERIFY_PREFIX } =
            await import("@/services/deploy/server/deploy-store.server");
          const domains = await listDomainsForActor(auth.actor);
          return Response.json(
            {
              ok: true,
              domains,
              cnameTarget: `deploy.${getDeployHostDomain()}`,
              txtPrefix: DEPLOY_TXT_VERIFY_PREFIX,
              edgeIp: process.env.SPARROWX_PUBLIC_IP?.trim() || "139.99.131.135",
            },
            { headers: NO_STORE },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to load domains." },
            { status: 500, headers: NO_STORE },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: NO_STORE },
            );
          }
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: NO_STORE },
            );
          }
          const parsed = attachDomainSchema.parse(body);
          const { attachDomainForActor } = await import("@/services/deploy/server/deploy-store.server");
          const domain = await attachDomainForActor(parsed.projectId, parsed.domain, auth.actor);
          return Response.json({ ok: true, domain }, { status: 201, headers: NO_STORE });
        } catch (err) {
          if (err instanceof ZodError) {
            return Response.json(
              { ok: false, error: err.issues[0]?.message || "Invalid domain." },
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
          if (code === "CUSTOM_DOMAIN_PAID_ONLY") {
            return Response.json(
              {
                ok: false,
                code: "CUSTOM_DOMAIN_PAID_ONLY",
                error: sanitizePublicErrorMessage(err, "Custom domains require a Paid Plan."),
              },
              { status: 403, headers: NO_STORE },
            );
          }
          if (code === "DOMAIN_ALREADY_EXISTS") {
            return Response.json(
              {
                ok: false,
                code: "DOMAIN_ALREADY_EXISTS",
                error: sanitizePublicErrorMessage(err, "Domain is already registered."),
              },
              { status: 409, headers: NO_STORE },
            );
          }
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "Failed to add domain.") },
            { status: 400, headers: NO_STORE },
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
              { status: 401, headers: NO_STORE },
            );
          }
          let body: { domainId?: unknown };
          try {
            body = (await request.json()) as { domainId?: unknown };
          } catch {
            return Response.json(
              { ok: false, error: "Invalid JSON request body." },
              { status: 400, headers: NO_STORE },
            );
          }
          const domainId = typeof body?.domainId === "string" ? body.domainId.trim() : "";
          if (!domainId || !/^[a-zA-Z0-9_-]{3,80}$/.test(domainId)) {
            return Response.json(
              { ok: false, error: "A valid domainId is required." },
              { status: 400, headers: NO_STORE },
            );
          }
          const { verifyDomainDnsForActor } = await import("@/services/deploy/server/deploy-store.server");
          const res = await verifyDomainDnsForActor(domainId, auth.actor);
          return Response.json({ ok: true, ...res }, { headers: NO_STORE });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "DNS check failed.") },
            { status: 400, headers: NO_STORE },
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
              { status: 401, headers: NO_STORE },
            );
          }
          const url = new URL(request.url);
          const id = (url.searchParams.get("id") || "").trim();
          if (!id || !/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
            return Response.json(
              { ok: false, error: "Valid domain id is required." },
              { status: 400, headers: NO_STORE },
            );
          }
          const { removeDomainForActor } = await import("@/services/deploy/server/deploy-store.server");
          const deleted = await removeDomainForActor(id, auth.actor);
          return Response.json({ ok: true, deleted }, { headers: NO_STORE });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to remove domain." },
            { status: 500, headers: NO_STORE },
          );
        }
      },
    },
  },
});
