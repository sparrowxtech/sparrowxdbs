import { createFileRoute } from "@tanstack/react-router";

/**
 * Strict server-side verification endpoint:
 * - For UPI: checks submitted 12-digit UTR against REAL bank credit receipts ingested by your OVH bridge.
 * - For Binance USDT: triggers an immediate live Binance Spot Read-Only API deposit check.
 */
export const Route = createFileRoute("/api/pay/verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-verify:${ip}`, 12, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const body = (await request.json()) as Record<string, unknown>;
          const orderId = typeof body.orderId === "string" ? body.orderId : "";
          const utr = typeof body.utr === "string" ? body.utr : "";
          if (!orderId) {
            return Response.json({ ok: false, error: "Missing orderId" }, { status: 400 });
          }

          const mod = await import("@/services/billing/server/sparrowx-pay.server");
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          const claims = await readMasterSsoFromRequest(request);
          const isAdmin = hasValidAdminKey(request) || (await isActiveAdminClaims(claims));

          const existing = mod.getSparrowxPayOrder(orderId);
          if (!existing) {
            return Response.json({ ok: false, error: "Order not found" }, { status: 404 });
          }

          const isOwner = Boolean(
            isAdmin ||
              (claims?.email &&
                existing.customerEmail.toLowerCase() === claims.email.toLowerCase()),
          );
          const sanitize = (ord: typeof existing | undefined) => {
            if (!ord || isOwner) return ord;
            const [l, d] = ord.customerEmail.split("@");
            const { provisionedServer: _ps, verifiedRef: _vr, ...rest } = ord;
            return { ...rest, customerEmail: l && d ? `${l.slice(0, 2)}***@${d}` : "***" };
          };

          if (
            existing.method === "razorpay" ||
            (typeof body.razorpayPaymentId === "string" && typeof body.razorpaySignature === "string")
          ) {
            const razorpayOrderId =
              typeof body.razorpayOrderId === "string"
                ? body.razorpayOrderId
                : existing.razorpayOrderId || "";
            const razorpayPaymentId =
              typeof body.razorpayPaymentId === "string" ? body.razorpayPaymentId : "";
            const razorpaySignature =
              typeof body.razorpaySignature === "string" ? body.razorpaySignature : "";
            const check = await mod.confirmRazorpayOrderPayment({
              orderId,
              razorpayOrderId,
              razorpayPaymentId,
              razorpaySignature,
            });
            if (check.badSignature) {
              emitServerTelemetry({
                category: "security",
                severity: "high",
                service: "Razorpay Verify",
                title: `Invalid Razorpay checkout signature · ${orderId}`,
                ip,
                dedupeKey: `rzp-bad-sig:${orderId}:${ip}`,
                fields: { "Order ID": orderId, Message: check.message },
              });
              return Response.json(
                { ok: false, verified: false, error: check.message, message: check.message },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (check.verified) {
              emitServerTelemetry({
                category: "billing",
                severity: "info",
                service: "Razorpay Verify",
                title: `Payment verified · ${orderId}`,
                ip,
                fields: {
                  "Order ID": orderId,
                  Currency: "INR",
                  Email: existing.customerEmail,
                  Amount: `₹${existing.amountInr}`,
                  "Payment ID": razorpayPaymentId,
                },
              });
            }
            return Response.json(
              { ok: check.verified, ...check, ...(check.order ? { order: sanitize(check.order) } : {}) },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (existing.currency === "USDT") {
            const check = await mod.pollBinanceDepositForOrder(orderId);
            if (check.verified) {
              emitServerTelemetry({
                category: "billing",
                severity: "info",
                service: "SparrowX Pay Verify",
                title: `Payment verified · ${orderId}`,
                ip,
                fields: {
                  "Order ID": orderId,
                  Currency: "USDT",
                  Email: existing.customerEmail,
                  Amount: `${existing.exactAmount} USDT`,
                },
              });
            }
            return Response.json(
              { ok: check.verified, ...check, ...(check.order ? { order: sanitize(check.order) } : {}) },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const check = await mod.verifySubmittedUtr(orderId, utr);
          if (check.verified) {
            emitServerTelemetry({
              category: "billing",
              severity: "info",
              service: "SparrowX Pay Verify",
              title: `Payment verified · ${orderId}`,
              ip,
              fields: {
                "Order ID": orderId,
                Currency: "INR",
                Email: existing.customerEmail,
                Amount: `₹${existing.amountInr}`,
              },
            });
          } else {
            emitServerTelemetry({
              category: "security",
              severity: "info",
              service: "SparrowX Pay Verify",
              title: `UTR verification pending/failed · ${orderId}`,
              ip,
              dedupeKey: `utr-fail:${orderId}:${ip}`,
              fields: { "Order ID": orderId, Message: check.message },
            });
          }
          return Response.json(
            { ok: check.verified, ...check, ...(check.order ? { order: sanitize(check.order) } : {}) },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Verification failed" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
