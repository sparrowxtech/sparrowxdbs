import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/google/login")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const {
          googleOAuthCredentials,
          resolveCanonicalGoogleRedirectUri,
        } = await import("@/services/platform/server/config.server");
        const { randomToken } = await import("@/services/platform/server/crypto.server");
        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const {
          GOOGLE_OAUTH_STATE_COOKIE,
          buildGoogleStateCookieHeader,
          buildHostOnlyClearCookieHeader,
          createGoogleOAuthState,
          sanitizeGoogleNextUrl,
        } = await import("@/services/auth/server/master-sso.server");

        const reqUrl = new URL(request.url);
        const origin = resolveRequestOrigin(request);
        const nextUrl = sanitizeGoogleNextUrl(reqUrl.searchParams.get("next"), origin);

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`google-oauth-login:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many sign-in attempts. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const { clientId, clientSecret } = googleOAuthCredentials();
        if (!clientId || !clientSecret) {
          const dest = new URL(nextUrl);
          if (dest.pathname === "/game/dashboard" || dest.pathname === "/deploy") {
            const nextParam = `${dest.pathname}${dest.search}`;
            dest.pathname = "/login";
            dest.search = "";
            dest.searchParams.set("next", nextParam);
          } else if (dest.pathname === "/infra/dashboard") {
            dest.pathname = "/infra";
          }
          dest.searchParams.set("auth_error", "Google OAuth is not configured on this server.");
          return new Response(null, {
            status: 302,
            headers: {
              Location: dest.toString(),
              "Cache-Control": "no-store",
            },
          });
        }

        const nonce = randomToken(18);
        const signedState = await createGoogleOAuthState({
          nonce,
          next: nextUrl,
          origin,
          ttlSeconds: 600,
        });

        const redirectUri = resolveCanonicalGoogleRedirectUri(origin);

        const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        googleAuthUrl.searchParams.set("client_id", clientId);
        googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
        googleAuthUrl.searchParams.set("response_type", "code");
        googleAuthUrl.searchParams.set("scope", "openid email profile");
        googleAuthUrl.searchParams.set("access_type", "online");
        googleAuthUrl.searchParams.set("prompt", "select_account");
        googleAuthUrl.searchParams.set("state", signedState);

        const headers = new Headers();
        headers.set("Location", googleAuthUrl.toString());
        headers.set("Cache-Control", "no-store");
        const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, { httpOnly: true });
        if (clearHostState) headers.append("Set-Cookie", clearHostState);
        headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, signedState, 600));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
