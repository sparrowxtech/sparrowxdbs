import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redirect302, resolveRequestOrigin, sanitizeRelativePath } from "@/services/platform/server/http.server";
import {
  buildPteroSsoRedirectUrl,
  createPteroSsoToken,
  PTERO_SSO_TOKEN_TTL_SECONDS,
  verifyPteroSsoToken,
} from "@/services/game/server/ptero-sso.server";

const mockGetPanelSsoIdentity = vi.fn();
const mockIsEffectiveGameAdmin = vi.fn();
const mockListUserServers = vi.fn();
const mockPullServerFileFromUrl = vi.fn();
const mockSendServerPower = vi.fn();
const mockReinstallServer = vi.fn();
const mockSetUserPassword = vi.fn();
const mockGetUserById = vi.fn();
const mockFindUserByEmail = vi.fn();
const mockCreateUser = vi.fn();
const mockIsPteroSsoReady = vi.fn();
const mockCheckGameAccountStanding = vi.fn();
const mockDiagnoseGameServer = vi.fn();
const mockExecuteGameAutoFix = vi.fn();
const mockGetCookie = vi.fn();
const mockGetRequestHeader = vi.fn();

vi.mock("@tanstack/react-start/server", () => ({
  getCookie: (...args: unknown[]) => mockGetCookie(...args),
  getRequestHeader: (...args: unknown[]) => mockGetRequestHeader(...args),
}));

vi.mock("@/services/game/server/portal.server", () => ({
  getPanelSsoIdentity: (...args: unknown[]) => mockGetPanelSsoIdentity(...args),
  isEffectiveGameAdmin: (...args: unknown[]) => mockIsEffectiveGameAdmin(...args),
}));

vi.mock("@/services/game/server/ptero.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/game/server/ptero.server")>();
  return {
    ...actual,
    listUserServers: (...args: unknown[]) => mockListUserServers(...args),
    pullServerFileFromUrl: (...args: unknown[]) => mockPullServerFileFromUrl(...args),
    sendServerPower: (...args: unknown[]) => mockSendServerPower(...args),
    reinstallServer: (...args: unknown[]) => mockReinstallServer(...args),
    setUserPassword: (...args: unknown[]) => mockSetUserPassword(...args),
    getUserById: (...args: unknown[]) => mockGetUserById(...args),
    findUserByEmail: (...args: unknown[]) => mockFindUserByEmail(...args),
    createUser: (...args: unknown[]) => mockCreateUser(...args),
  };
});

vi.mock("@/services/game/server/game-autofix.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/game/server/game-autofix.server")>();
  return {
    ...actual,
    diagnoseGameServer: (...args: unknown[]) => mockDiagnoseGameServer(...args),
    executeGameAutoFix: (...args: unknown[]) => mockExecuteGameAutoFix(...args),
  };
});

vi.mock("@/services/security/server/tenant-security.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/security/server/tenant-security.server")>();
  return {
    ...actual,
    checkGameAccountStanding: (...args: unknown[]) => mockCheckGameAccountStanding(...args),
  };
});

vi.mock("@/services/game/server/ptero-sso.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/game/server/ptero-sso.server")>();
  return {
    ...actual,
    isPteroSsoReady: (...args: unknown[]) => mockIsPteroSsoReady(...args),
  };
});

