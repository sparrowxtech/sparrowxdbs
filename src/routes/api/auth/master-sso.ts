import { createFileRoute } from "@tanstack/react-router";

const NO_STORE_AUTH_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie",
};

export const Route = createFileRoute("/api/auth/master-sso")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const {
          MASTER_SSO_COOKIE_NAME,
          UNIFIED_CLIENT_SESSION_COOKIE_NAME,
          buildAllAuthClearCookieHeaders,
          isActiveAdminClaims,
          readMasterSsoFromRequest,
        } = await import("@/services/auth/server/master-sso.server");
        const claims = await readMasterSsoFromRequest(request);
        if (!claims) {
          const headers = new Headers(NO_STORE_AUTH_HEADERS);
          const rawCookie = request.headers.get("cookie") || "";
          if (
            rawCookie.includes(`${MASTER_SSO_COOKIE_NAME}=`) ||
            rawCookie.includes(`${UNIFIED_CLIENT_SESSION_COOKIE_NAME}=`)
          ) {
            for (const clearHeader of buildAllAuthClearCookieHeaders(request)) {
              headers.append("Set-Cookie", clearHeader);
            }
          }
          return Response.json(
            { ok: false, authenticated: false, error: "No active SparrowX Master SSO session." },
            { status: 401, headers },
          );
        }

        // Enforce live ban/suspension check on active SSO sessions and auto-revoke cookies if blocked
        try {
          const { isMemberBlocked } = await import(
            "@/services/billing/server/paymenter-engine.server"
          );
          const blocked = await isMemberBlocked(claims.email);
          if (blocked.blocked) {
            const headers = new Headers(NO_STORE_AUTH_HEADERS);
            for (const clearHeader of buildAllAuthClearCookieHeaders(request)) {
              headers.append("Set-Cookie", clearHeader);
            }
            return Response.json(
              {
                ok: false,
                authenticated: false,
                error: blocked.message || "Your account is currently suspended.",
              },
              { status: 403, headers },
            );
          }
        } catch {
          // Non-fatal if member store is temporarily unreachable
        }

        const effectiveRole =
          claims.role === "admin"
            ? (await isActiveAdminClaims(claims))
              ? "admin"
              : "member"
            : claims.role;

        if (claims.email) {
          void import("@/services/game/server/free-hosting.server")
            .then(({ touchFreeUserActivityByEmail }) => touchFreeUserActivityByEmail(claims.email))
            .catch(() => {});
        }

        return Response.json(
          {
            ok: true,
            authenticated: true,
            user: {
              id: claims.sub,
              uid: claims.uid,
              email: claims.email,
              fullName: claims.fullName,
              role: effectiveRole,
              tenantId: claims.tenantId,
              exp: claims.exp,
            },
          },
          { headers: NO_STORE_AUTH_HEADERS },
        );
      },

      POST: async ({ request }) => {
        const {
          MASTER_SSO_COOKIE_NAME,
          UNIFIED_CLIENT_SESSION_COOKIE_NAME,
          authenticateMasterCredentialsInDb,
          buildHostOnlyClearCookieHeader,
          buildMasterSsoCookieHeader,
          buildUnifiedClientSessionCookieHeader,
          createMasterSsoToken,
        } = await import("@/services/auth/server/master-sso.server");
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`master-sso:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          void sendDiscordTelemetry({
            category: "security",
            severity: "high",
            service: "Master SSO Auth",
            title: "Auth Rate Limit Triggered",
            ip,
            fields: { RetryAfterSec: rate.retryAfterSec },
          });
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { ...NO_STORE_AUTH_HEADERS, "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        let body: {
          email?: string;
          password?: string;
          mode?: "signin" | "register";
          id?: string;
          fullName?: string;
          tenantId?: string | null;
        };
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON payload" }, { status: 400, headers: NO_STORE_AUTH_HEADERS });
        }

        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!email || !password) {
          return Response.json(
            { ok: false, error: "Email and password are required to issue Master SSO." },
            { status: 400, headers: NO_STORE_AUTH_HEADERS },
          );
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
          return Response.json(
            { ok: false, error: "Please enter a valid email address." },
            { status: 400, headers: NO_STORE_AUTH_HEADERS },
          );
        }
        if (password.length > 128) {
          return Response.json(
            { ok: false, error: "Password exceeds maximum length of 128 characters." },
            { status: 400, headers: NO_STORE_AUTH_HEADERS },
          );
        }
        if (body.mode === "register" && password.length < 8) {
          return Response.json(
            { ok: false, error: "Password must be at least 8 characters long." },
            { status: 400, headers: NO_STORE_AUTH_HEADERS },
          );
        }

        const authResult = await authenticateMasterCredentialsInDb({
          email,
          password,
          ...(body.mode === "register"
            ? {
                registerIfMissing: {
                  ...(body.fullName ? { fullName: String(body.fullName).slice(0, 120) } : {}),
                  // Security invariant: never accept caller-chosen tenantId or id during public signup
                  tenantId: null,
                },
              }
            : {}),
        });

        if (!authResult.user) {
          void sendDiscordTelemetry({
            category: "security",
            severity: "medium",
            service: "Master SSO Auth",
            title: `Failed ${body.mode === "register" ? "Sign Up" : "Sign In"} Attempt`,
            ip,
            fields: { Email: email, Mode: body.mode || "signin", Reason: authResult.reason || "invalid" },
          });
          const isRegister = body.mode === "register";
          const status = isRegister && authResult.reason === "email_exists" ? 409 : 401;
          // Return uniform generic errors on signin to prevent account/method enumeration
          const errorMessage =
            isRegister && authResult.reason === "email_exists"
              ? "An account with this email already exists. Sign in with Google, GitHub, or your password."
              : "Invalid email or password. If you signed up with Google or GitHub, use the OAuth buttons above.";
          return Response.json(
            { ok: false, error: errorMessage },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }

        // Paymenter Member Governance: enforce suspended / banned status before issuing cookies
        try {
          const { isMemberBlocked, recordMemberLogin } = await import(
            "@/services/billing/server/paymenter-engine.server"
          );
          const blocked = await isMemberBlocked(authResult.user.email);
          if (blocked.blocked) {
            return Response.json(
              { ok: false, error: blocked.message || "Your account is currently suspended." },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            );
          }
          void recordMemberLogin(authResult.user.email, authResult.user.fullName).catch(() => {});
        } catch {
          // Non-fatal if profile store is temporarily unavailable
        }

        const authFields = {
          Email: authResult.user.email,
          FullName: authResult.user.fullName,
          Role: authResult.user.role,
          "Tenant ID": authResult.user.tenantId ?? "—",
          Source: authResult.source,
        };
        void sendDiscordTelemetry({
          category: "auth",
          severity: "info",
          service: "Master SSO Auth",
          title: body.mode === "register" ? "New User Registered" : "User Signed In",
          ip,
          fields: authFields,
        });
        if (body.mode === "register") {
          void sendDiscordTelemetry({
            category: "account",
            severity: "info",
            service: "SparrowX Account Registration",
            title: `New Account Registered — ${authResult.user.email}`,
            ip,
            fields: authFields,
          });
        }

        // Proactively provision/link Pterodactyl Game Panel user on signup / sign-in
        await import("@/services/game/server/portal.server")
          .then(({ syncPteroAccountOnSignIn }) =>
            Promise.race([
              syncPteroAccountOnSignIn(authResult.user!),
              new Promise((resolve) => setTimeout(resolve, 2500)),
            ]),
          )
          .catch(() => {});

        const ssoToken = await createMasterSsoToken(authResult.user);
        const postHeaders = new Headers(NO_STORE_AUTH_HEADERS);
        const clearHostSso = buildHostOnlyClearCookieHeader(request, MASTER_SSO_COOKIE_NAME, { httpOnly: true });
        const clearHostUnified = buildHostOnlyClearCookieHeader(request, UNIFIED_CLIENT_SESSION_COOKIE_NAME);
        if (clearHostSso) postHeaders.append("Set-Cookie", clearHostSso);
        if (clearHostUnified) postHeaders.append("Set-Cookie", clearHostUnified);
        postHeaders.append("Set-Cookie", buildMasterSsoCookieHeader(request, ssoToken));
        postHeaders.append("Set-Cookie", buildUnifiedClientSessionCookieHeader(request, authResult.user));
        return Response.json(
          {
            ok: true,
            authenticated: true,
            source: authResult.source,
            user: {
              ...authResult.user,
              uid: authResult.user.uid || (await import("@/services/auth/lib/user-uid")).deriveFiveDigitUid(authResult.user.email),
            },
          },
          { headers: postHeaders },
        );
      },

      DELETE: async ({ request }) => {
        const { buildAllAuthClearCookieHeaders } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const delHeaders = new Headers(NO_STORE_AUTH_HEADERS);
        delHeaders.set("Clear-Site-Data", '"cache"');
        for (const cookieHeader of buildAllAuthClearCookieHeaders(request)) {
          delHeaders.append("Set-Cookie", cookieHeader);
        }
        return Response.json(
          { ok: true, authenticated: false },
          { headers: delHeaders },
        );
      },
    },
  },
});
