import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/console")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/lib/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/lib/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-console:${ip}`, 60, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          const body = (await request.json()) as {
            serverId?: string;
            command?: string;
            cwd?: string;
          };
          const serverId = String(body.serverId || "").trim();
          if (typeof body.command === "string") {
            const { runServerGuestCommand } = await import("@/lib/server/proxmox.server");
            const execResult = await runServerGuestCommand(
              serverId,
              body.command,
              {
                email: claims?.email,
                isAdmin,
              },
              typeof body.cwd === "string" ? { cwd: body.cwd } : undefined,
            );
            const httpStatus =
              execResult.ok || execResult.timedOut ? 200 : execResult.statusCode || 400;
            return Response.json(execResult, {
              status: httpStatus,
              headers: { "Cache-Control": "no-store" },
            });
          }
          const { createServerConsoleSession } = await import(
            "@/lib/server/proxmox.server"
          );
          const result = await createServerConsoleSession(serverId, {
            email: claims?.email,
            isAdmin,
          });
          return Response.json(result, {
            status: result.ok ? 200 : result.statusCode || 404,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, error: "Invalid console payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
