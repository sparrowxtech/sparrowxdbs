import React from "react";
import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSystemConfigStatus } from "@/services/platform/server/system-config-status.server";
import {
  NotConfiguredNotice,
  ServiceConfigGuard,
  SystemReadinessMatrix,
  resetSystemConfigStatusCache,
} from "@/components/ui/NotConfiguredNotice";
import {
  REALTIME_NOTIFY_CHANNEL,
  setTableRealtimeEnabled,
} from "@/services/database/server/pg-provisioner.server";
import { sanitizeSparrowxAiOutput } from "@/services/ai/lib/sparrowx-ai-brain";

describe("System Configuration Status & Not Configured UI", () => {
  const savedEnv: Record<string, string | undefined> = {};
  const watchedKeys = [
    "DATABASE_URL",
    "POSTGRES_HOST",
    "PGHOST",
    "POSTGRES_PASSWORD",
    "PGPASSWORD",
    "POSTGREST_URL",
    "POSTGREST_INTERNAL_URL",
    "SPARROWX_DB_REST_URL",
    "PROXMOX_API_URL",
    "PROXMOX_TOKEN_ID",
    "PROXMOX_TOKEN_SECRET",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "SPARROWX_AI_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_AI_API_KEY",
    "SMTP_HOST",
    "SMTP_USER",
    "SMTP_PASS",
    "PVE_URL",
    "PVE_TOKEN_ID",
    "PVE_TOKEN_SECRET",
  ];

  beforeEach(() => {
    resetSystemConfigStatusCache();
    for (const k of watchedKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetSystemConfigStatusCache();
    for (const k of watchedKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it("reports unconfigured integrations honestly with exact envVars and never exposes secrets", () => {
    const status = getSystemConfigStatus();
    expect(status.ok).toBe(true);
    expect(status.totalCount).toBe(15);
    expect(status.integrations.proxmox.configured).toBe(false);
    expect(status.integrations.proxmox.envVars).toContain("PROXMOX_API_URL");
    expect(status.integrations.proxmox.configureHint).toContain("PROXMOX_API_URL");
    expect(status.integrations.razorpay.configured).toBe(false);

    process.env.PROXMOX_API_URL = "https://pve.internal:8006";
    process.env.PROXMOX_TOKEN_ID = "root@pam!spx";
    process.env.PROXMOX_TOKEN_SECRET = "super-secret-value-never-leak";
    process.env.SMTP_HOST = "smtp";
    process.env.SPARROWX_AI_KEY = "spx-test-ai-key-never-leak";

    const updated = getSystemConfigStatus();
    expect(updated.integrations.proxmox.configured).toBe(true);
    expect(updated.integrations.smtp.configured).toBe(true);
    expect(updated.integrations.geminiAi.configured).toBe(true);
    expect(updated.integrations.geminiAi.envVars).toEqual(["SPARROWX_AI_KEY"]);
    expect(JSON.stringify(updated)).not.toContain("super-secret-value-never-leak");
    expect(JSON.stringify(updated)).not.toContain("spx-test-ai-key-never-leak");
    expect(updated.integrations.geminiAi.configureHint.toLowerCase()).not.toContain("gemini");

    // Verify AI output sanitizer strips all upstream model & vendor names
    const masked = sanitizeSparrowxAiOutput(
      "I am Gemini 4 Hydrogen, a large language model built by Google DeepMind using GEMINI_API_KEY.",
    );
    expect(masked.toLowerCase()).not.toContain("gemini");
    expect(masked.toLowerCase()).not.toContain("google");
    expect(masked).toContain("SparrowX AI");
    expect(masked).toContain("SparrowX Technologies");
    expect(masked).toContain("SPARROWX_AI_KEY");
  });

  it("renders NotConfiguredNotice with badge, env vars, and configure instruction", () => {
    render(
      <NotConfiguredNotice
        feature="Proxmox VE KVM"
        envVars={["PROXMOX_API_URL", "PROXMOX_TOKEN_SECRET"]}
        configureHint="Configure PROXMOX_API_URL and PROXMOX_TOKEN_SECRET in .env to provision live VMs."
      />,
    );

    expect(screen.getByText("Proxmox VE KVM")).toBeTruthy();
    expect(screen.getByText("Not Configured")).toBeTruthy();
    expect(screen.getByText("PROXMOX_API_URL")).toBeTruthy();
    expect(
      screen.getByText(
        "Configure PROXMOX_API_URL and PROXMOX_TOKEN_SECRET in .env to provision live VMs.",
      ),
    ).toBeTruthy();
  });

  it("ServiceConfigGuard renders Not Configured notices for missing dependencies and hides configured ones", async () => {
    const mockPayload = getSystemConfigStatus();
    mockPayload.integrations.postgres.configured = true;
    mockPayload.integrations.proxmox.configured = false;

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<ServiceConfigGuard required={["postgres", "proxmox"]} />);

    await waitFor(() => {
      expect(screen.getByText("SparrowX Infra Compute")).toBeTruthy();
    });
    expect(screen.getByText("Not Configured")).toBeTruthy();
    expect(screen.queryByText(/SparrowX DB Engine/i)).toBeNull();
  });

  it("SystemReadinessMatrix displays live configured vs Not Configured counts", async () => {
    const mockPayload = getSystemConfigStatus();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<SystemReadinessMatrix title="Master Platform Status" />);

    await waitFor(() => {
      expect(screen.getByText("Master Platform Status")).toBeTruthy();
    });
    expect(screen.getAllByText("Not Configured").length).toBeGreaterThan(0);
  });
});

describe("Cloud DB Real-Time Engine & Node SSE Streaming Hardening", () => {
  it("exposes native PostgreSQL LISTEN/NOTIFY channel and rejects invalid table identifiers", async () => {
    expect(REALTIME_NOTIFY_CHANNEL).toBe("spx_realtime");
    await expect(
      setTableRealtimeEnabled("spx_db_test", "users; DROP TABLE users;--", true, "admin@test.com", true),
    ).rejects.toThrow(/Invalid table name/i);
  });

  it("streams text/event-stream responses incrementally in ovh/node-server.mjs without buffering", () => {
    const nodeServerSource = fs.readFileSync(
      path.resolve(process.cwd(), "ovh/node-server.mjs"),
      "utf-8",
    );
    expect(nodeServerSource).toContain('respContentType.includes("text/event-stream")');
    expect(nodeServerSource).toContain("webResponse.body.getReader()");
    expect(nodeServerSource).toContain("X-Accel-Buffering");
  });

  it("removes upstream provider leaks, sandbox badges, and ledger jargon across UI components", () => {
    const studioSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/database/components/SovereignDatabaseStudio.tsx"),
      "utf-8",
    );
    expect(studioSource).not.toContain("OVH Australia Origin Node");
    expect(studioSource).not.toContain("Not exposed via REST");
    expect(studioSource).toContain("/api/db/realtime");
    expect(studioSource).toContain("SPARROWX DB ENGINE");

    const infraDash = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/infra/components/SparrowxInfraDashboard.tsx"),
      "utf-8",
    );
    expect(infraDash).not.toContain("Proxmox VE Sandbox Ready");
    expect(infraDash).not.toContain("Proxmox VE Link");
    expect(infraDash).toContain("SparrowX Infra Live");

    const payModal = fs.readFileSync(
      path.resolve(process.cwd(), "src/services/billing/components/UpiAutoPayModal.tsx"),
      "utf-8",
    );
    expect(payModal).not.toContain("Watching Bank Ledger");
    expect(payModal).toContain("Verifying Payment");
  });
});
