import { createFileRoute } from "@tanstack/react-router";
import {
  resolveRowieInstantReply,
  type RowieServiceId,
} from "@/lib/rowie-knowledge";
import type { RowiePose } from "@/components/mascot/RowieMascot3D";

const VALID_POSES = new Set<RowiePose>([
  "hero",
  "greeting",
  "coding",
  "building",
  "deploy",
  "error",
  "running",
  "victory",
  "analyzing",
]);

const VALID_ROWIE_SERVICES = new Set<string>([
  "master",
  "infra",
  "game",
  "db",
  "deploy",
  "shield",
  "netsec",
  "drop",
  "keys",
  "ai",
  "agents",
  "dpdp",
  "gateway",
]);

export const Route = createFileRoute("/api/support/rowie")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { checkDbRateLimit, extractClientIp } = await import(
            "@/lib/server/db-auth.server"
          );
          const { env } = await import("@/lib/server/config.server");

          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`rowie-assistant:${ip}`, 30, 60_000);
          if (!rate.allowed) {
            return Response.json(
              {
                ok: false,
                error: `Rowie is catching his breath! Retry in ${rate.retryAfterSec}s.`,
              },
              { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
            );
          }

          const body = (await request.json().catch(() => null)) as {
            message?: string;
            service?: RowieServiceId;
          } | null;

          const message = String(body?.message || "").trim().slice(0, 800);
          const rawService = String(body?.service || "master").trim().toLowerCase();
          const service = (
            VALID_ROWIE_SERVICES.has(rawService) ? rawService : "master"
          ) as RowieServiceId;

          if (!message) {
            return Response.json(
              { ok: false, error: "Message is required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const instant = resolveRowieInstantReply(message, service);
          const aiKey = (
            env("SPARROWX_AI_KEY") ||
            env("GEMINI_API_KEY") ||
            env("GOOGLE_GENERATIVE_AI_API_KEY") ||
            ""
          ).trim();

          if (!aiKey) {
            return Response.json(
              {
                ok: true,
                mode: "instant",
                answer: instant.answer,
                pose: instant.pose,
                actions: instant.actions ?? [],
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          try {
            const { GoogleGenAI } = await import("@google/genai");
            const ai = new GoogleGenAI({ apiKey: aiKey });
            const systemInstruction = [
              "You are Rowie, the friendly, ultra-competent sparrow mascot and Support Engineer for SparrowX Technologies (sparrowx.net).",
              "Keep answers concise (2-4 short sentences), warm, technical, and never invent fake pricing or expose internal vendor or AI provider names.",
              "Key SparrowX facts:",
              "- Services: Cloud Infra (/infra: Intel Xeon Gold & AMD Ryzen 9 9950X NVMe KVM VPS/VDS/RDP in Singapore & Sydney APAC), Game Hosting (/game: 321+ game/bot/runtime eggs with 5-tier sizing), Cloud DB (/db: isolated PostgreSQL 16 + pgvector + native Realtime SSE), Deploy PaaS (/deploy: GitHub auto-builds & SSL), Shield WAF (/shield: L7 DDoS & SOC), NetSec Guard (netsec.sparrowx.net: Linux firewall & WireGuard), AI (ai.sparrowx.net: SparrowX AI Carbon), Agents (agents.sparrowx.net), DPDP (dpdp.sparrowx.net), Drop (/drop: client-side AES-256-GCM vault), Keys (/keys).",
              "- Both Game Hosting (/game/dashboard) and Cloud Infra (/infra/dashboard) include built-in Diagnostics & Master Auto-Fix tabs that scan and repair server crashes, missing files, SSH/RDP, and network issues in one click.",
              "- Billing: INR (₹) primary pricing, 0% fee Direct UPI QR + USDT (TRC20/BEP20), and unified SparrowX Coins (1 Coin = ₹1 INR) supported across EVERY service including Cloud Infra VPS/VDS, Game Hosting, DB, Deploy, Shield, AI, Agents, DPDP, Drop, and NetSec.",
              "- Human support: WhatsApp +91 90250 56678 and Discord discord.gg/NhQT4gfhAP.",
              `Current page service context: ${service}.`,
            ].join("\n");

            const response = await ai.models.generateContent({
              model: "gemini-2.5-flash",
              contents: message,
              config: {
                systemInstruction,
                maxOutputTokens: 240,
                temperature: 0.35,
              },
            });

            const rawAiText = response.text?.trim() || "";
            const aiText = rawAiText
              .replace(/\b(?:google\s+)?gemini(?:\s+2\.5\s+flash|\s+pro|\s+ai)?\b/gi, "SparrowX AI")
              .replace(/\b(?:proxmox|equinix|hetzner|ovh|pterodactyl|linx|telehouse|nixi|singtel)\b/gi, "SparrowX Cloud")
              .trim();
            if (aiText && aiText.length > 12) {
              return Response.json(
                {
                  ok: true,
                  mode: "ai",
                  answer: aiText,
                  pose: VALID_POSES.has(instant.pose) ? instant.pose : "greeting",
                  actions: instant.actions ?? [],
                },
                { headers: { "Cache-Control": "no-store" } },
              );
            }
          } catch {
            // Fall back cleanly to deterministic knowledge engine
          }

          return Response.json(
            {
              ok: true,
              mode: "instant",
              answer: instant.answer,
              pose: instant.pose,
              actions: instant.actions ?? [],
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Unable to process support message." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
