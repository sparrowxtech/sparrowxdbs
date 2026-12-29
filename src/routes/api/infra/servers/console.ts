import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/console")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/services/database/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const ipRate = checkDbRateLimit(`infra-console-probe:${ip}`, 90, 60_000);
          if (!ipRate.allowed) {
            return Response.json(
              {
                ok: false,
                code: "RATE_LIMITED",
                error: `Rate limit exceeded. Retry in ${ipRate.retryAfterSec}s.`,
              },
              {
                status: 429,
                headers: {
                  "Retry-After": String(ipRate.retryAfterSec),
                  "Cache-Control": "no-store",
                },
              },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, code: "UNAUTHENTICATED", error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const userKey = claims?.email?.trim().toLowerCase();
          if (userKey) {
            const userRate = checkDbRateLimit(`infra-console-probe-user:${userKey}`, 60, 60_000);
            if (!userRate.allowed) {
              return Response.json(
                {
                  ok: false,
                  code: "RATE_LIMITED",
                  error: `Rate limit exceeded. Retry in ${userRate.retryAfterSec}s.`,
                },
                {
                  status: 429,
                  headers: {
                    "Retry-After": String(userRate.retryAfterSec),
                    "Cache-Control": "no-store",
                  },
                },
              );
            }
          }

          const url = new URL(request.url);
          const serverId = url.searchParams.get("serverId")?.trim() || "";
          if (!serverId) {
            return Response.json(
              { ok: false, code: "INVALID_REQUEST", error: "Missing serverId parameter." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          const { createServerConsoleSession } = await import("@/services/infra/server/proxmox.server");
          const result = await createServerConsoleSession(
            serverId,
            { email: claims?.email, isAdmin },
            { probeOnly: true },
          );
          const payload =
            !isAdmin && !result.ok && result.error
              ? {
                  ...result,
                  error: (await import("@/services/security/server/tenant-security.server")).sanitizePublicErrorMessage(
                    result.error,
                    "Console is temporarily unavailable. Please try again or contact support.",
                  ),
                }
              : result;
          return Response.json(payload, {
            status: payload.ok ? 200 : payload.statusCode || 400,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, code: "CONSOLE_ERROR", error: "Failed to probe console status." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
      POST: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/services/database/server/db-auth.server"
          );
          const ip = extractClientIp(request);
          const ipRate = checkDbRateLimit(`infra-console:${ip}`, 60, 60_000);
          if (!ipRate.allowed) {
            return Response.json(
              {
                ok: false,
                code: "RATE_LIMITED",
                error: `Rate limit exceeded. Retry in ${ipRate.retryAfterSec}s.`,
              },
              {
                status: 429,
                headers: {
                  "Retry-After": String(ipRate.retryAfterSec),
                  "Cache-Control": "no-store",
                },
              },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, code: "UNAUTHENTICATED", error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const userKey = claims?.email?.trim().toLowerCase();
          if (userKey) {
            const userRate = checkDbRateLimit(`infra-console-user:${userKey}`, 45, 60_000);
            if (!userRate.allowed) {
              return Response.json(
                {
                  ok: false,
                  code: "RATE_LIMITED",
                  error: `Rate limit exceeded. Retry in ${userRate.retryAfterSec}s.`,
                },
                {
                  status: 429,
                  headers: {
                    "Retry-After": String(userRate.retryAfterSec),
                    "Cache-Control": "no-store",
                  },
                },
              );
            }
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          const body = (await request.json()) as {
            serverId?: string;
            command?: string;
            cwd?: string;
            action?: "session" | "status" | "ticket";
            probeOnly?: boolean;
            ticketType?: "vnc" | "term";
          };
          const serverId = String(body.serverId || "").trim();
          if (!serverId) {
            return Response.json(
              { ok: false, code: "INVALID_REQUEST", error: "Missing serverId." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (typeof body.command === "string") {
            const { runServerGuestCommand } = await import("@/services/infra/server/proxmox.server");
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

          if (body.action === "ticket") {
            const { createProxmoxConsoleTicket } = await import("@/services/infra/server/proxmox.server");
            const ticketType = body.ticketType === "term" ? "term" : "vnc";
            const ticketRes = await createProxmoxConsoleTicket(serverId, ticketType, {
              email: claims?.email,
              isAdmin,
            });
            const payload =
              !isAdmin && !ticketRes.ok && ticketRes.error
                ? {
                    ...ticketRes,
                    error: (await import("@/services/security/server/tenant-security.server")).sanitizePublicErrorMessage(
                      ticketRes.error,
                      "Console ticket is temporarily unavailable. Please try again or contact support.",
                    ),
                  }
                : ticketRes;
            return Response.json(payload, {
              status: payload.ok ? 200 : payload.statusCode || 400,
              headers: { "Cache-Control": "no-store" },
            });
          }

          const { createServerConsoleSession } = await import("@/services/infra/server/proxmox.server");
          const result = await createServerConsoleSession(
            serverId,
            {
              email: claims?.email,
              isAdmin,
            },
            body.action === "status" || body.probeOnly === true ? { probeOnly: true } : undefined,
          );
          const payload =
            !isAdmin && !result.ok && result.error
              ? {
                  ...result,
                  error: (await import("@/services/security/server/tenant-security.server")).sanitizePublicErrorMessage(
                    result.error,
                    "Console is temporarily unavailable. Please try again or contact support.",
                  ),
                }
              : result;
          return Response.json(payload, {
            status: payload.ok ? 200 : payload.statusCode || 404,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, code: "INVALID_REQUEST", error: "Invalid console payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
