import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { PayService } from "@/services/billing/server/sparrowx-pay.server";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const InvoiceActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("pay_with_coins"),
    invoiceId: z.string().trim().min(3).max(80),
  }),
  z.object({
    action: z.literal("apply_coupon"),
    invoiceId: z.string().trim().min(3).max(80),
    couponCode: z.string().trim().min(2).max(64),
  }),
  z.object({
    action: z.literal("create_gateway_order"),
    invoiceId: z.string().trim().min(3).max(80),
    method: z.enum(["upi", "binance_usdt_trc20", "binance_usdt_bep20"]),
  }),
]);

export const Route = createFileRoute("/api/billing/invoices")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-invoices-get:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }
        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const id = new URL(request.url).searchParams.get("id")?.trim();
          if (id) {
            const invoice = await eng.getInvoiceById(id);
            if (!invoice) {
              return Response.json({ ok: false, error: "Invoice not found." }, { status: 404, headers: NO_STORE });
            }
            const isAdmin = await isActiveAdminClaims(claims);
            if (!isAdmin && invoice.userEmail.toLowerCase() !== claims.email.toLowerCase()) {
              return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
            }
            return Response.json({ ok: true, invoice }, { headers: NO_STORE });
          }
          const invoices = await eng.listInvoicesForEmail(claims.email);
          return Response.json({ ok: true, invoices }, { headers: NO_STORE });
        } catch {
          return Response.json({ ok: false, error: "Failed to load invoices." }, { status: 500, headers: NO_STORE });
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-invoices-post:${ip}`, 25, 60_000);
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
        const parsed = InvoiceActionSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid request." },
            { status: 400, headers: NO_STORE },
          );
        }

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const input = parsed.data;
          if (input.action === "pay_with_coins") {
            const result = await eng.payInvoiceWithCoins(input.invoiceId, claims.email);
            if (!result.ok) {
              return Response.json(
                { ok: false, error: result.error, balance: result.balance, shortfall: result.shortfall },
                { status: result.status, headers: NO_STORE },
              );
            }
            return Response.json(result, { headers: NO_STORE });
          }

          if (input.action === "apply_coupon") {
            const invoice = await eng.applyCouponToInvoice(input.invoiceId, claims.email, input.couponCode);
            return Response.json({ ok: true, invoice }, { headers: NO_STORE });
          }

          // create_gateway_order: verify gateway enabled + ownership
          const gateways = await eng.listPaymentGateways();
          const gw = gateways.find((g) => g.id === input.method);
          if (!gw || !gw.enabled) {
            return Response.json(
              { ok: false, error: "Selected payment gateway is currently disabled." },
              { status: 400, headers: NO_STORE },
            );
          }
          const inv = await eng.getInvoiceById(input.invoiceId);
          if (!inv) {
            return Response.json({ ok: false, error: "Invoice not found." }, { status: 404, headers: NO_STORE });
          }
          if (inv.userEmail.toLowerCase() !== claims.email.toLowerCase()) {
            return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
          }
          if (inv.status === "paid" || inv.status === "cancelled" || inv.status === "refunded") {
            return Response.json(
              { ok: false, error: `Invoice is already ${inv.status}.` },
              { status: 400, headers: NO_STORE },
            );
          }
          const linkedSvc = inv.serviceId ? await eng.getServiceById(inv.serviceId) : null;
          const allowedPayServices = new Set<PayService>([
            "wallet", "infra", "game", "db", "shield", "netsec", "drop", "deploy", "ai", "agents", "dpdp", "gateway",
          ]);
          const payService: PayService =
            linkedSvc && allowedPayServices.has(linkedSvc.serviceKey as PayService)
              ? (linkedSvc.serviceKey as PayService)
              : "wallet";
          const { createSparrowxPayOrder } = await import("@/services/billing/server/sparrowx-pay.server");
          const order = createSparrowxPayOrder({
            method: input.method,
            service: payService,
            planId: linkedSvc?.planId || `invoice-${inv.invoiceNumber}`,
            planName: `Invoice ${inv.invoiceNumber} — ${inv.items[0]?.description || "SparrowX Service"}`,
            amountInr: Math.max(1, inv.totalInr),
            customerEmail: claims.email,
            metadata: {
              invoiceId: inv.id,
              ...(linkedSvc?.billingCycle === "annual" || linkedSvc?.billingCycle === "quarterly"
                ? { billingCycle: linkedSvc.billingCycle }
                : { billingCycle: "monthly" }),
            },
          });
          return Response.json({ ok: true, order, invoice: inv }, { headers: NO_STORE });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const raw = err instanceof Error ? err.message : "";
          const status = /forbidden/i.test(raw) ? 403 : /not found/i.test(raw) ? 404 : 400;
          const msg = sanitizePublicErrorMessage(
            err,
            "We ran into an error processing this invoice. Please try again or contact support.",
          );
          return Response.json({ ok: false, error: msg }, { status, headers: NO_STORE });
        }
      },
    },
  },
});
