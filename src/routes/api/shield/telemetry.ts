import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/shield/telemetry")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { authorizeDbRequest } = await import("@/lib/server/db-auth.server");
          const auth = await authorizeDbRequest(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: auth.reason || "Authentication required" },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }
          const url = new URL(request.url);
          const domain = url.searchParams.get("domain");
          // Non-admins must scope telemetry reads to a domain they own rather than dumping all tenants
          if (!auth.isAdmin && !domain) {
            return Response.json(
              { ok: false, error: "Specify a domain you own or sign in as administrator." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          const waf = await import("@/lib/server/edge-waf.server");
          if (!auth.isAdmin && domain) {
            const access = waf.canActorManageWafDomain(domain, auth);
            if (!access.allowed) {
              return Response.json(
                { ok: false, error: access.reason || "Forbidden: domain belongs to another account." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
          }
          const snapshot = await waf.getLiveWafTelemetry(domain, {
            isAdmin: auth.isAdmin,
            actorEmail: auth.actorEmail,
            actorTenantId: auth.tenantId,
          });
          return Response.json(snapshot, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          return Response.json(
            {
              ok: false,
              error: err instanceof Error ? err.message : "Failed to load Edge WAF telemetry",
            },
            { status: 500 },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const { authorizeDbRequest, extractClientIp } = await import("@/lib/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");
          const auth = await authorizeDbRequest(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: auth.reason || "Authentication required" },
              { status: 401 },
            );
          }

          const body = (await request.json().catch(() => null)) as {
            action?: "register_domain" | "update_policy" | "test_waf_block";
            domain?: string;
            wafMode?: "balanced" | "strict" | "monitor";
            edgeCheckEnabled?: boolean;
            sensorKey?: string;
          } | null;

          const action = body?.action || "update_policy";
          const domain = String(body?.domain || "").trim();
          if (!domain) {
            return Response.json(
              { ok: false, error: "domain is required" },
              { status: 400 },
            );
          }

          const waf = await import("@/lib/server/edge-waf.server");
          const normalizedDom = waf.normalizeWafDomain(domain);
          const access = waf.canActorManageWafDomain(normalizedDom, auth);
          if (!access.allowed) {
            emitServerTelemetry({
              category: "security",
              severity: "high",
              service: "SparrowX Shield WAF",
              title: `Unauthorized WAF policy mutation blocked (${normalizedDom})`,
              ip: extractClientIp(request),
              fields: { Actor: auth.actorEmail || auth.actorId, Action: action },
            });
            return Response.json(
              { ok: false, error: access.reason || "Forbidden: domain belongs to another account." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (action === "test_waf_block") {
            const ip = extractClientIp(request);
            const ua = request.headers.get("user-agent") || "SparrowX-SOC-Probe/1.0";
            const probe = await waf.runLiveWafTestProbe({ domain, ip, userAgent: ua });
            const telemetry = await waf.getLiveWafTelemetry(domain, {
              isAdmin: auth.isAdmin,
              actorEmail: auth.actorEmail,
              actorTenantId: auth.tenantId,
            });
            return Response.json({ ok: true, probe, telemetry });
          }

          const policy = waf.upsertDomainWafPolicy({
            domain,
            wafMode: body?.wafMode,
            edgeCheckEnabled: body?.edgeCheckEnabled,
            sensorKey: body?.sensorKey,
            ownerEmail: auth.actorEmail,
            ownerTenantId: auth.tenantId,
          });
          emitServerTelemetry({
            category: "audit",
            severity: "medium",
            service: "SparrowX Shield WAF",
            title: `WAF policy updated · ${policy.domain}`,
            ip: extractClientIp(request),
            fields: {
              Domain: policy.domain,
              Mode: policy.wafMode,
              "Edge Check": String(policy.edgeCheckEnabled),
              Actor: auth.actorEmail || auth.actorId,
            },
          });
          const telemetry = await waf.getLiveWafTelemetry(policy.domain, {
            isAdmin: auth.isAdmin,
            actorEmail: auth.actorEmail,
            actorTenantId: auth.tenantId,
          });
          return Response.json({ ok: true, policy, telemetry });
        } catch (err) {
          return Response.json(
            {
              ok: false,
              error: err instanceof Error ? err.message : "Failed to update Edge WAF policy",
            },
            { status: 500 },
          );
        }
      },
    },
  },
});