describe("game portal auth redirect & Pterodactyl SSO helpers", () => {
  it("redirect302 creates mutable headers compatible with H3 session Set-Cookie merging", () => {
    const res = redirect302("https://game.sparrowx.net/game/dashboard?deploy=mc-pro");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://game.sparrowx.net/game/dashboard?deploy=mc-pro");
    expect(res.headers.get("cache-control")).toBe("no-store");

    expect(() => {
      res.headers.append("Set-Cookie", "sparrowx_session=test123; Path=/; HttpOnly; Domain=.sparrowx.net");
    }).not.toThrow();
    expect(res.headers.get("set-cookie")).toContain("sparrowx_session=test123");
  });

  it("resolveRequestOrigin honors reverse-proxy headers and blocks malformed hosts", () => {
    const proxied = new Request("http://127.0.0.1:3000/api/auth/google/login", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "game.sparrowx.net",
      },
    });
    expect(resolveRequestOrigin(proxied)).toBe("https://game.sparrowx.net");

    const invalidHost = new Request("https://sparrowx.net/api/auth/google/login", {
      headers: {
        "x-forwarded-host": "evil.com/phish",
      },
    });
    expect(resolveRequestOrigin(invalidHost)).toBe("https://sparrowx.net");
  });

  it("sanitizeRelativePath blocks protocol-relative and external open redirects", () => {
    expect(sanitizeRelativePath("/game/dashboard?deploy=mc-starter", "/")).toBe("/game/dashboard?deploy=mc-starter");
    expect(sanitizeRelativePath("//evil.com/steal", "/game/dashboard")).toBe("/game/dashboard");
    expect(sanitizeRelativePath("https://evil.com", "/game/dashboard")).toBe("/game/dashboard");
    expect(sanitizeRelativePath("/\\evil.com", "/game/dashboard")).toBe("/game/dashboard");
  });

  it("createPteroSsoToken and verifyPteroSsoToken enforce short TTL, signatures, and safe paths", () => {
    const secret = "sparrowx-test-sso-secret-key-2026";
    const token = createPteroSsoToken(
      {
        userId: 42,
        email: "player@yourdomain.com",
        username: "player42",
        nextPath: "/server/ab12cd34",
      },
      secret,
    );

    const decoded = verifyPteroSsoToken(token, secret);
    expect(decoded).not.toBeNull();
    expect(decoded?.uid).toBe(42);
    expect(decoded?.email).toBe("player@yourdomain.com");
    expect(decoded?.username).toBe("player42");
    expect(decoded?.next).toBe("/server/ab12cd34");
    expect((decoded?.exp ?? 0) - (decoded?.iat ?? 0)).toBe(PTERO_SSO_TOKEN_TTL_SECONDS);
    expect(PTERO_SSO_TOKEN_TTL_SECONDS).toBeLessThanOrEqual(60);

    // Wrong secret must fail
    expect(verifyPteroSsoToken(token, "wrong-secret-key-0000000000")).toBeNull();

    // Tampered token must fail
    const [payloadB64 = "", sigB64 = ""] = token.split(".");
    expect(payloadB64.length).toBeGreaterThan(10);
    const tamperedPayload = Buffer.from(
      JSON.stringify({ uid: 1, email: "admin@yourdomain.com", username: "admin", next: "/admin", iat: 9999999999, exp: 9999999999, nonce: "x" }),
      "utf8",
    ).toString("base64url");
    expect(verifyPteroSsoToken(`${tamperedPayload}.${sigB64}`, secret)).toBeNull();

    // Overly long-lived token (>60s TTL) must fail even when signed with the real secret
    const now = Math.floor(Date.now() / 1000);
    const longLivedPayload = Buffer.from(
      JSON.stringify({
        uid: 42,
        email: "player@yourdomain.com",
        username: "player42",
        next: "/",
        iat: now,
        exp: now + 3600,
        nonce: "0123456789abcdef0123456789abcdef",
      }),
      "utf8",
    ).toString("base64url");
    const longLivedSig = createHmac("sha256", secret).update(longLivedPayload).digest("base64url");
    expect(verifyPteroSsoToken(`${longLivedPayload}.${longLivedSig}`, secret)).toBeNull();

    // Unsafe redirect target & non-admin /admin path sanitize to "/"
    const unsafeNextToken = createPteroSsoToken(
      { userId: 7, email: "u@yourdomain.com", username: "u7", nextPath: "//evil.com" },
      secret,
    );
    expect(verifyPteroSsoToken(unsafeNextToken, secret)?.next).toBe("/");

    const adminNextToken = createPteroSsoToken(
      { userId: 7, email: "u@yourdomain.com", username: "u7", nextPath: "/admin/users" },
      secret,
    );
    expect(verifyPteroSsoToken(adminNextToken, secret)?.next).toBe("/");
  });

  it("buildPteroSsoRedirectUrl enforces allowlisted panel origins and blocks open redirects", () => {
    expect(buildPteroSsoRedirectUrl("abc.def", "https://game.panel.sparrowx.net")).toBe(
      "https://game.panel.sparrowx.net/sparrowx-sso.php?token=abc.def",
    );
    expect(() => buildPteroSsoRedirectUrl("abc.def", "https://evil.example")).toThrow(/allowlisted/i);
    expect(() => buildPteroSsoRedirectUrl("abc.def", "http://game.panel.sparrowx.net")).toThrow(/allowlisted/i);
    expect(() => buildPteroSsoRedirectUrl("abc.def", "https://user:pass@game.panel.sparrowx.net")).toThrow(
      /allowlisted/i,
    );
  });

  it("buildUnifiedClientSessionCookieHeader issues a valid client-readable spx_unified_session cookie across .sparrowx.net", async () => {
    const { buildUnifiedClientSessionCookieHeader } = await import("@/services/auth/server/master-sso.server");
    const req = new Request("https://sparrowx.net/api/auth/google/login?next=%2Fgame%2Fdashboard", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "sparrowx.net" },
    });
    const cookie = buildUnifiedClientSessionCookieHeader(req, {
      id: "USR-GOOGLE-1",
      email: "operator@gmail.com",
      fullName: "Sparrow Operator",
      role: "client",
      tenantId: "TNT-GOOGLE-1",
    });
    expect(cookie).toContain("spx_unified_session=");
    expect(cookie).toContain("Domain=.sparrowx.net");
    expect(cookie).not.toContain("HttpOnly");
  });
});

