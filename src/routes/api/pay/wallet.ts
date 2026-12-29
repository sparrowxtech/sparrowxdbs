import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/pay/wallet")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-wallet-get:${ip}`, 60, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          const { SPARROWX_COIN_BONUS_TIERS, getUnifiedWalletForEmail } = await import(
            "@/services/billing/server/sparrowx-wallet.server"
          );

          if (!claims?.email) {
            return Response.json(
              {
                ok: true,
                authenticated: false,
                uid: null,
                email: null,
                coins: 0,
                inrValue: 0,
                rateInrPerCoin: 1,
                bonusTiers: SPARROWX_COIN_BONUS_TIERS,
                transactions: [],
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const wallet = await getUnifiedWalletForEmail(claims.email, 25);
          return Response.json(
            {
              ok: true,
              authenticated: true,
              uid: wallet.uid,
              email: wallet.email,
              coins: wallet.coins,
              inrValue: wallet.inrValue,
              rateInrPerCoin: 1,
              source: wallet.source,
              bonusTiers: SPARROWX_COIN_BONUS_TIERS,
              transactions: wallet.transactions,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Unable to read SparrowX Coins wallet." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-wallet-post:${ip}`, 20, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          if (!claims?.email) {
            return Response.json(
              { ok: false, error: "Sign in with your SparrowX account to pay with SparrowX Coins." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const body = (await request.json()) as Record<string, unknown>;
          const orderId = typeof body.orderId === "string" ? body.orderId.trim() : "";
          if (!orderId) {
            return Response.json(
              { ok: false, error: "Missing orderId." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { payOrderWithSparrowxCoins } = await import("@/services/billing/server/sparrowx-pay.server");
          const res = await payOrderWithSparrowxCoins({
            orderId,
            callerEmail: claims.email,
          });

          if (!res.ok) {
            return Response.json(
              {
                ok: false,
                error: res.error,
                ...(res.balance !== undefined ? { balance: res.balance } : {}),
                ...(res.shortfall !== undefined ? { shortfall: res.shortfall } : {}),
              },
              { status: res.status, headers: { "Cache-Control": "no-store" } },
            );
          }

          return Response.json(
            {
              ok: true,
              verified: true,
              balance: res.balance,
              order: res.order,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to process SparrowX Coins payment." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
