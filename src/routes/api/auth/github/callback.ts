import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/github/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const {
          githubOAuthCredentials,
          resolveCanonicalGithubRedirectUri,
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
          readMasterSsoFromRequest,
          sanitizeGoogleNextUrl,
          upsertGoogleSsoUserInDb,
          verifyGoogleOAuthState,
        } = await import("@/services/auth/server/master-sso.server");

        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`github-oauth-cb:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Too many requests. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const reqUrl = new URL(request.url);
        const origin = resolveRequestOrigin(request);
        const stateParam = reqUrl.searchParams.get("state") || "";
        const existingClaims = await readMasterSsoFromRequest(request);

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
          if (
            !existingClaims &&
            (dest.pathname === "/game/dashboard" || dest.pathname === "/deploy")
          ) {
            const nextParam = `${dest.pathname}${dest.search}`;
            dest.pathname = "/login";
            dest.search = "";
            dest.searchParams.set("next", nextParam);
          } else if (!existingClaims && dest.pathname === "/infra/dashboard") {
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
          return failRedirect("GitHub sign-in was cancelled.");
        }

        const code = reqUrl.searchParams.get("code");
        const stateMatchesCookie =
          Boolean(verifiedCookieState && stateParam) &&
          (timingSafeEqual(stateParam, verifiedCookieState!.nonce) ||
            (Boolean(verifiedParamState) &&
              timingSafeEqual(verifiedParamState!.nonce, verifiedCookieState!.nonce)));

        if (!code || !verifiedState || !stateParam || !stateMatchesCookie) {
          return failRedirect("GitHub sign-in session expired. Please try again.");
        }

        const { clientId, clientSecret } = githubOAuthCredentials();
        if (!clientId || !clientSecret) {
          return failRedirect("GitHub OAuth credentials are not configured on this server.");
        }

        try {
          const redirectUri = resolveCanonicalGithubRedirectUri(verifiedState.origin);

          const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri,
            }),
            signal: AbortSignal.timeout(8000),
          });

          if (!tokenRes.ok) {
            const errBody = await tokenRes.text().catch(() => "");
            console.error("[SparrowX GitHub OAuth] Token exchange failed:", tokenRes.status, errBody.slice(0, 300));
            return failRedirect("GitHub token exchange failed. Please try signing in again.");
          }

          const tokenData = (await tokenRes.json()) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
            scope?: string;
            error?: string;
            error_description?: string;
          };
          if (!tokenData.access_token) {
            const safeErrCode = String(tokenData.error || "unknown_error")
              .replace(/[^a-zA-Z0-9_.-]/g, "")
              .slice(0, 64);
            const safeErrDesc = String(tokenData.error_description || "")
              .replace(/(gh[pousr]_[A-Za-z0-9_]+|secret=[^&\s]+)/gi, "[redacted]")
              .slice(0, 200);
            console.error(
              "[SparrowX GitHub OAuth] Access token missing:",
              safeErrCode,
              safeErrDesc,
              `redirect_uri=${redirectUri}`,
            );
            const hint =
              safeErrCode === "redirect_uri_mismatch"
                ? `GitHub callback URL mismatch (${safeErrCode}). Expected ${redirectUri}.`
                : safeErrCode === "bad_verification_code"
                  ? "GitHub sign-in code expired. Please try signing in again."
                  : safeErrCode === "incorrect_client_credentials"
                    ? "GitHub OAuth client credentials are invalid on this server."
                    : `GitHub did not return an access token (${safeErrCode}). Please verify your GitHub OAuth callback URL.`;
            return failRedirect(hint);
          }

          const ghHeaders = {
            Authorization: `Bearer ${tokenData.access_token}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "SparrowX-OAuth/1.0",
          };

          const [profileRes, emailsRes] = await Promise.all([
            fetch("https://api.github.com/user", {
              headers: ghHeaders,
              signal: AbortSignal.timeout(8000),
            }),
            fetch("https://api.github.com/user/emails", {
              headers: ghHeaders,
              signal: AbortSignal.timeout(8000),
            }),
          ]);

          if (!profileRes.ok) {
            return failRedirect("Could not read your verified GitHub profile.");
          }

          const profile = (await profileRes.json()) as {
            id?: number | string;
            login?: string;
            name?: string | null;
            email?: string | null;
          };

          const resolvedScope =
            tokenData.scope ||
            (clientId.startsWith("Iv") ? "github_app" : "read:user user:email repo");

          const fallbackDestUrl = new URL(fallbackNext);
          const isDeployConnectTarget =
            fallbackDestUrl.pathname === "/deploy" ||
            fallbackDestUrl.pathname.startsWith("/deploy/") ||
            fallbackDestUrl.pathname === "/projects" ||
            fallbackDestUrl.pathname.startsWith("/projects/") ||
            fallbackDestUrl.hostname.toLowerCase() === "deploy.sparrowx.net";

          // Connect Mode: user is already signed in to SparrowX and clicked "Connect GitHub" from Deploy.
          // Link the token directly to the active session without requiring /user/emails or switching accounts.
          if (existingClaims && isDeployConnectTarget) {
            const { saveGithubOAuthToken } = await import("@/services/deploy/server/deploy-store.server");
            try {
              await saveGithubOAuthToken({
                email: existingClaims.email,
                fullName: existingClaims.fullName,
                userId: existingClaims.sub,
                providerAccountId: String(profile.id || existingClaims.email),
                ...(profile.login ? { username: profile.login } : {}),
                accessToken: tokenData.access_token!,
                ...(tokenData.refresh_token ? { refreshToken: tokenData.refresh_token } : {}),
                scope: resolvedScope,
              });
            } catch (err) {
              console.error("[SparrowX GitHub OAuth] Failed to persist GitHub token:", err);
              return failRedirect("Could not save your GitHub connection. Please try again.");
            }

            const connectDest = new URL(fallbackNext);
            connectDest.searchParams.delete("auth_error");
            connectDest.searchParams.set("github_connected", "1");

            const headers = new Headers();
            headers.set("Location", connectDest.toString());
            headers.set("Cache-Control", "no-store");
            headers.append("Set-Cookie", buildGoogleStateCookieHeader(request, "", 0));
            const clearHostState = buildHostOnlyClearCookieHeader(
              request,
              GOOGLE_OAUTH_STATE_COOKIE,
              { httpOnly: true },
            );
            if (clearHostState) headers.append("Set-Cookie", clearHostState);
            return new Response(null, { status: 302, headers });
          }

          let verifiedEmail = "";
          if (emailsRes.ok) {
            const emails = (await emailsRes.json()) as Array<{
              email?: string;
              primary?: boolean;
              verified?: boolean;
            }>;
            const primaryVerified = emails.find((e) => e.primary && e.verified && e.email);
            const anyVerified = emails.find((e) => e.verified && e.email);
            verifiedEmail = (primaryVerified?.email || anyVerified?.email || "").trim().toLowerCase();
          } else {
            console.error(
              "[SparrowX GitHub OAuth] /user/emails returned",
              emailsRes.status,
              "— ensure the GitHub App has Account permission 'Email addresses: Read-only'.",
            );
          }

          // Returning GitHub App (Iv...) users who already linked their GitHub ID to a SparrowX account
          if (!verifiedEmail && profile.id) {
            const { findLinkedGithubUserEmail } = await import("@/services/deploy/server/deploy-store.server");
            verifiedEmail = (await findLinkedGithubUserEmail(String(profile.id)).catch(() => null)) || "";
          }

          // Security (H-05): ONLY accept explicitly verified emails from GitHub /user/emails
          // or an already-linked SparrowX account ID. Never fall back to unverified `profile.email`.
          if (!verifiedEmail) {
            if (emailsRes.status === 403 || emailsRes.status === 404) {
              return failRedirect(
                `GitHub App cannot read your verified email (HTTP ${emailsRes.status}). Enable Account permission 'Email addresses: Read-only' in your GitHub App settings, or sign in with Google/Email first and connect GitHub from Deploy.`,
              );
            }
            return failRedirect("Your GitHub account must have a verified email address.");
          }

          const { isMemberBlocked, recordMemberLogin } = await import(
            "@/services/billing/server/paymenter-engine.server"
          );
          const blockCheck = await isMemberBlocked(verifiedEmail);
          if (blockCheck.blocked) {
            return failRedirect(
              blockCheck.reason || "Your SparrowX account is suspended. Contact support.",
            );
          }

          const user = await upsertGoogleSsoUserInDb({
            email: verifiedEmail,
            fullName: profile.name || profile.login || verifiedEmail.split("@")[0] || "Operator",
            googleSub: profile.id ? `github:${profile.id}` : null,
          });
          await recordMemberLogin(user.email, user.fullName).catch(() => {});

          // Store AES-256-GCM encrypted GitHub OAuth token for SparrowX Deploy repo import & webhooks
          await import("@/services/deploy/server/deploy-store.server")
            .then(({ saveGithubOAuthToken }) =>
              saveGithubOAuthToken({
                email: user.email,
                fullName: user.fullName,
                userId: user.id,
                providerAccountId: String(profile.id || verifiedEmail),
                ...(profile.login ? { username: profile.login } : {}),
                accessToken: tokenData.access_token!,
                ...(tokenData.refresh_token ? { refreshToken: tokenData.refresh_token } : {}),
                scope: resolvedScope,
              }),
            )
            .catch((err) => {
              console.error("[SparrowX GitHub OAuth] Failed to persist GitHub token:", err);
            });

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
                Provider: "GitHub OAuth",
                Destination: dest.hostname + dest.pathname,
              };
              const tasks = [
                sendDiscordTelemetry({
                  category: "auth",
                  severity: "info",
                  service: "SparrowX GitHub OAuth SSO",
                  title: `User Signed In (GitHub) — ${user.email}`,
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
                    title: `New Account Created (GitHub) — ${user.email}`,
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
          console.error("[SparrowX GitHub OAuth] Callback error:", err);
          return failRedirect("GitHub sign-in encountered a network error. Please try again.");
        }
      },
    },
  },
});
