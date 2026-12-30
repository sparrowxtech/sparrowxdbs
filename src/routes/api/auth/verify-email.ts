import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/verify-email")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const email = (url.searchParams.get("email") || "").trim().toLowerCase();
        const token = (url.searchParams.get("token") || "").trim();
        const statusOnly = url.searchParams.get("status") === "1";

        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { isEmailVerifiedInDb, verifyEmailCodeOrToken } = await import(
          "@/services/auth/server/email-verification.server"
        );
        const { getSmtpConfig } = await import("@/services/platform/server/email.server");
        const origin = resolveRequestOrigin(request);

        try {
          if (statusOnly) {
            const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
            const claims = await readMasterSsoFromRequest(request);
            const isAdmin = await isActiveAdminClaims(claims);
            const canCheck =
              Boolean(claims) &&
              (isAdmin || claims!.email.toLowerCase() === email);
            const verified = canCheck && email ? await isEmailVerifiedInDb(email) : false;
            return Response.json(
              {
                ok: true,
                email: canCheck ? email : "",
                verified,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          if (email && token) {
            const { checkDbRateLimit, extractClientIp } = await import(
              "@/services/database/server/db-auth.server"
            );
            const ip = extractClientIp(request);
            const rate = checkDbRateLimit(`email-verify-get:${ip}`, 20, 60_000);
            if (!rate.allowed) {
              return Response.json(
                { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
                {
                  status: 429,
                  headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
                },
              );
            }
            const res = await verifyEmailCodeOrToken({ email, token });
            const target = res.verified
              ? `${origin}/?email_verified=1&email=${encodeURIComponent(email)}`
              : `${origin}/?email_verified=0&error=${encodeURIComponent("Invalid or expired verification link")}`;
            return new Response(null, {
              status: 302,
              headers: {
                Location: target,
                "Cache-Control": "no-store",
              },
            });
          }

          return Response.json(
            { ok: false, error: "Provide ?status=1&email=... or ?email=...&token=..." },
            { status: 400 },
          );
        } catch {
          if (email && token) {
            return new Response(null, {
              status: 302,
              headers: {
                Location: `${origin}/?email_verified=0&error=${encodeURIComponent("Verification service temporarily unavailable.")}`,
                "Cache-Control": "no-store",
              },
            });
          }
          return Response.json(
            { ok: false, error: "Verification service temporarily unavailable." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { issueAndSendEmailVerification, verifyEmailCodeOrToken } = await import(
          "@/services/auth/server/email-verification.server"
        );

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`email-verify:${ip}`, 20, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        let body: {
          action?: "send" | "verify";
          email?: string;
          code?: string;
          token?: string;
          fullName?: string;
          userId?: string | null;
          serviceName?: string;
        };
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON payload" }, { status: 400 });
        }

        const action = body.action || (body.code || body.token ? "verify" : "send");
        const email = String(body.email || "").trim().toLowerCase();
        if (!email) {
          return Response.json({ ok: false, error: "Email address is required." }, { status: 400 });
        }

        try {
          if (action === "verify") {
            const result = await verifyEmailCodeOrToken({
              email,
              ...(body.code ? { code: String(body.code) } : {}),
              ...(body.token ? { token: String(body.token) } : {}),
            });
            return Response.json(result, {
              status: result.verified ? 200 : 400,
              headers: { "Cache-Control": "no-store" },
            });
          }

          // Require an authenticated session matching the target email (or verified admin) so
          // SparrowX's DKIM-signed SMTP relay cannot be abused for unauthenticated phishing/spam.
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
          const claims = await readMasterSsoFromRequest(request);
          const isAdminCaller = hasValidAdminKey(request) || (await isActiveAdminClaims(claims));
          if (!isAdminCaller && (!claims || claims.email.trim().toLowerCase() !== email)) {
            return Response.json(
              { ok: false, error: "Sign in to request a verification email for your account." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const ALLOWED_SERVICE_NAMES = new Set([
            "SparrowX",
            "SparrowX Cloud",
            "SparrowX Cloud DB",
            "SparrowX Infra",
            "SparrowX Shield",
            "SparrowX Game Hosting",
            "SparrowX Deploy",
            "SparrowX Drop",
            "SparrowX Keys",
            "SparrowX AI",
            "SparrowX Agents",
            "SparrowX DPDP",
            "SparrowX API Gateway",
          ]);
          const cleanServiceName =
            body.serviceName && ALLOWED_SERVICE_NAMES.has(String(body.serviceName).trim())
              ? String(body.serviceName).trim()
              : "SparrowX";
          const cleanFullName = String(body.fullName || claims?.fullName || "")
            .replace(/[\r\n<>]/g, "")
            .trim()
            .slice(0, 80);
          // Canonical first-party origin only (prevents Host-header link poisoning)
          const canonicalOrigin =
            process.env.NODE_ENV === "production"
              ? "https://sparrowx.net"
              : resolveRequestOrigin(request);

          const sendResult = await issueAndSendEmailVerification({
            email,
            fullName: cleanFullName || undefined,
            userId: claims?.sub ?? null,
            serviceName: cleanServiceName,
            origin: canonicalOrigin,
          });

          return Response.json(sendResult, {
            status: sendResult.ok ? 200 : sendResult.retryAfterSeconds ? 429 : 400,
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Email verification request failed.";
          const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          void sendDiscordTelemetry({
            category: "error",
            severity: "high",
            service: "SMTP Email Verification",
            title: `Email Verification Failure (${action})`,
            description: message,
            ip,
            fields: { Email: email },
          });
          return Response.json(
            {
              ok: false,
              error: "Email verification request failed. Please try again.",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
