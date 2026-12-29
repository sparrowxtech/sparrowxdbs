import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/support/live-chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import(
            "@/services/database/server/db-auth.server"
          );
          const { dispatchHumanSupportMessage, issueHumanSupportOtp } =
            await import("@/services/support/server/human-support-chat.server");

          const ip = extractClientIp(request);
          const body = (await request.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;

          if (!body || typeof body !== "object") {
            return Response.json(
              { ok: false, error: "Invalid JSON payload." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          // Honeypot check: silently accept bot submissions
          if (typeof body.website === "string" && body.website.trim().length > 0) {
            return Response.json(
              body.type === "send-otp"
                ? { ok: true, challengeToken: "ok", expiresInSec: 600, maskedEmail: "***" }
                : { ok: true, sessionId: "SPX-LIVE-OK", delivered: true },
              { status: 200, headers: { "Cache-Control": "no-store" } },
            );
          }

          if (body.type === "send-otp") {
            const otpRate = checkDbRateLimit(`human-support-otp:${ip}`, 5, 5 * 60_000);
            if (!otpRate.allowed) {
              return Response.json(
                {
                  ok: false,
                  error: `Too many verification code requests. Retry in ${otpRate.retryAfterSec}s.`,
                },
                {
                  status: 429,
                  headers: {
                    "Cache-Control": "no-store",
                    "Retry-After": String(otpRate.retryAfterSec),
                  },
                },
              );
            }

            const otpRes = await issueHumanSupportOtp(body);
            return Response.json(
              otpRes.ok
                ? {
                    ok: true,
                    challengeToken: otpRes.challengeToken,
                    expiresInSec: otpRes.expiresInSec,
                    maskedEmail: otpRes.maskedEmail,
                  }
                : {
                    ok: false,
                    error: otpRes.error || "Unable to send verification code.",
                  },
              {
                status: otpRes.status,
                headers: { "Cache-Control": "no-store" },
              },
            );
          }

          const rate = checkDbRateLimit(`human-support-chat:${ip}`, 12, 60_000);
          if (!rate.allowed) {
            return Response.json(
              {
                ok: false,
                error: `Too many live chat requests. Retry in ${rate.retryAfterSec}s.`,
              },
              {
                status: 429,
                headers: {
                  "Cache-Control": "no-store",
                  "Retry-After": String(rate.retryAfterSec),
                },
              },
            );
          }

          const result = await dispatchHumanSupportMessage(body, {
            clientIp: ip,
          });

          return Response.json(
            result.ok
              ? {
                  ok: true,
                  sessionId: result.sessionId,
                  delivered: result.delivered,
                }
              : {
                  ok: false,
                  error: result.error || "Unable to send support message.",
                },
            {
              status: result.status,
              headers: { "Cache-Control": "no-store" },
            },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Unable to process live support request." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
