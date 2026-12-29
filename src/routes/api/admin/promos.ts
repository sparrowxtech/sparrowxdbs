import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

async function requireAdmin(request: Request) {
  const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
    "@/services/database/server/db-auth.server"
  );
  const ip = extractClientIp(request);
  const rate = checkDbRateLimit(`admin-promos:${ip}`, 30, 60_000);
  if (!rate.allowed) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
        },
      ),
    };
  }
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
  const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
  if (!isAdmin) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Forbidden: Master Administrator privileges required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true as const, actor: claims?.email || "master-admin-key" };
}

const UpsertPromoSchema = z.object({
  code: z.string().trim().min(3).max(32),
  rewardType: z.enum(["coins", "percent_discount", "flat_discount"]).default("coins"),
  coins: z.coerce.number().int().min(0).max(100_000).optional(),
  discountPercent: z.coerce.number().int().min(0).max(100).optional(),
  discountFlat: z.coerce.number().int().min(0).max(50_000).optional(),
  active: z.boolean().default(true),
  maxUses: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
  maxUsesPerUser: z.coerce.number().int().min(1).max(50).default(1),
  firstPaidOnly: z.boolean().default(false),
  expiresAt: z.union([z.string().trim(), z.null()]).optional(),
  description: z.string().trim().max(240).optional(),
});

const TogglePromoSchema = z.object({
  code: z.string().trim().min(3).max(32),
  active: z.boolean(),
});

export const Route = createFileRoute("/api/admin/promos")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const { listPromoCodes, listPromoRedemptions } = await import(
          "@/services/billing/server/promo-codes.server"
        );
        const [promos, redemptions] = await Promise.all([
          listPromoCodes(),
          listPromoRedemptions(60),
        ]);
        return Response.json(
          { ok: true, promos, redemptions },
          { headers: { "Cache-Control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const raw = await request.json().catch(() => null);
        const parsed = UpsertPromoSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid promo code data." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { listPromoCodes, upsertPromoCode } = await import("@/services/billing/server/promo-codes.server");
        try {
          const promo = await upsertPromoCode({ ...parsed.data, createdBy: auth.actor });
          const promos = await listPromoCodes();
          return Response.json({ ok: true, promo, promos }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "Failed to save promo code.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      PATCH: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const raw = await request.json().catch(() => null);
        const parsed = TogglePromoSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: "Valid code and active flag required." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { listPromoCodes, togglePromoCodeActive } = await import(
          "@/services/billing/server/promo-codes.server"
        );
        try {
          const promo = await togglePromoCodeActive(parsed.data.code, parsed.data.active);
          const promos = await listPromoCodes();
          return Response.json({ ok: true, promo, promos }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "Failed to update promo code.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const url = new URL(request.url);
        const code = (url.searchParams.get("code") || "").trim();
        if (!code) {
          return Response.json(
            { ok: false, error: "Promo code query param is required." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { deletePromoCode, listPromoCodes } = await import("@/services/billing/server/promo-codes.server");
        try {
          await deletePromoCode(code);
          const promos = await listPromoCodes();
          return Response.json({ ok: true, promos }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          return Response.json(
            { ok: false, error: sanitizePublicErrorMessage(err, "Failed to delete promo code.") },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
