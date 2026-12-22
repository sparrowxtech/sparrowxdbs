import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createMasterSsoToken, MASTER_SSO_COOKIE_NAME } from "@/lib/server/master-sso.server";
import { extractClientIp } from "@/lib/server/db-auth.server";
import {
  clearInfraServerStoreForTests,
  provisionServerFromPaidOrder,
} from "@/lib/server/proxmox.server";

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

describe("Full-Platform Security Audit & Regression Guards", () => {
  it("A01: enforces admin-only RBAC on /api/ai/admin (401 unauth, 403 client, 200 admin)", async () => {
    const { Route: aiAdminRoute } = await import("@/routes/api/ai/admin");
    const getHandler = (aiAdminRoute.options.server as any)?.handlers?.GET;
    const postHandler = (aiAdminRoute.options.server as any)?.handlers?.POST;

    const unauthGet = await getHandler({
      request: new Request("https://ai.sparrowx.net/api/ai/admin", {
        headers: { "x-real-ip": "198.51.100.10" },
      }),
    });
    expect(unauthGet.status).toBe(401);

    const unauthPost = await postHandler({
      request: new Request("https://ai.sparrowx.net/api/ai/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "198.51.100.11" },
        body: JSON.stringify({ action: "suspend", instanceId: "inst-langflow-bom1" }),
      }),
    });
    expect(unauthPost.status).toBe(401);

    const clientCookie = await makeSsoCookie("regular@startup.in", "client");
    const clientGet = await getHandler({
      request: new Request("https://ai.sparrowx.net/api/ai/admin", {
        headers: { Cookie: clientCookie, "x-real-ip": "198.51.100.12" },
      }),
    });
    expect(clientGet.status).toBe(403);

    const adminCookie = await makeSsoCookie("founder@sparrowx.net", "admin");
    const adminGet = await getHandler({
      request: new Request("https://ai.sparrowx.net/api/ai/admin", {
        headers: { Cookie: adminCookie, "x-real-ip": "198.51.100.13" },
      }),
    });
    expect(adminGet.status).toBe(200);
  });

  it("A01: blocks unauthenticated access, header spoofing, and cross-tenant IDOR on /api/ai/instances", async () => {
    const { Route: aiInstRoute } = await import("@/routes/api/ai/instances");
    const getH = (aiInstRoute.options.server as any)?.handlers?.GET;
    const postH = (aiInstRoute.options.server as any)?.handlers?.POST;
    const patchH = (aiInstRoute.options.server as any)?.handlers?.PATCH;
    const delH = (aiInstRoute.options.server as any)?.handlers?.DELETE;

    // Even with spoofed x-sparrowx-user-email, unauthenticated callers MUST receive 401
    const unauthGet = await getH({
      request: new Request("https://ai.sparrowx.net/api/ai/instances?email=victim@sparrowx.net", {
        headers: { "x-sparrowx-user-email": "victim@sparrowx.net", "x-real-ip": "198.51.100.20" },
      }),
    });
    expect(unauthGet.status).toBe(401);

    const aliceCookie = await makeSsoCookie("alice@company.in", "client");
    const bobCookie = await makeSsoCookie("bob@rival.in", "client");

    const { clearEntitlementGrantsForTests, upsertEntitlementGrant } = await import(
      "@/lib/server/entitlements.server"
    );
    clearEntitlementGrantsForTests();

    // Unentitled caller MUST receive 402 Payment Required
    const unentitledCreate = await postH({
      request: new Request("https://ai.sparrowx.net/api/ai/instances", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: aliceCookie,
          "x-real-ip": "198.51.100.20",
        },
        body: JSON.stringify({
          name: "alice-unentitled-agent",
          subdomain: `alice-unent-${Date.now().toString(36).slice(-5)}`,
          sourceType: "template",
          templateId: "tpl-mcp-runtime",
          planId: "starter",
        }),
      }),
    });
    expect(unentitledCreate.status).toBe(402);

    upsertEntitlementGrant({
      email: "alice@company.in",
      service: "ai",
      active: true,
      plan: "starter",
      grantedBy: "vitest-suite",
    });

    const { creditUnifiedWalletCoins, resetDiskWalletForTests } = await import(
      "@/lib/server/sparrowx-wallet.server"
    );
    resetDiskWalletForTests();
    await creditUnifiedWalletCoins({
      email: "alice@company.in",
      coins: 5000,
      type: "bonus",
      description: "Test suite wallet credit",
      reference: "vitest:alice-ai-credit",
    });

    const createRes = await postH({
      request: new Request("https://ai.sparrowx.net/api/ai/instances", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: aliceCookie,
          // Attempt to spoof another owner header — must be ignored!
          "x-sparrowx-user-email": "bob@rival.in",
          "x-real-ip": "198.51.100.21",
        },
        body: JSON.stringify({
          name: "alice-private-agent",
          subdomain: `alice-sec-${Date.now().toString(36).slice(-5)}`,
          sourceType: "template",
          templateId: "tpl-mcp-runtime",
          planId: "starter",
          autoProvisionPgVector: false,
          webhookWafEnabled: true,
          kycPhoneVerified: true,
          envVars: [{ key: "TOP_SECRET_TOKEN", value: "spx_alice_secret_9999", isSecret: true }],
        }),
      }),
    });
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as { instance: { id: string; ownerEmail: string } };
    expect(createdJson.instance.ownerEmail).toBe("alice@company.in");

    upsertEntitlementGrant({
      email: "bob@rival.in",
      service: "ai",
      active: true,
      plan: "starter",
      grantedBy: "vitest-suite",
    });

    // Bob MUST NOT be able to reveal Alice's secret env var
    const bobReveal = await patchH({
      request: new Request("https://ai.sparrowx.net/api/ai/instances", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: bobCookie,
          "x-real-ip": "198.51.100.22",
        },
        body: JSON.stringify({
          action: "reveal_env",
          instanceId: createdJson.instance.id,
          key: "TOP_SECRET_TOKEN",
        }),
      }),
    });
    expect(bobReveal.status).toBe(403);

    // Bob MUST NOT be able to delete Alice's instance
    const bobDel = await delH({
      request: new Request(
        `https://ai.sparrowx.net/api/ai/instances?id=${encodeURIComponent(createdJson.instance.id)}`,
        {
          method: "DELETE",
          headers: { Cookie: bobCookie, "x-real-ip": "198.51.100.23" },
        },
      ),
    });
    expect(bobDel.status).toBe(403);

    // Bob's GET list MUST NOT contain Alice's instance
    const bobList = await getH({
      request: new Request("https://ai.sparrowx.net/api/ai/instances?email=alice@company.in", {
        headers: { Cookie: bobCookie, "x-real-ip": "198.51.100.24" },
      }),
    });
    expect(bobList.status).toBe(200);
    const bobJson = (await bobList.json()) as { instances: Array<{ id: string }> };
    expect(bobJson.instances.some((i) => i.id === createdJson.instance.id)).toBe(false);
  });

  it("A01: blocks horizontal IDOR across /api/infra/servers/* (list, action, console)", async () => {
    clearInfraServerStoreForTests();
    const srv = provisionServerFromPaidOrder({
      orderId: "SPX-TEST-OWNER-1",
      ownerEmail: "owner@company.in",
      planId: "vps-starter",
      planName: "VPS Starter",
      category: "vps",
      hostname: "owner-node.sparrowx.net",
      region: "Mumbai IN-1",
      os: "Ubuntu 24.04 LTS",
      monthlyPriceInr: 849,
    });

    const attackerCookie = await makeSsoCookie("attacker@other.in", "client");
    const { Route: listRoute } = await import("@/routes/api/infra/servers/index");
    const { Route: actionRoute } = await import("@/routes/api/infra/servers/action");
    const { Route: consoleRoute } = await import("@/routes/api/infra/servers/console");

    // Unentitled caller MUST be blocked with 402 before entering the Infra dashboard
    const unentitledListRes = await (listRoute.options.server as any).handlers.GET({
      request: new Request("https://infra.sparrowx.net/api/infra/servers", {
        headers: { Cookie: attackerCookie, "x-real-ip": "198.51.100.30" },
      }),
    });
    expect(unentitledListRes.status).toBe(402);

    const { upsertEntitlementGrant } = await import("@/lib/server/entitlements.server");
    upsertEntitlementGrant({
      email: "attacker@other.in",
      service: "infra",
      active: true,
      plan: "infra-starter",
      grantedBy: "vitest-suite",
    });

    const listRes = await (listRoute.options.server as any).handlers.GET({
      request: new Request("https://infra.sparrowx.net/api/infra/servers", {
        headers: { Cookie: attackerCookie, "x-real-ip": "198.51.100.30" },
      }),
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { servers: Array<{ id: string }> };
    expect(listJson.servers.some((s) => s.id === srv.id)).toBe(false);

    const actionRes = await (actionRoute.options.server as any).handlers.POST({
      request: new Request("https://infra.sparrowx.net/api/infra/servers/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: attackerCookie,
          "x-real-ip": "198.51.100.31",
        },
        body: JSON.stringify({ serverId: srv.id, action: "reset-password" }),
      }),
    });
    expect(actionRes.status).toBe(403);

    const consoleRes = await (consoleRoute.options.server as any).handlers.POST({
      request: new Request("https://infra.sparrowx.net/api/infra/servers/console", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: attackerCookie,
          "x-real-ip": "198.51.100.32",
        },
        body: JSON.stringify({ serverId: srv.id }),
      }),
    });
    expect(consoleRes.status).toBe(403);
    clearInfraServerStoreForTests();
  });

  it("A01/A10: requires auth on /api/shield/cloudflare-autoconfig and blocks private hosts on /api/shield/dns-verify", async () => {
    const { Route: cfRoute } = await import("@/routes/api/shield/cloudflare-autoconfig");
    const cfRes = await (cfRoute.options.server as any).handlers.POST({
      request: new Request("https://sec.sparrowx.net/api/shield/cloudflare-autoconfig", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "198.51.100.40" },
        body: JSON.stringify({ apiToken: "x".repeat(40), domain: "example.com" }),
      }),
    });
    expect(cfRes.status).toBe(401);

    const { Route: dnsRoute } = await import("@/routes/api/shield/dns-verify");
    for (const badHost of ["localhost", "127.0.0.1", "postgres.internal", "printer.local"]) {
      const res = await (dnsRoute.options.server as any).handlers.POST({
        request: new Request("https://sec.sparrowx.net/api/shield/dns-verify", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-real-ip": "198.51.100.41" },
          body: JSON.stringify({ domain: badHost }),
        }),
      });
      expect(res.status).toBe(400);
    }
  });

  it("A01/A04: blocks raw non-browser /api/telemetry/discord spam when Origin & Referer are absent", async () => {
    const { Route: discordRoute } = await import("@/routes/api/telemetry/discord");
    const postH = (discordRoute.options.server as any)?.handlers?.POST;

    const noOrigin = await postH({
      request: new Request("https://sparrowx.net/api/telemetry/discord", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "198.51.100.50" },
        body: JSON.stringify({ category: "audit", title: "curl spam attempt" }),
      }),
    });
    expect(noOrigin.status).toBe(403);

    const evilOrigin = await postH({
      request: new Request("https://sparrowx.net/api/telemetry/discord", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil-attacker.example",
          "x-real-ip": "198.51.100.51",
        },
        body: JSON.stringify({ category: "audit", title: "cross-origin spam" }),
      }),
    });
    expect(evilOrigin.status).toBe(403);
  });

  it("A01: restricts /api/deploy/internal/ask to internal/loopback callers only", async () => {
    const { Route: askRoute } = await import("@/routes/api/deploy/internal.ask");
    const getH = (askRoute.options.server as any)?.handlers?.GET;

    const externalRes = await getH({
      request: new Request("https://deploy.sparrowx.net/api/deploy/internal/ask?domain=deploy.sparrowx.net", {
        headers: { "x-real-ip": "203.0.113.55" },
      }),
    });
    expect(externalRes.status).toBe(403);

    const internalRes = await getH({
      request: new Request("http://127.0.0.1:3000/api/deploy/internal/ask?domain=deploy.sparrowx.net", {
        headers: { "x-real-ip": "127.0.0.1" },
      }),
    });
    expect(internalRes.status).toBe(200);
  });

  it("A07: prevents CF-Connecting-IP rate-limit spoofing when behind direct Nginx", () => {
    const prev = process.env.SPARROWX_TRUST_CLOUDFLARE;
    delete process.env.SPARROWX_TRUST_CLOUDFLARE;
    try {
      const req = new Request("https://sparrowx.net/api/auth/master-sso", {
        headers: {
          "cf-connecting-ip": "1.2.3.4",
          "x-real-ip": "203.0.113.99",
        },
      });
      expect(extractClientIp(req)).toBe("203.0.113.99");
    } finally {
      if (prev !== undefined) process.env.SPARROWX_TRUST_CLOUDFLARE = prev;
    }
  });

  it("A02/A05: enforces zero hardcoded secrets, zero wildcard CORS, and zero world-open 3306 across infra files", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    // 1. No hardcoded Discord webhook secret in maintenance script
    expect(read("ovh/optimize-and-maintain.sh")).not.toContain("https://discord.com/api/webhooks/");

    // 2. Cryptographic Master SSO & JWT verification in node-server.mjs (no regex/length bypass)
    const nodeSrv = read("ovh/node-server.mjs");
    expect(nodeSrv).toContain("function verifyMasterSsoCookie(");
    expect(nodeSrv).toContain("function verifyHs256Jwt(");
    expect(nodeSrv).not.toContain("function hasMasterSsoCookie(");
    expect(nodeSrv).not.toContain("apiKey.length >= 64");

    // 3. Caddy admin API isolated from untrusted tenant network (no 0.0.0.0:2019)
    expect(read("deploy/Caddyfile.deploy")).not.toContain("0.0.0.0:2019");

    // 4. Zero hardcoded default passwords in Docker Compose & Drizzle config
    for (const file of [
      "docker-compose.ovh.yml",
      "docker-compose.yml",
      "docker-compose.sparrowx.yml",
      "docker-compose.standalone.yml",
      "drizzle.config.ts",
    ]) {
      const content = read(file);
      expect(content).not.toContain("sparrowx_ovh_secret_2026");
      expect(content).not.toContain("SparrowxMasterSecretPass2026!");
      expect(content).not.toContain("sparrowx_jwt_secret_key_32_characters_2026");
      expect(content).not.toContain("super-secret-jwt-token-with-at-least-32-characters-sparrowx");
    }

    // 5. Zero wildcard CORS "*" & zero public UFW 3306 in reverse proxy & deployment scripts
    for (const file of ["ovh/nginx.conf", "Caddyfile", "ovh/update.sh", "ovh/fix.sh", "setup.sh"]) {
      const content = read(file);
      expect(content).not.toContain('Access-Control-Allow-Origin "*"');
    }
    for (const file of ["ovh/update.sh", "ovh/fix.sh"]) {
      const content = read(file);
      expect(content).not.toMatch(/^\s*ufw allow 3306\/tcp/m);
    }

    // 6. Hard-scan regression guards: no unverified unified-cookie auth bypass in portal.server.ts,
    //    no hardcoded Redis/NetSec secrets, PostgREST v12 PGRST_DB_SCHEMAS, Dockerfile drizzle+worker, /shield-check route
    const portalSrv = read("src/lib/server/portal.server.ts");
    expect(portalSrv).not.toContain("UNIFIED_CLIENT_SESSION_COOKIE_NAME");

    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain("COPY --from=builder /app/drizzle ./drizzle");
    expect(dockerfile).toContain("AS worker");
    expect(read("docker-compose.prod.yml")).toContain("target: worker");

    for (const composeFile of ["docker-compose.standalone.yml", "docker-compose.sparrowx.yml"]) {
      const content = read(composeFile);
      expect(content).not.toContain("secret_redis_pass_123");
      expect(content).toContain("PGRST_DB_SCHEMAS:");
      expect(content).not.toContain("PGRST_DB_SCHEMA:");
    }

    expect(nodeSrv).toContain('"/shield-check"');

    const initSql = read("init-scripts/01-init-schema.sql");
    expect(initSql).toContain("CREATE TABLE IF NOT EXISTS public.clients");
    expect(initSql).toContain("CREATE TABLE IF NOT EXISTS public.sbs_users");
    expect(initSql).toContain("REVOKE ALL ON public.contact_inquiries FROM web_anon");

    for (const script of ["update.sh", "ovh/update.sh", "public/update.sh", "fix.sh", "ovh/fix.sh", "public/fix.sh", "deploy/doctor-fix.sh", "setup.sh"]) {
      const content = read(script);
      expect(content).not.toContain('pg_pass="${pg_pass:-sparrowx_ovh_secret_2026}"');
      expect(content).not.toContain("sparrowx_netsec_jwt_secret_2026_32c");
    }
  });

  it("self-heals missing Docker iptables chains (DOCKER / DOCKER-FORWARD) across fix, update, and setup scripts", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
    const opsLib = read("deploy/sparrowx-ops-lib.sh");
    expect(opsLib).toContain("ensure_docker_iptables_healthy()");
    expect(opsLib).toContain("DOCKER-FORWARD");
    expect(opsLib).toContain("iptables -w -t filter -nL DOCKER");
    expect(opsLib).toContain("systemctl restart docker");

    const fixCopies = ["fix.sh", "deploy/doctor-fix.sh", "public/fix.sh", "ovh/fix.sh"];
    const updateCopies = ["update.sh", "public/update.sh", "ovh/update.sh"];
    const setupCopies = ["setup.sh", "public/setup.sh"];

    for (const file of [...fixCopies, ...updateCopies, ...setupCopies]) {
      expect(read(file)).toContain("ensure_docker_iptables_healthy");
    }

    for (const group of [fixCopies, updateCopies, setupCopies]) {
      const [first, ...rest] = group;
      if (!first) continue;
      const canonical = read(first);
      for (const mirror of rest) {
        expect(read(mirror)).toBe(canonical);
      }
    }
  });

  it("keeps the updater Proxmox probe TLS-verified and sends secret-free Discord inspector reports", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
    const copies = ["update.sh", "public/update.sh", "ovh/update.sh"];
    const canonical = read(copies[0]!);

    for (const file of copies) expect(read(file)).toBe(canonical);
    expect(canonical).toContain("rejectUnauthorized: false");
    expect(canonical).toContain("Do not hand the socket to HTTPS (and therefore do not send the token)");
    expect(canonical).toContain("callback(null, socket)");
    expect(canonical).toContain("PROXMOX_TLS_FINGERPRINT");
    expect(canonical).toContain('target.protocol !== \'https:\'');
    expect(canonical).not.toMatch(/curl\s+-sk[^\n]*Authorization:\s*PVEAPIToken/);
    expect(canonical).toContain("update-inspector-latest.md");
    expect(canonical).toContain('"allowed_mentions": {"parse": []}');
    expect(canonical).toContain("parsed.hostname not in {\"discord.com\"");
    expect(canonical).toContain("Do not print urllib's exception");
    expect(canonical).toContain('inspector_finding "BLOCKER" "Proxmox API returned HTTP ${_UPD_PVE_HTTP}');
  });

  it("preserves /etc/sparrowx/app.env during routine updater runs", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
    for (const file of ["update.sh", "public/update.sh", "ovh/update.sh"]) {
      const script = read(file);
      expect(script).toContain('load_env_file "/etc/sparrowx/app.env"');
      expect(script).not.toContain('upsert_env_kv_file "/etc/sparrowx/app.env"');
      expect(script).not.toMatch(/sed\s+-i[^\n]*\/etc\/sparrowx\/app\.env/);
      expect(script).toContain("Preserving operator-managed POSTGRES_PASSWORD");
    }
  });

  it("includes standalone OVH & Proxmox PVE WireGuard internet-access scripts wired into fix.sh and update.sh", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    const ovhSetup = read("scripts/ovh-proxmox-setup.sh");
    expect(ovhSetup).toContain("ensure_docker_iptables_healthy");
    expect(ovhSetup).toContain("DNAT --to-destination");
    expect(ovhSetup).toContain("MASQUERADE");
    expect(ovhSetup).toContain("/root/pve-wireguard-setup.sh");
    expect(ovhSetup).toContain("PARSED_TOKEN_ID");
    expect(ovhSetup).toContain("PARSED_TOKEN_SECRET");
    expect(ovhSetup).toContain("PARSED_TLS_FP");
    expect(ovhSetup).toContain("--force-recreate sparrowx");
    expect(ovhSetup).toContain("wireguard-tools");
    expect(ovhSetup).toContain("modprobe wireguard");
    expect(ovhSetup).toContain("ip link show wg0");
    expect(ovhSetup).toContain('NON_INTERACTIVE="true"');

    const pveSetup = read("scripts/pve-wireguard-setup.sh");
    expect(pveSetup).toContain('NON_INTERACTIVE="${NON_INTERACTIVE:-false}"');
    expect(pveSetup).toContain("wireguard-tools");
    expect(pveSetup).toContain("PersistentKeepalive = 25");
    expect(pveSetup).toContain("vmbr1");
    expect(pveSetup).toContain("pveum user token add");
    expect(pveSetup).toContain("-i wg0 -p tcp --dport 8006 -j ACCEPT");

    for (const file of [
      "scripts/ovh-proxmox-setup.sh",
      "scripts/ovh-tunnel-ip.sh",
      "scripts/sparrowx-coins.sh",
      "fix.sh",
    ]) {
      expect(read(file)).not.toContain("source <(");
    }

    expect(read("fix.sh")).toContain("scripts/ovh-proxmox-setup.sh");
    expect(read("update.sh")).toContain("scripts/ovh-proxmox-setup.sh");
  });

  it("wires 24/7 OVH and Proxmox WireGuard + web self-heal daemons without strict rp_filter or XDP drops", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    const ovhHeal = read("scripts/ovh-wg-heal.sh");
    expect(ovhHeal).toContain("sparrowx-wg-heal.timer");
    expect(ovhHeal).toContain("99-sparrowx-zz-wireguard.conf");
    expect(ovhHeal).toContain("heal_wireguard_layer");
    expect(ovhHeal).toContain("heal_docker_and_websites");
    expect(ovhHeal).not.toContain("source <(");

    const pveHeal = read("scripts/pve-wg-heal.sh");
    expect(pveHeal).toContain("sparrowx-pve-wg-heal.timer");
    expect(pveHeal).toContain("heal_pve_services");
    expect(pveHeal).toContain("heal_pve_wireguard");
    expect(pveHeal).toContain("clientvps");
    expect(pveHeal).not.toContain("source <(");

    const pveSetup = read("scripts/pve-wireguard-setup.sh");
    expect(pveSetup).toContain("sparrowx-pve-wg-heal.timer");
    expect(pveSetup).toContain("sparrowx-pve-wg-heal.sh");
    expect(pveSetup).toContain("pveproxy");

    for (const file of [
      "scripts/ovh-proxmox-setup.sh",
      "update.sh",
      "fix.sh",
      "ovh/optimize-and-maintain.sh",
    ]) {
      expect(read(file)).toContain("ovh-wg-heal.sh");
    }

    for (const file of ["update.sh", "fix.sh", "deploy/ddos-setup.sh"]) {
      expect(read(file)).not.toContain("net.ipv4.conf.all.rp_filter = 1");
      expect(read(file)).not.toContain("net.ipv4.conf.default.rp_filter = 1");
    }

    expect(read("deploy/xdp/sparrowx_xdp_ddos.c")).toContain("51820");
    expect(read("deploy/ddos-setup.sh")).toContain("51820");
  });

  it("includes 24/7 sparrowx-keeper watchdog with external HTTPS/Proxmox/Ptero checks and secret-free Discord webhook handling", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    const keeper = read("scripts/sparrowx-keeper.sh");
    expect(keeper).toContain("sparrowx-keeper.timer");
    expect(keeper).toContain("SPARROWX_KEEPER_DISCORD_WEBHOOK");
    expect(keeper).toContain("heal_docker_and_external_web");
    expect(keeper).toContain("heal_ptero_and_host_services");
    expect(keeper).toContain("heal_wireguard_and_proxmox");
    expect(keeper).toContain("probe_all_websites_and_dashboards");
    expect(keeper).not.toMatch(/https:\/\/discord\.com\/api\/webhooks\//);
    expect(keeper).not.toContain("source <(");

    expect(read("update.sh")).toContain("sparrowx-keeper.sh");
    expect(read("fix.sh")).toContain("sparrowx-keeper.sh");
  });

  it("includes 24/7 OVH additional IP auto-detector and pool sync daemon wired into keeper, update.sh, and fix.sh", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    const ipAuto = read("scripts/ovh-ip-auto.sh");
    expect(ipAuto).toContain("sparrowx-ip-auto.service");
    expect(ipAuto).toContain("infra_ip_pool");
    expect(ipAuto).toContain("bind_1to1_nat");
    expect(ipAuto).toContain("drain_awaiting_vps_orders");
    expect(ipAuto).toContain("fetch_ovh_api_ips");
    expect(ipAuto).not.toMatch(/https:\/\/discord\.com\/api\/webhooks\//);
    expect(ipAuto).not.toContain("source <(");

    expect(read("scripts/sparrowx-keeper.sh")).toContain("sparrowx-ip-auto");
    expect(read("update.sh")).toContain("ovh-ip-auto.sh");
    expect(read("fix.sh")).toContain("ovh-ip-auto.sh");
  });

  it("skips WireGuard installation in fix.sh, ovh-proxmox-setup.sh, and pve-wireguard-setup.sh when wg0 is already healthy", () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

    const fixSh = read("fix.sh");
    expect(fixSh).toContain("--force-wg");
    expect(fixSh).toContain("skipping WireGuard installation");

    const ovhSetup = read("scripts/ovh-proxmox-setup.sh");
    expect(ovhSetup).toContain("FORCE_RECONFIG");
    expect(ovhSetup).toContain("skipping WireGuard installation");

    const pveSetup = read("scripts/pve-wireguard-setup.sh");
    expect(pveSetup).toContain("FORCE_RECONFIG");
    expect(pveSetup).toContain("skipping WireGuard installation");
  });
});
