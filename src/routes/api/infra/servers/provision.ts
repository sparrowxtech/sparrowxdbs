import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/provision")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/services/database/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-provision:${ip}`, 10, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          if (!isAdmin && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const body = await request.json();
          const orderId = String(body.orderId || "").trim().toUpperCase();

          const { isInfraOrderProvisioned, provisionServerFromPaidOrder } = await import(
            "@/services/infra/server/proxmox.server"
          );

          let boundPlanId = String(body.planId || "vps-starter");
          let boundPlanName = String(body.planName || "VPS-Builder NVMe");
          let boundPriceInr = Number(body.monthlyPriceInr || 849);
          let boundCategory: "bare-metal" | "dedicated" | "vds" | "vps" =
            body.category === "bare-metal" ||
            body.category === "dedicated" ||
            body.category === "vds" ||
            body.category === "vps"
              ? body.category
              : "vps";
          let boundOwnerEmail = claims?.email?.trim().toLowerCase();
          let boundOsId = typeof body.osId === "string" ? body.osId.trim() : undefined;
          let boundSshKey = typeof body.sshPublicKey === "string" ? body.sshPublicKey.trim() : undefined;
          let boundCpuCores = Number(body.cpuCores) || undefined;
          let boundRamTotalGb = Number(body.ramTotalGb) || undefined;
          let boundDiskTotalGb = Number(body.diskTotalGb) || undefined;
          let boundBandwidthQuotaTb = Number(body.bandwidthQuotaTb) || undefined;

          // Non-admin callers MUST present a verified, unredeemed PAID infra payment order owned by their account
          if (!isAdmin) {
            if (!orderId) {
              return Response.json(
                { ok: false, error: "A verified paid orderId is required to provision a server." },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (isInfraOrderProvisioned(orderId)) {
              return Response.json(
                { ok: false, error: "Order has already been provisioned." },
                { status: 409, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { getSparrowxPayOrder } = await import("@/services/billing/server/sparrowx-pay.server");
            const { getUpiOrder } = await import("@/services/billing/server/upi-payments.server");
            const payOrder = getSparrowxPayOrder(orderId);
            const upiOrder = getUpiOrder(orderId);
            const verifiedOrder = payOrder?.status === "PAID" ? payOrder : upiOrder?.status === "PAID" ? upiOrder : null;
            if (!verifiedOrder) {
              return Response.json(
                { ok: false, error: "Payment verification required before provisioning." },
                { status: 402, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (verifiedOrder.service !== "infra") {
              return Response.json(
                { ok: false, error: "Order is not valid for infrastructure provisioning." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            if (
              claims &&
              verifiedOrder.customerEmail.toLowerCase() !== claims.email.toLowerCase()
            ) {
              return Response.json(
                { ok: false, error: "Forbidden: order belongs to another account." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            // Bind server specs strictly to the verified PAID order (prevent price/plan/category tampering)
            boundPlanId = verifiedOrder.planId;
            boundPlanName = verifiedOrder.planName;
            boundPriceInr = verifiedOrder.amountInr;
            boundCategory =
              ("metadata" in verifiedOrder && verifiedOrder.metadata?.category) || "vps";
            boundOwnerEmail = verifiedOrder.customerEmail.toLowerCase();
            boundOsId = verifiedOrder.metadata?.osId || boundOsId;
            boundSshKey = verifiedOrder.metadata?.sshPublicKey || boundSshKey;
            boundCpuCores = verifiedOrder.metadata?.cpuCores;
            boundRamTotalGb = verifiedOrder.metadata?.ramTotalGb;
            boundDiskTotalGb = verifiedOrder.metadata?.diskTotalGb;
            boundBandwidthQuotaTb = verifiedOrder.metadata?.bandwidthQuotaTb;
          }

          const preferredIpId =
            isAdmin && typeof body.preferredIpId === "string" && body.preferredIpId.trim()
              ? body.preferredIpId.trim()
              : undefined;
          const server = provisionServerFromPaidOrder({
            orderId: orderId || `SPX-${Date.now().toString(36).toUpperCase()}`,
            ownerEmail: boundOwnerEmail,
            planId: boundPlanId,
            planName: boundPlanName,
            category: boundCategory,
            hostname: String(body.hostname || "node-01.sparrowx.net"),
            region: String(body.region || "in-mum"),
            os: String(body.os || "Ubuntu 24.04 LTS"),
            ...(boundOsId ? { osId: boundOsId } : {}),
            ...(boundSshKey ? { sshPublicKey: boundSshKey } : {}),
            ...(preferredIpId ? { preferredIpId } : {}),
            ...(boundCpuCores ? { cpuCores: boundCpuCores } : {}),
            ...(boundRamTotalGb ? { ramTotalGb: boundRamTotalGb } : {}),
            ...(boundDiskTotalGb ? { diskTotalGb: boundDiskTotalGb } : {}),
            ...(boundBandwidthQuotaTb ? { bandwidthQuotaTb: boundBandwidthQuotaTb } : {}),
            monthlyPriceInr: boundPriceInr,
          });
          void import("@/services/platform/server/discord-webhook.server")
            .then(({ sendDiscordTelemetry }) =>
              sendDiscordTelemetry({
                category: "deploy",
                severity: "info",
                service: "SparrowX Cloud Infra",
                title: `Cloud Server Provisioned — ${server.name}`,
                ip,
                fields: {
                  "Server ID": server.id,
                  Plan: server.planName,
                  Category: server.category,
                  Source: isAdminKey ? "Manual / Admin API" : "Dashboard / Checkout",
                  Owner: server.ownerEmail || boundOwnerEmail || "unknown",
                  Hostname: server.hostname,
                  Region: server.region,
                  OS: server.os,
                  IPv4: server.ipv4,
                  "Monthly INR": `₹${server.monthlyPriceInr}`,
                },
              }),
            )
            .catch(() => {});
          return Response.json(
            { ok: true, server },
            { status: 200, headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Invalid provision payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
