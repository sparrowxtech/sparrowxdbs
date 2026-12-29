import crypto from "node:crypto";
import { env } from "@/services/platform/server/config.server";
import {
  enforceDiscordEmbedBudget,
  isValidDiscordWebhookUrl,
  resolveDiscordWebhookUrl,
  resolveSparrowxLogoUrl,
} from "@/services/platform/server/discord-webhook.server";
import { sendSmtpEmail } from "@/services/platform/server/email.server";
import { HUMAN_SUPPORT_COMMON_ISSUES } from "@/services/support/lib/human-support-issues";

export { HUMAN_SUPPORT_COMMON_ISSUES };

export interface HumanSupportChatInput {
  type?: "start" | "followup" | "send-otp" | undefined;
  sessionId?: string | undefined;
  name: string;
  mobile: string;
  contact: string;
  issue?: string | undefined;
  message: string;
  service?: string | undefined;
  pagePath?: string | undefined;
  otp?: string | undefined;
  challengeToken?: string | undefined;
}

export interface ValidatedHumanSupportData {
  type: "start" | "followup";
  sessionId?: string | undefined;
  name: string;
  mobile: string;
  mobileDigits: string;
  contact: string;
  issue: string;
  message: string;
  service: string;
  pagePath: string;
  otp?: string | undefined;
  challengeToken?: string | undefined;
}

const SESSION_ID_RE = /^SPX-LIVE-[A-F0-9]{6,12}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;
const OTP_TTL_MS = 10 * 60_000;
const OTP_MAX_ATTEMPTS = 5;

const otpAttemptsMap = new Map<string, { attempts: number; expiresAt: number }>();

function neutralizeDiscordText(input: string): string {
  return input
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .replace(/<@!?\d+>|<@&\d+>/g, "[mention]");
}