describe("hardened /api/game/panel-sso route security", () => {
  const prevSsoSecret = process.env.PTERO_SSO_SECRET;
  const prevPanelUrl = process.env.PTERO_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PTERO_SSO_SECRET = "sparrowx-test-sso-secret-key-2026";
    process.env.PTERO_URL = "https://game.panel.sparrowx.net";
    mockIsEffectiveGameAdmin.mockResolvedValue(false);
    mockCheckGameAccountStanding.mockResolvedValue({ isBanned: false, banReason: null });
    mockIsPteroSsoReady.mockResolvedValue(true);
    mockListUserServers.mockResolvedValue([
      { id: 101, identifier: "own12345", name: "Owned MC", status: "ONLINE" },
    ]);
  });

  afterEach(() => {
    if (prevSsoSecret === undefined) delete process.env.PTERO_SSO_SECRET;
    else process.env.PTERO_SSO_SECRET = prevSsoSecret;
    if (prevPanelUrl === undefined) delete process.env.PTERO_URL;
    else process.env.PTERO_URL = prevPanelUrl;
  });

  it("enforces default-deny 401 for unauthenticated callers instead of redirecting", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue(null);
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2F", {
      headers: { "x-real-ip": "198.51.100.10" },
    });
    const res = await handlePanelSsoGet(req);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("UNAUTHENTICATED");
  });

  it("blocks banned accounts with 403 ACCOUNT_BANNED", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 77,
      username: "banneduser",
      email: "banned@example.com",
    });
    mockCheckGameAccountStanding.mockResolvedValue({ isBanned: true, banReason: "Abuse" });
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2F", {
      headers: { "x-real-ip": "198.51.100.11" },
    });
    const res = await handlePanelSsoGet(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("ACCOUNT_BANNED");
  });

  it("blocks IDOR when user requests SSO for a server identifier they do not own", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 77,
      username: "player77",
      email: "idor-check@example.com",
    });
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2Fserver%2Fvictim99", {
      headers: { "x-real-ip": "198.51.100.12" },
    });
    const res = await handlePanelSsoGet(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("SERVER_FORBIDDEN");
  });

  it("issues 302 SSO redirect with Referrer-Policy: no-referrer for verified owner and blocks open redirects", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 77,
      username: "player77",
      email: "owner-ok@example.com",
    });
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2Fserver%2Fown12345", {
      headers: { "x-real-ip": "198.51.100.13" },
    });
    const res = await handlePanelSsoGet(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const loc = res.headers.get("location") ?? "";
    expect(loc.startsWith("https://game.panel.sparrowx.net/sparrowx-sso.php?token=")).toBe(true);

    // Open redirect attempt gets sanitized to "/"
    const openRedirectReq = new Request("https://game.sparrowx.net/api/game/panel-sso?next=//evil.example/phish", {
      headers: { "x-real-ip": "198.51.100.14" },
    });
    const openRes = await handlePanelSsoGet(openRedirectReq);
    expect(openRes.status).toBe(302);
    const tokenParam = new URL(openRes.headers.get("location")!).searchParams.get("token")!;
    const verified = verifyPteroSsoToken(tokenParam, process.env.PTERO_SSO_SECRET);
    expect(verified?.next).toBe("/");
  });

  it("enforces per-user rate limiting on /api/game/panel-sso", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 77,
      username: "ratelimituser",
      email: "sso-rate-limit@example.com",
    });
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    let lastStatus = 200;
    for (let i = 0; i < 14; i++) {
      const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2F", {
        headers: { "x-real-ip": `198.51.101.${i + 1}` },
      });
      const res = await handlePanelSsoGet(req);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("returns 503 PANEL_UNREACHABLE when Pterodactyl API fails during server ownership check", async () => {
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 77,
      username: "player77",
      email: "panel-down@example.com",
    });
    mockListUserServers.mockRejectedValueOnce(new Error("connect ECONNREFUSED 127.0.0.1:8090"));
    const { handlePanelSsoGet } = await import("@/routes/api/game/panel-sso");
    const req = new Request("https://game.sparrowx.net/api/game/panel-sso?next=%2Fserver%2Fown12345", {
      headers: { "x-real-ip": "198.51.100.25" },
    });
    const res = await handlePanelSsoGet(req);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("PANEL_UNREACHABLE");
    expect(body.error).not.toContain("127.0.0.1");
  });
});

