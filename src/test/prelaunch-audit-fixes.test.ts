import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  attachRazorpayOrderToSparrowxOrder,
  clearPayLedgerForTests,
  confirmRazorpayOrderPayment,
  createSparrowxPayOrder,
  getSparrowxPayOrder,
} from "@/services/billing/server/sparrowx-pay.server";
import { resolveDropPlanFromEntitlement } from "@/services/drop/lib/drop-plans";
import {
  createUpiOrder,
  processUpiAutoWebhook,
  verifyUpiUtr,
} from "@/services/billing/server/upi-payments.server";
import {
  createMasterSsoToken,
  MASTER_SSO_COOKIE_NAME,
} from "@/services/auth/server/master-sso.server";

type RouteHandler = (ctx: { request: Request }) => Promise<Response>;
type RouteWithServer = {
  options: {
    server?: {
      handlers?: {
        GET?: RouteHandler;
        POST?: RouteHandler;
      };
    };
  };
};

describe("Pre-Launch Security & Bug Remediation Regression Suite", () => {
  const prevRzKeyId = process.env.RAZORPAY_KEY_ID;
  const prevRzKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const prevBridgeSecret = process.env.SPARROWX_UPI_BRIDGE_SECRET;

  beforeEach(() => {
    clearPayLedgerForTests();
    process.env.RAZORPAY_KEY_ID = "rzp_test_prelaunch_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_prelaunch_secret_12345";
    process.env.SPARROWX_UPI_BRIDGE_SECRET = "prelaunch_upi_bridge_secret_xyz";
  });

  afterEach(() => {
    if (prevRzKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevRzKeyId;
    if (prevRzKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevRzKeySecret;
    if (prevBridgeSecret === undefined) delete process.env.SPARROWX_UPI_BRIDGE_SECRET;
    else process.env.SPARROWX_UPI_BRIDGE_SECRET = prevBridgeSecret;
  });

  it("blocks Razorpay cross-method and unbound-order signature replay attacks", async () => {
    const cheapRzOrder = createSparrowxPayOrder({
      service: "wallet",
      planId: "coins-10",
      planName: "10 Sparrow Coins",
      amountInr: 10,
      customerEmail: "attacker@example.com",
      method: "razorpay",
    });
    attachRazorpayOrderToSparrowxOrder(
      cheapRzOrder.orderId,
      "order_cheap10",
      "rzp_test_prelaunch_key",
    );

    const expensiveCoinsOrder = createSparrowxPayOrder({
      service: "infra",
      planId: "core-vds-4",
      planName: "Core VDS-4",
      amountInr: 50000,
      customerEmail: "attacker@example.com",
      method: "sparrowx_coins",
    });

    const unboundRzOrder = createSparrowxPayOrder({
      service: "infra",
      planId: "core-vds-4",
      planName: "Core VDS-4",
      amountInr: 50000,
      customerEmail: "attacker@example.com",
      method: "razorpay",
    });

    const paymentId = "pay_legit_10inr";
    const validSigForCheap = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`order_cheap10|${paymentId}`)
      .digest("hex");

    // Attempt 1: replay ₹10 Razorpay signature against a sparrowx_coins ₹50,000 order
    const replayCrossMethod = await confirmRazorpayOrderPayment({
      orderId: expensiveCoinsOrder.orderId,
      razorpayOrderId: "order_cheap10",
      razorpayPaymentId: paymentId,
      razorpaySignature: validSigForCheap,
    });
    expect(replayCrossMethod.verified).toBe(false);
    expect(replayCrossMethod.badSignature).toBe(true);
    expect(getSparrowxPayOrder(expensiveCoinsOrder.orderId)?.status).toBe("PENDING");

    // Attempt 2: replay ₹10 Razorpay signature against a Razorpay order with no pre-bound razorpayOrderId
    const replayUnbound = await confirmRazorpayOrderPayment({
      orderId: unboundRzOrder.orderId,
      razorpayOrderId: "order_cheap10",
      razorpayPaymentId: paymentId,
      razorpaySignature: validSigForCheap,
    });
    expect(replayUnbound.verified).toBe(false);
    expect(replayUnbound.badSignature).toBe(true);
    expect(getSparrowxPayOrder(unboundRzOrder.orderId)?.status).toBe("PENDING");

    // Legitimate verification on the exact matching ₹10 Razorpay order succeeds
    const legit = await confirmRazorpayOrderPayment({
      orderId: cheapRzOrder.orderId,
      razorpayOrderId: "order_cheap10",
      razorpayPaymentId: paymentId,
      razorpaySignature: validSigForCheap,
    });
    expect(legit.verified).toBe(true);
    expect(getSparrowxPayOrder(cheapRzOrder.orderId)?.status).toBe("PAID");
  });

  it("maps Drop Vault 10 through Vault 60 and legacy aliases accurately without substring tier escalation", () => {
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 10 (10 GB Upload · 100 GB)",
      }).id,
    ).toBe("drop-vault-10");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 20 (20 GB Upload · 250 GB)",
      }).id,
    ).toBe("drop-vault-20");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 30 (30 GB Upload · 500 GB)",
      }).id,
    ).toBe("drop-vault-30");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 40 (40 GB Upload · 750 GB)",
      }).id,
    ).toBe("drop-vault-40");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 50 (50 GB Upload · 1 TB)",
      }).id,
    ).toBe("drop-vault-50");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Vault 60 Max (60 GB Upload · 2 TB)",
      }).id,
    ).toBe("drop-vault-60");
    expect(
      resolveDropPlanFromEntitlement({
        active: true,
        plan: "SparrowX Drop Pro Max (1 TB)",
      }).id,
    ).toBe("drop-vault-60");
  });

  it("prevents legacy UPI UTR replay after auto-match and rejects expired orders", () => {
    const order1 = createUpiOrder({
      service: "wallet",
      planId: "coins-100",
      planName: "100 Coins",
      amountInr: 100,
      customerEmail: "upi-replay@example.com",
    });

    const utr = `UTR${Date.now().toString().slice(-10)}`;
    const headers = { "x-sparrowx-upi-secret": process.env.SPARROWX_UPI_BRIDGE_SECRET };
    const webhookRes = processUpiAutoWebhook({
      rawBody: JSON.stringify({
        orderId: order1.orderId,
        utr,
        amountInr: Number(order1.exactAmountInr),
      }),
      headers,
      payload: {
        orderId: order1.orderId,
        utr,
        amountInr: Number(order1.exactAmountInr),
      },
    });
    expect(webhookRes.ok).toBe(true);
    expect(webhookRes.status).toBe(200);

    // Replaying the exact same UTR via webhook MUST return 409 Conflict
    const replayWebhook = processUpiAutoWebhook({
      rawBody: JSON.stringify({
        orderId: order1.orderId,
        utr,
        amountInr: Number(order1.exactAmountInr),
      }),
      headers,
      payload: {
        orderId: order1.orderId,
        utr,
        amountInr: Number(order1.exactAmountInr),
      },
    });
    expect(replayWebhook.ok).toBe(false);
    expect(replayWebhook.status).toBe(409);

    // Expired order cannot be verified via UTR
    const expiredOrder = createUpiOrder({
      service: "wallet",
      planId: "coins-100",
      planName: "100 Coins",
      amountInr: 100,
      customerEmail: "upi-expired@example.com",
    });
    expiredOrder.expiresAt = new Date(Date.now() - 60_000).toISOString();
    const expiredCheck = verifyUpiUtr({
      orderId: expiredOrder.orderId,
      utr: "987654321012",
    });
    expect(expiredCheck.ok).toBe(false);
    expect(expiredCheck.message.toLowerCase()).toContain("expired");
  });

  it("handles malformed percent-encoded Edge WAF clearance cookies without throwing URIError", async () => {
    const { handleLiveEdgeWaf, upsertDomainWafPolicy } =
      await import("@/services/security/server/edge-waf.server");
    upsertDomainWafPolicy({
      domain: "waf-cookie-test.example",
      wafMode: "strict",
      edgeCheckEnabled: true,
    });
    const malformedReq = new Request("https://waf-cookie-test.example/", {
      headers: {
        Host: "waf-cookie-test.example",
        Cookie: "__spx_edge_clearance=%E0%A4%A",
        "user-agent": "Mozilla/5.0 Test",
        "x-real-ip": "203.0.113.10",
      },
    });
    const result = await handleLiveEdgeWaf(malformedReq);
    expect(result).toBeDefined();
    expect(result.edgeStatus).toBeTruthy();
  });

  it("rejects orders for permanently retired agents and dpdp services with HTTP 410", async () => {
    const { Route: orderRoute } = await import("@/routes/api/pay/order");
    const postH = (orderRoute as unknown as RouteWithServer).options.server?.handlers?.POST;
    expect(postH).toBeDefined();
    const token = await createMasterSsoToken({
      id: "usr_retired_check",
      email: "buyer@sparrowx.net",
      fullName: "Buyer",
      role: "client",
      tenantId: "tnt_buyer",
    });
    const cookie = `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(token)}`;

    for (const retiredService of ["agents", "dpdp"]) {
      const res = await postH!({
        request: new Request("https://sparrowx.net/api/pay/order", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "x-real-ip": "198.51.100.77",
          },
          body: JSON.stringify({
            service: retiredService,
            planId: `${retiredService}-pro`,
            planName: "Retired Plan",
            amountInr: 499,
          }),
        }),
      });
      expect(res.status, retiredService).toBe(410);
    }
  });

  it("demotes unverified admin JWT claims in production on GET /api/auth/master-sso", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const staleAdminToken = await createMasterSsoToken({
        id: "usr_demoted",
        email: "former-admin@example.com",
        fullName: "Former Admin",
        role: "admin",
        tenantId: "tnt_former",
      });
      const cookie = `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(staleAdminToken)}`;

      const { Route: ssoRoute } = await import("@/routes/api/auth/master-sso");
      const ssoGet = (ssoRoute as unknown as RouteWithServer).options.server?.handlers?.GET;
      expect(ssoGet).toBeDefined();
      const ssoRes = await ssoGet!({
        request: new Request("https://sparrowx.net/api/auth/master-sso", {
          headers: { Cookie: cookie },
        }),
      });
      expect(ssoRes.status).toBe(200);
      const ssoJson = (await ssoRes.json()) as { user?: { role?: string } };
      expect(ssoJson.user?.role).toBe("member");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("hardens ovh/node-server.mjs Drop entitlement resolution, secret encryption, and ephemeral TTL", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "ovh/node-server.mjs"), "utf8");
    expect(src).toContain("const ssrHandler = serverModule?.default ?? serverModule;");
    expect(src).not.toContain("typeof serverModule?.fetch");
    expect(src).toContain("function encryptTargetSecret(");
    expect(src).toContain("function decryptTargetSecret(");
    expect(src).toContain("function storeEphemeralDrop(id, payload, ttlMs = 15 * 60 * 1000)");
    expect(src).toContain("storeEphemeralDrop(dropId, dropRecord, clampedTtlMs)");
    expect(src).toContain("if (!resolvedTempPath.startsWith(`${STORAGE_DIR}${sep}`)) return null;");
  });
});
