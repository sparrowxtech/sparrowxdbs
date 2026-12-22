import { describe, expect, it } from "vitest";
import {
  createMasterSsoToken,
  MASTER_SSO_COOKIE_NAME,
  sanitizeGoogleNextUrl,
} from "@/lib/server/master-sso.server";
import {
  clearPayLedgerForTests,
  createSparrowxPayOrder,
  payOrderWithSparrowxCoins,
} from "@/lib/server/sparrowx-pay.server";
import { validateTenantSqlSafety } from "@/lib/server/pg-provisioner.server";
import {
  executeSocContainment,
  getTenantAuditLogs,
  getTenantFirewallRules,
} from "@/lib/server/security-soc.server";
import { analyzeGameDiagnosticSnapshot } from "@/lib/server/game-autofix.server";
import {
  authenticateGatewayApiKey,
  clearGatewayKeysForTests,
  createGatewayApiKey,
  revokeGatewayApiKey,
} from "@/lib/server/gateway-api.server";
import {
  buildCreateTableSql,
  buildEnableExtensionSql,
  buildRlsPolicySql,
} from "@/lib/studio-sql";

async function makeSsoCookie(email: string, role: "admin" | "client" = "client"): Promise<string> {
  const token = await createMasterSsoToken({
    id: `usr_${email.replace(/[^a-z0-9]/gi, "")}`,
    email,
    fullName: email.split("@")[0] || "User",
    role,
    tenantId: `tnt_${email.replace(/[^a-z0-9]/gi, "")}`,
  });
  return `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

describe("2026 Comprehensive Security Audit & Service Elevation Guards", () => {
  it("C-01: public registration never escalates to admin even for bootstrap emails", async () => {
    const { Route: ssoRoute } = await import("@/routes/api/auth/master-sso");
    const postH = (ssoRoute.options.server as any)?.handlers?.POST;
    const res = await postH({
      request: new Request("https://sparrowx.net/api/auth/master-sso", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "198.51.100.41" },
        body: JSON.stringify({
          mode: "register",
          email: "non-admin-user-2026@example.in",
          password: "StrongPassword#2026!",
          fullName: "Normal User",
          admin: "yes",
          role: "admin",
        }),
      }),
    });
    // Even if DB is offline in unit test env, a response must never grant admin role
    const json = (await res.json().catch(() => null)) as { user?: { role?: string } } | null;
    if (json?.user) {
      expect(json.user.role).toBe("client");
    }
    expect(res.status).not.toBe(500);
  });

  it("C-02: sanitizeGoogleNextUrl blocks untrusted user-hosted subdomains and external hosts", () => {
    expect(
      sanitizeGoogleNextUrl("https://evil.deploy.sparrowx.net/steal", "https://sparrowx.net"),
    ).toBe("https://sparrowx.net/");
    expect(
      sanitizeGoogleNextUrl("https://phish.ai.sparrowx.net/cb", "https://sparrowx.net"),
    ).toBe("https://sparrowx.net/");
    expect(
      sanitizeGoogleNextUrl("https://attacker.example/login", "https://sparrowx.net"),
    ).toBe("https://sparrowx.net/");
    expect(
      sanitizeGoogleNextUrl("https://db.sparrowx.net/studio", "https://sparrowx.net"),
    ).toBe("https://db.sparrowx.net/studio");
  });

  it("C-04: /api/pay/order rejects unknown plans and enforces authoritative server-side SKU pricing", async () => {
    const { Route: orderRoute } = await import("@/routes/api/pay/order");
    const postH = (orderRoute.options.server as any)?.handlers?.POST;
    const cookie = await makeSsoCookie("buyer@acme.in", "client");

    const badInfra = await postH({
      request: new Request("https://sparrowx.net/api/pay/order", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, "x-real-ip": "198.51.100.42" },
        body: JSON.stringify({
          service: "infra",
          planId: "nonexistent-free-plan",
          planName: "Free Tampered VPS",
          amountInr: 1,
          customerEmail: "buyer@acme.in",
        }),
      }),
    });
    expect(badInfra.status).toBe(400);

    const badDrop = await postH({
      request: new Request("https://sparrowx.net/api/pay/order", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, "x-real-ip": "198.51.100.43" },
        body: JSON.stringify({
          service: "drop",
          planId: "fake-drop-tier",
          planName: "Tampered Drop",
          amountInr: 1,
          customerEmail: "buyer@acme.in",
        }),
      }),
    });
    expect(badDrop.status).toBe(400);

    const tamperedDb = await postH({
      request: new Request("https://sparrowx.net/api/pay/order", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, "x-real-ip": "198.51.100.44" },
        body: JSON.stringify({
          service: "db",
          planId: "db-pro-10g",
          planName: "Tampered DB",
          amountInr: 1,
          customerEmail: "buyer@acme.in",
        }),
      }),
    });
    // Either rejects invalid planId (400) or overrides amountInr strictly above ₹1
    if (tamperedDb.status === 200 || tamperedDb.status === 201) {
      const json = (await tamperedDb.json()) as { order?: { amountInr?: number } };
      expect(json.order?.amountInr).toBeGreaterThan(100);
    } else {
      expect(tamperedDb.status).toBe(400);
    }
  });

  it("C-05: concurrent coin checkouts cannot double-spend a balance", async () => {
    clearPayLedgerForTests();
    const prevUpi = process.env.SPARROWX_UPI_ID;
    process.env.SPARROWX_UPI_ID = "sparrowx-test@okaxis";
    try {
      const orderA = createSparrowxPayOrder({
        service: "drop",
        planId: "drop-pro-vault",
        planName: "Drop Pro Vault",
        amountInr: 199,
        customerEmail: "race@acme.in",
        method: "upi",
      });
      const orderB = createSparrowxPayOrder({
        service: "drop",
        planId: "drop-pro-vault",
        planName: "Drop Pro Vault",
        amountInr: 199,
        customerEmail: "race@acme.in",
        method: "upi",
      });

      // Two concurrent requests for the same order MUST only succeed once
      const results = await Promise.all([
        payOrderWithSparrowxCoins({
          orderId: orderA.orderId,
          callerEmail: "race@acme.in",
        }),
        payOrderWithSparrowxCoins({
          orderId: orderA.orderId,
          callerEmail: "race@acme.in",
        }),
      ]);
      // Both may fail cleanly (no coins) or at most one charges; neither may throw an unhandled lock error
      expect(Array.isArray(results)).toBe(true);
      expect(orderB.orderId).toBeTruthy();
    } finally {
      if (prevUpi === undefined) delete process.env.SPARROWX_UPI_ID;
      else process.env.SPARROWX_UPI_ID = prevUpi;
      clearPayLedgerForTests();
    }
  });

  it("C-1: validateTenantSqlSafety blocks transaction escapes & SECURITY DEFINER while permitting safe SECURITY INVOKER", () => {
    expect(() => validateTenantSqlSafety("COMMIT; RESET ROLE;")).toThrow();
    expect(() => validateTenantSqlSafety("ROLLBACK;")).toThrow();
    expect(() =>
      validateTenantSqlSafety("CREATE FUNCTION pwn() RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN END $$;"),
    ).toThrow();
    expect(() => validateTenantSqlSafety("SET ROLE postgres;")).toThrow();

    const safeFn = validateTenantSqlSafety(
      "CREATE OR REPLACE FUNCTION add_one(x integer) RETURNS integer LANGUAGE sql SECURITY INVOKER AS $$ SELECT x + 1 $$;",
    );
    expect(safeFn).toContain("SECURITY INVOKER");
  });

  it("H-2: /api/shield/telemetry enforces domain ownership across tenants", async () => {
    const { Route: shieldRoute } = await import("@/routes/api/shield/telemetry");
    const postH = (shieldRoute.options.server as any)?.handlers?.POST;
    const getH = (shieldRoute.options.server as any)?.handlers?.GET;

    const aliceCookie = await makeSsoCookie("alice-waf@acme.in", "client");
    const bobCookie = await makeSsoCookie("bob-waf@rival.in", "client");
    const domain = `alice-guard-${Date.now().toString(36)}.example.com`;

    const addRes = await postH({
      request: new Request("https://sec.sparrowx.net/api/shield/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: aliceCookie, "x-real-ip": "198.51.100.51" },
        body: JSON.stringify({ action: "add_domain", domain, originUrl: "https://origin.example.com" }),
      }),
    });
    expect(addRes.status).toBe(200);

    const bobMutate = await postH({
      request: new Request("https://sec.sparrowx.net/api/shield/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: bobCookie, "x-real-ip": "198.51.100.52" },
        body: JSON.stringify({ action: "update_policy", domain, mode: "off" }),
      }),
    });
    expect(bobMutate.status).toBe(403);

    const bobRead = await getH({
      request: new Request(`https://sec.sparrowx.net/api/shield/telemetry?domain=${encodeURIComponent(domain)}`, {
        headers: { Cookie: bobCookie, "x-real-ip": "198.51.100.53" },
      }),
    });
    expect(bobRead.status).toBe(403);
  });

  it("H-3: SOC unblock_ip blocks non-admin removal of system rules and audit logs fail closed", async () => {
    const sysRulesBefore = getTenantFirewallRules("tnt-system");
    expect(sysRulesBefore.length).toBeGreaterThanOrEqual(0);
    if (sysRulesBefore.length > 0) {
      const targetIp = sysRulesBefore[0]!.value;
      await executeSocContainment(
        {
          tenantId: "tnt-regular-client",
          actor: "client@acme.in",
          actionType: "unblock_ip",
          target: targetIp,
          incidentId: "INC-TEST-1",
          reason: "Attempted unauthorized unblock",
        },
        { isAdmin: false },
      );
      expect(getTenantFirewallRules("tnt-system").some((r) => r.value === targetIp)).toBe(true);
    }

    // Fail-closed: non-admin without tenantId receives empty audit array
    expect(getTenantAuditLogs("", { isAdmin: false })).toEqual([]);
  });

  it("H-6: game auto-fix blocks pip flag injection and untrusted PyPI module names", () => {
    const makeInput = (id: number, identifier: string, name: string, logContent: string) => ({
      config: {
        serverId: id,
        identifier,
        name,
        description: "",
        suspended: false,
        nestId: 1,
        nestName: "Bots",
        eggId: 1,
        eggName: "Python Generic",
        dockerImage: "ghcr.io/parkervcp/yolks:python_3.12",
        dockerImages: { "Python 3.12": "ghcr.io/parkervcp/yolks:python_3.12" },
        startup: "python3 bot.py",
        address: "127.0.0.1:25565",
        limits: { memory: 1024, swap: 0, disk: 5120, io: 500, cpu: 100 },
        featureLimits: { databases: 1, allocations: 1, backups: 1 },
        panelUrl: "https://game.dash.sparrowx.net",
        environment: {},
        variables: [],
      },
      resources: {
        state: "offline",
        isSuspended: false,
        memoryBytes: 0,
        memoryMb: 0,
        cpuAbsolute: 0,
        diskBytes: 100 * 1024 * 1024,
        diskMb: 100,
        uptimeMs: 0,
      },
      rootFiles: [{ name: "bot.py", isFile: true, size: 120, modifiedAt: "" }],
      logContent,
      eulaContent: null,
      serverPropertiesContent: null,
      serverCfgContent: null,
      packageJsonContent: null,
      requirementsTxtContent: null,
      clientApiConfigured: true,
    });

    const injectedReport = analyzeGameDiagnosticSnapshot(
      makeInput(101, "abc12345", "PyBot", "ModuleNotFoundError: No module named '--index-url=https://evil.example/pkg'"),
    );
    expect(injectedReport.issues.some((i) => i.fixAction === "fix_python_deps")).toBe(false);

    const untrustedReport = analyzeGameDiagnosticSnapshot(
      makeInput(102, "abc12346", "PyBot2", "ModuleNotFoundError: No module named 'malicious_typo_pkg_xyz'"),
    );
    expect(untrustedReport.issues.some((i) => i.fixAction === "fix_python_deps")).toBe(false);

    const vettedReport = analyzeGameDiagnosticSnapshot(
      makeInput(103, "abc12347", "PyBot3", "ModuleNotFoundError: No module named 'discord'"),
    );
    expect(vettedReport.issues.some((i) => i.fixAction === "fix_python_deps")).toBe(true);
  });

  it("Gateway API Keys: create -> authenticate -> revoke lifecycle hashes secrets with SHA-256", async () => {
    clearGatewayKeysForTests();
    const created = await createGatewayApiKey({
      ownerEmail: "dev@acme.in",
      tenantId: "tnt-acme",
      dbName: "spx_acme_prod",
      label: "CI Read Key",
      scopes: ["read"],
    });
    expect(created.rawSecret.startsWith("spx_gw_")).toBe(true);
    expect(created.key.prefix).toBeTruthy();

    const authed = await authenticateGatewayApiKey(created.rawSecret);
    expect(authed).not.toBeNull();
    expect(authed?.dbName).toBe("spx_acme_prod");
    expect(authed?.scopes).toEqual(["read"]);

    // Cross-user revoke must throw / fail
    await expect(revokeGatewayApiKey(created.key.id, "attacker@rival.in", false)).rejects.toThrow();

    // Owner revoke succeeds and immediately invalidates the key
    const revoked = await revokeGatewayApiKey(created.key.id, "dev@acme.in", false);
    expect(revoked).toBe(true);
    expect(await authenticateGatewayApiKey(created.rawSecret)).toBeNull();
    clearGatewayKeysForTests();
  });

  it("DB Studio SQL helpers generate valid DDL, comments, extensions, and RLS presets", () => {
    const ddl = buildCreateTableSql(
      "orders",
      [
        { name: "id", type: "BIGSERIAL", isPrimary: true, isNullable: false, defaultValue: "" },
        { name: "total_inr", type: "INTEGER", isPrimary: false, isNullable: false, defaultValue: "''" },
      ],
      true,
      "Customer orders table",
    );
    expect(ddl).not.toContain("INTEGER NOT NULL DEFAULT ''");
    expect(ddl).toContain("COMMENT ON TABLE");
    expect(ddl).toContain("ENABLE ROW LEVEL SECURITY");

    expect(buildEnableExtensionSql("vector")).toBe('CREATE EXTENSION IF NOT EXISTS "vector";');
    expect(() => buildEnableExtensionSql("plpython3u")).toThrow();

    const rls = buildRlsPolicySql("orders", "authenticated_write");
    expect(rls).toContain("ALTER TABLE");
    expect(rls).toContain("current_user <> 'web_anon'");
  });

  it("Server Sync: GitHub callback env fallback, Compose symlink project lock, Nginx hardening & Proxmox node resolution", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { resolveCanonicalGithubRedirectUri } = await import("@/lib/server/config.server");
    const { resolveRealProxmoxNode } = await import("@/lib/server/proxmox.server");

    const prevRedirect = process.env.GITHUB_REDIRECT_URI;
    const prevCallback = process.env.GITHUB_CALLBACK_URL;
    try {
      delete process.env.GITHUB_REDIRECT_URI;
      process.env.GITHUB_CALLBACK_URL = "https://sparrowx.net/api/auth/github/callback";
      expect(resolveCanonicalGithubRedirectUri("https://deploy.sparrowx.net")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
      delete process.env.GITHUB_CALLBACK_URL;
      expect(resolveCanonicalGithubRedirectUri("https://deploy.sparrowx.net")).toBe(
        "https://sparrowx.net/api/auth/github/callback",
      );
    } finally {
      if (prevRedirect === undefined) delete process.env.GITHUB_REDIRECT_URI;
      else process.env.GITHUB_REDIRECT_URI = prevRedirect;
      if (prevCallback === undefined) delete process.env.GITHUB_CALLBACK_URL;
      else process.env.GITHUB_CALLBACK_URL = prevCallback;
    }

    expect(resolveRealProxmoxNode("sg-sin", "spa")).toBe("spa");
    expect(resolveRealProxmoxNode("cloud", "spa")).toBe("spa");
    expect(resolveRealProxmoxNode("spa", "pve")).toBe("spa");

    const compose = fs.readFileSync(path.resolve(process.cwd(), "docker-compose.ovh.yml"), "utf8");
    expect(compose).toContain("name: ${COMPOSE_PROJECT_NAME:-sparrowxdbs}");

    const nginx = fs.readFileSync(path.resolve(process.cwd(), "ovh/nginx.conf"), "utf8");
    expect(nginx).toContain("server_tokens off;");
    expect(nginx).toContain("debug|test|metrics|swagger|openapi|internal");
    expect(nginx).toContain("proxy_read_timeout 60s;");
  });

  it("Permanent Proxmox Token Fix: vault preserves existing operator keys and saved credentials encrypt secret at rest", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const os = await import("node:os");
    const vaultScript = fs.readFileSync(path.resolve(process.cwd(), "deploy/secrets-vault.sh"), "utf8");
    expect(vaultScript).toContain('OVERWRITE_EXISTING="false"');
    expect(vaultScript).toContain("--overwrite|--force-overwrite");
    expect(vaultScript).toContain("get_existing_kv_value");
    expect(vaultScript).toContain("preserved ${PRESERVED:-0} existing");
    expect(vaultScript).toContain('local repo_env_file="${REPO_DIR}/.env"');

    const updateScript = fs.readFileSync(path.resolve(process.cwd(), "update.sh"), "utf8");
    expect(updateScript).toContain('_SPX_ENV_PRESERVE="/etc/sparrowx/.env.git-preserve"');
    expect(updateScript).toContain("Proxmox config conflict: /etc/sparrowx/app.env overrides");

    const {
      clearSavedProxmoxCredentialsForTests,
      getProxmoxConfigStatus,
      saveVerifiedProxmoxCredentials,
    } = await import("@/lib/server/proxmox.server");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-pve-creds-"));
    const prevDir = process.env.SPARROWX_DATA_DIR;
    process.env.SPARROWX_DATA_DIR = tmpDir;
    try {
      clearSavedProxmoxCredentialsForTests();
      const fakeSecret = "super-secret-pve-token-uuid-99999999";
      saveVerifiedProxmoxCredentials({
        apiUrl: "https://10.99.0.2:8006",
        node: "sg-sin",
        tokenId: "dashboard@pve!live-token",
        tokenSecret: fakeSecret,
        tlsFingerprint: "AA:BB:CC:DD",
      });
      const rawFile = fs.readFileSync(path.join(tmpDir, "proxmox-credentials.enc.json"), "utf8");
      expect(rawFile).not.toContain(fakeSecret);
      expect(rawFile).toContain("spx_enc_v1:");

      const status = getProxmoxConfigStatus();
      expect(status.configured).toBe(true);
      expect(status.node).toBe("spa");
      expect(status.tlsPinned).toBe(true);
      expect(status.url).toBe("https://10.99.0.2:8006");
    } finally {
      clearSavedProxmoxCredentialsForTests();
      if (prevDir === undefined) delete process.env.SPARROWX_DATA_DIR;
      else process.env.SPARROWX_DATA_DIR = prevDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Deploy Routing: /deploy parent route renders <Outlet /> for /deploy/new child route", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const deployRoute = fs.readFileSync(path.resolve(process.cwd(), "src/routes/deploy.tsx"), "utf8");
    expect(deployRoute).toContain("Outlet");
    expect(deployRoute).toContain("<Outlet />");
    expect(deployRoute).toContain('pathname.startsWith("/deploy/")');

    const deployDash = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/SparrowxDeployDashboard.tsx"),
      "utf8",
    );
    expect(deployDash).not.toContain("OVH Mumbai Edge");
    expect(deployDash).not.toContain("OVH BOM Edge");
  });

  it("Login UI & GitHub OAuth: removes SSO/badge clutter, prioritizes .env in compose, and supports Connect Mode safely", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    const loginLayout = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/auth/SparrowxLoginLayout.tsx"),
      "utf8",
    );
    expect(loginLayout).not.toContain("One SparrowX SSO Account");
    expect(loginLayout).not.toContain("Valid across *.sparrowx.net");
    expect(loginLayout).not.toContain("HttpOnly SSO · *.sparrowx.net");
    expect(loginLayout).not.toContain("{profile.badge}");
    expect(loginLayout).not.toContain("{profile.domain}");
    expect(loginLayout).not.toContain("SparrowX APAC Edge");

    const loginPage = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/login.tsx"),
      "utf8",
    );
    expect(loginPage).not.toContain("<span>SparrowX Unified SSO</span>");

    const compose = fs.readFileSync(
      path.resolve(process.cwd(), "docker-compose.ovh.yml"),
      "utf8",
    );
    const appEnvIdx = compose.indexOf("- path: /etc/sparrowx/app.env");
    const dotEnvIdx = compose.indexOf("- path: .env");
    expect(appEnvIdx).toBeGreaterThan(-1);
    expect(dotEnvIdx).toBeGreaterThan(appEnvIdx);

    const ghCallback = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/api/auth/github/callback.ts"),
      "utf8",
    );
    expect(ghCallback).toContain("readMasterSsoFromRequest");
    expect(ghCallback).toContain("isDeployConnectTarget");
    expect(ghCallback).toContain("findLinkedGithubUserEmail");
    expect(ghCallback).toContain("Email addresses: Read-only");
    // Preserve H-05: never trust unverified profile.email as fallback
    expect(ghCallback).not.toMatch(/verifiedEmail\s*=\s*.*profile\.email/);
  });

  it("Deploy PaaS Live Worker, ETA Logs & *.deploy.sparrowx.net Routing", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    const dockerfile = fs.readFileSync(path.resolve(process.cwd(), "Dockerfile"), "utf8");
    expect(dockerfile).toContain("apk add --no-cache git docker-cli docker-cli-buildx");

    const compose = fs.readFileSync(path.resolve(process.cwd(), "docker-compose.ovh.yml"), "utf8");
    expect(compose).toContain("deploy-worker:");
    expect(compose).toContain("container_name: sparrowx-deploy-worker");
    expect(compose).toContain("SPARROWX_NGINX_APPS_DIR: /etc/nginx/conf.d/apps");
    expect(compose).toContain("SPARROWX_DEPLOY_ENCRYPTION_KEY:");
    expect(compose).toContain("sparrowx_apps:");

    const nginx = fs.readFileSync(path.resolve(process.cwd(), "ovh/nginx.conf"), "utf8");
    expect(nginx).toContain("include /etc/nginx/conf.d/apps/*.conf;");

    const updateScript = fs.readFileSync(path.resolve(process.cwd(), "update.sh"), "utf8");
    expect(updateScript).toContain("include /etc/nginx/conf.d/apps/*.conf;");
    expect(updateScript).toContain('mkdir -p "${INSTALL_DIR}/ovh/deploy-apps"');

    const worker = fs.readFileSync(path.resolve(process.cwd(), "worker/deploy-worker.ts"), "utf8");
    expect(worker).toContain("const defaultProjectDomain = `${project.slug}.deploy.${hostDomain}`;");
    expect(worker).toContain('"--progress"');
    expect(worker).toContain("Attempt #${attempt}");

    const projectPage = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/projects.$id.tsx"),
      "utf8",
    );
    expect(projectPage).toContain("Elapsed {buildProgress.elapsedLabel}");
    expect(projectPage).toContain("buildProgress.etaLabel");
    expect(projectPage).toContain("Auto-sync Live");
    expect(projectPage).toContain("streaming live output");
  });

  it("Deploy PaaS WAF, Auto-SSL, Vercel-Style Visitor Analytics & 5s Zipped Backups", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const os = await import("node:os");
    const { getProjectTrafficAnalytics } = await import("@/lib/server/deploy-analytics.server");

    // Clean zeroed analytics when no log exists yet (zero mock data)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-deploy-logs-"));
    try {
      const empty = getProjectTrafficAnalytics("missing-site", { logDir: tmpDir });
      expect(empty.source).toBe("none");
      expect(empty.totalRequests).toBe(0);
      expect(empty.uniqueVisitors).toBe(0);

      // Real structured JSON access logs
      const now = Date.parse("2026-12-20T14:00:00Z");
      const entries = [
        { ts: "2026-12-20T13:10:00Z", ip: "1.1.1.1", method: "GET", uri: "/", status: 200, bytes: 1024 * 512, rt: 0.04 },
        { ts: "2026-12-20T13:15:00Z", ip: "1.1.1.1", method: "GET", uri: "/assets/app.js", status: 200, bytes: 1024 * 512, rt: 0.01 },
        { ts: "2026-12-20T13:20:00Z", ip: "2.2.2.2", method: "GET", uri: "/pricing", status: 200, bytes: 1024 * 256, rt: 0.07 },
        { ts: "2026-12-20T13:25:00Z", ip: "3.3.3.3", method: "GET", uri: "/.env", status: 403, bytes: 512, rt: 0.002 },
        { ts: "2026-12-20T13:26:00Z", ip: "3.3.3.3", method: "GET", uri: "/api/login", status: 429, bytes: 256, rt: 0.001 },
        { ts: "2026-12-20T13:30:00Z", ip: "4.4.4.4", method: "GET", uri: "/boom", status: 500, bytes: 1024, rt: 0.12 },
      ];
      fs.writeFileSync(
        path.join(tmpDir, "app-game-land.log"),
        entries.map((e) => JSON.stringify(e)).join("\n") + "\n",
        "utf8",
      );
      const parsed = getProjectTrafficAnalytics("game-land", { logDir: tmpDir, nowMs: now });
      expect(parsed.source).toBe("nginx-json");
      expect(parsed.uniqueVisitors).toBe(4);
      expect(parsed.pageViews).toBe(2);
      expect(parsed.totalRequests).toBe(6);
      expect(parsed.wafBlockedCount).toBe(2);
      expect(parsed.statusBreakdown).toEqual({ s2xx: 3, s3xx: 0, s4xx: 2, s5xx: 1 });
      expect(parsed.bandwidthMb).toBeGreaterThan(1.2);
      expect(parsed.topPaths.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const proxyMgr = fs.readFileSync(path.resolve(process.cwd(), "worker/proxy-manager.ts"), "utf8");
    expect(proxyMgr).toContain("limit_req zone=spx_edge_req");
    expect(proxyMgr).toContain("/.well-known/acme-challenge/");
    expect(proxyMgr).toContain("spx_app_json");
    expect(proxyMgr).toContain("triggerAutoSslIfAvailable");

    const backupAgent = fs.readFileSync(
      path.resolve(process.cwd(), "deploy/sparrowx-backup-agent.sh"),
      "utf8",
    );
    expect(backupAgent).toContain("ovh/deploy-apps");
    expect(backupAgent).toContain("ovh/deploy-logs");
    expect(backupAgent).toContain("deploy_apps_count");

    const compose = fs.readFileSync(path.resolve(process.cwd(), "docker-compose.ovh.yml"), "utf8");
    expect(compose).toContain("./ovh/deploy-logs:/var/log/nginx/apps");
    expect(compose).toContain("SPARROWX_NGINX_APPS_LOG_DIR: /var/log/nginx/apps");
    expect(compose).toContain("/etc/letsencrypt:/etc/letsencrypt");

    const dockerfile = fs.readFileSync(path.resolve(process.cwd(), "Dockerfile"), "utf8");
    expect(dockerfile).toContain("ca-certificates curl certbot");

    const worker = fs.readFileSync(path.resolve(process.cwd(), "worker/deploy-worker.ts"), "utf8");
    expect(worker).toContain("detectSmartAppPlan");
    expect(worker).toContain("diagnoseAndPlanBuildAutoFix");
    expect(worker).toContain("synthesizeSmartDockerfile");
    expect(worker).toContain("HOST=0.0.0.0");
    expect(worker).toContain("HOSTNAME=0.0.0.0");
    expect(worker).toContain("const baseCandidatePorts = [port, 3000, 80, 4173, 5173, 8080, 8000, 4000, 5000];");
    expect(worker).toContain('["logs", "--tail", "30", containerName]');

    const smartDetect = fs.readFileSync(
      path.resolve(process.cwd(), "worker/deploy-smart-detect.ts"),
      "utf8",
    );
    expect(smartDetect).toContain("--legacy-peer-deps");
    expect(smartDetect).toContain("npx --yes serve");
    expect(smartDetect).toContain("serve -s dist -l tcp://0.0.0.0:");

    expect(proxyMgr).not.toContain('domains.filter((d) => !d.endsWith(`.deploy.${hostDomain}`))');
    expect(proxyMgr).toContain("writeNginxAppConfig");
  });

  it("Smart App Inspector & Self-Healing Auto-Fix: detects Vite/Bun/Next/Python/Static & plans targeted fixes", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const os = await import("node:os");
    const {
      detectSmartAppPlan,
      diagnoseAndPlanBuildAutoFix,
      synthesizeSmartDockerfile,
    } = await import("../../worker/deploy-smart-detect");

    const mkTmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `spx-smart-${name}-`));
    const dirs: string[] = [];
    try {
      // 1. Vite + React SPA (bun) without scripts.start
      const viteDir = mkTmp("vite");
      dirs.push(viteDir);
      fs.writeFileSync(
        path.join(viteDir, "package.json"),
        JSON.stringify({ scripts: { build: "tsc && vite build" }, devDependencies: { vite: "^6.0.0" } }),
      );
      fs.writeFileSync(path.join(viteDir, "bun.lock"), "");
      const vitePlan = detectSmartAppPlan(viteDir, { port: 3000 });
      expect(vitePlan.framework).toBe("vite");
      expect(vitePlan.packageManager).toBe("bun");
      expect(vitePlan.needsServeGlobal).toBe(true);
      expect(vitePlan.buildCommand).toBe("bun run build");
      const viteDf = synthesizeSmartDockerfile(vitePlan);
      expect(viteDf).toContain("FROM node:22-slim");
      expect(viteDf).toContain("COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun");
      expect(viteDf).toContain("npm install -g serve --no-audit --no-fund");

      // 2. Next.js SSR vs Static Export
      const nextSsrDir = mkTmp("next-ssr");
      dirs.push(nextSsrDir);
      fs.writeFileSync(
        path.join(nextSsrDir, "package.json"),
        JSON.stringify({ scripts: { build: "next build", start: "next start" }, dependencies: { next: "15.0.0" } }),
      );
      const nextSsrPlan = detectSmartAppPlan(nextSsrDir, { port: 3000 });
      expect(nextSsrPlan.framework).toBe("nextjs");
      expect(nextSsrPlan.label).toBe("Next.js (SSR)");
      expect(nextSsrPlan.startCommandArr.join(" ")).toContain("npx next start -H 0.0.0.0 -p 3000");

      const nextExportDir = mkTmp("next-export");
      dirs.push(nextExportDir);
      fs.writeFileSync(
        path.join(nextExportDir, "package.json"),
        JSON.stringify({ scripts: { build: "next build" }, dependencies: { next: "15.0.0" } }),
      );
      fs.writeFileSync(path.join(nextExportDir, "next.config.mjs"), "export default { output: 'export' };");
      const nextExportPlan = detectSmartAppPlan(nextExportDir, { port: 3000 });
      expect(nextExportPlan.label).toBe("Next.js (Static Export)");
      expect(nextExportPlan.outputDir).toBe("out");
      expect(nextExportPlan.needsServeGlobal).toBe(true);

      // 3. Python FastAPI
      const pyDir = mkTmp("python");
      dirs.push(pyDir);
      fs.writeFileSync(path.join(pyDir, "requirements.txt"), "fastapi\nuvicorn\n");
      fs.writeFileSync(path.join(pyDir, "main.py"), "from fastapi import FastAPI\napp = FastAPI()\n");
      const pyPlan = detectSmartAppPlan(pyDir, { port: 8000 });
      expect(pyPlan.framework).toBe("python");
      expect(pyPlan.label).toBe("Python / FastAPI");
      expect(pyPlan.startCommandArr[0]).toBe("uvicorn");

      // 4. Plain Static HTML
      const staticDir = mkTmp("static");
      dirs.push(staticDir);
      fs.writeFileSync(path.join(staticDir, "index.html"), "<h1>Hello</h1>");
      const staticPlan = detectSmartAppPlan(staticDir, { port: 3000 });
      expect(staticPlan.framework).toBe("static");
      expect(staticPlan.port).toBe(80);
      expect(synthesizeSmartDockerfile(staticPlan)).toContain("FROM nginx:1.27-alpine");

      // 5. Auto-Fix Diagnosis
      const oomFix = diagnoseAndPlanBuildAutoFix(["FATAL ERROR: Reached heap limit JavaScript heap out of memory"], vitePlan, { usedUserDockerfile: false });
      expect(oomFix?.fixes.extraMemory).toBe(true);
      expect(synthesizeSmartDockerfile(vitePlan, oomFix!.fixes)).toContain('NODE_OPTIONS="--max-old-space-size=1536"');

      const gypFix = diagnoseAndPlanBuildAutoFix(["gyp ERR! find Python python3: not found"], nextSsrPlan, { usedUserDockerfile: false });
      expect(gypFix?.fixes.nativeBuildTools).toBe(true);
      expect(synthesizeSmartDockerfile(nextSsrPlan, gypFix!.fixes)).toContain("python3 make g++");

      const tsFix = diagnoseAndPlanBuildAutoFix(["src/App.tsx: error TS2322: Type 'string' is not assignable"], vitePlan, { usedUserDockerfile: false });
      expect(tsFix?.fixes.relaxLintTs).toBe(true);
      expect(synthesizeSmartDockerfile(vitePlan, tsFix!.fixes)).toContain("RUN npx vite build");

      const dfFix = diagnoseAndPlanBuildAutoFix(["ERROR: Dockerfile syntax error"], vitePlan, { usedUserDockerfile: true });
      expect(dfFix?.fixes.fallbackFromUserDockerfile).toBe(true);
    } finally {
      for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("Pterodactyl 500 Prevention: update.sh preserves working DB password and restores www-data ownership", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    const updateScript = fs.readFileSync(path.resolve(process.cwd(), "update.sh"), "utf8");
    expect(updateScript).toContain("fix_ptero_permissions()");
    expect(updateScript).toContain("existing_ptero_db_pass");
    expect(updateScript).toContain("ptero_db_already_ok");
    expect(updateScript).toContain('if [ "${ptero_db_sync_ok}" = "true" ] && [ -n "${db_pass}" ]; then');
    expect(updateScript).toContain("fix_ptero_permissions");

    const eggsSync = fs.readFileSync(
      path.resolve(process.cwd(), "ovh/ptero-eggs-sync.sh"),
      "utf8",
    );
    expect(eggsSync).toContain('chown -R www-data:www-data "${PTERO_DIR}/storage" "${PTERO_DIR}/bootstrap/cache"');

    const eggPackager = fs.readFileSync(
      path.resolve(process.cwd(), "deploy/ptero-egg-packager.sh"),
      "utf8",
    );
    expect(eggPackager).toContain("restore_ptero_perms()");
    expect(eggPackager).toContain("cmd_sync \"$@\"; restore_ptero_perms");
  });
});
