import { createFileRoute } from "@tanstack/react-router";
import type { GameFixAction } from "@/lib/server/game-autofix.server";

const ALLOWED_FIX_ACTIONS = new Set<GameFixAction>([
  "accept_eula",
  "import_minecraft_jar",
  "switch_java_21",
  "switch_java_17",
  "switch_java_8",
  "fix_port_binding",
  "clean_disk_logs",
  "fix_oom_restart",
  "fix_python_deps",
  "fix_nodejs_deps",
  "fix_fivem_cfg",
  "fix_samp_cfg",
  "reinstall_runtime",
  "power_recover_start",
  "fix_all",
]);

export const Route = createFileRoute("/api/game/diagnostics")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { getPanelSsoIdentity, isGameAdminEmail } = await import(
            "@/lib/server/portal.server"
          );
          const { listUserServers } = await import("@/lib/server/ptero.server");
          const { diagnoseGameServer, executeGameAutoFix } = await import(
            "@/lib/server/game-autofix.server"
          );

          const identity = await getPanelSsoIdentity(request);
          if (!identity) {
            return Response.json(
              { ok: false, error: "Sign in to access SparrowX Game Diagnostics." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const body = (await request.json().catch(() => null)) as {
            action?: "diagnose" | "autofix";
            serverId?: number;
            identifier?: string;
            fixAction?: GameFixAction;
          } | null;

          const action = body?.action;
          const serverId = Number(body?.serverId);
          const identifier = String(body?.identifier || "").trim();

          if (
            (action !== "diagnose" && action !== "autofix") ||
            !Number.isInteger(serverId) ||
            serverId <= 0 ||
            !/^[a-z0-9]{6,16}$/i.test(identifier)
          ) {
            return Response.json(
              { ok: false, error: "Valid action, serverId, and server identifier are required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isGameAdminEmail(identity.email);
          if (!isAdmin) {
            if (!identity.pteroUserId) {
              return Response.json(
                { ok: false, error: "No game account linked to this session." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
            const userServers = await listUserServers(identity.pteroUserId);
            const ownsServer = userServers.some(
              (s) => s.id === serverId && s.identifier === identifier,
            );
            if (!ownsServer) {
              return Response.json(
                { ok: false, error: "Forbidden: you do not own this game server." },
                { status: 403, headers: { "Cache-Control": "no-store" } },
              );
            }
          }

          if (action === "diagnose") {
            const report = await diagnoseGameServer(serverId, identifier);
            return Response.json(report, { headers: { "Cache-Control": "no-store" } });
          }

          const fixAction = body?.fixAction;
          if (!fixAction || !ALLOWED_FIX_ACTIONS.has(fixAction)) {
            return Response.json(
              { ok: false, error: "Invalid auto-fix action." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const result = await executeGameAutoFix(serverId, identifier, fixAction);
          return Response.json(result, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          return Response.json(
            {
              ok: false,
              error:
                err instanceof Error ? err.message : "SparrowX Game diagnostic request failed.",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
