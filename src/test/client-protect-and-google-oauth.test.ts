import { describe, expect, it } from "vitest";
import {
  createBoundClientVpsBundle,
  recordClientVpsHeartbeat,
  sanitizeClientUsername,
  sanitizePortsCsv,
} from "@/services/security/server/client-protect.server";

describe("Client VPS Protection Bundle & Heartbeat Security Hardening", () => {
  it("sanitizes usernames and port lists against shell metacharacters", () => {
    expect(sanitizeClientUsername("  Alice $(rm -rf /)!! ")).toBe("alice_rm_-rf");
    expect(sanitizePortsCsv("80, 443, 27015/udp, ;reboot, 999999")).toBe("80,443,27015/udp");
  });

  it("rejects shell injection payloads in email and authenticates heartbeats with timing-safe token check", async () => {
    await expect(
      createBoundClientVpsBundle({
        username: "attacker",
        email: 'bad"$(id)@sparrowx.net',
      }),
    ).rejects.toThrow(/valid client account email/i);

    const bundle = await createBoundClientVpsBundle({
      username: "cyberops",
      email: "ops@sparrowx.net",
      ports: "80,443,27015/udp",
      enableXdp: true,
    });

    expect(bundle.record.agentId).toMatch(/^spx_cyberops_[a-f0-9]{8}$/);
    expect(bundle.script).toContain("SPARROWX_CLIENT_TOKEN=");

    const tokenMatch = bundle.script.match(/SPARROWX_CLIENT_TOKEN="([^"]+)"/);
    expect(tokenMatch?.[1]).toBeTruthy();

    // Wrong token must fail
    const badHb = await recordClientVpsHeartbeat({
      token: "spx_vps_wrong_token_value",
      agentId: bundle.record.agentId,
      hostname: "vps-01",
    });
    expect(badHb).toBeNull();

    // Valid token updates status to PROTECTED
    const okHb = await recordClientVpsHeartbeat({
      token: tokenMatch![1]!,
      agentId: bundle.record.agentId,
      hostname: "vps-edge-01.sparrowx.net",
      publicIp: "139.99.131.135",
      load1m: "0.24",
      synRecv: 3,
    });
    expect(okHb).not.toBeNull();
    expect(okHb?.status).toBe("PROTECTED");
    expect(okHb?.hostname).toBe("vps-edge-01.sparrowx.net");
    expect(okHb?.synRecv).toBe(3);
  });

  it("resolves official Google OAuth credentials, canonical .sparrowx.net callback URI, and cross-subdomain state cookie", async () => {
    const {
      googleOAuthCredentials,
      resolveCanonicalGoogleRedirectUri,
    } = await import("@/services/platform/server/config.server");
    const { buildGoogleStateCookieHeader } = await import("@/services/auth/server/master-sso.server");

    const creds = googleOAuthCredentials();
    expect(creds.clientId).toContain(".apps.googleusercontent.com");
    expect(creds.clientSecret.length).toBeGreaterThan(10);

    expect(resolveCanonicalGoogleRedirectUri("https://netsec.sparrowx.net")).toBe(
      "https://sparrowx.net/api/auth/google/callback",
    );
    expect(resolveCanonicalGoogleRedirectUri("https://db.sparrowx.net")).toBe(
      "https://sparrowx.net/api/auth/google/callback",
    );
    expect(resolveCanonicalGoogleRedirectUri("http://localhost:3000")).toBe(
      "http://localhost:3000/api/auth/google/callback",
    );

    const req = new Request("https://netsec.sparrowx.net/api/auth/google/login", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "netsec.sparrowx.net",
      },
    });
    const stateCookie = buildGoogleStateCookieHeader(req, "signed_state_value", 600);
    expect(stateCookie).toContain("spx_google_oauth_state=");
    expect(stateCookie).toContain("Domain=.sparrowx.net");
    expect(stateCookie).toContain("HttpOnly");
    expect(stateCookie).toContain("Secure");
  });

  it("resolves canonical GitHub OAuth callback URI across all subdomains and handles GitHub App login redirects", async () => {
    const {
      resolveCanonicalGithubRedirectUri,
    } = await import("@/services/platform/server/config.server");
    const { Route: GithubLoginRoute } = await import("@/routes/api/auth/github/login");

    const prevId = process.env.GITHUB_CLIENT_ID;
    const prevSecret = process.env.GITHUB_CLIENT_SECRET;
    const prevRedirect = process.env.GITHUB_REDIRECT_URI;
    try {
      delete process.env.GITHUB_REDIRECT_URI;
      process.env.GITHUB_CLIENT_ID = "Iv23liTestAppId";
      process.env.GITHUB_CLIENT_SECRET = "test-github-app-secret-value";

      expect(resolveCanonicalGithubRedirectUri("https://netsec.sparrowx.net")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
      expect(resolveCanonicalGithubRedirectUri("https://deploy.sparrowx.net")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
      expect(resolveCanonicalGithubRedirectUri("https://db.sparrowx.net")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
      expect(resolveCanonicalGithubRedirectUri("http://localhost:3000")).toBe(
        "http://localhost:3000/api/auth/github/callback",
      );

      const getHandler = (GithubLoginRoute.options as {
        server?: { handlers?: { GET?: (ctx: { request: Request }) => Promise<Response> } };
      }).server?.handlers?.GET;
      expect(getHandler).toBeTypeOf("function");

      const res = await getHandler!({
        request: new Request(
          "https://sparrowx.net/api/auth/github/login?next=https%3A%2F%2Fnetsec.sparrowx.net%2Flogin%3Fsso%3Dmaster",
          {
            headers: {
              "x-forwarded-proto": "https",
              "x-forwarded-host": "sparrowx.net",
            },
          },
        ),
      });

      expect(res.status).toBe(302);
      const location = new URL(res.headers.get("location") || "");
      expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
      expect(location.searchParams.get("client_id")).toBe("Iv23liTestAppId");
      expect(location.searchParams.get("redirect_uri")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
      expect(location.searchParams.get("scope")).toBeNull();
      expect(location.searchParams.get("state")).toBeTruthy();
      expect(res.headers.get("set-cookie")).toContain("Domain=.sparrowx.net");
    } finally {
      if (prevId === undefined) delete process.env.GITHUB_CLIENT_ID;
      else process.env.GITHUB_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GITHUB_CLIENT_SECRET;
      else process.env.GITHUB_CLIENT_SECRET = prevSecret;
      if (prevRedirect === undefined) delete process.env.GITHUB_REDIRECT_URI;
      else process.env.GITHUB_REDIRECT_URI = prevRedirect;
    }
  });
});
