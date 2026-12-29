import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  dispatchHumanSupportMessage,
  formatHumanSupportDiscordPayload,
  HUMAN_SUPPORT_COMMON_ISSUES,
  issueHumanSupportOtp,
  validateHumanSupportInput,
  validateRealMobileNumber,
} from "@/services/support/server/human-support-chat.server";

describe("Web-Only Human Support Live Chat (Free Anti-Fake Phone + Email OTP)", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.SPARROWX_DISCORD_HUMAN_SUPPORT_WEBHOOK_URL;
    delete process.env.SPARROWX_DISCORD_BUSINESS_WEBHOOK_URL;
    delete process.env.SPARROWX_DISCORD_WEBHOOK_URL;
    process.env.SPARROWX_JWT_SECRET = "test-otp-secret-key-123456";
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it("blocks dummy/repeated/sequential numbers and invalid Indian prefixes", () => {
    expect(validateRealMobileNumber("9999999999").ok).toBe(false);
    expect(validateRealMobileNumber("0000000000").ok).toBe(false);
    expect(validateRealMobileNumber("1234567890").ok).toBe(false);
    expect(validateRealMobileNumber("9876543210").ok).toBe(false);
    expect(validateRealMobileNumber("5551234567").ok).toBe(false);
    expect(validateRealMobileNumber("12345").ok).toBe(false);
    expect(validateRealMobileNumber("+91 48765 43210").ok).toBe(false);

    const validIn1 = validateRealMobileNumber("+91 98401 23456");
    expect(validIn1.ok).toBe(true);
    const validIn2 = validateRealMobileNumber("9840123456");
    expect(validIn2.ok).toBe(true);
    const validIntl = validateRealMobileNumber("+65 8123 4567");
    expect(validIntl.ok).toBe(true);
  });

  it("validates required name, real mobile number, email contact, and message", () => {
    const fakeMobile = validateHumanSupportInput({
      name: "Karthik",
      mobile: "9999999999",
      contact: "karthik@example.com",
      issue: HUMAN_SUPPORT_COMMON_ISSUES[0],
      message: "My VPS is unreachable",
    });
    expect(fakeMobile.ok).toBe(false);

    const nonEmailContact = validateHumanSupportInput({
      name: "Karthik",
      mobile: "+91 98401 23456",
      contact: "@karthik_handle",
      issue: HUMAN_SUPPORT_COMMON_ISSUES[0],
      message: "My VPS is unreachable",
    });
    expect(nonEmailContact.ok).toBe(false);

    const valid = validateHumanSupportInput({
      name: "Karthik",
      mobile: "+91 98401 23456",
      contact: "Karthik@Example.com",
      issue: "Billing, UPI & SparrowX Coins",
      message: "Payment succeeded but coins not credited",
      service: "SparrowX Cloud",
      pagePath: "/billing",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.type).toBe("start");
      expect(valid.data.contact).toBe("karthik@example.com");
      expect(valid.data.mobileDigits).toBe("919840123456");
      expect(valid.data.issue).toBe("Billing, UPI & SparrowX Coins");
    }
  });

  it("formats branded Discord embed with verification badge and neutralizes mentions", () => {
    const valid = validateHumanSupportInput({
      name: "Karthik @everyone",
      mobile: "+91 98401 23456",
      contact: "karthik@example.com",
      issue: "Server Down / VPS Offline",
      message: "Ping <@123456> my node is down",
      service: "Cloud Infra",
      pagePath: "/infra/dashboard",
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;

    const payload = formatHumanSupportDiscordPayload(valid.data, {
      sessionId: "SPX-LIVE-ABC123",
      type: "start",
      clientIp: "203.0.113.10",
      createdAt: "2026-12-25T17:30:00.000Z",
      verified: true,
    });

    expect(payload.username).toBe("SparrowX Human Support Desk");
    expect(payload.avatar_url).toBe("https://sparrowx.net/sparrowx-logo.png");
    expect(payload.allowed_mentions.parse).toEqual([]);
    const embed = payload.embeds[0]!;
    expect(embed.title).toBe("Live Human Support Request");
    const serialized = JSON.stringify(embed);
    expect(serialized).toContain("SPX-LIVE-ABC123");
    expect(serialized).toContain("+91 98401 23456");
    expect(serialized).toContain("Email OTP Verified");
    expect(serialized).not.toContain("@everyone");
    expect(serialized).not.toContain("<@123456>");
  });

  it("issues Email OTP via SMTP, blocks wrong OTP and swapped phone numbers, then dispatches start + follow-up", async () => {
    const webhook = "https://discord.com/api/webhooks/123456789012345678/test_human_token_xyz";
    process.env.SPARROWX_DISCORD_HUMAN_SUPPORT_WEBHOOK_URL = webhook;

    let sentOtp = "";
    const otpRes = await issueHumanSupportOtp(
      {
        name: "Arjun",
        mobile: "+91 98401 23456",
        contact: "arjun@domain.in",
      },
      {
        sendMailFn: async (mail) => {
          const match = mail.text.match(/\b(\d{6})\b/);
          sentOtp = match?.[1] ?? "";
          return { delivered: true, smtpConfigured: true };
        },
      },
    );
    expect(otpRes.ok).toBe(true);
    expect(otpRes.maskedEmail).toBe("ar***@domain.in");
    expect(sentOtp).toMatch(/^\d{6}$/);
    expect(otpRes.challengeToken).toBeTruthy();

    const calls: Array<{ url: string; body: string }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: typeof input === "string" ? input : input.toString(),
        body: String(init?.body ?? ""),
      });
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    // Wrong OTP fails
    const badOtp = await dispatchHumanSupportMessage(
      {
        type: "start",
        name: "Arjun",
        mobile: "+91 98401 23456",
        contact: "arjun@domain.in",
        issue: "DDoS / Shield WAF Alert",
        message: "Seeing 502s during traffic spike",
        otp: sentOtp === "111111" ? "222222" : "111111",
        challengeToken: otpRes.challengeToken,
      },
      { fetchFn: mockFetch },
    );
    expect(badOtp.ok).toBe(false);
    expect(badOtp.status).toBe(400);

    // Swapping mobile number after OTP issue fails
    const swappedPhone = await dispatchHumanSupportMessage(
      {
        type: "start",
        name: "Arjun",
        mobile: "+91 98401 99999",
        contact: "arjun@domain.in",
        issue: "DDoS / Shield WAF Alert",
        message: "Seeing 502s during traffic spike",
        otp: sentOtp,
        challengeToken: otpRes.challengeToken,
      },
      { fetchFn: mockFetch },
    );
    expect(swappedPhone.ok).toBe(false);
    expect(swappedPhone.status).toBe(400);
    expect(calls).toHaveLength(0);

    // Valid OTP succeeds and includes verification field
    const startRes = await dispatchHumanSupportMessage(
      {
        type: "start",
        name: "Arjun",
        mobile: "+91 98401 23456",
        contact: "arjun@domain.in",
        issue: "DDoS / Shield WAF Alert",
        message: "Seeing 502s during traffic spike",
        otp: sentOtp,
        challengeToken: otpRes.challengeToken,
      },
      { fetchFn: mockFetch, clientIp: "198.51.100.5" },
    );
    expect(startRes.ok).toBe(true);
    expect(startRes.status).toBe(201);
    expect(startRes.sessionId).toMatch(/^SPX-LIVE-[A-F0-9]{6}$/);
    expect(calls[0]!.url).toBe(webhook);
    expect(calls[0]!.body).toContain("Email OTP Verified");
    expect(calls[0]!.body).toContain("+91 98401 23456");

    // Follow-up in active session succeeds
    const followupRes = await dispatchHumanSupportMessage(
      {
        type: "followup",
        sessionId: startRes.sessionId,
        name: "Arjun",
        mobile: "+91 98401 23456",
        contact: "arjun@domain.in",
        issue: "DDoS / Shield WAF Alert",
        message: "Domain is app.example.in",
      },
      { fetchFn: mockFetch, clientIp: "198.51.100.5" },
    );
    expect(followupRes.ok).toBe(true);
    expect(followupRes.status).toBe(200);
    expect(calls[1]!.body).toContain("Live Chat Follow-up Message");
  });

  it("returns 503 when webhook URL is not configured", async () => {
    const res = await dispatchHumanSupportMessage(
      {
        name: "Karthik",
        mobile: "+91 98401 23456",
        contact: "karthik@example.com",
        issue: HUMAN_SUPPORT_COMMON_ISSUES[0],
        message: "Need urgent assistance",
      },
      { skipOtpCheck: true },
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(503);
  });
});
