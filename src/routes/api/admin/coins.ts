import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";

const AdminCoinMutationSchema = z.object({
  uid: z.string().trim().optional(),
  email: z.string().trim().optional(),
  mode: z.enum(["add", "subtract", "set"]).default("add"),
  amount: z.coerce.number().int().min(0).max(10_000_000),
  note: z.string().trim().max(240).optional(),
});

async function requireAdminSession(request: Request) {
  const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");

  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);

  if (!isAdminKey && !claims) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Authentication required." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  const verifiedAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  if (!verifiedAdmin) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Forbidden: Master Administrator privileges required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  return {
    ok: true as const,
    actorEmail: claims?.email || "master-admin-key",
  };
}

export const Route = createFileRoute("/api/admin/coins")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import(
          "@/services/database/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-coins-get:${ip}`, 45, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            {
              status: 429,
              headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
            },
          );
        }

        const auth = await requireAdminSession(request);
        if (!auth.ok) return auth.response;

        const url = new URL(request.url);
        const search = url.searchParams.get("q") || undefined;

        const { adminListUsersWithCoins } = await import("@/services/billing/server/sparrowx-wallet.server");
        const users = await adminListUsersWithCoins(search);

        return Response.json(
          {
            ok: true,
            count: users.length,
            totalCoins: users.reduce((sum, u) => sum + u.coins, 0),
            users,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import(
          "@/services/database/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-coins-post:${ip}`, 30, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            {
              status: 429,
              headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
            },
          );
        }

        const auth = await requireAdminSession(request);
        if (!auth.ok) return auth.response;

        let rawBody: unknown;
        try {
          rawBody = await request.json();
        } catch {
          return Response.json(
            { ok: false, error: "Invalid JSON payload." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const parsed = AdminCoinMutationSchema.safeParse(rawBody);
        if (!parsed.success) {
          return Response.json(
            {
              ok: false,
              error: parsed.error.issues[0]?.message || "Invalid coin adjustment request.",
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const normalizedUid = normalizeFiveDigitUid(parsed.data.uid);
        const cleanEmail = parsed.data.email?.trim().toLowerCase() || undefined;
        if (!normalizedUid && !cleanEmail) {
          return Response.json(
            { ok: false, error: "Provide a valid 5-digit UID or user email address." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { adminAdjustUserCoinsByUidOrEmail, adminListUsersWithCoins } = await import(
          "@/services/billing/server/sparrowx-wallet.server"
        );
        const { sendDiscordTelemetry } = await import("@/services/platform/server/discord-webhook.server");

        try {
          const result = await adminAdjustUserCoinsByUidOrEmail({
            ...(normalizedUid ? { uid: normalizedUid } : {}),
            ...(cleanEmail ? { email: cleanEmail } : {}),
            mode: parsed.data.mode,
            amount: parsed.data.amount,
            ...(parsed.data.note ? { note: parsed.data.note } : {}),
            actorEmail: auth.actorEmail,
          });

          void sendDiscordTelemetry({
            category: "billing",
            severity: "info",
            title: "Master Admin Coins Adjustment",
            service: "SparrowX Wallet & Admin",
            description: `${auth.actorEmail} updated wallet for UID #${result.uid} (${result.email}): ${result.previousCoins.toLocaleString("en-IN")} -> ${result.newCoins.toLocaleString("en-IN")} Coins.`,
            location: "/api/admin/coins",
            fields: {
              uid: `#${result.uid}`,
              userEmail: result.email,
              actor: auth.actorEmail,
              mode: parsed.data.mode,
              amount: parsed.data.amount,
              delta: result.delta,
              previousCoins: result.previousCoins,
              newCoins: result.newCoins,
              note: parsed.data.note || "Master Admin Wallet Credit",
            },
          });

          const users = await adminListUsersWithCoins();
          return Response.json(
            {
              ok: true,
              result,
              users,
              totalCoins: users.reduce((sum, u) => sum + u.coins, 0),
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            {
              ok: false,
              error: sanitizePublicErrorMessage(err, "Failed to adjust user coins."),
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
