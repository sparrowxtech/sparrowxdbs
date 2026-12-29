import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashSecretPassword, verifyPasswordMatch } from "@/services/auth/lib/password-digest";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";
import { hashPasswordScrypt, verifyPasswordScrypt } from "@/services/platform/server/crypto.server";
import {
  buildDiscordTelemetryPayload,
  resolveDiscordChannel,
  resolveDiscordWebhookUrl,
  sanitizeTelemetryFields,
} from "@/services/platform/server/discord-webhook.server";
import {
  clearEntitlementGrantsForTests,
  resolveEntitlementsForEmail,
  upsertEntitlementGrant,
} from "@/services/billing/server/entitlements.server";
import {
  buildDiscordSupportUrl,
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
} from "@/services/support/lib/whatsapp-support";
import { SupportChannelButtons } from "@/services/support/components/SupportChannelButtons";
import { invalidateEntitlementsCache, ServiceDemoGate } from "@/services/support/components/ServiceDemoGate";
import { getClientActiveSubscription } from "@/services/billing/lib/sparrowx-plans";

describe("SparrowX Security Hardening, Webhooks, Entitlements & Support Desk", () => {
  afterEach(() => {
    cleanup();
    invalidateEntitlementsCache();
    clearEntitlementGrantsForTests();
    vi.restoreAllMocks();
  });

  it("blocks pass-the-hash and legacy placeholder backdoors in password-digest", () => {
    const legacyHash = hashSecretPassword("MyStrongPass#2026");
    expect(verifyPasswordMatch("MyStrongPass#2026", legacyHash)).toBe(true);
    // Pass-the-Hash MUST fail
    expect(verifyPasswordMatch(legacyHash, legacyHash)).toBe(false);
    // Legacy placeholder backdoor MUST fail
    expect(verifyPasswordMatch("sparrowx", "spx_digest")).toBe(false);
    expect(verifyPasswordMatch("admin", "spx_digest$")).toBe(false);
    expect(verifyPasswordMatch("123456", "spx_digest$")).toBe(false);
    // Plaintext equality MUST fail
    expect(verifyPasswordMatch("plainpass", "plainpass")).toBe(false);
  });

  it("hashes and verifies passwords with per-password salted scrypt", () => {
    const h1 = hashPasswordScrypt("SovereignCloud#99");
    const h2 = hashPasswordScrypt("SovereignCloud#99");
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(verifyPasswordScrypt("SovereignCloud#99", h1)).toBe(true);
    expect(verifyPasswordScrypt("WrongPassword", h1)).toBe(false);
    expect(verifyPasswordScrypt(h1, h1)).toBe(false);
  });

  it("routes Discord telemetry cleanly between security and business channels and redacts secrets", () => {
    expect(resolveDiscordChannel("security")).toBe("security");
    expect(resolveDiscordChannel("emergency")).toBe("security");
    expect(resolveDiscordChannel("error")).toBe("security");
    expect(resolveDiscordChannel("system")).toBe("security");
    expect(resolveDiscordChannel("audit")).toBe("security");
    expect(resolveDiscordChannel("form")).toBe("business");
    expect(resolveDiscordChannel("account")).toBe("business");
    expect(resolveDiscordChannel("billing")).toBe("business");
    expect(resolveDiscordChannel("deploy")).toBe("deploy");

    const prevDeploy = process.env.SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL;
    const prevSec = process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL;
    const prevGen = process.env.SPARROWX_DISCORD_WEBHOOK_URL;
    try {
      const deployHook = "https://discord.com/api/webhooks/111111111111111111/deploy_test_token";
      const secHook = "https://discord.com/api/webhooks/222222222222222222/security_test_token";
      const genHook = "https://discord.com/api/webhooks/333333333333333333/general_test_token";

      process.env.SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL = deployHook;
      process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL = secHook;
      process.env.SPARROWX_DISCORD_WEBHOOK_URL = genHook;
      expect(resolveDiscordWebhookUrl("deploy")).toBe(deployHook);

      delete process.env.SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL;
      expect(resolveDiscordWebhookUrl("deploy")).toBe(secHook);

      delete process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL;
      expect(resolveDiscordWebhookUrl("deploy")).toBe(genHook);
    } finally {
      if (prevDeploy !== undefined) process.env.SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL = prevDeploy;
      else delete process.env.SPARROWX_DISCORD_DEPLOY_WEBHOOK_URL;
      if (prevSec !== undefined) process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL = prevSec;
      else delete process.env.SPARROWX_DISCORD_SECURITY_WEBHOOK_URL;
      if (prevGen !== undefined) process.env.SPARROWX_DISCORD_WEBHOOK_URL = prevGen;
      else delete process.env.SPARROWX_DISCORD_WEBHOOK_URL;
    }

    const deployBody = buildDiscordTelemetryPayload({
      category: "deploy",
      title: "VPS Deployed — test-node",
      service: "SparrowX Cloud Infra",
    });
    expect(deployBody.username).toBe("SparrowX Server Deployments");

    const safe = sanitizeTelemetryFields({
      Email: "user@example.com",
      api_key: "super-secret-value",
      password: "do-not-leak",
    });
    expect(safe.find((f) => f.name === "api_key")?.value).toBe("[REDACTED]");
    expect(safe.find((f) => f.name === "password")?.value).toBe("[REDACTED]");
    expect(safe.find((f) => f.name === "Email")?.value).toBe("user@example.com");
  });

  it("resolves server-side entitlements with admin bypass, grants, and explicit revoke precedence", async () => {
    const empty = await resolveEntitlementsForEmail("nobody@example.com");
    expect(empty.shield?.active).toBeFalsy();
    expect(empty.infra?.active).toBeFalsy();

    const admin = await resolveEntitlementsForEmail("admin@example.com", { isAdmin: true });
    expect(admin.shield?.active).toBe(true);
    expect(admin.deploy?.active).toBe(true);
    expect(admin.ai?.active).toBe(true);

    upsertEntitlementGrant({
      email: "demo-user@example.com",
      service: "shield",
      active: true,
      plan: "Demo Trial",
      grantedBy: "atchukriz@gmail.com",
    });
    const granted = await resolveEntitlementsForEmail("demo-user@example.com");
    expect(granted.shield?.active).toBe(true);
    expect(granted.infra?.active).toBeFalsy();

    upsertEntitlementGrant({
      email: "demo-user@example.com",
      service: "shield",
      active: false,
      grantedBy: "atchukriz@gmail.com",
    });
    const revoked = await resolveEntitlementsForEmail("demo-user@example.com");
    expect(revoked.shield?.active).toBe(false);
  });

  it("never auto-seeds a fake active paid subscription in localStorage", () => {
    window.localStorage.clear();
    const sub = getClientActiveSubscription("TNT-NEW");
    expect(sub.status).toBe("inactive");
    expect(sub.verifiedPayment).toBe(false);
  });

  it("renders Discord (https://discord.gg/JutnArETVD) and WhatsApp links in SupportChannelButtons", () => {
    expect(DISCORD_SUPPORT_URL).toBe("https://discord.gg/JutnArETVD");
    expect(buildDiscordSupportUrl()).toBe("https://discord.gg/JutnArETVD");
    expect(buildWhatsAppSupportUrl("Hello")).toContain("https://wa.me/919025056678");

    render(<SupportChannelButtons whatsappMessage="Demo request" />);
    const links = screen.getAllByRole("link");
    expect(links.some((a) => a.getAttribute("href") === "https://discord.gg/JutnArETVD")).toBe(
      !IAAS_ONLY_REVIEW_MODE,
    );
    expect(links.some((a) => (a.getAttribute("href") || "").startsWith("https://wa.me/919025056678"))).toBe(
      true,
    );
  });

  it("ServiceDemoGate shows Sign In when 401, Demo Contact card when unsubscribed, and unlocks for admin", async () => {
    // 1. Unauthenticated -> Sign-In gate
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ authenticated: false }), { status: 401 })),
    );
    render(
      <ServiceDemoGate service="shield" serviceName="SparrowX Shield">
        <div>SECRET_DASHBOARD</div>
      </ServiceDemoGate>,
    );
    await waitFor(() => expect(screen.getByTestId("service-signin-gate")).toBeDefined());
    expect(screen.queryByText("SECRET_DASHBOARD")).toBeNull();
    cleanup();
    invalidateEntitlementsCache();

    // 2. Authenticated without subscription -> Contact Us for Demo with Discord + WhatsApp
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            authenticated: true,
            isAdmin: false,
            email: "newuser@example.com",
            services: {},
          }),
          { status: 200 },
        ),
      ),
    );
    render(
      <ServiceDemoGate service="shield" serviceName="SparrowX Shield">
        <div>SECRET_DASHBOARD</div>
      </ServiceDemoGate>,
    );
    await waitFor(() => expect(screen.getByTestId("service-demo-gate")).toBeDefined());
    expect(screen.getByText(/Contact us for a SparrowX Shield demo/i)).toBeDefined();
    expect(screen.queryByText("SECRET_DASHBOARD")).toBeNull();
    const gateLinks = screen.getAllByRole("link");
    expect(gateLinks.some((a) => a.getAttribute("href") === "https://discord.gg/JutnArETVD")).toBe(
      !IAAS_ONLY_REVIEW_MODE,
    );
    expect(gateLinks.some((a) => (a.getAttribute("href") || "").startsWith("https://wa.me/919025056678"))).toBe(
      true,
    );
    cleanup();
    invalidateEntitlementsCache();

    // 3. Admin -> bypasses gate cleanly
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            authenticated: true,
            isAdmin: true,
            email: "atchukris@gmail.com",
            services: { shield: { active: true, source: "admin" } },
          }),
          { status: 200 },
        ),
      ),
    );
    render(
      <ServiceDemoGate service="shield" serviceName="SparrowX Shield">
        <div>SECRET_DASHBOARD</div>
      </ServiceDemoGate>,
    );
    await waitFor(() => expect(screen.getByText("SECRET_DASHBOARD")).toBeDefined());
  });
});
