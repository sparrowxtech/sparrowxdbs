import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/github/login")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const {
          githubOAuthCredentials,
          resolveCanonicalGithubRedirectUri,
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
        const rate = checkDbRateLimit(`github-oauth-login:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many sign-in attempts. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const { clientId, clientSecret } = githubOAuthCredentials();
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
          dest.searchParams.set("auth_error", "GitHub OAuth is not configured on this server.");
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

        const redirectUri = resolveCanonicalGithubRedirectUri(origin);

        const isGithubApp = clientId.startsWith("Iv");
        const wantsRepoScope =
          reqUrl.searchParams.get("scope") === "repo" ||
          nextUrl.includes("/deploy") ||
          nextUrl.includes("/projects") ||
          nextUrl.includes("deploy.sparrowx.net");

        const githubAuthUrl = new URL("https://github.com/login/oauth/authorize");
        githubAuthUrl.searchParams.set("client_id", clientId);
        githubAuthUrl.searchParams.set("redirect_uri", redirectUri);
        // Classic OAuth Apps (Ov...) use OAuth scopes; GitHub Apps (Iv...) use app-configured permissions
        if (!isGithubApp) {
          githubAuthUrl.searchParams.set(
            "scope",
            wantsRepoScope ? "read:user user:email repo" : "read:user user:email",
          );
        }
        githubAuthUrl.searchParams.set("state", signedState);

        const headers = new Headers();
        headers.set("Location", githubAuthUrl.toString());
        headers.set("Cache-Control", "no-store");
        const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, { httpOnly: true });
        if (clearHostState) headers.append("Set-Cookie", clearHostState);
        headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, signedState, 600));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