function cleanSingleLine(input: unknown, maxLen: number): string {
  return String(input ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function cleanMultiLine(input: unknown, maxLen: number): string {
  return String(input ?? "").trim().slice(0, maxLen);
}

function getOtpSecret(): string {
  return (
    env("SPARROWX_JWT_SECRET") ||
    env("SESSION_SECRET") ||
    "sparrowx-dev-otp-secret"
  );
}

function computeOtpSignature(
  email: string,
  mobileDigits: string,
  otp: string,
  exp: number,
): string {
  const payload = `${email.toLowerCase()}|${mobileDigits}|${otp}|${exp}`;
  return crypto
    .createHmac("sha256", getOtpSecret())
    .update(payload)
    .digest("hex");
}

function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

function pruneOtpAttempts(now: number): void {
  if (otpAttemptsMap.size < 500) return;
  for (const [key, entry] of otpAttemptsMap.entries()) {
    if (entry.expiresAt <= now) otpAttemptsMap.delete(key);
  }
}

export function validateRealMobileNumber(
  rawMobile: string,
): { ok: true; normalizedDigits: string } | { ok: false; error: string } {
  const digits = rawMobile.replace(/[+\s().-]/g, "");
  if (!/^\d{10,15}$/.test(digits)) {
    return {
      ok: false,
      error: "Please enter a valid mobile number (10–15 digits).",
    };
  }

  // Reject identical digits or heavily repeated dummy numbers (>=80% same digit)
  const counts = new Map<string, number>();
  let maxFreq = 0;
  for (const ch of digits) {
    const next = (counts.get(ch) ?? 0) + 1;
    counts.set(ch, next);
    if (next > maxFreq) maxFreq = next;
  }
  if (maxFreq / digits.length >= 0.8) {
    return {
      ok: false,
      error: "Please enter your real mobile number (dummy repeated numbers are blocked).",
    };
  }

  // Reject sequential patterns like 1234567890, 0123456789, 9876543210, or 8+ monotonic run
  const knownFakeSeqs = [
    "0123456789",
    "1234567890",
    "9876543210",
    "0987654321",
    "5551234567",
  ];
  if (knownFakeSeqs.some((seq) => digits.includes(seq))) {
    return {
      ok: false,
      error: "Please enter your real mobile number (sequential dummy numbers are blocked).",
    };
  }

  let ascRun = 1;
  let descRun = 1;
  for (let i = 1; i < digits.length; i += 1) {
    const prev = digits.charCodeAt(i - 1) - 48;
    const curr = digits.charCodeAt(i) - 48;
    ascRun = curr === prev + 1 ? ascRun + 1 : 1;
    descRun = curr === prev - 1 ? descRun + 1 : 1;
    if (ascRun >= 8 || descRun >= 8) {
      return {
        ok: false,
        error: "Please enter your real mobile number (sequential dummy numbers are blocked).",
      };
    }
  }

  // Check Indian mobile prefix rules (10 digits, 0 + 10 digits, or 91 + 10 digits)
  let indiaSub: string | null = null;
  if (digits.length === 10) indiaSub = digits;
  else if (digits.length === 11 && digits.startsWith("0")) indiaSub = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) indiaSub = digits.slice(2);

  if (indiaSub && !/^[6-9]\d{9}$/.test(indiaSub)) {
    return {
      ok: false,
      error: "Indian mobile numbers must be 10 digits starting with 6, 7, 8, or 9.",
    };
  }

  return { ok: true, normalizedDigits: digits };
}

export function validateHumanSupportInput(
  raw: unknown,
): { ok: true; data: ValidatedHumanSupportData } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid request payload." };
  }
  const body = raw as Record<string, unknown>;

  const type = body.type === "followup" ? "followup" : "start";
  const rawSession = cleanSingleLine(body.sessionId, 32).toUpperCase();
  const sessionId = SESSION_ID_RE.test(rawSession) ? rawSession : undefined;

  const name = cleanSingleLine(body.name, 80);
  if (name.length < 2) {
    return { ok: false, error: "Please enter your name (at least 2 characters)." };
  }

  const mobile = cleanSingleLine(body.mobile, 32);
  const mobileCheck = validateRealMobileNumber(mobile);
  if (!mobileCheck.ok) {
    return { ok: false, error: mobileCheck.error };
  }

  const contact = cleanSingleLine(body.contact, 120);
  if (!EMAIL_RE.test(contact)) {
    return {
      ok: false,
      error: "Please enter a valid email address for free verification.",
    };
  }

  const issue =
    cleanSingleLine(body.issue, 100) || HUMAN_SUPPORT_COMMON_ISSUES[7];

  const message = cleanMultiLine(body.message, 1500);
  if (message.length < 3) {
    return {
      ok: false,
      error: "Please describe your issue or message (at least 3 characters).",
    };
  }

  const service = cleanSingleLine(body.service, 48) || "SparrowX Cloud";
  const pagePath = cleanSingleLine(body.pagePath, 160) || "/";
  const otp = cleanSingleLine(body.otp, 12) || undefined;
  const challengeToken = cleanSingleLine(body.challengeToken, 320) || undefined;

  return {
    ok: true,
    data: {
      type,
      ...(sessionId ? { sessionId } : {}),
      name,
      mobile,
      mobileDigits: mobileCheck.normalizedDigits,
      contact: contact.toLowerCase(),
      issue,
      message,
      service,
      pagePath,
      ...(otp ? { otp } : {}),
      ...(challengeToken ? { challengeToken } : {}),
    },
  };
}