describe("hardened portal.server.ts Panel <-> Client Area communication", () => {
  const prevAppKey = process.env.PTERO_APPLICATION_API_KEY;
  const prevClientKey = process.env.PTERO_CLIENT_API_KEY;
  const prevPanelUrl = process.env.PTERO_URL;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevPgUrl = process.env.DATABASE_URL;
  const prevPostgrestUrl = process.env.POSTGREST_URL;

  async function signSessionFor(email: string, sub = "USR-PORTAL-1", fullName = "Portal Player") {
    const { createMasterSsoToken } = await import("@/services/auth/server/master-sso.server");
    const token = await createMasterSsoToken({
      id: sub,
      email,
      fullName,
      role: "client",
      tenantId: "TNT-PORTAL-1",
    });
    mockGetCookie.mockReturnValue(token);
    mockGetRequestHeader.mockReturnValue(`sparrowx_sso=${token}`);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.PTERO_APPLICATION_API_KEY = "ptla_test_app_key_1234567890";
    process.env.PTERO_CLIENT_API_KEY = "ptlc_test_client_key_1234567890";
    process.env.PTERO_URL = "https://game.panel.sparrowx.net";
    process.env.SESSION_SECRET = "sparrowx-test-session-secret-key-2026-32bytes";
    delete process.env.DATABASE_URL;
    delete process.env.POSTGREST_URL;

    mockCheckGameAccountStanding.mockResolvedValue({ isBanned: false, banReason: null });
    mockIsPteroSsoReady.mockResolvedValue(true);
    mockFindUserByEmail.mockResolvedValue({
      id: 77,
      username: "portalplayer",
      email: "portal@example.com",
      first_name: "Portal",
      last_name: "Client",
    });
    mockGetUserById.mockResolvedValue({
      id: 77,
      username: "portalplayer",
      email: "portal@example.com",
      first_name: "Portal",
      last_name: "Client",
    });
    mockListUserServers.mockResolvedValue([
      {
        id: 101,
        identifier: "own12345",
        name: "Survival SMP",
        description: "Primary MC",
        nestId: 1,
        eggId: 3,
        eggName: "Paper",
        dockerImage: "ghcr.io/pterodactyl/yolks:java_21",
        status: "ONLINE",
        address: "play.sparrowx.net:25565",
        ramLimitMb: 4096,
        cpuLimit: 200,
        diskLimitGb: 40,
        ramUsedMb: 1536,
        cpuUsed: 38,
        diskUsedMb: 4200,
        uptimeMs: 900_000,
        isSuspended: false,
        isInstalling: false,
        telemetryDegraded: false,
      },
      {
        id: 102,
        identifier: "susp1234",
        name: "Suspended Server",
        description: null,
        nestId: 1,
        eggId: 3,
        eggName: "Paper",
        dockerImage: null,
        status: "SUSPENDED",
        address: "play.sparrowx.net:25566",
        ramLimitMb: 2048,
        cpuLimit: 100,
        diskLimitGb: 20,
        ramUsedMb: null,
        cpuUsed: null,
        diskUsedMb: null,
        uptimeMs: null,
        isSuspended: true,
        isInstalling: false,
        telemetryDegraded: false,
      },
      {
        id: 103,
        identifier: "inst1234",
        name: "Installing Server",
        description: null,
        nestId: 1,
        eggId: 3,
        eggName: "Paper",
        dockerImage: null,
        status: "INSTALLING",
        address: null,
        ramLimitMb: 2048,
        cpuLimit: 100,
        diskLimitGb: 20,
        ramUsedMb: null,
        cpuUsed: null,
        diskUsedMb: null,
        uptimeMs: null,
        isSuspended: false,
        isInstalling: true,
        telemetryDegraded: false,
      },
    ]);
    mockSendServerPower.mockResolvedValue(undefined);
    mockReinstallServer.mockResolvedValue(undefined);
    mockSetUserPassword.mockResolvedValue({
      id: 77,
      username: "portalplayer",
      email: "portal@example.com",
      first_name: "Portal",
      last_name: "Client",
    });

    const portal = await vi.importActual<typeof import("@/services/game/server/portal.server")>(
      "@/services/game/server/portal.server",
    );
    portal.resetPortalCachesForTests();
  });

  afterEach(() => {
    if (prevAppKey === undefined) delete process.env.PTERO_APPLICATION_API_KEY;
    else process.env.PTERO_APPLICATION_API_KEY = prevAppKey;
    if (prevClientKey === undefined) delete process.env.PTERO_CLIENT_API_KEY;
    else process.env.PTERO_CLIENT_API_KEY = prevClientKey;
    if (prevPanelUrl === undefined) delete process.env.PTERO_URL;
    else process.env.PTERO_URL = prevPanelUrl;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    if (prevPgUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevPgUrl;
    if (prevPostgrestUrl === undefined) delete process.env.POSTGREST_URL;
    else process.env.POSTGREST_URL = prevPostgrestUrl;
  });

  it("exposes panelHealth and billingSummary in dashboard() and gracefully degrades when Panel is unreachable", async () => {
    await signSessionFor("portal@example.com");
    const portal = await vi.importActual<typeof import("@/services/game/server/portal.server")>(
      "@/services/game/server/portal.server",
    );

    const dash = await portal.dashboard();
    expect(dash.panelHealth.status).toBe("connected");
    expect(dash.panelHealth.configured).toBe(true);
    expect(dash.panelHealth.linked).toBe(true);
    expect(dash.panelHealth.ssoReady).toBe(true);
    expect(dash.billingSummary).toEqual(
      expect.objectContaining({
        activeServices: expect.any(Number),
        unpaidInvoices: expect.any(Number),
        openTickets: expect.any(Number),
      }),
    );

    const list = await portal.servers();
    expect(list).toHaveLength(3);
    expect(list[0]).toEqual(
      expect.objectContaining({
        identifier: "own12345",
        address: "play.sparrowx.net:25565",
        diskUsedMb: 4200,
        uptimeMs: 900_000,
        isSuspended: false,
        isInstalling: false,
        ssoUrl: "/api/game/panel-sso?next=%2Fserver%2Fown12345",
      }),
    );

    // Simulate Wings/Panel outage -> servers() degrades to [] without crashing and panelHealth becomes degraded
    mockListUserServers.mockRejectedValueOnce(new Error("connect ECONNREFUSED http://host.docker.internal:8090"));
    const degradedList = await portal.servers();
    expect(degradedList).toEqual([]);

    const dashAfterOutage = await portal.dashboard();
    expect(dashAfterOutage.panelHealth.status).toBe("degraded");
    expect(dashAfterOutage.panelHealth.message).not.toContain("host.docker.internal");
  });

  it("enforces auth, banned standing, IDOR, suspended/installing guards, and sanitized errors on power & reinstall actions", async () => {
    const portal = await vi.importActual<typeof import("@/services/game/server/portal.server")>(
      "@/services/game/server/portal.server",
    );

    // Unauthenticated rejected
    mockGetCookie.mockReturnValue(undefined);
    mockGetRequestHeader.mockReturnValue(null);
    await expect(portal.powerAction("own12345", "restart")).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });

    // Authenticated owner can send power signals including kill
    await signSessionFor("portal@example.com");
    const okPower = await portal.powerAction("own12345", "kill");
    expect(okPower.ok).toBe(true);
    expect(mockSendServerPower).toHaveBeenCalledWith("own12345", "kill");

    // IDOR rejected with FORBIDDEN
    await expect(portal.powerAction("victim99", "restart")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(portal.triggerServerReinstall(999)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // Suspended server rejected with FORBIDDEN
    await expect(portal.powerAction("susp1234", "start")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(portal.triggerServerReinstall(102)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // Installing server rejected with BAD_REQUEST
    await expect(portal.powerAction("inst1234", "start")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    // Banned account rejected with FORBIDDEN
    mockCheckGameAccountStanding.mockResolvedValueOnce({ isBanned: true, banReason: "Abuse" });
    await expect(portal.powerAction("own12345", "start")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // Sanitized error when Panel power endpoint fails with secret/internal URL
    mockSendServerPower.mockRejectedValueOnce(
      new Error("fetch http://host.docker.internal:8090 failed Bearer ptlc_secret123456"),
    );
    await expect(portal.powerAction("own12345", "restart")).rejects.toSatisfy((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      return !msg.includes("host.docker.internal") && !msg.includes("ptlc_secret");
    });
  });

  it("supports panel credential reset & reveal while sanitizing panel errors and blocking banned accounts", async () => {
    await signSessionFor("portal@example.com");
    const portal = await vi.importActual<typeof import("@/services/game/server/portal.server")>(
      "@/services/game/server/portal.server",
    );

    const reset = await portal.resetPassword("StrongPass!2026");
    expect(reset.password).toBe("StrongPass!2026");
    expect(reset.username).toBe("portalplayer");

    const revealed = await portal.revealPassword();
    expect(revealed).toBe("StrongPass!2026");

    // Banned account cannot reveal or reset password
    mockCheckGameAccountStanding.mockResolvedValueOnce({ isBanned: true, banReason: "Tos" });
    await expect(portal.revealPassword()).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Panel failure during password reset is sanitized
    mockSetUserPassword.mockRejectedValueOnce(
      new Error("fetch http://127.0.0.1:8090/api/application/users/77 Bearer ptla_leak123"),
    );
    await expect(portal.resetPassword("AnotherPass!2026")).rejects.toSatisfy((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      return !msg.includes("127.0.0.1") && !msg.includes("ptla_leak");
    });
  });
});

describe("hardened /api/game/diagnostics route security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsEffectiveGameAdmin.mockResolvedValue(false);
    mockCheckGameAccountStanding.mockResolvedValue({ isBanned: false, banReason: null });
    mockListUserServers.mockResolvedValue([
      { id: 101, identifier: "own12345", name: "Owned MC", status: "ONLINE" },
      { id: 102, identifier: "susp1234", name: "Suspended MC", status: "SUSPENDED" },
    ]);
    mockDiagnoseGameServer.mockResolvedValue({ ok: true, serverId: 101, identifier: "own12345" });
    mockExecuteGameAutoFix.mockResolvedValue({ ok: true, serverId: 101, identifier: "own12345", steps: [] });
  });

  it("rejects unauthenticated requests with 401 and banned accounts with 403", async () => {
    const { handleDiagnosticsPost } = await import("@/routes/api/game/diagnostics");

    mockGetPanelSsoIdentity.mockResolvedValue(null);
    const unauthRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.10" },
        body: JSON.stringify({ action: "diagnose", serverId: 101, identifier: "own12345" }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 50,
      username: "banned",
      email: "diag-banned@example.com",
    });
    mockCheckGameAccountStanding.mockResolvedValue({ isBanned: true, banReason: "Tos" });
    const bannedRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.11" },
        body: JSON.stringify({ action: "diagnose", serverId: 101, identifier: "own12345" }),
      }),
    );
    expect(bannedRes.status).toBe(403);
    expect(((await bannedRes.json()) as { code: string }).code).toBe("ACCOUNT_BANNED");
  });

  it("rejects path traversal serverId/identifier, IDOR, and mutations on suspended servers", async () => {
    const { handleDiagnosticsPost } = await import("@/routes/api/game/diagnostics");
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 50,
      username: "player50",
      email: "diag-owner@example.com",
    });

    // Path traversal serverId / identifier
    const traversalRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.12" },
        body: JSON.stringify({ action: "diagnose", serverId: "1/../users", identifier: "../../etc" }),
      }),
    );
    expect(traversalRes.status).toBe(400);

    // IDOR: server not owned by user
    const idorRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.13" },
        body: JSON.stringify({ action: "diagnose", serverId: 999, identifier: "victim99" }),
      }),
    );
    expect(idorRes.status).toBe(403);
    expect(((await idorRes.json()) as { code: string }).code).toBe("SERVER_FORBIDDEN");

    // Suspended server cannot run autofix
    const suspRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.14" },
        body: JSON.stringify({
          action: "autofix",
          serverId: 102,
          identifier: "susp1234",
          fixAction: "accept_eula",
        }),
      }),
    );
    expect(suspRes.status).toBe(403);
    expect(((await suspRes.json()) as { code: string }).code).toBe("SERVER_SUSPENDED");
  });

  it("sanitizes internal URLs and API tokens from plugin install errors and enforces mutation rate limits", async () => {
    const { handleDiagnosticsPost } = await import("@/routes/api/game/diagnostics");
    mockGetPanelSsoIdentity.mockResolvedValue({
      mode: "live",
      pteroUserId: 50,
      username: "player50",
      email: "diag-sanitize@example.com",
    });
    mockPullServerFileFromUrl.mockRejectedValue(
      new Error("fetch http://host.docker.internal:8090/api/client failed with Bearer ptlc_secret12345678"),
    );

    const errRes = await handleDiagnosticsPost(
      new Request("https://game.sparrowx.net/api/game/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.15" },
        body: JSON.stringify({
          action: "install_plugin",
          serverId: 101,
          identifier: "own12345",
          pluginId: "essentialsx",
        }),
      }),
    );
    expect(errRes.status).toBe(502);
    const errBody = (await errRes.json()) as { detail: string };
    expect(errBody.detail).not.toContain("host.docker.internal");
    expect(errBody.detail).not.toContain("ptlc_");

    // Mutation rate limit (6 per 60s; 1 already consumed above)
    let lastStatus = 200;
    for (let i = 0; i < 7; i++) {
      const res = await handleDiagnosticsPost(
        new Request("https://game.sparrowx.net/api/game/diagnostics", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": `203.0.114.${i + 1}` },
          body: JSON.stringify({
            action: "autofix",
            serverId: 101,
            identifier: "own12345",
            fixAction: "accept_eula",
          }),
        }),
      );
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
