/**
 * SparrowX Master Admin Promo Codes Engine
 * Supports Coin grants (`coins`), Percentage discounts (`percent_discount`),
 * and Flat discounts (`flat_discount`) with usage caps, expiry, and redemption tracking.
 */
import * as db from "@/services/database/server/db.server";
import { getFreeHostingPgPool } from "@/services/game/server/free-hosting.server";

export type PromoRewardType = "coins" | "percent_discount" | "flat_discount";

export interface PromoCodeRecord {
  code: string;
  coins: number;
  active: boolean;
  rewardType: PromoRewardType;
  discountPercent: number;
  discountFlat: number;
  maxUses: number | null;
  usesCount: number;
  maxUsesPerUser: number;
  firstPaidOnly: boolean;
  expiresAt: string | null;
  description: string;
  createdBy: string;
  createdAt: string;
}

export interface PromoRedemptionRecord {
  id: string;
  code: string;
  clientId: string;
  clientEmail: string | null;
  rewardDesc: string;
  redeemedAt: string;
}

let promoSchemaReady = false;

async function ensurePromoPool() {
  const pool = getFreeHostingPgPool();
  if (!pool) return null;
  if (!promoSchemaReady) {
    await pool
      .query(`
        CREATE TABLE IF NOT EXISTS public.promo_codes (
          code              TEXT PRIMARY KEY,
          coins             INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
          active            BOOLEAN NOT NULL DEFAULT TRUE,
          reward_type       TEXT NOT NULL DEFAULT 'coins',
          discount_percent  INTEGER NOT NULL DEFAULT 0,
          discount_flat     INTEGER NOT NULL DEFAULT 0,
          max_uses          INTEGER,
          uses_count        INTEGER NOT NULL DEFAULT 0,
          max_uses_per_user INTEGER NOT NULL DEFAULT 1,
          first_paid_only   BOOLEAN NOT NULL DEFAULT FALSE,
          expires_at        TIMESTAMPTZ,
          description       TEXT,
          created_by        TEXT,
          created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS public.promo_redemptions (
          id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          code         TEXT NOT NULL REFERENCES public.promo_codes(code) ON DELETE CASCADE,
          client_id    UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
          reward_desc  TEXT NOT NULL,
          redeemed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (code, client_id)
        );
      `)
      .catch(() => {});
    promoSchemaReady = true;
  }
  return pool;
}

function mapPromoRow(r: Record<string, unknown>): PromoCodeRecord {
  return {
    code: String(r.code),
    coins: Number(r.coins ?? 0),
    active: Boolean(r.active),
    rewardType: (String(r.reward_type || "coins") as PromoRewardType),
    discountPercent: Number(r.discount_percent ?? 0),
    discountFlat: Number(r.discount_flat ?? 0),
    maxUses: r.max_uses == null ? null : Number(r.max_uses),
    usesCount: Number(r.uses_count ?? 0),
    maxUsesPerUser: Number(r.max_uses_per_user ?? 1),
    firstPaidOnly: Boolean(r.first_paid_only),
    expiresAt: r.expires_at ? new Date(String(r.expires_at)).toISOString() : null,
    description: String(r.description || ""),
    createdBy: String(r.created_by || "admin"),
    createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
  };
}

/** Pure validation helper (used by both runtime and unit tests). */
export function evaluatePromoEligibility(
  promo: Pick<PromoCodeRecord, "code" | "active" | "expiresAt" | "maxUses" | "usesCount" | "rewardType" | "coins" | "discountPercent" | "discountFlat" | "firstPaidOnly">,
  options: { alreadyRedeemed?: boolean; hasPaidSubscription?: boolean; nowMs?: number } = {},
): { ok: true; discountAmount?: number; rewardDesc: string } | { ok: false; reason: string } {
  const nowMs = options.nowMs ?? Date.now();
  if (!promo.active) return { ok: false, reason: "This promo code is currently inactive." };
  if (promo.expiresAt && new Date(promo.expiresAt).getTime() <= nowMs) {
    return { ok: false, reason: "This promo code has expired." };
  }
  if (promo.maxUses !== null && promo.usesCount >= promo.maxUses) {
    return { ok: false, reason: "This promo code has reached its maximum usage limit." };
  }
  if (options.alreadyRedeemed) {
    return { ok: false, reason: "You have already redeemed this promo code." };
  }
  if (promo.firstPaidOnly && options.hasPaidSubscription) {
    return { ok: false, reason: "This promo code is valid for first-time paid upgrades only." };
  }

  const rewardDesc =
    promo.rewardType === "coins"
      ? `+${promo.coins} Sparrow Coins`
      : promo.rewardType === "percent_discount"
        ? `${promo.discountPercent}% OFF discount`
        : `₹${promo.discountFlat} OFF discount`;
  return { ok: true, rewardDesc };
}