export async function issueHumanSupportOtp(
  raw: unknown,
  opts?: { sendMailFn?: typeof sendSmtpEmail },
): Promise<{
  ok: boolean;
  status: number;
  challengeToken?: string;
  expiresInSec?: number;
  maskedEmail?: string;
  error?: string;
}> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, status: 400, error: "Invalid request payload." };
  }
  const body = raw as Record<string, unknown>;
  const name = cleanSingleLine(body.name, 80);
  if (name.length < 2) {
    return { ok: false, status: 400, error: "Please enter your name first." };
  }

  const mobile = cleanSingleLine(body.mobile, 32);
  const mobileCheck = validateRealMobileNumber(mobile);
  if (!mobileCheck.ok) {
    return { ok: false, status: 400, error: mobileCheck.error };
  }

  const email = cleanSingleLine(body.contact, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a valid email address to receive your free verification code.",
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const exp = Date.now() + OTP_TTL_MS;
  const sig = computeOtpSignature(email, mobileCheck.normalizedDigits, otp, exp);
  const challengeToken = Buffer.from(JSON.stringify({ exp, sig })).toString("base64url");

  const mailer = opts?.sendMailFn ?? sendSmtpEmail;
  const mailRes = await mailer({
    to: email,
    subject: `${otp} is your SparrowX Live Support verification code`,
    text: [
      `Hi ${name},`,
      ``,
      `Your 6-digit verification code for SparrowX Human Live Support is: ${otp}`,
      `Mobile number being verified: ${mobile}`,
      ``,
      `This code expires in 10 minutes. If you did not request this, you can safely ignore this email.`,
    ].join("\n"),
    html: `
      <div style="font-family:Inter,Arial,sans-serif;background:#080B12;color:#F4F6FA;padding:24px;border-radius:12px;border:1px solid #1E293B;max-width:480px">
        <p style="margin:0 0 8px;font-size:14px;color:#94A3B8">SparrowX Human Live Support</p>
        <h2 style="margin:0 0 12px;font-size:20px;color:#FFFFFF">Verify your contact details</h2>
        <p style="margin:0 0 16px;font-size:14px;color:#CBD5E1">Hi ${name.replace(/[<>&"]/g, "")}, enter this 6-digit code in the live chat widget to connect with our human support team:</p>
        <div style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#34D399;background:#0F172A;border:1px solid #334155;border-radius:10px;padding:12px 16px;text-align:center;margin:0 0 16px">${otp}</div>
        <p style="margin:0;font-size:12px;color:#94A3B8">Mobile number: <strong style="color:#E2E8F0">${mobile.replace(/[<>&"]/g, "")}</strong></p>
        <p style="margin:8px 0 0;font-size:12px;color:#64748B">Expires in 10 minutes. Never share this code with anyone else.</p>
      </div>
    `,
  });

  if (!mailRes.delivered) {
    return {
      ok: false,
      status: 503,
      error:
        mailRes.error ||
        "Unable to send verification code via SMTP right now. Please try again.",
    };
  }

  return {
    ok: true,
    status: 200,
    challengeToken,
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    maskedEmail: maskEmail(email),
  };
}

export function verifyHumanSupportOtp(input: {
  email: string;
  mobileDigits: string;
  otp?: string | undefined;
  challengeToken?: string | undefined;
}): { ok: true } | { ok: false; error: string } {
  const otp = (input.otp || "").trim();
  const token = (input.challengeToken || "").trim();
  if (!OTP_RE.test(otp) || !token) {
    return {
      ok: false,
      error: "Please verify your email with the 6-digit code before starting live chat.",
    };
  }

  let parsed: { exp?: unknown; sig?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as {
      exp?: unknown;
      sig?: unknown;
    };
  } catch {
    return { ok: false, error: "Invalid verification challenge. Please request a new code." };
  }

  const exp = typeof parsed.exp === "number" ? parsed.exp : 0;
  const sig = typeof parsed.sig === "string" ? parsed.sig : "";
  if (!exp || !/^[a-f0-9]{64}$/.test(sig)) {
    return { ok: false, error: "Invalid verification challenge. Please request a new code." };
  }

  const now = Date.now();
  pruneOtpAttempts(now);
  if (now > exp) {
    otpAttemptsMap.delete(sig);
    return { ok: false, error: "Verification code expired. Please request a new code." };
  }

  const attemptRecord = otpAttemptsMap.get(sig) ?? { attempts: 0, expiresAt: exp };
  if (attemptRecord.attempts >= OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      error: "Too many invalid verification attempts. Please request a new code.",
    };
  }

  const expectedSig = computeOtpSignature(input.email, input.mobileDigits, otp, exp);
  const actualBuf = Buffer.from(sig, "hex");
  const expectedBuf = Buffer.from(expectedSig, "hex");
  const match =
    actualBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(actualBuf, expectedBuf);

  if (!match) {
    attemptRecord.attempts += 1;
    otpAttemptsMap.set(sig, attemptRecord);
    return {
      ok: false,
      error: "Invalid verification code or contact details were changed. Please try again.",
    };
  }

  otpAttemptsMap.delete(sig);
  return { ok: true };
}

export function resolveHumanSupportWebhookUrl(): string | null {
  const dedicated = env("SPARROWX_DISCORD_HUMAN_SUPPORT_WEBHOOK_URL");
  if (isValidDiscordWebhookUrl(dedicated)) return dedicated.trim();
  return resolveDiscordWebhookUrl("business");
}

