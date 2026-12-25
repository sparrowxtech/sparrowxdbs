import React from "react";
import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ROWIE_POSE_META, RowieMascot3D, type RowiePose } from "@/components/mascot/RowieMascot3D";
import { RowieSupportAssistant } from "@/components/mascot/RowieSupportAssistant";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";
import {
  detectRowieServiceContext,
  getRowieQuickPrompts,
  resolveRowieInstantReply,
} from "@/lib/rowie-knowledge";

describe("Rowie 3D Mascot & Support Assistant", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    window.history.pushState({}, "", "/");
    vi.restoreAllMocks();
  });

  it("has the official transparent SparrowX brand mascot image present in public/images", () => {
    const poses = Object.keys(ROWIE_POSE_META) as RowiePose[];
    expect(poses).toHaveLength(9);
    for (const pose of poses) {
      const rel = ROWIE_POSE_META[pose].src.replace(/^\//, "");
      const abs = path.resolve(process.cwd(), "public", rel);
      expect(fs.existsSync(abs), `Missing sprite: ${abs}`).toBe(true);
      expect(fs.statSync(abs).size).toBeGreaterThan(5000);
    }
  });

  it("renders RowieMascot3D transparently with the matching pose sprite without opaque wrapper backgrounds", () => {
    const { container } = render(<RowieMascot3D pose="building" size="lg" />);
    const stage = container.querySelector('[data-rowie-pose="building"]');
    expect(stage).not.toBeNull();
    expect(stage?.className).toContain("bg-transparent");
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe(ROWIE_POSE_META.building.src);
  });

  it("routes service contexts and picks matching Rowie action poses wisely", () => {
    expect(detectRowieServiceContext("/game/dashboard", "sparrowx.net").id).toBe("game");
    expect(detectRowieServiceContext("/infra/dashboard", "infra.sparrowx.net").id).toBe("infra");
    expect(detectRowieServiceContext("/db", "db.sparrowx.net").id).toBe("db");
    expect(detectRowieServiceContext("/deploy/new", "deploy.sparrowx.net").id).toBe("deploy");
    expect(detectRowieServiceContext("/shield", "sec.sparrowx.net").id).toBe("shield");

    expect(getRowieQuickPrompts("game").length).toBeGreaterThanOrEqual(3);
    expect(resolveRowieInstantReply("My game server crashed on startup", "game").pose).toBe("building");
    expect(resolveRowieInstantReply("My VPS RDP connection is refused", "infra").pose).toBe("analyzing");
    expect(resolveRowieInstantReply("Deploy GitHub repo with SSL", "deploy").pose).toBe("deploy");
    expect(resolveRowieInstantReply("My site is under active DDoS attack", "shield").pose).toBe("error");
    expect(resolveRowieInstantReply("Singapore vs Sydney ping latency", "infra").pose).toBe("running");
    expect(resolveRowieInstantReply("How do UPI and SparrowCoins billing work?", "master").pose).toBe("victory");
  });

  it("opens interactive Rowie Support Assistant, answers queries, and exposes live escalation channels", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            mode: "instant",
            pose: "building",
            answer: "Open Game Diagnostics and click Run Diagnostic Scan to auto-fix crashes.",
            actions: [{ label: "Open Game Diagnostics", href: "/game/dashboard" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    render(<RowieSupportAssistant />);

    const launcherBtn = screen.getByRole("button", { name: /Open Rowie Support Assistant/i });
    fireEvent.click(launcherBtn);

    expect(screen.getByRole("complementary", { name: /Rowie Support Assistant/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /WhatsApp/i })).toBeDefined();
    if (IAAS_ONLY_REVIEW_MODE) {
      expect(screen.queryByRole("link", { name: /Discord/i })).toBeNull();
    } else {
      expect(screen.getByRole("link", { name: /Discord/i })).toBeDefined();
    }

    const input = screen.getByLabelText(/Ask Rowie a question/i);
    fireEvent.change(input, { target: { value: "Minecraft crashed" } });
    fireEvent.click(screen.getByRole("button", { name: /Send message to Rowie/i }));

    await waitFor(() => {
      expect(screen.getByText(/click Run Diagnostic Scan to auto-fix crashes/i)).toBeDefined();
    });
  });

  it("switches to Human Support tab, sends free Email OTP, verifies & starts live chat, and sends follow-up", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      if (payload.type === "send-otp") {
        return new Response(
          JSON.stringify({
            ok: true,
            challengeToken: "mock-challenge-token",
            expiresInSec: 600,
            maskedEmail: "ka***@example.com",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: payload.sessionId || "SPX-LIVE-A1B2C3",
          delivered: true,
        }),
        { status: payload.type === "followup" ? 200 : 201, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<RowieSupportAssistant />);
    fireEvent.click(screen.getByRole("button", { name: /Open Rowie Support Assistant/i }));
    fireEvent.click(screen.getByRole("button", { name: /Talk to Human Support/i }));

    fireEvent.click(screen.getByRole("button", { name: /Billing, UPI & SparrowX Coins/i }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: "Karthik" } });
    fireEvent.change(screen.getByLabelText(/Mobile Number/i), { target: { value: "+91 98401 23456" } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: "karthik@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Describe Your Issue/i), {
      target: { value: "UPI payment completed, waiting for activation" },
    });

    // Step 1: Request free Email OTP
    fireEvent.click(screen.getByRole("button", { name: /Send Free Verification Code/i }));
    await waitFor(() => {
      expect(screen.getByText(/Code sent to ka\*\*\*@example\.com/i)).toBeDefined();
    });

    // Step 2: Enter 6-digit OTP and start live chat
    fireEvent.change(screen.getByLabelText(/Code sent to/i), { target: { value: "482910" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify & Start Live Human Support/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/SPX-LIVE-A1B2C3/i).length).toBeGreaterThanOrEqual(1);
    });

    const otpCallBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}"));
    expect(otpCallBody.type).toBe("send-otp");
    expect(otpCallBody.mobile).toBe("+91 98401 23456");

    const startCallBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(startCallBody.type).toBe("start");
    expect(startCallBody.issue).toBe("Billing, UPI & SparrowX Coins");
    expect(startCallBody.otp).toBe("482910");
    expect(startCallBody.challengeToken).toBe("mock-challenge-token");

    // Step 3: Follow-up message + optional WhatsApp confirm link
    expect(screen.getByRole("link", { name: /Confirm Phone on WhatsApp/i })).toBeDefined();
    const followupInput = screen.getByLabelText(/Follow-up message to human support/i);
    fireEvent.change(followupInput, { target: { value: "Order ID is SPX-9921" } });
    fireEvent.click(screen.getByRole("button", { name: /Send message to human support/i }));

    await waitFor(() => {
      expect(screen.getByText(/Order ID is SPX-9921/i)).toBeDefined();
    });

    const followupCallBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body ?? "{}"));
    expect(followupCallBody.type).toBe("followup");
    expect(followupCallBody.sessionId).toBe("SPX-LIVE-A1B2C3");
  });
});
