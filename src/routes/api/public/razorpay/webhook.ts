import { createFileRoute } from "@tanstack/react-router";

// Razorpay -> Settings -> Webhooks: point "payment.captured" here, secret = RAZORPAY_WEBHOOK_SECRET.
export const Route = createFileRoute("/api/public/razorpay/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`razorpay-webhook:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return new Response("rate limit exceeded", {
            status: 429,
            headers: { "Retry-After": String(rate.retryAfterSec) },
          });
        }
        const raw = await request.text();
        const { verifyWebhook } = await import("@/services/billing/server/razorpay.server");
        const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");
        if (!(await verifyWebhook(raw, request.headers.get("x-razorpay-signature")))) {
          const alertRate = checkDbRateLimit(`razorpay-webhook-bad-sig:${ip}`, 3, 60_000);
          if (alertRate.allowed) {
            void sendDiscordTelemetry({
              category: "security",
              severity: "high",
              service: "Razorpay Billing Webhook",
              title: "Invalid Razorpay Webhook Signature Rejected",
              ip,
            });
          }
          return new Response("invalid signature", { status: 401 });
        }
        let evt: {
          event?: string;
          payload?: {
            payment?: {
              entity?: {
                id?: string;
                amount?: number;
                currency?: string;
                status?: string;
                notes?: { client_id?: string; sparrowx_order_id?: string };
              };
            };
          };
        };
        try {
          evt = JSON.parse(raw);
        } catch {
          return new Response("bad json", { status: 400 });
        }
        const p = evt.payload?.payment?.entity;
        if (
          evt.event !== "payment.captured" ||
          !p?.id ||
          p.status !== "captured" ||
          (p.currency && p.currency.toUpperCase() !== "INR") ||
          typeof p.amount !== "number" ||
          !Number.isFinite(p.amount) ||
          p.amount < 100
        ) {
          return Response.json({ ignored: true });
        }

        // 1. Unified SparrowX service & invoice orders (VPS, VDS, DB, Shield, NetSec, Drop, Deploy, Gateway, Wallet)
        if (p.notes?.sparrowx_order_id) {
          try {
            const { confirmRazorpayWebhookOrder } = await import("@/services/billing/server/sparrowx-pay.server");
            const res = await confirmRazorpayWebhookOrder(p.notes.sparrowx_order_id, p.id, p.amount);
            if (res.applied) {
              void sendDiscordTelemetry({
                category: "billing",
                severity: "info",
                service: "Razorpay Billing Webhook",
                title: `Razorpay Service Order Captured · ${p.notes.sparrowx_order_id}`,
                dedupeKey: `razorpay-order-paid:${p.id}`,
                fields: {
                  "Payment ID": p.id,
                  "Order ID": p.notes.sparrowx_order_id,
                  Amount: `₹${Math.floor(p.amount / 100)}`,
                  Status: res.message,
                },
              });
            }
            return Response.json({ ok: true, applied: res.applied, message: res.message });
          } catch (err) {
            const message = err instanceof Error ? err.message : "Failed to fulfill order";
            void sendDiscordTelemetry({
              category: "error",
              severity: "critical",
              service: "Razorpay Billing Webhook",
              title: "Service Order Fulfillment Failed",
              description: message,
              fields: { OrderId: p.notes.sparrowx_order_id, PaymentId: p.id, AmountPaise: p.amount },
            });
            return Response.json(
              { ok: false, error: "Failed to fulfill payment order." },
              { status: 500, headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        // 2. Legacy game hosting wallet top-up orders (notes.client_id)
        if (!p.notes?.client_id) {
          return Response.json({ ignored: true });
        }
        const clientId = p.notes.client_id;
        if (!/^[0-9a-f-]{36}$/i.test(clientId)) return new Response("bad client", { status: 400 });
        try {
          const { creditTopup } = await import("@/services/game/server/portal.server");
          const amountInr = Math.floor(p.amount / 100);
          const r = await creditTopup(clientId, amountInr, p.id);
          if (r.applied) {
            void sendDiscordTelemetry({
              category: "billing",
              severity: "info",
              service: "Razorpay Billing Webhook",
              title: `Razorpay Coin Top-Up Captured · ₹${amountInr}`,
              dedupeKey: `razorpay-paid:${p.id}`,
              fields: {
                "Payment ID": p.id,
                "Client ID": clientId,
                "Coins Credited": amountInr,
                "New Balance": r.balance,
              },
            });
          }
          return Response.json({ ok: true, applied: r.applied });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Failed to apply topup";
          void sendDiscordTelemetry({
            category: "error",
            severity: "critical",
            service: "Razorpay Billing Webhook",
            title: "Payment Topup Credit Failed",
            description: message,
            fields: { ClientId: clientId, PaymentId: p.id, AmountPaise: p.amount },
          });
          return Response.json(
            { ok: false, error: "Failed to apply payment topup." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
