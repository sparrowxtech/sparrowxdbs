import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/action")({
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
          const rate = checkDbRateLimit(`infra-action:${ip}`, 30, 60_000);
          if (!rate.allowed) {
            return Response.json(
              {
                ok: false,
                code: "RATE_LIMITED",
                error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.`,
              },
              {
                status: 429,
                headers: {
                  "Retry-After": String(rate.retryAfterSec),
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
            const userRate = checkDbRateLimit(`infra-action-user:${userKey}`, 25, 60_000);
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
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return Response.json(
              { ok: false, error: "Invalid action payload" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body) ||
            typeof (body as { serverId?: unknown }).serverId !== "string" ||
            typeof (body as { action?: unknown }).action !== "string"
          ) {
            return Response.json(
              { ok: false, error: "serverId and action are required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const { executeServerAction } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const result = await executeServerAction(
            body as Parameters<typeof executeServerAction>[0],
            {
              email: claims?.email,
              isAdmin,
            },
          );
          // Security (H-5): Strip internal hypervisor & tunnel fields from non-admin server payloads
          const rawTunnelPrivateIp = result.server?.tunnelPrivateIp?.trim();
          const sanitizedCredentials =
            !isAdmin && result.credentials
              ? {
                  ...result.credentials,
                  privateIp:
                    result.credentials.privateIp &&
                    rawTunnelPrivateIp &&
                    result.credentials.privateIp === rawTunnelPrivateIp
                      ? result.server?.wireguardEnabled
                        ? "Private VLAN"
                        : null
                      : result.credentials.privateIp,
                }
              : result.credentials;
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const safeError =
            !isAdmin && !result.ok
              ? sanitizePublicErrorMessage(
                  result.error || result.message,
                  "We ran into an error completing this server action. Please try again or contact support.",
                )
              : !result.ok && !result.error
                ? result.message
                : result.error;
          const safeMessage =
            !isAdmin && result.message
              ? sanitizePublicErrorMessage(
                  result.message,
                  result.ok
                    ? "Server action completed."
                    : "We ran into an error completing this server action. Please try again or contact support.",
                )
              : result.message;
          const baseResult = {
            ...result,
            ...(safeMessage !== undefined ? { message: safeMessage } : {}),
            ...(safeError !== undefined ? { error: safeError } : {}),
            ...(sanitizedCredentials ? { credentials: sanitizedCredentials } : {}),
          };
          const sanitizedResult =
            !isAdmin && result.server
              ? (() => {
                  const {
                    tunnelPrivateIp: _tp,
                    tunnelGateway: _tg,
                    tunnelBridge: _tb,
                    templateVmid: _tv,
                    provisioningUpid: _pu,
                    liveMirror: _lm,
                    ...rest
                  } = result.server;
                  return {
                    ...baseResult,
                    server: {
                      ...rest,
                      node: result.server.region || "cloud",
                      wireguardIp: result.server.wireguardEnabled ? "Private VLAN" : "Disabled",
                    },
                  };
                })()
              : baseResult;
          return Response.json(sanitizedResult, {
            status: result.ok ? 200 : result.statusCode || 400,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, error: "Unable to complete server action right now. Please try again." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
