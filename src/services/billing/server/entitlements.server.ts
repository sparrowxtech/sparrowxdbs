/**
 * SparrowX server-verified service entitlements.
 *
 * Decides whether a signed-in user may enter a paid service dashboard. Identity comes ONLY
 * from the HMAC-verified `spx_master_sso` cookie; entitlement comes ONLY from server-side
 * sources (never localStorage / client input):
 *   1. Admin role (verified against the appointed-admin list) → full access
 *   2. Admin-managed grants (demo / trial / manual activation) persisted in data/sparrowx-entitlements.json
 *   3. PAID orders in the SparrowX Pay ledger (UPI / Binance), valid for their billing period
 *   4. Active Game Hosting subscriptions in PostgreSQL `public.subscriptions`
 */
import fs from "node:fs";
import path from "node:path";
import { readMasterSsoFromRequest, type MasterSsoClaims } from "@/services/auth/server/master-sso.server";

export const ENTITLED_SERVICES = [
  "game",
  "infra",
  "db",
  "shield",
  "gateway",
  "deploy",
  "ai",
  "agents",
  "dpdp",
  "drop",
] as const;

export type EntitledService = (typeof ENTITLED_SERVICES)[number];

export function isEntitledService(value: unknown): value is EntitledService {
  return typeof value === "string" && (ENTITLED_SERVICES as readonly string[]).includes(value);
}

export interface ServiceEntitlement {
  active: boolean;
  plan?: string | undefined;
  expiresAt?: string | undefined;
  source?: "admin" | "grant" | "payment" | "subscription" | undefined;
}

export interface EntitlementsResult {
  authenticated: boolean;
  isAdmin: boolean;
  email: string | null;
  services: Partial<Record<EntitledService, ServiceEntitlement>>;
}

export interface EntitlementGrant {
  email: string;
  service: EntitledService;
  active: boolean;
  plan?: string | undefined;
  expiresAt?: string | undefined;
  note?: string | undefined;
  grantedBy: string;
  updatedAt: string;
}

interface GrantStoreDisk {
  grants: EntitlementGrant[];
}

const DEFAULT_PAID_PERIOD_DAYS = 30;

function getGrantStorePath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "sparrowx-entitlements.json");
}

function readGrantStore(): GrantStoreDisk {
  try {
    const fp = getGrantStorePath();
    if (!fs.existsSync(fp)) return { grants: [] };
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<GrantStoreDisk>;
    return {
      grants: Array.isArray(raw.grants)
        ? raw.grants.filter((g) => g && isEntitledService(g.service) && typeof g.email === "string")
        : [],
    };
  } catch {
    return { grants: [] };
  }
}

function writeGrantStore(store: GrantStoreDisk): void {
  const fp = getGrantStorePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

function isFuture(iso: string | undefined): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > Date.now();
}

/** Authoritative billing period derived from server-recorded order metadata (fallback 30d). */
function paidPeriodDays(order: { planId: string; metadata?: { periodDays?: number; billingCycle?: string } }): number {
  const recorded = order.metadata?.periodDays;
  if (typeof recorded === "number" && Number.isFinite(recorded) && recorded >= 1 && recorded <= 366) {
    return Math.round(recorded);
  }
  const cycle = order.metadata?.billingCycle;
  if (cycle === "annual") return 365;
  if (cycle === "quarterly") return 90;
  return DEFAULT_PAID_PERIOD_DAYS;
}

/** Verifies admin status against the server-side appointed admin list (handles demotions). */
export async function isVerifiedAdmin(claims: MasterSsoClaims | null): Promise<boolean> {
  if (!claims || claims.role !== "admin") return false;
  try {
    const { listAppointedAdminEmailsInDb } = await import("@/services/auth/server/master-sso.server");
    const admins = await listAppointedAdminEmailsInDb();
    return admins.includes(claims.email.trim().toLowerCase());
  } catch {
    return false;
  }
}

function better(a: ServiceEntitlement | undefined, b: ServiceEntitlement): ServiceEntitlement {
  if (!a) return b;
  if (a.active !== b.active) return a.active ? a : b;
  if (!a.active) return a;
  if (!a.expiresAt) return a; // no expiry beats any expiry
  if (!b.expiresAt) return b;
  return Date.parse(b.expiresAt) > Date.parse(a.expiresAt) ? b : a;
}

