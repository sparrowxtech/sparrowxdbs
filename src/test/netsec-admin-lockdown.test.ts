import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { handleNetsecAdminCheck } from "../routes/api/auth/netsec-admin-check";
import {
  BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
  MASTER_SSO_COOKIE_NAME,
  assertNetsecSsoAccess,
  createMasterSsoToken,
  isNetsecTargetUrl,
  sanitizeGoogleNextUrl,
} from "@/services/auth/server/master-sso.server";
import serverEntry from "../server";

describe("NetSec Edge & Application Admin-Only Lockdown", () => {
  const prevSecret = process.env.SPARROWX_MASTER_SSO_SECRET;
  const prevAdminKey = process.env.SPARROWX_ADMIN_API_KEY;

  beforeEach(() => {
    process.env.SPARROWX_MASTER_SSO_SECRET = "spx_test_netsec_lockdown_secret_2026";
    delete process.env.SPARROWX_ADMIN_API_KEY;
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.SPARROWX_MASTER_SSO_SECRET;
    else process.env.SPARROWX_MASTER_SSO_SECRET = prevSecret;

    if (prevAdminKey === undefined) delete process.env.SPARROWX_ADMIN_API_KEY;
    else process.env.SPARROWX_ADMIN_API_KEY = prevAdminKey;
  });

  it("returns 401 with Cache-Control: no-store for anonymous, invalid, or expired requests", async () => {
    const anonReq = new Request("https://sparrowx.net/api/auth/netsec-admin-check");
    const anonRes = await handleNetsecAdminCheck(anonReq);
    expect(anonRes.status).toBe(401);
    expect(anonRes.headers.get("cache-control")).toContain("no-store");

    const invalidReq = new Request("https://sparrowx.net/api/auth/netsec-admin-check", {
      headers: {
        cookie: `${MASTER_SSO_COOKIE_NAME}=invalid.token`,
      },
    });
    const invalidRes = await handleNetsecAdminCheck(invalidReq);
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.headers.get("cache-control")).toContain("no-store");

    const expiredToken = await createMasterSsoToken(
      {
        id: "usr-admin-exp",
        email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
        fullName: "Expired Admin",
        role: "admin",
        tenantId: null,
      },
      -60,
    );
    const expiredReq = new Request("https://sparrowx.net/api/auth/netsec-admin-check", {
      headers: {
        cookie: `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(expiredToken)}`,
      },
    });
    const expiredRes = await handleNetsecAdminCheck(expiredReq);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.headers.get("cache-control")).toContain("no-store");
  });

  it("returns 403 with Cache-Control: no-store for authenticated non-admin clients", async () => {
    const clientToken = await createMasterSsoToken({
      id: "usr-client-01",
      email: "customer@example.com",
      fullName: "Regular Client",
      role: "client",
      tenantId: "TNT-CLIENT01",
    });

    const req = new Request("https://sparrowx.net/api/auth/netsec-admin-check", {
      headers: {
        cookie: `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(clientToken)}`,
      },
    });
    const res = await handleNetsecAdminCheck(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as { ok: boolean; error?: string };
    expect(body.ok).toBe(false);
  });

  it("returns 200 { ok: true, role: 'admin' } with Cache-Control: no-store for a verified SparrowX Admin", async () => {
    const adminToken = await createMasterSsoToken({
      id: "usr-admin-01",
      email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
      fullName: "SparrowX Admin",
      role: "admin",
      tenantId: null,
    });

    const req = new Request("https://sparrowx.net/api/auth/netsec-admin-check", {
      headers: {
        cookie: `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(adminToken)}`,
      },
    });
    const res = await handleNetsecAdminCheck(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as { ok: boolean; role: string };
    expect(body).toEqual({ ok: true, role: "admin" });

    // Also works when routed directly through server.ts fetch handler
    const serverRes = await serverEntry.fetch(req, {}, {});
    expect(serverRes.status).toBe(200);
    expect(serverRes.headers.get("cache-control")).toContain("no-store");
    expect(await serverRes.json()).toEqual({ ok: true, role: "admin" });
  });

  it("denies non-admin SSO access and redirects to netsec.sparrowx.net", async () => {
    expect(isNetsecTargetUrl("https://netsec.sparrowx.net/dashboard")).toBe(true);
    expect(isNetsecTargetUrl("https://infra.sparrowx.net/")).toBe(false);

    const anonCheck = await assertNetsecSsoAccess("https://netsec.sparrowx.net/", null);
    expect(anonCheck.allowed).toBe(false);
    expect(anonCheck.status).toBe(401);

    const clientCheck = await assertNetsecSsoAccess("https://netsec.sparrowx.net/dashboard", {
      id: "usr-client-02",
      email: "client@acme.io",
      fullName: "Acme Client",
      role: "client",
      tenantId: "TNT-ACME",
    });
    expect(clientCheck.allowed).toBe(false);
    expect(clientCheck.status).toBe(403);

    const adminCheck = await assertNetsecSsoAccess("https://netsec.sparrowx.net/dashboard", {
      id: "usr-admin-01",
      email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
      fullName: "SparrowX Admin",
      role: "admin",
      tenantId: null,
    });
    expect(adminCheck.allowed).toBe(true);
    expect(adminCheck.status).toBe(200);

    // sanitizeGoogleNextUrl strips netsec.sparrowx.net when role is non-admin
    expect(
      sanitizeGoogleNextUrl("https://netsec.sparrowx.net/dashboard", "https://sparrowx.net", {
        role: "client",
      }),
    ).toBe("https://sparrowx.net/");
    expect(
      sanitizeGoogleNextUrl("https://netsec.sparrowx.net/dashboard", "https://sparrowx.net", {
        role: "admin",
      }),
    ).toBe("https://netsec.sparrowx.net/dashboard");
  });

  it("omits netsec.sparrowx.net from public llms.txt discovery", async () => {
    const res = await serverEntry.fetch(new Request("https://sparrowx.net/llms.txt"), {}, {});
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("netsec.sparrowx.net");
  });

  it("enforces Nginx auth_request lockdown, loopback binding, and disables sbs self-registration", () => {
    const root = path.resolve(process.cwd());
    const updateSh = fs.readFileSync(path.join(root, "update.sh"), "utf-8");
    expect(updateSh).toContain("auth_request /_sparrowx_netsec_admin_check;");
    expect(updateSh).toContain("http://sparrowx-app:3000");
    expect(updateSh).toContain("/api/auth/netsec-admin-check");
    expect(updateSh).toContain('add_header X-Robots-Tag "noindex, nofollow" always;');
    expect(updateSh).toContain("error_page 401 = @netsec_admin_login;");
    expect(updateSh).toContain("error_page 403 = @netsec_admin_forbidden;");
    expect(updateSh).toContain("error_page 401 = @netsec_api_unauthorized;");
    expect(updateSh).toContain("error_page 403 = @netsec_api_forbidden;");
    expect(updateSh).toContain('-p "127.0.0.1:${netsec_p}:${netsec_p}"');
    expect(updateSh).toContain("Environment=BIND_HOST=127.0.0.1");

    const sbsServer = fs.readFileSync(path.join(root, "sbs", "server.js"), "utf-8");
    expect(sbsServer).toContain("Public registration is disabled");
    expect(sbsServer).toContain("Restricted to SparrowX Administrators.");
  });
});
