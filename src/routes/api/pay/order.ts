import { createFileRoute } from "@tanstack/react-router";
import type { PayService, SparrowxPayOrder } from "@/lib/server/sparrowx-pay.server";

function sanitizeOrderForCaller(
  order: SparrowxPayOrder,
  callerEmail?: string,
  isAdmin = false,
): SparrowxPayOrder {
  if (isAdmin) return order;
  if (callerEmail && order.customerEmail.toLowerCase() === callerEmail.toLowerCase()) {
    return order;
  }
  const [local, domain] = order.customerEmail.split("@");
  const masked = local && domain ? `${local.slice(0, 2)}***@${domain}` : "***";
  // Security (H-10): never leak provisioned server IPs/VMIDs or bank UTRs to unauthenticated callers
  const { provisionedServer: _ps, verifiedRef: _vr, ...rest } = order;
  return { ...rest, customerEmail: masked };
}

export const Route = createFileRoute("/api/pay/order")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/lib/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-order-get:${ip}`, 40, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const url = new URL(request.url);
          const mod = await import("@/lib/server/sparrowx-pay.server");

          if (url.searchParams.get("config") === "1") {
            return Response.json(
              { ok: true, config: mod.getSparrowxPayPublicConfig() },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          const isAdmin = hasValidAdminKey(request) || claims?.role === "admin";

          // Authenticated customer order history (`GET /api/pay/order?mine=1`)
          if (url.searchParams.get("mine") === "1") {
            if (!claims) {
              return Response.json(
                { ok: false, error: "Authentication required." },
                { status: 401, headers: { "Cache-Control": "no-store" } },
              );
            }
            const orders = mod.listSparrowxPayOrdersByEmail(claims.email).slice(0, 50);
            return Response.json(
              { ok: true, orders },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const orderId = url.searchParams.get("orderId") || "";
          if (!orderId) {
            return Response.json({ ok: false, error: "Missing orderId" }, { status: 400 });
          }

          let order = mod.getSparrowxPayOrder(orderId);
          if (!order) {
            return Response.json({ ok: false, error: "Order not found" }, { status: 404 });
          }

          // Automatically check Binance Spot Read-Only API while order is PENDING
          if (order.status === "PENDING" && order.currency === "USDT") {
            const check = await mod.pollBinanceDepositForOrder(order.orderId);
            if (check.order) order = check.order;
          }

          return Response.json(
            { ok: true, order: sanitizeOrderForCaller(order, claims?.email, isAdmin) },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to fetch payment order" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/lib/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-order-post:${ip}`, 15, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const body = (await request.json()) as Record<string, unknown>;
          const mod = await import("@/lib/server/sparrowx-pay.server");
          const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);

          const method =
            body.method === "binance_usdt_trc20" ||
            body.method === "binance_usdt_bep20" ||
            body.method === "sparrowx_coins"
              ? body.method
              : "upi";
          const rawService = typeof body.service === "string" ? body.service.trim() : "wallet";
          const planId = typeof body.planId === "string" ? body.planId.trim() : "coins-topup";
          let planName = typeof body.planName === "string" ? body.planName.trim() : "SparrowX Coins";
          let amountInr = Number(body.amountInr) || 0;
          const rawMeta =
            typeof body.metadata === "object" && body.metadata
              ? (body.metadata as Record<string, unknown>)
              : {};

          // Security (C-09): Authoritative server-side SKU floor pricing & hardware specs for known Infra & DB plans
          // prevents client-side price or resource tampering (e.g. paying ₹1 for a ₹16,799 VDS).
          let verifiedCategory: "bare-metal" | "dedicated" | "vds" | "vps" | undefined =
            rawMeta.category === "bare-metal" ||
            rawMeta.category === "dedicated" ||
            rawMeta.category === "vds" ||
            rawMeta.category === "vps"
              ? rawMeta.category
              : undefined;
          let verifiedCpuCores: number | undefined;
          let verifiedRamTotalGb: number | undefined;
          let verifiedDiskTotalGb: number | undefined;
          let verifiedBandwidthQuotaTb: number | undefined;
          if (rawService === "infra") {
            const { INFRA_OS_IMAGES, INFRA_PLANS, parsePlanHardwareSpecs } = await import("@/lib/infra-plans");
            const requestedOsId = typeof rawMeta.osId === "string" ? rawMeta.osId.trim() : "";
            const requestedOs = INFRA_OS_IMAGES.find((os) => os.id === requestedOsId);
            if (
              !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(requestedOsId) ||
              requestedOsId.length > 64 ||
              requestedOs?.family === "Windows" ||
              /^(?:win|windows)(?:-|$)/i.test(requestedOsId)
            ) {
              return Response.json(
                { ok: false, error: "This operating system is not supported for automated deployment." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { listProxmoxTemplates, matchTemplateVmidForOs } = await import(
              "@/lib/server/proxmox.server"
            );
            const templates = await listProxmoxTemplates();
            if (!matchTemplateVmidForOs(templates, requestedOsId)) {
              const osDescription =
                requestedOs?.label ||
                (typeof rawMeta.os === "string" ? rawMeta.os.slice(0, 64) : requestedOsId);
              return Response.json(
                {
                  ok: false,
                  error: `${osDescription} is not installed as a matching deployment template. No payment order was created.`,
                },
                { status: 409, headers: { "Cache-Control": "no-store" } },
              );
            }
            const matchedPlan = INFRA_PLANS.find((p) => p.id === planId);
            if (matchedPlan) {
              const specs = parsePlanHardwareSpecs(matchedPlan);
              planName = matchedPlan.name;
              verifiedCategory = matchedPlan.category;
              verifiedCpuCores = specs.cpuCores;
              verifiedRamTotalGb = specs.ramTotalGb;
              verifiedDiskTotalGb = specs.diskTotalGb;
              verifiedBandwidthQuotaTb = specs.bandwidthQuotaTb;
              // Allow up to 20% annual discount floor + optional add-ons, never below discounted monthly base
              const minAllowedInr = Math.floor(matchedPlan.priceMonthlyInr * 0.8);
              if (amountInr < minAllowedInr) {
                amountInr = matchedPlan.priceMonthlyInr;
              }
            }
          } else if (rawService === "db") {
            const { SPARROWX_DB_PLANS } = await import("@/lib/sparrowx-db-plans");
            const matchedDb = Object.values(SPARROWX_DB_PLANS).find((p) => p.id === planId);
            if (matchedDb && matchedDb.priceInrMonthly > 0) {
              planName = matchedDb.name;
              if (amountInr < matchedDb.priceInrMonthly) {
                amountInr = matchedDb.priceInrMonthly;
              }
            }
          }

          if (!Number.isFinite(amountInr) || amountInr < 1 || amountInr > 500_000) {
            return Response.json(
              { ok: false, error: "Payment amount must be between ₹1 and ₹500,000." },
              { status: 400 },
            );
          }

          const rawSshKey = typeof rawMeta.sshPublicKey === "string" ? rawMeta.sshPublicKey.trim() : "";
          const safeSshKey =
            rawSshKey && /^(ssh-(ed25519|rsa|ecdsa)|ecdsa-sha2-nistp\d+)\s+[A-Za-z0-9+/=]+/.test(rawSshKey)
              ? rawSshKey.slice(0, 2048)
              : undefined;

          const order = mod.createSparrowxPayOrder({
            method,
            service: rawService as PayService,
            planId,
            planName,
            amountInr,
            customerEmail:
              claims?.email || (typeof body.customerEmail === "string" ? body.customerEmail : ""),
            metadata: {
              ...(verifiedCategory ? { category: verifiedCategory } : {}),
              ...(typeof rawMeta.hostname === "string" ? { hostname: rawMeta.hostname.slice(0, 120) } : {}),
              ...(typeof rawMeta.region === "string" ? { region: rawMeta.region.slice(0, 64) } : {}),
              ...(typeof rawMeta.os === "string" ? { os: rawMeta.os.slice(0, 64) } : {}),
              ...(typeof rawMeta.osId === "string" ? { osId: rawMeta.osId.slice(0, 48) } : {}),
              ...(safeSshKey ? { sshPublicKey: safeSshKey } : {}),
              ...(verifiedCpuCores ? { cpuCores: verifiedCpuCores } : {}),
              ...(verifiedRamTotalGb ? { ramTotalGb: verifiedRamTotalGb } : {}),
              ...(verifiedDiskTotalGb ? { diskTotalGb: verifiedDiskTotalGb } : {}),
              ...(verifiedBandwidthQuotaTb ? { bandwidthQuotaTb: verifiedBandwidthQuotaTb } : {}),
              // Security (C-09): ALWAYS derive coinsToCredit server-side from verified amountInr
              coinsToCredit: Math.round(amountInr),
            },
          });

          emitServerTelemetry({
            category: "billing",
            severity: "info",
            service: `SparrowX ${order.service}`,
            title: `Checkout Order Created · ${order.planName}`,
            ip,
            dedupeKey: `pay-order-created:${order.orderId}`,
            fields: {
              "Order ID": order.orderId,
              Service: order.service,
              Plan: `${order.planName} (${order.planId})`,
              Amount: `₹${order.amountInr} (${order.exactAmount} ${order.currency})`,
              Method: order.method,
              Customer: order.customerEmail,
            },
          });

          return Response.json(
            { ok: true, order, config: mod.getSparrowxPayPublicConfig() },
            { status: 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : "Failed to create payment order";
          return Response.json({ ok: false, error: message }, { status: 400 });
        }
      },
    },
  },
});
