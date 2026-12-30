import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  attachRazorpayOrderToSparrowxOrder,
  buildBinanceSignedQuery,
  clearPayLedgerForTests,
  confirmRazorpayOrderPayment,
  confirmRazorpayWebhookOrder,
  createSparrowxPayOrder,
  getSparrowxPayOrder,
  ingestVerifiedUpiCredit,
  pollBinanceDepositForOrder,
  verifySubmittedUtr,
  verifyUpiBridgeHmac,
} from "@/services/billing/server/sparrowx-pay.server";

describe("Self-Hosted SparrowX Pay Gateway (UPI + Binance Spot USDT)", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    process.env.SPARROWX_DATA_DIR = "./data-test-pay";
    process.env.SPARROWX_UPI_ID = "sparrowx@okaxis";
    process.env.SPARROWX_UPI_BRIDGE_SECRET = "super_secret_bridge_hmac_key_2026";
    process.env.SPARROWX_BINANCE_API_KEY = "binance_readonly_key_test";
    process.env.SPARROWX_BINANCE_API_SECRET = "binance_readonly_secret_test";
    process.env.SPARROWX_BINANCE_USDT_TRC20 = "TTestSparrowxTrc20Address123456789";
    process.env.SPARROWX_BINANCE_USDT_BEP20 = "0xTestSparrowxBep20Address1234567890";
    clearPayLedgerForTests();
  });

  afterEach(() => {
    clearPayLedgerForTests();
    process.env = { ...prevEnv };
  });

  it("allocates unique paise amounts for UPI orders, verifies HMAC bridge credits, and blocks UTR replay", async () => {
    const orderA = createSparrowxPayOrder({
      method: "upi",
      service: "wallet",
      planId: "coins-999",
      planName: "999 SparrowX Coins",
      amountInr: 999,
      customerEmail: "buyer@sparrowx.net",
    });
    const orderB = createSparrowxPayOrder({
      method: "upi",
      service: "wallet",
      planId: "coins-999",
      planName: "999 SparrowX Coins",
      amountInr: 999,
      customerEmail: "buyer2@sparrowx.net",
    });

    expect(orderA.exactAmount).not.toBe(orderB.exactAmount);
    expect(orderA.upiUri).toContain("upi://pay?");

    // Forged signature must fail
    const rawPayload = JSON.stringify({ utr: "412345678901", amountInr: orderA.exactAmount });
    expect(verifyUpiBridgeHmac(rawPayload, "deadbeef")).toBe(false);

    // Valid HMAC-SHA256 signature must pass
    const validSig = crypto
      .createHmac("sha256", process.env.SPARROWX_UPI_BRIDGE_SECRET!)
      .update(rawPayload)
      .digest("hex");
    expect(verifyUpiBridgeHmac(rawPayload, validSig)).toBe(true);

    // Fake unverified UTR must NEVER confirm an order
    const fakeCheck = await verifySubmittedUtr(orderA.orderId, "999999999999");
    expect(fakeCheck.verified).toBe(false);

    // Real bank credit ingest auto-confirms orderA by exact unique paise
    const ingested = await ingestVerifiedUpiCredit({
      utr: "412345678901",
      amountInr: orderA.exactAmount,
    });
    expect(ingested.matched).toBe(true);
    expect(ingested.order?.status).toBe("PAID");
    expect(getSparrowxPayOrder(orderA.orderId)?.status).toBe("PAID");

    // Replaying the same UTR on orderB must be rejected
    await expect(
      ingestVerifiedUpiCredit({
        utr: "412345678901",
        amountInr: orderB.exactAmount,
      }),
    ).rejects.toThrow(/Duplicate UTR/i);
  });

  it("creates Binance USDT TRC20/BEP20 orders and auto-confirms via signed Binance Spot deposit API", async () => {
    const order = createSparrowxPayOrder({
      method: "binance_usdt_trc20",
      service: "infra",
      planId: "xeon-vps-2",
      planName: "Core VPS-2 — 8GB",
      amountInr: 1499,
      customerEmail: "client@sparrowx.net",
    });

    expect(order.currency).toBe("USDT");
    expect(order.network).toBe("TRC20");
    expect(order.depositAddress).toBe("TTestSparrowxTrc20Address123456789");

    const signed = buildBinanceSignedQuery({ coin: "USDT", timestamp: 1700000000000 }, "secret");
    expect(signed).toContain("&signature=");

    // Mock fetch returning Binance Spot deposit matching exactAmount
    const fakeBinanceFetch = (async () =>
      new Response(
        JSON.stringify([
          {
            amount: order.exactAmount,
            coin: "USDT",
            network: "TRX",
            status: 1,
            txId: "0xBINANCE_TX_HASH_987654321",
            insertTime: Date.now(),
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const result = await pollBinanceDepositForOrder(order.orderId, fakeBinanceFetch);
    expect(result.verified).toBe(true);
    expect(result.order?.status).toBe("PAID");
    expect(result.order?.verifiedRef).toBe("0XBINANCE_TX_HASH_987654321");
  });

  it("accepts all SparrowX Drop plans with authoritative server-side pricing", async () => {
    const { Route: orderRoute } = await import("@/routes/api/pay/order");
    const { createMasterSsoToken, MASTER_SSO_COOKIE_NAME } = await import(
      "@/services/auth/server/master-sso.server"
    );
    const token = await createMasterSsoToken({
      id: "usr_dropbuyer",
      email: "dropbuyer@sparrowx.net",
      fullName: "Drop Buyer",
      role: "client",
      tenantId: "tnt_dropbuyer",
    });
    const cookie = `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(token)}`;
    const postH = (orderRoute.options.server as any)?.handlers?.POST as (ctx: {
      request: Request;
    }) => Promise<Response>;

    const makeReq = (body: Record<string, unknown>, ip: string) =>
      postH({
        request: new Request("https://file.sparrowx.net/api/pay/order", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie, "x-real-ip": ip },
          body: JSON.stringify({
            service: "drop",
            method: "sparrowx_coins",
            customerEmail: "dropbuyer@sparrowx.net",
            ...body,
          }),
        }),
      });

    // Legacy payment methods must be rejected
    const legacyRes = await makeReq({ planId: "drop-pro-vault", method: "upi" }, "198.51.100.60");
    expect(legacyRes.status).toBe(400);
    const legacyJson = (await legacyRes.json()) as { ok: boolean; error: string };
    expect(legacyJson.ok).toBe(false);
    expect(legacyJson.error).toContain("Pay");

    // Pro Vault (500 GB)
    const vaultRes = await makeReq({ planId: "drop-pro-vault", amountInr: 1 }, "198.51.100.61");
    expect(vaultRes.status).toBe(201);
    const vaultJson = (await vaultRes.json()) as {
      ok: boolean;
      order: { planId: string; planName: string; amountInr: number; metadata?: { periodDays?: number } };
    };
    expect(vaultJson.ok).toBe(true);
    expect(vaultJson.order.planId).toBe("drop-pro-vault");
    expect(vaultJson.order.planName).toBe("SparrowX Drop Pro Vault (500 GB)");
    expect(vaultJson.order.amountInr).toBe(199);
    expect(vaultJson.order.metadata?.periodDays).toBe(30);

    // Pro Max (1 TB) — client tries to tamper price to ₹1
    const maxRes = await makeReq({ planId: "drop-pro-max", amountInr: 1 }, "198.51.100.62");
    expect(maxRes.status).toBe(201);
    const maxJson = (await maxRes.json()) as {
      ok: boolean;
      order: { planId: string; planName: string; amountInr: number; metadata?: { periodDays?: number } };
    };
    expect(maxJson.ok).toBe(true);
    expect(maxJson.order.planId).toBe("drop-pro-max");
    expect(maxJson.order.planName).toBe("SparrowX Drop Pro Max (1 TB)");
    expect(maxJson.order.amountInr).toBe(499);
    expect(maxJson.order.metadata?.periodDays).toBe(30);

    // Annual variants
    const vaultAnnRes = await makeReq({ planId: "drop-pro-annual" }, "198.51.100.63");
    expect(vaultAnnRes.status).toBe(201);
    const vaultAnnJson = (await vaultAnnRes.json()) as {
      order: { amountInr: number; metadata?: { periodDays?: number } };
    };
    expect(vaultAnnJson.order.amountInr).toBe(1910);
    expect(vaultAnnJson.order.metadata?.periodDays).toBe(365);

    const maxAnnRes = await makeReq({ planId: "drop-pro-max-annual" }, "198.51.100.64");
    expect(maxAnnRes.status).toBe(201);
    const maxAnnJson = (await maxAnnRes.json()) as {
      order: { amountInr: number; metadata?: { periodDays?: number } };
    };
    expect(maxAnnJson.order.amountInr).toBe(4790);
    expect(maxAnnJson.order.metadata?.periodDays).toBe(365);

    // Unknown plan rejected
    const badRes = await makeReq({ planId: "drop-fake-tier" }, "198.51.100.65");
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toContain("Invalid SparrowX Drop plan");
  });

  it("verifies Razorpay service order signature and fulfills idempotently via webhook", async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_unit_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_unit_secret_2026";

    const order = createSparrowxPayOrder({
      method: "razorpay",
      service: "infra",
      planId: "xeon-vps-2",
      planName: "Core VPS-2 — 8GB",
      amountInr: 1499,
      customerEmail: "rzp@sparrowx.net",
    });
    expect(order.method).toBe("razorpay");
    expect(order.currency).toBe("INR");
    expect(order.status).toBe("PENDING");

    const rzOrderId = "order_TestRazorpay123";
    attachRazorpayOrderToSparrowxOrder(order.orderId, rzOrderId, "rzp_test_unit_key");
    expect(getSparrowxPayOrder(order.orderId)?.razorpayOrderId).toBe(rzOrderId);

    const rzPaymentId = "pay_TestRazorpay456";
    // Tampered signature must fail
    const bad = await confirmRazorpayOrderPayment({
      orderId: order.orderId,
      razorpayOrderId: rzOrderId,
      razorpayPaymentId: rzPaymentId,
      razorpaySignature: "0".repeat(64),
    });
    expect(bad.verified).toBe(false);
    expect(bad.badSignature).toBe(true);

    // Valid HMAC-SHA256 signature must fulfill the order
    const validSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${rzOrderId}|${rzPaymentId}`)
      .digest("hex");
    const ok = await confirmRazorpayOrderPayment({
      orderId: order.orderId,
      razorpayOrderId: rzOrderId,
      razorpayPaymentId: rzPaymentId,
      razorpaySignature: validSig,
    });
    expect(ok.verified).toBe(true);
    expect(ok.order?.status).toBe("PAID");
    expect(ok.order?.confirmedVia).toBe("razorpay");

    // Background webhook on already-paid order is idempotent
    const dupHook = await confirmRazorpayWebhookOrder(order.orderId, rzPaymentId, 149900);
    expect(dupHook.applied).toBe(false);

    // Separate pending order fulfilled directly by background webhook
    const whOrder = createSparrowxPayOrder({
      method: "razorpay",
      service: "wallet",
      planId: "coins-500",
      planName: "500 SparrowX Coins",
      amountInr: 500,
      customerEmail: "wh@sparrowx.net",
    });
    const whRes = await confirmRazorpayWebhookOrder(whOrder.orderId, "pay_Webhook789", 50000);
    expect(whRes.applied).toBe(true);
    expect(whRes.order?.status).toBe("PAID");
  });

  it("accepts all /billing and ServiceDemoGate direct Razorpay checkout plans via POST /api/pay/order", async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_catalog_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_catalog_secret_2026";

    const origFetch = globalThis.fetch;
    let counter = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.razorpay.com/v1/orders") {
        const payload = JSON.parse(String(init?.body || "{}")) as { amount?: number };
        counter += 1;
        return new Response(
          JSON.stringify({
            id: `order_Catalog${counter}`,
            amount: payload.amount ?? 0,
            currency: "INR",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const { Route: orderRoute } = await import("@/routes/api/pay/order");
      const { createMasterSsoToken, MASTER_SSO_COOKIE_NAME } = await import(
        "@/services/auth/server/master-sso.server"
      );
      const token = await createMasterSsoToken({
        id: "usr_catalogbuyer",
        email: "catalog@sparrowx.net",
        fullName: "Catalog Buyer",
        role: "client",
        tenantId: "tnt_catalogbuyer",
      });
      const cookie = `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const postH = (orderRoute.options.server as any)?.handlers?.POST as (ctx: {
        request: Request;
      }) => Promise<Response>;

      const catalogPlans: Array<{
        service: string;
        planId: string;
        planName: string;
        amountInr: number;
      }> = [
        { service: "wallet", planId: "coins-500", planName: "500 Sparrow Credits", amountInr: 500 },
        { service: "game", planId: "game-starter", planName: "Game Hosting Starter", amountInr: 199 },
        { service: "db", planId: "db-starter", planName: "Startup Postgres", amountInr: 399 },
        { service: "db", planId: "db-pro", planName: "Pro Vector Cluster", amountInr: 1199 },
        { service: "shield", planId: "plan-developer-starter", planName: "SparrowX Edge Core", amountInr: 430 },
        { service: "shield", planId: "plan-startup-shield", planName: "SparrowX Shield Pulse", amountInr: 1032 },
        { service: "drop", planId: "drop-pro-vault", planName: "Drop Pro Vault (500 GB)", amountInr: 199 },
        { service: "drop", planId: "drop-pro-max", planName: "Drop Pro Max (1 TB)", amountInr: 499 },
        { service: "deploy", planId: "deploy-pro", planName: "Deploy Pro", amountInr: 499 },
        { service: "gateway", planId: "gateway-pro", planName: "API Gateway Pro", amountInr: 499 },
        { service: "gateway", planId: "gateway-starter", planName: "SparrowX API Gateway — Starter", amountInr: 799 },
      ];

      const { isServiceTemporarilyDisabled } = await import(
        "@/services/platform/lib/service-availability"
      );
      const disabledSwitchMap: Record<string, "db" | "deploy" | "gateway"> = {
        db: "db",
        deploy: "deploy",
        gateway: "gateway",
      };

      for (let i = 0; i < catalogPlans.length; i += 1) {
        const plan = catalogPlans[i]!;
        const res = await postH({
          request: new Request("https://sparrowx.net/api/pay/order", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: cookie,
              "x-real-ip": `198.51.100.${100 + i}`,
            },
            body: JSON.stringify({
              method: "razorpay",
              service: plan.service,
              planId: plan.planId,
              planName: plan.planName,
              amountInr: plan.amountInr,
            }),
          }),
        });
        const switchKey = disabledSwitchMap[plan.service];
        if (switchKey && isServiceTemporarilyDisabled(switchKey)) {
          expect(res.status, `${plan.service}/${plan.planId} disabled`).toBe(503);
          continue;
        }
        expect(res.status, `${plan.service}/${plan.planId}`).toBe(201);
        const json = (await res.json()) as {
          ok: boolean;
          order: { razorpayOrderId?: string; razorpayKeyId?: string };
        };
        expect(json.ok).toBe(true);
        expect(json.order.razorpayOrderId).toMatch(/^order_Catalog\d+$/);
        expect(json.order.razorpayKeyId).toBe("rzp_test_catalog_key");
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("does not elevate .razorpay-backdrop z-index above the Razorpay checkout iframe", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles.css"), "utf8");
    const backdropBlocks = css.match(/[^}]*\.razorpay-backdrop[^{]*\{[^}]*\}/g) ?? [];
    for (const block of backdropBlocks) {
      expect(block).not.toMatch(/z-index\s*:/i);
    }
    expect(css).toContain(".razorpay-container");
    expect(css).toContain(".razorpay-checkout-frame");
  });

  it("trims quotes/whitespace, supports alias env vars, and hot-reloads runtime env files without caching stale false", async () => {
    const { integrations, razorpayCredentials, resetRuntimeEnvCacheForTests } = await import(
      "@/services/platform/server/config.server"
    );
    const { isRazorpayConfigured } = await import("@/services/billing/server/razorpay.server");
    const { Route: orderRoute } = await import("@/routes/api/pay/order");
    const getH = (orderRoute.options.server as any)?.handlers?.GET as (ctx: {
      request: Request;
    }) => Promise<Response>;

    const clearRzpEnv = () => {
      for (const k of [
        "RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_KEY",
        "RAZORPAY_SECRET",
        "SPARROWX_RAZORPAY_KEY_ID",
        "SPARROWX_RAZORPAY_KEY_SECRET",
        "VITE_RAZORPAY_KEY_ID",
        "NEXT_PUBLIC_RAZORPAY_KEY_ID",
        "SPARROWX_RUNTIME_ENV_FILE",
      ]) {
        delete process.env[k];
      }
      resetRuntimeEnvCacheForTests();
    };

    clearRzpEnv();

    // 1. Empty quoted values from Docker --env-file must be treated as unconfigured
    process.env.RAZORPAY_KEY_ID = '""';
    process.env.RAZORPAY_KEY_SECRET = "   ";
    expect(integrations().razorpay).toBe(false);
    expect(isRazorpayConfigured()).toBe(false);
    expect(razorpayCredentials().missingEnvVars).toEqual(["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"]);

    const uncfgRes = await getH({
      request: new Request("https://sparrowx.net/api/pay/order?config=1", {
        headers: { "x-real-ip": "198.51.100.201" },
      }),
    });
    expect(uncfgRes.status).toBe(200);
    const uncfgJson = (await uncfgRes.json()) as {
      ok: boolean;
      config: {
        checkoutReady: boolean;
        razorpay: { configured: boolean; keyId: string | null; missingEnvVars?: string[] };
      };
    };
    expect(uncfgJson.ok).toBe(true);
    expect(uncfgJson.config.checkoutReady).toBe(false);
    expect(uncfgJson.config.razorpay.configured).toBe(false);
    expect(uncfgJson.config.razorpay.missingEnvVars).toBeUndefined();

    // 2. Quoted values and whitespace are stripped cleanly
    process.env.RAZORPAY_KEY_ID = '  "rzp_live_quoted_123"  ';
    process.env.RAZORPAY_KEY_SECRET = " 'sec_quoted_456' ";
    expect(integrations().razorpay).toBe(true);
    expect(isRazorpayConfigured()).toBe(true);
    expect(razorpayCredentials().keyId).toBe("rzp_live_quoted_123");
    expect(razorpayCredentials().keySecret).toBe("sec_quoted_456");

    // 3. Alias env vars are recognized
    clearRzpEnv();
    process.env.SPARROWX_RAZORPAY_KEY_ID = "rzp_live_alias_789";
    process.env.RAZORPAY_SECRET = "sec_alias_012";
    expect(integrations().razorpay).toBe(true);
    expect(razorpayCredentials().keyId).toBe("rzp_live_alias_789");

    // 4. Runtime env file hot-reload (starts missing/false, then file appears at runtime)
    clearRzpEnv();
    const tmpDir = path.join(process.cwd(), "data-test-pay");
    fs.mkdirSync(tmpDir, { recursive: true });
    const envFile = path.join(tmpDir, `runtime-app-${Date.now()}.env`);
    process.env.SPARROWX_RUNTIME_ENV_FILE = envFile;

    try {
      expect(integrations().razorpay).toBe(false);

      // Write credentials to runtime env file after initial false check
      fs.writeFileSync(
        envFile,
        [
          "# SparrowX runtime env",
          'export RAZORPAY_KEY_ID="rzp_live_hotreload_555"',
          "RAZORPAY_KEY_SECRET='sec_hotreload_999' # inline comment ignored when quoted",
        ].join("\n"),
        "utf8",
      );

      expect(integrations().razorpay).toBe(true);
      expect(isRazorpayConfigured()).toBe(true);
      expect(razorpayCredentials().keyId).toBe("rzp_live_hotreload_555");

      const cfgRes = await getH({
        request: new Request("https://sparrowx.net/api/pay/order?config=1", {
          headers: { "x-real-ip": "198.51.100.202" },
        }),
      });
      expect(cfgRes.status).toBe(200);
      const cfgJson = (await cfgRes.json()) as {
        ok: boolean;
        config: {
          checkoutReady: boolean;
          razorpay: { configured: boolean; keyId: string | null; missingEnvVars?: string[] };
        };
      };
      expect(cfgJson.ok).toBe(true);
      expect(cfgJson.config.checkoutReady).toBe(true);
      expect(cfgJson.config.razorpay.configured).toBe(true);
      expect(cfgJson.config.razorpay.keyId).toBe("rzp_live_hotreload_555");
      expect(cfgJson.config.razorpay.missingEnvVars).toBeUndefined();
    } finally {
      if (fs.existsSync(envFile)) fs.unlinkSync(envFile);
      clearRzpEnv();
    }
  });

  it("TopUpDialog uses unified /api/pay/order checkout, jet-black surfaces, zero Sparkles, and never exposes Razorpay in visible UI copy", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "src/services/game/components/TopUpDialog.tsx"),
      "utf8",
    );
    expect(src).toContain("/api/pay/order?config=1");
    expect(src).toContain("/api/pay/order");
    expect(src).toContain("/api/pay/verify");
    expect(src).toContain("bg-[#050505]");
    expect(src).toContain("bg-[#0A0A0A]");
    expect(src).toContain("border-white/[0.08]");
    expect(src).not.toContain("Sparkles");
    // Ensure the entire rendered JSX markup never mentions "Razorpay" anywhere
    const jsxStart = src.indexOf("<Dialog ");
    expect(jsxStart).toBeGreaterThan(-1);
    const jsxMarkup = src.slice(jsxStart);
    expect(jsxMarkup).not.toMatch(/razorpay/i);
  });
});
