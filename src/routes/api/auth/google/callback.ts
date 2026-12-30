import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/google/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const {
          googleOAuthCredentials,
          resolveCanonicalGoogleRedirectUri,
        } = await import("@/services/platform/server/config.server");
        const { timingSafeEqual } = await import("@/services/platform/server/crypto.server");
        const { resolveRequestOrigin } = await import("@/services/platform/server/http.server");
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const {
          GOOGLE_OAUTH_STATE_COOKIE,
          MASTER_SSO_COOKIE_NAME,
          UNIFIED_CLIENT_SESSION_COOKIE_NAME,
          buildGoogleStateCookieHeader,
          buildHostOnlyClearCookieHeader,
          buildMasterSsoCookieHeader,
          buildUnifiedClientSessionCookieHeader,
          createMasterSsoToken,
          extractAllCookieValues,
          sanitizeGoogleNextUrl,
          upsertGoogleSsoUserInDb,
          verifyGoogleOAuthState,
        } = await import("@/services/auth/server/master-sso.server");

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`google-oauth-cb:${ip}`, 30, 60_000);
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
        const fallbackNext = sanitizeGoogleNextUrl(verifiedState?.next, origin);

        const failRedirect = (message: string) => {
          const dest = new URL(fallbackNext);
          if (dest.pathname === "/game/dashboard" || dest.pathname === "/deploy") {
            const nextParam = `${dest.pathname}${dest.search}`;
            dest.pathname = "/login";
            dest.search = "";
            dest.searchParams.set("next", nextParam);
          } else if (dest.pathname === "/infra/dashboard") {
            dest.pathname = "/infra";
          }
          dest.searchParams.set("auth_error", message);
          const headers = new Headers();
          headers.set("Location", dest.toString());
          headers.set("Cache-Control", "no-store");
          headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, "", 0));
          const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, { httpOnly: true });
          if (clearHostState) headers.append("Set-Cookie", clearHostState);
          return new Response(null, { status: 302, headers });
        };

        const oauthError = reqUrl.searchParams.get("error");
        if (oauthError) {
          return failRedirect("Google sign-in was cancelled.");
        }

        const code = reqUrl.searchParams.get("code");
        const stateMatchesCookie =
          Boolean(verifiedCookieState && stateParam) &&
          (timingSafeEqual(stateParam, verifiedCookieState!.nonce) ||
            (Boolean(verifiedParamState) &&
              timingSafeEqual(verifiedParamState!.nonce, verifiedCookieState!.nonce)));

        if (!code || !verifiedState || !stateParam || !stateMatchesCookie) {
          return failRedirect("Google sign-in session expired. Please try again.");
        }

        const { clientId, clientSecret } = googleOAuthCredentials();
        if (!clientId || !clientSecret) {
          return failRedirect("Google OAuth credentials are not configured on this server.");
        }

        try {
          const redirectUri = resolveCanonicalGoogleRedirectUri(verifiedState.origin);

          const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri,
              grant_type: "authorization_code",
            }),
            signal: AbortSignal.timeout(8000),
          });

          if (!tokenRes.ok) {
            const errBody = await tokenRes.text().catch(() => "");
            console.error("[SparrowX Google OAuth] Token exchange failed:", tokenRes.status, errBody.slice(0, 300));
            return failRedirect("Google token exchange failed. Please try signing in again.");
          }

          const tokenData = (await tokenRes.json()) as { access_token?: string };
          if (!tokenData.access_token) {
            return failRedirect("Google did not return an access token.");
          }

          const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(8000),
          });

          if (!profileRes.ok) {
            return failRedirect("Could not read your verified Google profile.");
          }

          const profile = (await profileRes.json()) as {
            sub?: string;
            email?: string;
            email_verified?: boolean;
            name?: string;
          };

          if (!profile.email || profile.email_verified !== true) {
            return failRedirect("Your Google account must have a verified email address.");
          }

          const { isMemberBlocked, recordMemberLogin } = await import(
            "@/services/billing/server/paymenter-engine.server"
          );
          const blockCheck = await isMemberBlocked(profile.email);
          if (blockCheck.blocked) {
            return failRedirect(
              blockCheck.reason || "Your SparrowX account is suspended. Contact support.",
            );
          }

          const user = await upsertGoogleSsoUserInDb({
            email: profile.email,
            fullName: profile.name || profile.email.split("@")[0] || "Operator",
            googleSub: profile.sub || null,
          });
          await recordMemberLogin(user.email, user.fullName).catch(() => {});

          // Proactively provision/link Pterodactyl Game Panel user on sign-in
          await import("@/services/game/server/portal.server")
            .then(({ syncPteroAccountOnSignIn }) =>
              Promise.race([
                syncPteroAccountOnSignIn(user),
                new Promise((resolve) => setTimeout(resolve, 2500)),
              ]),
            )
            .catch(() => {});

          const masterToken = await createMasterSsoToken(user);
          const safeNext = sanitizeGoogleNextUrl(verifiedState?.next, origin, { role: user.role });
          const dest = new URL(safeNext);
          dest.searchParams.delete("auth_error");
          dest.searchParams.set("google_auth", "1");

          void import("@/services/platform/server/discord-webhook.server")
            .then(({ sendDiscordTelemetry }) => {
              const fields = {
                Email: user.email,
                Name: user.fullName,
                Role: user.role,
                "User ID": user.id,
                "Tenant ID": user.tenantId ?? "—",
                Provider: "Google OAuth",
                Destination: dest.hostname + dest.pathname,
              };
              const tasks = [
                sendDiscordTelemetry({
                  category: "auth",
                  severity: "info",
                  service: "SparrowX Google OAuth SSO",
                  title: `User Signed In — ${user.email}`,
                  ip,
                  userAgent: request.headers.get("user-agent") || undefined,
                  url: dest.toString(),
                  fields,
                }),
              ];
              if (user.isNewUser) {
                tasks.push(
                  sendDiscordTelemetry({
                    category: "account",
                    severity: "info",
                    service: "SparrowX Account Registration",
                    title: `New Account Created (Google) — ${user.email}`,
                    ip,
                    fields,
                  }),
                );
              }
              return Promise.all(tasks);
            })
            .catch(() => {});

          const headers = new Headers();
          headers.set("Location", dest.toString());
          headers.set("Cache-Control", "no-store");
          headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, "", 0));
          const clearHostState = buildHostOnlyClearCookieHeader(request, GOOGLE_OAUTH_STATE_COOKIE, { httpOnly: true });
          const clearHostSso = buildHostOnlyClearCookieHeader(request, MASTER_SSO_COOKIE_NAME, { httpOnly: true });
          const clearHostUnified = buildHostOnlyClearCookieHeader(request, UNIFIED_CLIENT_SESSION_COOKIE_NAME);
          if (clearHostState) headers.append("Set-Cookie", clearHostState);
          if (clearHostSso) headers.append("Set-Cookie", clearHostSso);
          if (clearHostUnified) headers.append("Set-Cookie", clearHostUnified);
          headers.append("Set-Cookie", buildMasterSsoCookieHeader(request, masterToken));
          headers.append("Set-Cookie", buildUnifiedClientSessionCookieHeader(request, user));
          return new Response(null, { status: 302, headers });
        } catch (err) {
          console.error("[SparrowX Google OAuth] Callback error:", err);
          return failRedirect("Google sign-in encountered a network error. Please try again.");
        }
      },
    },
  },
});