export async function resolveEntitlementsForEmail(
  email: string,
  options: { isAdmin?: boolean } = {},
): Promise<Partial<Record<EntitledService, ServiceEntitlement>>> {
  const clean = email.trim().toLowerCase();
  const services: Partial<Record<EntitledService, ServiceEntitlement>> = {};

  if (options.isAdmin) {
    for (const svc of ENTITLED_SERVICES) services[svc] = { active: true, source: "admin", plan: "Administrator" };
    return services;
  }

  // 1. Admin-managed grants (an explicit admin revoke overrides every other source)
  const grants = readGrantStore().grants.filter((g) => g.email === clean);
  const revoked = new Set(grants.filter((g) => !g.active).map((g) => g.service));
  for (const g of grants) {
    if (!g.active) {
      services[g.service] = { active: false, source: "grant", plan: g.plan };
      continue;
    }
    services[g.service] = better(services[g.service], {
      active: isFuture(g.expiresAt),
      plan: g.plan,
      expiresAt: g.expiresAt,
      source: "grant",
    });
  }

  // 2. Paid SparrowX Pay orders
  try {
    const { listSparrowxPayOrdersByEmail } = await import("@/services/billing/server/sparrowx-pay.server");
    for (const order of listSparrowxPayOrdersByEmail(clean)) {
      if (order.status !== "PAID" || !order.paidAt) continue;
      const svc = order.service === "netsec" ? "shield" : order.service;
      if (!isEntitledService(svc) || revoked.has(svc)) continue;
      const expiresAt = new Date(
        Date.parse(order.paidAt) + paidPeriodDays(order) * 86_400_000,
      ).toISOString();
      services[svc] = better(services[svc], {
        active: isFuture(expiresAt),
        plan: order.planName,
        expiresAt,
        source: "payment",
      });
    }
  } catch {
    // Ledger unavailable → no payment-derived entitlements
  }

  // 3. Game Hosting subscriptions (PostgreSQL)
  if (!revoked.has("game")) {
    try {
      const db = await import("@/services/database/server/db.server");
      const client = await db.findClientByEmail(clean);
      if (client) {
        const subs = await db.listSubscriptions(client.id);
        for (const s of subs) {
          if (s.status !== "active" || !isFuture(s.expiresAt)) continue;
          services.game = better(services.game, {
            active: true,
            plan: s.planName,
            expiresAt: s.expiresAt,
            source: "subscription",
          });
        }
      }
    } catch {
      // DB unavailable → no subscription-derived entitlements
    }
  }

  // 4. Paymenter-modeled native services lifecycle (honors active, suspended & terminated states)
  try {
    const { listServicesForEmail } = await import("@/services/billing/server/paymenter-engine.server");
    const pServices = await listServicesForEmail(clean);
    const activeKeys = new Set<EntitledService>();
    const blockedKeys = new Map<EntitledService, string>();
    for (const ps of pServices) {
      const key = ps.serviceKey === "netsec" ? "shield" : ps.serviceKey;
      if (!isEntitledService(key) || revoked.has(key)) continue;
      if (ps.status === "active" && isFuture(ps.expiresAt)) {
        activeKeys.add(key);
        services[key] = better(services[key], {
          active: true,
          plan: ps.productName,
          expiresAt: ps.expiresAt,
          source: "subscription",
        });
      } else if (ps.status === "suspended" || ps.status === "terminated") {
        blockedKeys.set(key, ps.productName);
      }
    }
    for (const [key, planName] of blockedKeys.entries()) {
      if (!activeKeys.has(key)) {
        services[key] = { active: false, plan: planName, source: "subscription" };
      }
    }
  } catch {
    // Paymenter store unavailable → preserve existing entitlements
  }

  return services;
}

export async function getEntitlementsForRequest(request: Request): Promise<EntitlementsResult> {
  const claims = await readMasterSsoFromRequest(request).catch(() => null);
  if (!claims) return { authenticated: false, isAdmin: false, email: null, services: {} };
  const isAdmin = await isVerifiedAdmin(claims);
  const services = await resolveEntitlementsForEmail(claims.email, { isAdmin });
  return { authenticated: true, isAdmin, email: claims.email, services };
}

/** Server-route guard: true when the caller is an admin or holds an active entitlement. */
export async function hasServiceEntitlement(
  request: Request,
  service: EntitledService,
): Promise<{ allowed: boolean; authenticated: boolean; isAdmin: boolean; email: string | null }> {
  const result = await getEntitlementsForRequest(request);
  return {
    allowed: result.isAdmin || Boolean(result.services[service]?.active),
    authenticated: result.authenticated,
    isAdmin: result.isAdmin,
    email: result.email,
  };
}

export function listGrantsForEmail(email: string): EntitlementGrant[] {
  const clean = email.trim().toLowerCase();
  return readGrantStore().grants.filter((g) => g.email === clean);
}

export function upsertEntitlementGrant(input: {
  email: string;
  service: EntitledService;
  active: boolean;
  plan?: string | undefined;
  expiresAt?: string | undefined;
  note?: string | undefined;
  grantedBy: string;
}): EntitlementGrant {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    throw new Error("A valid email is required.");
  }
  if (input.expiresAt && !Number.isFinite(Date.parse(input.expiresAt))) {
    throw new Error("expiresAt must be an ISO date.");
  }
  const store = readGrantStore();
  const grant: EntitlementGrant = {
    email,
    service: input.service,
    active: Boolean(input.active),
    plan: input.plan?.toString().slice(0, 80) || undefined,
    expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : undefined,
    note: input.note?.toString().slice(0, 240) || undefined,
    grantedBy: input.grantedBy,
    updatedAt: new Date().toISOString(),
  };
  const idx = store.grants.findIndex((g) => g.email === email && g.service === input.service);
  if (idx >= 0) store.grants[idx] = grant;
  else store.grants.push(grant);
  writeGrantStore(store);
  return grant;
}

export function clearEntitlementGrantsForTests(): void {
  try {
    fs.rmSync(getGrantStorePath(), { force: true });
  } catch {
    // ignore
  }
}
