import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MASTER_SSO_COOKIE_NAME,
  buildAllAuthClearCookieHeaders,
  buildHostOnlyClearCookieHeader,
  createMasterSsoToken,
  extractAllCookieValues,
  readMasterSsoFromRequest,
} from "@/services/auth/server/master-sso.server";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/services/platform/lib/advanced-features";
import { checkMasterSsoStatus, clearMasterSsoSession } from "@/services/gateway/lib/developer-connection";
import { isUnauthenticatedError } from "@/services/game/components/hooks";

describe("SparrowX Sign-In & Account Session Recovery", () => {
  afterEach(() => {
    clearSessionToken();
    vi.restoreAllMocks();
  });

  it("extractAllCookieValues and readMasterSsoFromRequest ignore stale duplicate cookies and accept the valid signed token", async () => {
    const validToken = await createMasterSsoToken({
      id: "USR-VALID-1",
      email: "atchukriz@gmail.com",
      fullName: "Atchu Kriz",
      role: "admin",
      tenantId: "TNT-ATCHU",
    });

    const cookieHeader = `${MASTER_SSO_COOKIE_NAME}=expired.invalid_sig; other=1; ${MASTER_SSO_COOKIE_NAME}=${validToken}`;
    expect(extractAllCookieValues(cookieHeader, MASTER_SSO_COOKIE_NAME)).toHaveLength(2);

    const req = new Request("https://sparrowx.net/api/auth/master-sso", {
      headers: { cookie: cookieHeader },
    });
    const claims = await readMasterSsoFromRequest(req);
    expect(claims).not.toBeNull();
    expect(claims?.email).toBe("atchukriz@gmail.com");
    expect(claims?.role).toBe("admin");
  });

  it("buildHostOnlyClearCookieHeader clears legacy host-only cookies on sparrowx.net domains only", () => {
    const prodReq = new Request("https://sparrowx.net/api/auth/master-sso", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "sparrowx.net" },
    });
    const clearProd = buildHostOnlyClearCookieHeader(prodReq, MASTER_SSO_COOKIE_NAME, { httpOnly: true });
    expect(clearProd).toContain(`${MASTER_SSO_COOKIE_NAME}=`);
    expect(clearProd).toContain("Max-Age=0");
    expect(clearProd).toContain("HttpOnly");
    expect(clearProd).toContain("Secure");
    expect(clearProd).not.toContain("Domain=");

    const localReq = new Request("http://localhost:3000/api/auth/master-sso");
    expect(buildHostOnlyClearCookieHeader(localReq, MASTER_SSO_COOKIE_NAME)).toBeNull();
  });

  it("verifySessionToken prefers fresh server-issued spx_unified_session cookie over stale localStorage account", () => {
    // Seed Account A into localStorage
    issueSignedSessionToken({
      id: "USR-OLD",
      email: "old-account@gmail.com",
      fullName: "Old Account",
      role: "client",
      tenantId: "TNT-OLD",
    });
    expect(verifySessionToken()?.email).toBe("old-account@gmail.com");

    // Simulate server OAuth callback writing a fresh spx_unified_session cookie for Account B
    const now = Date.now();
    const freshPayload = {
      sub: "USR-NEW",
      email: "new-account@gmail.com",
      fullName: "New Account",
      role: "admin",
      tenantId: "TNT-NEW",
      issuedAt: now,
      expiresAt: now + 3600_000,
      permissions: ["services:manage"],
    };
    const freshJwt = `${btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${btoa(JSON.stringify(freshPayload))}.${btoa(`sparrowx_sig_USR-NEW_${now}`)}`;
    document.cookie = `spx_unified_session=${encodeURIComponent(freshJwt)}; Path=/; Max-Age=3600; SameSite=Lax`;

    const verified = verifySessionToken();
    expect(verified?.email).toBe("new-account@gmail.com");
    expect(verified?.sub).toBe("USR-NEW");
    expect(window.localStorage.getItem("sparrowx_auth_jwt_v1")).toBe(freshJwt);
  });

  it("checkMasterSsoStatus distinguishes authenticated, 401 unauthenticated, and network errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, authenticated: false }), { status: 401 }),
      ),
    );
    expect(await checkMasterSsoStatus()).toEqual({ status: "unauthenticated" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            authenticated: true,
            user: {
              id: "USR-1",
              email: "atchukriz@gmail.com",
              fullName: "Atchu Kriz",
              role: "admin",
              tenantId: "TNT-1",
            },
          }),
          { status: 200 },
        ),
      ),
    );
    const okRes = await checkMasterSsoStatus();
    expect(okRes.status).toBe("authenticated");
    if (okRes.status === "authenticated") {
      expect(okRes.user.email).toBe("atchukriz@gmail.com");
    }

    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline")));
    expect(await checkMasterSsoStatus()).toEqual({ status: "error" });
  });

  it("isUnauthenticatedError detects portal UNAUTHENTICATED errors so dashboard stops retrying blank skeletons", () => {
    expect(isUnauthenticatedError(new Error("UNAUTHENTICATED: Please sign in with Google"))).toBe(true);
    expect(isUnauthenticatedError(new Error("Please sign in with Google"))).toBe(true);
    expect(isUnauthenticatedError(new Error("UNAVAILABLE: Database timeout"))).toBe(false);
  });

  it("buildAllAuthClearCookieHeaders expires all domain and host-only auth cookies with Max-Age=0 and epoch Expires", () => {
    const prodReq = new Request("https://db.sparrowx.net/api/auth/master-sso", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "db.sparrowx.net" },
    });
    const headers = buildAllAuthClearCookieHeaders(prodReq);
    expect(headers.length).toBe(8);
    for (const name of ["spx_master_sso", "spx_unified_session", "sparrowx_session", "spx_oauth_state"]) {
      const matching = headers.filter((h) => h.startsWith(`${name}=;`));
      expect(matching).toHaveLength(2);
      expect(matching.some((h) => h.includes("Domain=.sparrowx.net"))).toBe(true);
      expect(matching.some((h) => !h.includes("Domain="))).toBe(true);
      for (const h of matching) {
        expect(h).toContain("Max-Age=0");
        expect(h).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
        expect(h).toContain("Secure");
      }
    }
  });

  it("clearSessionToken and clearMasterSsoSession purge all stale client auth keys and invoke DELETE with no-store + keepalive", async () => {
    window.localStorage.setItem("spx_session_token", "legacy_tok");
    window.localStorage.setItem("sparrowx_auth_user", '{"email":"old@example.com"}');
    window.localStorage.setItem("sparrowx_vault_session", "vault_1");
    window.localStorage.setItem("spx_dev_db_conn_TNT-1", '{"db":"old"}');
    window.localStorage.setItem("spx_user_db_api_key_USR-1", "spx_db_123");

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, authenticated: false }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await clearMasterSsoSession();

    expect(window.localStorage.getItem("spx_session_token")).toBeNull();
    expect(window.localStorage.getItem("sparrowx_auth_user")).toBeNull();
    expect(window.localStorage.getItem("sparrowx_vault_session")).toBeNull();
    expect(window.localStorage.getItem("spx_dev_db_conn_TNT-1")).toBeNull();
    expect(window.localStorage.getItem("spx_user_db_api_key_USR-1")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/master-sso",
      expect.objectContaining({
        method: "DELETE",
        credentials: "include",
        cache: "no-store",
        keepalive: true,
      }),
    );
  });
});
