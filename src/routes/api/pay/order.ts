import { createFileRoute } from "@tanstack/react-router";
import type { PayService, SparrowxPayOrder } from "@/services/billing/server/sparrowx-pay.server";
import type { SwitchableServiceKey } from "@/services/platform/lib/service-availability";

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
            "@/services/database/server/db-auth.server"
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
          const mod = await import("@/services/billing/server/sparrowx-pay.server");
          const { razorpayCredentials } = await import("@/services/platform/server/config.server");
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          const isAdmin = hasValidAdminKey(request) || (await isActiveAdminClaims(claims));

          if (url.searchParams.get("config") === "1") {
            const baseConfig = mod.getSparrowxPayPublicConfig();
            const rzCreds = razorpayCredentials();
            return Response.json(
              {
                ok: true,
                config: {
                  ...baseConfig,
                  razorpay: {
                    configured: rzCreds.configured,
                    keyId: rzCreds.keyId ?? null,
                    ...(isAdmin ? { missingEnvVars: rzCreds.missingEnvVars } : {}),
                  },
                  checkoutReady: rzCreds.configured,
                },
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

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
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`pay-order-post:${ip}`, 15, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const body = (await request.json()) as Record<string, unknown>;
          const mod = await import("@/services/billing/server/sparrowx-pay.server");
          const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          if (!claims?.email) {
            return Response.json(
              { ok: false, error: "Authentication required to create a payment order." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const rawMethod = typeof body.method === "string" ? body.method.trim().toLowerCase() : "razorpay";
          if (rawMethod !== "razorpay" && rawMethod !== "sparrowx_coins") {
            return Response.json(
              { ok: false, error: "Only Pay and Sparrow Credits are supported." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const method = rawMethod;
          const ALLOWED_PAY_SERVICES = new Set<PayService>([
            "wallet",
            "infra",
            "db",
            "shield",
            "netsec",
            "game",
            "deploy",
            "ai",
            "agents",
            "dpdp",
            "gateway",
            "drop",
          ]);
          const rawService = typeof body.service === "string" ? body.service.trim().toLowerCase() : "wallet";
          if (!ALLOWED_PAY_SERVICES.has(rawService as PayService)) {
            return Response.json(
              { ok: false, error: "Unsupported payment service specified." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const service = rawService as PayService;
          const planId = typeof body.planId === "string" ? body.planId.trim().slice(0, 80) : "coins-topup";
          let planName = typeof body.planName === "string" ? body.planName.trim().slice(0, 120) : "SparrowX Coins";
          let amountInr = Math.round(Number(body.amountInr) || 0);
          const rawMeta =
            typeof body.metadata === "object" && body.metadata
              ? (body.metadata as Record<string, unknown>)
              : {};

          const rawCycle = String(rawMeta.billingCycle || body.billingCycle || "monthly").trim().toLowerCase();
          const billingCycle: "monthly" | "quarterly" | "annual" =
            rawCycle === "annual" ? "annual" : rawCycle === "quarterly" ? "quarterly" : "monthly";
          const isSemiannual = rawCycle === "semiannual";
          let verifiedPeriodDays = billingCycle === "annual" ? 365 : isSemiannual ? 180 : billingCycle === "quarterly" ? 90 : 30;

          // Pre-launch safety: block creating NEW service orders (non-invoice, non-wallet) for disabled/retired services
          const requestedInvoiceId =
            typeof rawMeta.invoiceId === "string" ? rawMeta.invoiceId.trim().slice(0, 80) : "";
          if (!requestedInvoiceId && service !== "wallet") {
            if (service === "agents" || service === "dpdp") {
              return Response.json(
                {
                  ok: false,
                  error: "This service has been permanently retired and is no longer accepting orders.",
                },
                { status: 410, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { getServiceStatus } = await import(
              "@/services/platform/lib/service-availability"
            );
            const switchMap: Partial<Record<PayService, SwitchableServiceKey>> = {
              db: "db",
              deploy: "deploy",
              gateway: "gateway",
              infra: "infra",
              game: "game",
              drop: "drop",
              ai: "ai",
              shield: "security",
              netsec: "security",
            };
            const switchKey = switchMap[service];
            if (switchKey) {
              const switchStatus = getServiceStatus(switchKey);
              if (switchStatus !== "enabled") {
                return Response.json(
                  {
                    ok: false,
                    error:
                      switchStatus === "retired"
                        ? "This service has been permanently retired and is no longer accepting orders."
                        : "This service is temporarily disabled and not accepting new orders right now.",
                  },
                  { status: switchStatus === "retired" ? 410 : 503, headers: { "Cache-Control": "no-store" } },
                );
              }
            }
          }

          // Security (C-04): Authoritative server-side SKU pricing & hardware specs across ALL services.
          // Never trust client-supplied prices, arbitrary hardware specs, or unvalidated category overrides.
          let verifiedCategory: "bare-metal" | "dedicated" | "vds" | "vps" | undefined;
          let verifiedCpuCores: number | undefined;
          let verifiedRamTotalGb: number | undefined;
          let verifiedDiskTotalGb: number | undefined;
          let verifiedBandwidthQuotaTb: number | undefined;
          let verifiedExtraIpv4 = 0;
          let verifiedNightlyBackup = false;
          let verifiedWireguardMesh = true;
          let verifiedInvoiceId: string | undefined;

          if (requestedInvoiceId) {
            const { getInvoiceById } = await import("@/services/billing/server/paymenter-engine.server");
            const invoice = await getInvoiceById(requestedInvoiceId);
            if (!invoice) {
              return Response.json(
                { ok: false, error: "Invoice not found." },
                { status: 404, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (invoice.userEmail.toLowerCase() !== claims.email.trim().toLowerCase()) {
              return Response.json(
                { ok: false, error: "Forbidden: invoice belongs to another account." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (invoice.status !== "unpaid" && invoice.status !== "overdue") {
              return Response.json(
                { ok: false, error: `Invoice is already ${invoice.status}.` },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            verifiedInvoiceId = invoice.id;
            verifiedPeriodDays = 0;
            amountInr = Math.max(10, Math.round(invoice.totalInr));
            planName = `Invoice ${invoice.invoiceNumber}`;
          } else if (service === "wallet") {
            verifiedPeriodDays = 0;
            if (!Number.isFinite(amountInr) || amountInr < 10 || amountInr > 500_000) {
              return Response.json(
                { ok: false, error: "Wallet top-up amount must be between ₹10 and ₹500,000." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            planName = `${amountInr.toLocaleString("en-IN")} SparrowX Coins`;
          } else if (service === "infra") {
            const {
              computePlanPrice,
              DEDICATED_IPV4_ADDON_INR,
              DEDICATED_IPV4_ADDON_USD,
              INFRA_OS_IMAGES,
              INFRA_PLANS,
              parsePlanHardwareSpecs,
            } = await import("@/services/infra/lib/infra-plans");
            const matchedPlan = INFRA_PLANS.find((p) => p.id === planId);
            if (!matchedPlan) {
              return Response.json(
                { ok: false, error: "Unknown Cloud Infra plan selected. Please select a valid plan." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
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
              "@/services/infra/server/proxmox.server"
            );
            const templates = await listProxmoxTemplates();
            if (!matchTemplateVmidForOs(templates, requestedOsId)) {
              const osDescription =
                requestedOs?.label ||
                (typeof rawMeta.os === "string" ? rawMeta.os.slice(0, 64) : requestedOsId);
              return Response.json(
                {
                  ok: false,
                  error: `${osDescription} is not installed as a matching deployment image. No payment order was created.`,
                },
                { status: 409, headers: { "Cache-Control": "no-store" } },
              );
            }
            const specs = parsePlanHardwareSpecs(matchedPlan);
            planName = matchedPlan.name;
            verifiedCategory = matchedPlan.category;
            verifiedCpuCores = specs.cpuCores;
            verifiedRamTotalGb = specs.ramTotalGb;
            verifiedDiskTotalGb = specs.diskTotalGb;
            verifiedBandwidthQuotaTb = specs.bandwidthQuotaTb;
            verifiedExtraIpv4 = Math.max(0, Math.min(4, Math.floor(Number(rawMeta.extraIpv4) || 0)));
            verifiedNightlyBackup = Boolean(rawMeta.enableNightlyBackup);
            verifiedWireguardMesh = rawMeta.enableWireguardMesh !== false;
            const addonMonthlyInr =
              (requestedOs?.monthlyAddonInr ?? 0) +
              verifiedExtraIpv4 * DEDICATED_IPV4_ADDON_INR +
              (verifiedNightlyBackup ? 679 : 0);
            const addonMonthlyUsd =
              (requestedOs?.monthlyAddonUsd ?? 0) +
              verifiedExtraIpv4 * DEDICATED_IPV4_ADDON_USD +
              (verifiedNightlyBackup ? 8 : 0);
            const computed = computePlanPrice(matchedPlan, "INR", billingCycle, addonMonthlyUsd, addonMonthlyInr);
            amountInr = Math.max(matchedPlan.priceMonthlyInr, Math.round(computed.totalAmount));
          } else if (service === "db") {
            const { SPARROWX_DB_PLANS } = await import("@/services/database/lib/sparrowx-db-plans");
            const matchedDb = Object.values(SPARROWX_DB_PLANS).find((p) => p.id === planId);
            if (!matchedDb || matchedDb.priceInrMonthly <= 0) {
              return Response.json(
                { ok: false, error: "Invalid paid Cloud DB plan selected." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            planName = matchedDb.name;
            const multiplier = billingCycle === "annual" ? 12 * 0.8 : billingCycle === "quarterly" ? 3 * 0.85 : 1;
            amountInr = Math.max(matchedDb.priceInrMonthly, Math.round(matchedDb.priceInrMonthly * multiplier));
          } else if (service === "shield" || service === "netsec") {
            const { SPARROWX_PLANS } = await import("@/services/billing/lib/sparrowx-plans");
            const matchedShield = SPARROWX_PLANS.find((p) => p.id === planId);
            if (!matchedShield) {
              return Response.json(
                { ok: false, error: "Invalid SparrowX Shield subscription plan selected." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            planName = matchedShield.name;
            const usdTotal =
              billingCycle === "annual"
                ? matchedShield.annualPriceMonthly * 12
                : billingCycle === "quarterly"
                  ? matchedShield.monthlyPrice * 3
                  : matchedShield.monthlyPrice;
            const inrPerUsd = Math.max(50, Number(process.env.SPARROWX_INR_PER_USDT) || 86);
            amountInr = Math.max(429, Math.round(usdTotal * inrPerUsd));
          } else if (service === "drop") {
            const { findDropPlanById } = await import("@/services/drop/lib/drop-plans");
            // Keep exact legacy SKU labels & prices for existing tests/invoices
            const LEGACY_DROP_SKUS: Record<
              string,
              { planName: string; monthlyInr: number; forceAnnual?: boolean }
            > = {
              "drop-pro": {
                planName: "SparrowX Drop Pro Vault (500 GB)",
                monthlyInr: 199,
              },
              "drop-pro-vault": {
                planName: "SparrowX Drop Pro Vault (500 GB)",
                monthlyInr: 199,
              },
              "drop-pro-annual": {
                planName: "SparrowX Drop Pro Vault (500 GB · Annual)",
                monthlyInr: 199,
                forceAnnual: true,
              },
              "drop-pro-max": {
                planName: "SparrowX Drop Pro Max (1 TB)",
                monthlyInr: 499,
              },
              "drop-pro-max-annual": {
                planName: "SparrowX Drop Pro Max (1 TB · Annual)",
                monthlyInr: 499,
                forceAnnual: true,
              },
            };
            const cleanDropId = planId.trim().toLowerCase();
            const legacyMatch = LEGACY_DROP_SKUS[cleanDropId];
            const tieredMatch = !legacyMatch ? findDropPlanById(cleanDropId) : null;
            if (!legacyMatch && !tieredMatch) {
              return Response.json(
                { ok: false, error: "Invalid SparrowX Drop plan selected." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const resolvedPlanName = legacyMatch ? legacyMatch.planName : tieredMatch!.fullName;
            const resolvedMonthlyInr = legacyMatch ? legacyMatch.monthlyInr : tieredMatch!.priceMonthlyInr;
            const isAnnual =
              Boolean(legacyMatch?.forceAnnual) ||
              cleanDropId.endsWith("-annual") ||
              billingCycle === "annual";
            const isQuarterly = !isAnnual && !isSemiannual && billingCycle === "quarterly";
            verifiedPeriodDays = isAnnual ? 365 : isSemiannual ? 180 : isQuarterly ? 90 : 30;
            planName = resolvedPlanName;
            amountInr = isAnnual
              ? Math.round(resolvedMonthlyInr * 12 * 0.8)
              : isSemiannual
                ? Math.round(resolvedMonthlyInr * 6 * 0.82)
                : isQuarterly
                  ? Math.round(resolvedMonthlyInr * 3 * 0.85)
                  : resolvedMonthlyInr;
          } else {
            // Authoritative minimum SKU pricing for Deploy, AI, Agents, DPDP, Gateway, Game plans
            const SERVICE_MIN_MONTHLY_INR: Record<string, number> = {
              deploy: 499,
              ai: 499,
              agents: 499,
              dpdp: 999,
              gateway: 499,
              game: 199,
            };
            const floorMonthly = SERVICE_MIN_MONTHLY_INR[service] ?? 499;
            const minRequired =
              billingCycle === "annual"
                ? Math.round(floorMonthly * 12 * 0.8)
                : billingCycle === "quarterly"
                  ? Math.round(floorMonthly * 3 * 0.85)
                  : floorMonthly;
            if (!Number.isFinite(amountInr) || amountInr < minRequired) {
              return Response.json(
                {
                  ok: false,
                  error: `Invalid plan pricing for ${service}. Minimum ${billingCycle} plan total is ₹${minRequired}.`,
                },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          if (!Number.isFinite(amountInr) || amountInr < 10 || amountInr > 500_000) {
            return Response.json(
              { ok: false, error: "Payment amount must be between ₹10 and ₹500,000." },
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
            service,
            planId,
            planName,
            amountInr,
            customerEmail: claims.email.trim().toLowerCase(),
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
              billingCycle,
              ...(verifiedPeriodDays > 0 ? { periodDays: verifiedPeriodDays } : {}),
              ...(service === "infra"
                ? {
                    extraIpv4: verifiedExtraIpv4,
                    enableNightlyBackup: verifiedNightlyBackup,
                    enableWireguardMesh: verifiedWireguardMesh,
                  }
                : {}),
              // Security (C-09): ALWAYS derive coinsToCredit server-side from verified amountInr
              coinsToCredit: Math.round(amountInr),
              ...(verifiedInvoiceId ? { invoiceId: verifiedInvoiceId } : {}),
            },
          });

          let finalOrder = order;
          if (order.method === "razorpay") {
            try {
              const { createServiceOrder } = await import("@/services/billing/server/razorpay.server");
              const rz = await createServiceOrder({
                sparrowxOrderId: order.orderId,
                amountInr: order.amountInr,
                service: order.service,
                planId: order.planId,
                planName: order.planName,
                customerEmail: order.customerEmail,
              });
              finalOrder =
                mod.attachRazorpayOrderToSparrowxOrder(
                  order.orderId,
                  rz.razorpayOrderId,
                  rz.keyId,
                ) || { ...order, razorpayOrderId: rz.razorpayOrderId, razorpayKeyId: rz.keyId };
            } catch (rzErr) {
              const { sanitizePublicErrorMessage } = await import(
                "@/services/security/server/tenant-security.server"
              );
              const msg = sanitizePublicErrorMessage(
                rzErr,
                "Online checkout is temporarily unavailable. Please try again or contact support.",
              );
              return Response.json(
                { ok: false, error: msg },
                { status: 503, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          emitServerTelemetry({
            category: "billing",
            severity: "info",
            service: `SparrowX ${finalOrder.service}`,
            title: `Checkout Order Created · ${finalOrder.planName}`,
            ip,
            dedupeKey: `pay-order-created:${finalOrder.orderId}`,
            fields: {
              "Order ID": finalOrder.orderId,
              Service: finalOrder.service,
              Plan: `${finalOrder.planName} (${finalOrder.planId})`,
              Amount: `₹${finalOrder.amountInr} (${finalOrder.exactAmount} ${finalOrder.currency})`,
              Method: finalOrder.method,
              Customer: finalOrder.customerEmail,
            },
          });

          const { razorpayCredentials } = await import("@/services/platform/server/config.server");
          const baseConfig = mod.getSparrowxPayPublicConfig();
          const rzCreds = razorpayCredentials();
          return Response.json(
            {
              ok: true,
              order: finalOrder,
              config: {
                ...baseConfig,
                razorpay: {
                  configured: rzCreds.configured,
                  keyId: rzCreds.keyId ?? null,
                },
                checkoutReady: rzCreds.configured,
              },
            },
            { status: 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const message = sanitizePublicErrorMessage(
            err,
            "We ran into an error creating your payment order. Please try again or contact support.",
          );
          return Response.json(
            { ok: false, error: message },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
