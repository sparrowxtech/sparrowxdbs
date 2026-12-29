import { createFileRoute } from "@tanstack/react-router";

function sanitizeServerId(raw: string | null | undefined): string {
  const cleaned = String(raw || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return cleaned || "default";
}

async function resolveBackupServerForRequest(request: Request, rawServerId: string | null | undefined) {
  const cleanRawId = String(rawServerId || "").trim();
  const serverId = sanitizeServerId(cleanRawId);
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
    "@/services/auth/server/master-sso.server"
  );
  const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  const isAdminKey = hasValidAdminKey(request);
  const claims = isAdminKey ? null : await readMasterSsoFromRequest(request);
  if (!isAdminKey && !claims) {
    return { ok: false as const, status: 401, error: "Authentication required." };
  }

  const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  const callerEmail = claims?.email?.trim().toLowerCase() || "";

  if (!cleanRawId || serverId === "default") {
    return { ok: false as const, status: 400, error: "Valid serverId parameter is required." };
  }

  const { listManagedInfraServers } = await import("@/services/infra/server/proxmox.server");
  const list = await listManagedInfraServers();
  const scoped = isAdmin
    ? list.servers
    : list.servers.filter((s) => Boolean(callerEmail) && (s.ownerEmail || "").toLowerCase() === callerEmail);
  const matched = scoped.find((s) => s.id === serverId);
  if (!matched) {
    return { ok: false as const, status: 404, error: "Server instance not found." };
  }
  return { ok: true as const, server: matched };
}

export const Route = createFileRoute("/api/infra/servers/backup")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-backup:${ip}`, 30, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const url = new URL(request.url);
          const download = url.searchParams.get("download") || "script";
          const resolved = await resolveBackupServerForRequest(request, url.searchParams.get("serverId"));
          if (!resolved.ok) {
            return Response.json(
              { ok: false, error: resolved.error },
              { status: resolved.status, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { server } = resolved;
          const { generateSparrowxBackupBundle, generateSparrowxBackupScript } = await import(
            "@/services/platform/server/sparrowx-backup.server"
          );

          if (download === "script" || download === "sh" || url.searchParams.has("download")) {
            const script = generateSparrowxBackupScript(server);
            const safeFileHost = (server.hostname.split(".")[0] || "node").replace(/[^a-z0-9-]/gi, "");
            return new Response(script, {
              status: 200,
              headers: {
                "Content-Type": "text/x-shellscript; charset=utf-8",
                "Content-Disposition": `attachment; filename="sparrowx-restore-${safeFileHost}.sh"`,
                "Cache-Control": "no-store, no-cache, must-revalidate",
              },
            });
          }

          const bundle = generateSparrowxBackupBundle(server);
          return Response.json({ ok: true, bundle }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json(
            { ok: false, error: "Backup generation failed" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-backup:${ip}`, 30, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }
          const url = new URL(request.url);
          let body: { serverId?: string } = {};
          try {
            body = await request.json();
          } catch {
            // allow empty body
          }
          const resolved = await resolveBackupServerForRequest(
            request,
            body.serverId || url.searchParams.get("serverId"),
          );
          if (!resolved.ok) {
            return Response.json(
              { ok: false, error: resolved.error },
              { status: resolved.status, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { server } = resolved;
          const { generateSparrowxBackupBundle } = await import(
            "@/services/platform/server/sparrowx-backup.server"
          );

          const bundle = generateSparrowxBackupBundle(server);
          return Response.json({ ok: true, bundle }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json(
            { ok: false, error: "Backup generation failed" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