export async function listPromoCodes(): Promise<PromoCodeRecord[]> {
  const pool = await ensurePromoPool();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM public.promo_codes ORDER BY created_at DESC`,
  );
  return res.rows.map(mapPromoRow);
}

export async function listPromoRedemptions(limit = 50): Promise<PromoRedemptionRecord[]> {
  const pool = await ensurePromoPool();
  if (!pool) return [];
  const res = await pool.query<Record<string, unknown>>(
    `SELECT r.id, r.code, r.client_id, r.reward_desc, r.redeemed_at, c.email
       FROM public.promo_redemptions r
       LEFT JOIN public.clients c ON c.id = r.client_id
      ORDER BY r.redeemed_at DESC
      LIMIT $1`,
    [Math.max(1, Math.min(200, limit))],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    clientId: String(r.client_id),
    clientEmail: r.email ? String(r.email) : null,
    rewardDesc: String(r.reward_desc),
    redeemedAt: new Date(String(r.redeemed_at)).toISOString(),
  }));
}

export async function upsertPromoCode(input: {
  code: string;
  rewardType: PromoRewardType;
  coins?: number | undefined;
  discountPercent?: number | undefined;
  discountFlat?: number | undefined;
  active?: boolean | undefined;
  maxUses?: number | null | undefined;
  maxUsesPerUser?: number | undefined;
  firstPaidOnly?: boolean | undefined;
  expiresAt?: string | null | undefined;
  description?: string | undefined;
  createdBy: string;
}): Promise<PromoCodeRecord> {
  const pool = await ensurePromoPool();
  if (!pool) throw new Error("PostgreSQL is required to manage promo codes.");

  const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32);
  if (cleanCode.length < 3) throw new Error("Promo code must be at least 3 alphanumeric characters.");

  const coins = input.rewardType === "coins" ? Math.max(1, Math.min(100_000, Math.floor(input.coins ?? 0))) : 0;
  const discountPercent =
    input.rewardType === "percent_discount"
      ? Math.max(1, Math.min(100, Math.floor(input.discountPercent ?? 0)))
      : 0;
  const discountFlat =
    input.rewardType === "flat_discount"
      ? Math.max(1, Math.min(50_000, Math.floor(input.discountFlat ?? 0)))
      : 0;

  const expiresIso =
    input.expiresAt && !Number.isNaN(Date.parse(input.expiresAt))
      ? new Date(input.expiresAt).toISOString()
      : null;

  const res = await pool.query<Record<string, unknown>>(
    `INSERT INTO public.promo_codes (
       code, coins, active, reward_type, discount_percent, discount_flat,
       max_uses, max_uses_per_user, first_paid_only, expires_at, description, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (code) DO UPDATE SET
       coins = EXCLUDED.coins,
       active = EXCLUDED.active,
       reward_type = EXCLUDED.reward_type,
       discount_percent = EXCLUDED.discount_percent,
       discount_flat = EXCLUDED.discount_flat,
       max_uses = EXCLUDED.max_uses,
       max_uses_per_user = EXCLUDED.max_uses_per_user,
       first_paid_only = EXCLUDED.first_paid_only,
       expires_at = EXCLUDED.expires_at,
       description = EXCLUDED.description
     RETURNING *`,
    [
      cleanCode,
      coins,
      input.active ?? true,
      input.rewardType,
      discountPercent,
      discountFlat,
      input.maxUses == null ? null : Math.max(1, Math.floor(input.maxUses)),
      Math.max(1, Math.min(50, Math.floor(input.maxUsesPerUser ?? 1))),
      Boolean(input.firstPaidOnly),
      expiresIso,
      (input.description || "").trim().slice(0, 240),
      input.createdBy.slice(0, 120),
    ],
  );
  return mapPromoRow(res.rows[0]!);
}

export async function togglePromoCodeActive(code: string, active: boolean): Promise<PromoCodeRecord> {
  const pool = await ensurePromoPool();
  if (!pool) throw new Error("PostgreSQL is unavailable.");
  const res = await pool.query<Record<string, unknown>>(
    `UPDATE public.promo_codes SET active = $2 WHERE code = $1 RETURNING *`,
    [code.trim().toUpperCase(), active],
  );
  if (!res.rows[0]) throw new Error("Promo code not found.");
  return mapPromoRow(res.rows[0]);
}

export async function deletePromoCode(code: string): Promise<void> {
  const pool = await ensurePromoPool();
  if (!pool) throw new Error("PostgreSQL is unavailable.");
  await pool.query(`DELETE FROM public.promo_codes WHERE code = $1`, [code.trim().toUpperCase()]);
}

export async function redeemPromoCodeEnhanced(
  clientId: string,
  rawCode: string,
): Promise<{
  ok: true;
  code: string;
  rewardType: PromoRewardType;
  addedCoins: number;
  coins: number;
  rewardDesc: string;
}> {
  const code = rawCode.trim().toUpperCase();
  const pool = await ensurePromoPool();
  if (!pool) {
    const legacy = await db.findPromo(code);
    if (!legacy) throw new Error("That promo code isn't valid.");
    const r = await db.creditCoins(clientId, legacy.coins, "promo", `Promo code ${code}`, `promo:${code}:${clientId}`);
    if (!r.applied) throw new Error("You've already redeemed this code.");
    return {
      ok: true,
      code,
      rewardType: "coins",
      addedCoins: legacy.coins,
      coins: r.balance,
      rewardDesc: `+${legacy.coins} Sparrow Coins`,
    };
  }

  const promoRes = await pool.query<Record<string, unknown>>(
    `SELECT * FROM public.promo_codes WHERE code = $1 LIMIT 1`,
    [code],
  );
  if (!promoRes.rows[0]) throw new Error("That promo code isn't valid.");
  const promo = mapPromoRow(promoRes.rows[0]);

  const redeemedRes = await pool.query(
    `SELECT 1 FROM public.promo_redemptions WHERE code = $1 AND client_id = $2 LIMIT 1`,
    [code, clientId],
  );
  const paidRes = await pool.query(
    `SELECT 1 FROM public.subscriptions WHERE client_id = $1 AND COALESCE(is_free_tier, FALSE) = FALSE AND price_coins > 0 LIMIT 1`,
    [clientId],
  );

  const check = evaluatePromoEligibility(promo, {
    alreadyRedeemed: redeemedRes.rows.length > 0,
    hasPaidSubscription: paidRes.rows.length > 0,
  });
  if (!check.ok) throw new Error(check.reason);

  let balance = 0;
  let addedCoins = 0;
  if (promo.rewardType === "coins") {
    const r = await db.creditCoins(
      clientId,
      promo.coins,
      "promo",
      `Promo code ${code}`,
      `promo:${code}:${clientId}`,
    );
    if (!r.applied) throw new Error("You've already redeemed this code.");
    balance = r.balance;
    addedCoins = promo.coins;
  } else {
    const balRes = await pool
      .query<{ coins: number }>(`SELECT coins FROM public.clients WHERE id = $1 LIMIT 1`, [clientId])
      .catch(() => ({ rows: [] as Array<{ coins: number }> }));
    balance = Number(balRes.rows[0]?.coins ?? 0);
  }

  await pool.query(
    `INSERT INTO public.promo_redemptions (code, client_id, reward_desc)
     VALUES ($1,$2,$3) ON CONFLICT (code, client_id) DO NOTHING`,
    [code, clientId, check.rewardDesc],
  );
  await pool.query(
    `UPDATE public.promo_codes SET uses_count = uses_count + 1 WHERE code = $1`,
    [code],
  );

  return {
    ok: true,
    code,
    rewardType: promo.rewardType,
    addedCoins,
    coins: balance,
    rewardDesc: check.rewardDesc,
  };
}
