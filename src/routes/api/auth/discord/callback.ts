import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/discord/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { discordOAuthCredentials, resolveCanonicalDiscordRedirectUri } = await import(
          "@/services/platform/server/config.server"
        );
        const { timingSafeEqual } = await import("@/services/platform/server/crypto.server");
        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const {
          GOOGLE_OAUTH_STATE_COOKIE,
          buildGoogleStateCookieHeader,
          buildHostOnlyClearCookieHeader,
          extractAllCookieValues,
          readMasterSsoFromRequest,
          sanitizeGoogleNextUrl,
          verifyGoogleOAuthState,
        } = await import("@/services/auth/server/master-sso.server");
        const { getFreeHostingConfig, linkDiscordOAuthToClient } = await import(
          "@/services/game/server/free-hosting.server"
        );

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`discord-oauth-cb:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const reqUrl = new URL(request.url);
        const origin = resolveRequestOrigin(request);
        const stateParam = reqUrl.searchParams.get("state") || "";

        const rawStateCookies = extractAllCookieValues(
          request.headers.get("cookie"),
          GOOGLE_OAUTH_STATE_COOKIE,
        );
        const verifiedParamState = await verifyGoogleOAuthState(stateParam);
        let verifiedCookieState: Awaited<ReturnType<typeof verifyGoogleOAuthState>> = null;
        for (const rawState of rawStateCookies) {
          const parsed = await verifyGoogleOAuthState(rawState);
          if (!parsed) continue;
          if (!verifiedCookieState) verifiedCookieState = parsed;
          if (
            stateParam &&
            (timingSafeEqual(stateParam, parsed.nonce) ||
              (Boolean(verifiedParamState) && timingSafeEqual(verifiedParamState!.nonce, parsed.nonce)))
          ) {
            verifiedCookieState = parsed;
            break;
          }
        }
        const verifiedState = verifiedCookieState ?? verifiedParamState;
        const fallbackNext = sanitizeGoogleNextUrl(verifiedState?.next || "/free-hosting", origin);

        const redirectWith = (params: Record<string, string>) => {
          const dest = new URL(fallbackNext);
          for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
          const headers = new Headers();
          headers.set("Location", dest.toString());
          headers.set("Cache-Control", "no-store");
          headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, "", 0));
          const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, {
            httpOnly: true,
          });
          if (clearHostState) headers.append("Set-Cookie", clearHostState);
          return new Response(null, { status: 302, headers });
        };

        const claims = await readMasterSsoFromRequest(request);
        if (!claims) {
          return redirectWith({ discord_error: "Please sign in to SparrowX first before linking Discord." });
        }

        if (reqUrl.searchParams.get("error")) {
          return redirectWith({ discord_error: "Discord linking was cancelled." });
        }

        const code = reqUrl.searchParams.get("code");
        const stateMatchesCookie =
          Boolean(verifiedCookieState && stateParam) &&
          (timingSafeEqual(stateParam, verifiedCookieState!.nonce) ||
            (Boolean(verifiedParamState) &&
              timingSafeEqual(verifiedParamState!.nonce, verifiedCookieState!.nonce)));

        if (!code || !verifiedState || !stateParam || !stateMatchesCookie) {
          return redirectWith({ discord_error: "Discord link session expired. Please try again." });
        }

        const { clientId, clientSecret } = discordOAuthCredentials();
        if (!clientId || !clientSecret) {
          return redirectWith({ discord_error: "Discord OAuth is not configured on this server." });
        }

        try {
          const redirectUri = resolveCanonicalDiscordRedirectUri(verifiedState.origin);
          const tokenRes = await fetch("https://discord.com/api/v10/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: clientId,
              client_secret: clientSecret,
              grant_type: "authorization_code",
              code,
              redirect_uri: redirectUri,
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!tokenRes.ok) {
            return redirectWith({ discord_error: "Discord token exchange failed. Please try again." });
          }
          const tokenData = (await tokenRes.json()) as { access_token?: string };
          if (!tokenData.access_token) {
            return redirectWith({ discord_error: "Discord did not return an access token." });
          }

          const meRes = await fetch("https://discord.com/api/v10/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(6000),
          });
          if (!meRes.ok) {
            return redirectWith({ discord_error: "Could not read your Discord profile." });
          }
          const me = (await meRes.json()) as {
            id?: string;
            username?: string;
            global_name?: string | null;
          };
          if (!me.id) {
            return redirectWith({ discord_error: "Discord profile ID was missing." });
          }

          const displayName = me.global_name || me.username || `discord_${me.id.slice(-4)}`;
          const linked = await linkDiscordOAuthToClient({
            claims,
            discordUserId: me.id,
            discordUsername: displayName,
          });
          if (!linked.ok) {
            return redirectWith({ discord_error: linked.error });
          }

          const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
          const { extractClientIp } = await import("@/services/database/server/db-auth.server");
          emitServerTelemetry({
            category: "auth",
            severity: "info",
            service: "Discord OAuth",
            title: "Discord account linked",
            ip: extractClientIp(request),
            fields: {
              Email: claims.email,
              "Discord User": displayName,
              "Discord ID": me.id,
            },
          });

          // Automatically join the user into the configured SparrowX Discord server via `guilds.join`
          const config = await getFreeHostingConfig();
          if (config.discordGuildId) {
            const { addDiscordUserToGuild } = await import(
              "@/services/game/server/free-hosting.server"
            );
            const autoJoin = await addDiscordUserToGuild(
              me.id,
              tokenData.access_token,
              config.discordGuildId,
            );
            if (autoJoin.joined) {
              return redirectWith({ discord_linked: "1", discord_joined: "1" });
            }

            // Fallback: verify whether user is already in the guild if bot auto-join was skipped/failed
            const guildsRes = await fetch("https://discord.com/api/v10/users/@me/guilds", {
              headers: { Authorization: `Bearer ${tokenData.access_token}` },
              signal: AbortSignal.timeout(6000),
            }).catch(() => null);
            if (guildsRes?.ok) {
              const guilds = (await guildsRes.json()) as Array<{ id?: string }>;
              const inGuild = guilds.some((g) => g.id === config.discordGuildId);
              if (inGuild) {
                return redirectWith({ discord_linked: "1", discord_joined: "1" });
              }
              return redirectWith({
                discord_linked: "1",
                discord_warning: "Discord linked! Please join our Discord server to unlock free deployment.",
              });
            }
          }

          return redirectWith({ discord_linked: "1" });
        } catch {
          return redirectWith({ discord_error: "Unexpected error linking Discord. Please try again." });
        }
      },
    },
  },
});
