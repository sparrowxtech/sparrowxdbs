import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/edge-verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json().catch(() => null)) as {
            token?: string;
            domain?: string;
            powNonce?: string;
            captchaPassed?: boolean;
            interactionMs?: number;
          } | null;

          const token = String(body?.token || "").trim();
          const reqHost =
            request.headers.get("x-forwarded-host") ||
            request.headers.get("host") ||
            new URL(request.url).hostname;
          const domain = String(body?.domain || reqHost).trim();
          const ua = request.headers.get("user-agent") || "";
          const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`edge-verify:${ip}`, 40, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }

          if (!token) {
            return Response.json(
              { ok: false, error: "Challenge token required" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { verifyEdgeChallengeAndIssueClearance } = await import(
            "@/services/security/server/edge-waf.server"
          );
          const result = verifyEdgeChallengeAndIssueClearance(token, domain, ua, ip, {
            powNonce: typeof body?.powNonce === "string" ? body.powNonce : "",
            captchaPassed: typeof body?.captchaPassed === "boolean" ? body.captchaPassed : false,
            interactionMs: typeof body?.interactionMs === "number" ? body.interactionMs : 0,
          });
          if (!result.ok || !result.cookieHeader) {
            emitServerTelemetry({
              category: "security",
              severity: "medium",
              service: "SparrowX Edge WAF",
              title: `Edge challenge verification failed (${domain})`,
              ip,
              dedupeKey: `edge-verify-fail:${ip}:${domain}`,
              fields: { Domain: domain, Reason: result.error || "Verification failed" },
            });
            return Response.json(
              { ok: false, error: result.error || "Edge verification failed" },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }

          return new Response(
            JSON.stringify({
              ok: true,
              rayId: result.rayId,
              expiresInSec: 1800,
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": "no-store",
                "Set-Cookie": result.cookieHeader,
                "X-SparrowX-WAF": "VERIFIED",
                "X-SparrowX-Ray": result.rayId || "",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              error: "Verification error",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
