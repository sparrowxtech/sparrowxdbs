import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const ServiceActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle_auto_renew"),
    serviceId: z.string().trim().min(3).max(80),
    autoRenew: z.boolean(),
  }),
  z.object({
    action: z.literal("request_cancel"),
    serviceId: z.string().trim().min(3).max(80),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("renew_now"),
    serviceId: z.string().trim().min(3).max(80),
  }),
]);

export const Route = createFileRoute("/api/billing/services")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-services-get:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }
        try {
          const { listServicesForEmail } = await import("@/services/billing/server/paymenter-engine.server");
          const services = await listServicesForEmail(claims.email);
          return Response.json({ ok: true, services }, { headers: NO_STORE });
        } catch {
          return Response.json({ ok: false, error: "Failed to load services." }, { status: 500, headers: NO_STORE });
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-services-post:${ip}`, 25, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE });
        }
        const parsed = ServiceActionSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid request." },
            { status: 400, headers: NO_STORE },
          );
        }

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const input = parsed.data;
          if (input.action === "toggle_auto_renew") {
            const service = await eng.toggleServiceAutoRenew(input.serviceId, claims.email, input.autoRenew);
            return Response.json({ ok: true, service }, { headers: NO_STORE });
          }
          if (input.action === "request_cancel") {
            const service = await eng.requestServiceCancellation(
              input.serviceId,
              claims.email,
              input.reason || "Cancelled by client",
            );
            const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
            emitServerTelemetry({
              category: "billing",
              severity: "medium",
              service: "Paymenter Services",
              title: `Service cancellation requested · ${service.productName}`,
              ip,
              fields: {
                "Service ID": service.id,
                Email: claims.email,
                Reason: input.reason || "Cancelled by client",
              },
            });
            return Response.json({ ok: true, service }, { headers: NO_STORE });
          }
          const invoice = await eng.createRenewalInvoiceForService(input.serviceId, claims.email);
          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          emitServerTelemetry({
            category: "billing",
            severity: "info",
            service: "Paymenter Services",
            title: `Renewal invoice created · ${invoice.invoiceNumber}`,
            ip,
            fields: {
              "Service ID": input.serviceId,
              "Invoice ID": invoice.id,
              Email: claims.email,
              Amount: `₹${invoice.totalInr}`,
            },
          });
          return Response.json({ ok: true, invoice }, { headers: NO_STORE });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const raw = err instanceof Error ? err.message : "";
          const status = /forbidden/i.test(raw) ? 403 : /not found/i.test(raw) ? 404 : 400;
          const msg = sanitizePublicErrorMessage(
            err,
            "We ran into an error updating this service. Please try again or contact support.",
          );
          return Response.json({ ok: false, error: msg }, { status, headers: NO_STORE });
        }
      },
    },
  },
});
