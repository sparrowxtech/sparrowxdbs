import { beforeEach, describe, expect, it } from "vitest";
import {
  CreateInstanceInputSchema,
  detectRuntimeFromRepo,
  parseBulkDotEnv,
} from "@/lib/ai/contracts";
import {
  buildProvisioningEnforcementSpec,
  createAiInstance,
  decryptEnvSecret,
  deleteAiInstance,
  encryptEnvSecret,
  generateCaddyInstanceConfig,
  generateNginxInstanceConfig,
  getFounderAdminTelemetry,
  InsufficientCoinsError,
  listAiWorkspaceState,
  performAiInstanceAction,
  processAiBillingWebhookEvent,
  resetAiStoreForTests,
} from "@/lib/server/ai-hosting.server";
import {
  creditUnifiedWalletCoins,
  getUnifiedWalletForEmail,
  resetDiskWalletForTests,
} from "@/lib/server/sparrowx-wallet.server";

describe("SparrowX AI Hosting Control Plane (ai.sparrowx.net)", () => {
  beforeEach(() => {
    resetAiStoreForTests();
    resetDiskWalletForTests();
  });

  it("starts completely empty with zero fake seeded instances, invoices, or wallet balances", async () => {
    const userState = await listAiWorkspaceState("newuser@startup.in", { isAdmin: false });
    expect(userState.instances).toEqual([]);
    expect(userState.invoices).toEqual([]);
    expect(userState.auditLogs).toEqual([]);
    expect(userState.walletBalanceInr).toBe(0);

    const adminState = await listAiWorkspaceState(undefined, { isAdmin: true });
    expect(adminState.instances).toEqual([]);
    expect(adminState.invoices).toEqual([]);
    expect(adminState.walletBalanceInr).toBe(0);
  });

  it("encrypts and decrypts tenant env secrets with AES-256-GCM and rejects tampering", () => {
    const plain = "AIzaSy-Production-Mumbai-Secret-9921";
    const blob = encryptEnvSecret(plain);

    expect(blob.ciphertextHex).not.toContain("Mumbai");
    expect(blob.ivHex).toHaveLength(24);
    expect(blob.authTagHex).toHaveLength(32);
    expect(decryptEnvSecret(blob)).toBe(plain);

    expect(() =>
      decryptEnvSecret({
        ...blob,
        authTagHex: "00".repeat(16),
      }),
    ).toThrow();
  });

  it("parses bulk .env blocks and auto-detects runtimes from GitHub repo URLs", () => {
    const parsed = parseBulkDotEnv(`
      # comment line
      export GEMINI_API_KEY="AIza123"
      WHATSAPP_TOKEN='EAAG999'
      INVALID-KEY=nope
      EXECUTIONS_DATA_PRUNE=true
    `);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual({ key: "GEMINI_API_KEY", value: "AIza123", isSecret: true });
    expect(parsed[1]).toEqual({ key: "WHATSAPP_TOKEN", value: "EAAG999", isSecret: true });

    expect(detectRuntimeFromRepo("https://github.com/org/my-langgraph-rag")).toBe("python");
    expect(detectRuntimeFromRepo("https://github.com/org/mcp-tools-server")).toBe("node");
    expect(detectRuntimeFromRepo("https://github.com/org/langflow-docker")).toBe("docker");
  });

  it("generates Nginx & Caddy configs with WebSocket Upgrade headers and WAF controls", () => {
    const nginx = generateNginxInstanceConfig({
      hostname: "rag-bot.ai.sparrowx.net",
      internalIp: "spx-ai-rag-bot",
      internalPort: 7860,
      portMbps: 200,
      webhookWafEnabled: true,
    });
    expect(nginx).toContain("listen 443 ssl http2;");
    expect(nginx).toContain("proxy_set_header Upgrade $http_upgrade;");
    expect(nginx).toContain('proxy_set_header Connection "upgrade";');
    expect(nginx).toContain('X-SparrowX-WAF "active-l7-mumbai"');
    expect(nginx).toContain("limit_rate 25000k;");

    const caddy = generateCaddyInstanceConfig({
      hostname: "rag-bot.ai.sparrowx.net",
      internalIp: "spx-ai-rag-bot",
      internalPort: 7860,
      webhookWafEnabled: true,
    });
    expect(caddy).toContain("reverse_proxy spx-ai-rag-bot:7860");
    expect(caddy).toContain("flush_interval -1");
  });

  it("enforces real SparrowX Coins billing, creates real GST invoice, persists secrets, and deletes cleanly", async () => {
    const owner = "founder@startup.in";
    const parsed = CreateInstanceInputSchema.parse({
      name: "kerala-flowise-agent",
      subdomain: `kerala-flow-${Date.now().toString(36).slice(-4)}`,
      sourceType: "template",
      templateId: "tpl-mcp-runtime",
      planId: "growth",
      autoProvisionPgVector: true,
      webhookWafEnabled: true,
      kycPhoneVerified: false,
      envVars: [{ key: "MCP_AUTH_TOKEN", value: "spx_live_secret_4412", isSecret: true }],
    });

    // Must fail with InsufficientCoinsError when user has 0 Coins
    await expect(createAiInstance(parsed, owner)).rejects.toBeInstanceOf(InsufficientCoinsError);

    // Credit 2,000 Coins and deploy Growth plan (1,499 Coins)
    await creditUnifiedWalletCoins({
      email: owner,
      coins: 2000,
      type: "topup",
      description: "Test UPI topup",
      reference: "upi_ref_ai_test_1",
    });

    const { instance: created, walletBalanceInr } = await createAiInstance(parsed, owner);
    expect(created.status).toBe("queued");
    expect(created.billingSource).toBe("coins");
    expect(created.metrics).toEqual([]);
    expect(created.snapshots).toEqual([]);
    expect(walletBalanceInr).toBe(501);

    const walletAfter = await getUnifiedWalletForEmail(owner);
    expect(walletAfter.coins).toBe(501);

    const wsState = await listAiWorkspaceState(owner, { isAdmin: false });
    expect(wsState.instances).toHaveLength(1);
    expect(wsState.invoices).toHaveLength(1);
    expect(wsState.invoices[0]?.method).toBe("SparrowX Coins");
    expect(wsState.invoices[0]?.subtotalInr).toBe(1499);

    // Reveals real AES-256-GCM secret from persistent store
    const revealed = await performAiInstanceAction(
      {
        action: "reveal_env",
        instanceId: created.id,
        key: "MCP_AUTH_TOKEN",
      },
      owner,
    );
    expect(revealed.revealedSecret?.value).toBe("spx_live_secret_4412");

    // Attaches custom domain cleanly while blocking reserved sparrowx.net domains
    await expect(
      performAiInstanceAction(
        { action: "add_domain", instanceId: created.id, hostname: "admin.sparrowx.net" },
        owner,
      ),
    ).rejects.toThrow("Forbidden:");

    const withDomain = await performAiInstanceAction(
      { action: "add_domain", instanceId: created.id, hostname: "agent.startup.in" },
      owner,
    );
    expect(withDomain.instance.domains.some((d) => d.hostname === "agent.startup.in")).toBe(true);

    // Terminal action must be honest about disabled shell execution (no fake stdout)
    const term = await performAiInstanceAction(
      { action: "terminal_exec", instanceId: created.id, command: "uname -a" },
      owner,
    );
    expect(term.terminalOutput).toContain("disabled in the web console");

    // Delete cleanly
    const deleted = await deleteAiInstance(created.id, owner);
    expect(deleted).toBe(true);
    const afterDelete = await listAiWorkspaceState(owner, { isAdmin: false });
    expect(afterDelete.instances).toEqual([]);

    const enforcement = buildProvisioningEnforcementSpec({
      containerName: "spx-test",
      image: "langflowai/langflow:latest",
      vcpu: 4,
      ramGb: 8,
      pidsLimit: 512,
      portMbps: 200,
      vmid: 3150,
    });
    expect(enforcement.dockerArgs).toContain("--security-opt=no-new-privileges:true");
    expect(enforcement.dockerArgs).toContain("EXECUTIONS_DATA_PRUNE=true");
  });

  it("handles billing webhooks idempotently and returns honest founder telemetry with zero fake alerts", async () => {
    const owner = "paid@startup.in";
    await creditUnifiedWalletCoins({
      email: owner,
      coins: 1000,
      type: "topup",
      description: "Test topup",
      reference: "upi_ref_webhook_1",
    });
    const parsed = CreateInstanceInputSchema.parse({
      name: "webhook-agent",
      subdomain: "webhook-agent",
      templateId: "tpl-langflow",
      planId: "starter",
    });
    const { instance } = await createAiInstance(parsed, owner);

    const halt = processAiBillingWebhookEvent({
      eventId: "evt_halted_unique_1",
      eventType: "subscription.halted",
      workspaceId: instance.workspaceId,
    });
    expect(halt.applied).toBe(true);
    expect(halt.action).toBe("paused_after_grace");

    const dup = processAiBillingWebhookEvent({
      eventId: "evt_halted_unique_1",
      eventType: "subscription.halted",
      workspaceId: instance.workspaceId,
    });
    expect(dup.applied).toBe(false);

    const reactivate = processAiBillingWebhookEvent({
      eventId: "evt_charged_unique_2",
      eventType: "subscription.charged",
      workspaceId: instance.workspaceId,
      amountInr: 799,
    });
    expect(reactivate.applied).toBe(true);
    expect(reactivate.action).toBe("activated");

    const admin = getFounderAdminTelemetry();
    expect(admin.abuseAlerts).toEqual([]);
    expect(admin.ovhGateway.monthlyUsedTb).toBe(0);
    expect(admin.ipAllocations.some((row) => row.ip === instance.internalIp)).toBe(true);
  });
});
