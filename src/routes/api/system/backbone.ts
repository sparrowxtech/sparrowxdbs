import net from "node:net";
import { createFileRoute } from "@tanstack/react-router";

async function probeTcp(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
  });
}

async function probeHttp(url: string, timeoutMs = 2000): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: res.status > 0 && res.status < 500, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

let cachedBackboneProbes:
  | { expiresAt: number; pgUp: boolean; postgrest: { ok: boolean; status: number }; smtpUp: boolean; pma: { ok: boolean; status: number } }
  | null = null;

export const Route = createFileRoute("/api/system/backbone")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
        const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`system-backbone:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }
        const isAdminKey = hasValidAdminKey(request);
        const claims = await readMasterSsoFromRequest(request);
        const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));

        const pgHost = process.env.POSTGRES_HOST || "127.0.0.1";
        const pgPort = Number(process.env.POSTGRES_PORT || 5432);
        const postgrestUrl = process.env.POSTGREST_INTERNAL_URL || "http://127.0.0.1:3001";
        const smtpHost = process.env.SMTP_HOST || "127.0.0.1";
        const smtpPort = Number(process.env.SMTP_PORT || 587);
        const { getProxmoxConfigStatus } = await import("@/services/infra/server/proxmox.server");
        const pteroUrl = process.env.PTERO_URL || "";
        const proxmoxStatus = getProxmoxConfigStatus();

        const now = Date.now();
        let probes = cachedBackboneProbes && cachedBackboneProbes.expiresAt > now ? cachedBackboneProbes : null;
        if (!probes) {
          const [pgUp, postgrest, smtpUp, pma] = await Promise.all([
            probeTcp(pgHost, pgPort),
            probeHttp(postgrestUrl),
            probeTcp(smtpHost, smtpPort),
            isAdmin ? probeHttp("http://sparrowx-phpmyadmin:80") : Promise.resolve({ ok: false, status: -1 }),
          ]);
          probes = { expiresAt: now + 10_000, pgUp, postgrest, smtpUp, pma };
          cachedBackboneProbes = probes;
        } else if (isAdmin && probes.pma.status === -1) {
          const pma = await probeHttp("http://sparrowx-phpmyadmin:80");
          probes = { ...probes, pma };
          cachedBackboneProbes = probes;
        }
        const { pgUp, postgrest, smtpUp, pma } = probes;
        const { isServiceEnabled } = await import("@/services/platform/lib/service-availability");

        const googleOAuthConfigured = Boolean(
          process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim(),
        );
        const githubOAuthConfigured = Boolean(
          process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim(),
        );

        // Non-admin callers only see high-level operational booleans (never internal hostnames/ports/paths)
        if (!isAdmin) {
          return Response.json(
            {
              ok: true,
              timestamp: new Date().toISOString(),
              backbone: {
                postgres: { connected: pgUp },
                postgrest: { connected: postgrest.ok },
                smtp: { connected: smtpUp },
                googleOAuth: { configured: googleOAuthConfigured },
                githubOAuth: { configured: githubOAuthConfigured },
              },
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        }

        return Response.json(
          {
            ok: true,
            timestamp: new Date().toISOString(),
            backbone: {
              postgres: { connected: pgUp, host: `${pgHost}:${pgPort}` },
              postgrest: { connected: postgrest.ok, status: postgrest.status },
              phpmyadmin: { connected: pma.ok, status: pma.status },
              smtp: { connected: smtpUp, host: `${smtpHost}:${smtpPort}` },
              proxmox: { configured: proxmoxStatus.configured, node: proxmoxStatus.node },
              pterodactyl: { configured: Boolean(pteroUrl && process.env.PTERO_APPLICATION_API_KEY) },
              googleOAuth: { configured: googleOAuthConfigured },
              githubOAuth: { configured: githubOAuthConfigured },
              deployRunner: { active: isServiceEnabled("deploy") },
            },
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
