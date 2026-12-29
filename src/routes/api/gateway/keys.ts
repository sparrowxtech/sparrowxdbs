import { createFileRoute } from "@tanstack/react-router";
import type { GatewayKeyScope } from "@/services/gateway/server/gateway-api.server";

export const Route = createFileRoute("/api/gateway/keys")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { authorizeDbRequest, checkDbRateLimit, extractClientIp } = await import(
          "@/services/database/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`gw-keys-get:${ip}`, 40, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }
        const auth = await authorizeDbRequest(request);
        if (!auth.authorized || !auth.actorEmail) {
          return Response.json(
            { ok: false, error: "Authentication required." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }
        const { listGatewayApiKeysForOwner } = await import("@/services/gateway/server/gateway-api.server");
        const keys = listGatewayApiKeysForOwner(auth.actorEmail, auth.isAdmin);
        return Response.json({ ok: true, keys }, { headers: { "Cache-Control": "no-store" } });
      },

      POST: async ({ request }) => {
        const { authorizeDbRequest, checkDbRateLimit, extractClientIp } = await import(
          "@/services/database/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`gw-keys-post:${ip}`, 15, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }
        const auth = await authorizeDbRequest(request);
        if (!auth.authorized || !auth.actorEmail) {
          return Response.json(
            { ok: false, error: "Authentication required." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        if (!auth.isAdmin) {
          const { hasServiceEntitlement } = await import("@/services/billing/server/entitlements.server");
          const ent = await hasServiceEntitlement(request, "gateway");
          if (!ent.allowed) {
            return Response.json(
              {
                ok: false,
                code: "SUBSCRIPTION_REQUIRED",
                error:
                  "Active SparrowX API Gateway plan required. Select a plan and complete payment to generate API keys.",
              },
              { status: 402, headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        const body = (await request.json().catch(() => null)) as {
          dbName?: string;
          label?: string;
          scopes?: GatewayKeyScope[];
        } | null;

        let targetDbName = String(body?.dbName || "").trim();
        const { assertSafePgIdentifier, listProvisionedDatabases } = await import(
          "@/services/database/server/pg-provisioner.server"
        );
        if (!targetDbName) {
          const summary = await listProvisionedDatabases({
            userEmail: auth.actorEmail,
            ...(auth.tenantId ? { tenantId: auth.tenantId } : {}),
            isAdmin: auth.isAdmin,
          }).catch(() => ({ databases: [] }));
          targetDbName = summary.databases[0]?.dbName || "";
        }
        if (!targetDbName) {
          return Response.json(
            {
              ok: false,
              error: "Provision a SparrowX Cloud DB first (on db.sparrowx.net) before creating a database API key.",
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          assertSafePgIdentifier(targetDbName);
          // Verify caller actually owns targetDbName unless verified admin
          if (!auth.isAdmin) {
            const owned = await listProvisionedDatabases({
              userEmail: auth.actorEmail,
              ...(auth.tenantId ? { tenantId: auth.tenantId } : {}),
              isAdmin: false,
            });
            if (!owned.databases.some((d) => d.dbName === targetDbName)) {
              return Response.json(
                { ok: false, error: `Forbidden: you do not own database ${targetDbName}.` },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          const { createGatewayApiKey } = await import("@/services/gateway/server/gateway-api.server");
          const created = await createGatewayApiKey({
            ownerEmail: auth.actorEmail,
            tenantId: auth.tenantId ?? null,
            dbName: targetDbName,
            label: body?.label,
            scopes: body?.scopes,
          });
          return Response.json(
            { ok: true, key: created.key, rawSecret: created.rawSecret },
            { status: 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            {
              ok: false,
              error: sanitizePublicErrorMessage(err, "Failed to create API key."),
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        const { authorizeDbRequest } = await import("@/services/database/server/db-auth.server");
        const auth = await authorizeDbRequest(request);
        if (!auth.authorized || !auth.actorEmail) {
          return Response.json(
            { ok: false, error: "Authentication required." },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }
        const url = new URL(request.url);
        const id = url.searchParams.get("id")?.trim() || "";
        if (!id) {
          return Response.json(
            { ok: false, error: "Missing key id." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
        try {
          const { revokeGatewayApiKey } = await import("@/services/gateway/server/gateway-api.server");
          const revoked = await revokeGatewayApiKey(id, auth.actorEmail, auth.isAdmin);
          if (!revoked) {
            return Response.json(
              { ok: false, error: "API key not found." },
              { status: 404, headers: { "Cache-Control": "no-store" } },
            );
          }
          return Response.json({ ok: true, revokedId: id }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "Forbidden.") },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
