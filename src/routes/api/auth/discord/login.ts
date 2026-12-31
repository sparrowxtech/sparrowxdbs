import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/discord/login")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { discordOAuthCredentials, resolveCanonicalDiscordRedirectUri } = await import(
          "@/services/platform/server/config.server"
        );
        const { randomToken } = await import("@/services/platform/server/crypto.server");
        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const {
          GOOGLE_OAUTH_STATE_COOKIE,
          buildGoogleStateCookieHeader,
          buildHostOnlyClearCookieHeader,
          createGoogleOAuthState,
          readMasterSsoFromRequest,
          sanitizeGoogleNextUrl,
        } = await import("@/services/auth/server/master-sso.server");

        const reqUrl = new URL(request.url);
        const origin = resolveRequestOrigin(request);
        const nextUrl = sanitizeGoogleNextUrl(reqUrl.searchParams.get("next") || "/free-hosting", origin);

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`discord-oauth-login:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const claims = await readMasterSsoFromRequest(request);
        if (!claims) {
          const loginDest = new URL("/login", origin);
          loginDest.searchParams.set("next", nextUrl);
          return new Response(null, {
            status: 302,
            headers: { Location: loginDest.toString(), "Cache-Control": "no-store" },
          });
        }

        const { clientId, clientSecret } = discordOAuthCredentials();
        if (!clientId || !clientSecret) {
          const dest = new URL(nextUrl);
          dest.searchParams.set(
            "discord_error",
            "Discord OAuth is not configured on this server yet.",
          );
          return new Response(null, {
            status: 302,
            headers: { Location: dest.toString(), "Cache-Control": "no-store" },
          });
        }

        const nonce = randomToken(18);
        const signedState = await createGoogleOAuthState({
          nonce,
          next: nextUrl,
          origin,
          ttlSeconds: 600,
        });
        const redirectUri = resolveCanonicalDiscordRedirectUri(origin);

        const discordUrl = new URL("https://discord.com/oauth2/authorize");
        discordUrl.searchParams.set("client_id", clientId);
        discordUrl.searchParams.set("response_type", "code");
        discordUrl.searchParams.set("redirect_uri", redirectUri);
        discordUrl.searchParams.set("scope", "identify guilds guilds.join");
        discordUrl.searchParams.set("state", signedState);
        discordUrl.searchParams.set("prompt", "consent");

        const headers = new Headers();
        headers.set("Location", discordUrl.toString());
        headers.set("Cache-Control", "no-store");
        const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, {
          httpOnly: true,
        });
        if (clearHostState) headers.append("Set-Cookie", clearHostState);
        headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, signedState, 600));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
