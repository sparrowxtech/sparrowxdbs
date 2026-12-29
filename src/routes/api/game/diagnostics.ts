import { createFileRoute } from "@tanstack/react-router";
import type { GameFixAction } from "@/services/game/server/game-autofix.server";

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

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function handleDiagnosticsPost(request: Request): Promise<Response> {
  try {
    const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
    const ip = extractClientIp(request);
    const rate = checkDbRateLimit(`game-diag-ip:${ip}`, 20, 60_000);
    if (!rate.allowed) {
      return Response.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec), ...NO_STORE_HEADERS },
        },
      );
    }

    const { getPanelSsoIdentity, isEffectiveGameAdmin } = await import("@/services/game/server/portal.server");
    const { listUserServers, pullServerFileFromUrl } = await import("@/services/game/server/ptero.server");
    const { diagnoseGameServer, executeGameAutoFix } = await import(
      "@/services/game/server/game-autofix.server"
    );
    const {
      assertValidPteroIdentifier,
      assertValidPteroIntId,
      checkGameAccountStanding,
      sanitizePublicErrorMessage,
    } = await import("@/services/security/server/tenant-security.server");

    const identity = await getPanelSsoIdentity(request);
    if (!identity) {
      return Response.json(
        {
          ok: false,
          code: "UNAUTHENTICATED",
          error: "Sign in to access SparrowX Game Diagnostics.",
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const standing = await checkGameAccountStanding(identity.email);
    if (standing.isBanned) {
      return Response.json(
        {
          ok: false,
          code: "ACCOUNT_BANNED",
          error: "Your account is suspended from SparrowX Game Hosting.",
        },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      action?: "diagnose" | "autofix" | "install_plugin";
      serverId?: unknown;
      identifier?: unknown;
      fixAction?: GameFixAction;
      pluginId?: unknown;
    } | null;

    const action = body?.action;
    if (action !== "diagnose" && action !== "autofix" && action !== "install_plugin") {
      return Response.json(
        {
          ok: false,
          code: "INVALID_REQUEST",
          error: "Valid action, serverId, and server identifier are required.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    let serverId: number;
    let identifier: string;
    try {
      serverId = assertValidPteroIntId(body?.serverId, "serverId");
      identifier = assertValidPteroIdentifier(body?.identifier);
    } catch {
      return Response.json(
        {
          ok: false,
          code: "INVALID_REQUEST",
          error: "Valid action, serverId, and server identifier are required.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const userKey = identity.email.trim().toLowerCase();
    const isMutatingAction = action === "autofix" || action === "install_plugin";
    const userRate = checkDbRateLimit(
      isMutatingAction ? `game-diag-mutate:${userKey}` : `game-diag-user:${userKey}`,
      isMutatingAction ? 6 : 15,
      60_000,
    );
    if (!userRate.allowed) {
      return Response.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error: `Rate limit exceeded. Retry in ${userRate.retryAfterSec}s.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(userRate.retryAfterSec), ...NO_STORE_HEADERS },
        },
      );
    }

    const isAdmin = await isEffectiveGameAdmin(identity.email);
    if (!isAdmin) {
      if (!identity.pteroUserId) {
        return Response.json(
          {
            ok: false,
            code: "PANEL_ACCOUNT_NOT_LINKED",
            error: "No game account linked to this session.",
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
      const userServers = await listUserServers(identity.pteroUserId);
      const ownedServer = userServers.find(
        (s) => s.id === serverId && s.identifier.toLowerCase() === identifier.toLowerCase(),
      );
      if (!ownedServer) {
        return Response.json(
          {
            ok: false,
            code: "SERVER_FORBIDDEN",
            error: "Forbidden: you do not own this game server.",
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
      if (isMutatingAction && ownedServer.status === "SUSPENDED") {
        return Response.json(
          {
            ok: false,
            code: "SERVER_SUSPENDED",
            error: "Suspended servers cannot run auto-fix or plugin installations.",
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
    }

    if (action === "diagnose") {
      const report = await diagnoseGameServer(serverId, identifier);
      return Response.json(report, { headers: NO_STORE_HEADERS });
    }

    if (action === "install_plugin") {
      const pluginKey = String(body?.pluginId || "").trim().toLowerCase();
      const curated = CURATED_GAME_PLUGINS[pluginKey];
      if (!curated) {
        return Response.json(
          {
            ok: false,
            code: "UNSUPPORTED_PLUGIN",
            error: "Unsupported or unverified plugin ID.",
          },
          { status: 400, headers: NO_STORE_HEADERS },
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
          { status: 200, headers: NO_STORE_HEADERS },
        );
      } catch (pullErr) {
        return Response.json(
          {
            ok: false,
            code: "PLUGIN_INSTALL_FAILED",
            plugin: curated.name,
            directory: curated.directory,
            filename: curated.filename,
            detail: sanitizePublicErrorMessage(
              pullErr,
              `Failed to install ${curated.name} onto server.`,
            ),
          },
          { status: 502, headers: NO_STORE_HEADERS },
        );
      }
    }

    const fixAction = body?.fixAction;
    if (!fixAction || !ALLOWED_FIX_ACTIONS.has(fixAction)) {
      return Response.json(
        {
          ok: false,
          code: "INVALID_FIX_ACTION",
          error: "Invalid auto-fix action.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const result = await executeGameAutoFix(serverId, identifier, fixAction);
    return Response.json(result, { headers: NO_STORE_HEADERS });
  } catch {
    return Response.json(
      {
        ok: false,
        code: "DIAGNOSTICS_ERROR",
        error: "SparrowX Game diagnostic request failed.",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export const Route = createFileRoute("/api/game/diagnostics")({
  server: {
    handlers: {
      POST: async ({ request }) => handleDiagnosticsPost(request),
    },
  },
});
