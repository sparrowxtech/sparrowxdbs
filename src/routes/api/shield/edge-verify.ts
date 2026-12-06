import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/shield/edge-verify")({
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
          const { extractClientIp } = await import("@/lib/server/db-auth.server");
          const { emitServerTelemetry } = await import("@/lib/server/discord-webhook.server");
          const ip = extractClientIp(request);

          if (!token) {
            return Response.json(
              { ok: false, error: "Challenge token required" },
              { status: 400 },
            );
          }

          const { verifyEdgeChallengeAndIssueClearance } = await import(
            "@/lib/server/edge-waf.server"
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
              service: "SparrowX Shield Edge WAF",
              title: `Edge challenge verification failed (${domain})`,
              ip,
              dedupeKey: `edge-verify-fail:${ip}:${domain}`,
              fields: { Domain: domain, Reason: result.error || "Verification failed" },
            });
            return Response.json(
              { ok: false, error: result.error || "Edge verification failed" },
              { status: 403 },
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
        } catch (err) {
          return Response.json(
            {
              ok: false,
              error: err instanceof Error ? err.message : "Verification error",
            },
            { status: 500 },
          );
        }
      },
    },
  },
});
