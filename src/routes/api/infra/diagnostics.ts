import { createFileRoute } from "@tanstack/react-router";
import type { InfraFixAction } from "@/services/infra/server/infra-autofix.server";

const ALLOWED_INFRA_ACTIONS = new Set<InfraFixAction>([
  "unlock_vm",
  "power_recover_vm",
  "clean_disk_space",
  "recover_memory",
  "repair_ssh",
  "repair_rdp",
  "repair_network_dns",
  "optimize_low_latency",
  "tune_vm_network",
  "graceful_reboot",
  "cloudinit_reboot",
  "fix_all",
]);

export const Route = createFileRoute("/api/infra/diagnostics")({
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
          const rate = checkDbRateLimit(`infra-diag:${ip}`, 20, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const { getManagedInfraServerById } = await import("@/services/infra/server/proxmox.server");
          const { diagnoseInfraServer, executeInfraAutoFix } = await import(
            "@/services/infra/server/infra-autofix.server"
          );

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const body = (await request.json().catch(() => null)) as {
            action?: "diagnose" | "autofix" | "optimize_fleet" | "tune_fleet_network";
            serverId?: string;
            fixAction?: InfraFixAction;
            includeRdpCheck?: boolean;
          } | null;

          const action = body?.action;
          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));

          if (action === "tune_fleet_network") {
            if (!isAdmin) {
              return Response.json(
                { ok: false, error: "Admin privileges required for fleet network tuning." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { tuneFleetProxmoxNetwork } = await import(
              "@/services/infra/server/proxmox.server"
            );
            const tuneRes = await tuneFleetProxmoxNetwork({
              email: claims?.email,
              isAdmin: true,
            });
            return Response.json(tuneRes, {
              status: tuneRes.ok ? 200 : tuneRes.statusCode || 200,
              headers: { "Cache-Control": "no-store" },
            });
          }

          if (action === "optimize_fleet") {
            if (!isAdmin) {
              return Response.json(
                { ok: false, error: "Admin privileges required for fleet-wide maintenance." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            const { applyFleetLowLatencyMaintenance } = await import("@/services/infra/server/proxmox.server");
            const fleetRes = await applyFleetLowLatencyMaintenance({
              email: claims?.email,
              isAdmin: true,
            });
            return Response.json(fleetRes, {
              status: fleetRes.ok ? 200 : fleetRes.statusCode || 200,
              headers: { "Cache-Control": "no-store" },
            });
          }

          const serverId = String(body?.serverId || "").trim();
          if ((action !== "diagnose" && action !== "autofix") || !serverId) {
            return Response.json(
              { ok: false, error: "Valid action and serverId are required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const server = await getManagedInfraServerById(serverId);
          if (!server) {
            return Response.json(
              { ok: false, error: "Server instance not found." },
              { status: 404, headers: { "Cache-Control": "no-store" } },
            );
          }

          const callerEmail = claims?.email?.trim().toLowerCase() || "";
          if (!isAdmin && (!callerEmail || (server.ownerEmail || "").toLowerCase() !== callerEmail)) {
            return Response.json(
              { ok: false, error: "Forbidden: server belongs to another account." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          const opts = { includeRdpCheck: Boolean(body?.includeRdpCheck) };
          if (action === "diagnose") {
            const report = await diagnoseInfraServer(server, opts);
            return Response.json(report, { headers: { "Cache-Control": "no-store" } });
          }

          const fixAction = body?.fixAction;
          if (!fixAction || !ALLOWED_INFRA_ACTIONS.has(fixAction)) {
            return Response.json(
              { ok: false, error: "Invalid auto-fix action." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const result = await executeInfraAutoFix(server, fixAction, opts);
          return Response.json(result, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json(
            {
              ok: false,
              error: "SparrowX Infra diagnostic request failed.",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
