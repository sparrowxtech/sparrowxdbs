import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/proxmox/verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headers = { "Cache-Control": "no-store" };
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
          const { hasValidAdminKey, checkDbRateLimit, extractClientIp } =
            await import("@/services/database/server/db-auth.server");
          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          if (!isAdmin) {
            return Response.json(
              { ok: false, error: "Admin authorization required." },
              { status: 403, headers },
            );
          }

          const rate = checkDbRateLimit(
            `infra-proxmox-verify:${extractClientIp(request)}`,
            5,
            60_000,
          );
          if (!rate.allowed) {
            return Response.json(
              {
                ok: false,
                error: `Too many verification attempts. Retry in ${rate.retryAfterSec}s.`,
              },
              { status: 429, headers: { ...headers, "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const body = (await request.json()) as Record<string, unknown>;
          const fields = [body.apiUrl, body.node, body.tokenId, body.tokenSecret];
          if (fields.some((value) => typeof value !== "string" || value.length > 2048)) {
            return Response.json(
              { ok: false, error: "All Proxmox connection fields are required and must be valid." },
              { status: 400, headers },
            );
          }

          const { saveVerifiedProxmoxCredentials, verifyProxmoxCredentials } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const tlsFingerprint =
            typeof body.tlsFingerprint === "string" && body.tlsFingerprint.length <= 256
              ? body.tlsFingerprint
              : undefined;
          const result = await verifyProxmoxCredentials({
            apiUrl: body.apiUrl as string,
            node: body.node as string,
            tokenId: body.tokenId as string,
            tokenSecret: body.tokenSecret as string,
            ...(tlsFingerprint ? { tlsFingerprint } : {}),
          });
          if (result.ok && body.save === true) {
            const saved = saveVerifiedProxmoxCredentials({
              apiUrl: body.apiUrl as string,
              node: body.node as string,
              tokenId: body.tokenId as string,
              tokenSecret: body.tokenSecret as string,
              ...(tlsFingerprint ? { tlsFingerprint } : {}),
            });
            return Response.json({ ...result, saved: true, savedSummary: saved }, { status: 200, headers });
          }
          return Response.json(result, { status: result.ok ? 200 : 422, headers });
        } catch {
          return Response.json(
            {
              ok: false,
              error: "Unable to verify Proxmox settings. Check the values and try again.",
            },
            { status: 400, headers },
          );
        }
      },
    },
  },
});
