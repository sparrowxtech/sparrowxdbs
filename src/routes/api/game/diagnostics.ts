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
          const { checkDbRateLimit, extractClientIp } = await import("@/lib/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`game-diag:${ip}`, 20, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const { getPanelSsoIdentity, isEffectiveGameAdmin } = await import(
            "@/lib/server/portal.server"
          );
          const { listUserServers, pullServerFileFromUrl } = await import("@/lib/server/ptero.server");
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
            action?: "diagnose" | "autofix" | "install_plugin";
            serverId?: number;
            identifier?: string;
            fixAction?: GameFixAction;
            pluginId?: string;
          } | null;

          const action = body?.action;
          const serverId = Number(body?.serverId);
          const identifier = String(body?.identifier || "").trim();

          if (
            (action !== "diagnose" && action !== "autofix" && action !== "install_plugin") ||
            !Number.isInteger(serverId) ||
            serverId <= 0 ||
            !/^[a-z0-9]{6,16}$/i.test(identifier)
          ) {
            return Response.json(
              { ok: false, error: "Valid action, serverId, and server identifier are required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = await isEffectiveGameAdmin(identity.email);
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

          if (action === "install_plugin") {
            const CURATED_GAME_PLUGINS: Record<
              string,
              { name: string; url: string; directory: string; filename: string }
            > = {
              essentialsx: {
                name: "EssentialsX",
                url: "https://github.com/EssentialsX/Essentials/releases/latest/download/EssentialsX.jar",
                directory: "/plugins",
                filename: "EssentialsX.jar",
              },
              luckperms: {
                name: "LuckPerms",
                url: "https://download.luckperms.net/1560/bukkit/loader/LuckPerms-Bukkit-5.4.145.jar",
                directory: "/plugins",
                filename: "LuckPerms-Bukkit.jar",
              },
              vault: {
                name: "Vault",
                url: "https://github.com/MilkBowl/Vault/releases/download/1.7.3/Vault.jar",
                directory: "/plugins",
                filename: "Vault.jar",
              },
              viaversion: {
                name: "ViaVersion",
                url: "https://github.com/ViaVersion/ViaVersion/releases/latest/download/ViaVersion.jar",
                directory: "/plugins",
                filename: "ViaVersion.jar",
              },
              geyser: {
                name: "GeyserMC",
                url: "https://download.geysermc.org/v2/projects/geyser/versions/latest/builds/latest/downloads/spigot",
                directory: "/plugins",
                filename: "Geyser-Spigot.jar",
              },
              spark: {
                name: "spark Profiler",
                url: "https://ci.lucko.me/job/spark/lastSuccessfulBuild/artifact/spark-bukkit/build/libs/spark-bukkit.jar",
                directory: "/plugins",
                filename: "spark.jar",
              },
            };
            const pluginKey = String(body?.pluginId || "").trim().toLowerCase();
            const curated = CURATED_GAME_PLUGINS[pluginKey];
            if (!curated) {
              return Response.json(
                { ok: false, error: "Unsupported or unverified plugin ID." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            try {
              await pullServerFileFromUrl(
                identifier,
                curated.url,
                curated.directory,
                curated.filename,
              );
              return Response.json(
                {
                  ok: true,
                  plugin: curated.name,
                  directory: curated.directory,
                  filename: curated.filename,
                  detail: `${curated.name} downloaded into ${curated.directory}/${curated.filename}. Restart your server to activate.`,
                },
                { status: 200, headers: { "Cache-Control": "no-store" } },
              );
            } catch (pullErr) {
              return Response.json(
                {
                  ok: false,
                  plugin: curated.name,
                  directory: curated.directory,
                  filename: curated.filename,
                  detail:
                    pullErr instanceof Error
                      ? pullErr.message
                      : `Failed to pull ${curated.name} onto server.`,
                },
                { status: 502, headers: { "Cache-Control": "no-store" } },
              );
            }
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
        } catch {
          return Response.json(
            {
              ok: false,
              error: "SparrowX Game diagnostic request failed.",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