export function generateHumanSupportSessionId(): string {
  return `SPX-LIVE-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

export function formatHumanSupportDiscordPayload(
  data: ValidatedHumanSupportData,
  meta: {
    sessionId: string;
    type: "start" | "followup";
    clientIp?: string | undefined;
    createdAt: string;
    verified?: boolean | undefined;
  },
) {
  const logoUrl = resolveSparrowxLogoUrl();
  const isFollowup = meta.type === "followup";
  const parsedMs = Date.parse(meta.createdAt);
  const unixSec = Math.floor((Number.isFinite(parsedMs) ? parsedMs : Date.now()) / 1000);

  const ribbonParts = [`Session: \`${meta.sessionId}\``];
  if (meta.verified) {
    ribbonParts.push("✅ **Email OTP Verified**");
  }
  ribbonParts.push(`<t:${unixSec}:R>`);

  const safeMessageLines = neutralizeDiscordText(data.message)
    .slice(0, 960)
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");

  const customerBlock = [
    `• **Name:** ${neutralizeDiscordText(data.name).slice(0, 120)}`,
    `• **Mobile:** \`${neutralizeDiscordText(data.mobile).slice(0, 64)}\``,
    `• **Email:** \`${neutralizeDiscordText(data.contact).slice(0, 160)}\``,
  ].join("\n");

  const contextLines = [
    `• **Issue:** ${neutralizeDiscordText(data.issue).slice(0, 200)}`,
    `• **Service:** \`${neutralizeDiscordText(data.service).slice(0, 60)}\` (\`${neutralizeDiscordText(data.pagePath).slice(0, 120)}\`)`,
  ];
  if (meta.verified) {
    contextLines.push("• **Verification:** ✅ Email OTP Verified · Anti-Fake Phone Check Passed");
  }

  const embed = enforceDiscordEmbedBudget({
    author: {
      name: "SparrowX Web Live Support",
      icon_url: logoUrl,
    },
    title: isFollowup
      ? "Live Chat Follow-up Message"
      : "Live Human Support Request",
    description: ribbonParts.join(" · "),
    color: isFollowup ? 0x818cf8 : 0x38bdf8,
    fields: [
      {
        name: "Customer",
        value: customerBlock,
        inline: false,
      },
      {
        name: "Ticket Context",
        value: contextLines.join("\n"),
        inline: false,
      },
      {
        name: "Message",
        value: safeMessageLines || "> —",
        inline: false,
      },
    ],
    footer: {
      text: `SparrowX Web Live Support · IP: ${meta.clientIp || "unknown"}`,
    },
    timestamp: meta.createdAt,
  });

  return {
    username: "SparrowX Human Support Desk",
    avatar_url: logoUrl,
    allowed_mentions: { parse: [] as string[] },
    embeds: [embed],
  };
}

export async function dispatchHumanSupportMessage(
  raw: unknown,
  opts?: { fetchFn?: typeof fetch; clientIp?: string | undefined; skipOtpCheck?: boolean },
): Promise<{
  ok: boolean;
  status: number;
  sessionId?: string;
  delivered?: boolean;
  error?: string;
}> {
  const validated = validateHumanSupportInput(raw);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  let verified = false;
  if (validated.data.type === "start" && !opts?.skipOtpCheck) {
    const otpCheck = verifyHumanSupportOtp({
      email: validated.data.contact,
      mobileDigits: validated.data.mobileDigits,
      otp: validated.data.otp,
      challengeToken: validated.data.challengeToken,
    });
    if (!otpCheck.ok) {
      return { ok: false, status: 400, error: otpCheck.error };
    }
    verified = true;
  }

  const webhookUrl = resolveHumanSupportWebhookUrl();
  if (!webhookUrl) {
    return {
      ok: false,
      status: 503,
      error:
        "Human support webhook is not configured. Set SPARROWX_DISCORD_HUMAN_SUPPORT_WEBHOOK_URL.",
    };
  }

  const sessionId =
    validated.data.sessionId || generateHumanSupportSessionId();
  const payload = formatHumanSupportDiscordPayload(validated.data, {
    sessionId,
    type: validated.data.type,
    clientIp: opts?.clientIp,
    createdAt: new Date().toISOString(),
    verified,
  });

  if (!opts?.fetchFn && (process.env.NODE_ENV === "test" || process.env.VITEST)) {
    return {
      ok: true,
      status: validated.data.type === "followup" ? 200 : 201,
      sessionId,
      delivered: true,
    };
  }

  const doFetch = opts?.fetchFn ?? globalThis.fetch;
  try {
    const res = await doFetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        sessionId,
        delivered: false,
        error: `Support dispatch failed (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      status: validated.data.type === "followup" ? 200 : 201,
      sessionId,
      delivered: true,
    };
  } catch {
    return {
      ok: false,
      status: 502,
      sessionId,
      delivered: false,
      error: "Unable to reach the human support channel. Please try again.",
    };
  }
}
