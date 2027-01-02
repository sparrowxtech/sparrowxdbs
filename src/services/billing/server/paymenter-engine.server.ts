/**
 * Native SparrowX Paymenter-Modeled Backend Engine (TypeScript + PostgreSQL).
 *
 * Implements Paymenter's core client & admin backend workflows natively without
 * requiring PHP/Laravel/MariaDB containers:
 *   - Member governance (profiles, status active/suspended/banned, notes, login tracking)
 *   - Services lifecycle (pending, active, suspended, cancelled, terminated, auto-renew)
 *   - Invoices & Invoice Items (unpaid, paid, overdue, cancelled, refunded, coupon discounts)
 *   - Support Tickets & threaded messages (open, awaiting_reply, answered, closed)
 *   - Payment Gateways registry (Coins, UPI QR, Binance TRC20/BEP20, Razorpay)
 *   - Recurring renewal & overdue suspension automation cycle
 *
 * Uses direct PostgreSQL when configured and reachable (outside unit tests) with
 * self-healing CREATE TABLE IF NOT EXISTS, and seamlessly falls back to atomic
 * JSON persistence at `${SPARROWX_DATA_DIR || './data'}/sparrowx-paymenter-store.json`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import { env, integrations } from "@/services/platform/server/config.server";
import type { SparrowxPayOrder } from "@/services/billing/server/sparrowx-pay.server";

const { Pool } = pg;

export type PaymenterServiceStatus = "pending" | "active" | "suspended" | "cancelled" | "terminated";
export type PaymenterBillingCycle = "monthly" | "quarterly" | "semiannual" | "annual" | "one_time";
export type PaymenterInvoiceStatus = "unpaid" | "paid" | "overdue" | "cancelled" | "refunded";
export type PaymenterTicketDepartment = "billing" | "technical" | "sales" | "abuse";
export type PaymenterTicketPriority = "low" | "medium" | "high" | "urgent";
export type PaymenterTicketStatus = "open" | "awaiting_reply" | "answered" | "closed";
export type PaymenterMemberStatus = "active" | "suspended" | "banned";
export type PaymenterGatewayId =
  | "sparrowx_coins"
  | "upi"
  | "binance_usdt_trc20"
  | "binance_usdt_bep20"
  | "razorpay";

export interface PaymenterMemberProfile {
  email: string;
  userUid: string;
  fullName: string;
  status: PaymenterMemberStatus;
  suspendedReason?: string | undefined;
  adminNotes?: string | undefined;
  lastLoginAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface PaymenterAdminMemberSummary {
  uid: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  status: PaymenterMemberStatus;
  suspendedReason?: string | undefined;
  adminNotes?: string | undefined;
  coins: number;
  activeServicesCount: number;
  totalServicesCount: number;
  unpaidInvoicesCount: number;
  openTicketsCount: number;
  totalSpentInr: number;
  lastLoginAt?: string | undefined;
  createdAt: string;
  source: "postgres" | "ledger";
}

export interface PaymenterService {
  id: string;
  userEmail: string;
  userUid: string;
  orderId?: string | undefined;
  serviceKey: string;
  productName: string;
  planId: string;
  billingCycle: PaymenterBillingCycle;
  priceInr: number;
  currency: "INR";
  status: PaymenterServiceStatus;
  nextDueDate?: string | undefined;
  expiresAt?: string | undefined;
  autoRenew: boolean;
  cancellationReason?: string | undefined;
  provisionRef?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface PaymenterInvoiceItem {
  id: string;
  invoiceId: string;
  description: string;
  quantity: number;
  unitPriceInr: number;
  totalInr: number;
  serviceId?: string | undefined;
}

export interface PaymenterInvoice {
  id: string;
  invoiceNumber: string;
  userEmail: string;
  userUid: string;
  serviceId?: string | undefined;
  orderId?: string | undefined;
  status: PaymenterInvoiceStatus;
  currency: "INR";
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  totalInr: number;
  couponCode?: string | undefined;
  dueDate: string;
  paidAt?: string | undefined;
  paymentGateway?: string | undefined;
  paymentRef?: string | undefined;
  items: PaymenterInvoiceItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymenterTicketMessage {
  id: string;
  ticketId: string;
  senderEmail: string;
  senderName: string;
  senderRole: "client" | "admin";
  body: string;
  createdAt: string;
}

export interface PaymenterTicket {
  id: string;
  ticketNumber: number;
  userEmail: string;
  userUid: string;
  userName: string;
  subject: string;
  department: PaymenterTicketDepartment;
  priority: PaymenterTicketPriority;
  status: PaymenterTicketStatus;
  serviceId?: string | undefined;
  assignedAdmin?: string | undefined;
  messages: PaymenterTicketMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymenterGatewayConfig {
  id: PaymenterGatewayId;
  name: string;
  description: string;
  currency: "COINS" | "INR" | "USDT";
  feeLabel: string;
  enabled: boolean;
  configured: boolean;
  configHint: string;
  displayOrder: number;
}

export interface BillingAutomationReport {
  ranAt: string;
  renewalInvoicesCreated: number;
  autoPaidInvoices: number;
  overdueInvoicesMarked: number;
  servicesSuspended: number;
  details: string[];
}

export interface PaymenterRemoteStatus {
  configured: boolean;
  url: string | null;
  healthy: boolean;
  mode: "remote" | "native";
  error?: string | undefined;
}

/**
 * Optional upstream Paymenter REST API adapter configuration.
 * Guarded by `PAYMENTER_URL` and `PAYMENTER_API_KEY` env vars — never hardcoded,
 * never throws when unset, and seamlessly falls back to the native persistent store.
 */
function isInternalPaymenterUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "host.docker.internal" ||
      host === "sparrowx-paymenter" ||
      !host.includes(".") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
    );
  } catch {
    return false;
  }
}

export function getPaymenterRemoteConfig(): { url: string; publicUrl: string; apiKey: string } | null {
  const rawUrl = (env("PAYMENTER_URL") || process.env.PAYMENTER_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (env("PAYMENTER_API_KEY") || process.env.PAYMENTER_API_KEY || "").trim();
  if (!rawUrl || !apiKey) return null;
  if (!/^https?:\/\//i.test(rawUrl)) return null;
  const rawPublic = (env("PAYMENTER_PUBLIC_URL") || process.env.PAYMENTER_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  const publicUrl =
    rawPublic && /^https?:\/\//i.test(rawPublic)
      ? rawPublic
      : isInternalPaymenterUrl(rawUrl)
        ? "https://game.sparrowx.net"
        : rawUrl;
  return { url: rawUrl, publicUrl, apiKey };
}

export async function paymenterRemoteFetch<T = unknown>(
  endpoint: string,
  init: RequestInit = {},
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const cfg = getPaymenterRemoteConfig();
  if (!cfg) {
    return { ok: false, status: 0, error: "PAYMENTER_URL/PAYMENTER_API_KEY not configured." };
  }
  const cleanPath = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${cfg.url}${cleanPath}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/vnd.api+json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `Upstream Paymenter returned HTTP ${res.status}.`,
      };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "Upstream Paymenter unreachable.",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getPaymenterRemoteStatus(): Promise<PaymenterRemoteStatus> {
  const cfg = getPaymenterRemoteConfig();
  if (!cfg) {
    return { configured: false, url: null, healthy: false, mode: "native" };
  }
  const probe = await paymenterRemoteFetch("/api/v1/admin/services?per_page=1", { method: "GET" });
  return {
    configured: true,
    url: cfg.url,
    healthy: probe.ok,
    mode: probe.ok ? "remote" : "native",
    ...(probe.ok ? {} : { error: probe.error }),
  };
}

// ---------------------------------------------------------------------------
// Live Remote Paymenter v1 JSON:API Sync (e.g. https://game.sparrowx.net/)
// ---------------------------------------------------------------------------

interface JsonApiResource {
  id?: string | number;
  type?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { id?: string | number; type?: string } | Array<{ id?: string | number; type?: string }> | null }>;
  [key: string]: unknown;
}

interface JsonApiPayload {
  data?: JsonApiResource[] | JsonApiResource | null;
  included?: JsonApiResource[];
}

function getJsonApiAttrs(item: JsonApiResource): Record<string, unknown> {
  if (item && typeof item.attributes === "object" && item.attributes !== null) {
    return item.attributes;
  }
  return item || {};
}

function mapRemoteServiceStatus(raw: unknown): PaymenterServiceStatus {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "active") return "active";
  if (v === "suspended") return "suspended";
  if (v === "cancelled" || v === "canceled") return "cancelled";
  if (v === "terminated" || v === "expired") return "terminated";
  return "pending";
}

function mapRemoteInvoiceStatus(raw: unknown): PaymenterInvoiceStatus {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "paid") return "paid";
  if (v === "overdue") return "overdue";
  if (v === "cancelled" || v === "canceled") return "cancelled";
  if (v === "refunded") return "refunded";
  return "unpaid";
}

function mapRemoteTicketStatus(raw: unknown): PaymenterTicketStatus {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "closed") return "closed";
  if (v === "replied" || v === "answered") return "answered";
  if (v === "awaiting_reply" || v === "pending") return "awaiting_reply";
  return "open";
}

function mapRemoteTicketPriority(raw: unknown): PaymenterTicketPriority {
  const v = String(raw || "").trim().toLowerCase();
  if (v === "urgent") return "urgent";
  if (v === "high") return "high";
  if (v === "low") return "low";
  return "medium";
}

function mapRemoteTicketDepartment(raw: unknown): PaymenterTicketDepartment {
  const v = String(raw || "").trim().toLowerCase();
  if (v.includes("bill") || v.includes("pay")) return "billing";
  if (v.includes("sale")) return "sales";
  if (v.includes("abuse")) return "abuse";
  return "technical";
}

function mapRemoteBillingCycle(raw: unknown): PaymenterBillingCycle {
  const v = String(raw || "").trim().toLowerCase();
  if (v.includes("quarter")) return "quarterly";
  if (v.includes("semi")) return "semiannual";
  if (v.includes("annu") || v.includes("year")) return "annual";
  if (v.includes("one")) return "one_time";
  return "monthly";
}

function toSafeNumber(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function toSafeIso(val: unknown, fallback: string): string {
  if (typeof val === "string" && val.trim() && Number.isFinite(Date.parse(val))) {
    return new Date(val).toISOString();
  }
  return fallback;
}

async function fetchRemotePaymenterUserData(email: string): Promise<{
  ok: boolean;
  found: boolean;
  remoteUrl: string;
  services: PaymenterService[];
  invoices: PaymenterInvoice[];
  tickets: PaymenterTicket[];
} | null> {
  const cfg = getPaymenterRemoteConfig();
  if (!cfg) return null;

  const clean = normalizeEmail(email);
  if (!clean) return null;

  const userRes = await paymenterRemoteFetch<JsonApiPayload>(
    `/api/v1/admin/users?filter[email]=${encodeURIComponent(clean)}&per_page=10`,
    { method: "GET" },
  );
  if (!userRes.ok) {
    return { ok: false, found: false, remoteUrl: cfg.publicUrl, services: [], invoices: [], tickets: [] };
  }

  const rawUsers = Array.isArray(userRes.data?.data)
    ? userRes.data.data
    : userRes.data?.data
      ? [userRes.data.data]
      : [];
  const matchedUser = rawUsers.find((u) => {
    const attrs = getJsonApiAttrs(u);
    return normalizeEmail(String(attrs.email || "")) === clean;
  });

  if (!matchedUser || matchedUser.id === undefined || matchedUser.id === null) {
    return { ok: true, found: false, remoteUrl: cfg.publicUrl, services: [], invoices: [], tickets: [] };
  }

  const remoteUserId = String(matchedUser.id);
  const uid = deriveFiveDigitUid(clean);

  const [svcRes, invRes, tktRes] = await Promise.all([
    paymenterRemoteFetch<JsonApiPayload>(
      `/api/v1/admin/services?filter[user_id]=${encodeURIComponent(remoteUserId)}&include=product&per_page=100`,
      { method: "GET" },
    ),
    paymenterRemoteFetch<JsonApiPayload>(
      `/api/v1/admin/invoices?filter[user_id]=${encodeURIComponent(remoteUserId)}&per_page=100`,
      { method: "GET" },
    ),
    paymenterRemoteFetch<JsonApiPayload>(
      `/api/v1/admin/tickets?filter[user_id]=${encodeURIComponent(remoteUserId)}&per_page=50`,
      { method: "GET" },
    ),
  ]);

  const fallbackIso = nowIso();
  const services: PaymenterService[] = [];
  if (svcRes.ok && svcRes.data) {
    const productMap = new Map<string, string>();
    for (const inc of svcRes.data.included ?? []) {
      if (inc.id !== undefined && String(inc.type || "").toLowerCase().includes("product")) {
        const attrs = getJsonApiAttrs(inc);
        const name = String(attrs.name || "").trim();
        if (name) productMap.set(String(inc.id), name);
      }
    }
    const rawServices = Array.isArray(svcRes.data.data)
      ? svcRes.data.data
      : svcRes.data.data
        ? [svcRes.data.data]
        : [];
    for (const item of rawServices) {
      if (item.id === undefined || item.id === null) continue;
      const rid = String(item.id);
      const attrs = getJsonApiAttrs(item);
      const prodRel = item.relationships?.product?.data;
      const prodRelId =
        prodRel && !Array.isArray(prodRel) && prodRel.id !== undefined ? String(prodRel.id) : "";
      const productName = String(
        attrs.label ||
          attrs.product_name ||
          (prodRelId ? productMap.get(prodRelId) : "") ||
          attrs.name ||
          `Game Service #${rid}`,
      ).trim();
      const expiresIso = toSafeIso(attrs.expires_at ?? attrs.next_due_date, "") || undefined;
      const priceVal = attrs.price ?? attrs.amount ?? 0;
      services.push({
        id: `paym_svc_${rid}`,
        userEmail: clean,
        userUid: uid,
        serviceKey: "game",
        productName,
        planId: String(attrs.plan_id || prodRelId || "game-remote"),
        billingCycle: mapRemoteBillingCycle(attrs.billing_cycle ?? attrs.period),
        priceInr: toSafeNumber(priceVal),
        currency: "INR",
        status: mapRemoteServiceStatus(attrs.status),
        nextDueDate: expiresIso,
        expiresAt: expiresIso,
        autoRenew: attrs.subscription_id ? true : Boolean(attrs.auto_renew),
        provisionRef: `paymenter:${rid}`,
        metadata: {
          remotePaymenter: true,
          remoteServiceId: rid,
          remoteUrl: `${cfg.publicUrl}/services/${encodeURIComponent(rid)}`,
          remoteCurrency: String(attrs.currency_code || attrs.currency || "INR"),
        },
        createdAt: toSafeIso(attrs.created_at, fallbackIso),
        updatedAt: toSafeIso(attrs.updated_at, fallbackIso),
      });
    }
  }

  const invoices: PaymenterInvoice[] = [];
  if (invRes.ok && invRes.data) {
    const rawInvoices = Array.isArray(invRes.data.data)
      ? invRes.data.data
      : invRes.data.data
        ? [invRes.data.data]
        : [];
    for (const item of rawInvoices) {
      if (item.id === undefined || item.id === null) continue;
      const rid = String(item.id);
      const attrs = getJsonApiAttrs(item);
      const total = toSafeNumber(attrs.total ?? attrs.amount ?? 0);
      const dueIso = toSafeIso(attrs.due_at ?? attrs.due_date ?? attrs.created_at, fallbackIso);
      const paidIso = toSafeIso(attrs.paid_at, "") || undefined;
      const status = mapRemoteInvoiceStatus(attrs.status);
      const invNumber = String(attrs.number || attrs.invoice_number || `PAYM-${rid}`);
      invoices.push({
        id: `paym_inv_${rid}`,
        invoiceNumber: invNumber,
        userEmail: clean,
        userUid: uid,
        status,
        currency: "INR",
        subtotalInr: total,
        discountInr: 0,
        taxInr: 0,
        totalInr: total,
        dueDate: dueIso,
        paidAt: paidIso,
        paymentGateway: typeof attrs.gateway === "string" ? attrs.gateway : undefined,
        items: [
          {
            id: `paym_itm_${rid}`,
            invoiceId: `paym_inv_${rid}`,
            description: `Game Hosting Invoice #${invNumber}`,
            quantity: 1,
            unitPriceInr: total,
            totalInr: total,
          },
        ],
        createdAt: toSafeIso(attrs.created_at, fallbackIso),
        updatedAt: toSafeIso(attrs.updated_at, fallbackIso),
      });
    }
  }

  const tickets: PaymenterTicket[] = [];
  if (tktRes.ok && tktRes.data) {
    const rawTickets = Array.isArray(tktRes.data.data)
      ? tktRes.data.data
      : tktRes.data.data
        ? [tktRes.data.data]
        : [];
    for (const item of rawTickets) {
      if (item.id === undefined || item.id === null) continue;
      const rid = String(item.id);
      const attrs = getJsonApiAttrs(item);
      tickets.push({
        id: `paym_tkt_${rid}`,
        userEmail: clean,
        userUid: uid,
        subject: String(attrs.subject || `Support Ticket #${rid}`),
        department: mapRemoteTicketDepartment(attrs.department),
        priority: mapRemoteTicketPriority(attrs.priority),
        status: mapRemoteTicketStatus(attrs.status),
        messages: [],
        createdAt: toSafeIso(attrs.created_at, fallbackIso),
        updatedAt: toSafeIso(attrs.updated_at, fallbackIso),
      });
    }
  }

  return { ok: true, found: true, remoteUrl: cfg.publicUrl, services, invoices, tickets };
}

export interface ClientBillingDashboardData {
  email: string;
  userUid: string;
  memberStatus: PaymenterMemberStatus;
  suspendedReason?: string | undefined;
  source?: "remote" | "native";
  remoteConfigured?: boolean;
  kpis: {
    activeServices: number;
    suspendedServices: number;
    unpaidInvoicesCount: number;
    unpaidInvoices: number;
    unpaidInvoicesTotalInr: number;
    openTicketsCount: number;
    openTickets: number;
    coinsBalance: number;
    dueSoonCount?: number;
    nextRenewalAt?: string | null;
    nextDueDate?: string | null;
  };
  degraded?: boolean;
  degradedReason?: string | undefined;
  services: PaymenterService[];
  invoices: PaymenterInvoice[];
  tickets: PaymenterTicket[];
  gateways: PaymenterGatewayConfig[];
}

interface DiskPaymenterStore {
  members: Record<string, PaymenterMemberProfile>;
  services: PaymenterService[];
  invoices: PaymenterInvoice[];
  tickets: PaymenterTicket[];
  gateways: Record<string, { enabled: boolean; displayOrder: number; updatedBy?: string; updatedAt: string }>;
  nextInvoiceSeq: number;
  nextTicketSeq: number;
}

const DEFAULT_GATEWAY_META: Array<{
  id: PaymenterGatewayId;
  name: string;
  description: string;
  currency: "COINS" | "INR" | "USDT";
  feeLabel: string;
  displayOrder: number;
}> = [
  {
    id: "razorpay",
    name: "Razorpay (UPI, Cards & NetBanking)",
    description: "Instant checkout via Razorpay — UPI, Credit/Debit Cards, NetBanking & Wallets.",
    currency: "INR",
    feeLabel: "Standard PG Fee",
    displayOrder: 1,
  },
  {
    id: "sparrowx_coins",
    name: "Sparrow Credits",
    description: "Instant 1-click debit using prepaid account credits (1 Credit = ₹1 INR).",
    currency: "COINS",
    feeLabel: "0% Fee · Instant",
    displayOrder: 2,
  },
];

// ---------------------------------------------------------------------------
// Helpers & Billing Cycle Math
// ---------------------------------------------------------------------------

function normalizeEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}

function nowIso(): string {
  return new Date().toISOString();
}

function cycleToDays(cycle: PaymenterBillingCycle): number {
  switch (cycle) {
    case "quarterly":
      return 90;
    case "semiannual":
      return 180;
    case "annual":
      return 365;
    case "one_time":
      return 3650;
    default:
      return 30;
  }
}

function addDaysIso(baseIso: string, days: number): string {
  const baseMs = Number.isFinite(Date.parse(baseIso)) ? Date.parse(baseIso) : Date.now();
  return new Date(baseMs + days * 86_400_000).toISOString();
}

function normalizeServiceKey(raw: string): string {
  const k = String(raw || "").trim().toLowerCase();
  if (k === "netsec") return "shield";
  if (k === "api") return "gateway";
  return k || "infra";
}

export interface ServiceBackendSyncResult {
  backendSynced: boolean;
  backendNote: string;
}

function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
}

function formatInvoiceNumber(seq: number): string {
  const year = new Date().getUTCFullYear();
  return `SPX-INV-${year}-${String(seq).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Dual Persistence: PostgreSQL (prod) + Atomic JSON Store (fallback/tests)
// ---------------------------------------------------------------------------

let pgPool: pg.Pool | null = null;
let pgSchemaReady = false;
let pgBackoffUntil = 0;

function isPgConfigured(): boolean {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return false;
  return Boolean(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_HOST ||
      process.env.PGHOST ||
      process.env.POSTGRES_PASSWORD,
  );
}

async function getPgPool(): Promise<pg.Pool | null> {
  if (!isPgConfigured() || Date.now() < pgBackoffUntil) return null;
  if (!pgPool) {
    const connectionString = process.env.DATABASE_URL;
    pgPool = connectionString
      ? new Pool({ connectionString, max: 6, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 3_000 })
      : new Pool({
          host: process.env.POSTGRES_HOST || process.env.PGHOST || "127.0.0.1",
          port: Number(process.env.POSTGRES_PORT || process.env.PGPORT || 5432),
          user: process.env.POSTGRES_USER || process.env.PGUSER || "sparrowx",
          password: process.env.POSTGRES_PASSWORD || process.env.PGPASSWORD || "",
          database: process.env.POSTGRES_DB || process.env.PGDATABASE || "sparrowx_db",
          max: 6,
          idleTimeoutMillis: 20_000,
          connectionTimeoutMillis: 3_000,
        });
  }
  if (!pgSchemaReady) {
    try {
      await ensurePgTables(pgPool);
      pgSchemaReady = true;
    } catch {
      pgBackoffUntil = Date.now() + 20_000;
      return null;
    }
  }
  return pgPool;
}

async function ensurePgTables(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.p_member_profiles (
      email TEXT PRIMARY KEY,
      user_uid TEXT,
      full_name TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      suspended_reason TEXT,
      admin_notes TEXT,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.p_services (
      id TEXT PRIMARY KEY,
      user_email TEXT NOT NULL,
      user_uid TEXT,
      order_id TEXT,
      service_key TEXT NOT NULL,
      product_name TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      price_inr INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'pending',
      next_due_date TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
      cancellation_reason TEXT,
      provision_ref TEXT,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.p_invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT UNIQUE NOT NULL,
      user_email TEXT NOT NULL,
      user_uid TEXT,
      service_id TEXT,
      order_id TEXT,
      status TEXT NOT NULL DEFAULT 'unpaid',
      currency TEXT NOT NULL DEFAULT 'INR',
      subtotal_inr INTEGER NOT NULL DEFAULT 0,
      discount_inr INTEGER NOT NULL DEFAULT 0,
      tax_inr INTEGER NOT NULL DEFAULT 0,
      total_inr INTEGER NOT NULL DEFAULT 0,
      coupon_code TEXT,
      due_date TIMESTAMPTZ NOT NULL,
      paid_at TIMESTAMPTZ,
      payment_gateway TEXT,
      payment_ref TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.p_invoice_items (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES public.p_invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price_inr INTEGER NOT NULL DEFAULT 0,
      total_inr INTEGER NOT NULL DEFAULT 0,
      service_id TEXT
    );
    CREATE TABLE IF NOT EXISTS public.p_tickets (
      id TEXT PRIMARY KEY,
      ticket_number INTEGER NOT NULL,
      user_email TEXT NOT NULL,
      user_uid TEXT,
      user_name TEXT NOT NULL,
      subject TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'technical',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'open',
      service_id TEXT,
      assigned_admin TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.p_ticket_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES public.p_tickets(id) ON DELETE CASCADE,
      sender_email TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.p_gateway_settings (
      gateway_id TEXT PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      display_order INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function getStorePath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "sparrowx-paymenter-store.json");
}

function createEmptyStore(): DiskPaymenterStore {
  return {
    members: {},
    services: [],
    invoices: [],
    tickets: [],
    gateways: {},
    nextInvoiceSeq: 1001,
    nextTicketSeq: 101,
  };
}

function readDiskStore(): DiskPaymenterStore {
  const fp = getStorePath();
  try {
    if (!fs.existsSync(fp)) return createEmptyStore();
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<DiskPaymenterStore>;
    return {
      members: raw.members && typeof raw.members === "object" ? raw.members : {},
      services: Array.isArray(raw.services) ? raw.services : [],
      invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
      tickets: Array.isArray(raw.tickets) ? raw.tickets : [],
      gateways: raw.gateways && typeof raw.gateways === "object" ? raw.gateways : {},
      nextInvoiceSeq: typeof raw.nextInvoiceSeq === "number" ? raw.nextInvoiceSeq : 1001,
      nextTicketSeq: typeof raw.nextTicketSeq === "number" ? raw.nextTicketSeq : 101,
    };
  } catch {
    return createEmptyStore();
  }
}

function writeDiskStore(store: DiskPaymenterStore): void {
  const fp = getStorePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

let storeMutex: Promise<void> = Promise.resolve();
async function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = storeMutex;
  let release!: () => void;
  storeMutex = new Promise<void>((res) => {
    release = res;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function resetPaymenterStoreForTests(): void {
  const fp = getStorePath();
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

/** Synchronizes a single disk record asynchronously to PostgreSQL (best-effort mirror when PG is online). */
async function syncDiskToPgIfAvailable(task: (pool: pg.Pool) => Promise<void>): Promise<void> {
  const pool = await getPgPool();
  if (!pool) return;
  try {
    await task(pool);
  } catch {
    pgBackoffUntil = Date.now() + 20_000;
  }
}

async function upsertMemberPg(m: PaymenterMemberProfile): Promise<void> {
  await syncDiskToPgIfAvailable((pool) =>
    pool
      .query(
        `INSERT INTO public.p_member_profiles (email, user_uid, full_name, status, suspended_reason, admin_notes, last_login_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (email) DO UPDATE SET
           user_uid = EXCLUDED.user_uid,
           full_name = EXCLUDED.full_name,
           status = EXCLUDED.status,
           suspended_reason = EXCLUDED.suspended_reason,
           admin_notes = EXCLUDED.admin_notes,
           last_login_at = COALESCE(EXCLUDED.last_login_at, public.p_member_profiles.last_login_at),
           updated_at = EXCLUDED.updated_at`,
        [
          m.email,
          m.userUid,
          m.fullName,
          m.status,
          m.suspendedReason ?? null,
          m.adminNotes ?? null,
          m.lastLoginAt ?? null,
          m.createdAt,
          m.updatedAt,
        ],
      )
      .then(() => undefined),
  );
}

async function upsertServicePg(s: PaymenterService): Promise<void> {
  await syncDiskToPgIfAvailable((pool) =>
    pool
      .query(
        `INSERT INTO public.p_services (id, user_email, user_uid, order_id, service_key, product_name, plan_id, billing_cycle, price_inr, currency, status, next_due_date, expires_at, auto_renew, cancellation_reason, provision_ref, metadata_json, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           next_due_date = EXCLUDED.next_due_date,
           expires_at = EXCLUDED.expires_at,
           auto_renew = EXCLUDED.auto_renew,
           cancellation_reason = EXCLUDED.cancellation_reason,
           provision_ref = EXCLUDED.provision_ref,
           metadata_json = EXCLUDED.metadata_json,
           updated_at = EXCLUDED.updated_at`,
        [
          s.id,
          s.userEmail,
          s.userUid,
          s.orderId ?? null,
          s.serviceKey,
          s.productName,
          s.planId,
          s.billingCycle,
          s.priceInr,
          s.currency,
          s.status,
          s.nextDueDate ?? null,
          s.expiresAt ?? null,
          s.autoRenew,
          s.cancellationReason ?? null,
          s.provisionRef ?? null,
          JSON.stringify(s.metadata ?? {}),
          s.createdAt,
          s.updatedAt,
        ],
      )
      .then(() => undefined),
  );
}

async function upsertInvoicePg(inv: PaymenterInvoice): Promise<void> {
  await syncDiskToPgIfAvailable(async (pool) => {
    await pool.query(
      `INSERT INTO public.p_invoices (id, invoice_number, user_email, user_uid, service_id, order_id, status, currency, subtotal_inr, discount_inr, tax_inr, total_inr, coupon_code, due_date, paid_at, payment_gateway, payment_ref, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         discount_inr = EXCLUDED.discount_inr,
         tax_inr = EXCLUDED.tax_inr,
         total_inr = EXCLUDED.total_inr,
         coupon_code = EXCLUDED.coupon_code,
         paid_at = EXCLUDED.paid_at,
         payment_gateway = EXCLUDED.payment_gateway,
         payment_ref = EXCLUDED.payment_ref,
         order_id = EXCLUDED.order_id,
         updated_at = EXCLUDED.updated_at`,
      [
        inv.id,
        inv.invoiceNumber,
        inv.userEmail,
        inv.userUid,
        inv.serviceId ?? null,
        inv.orderId ?? null,
        inv.status,
        inv.currency,
        inv.subtotalInr,
        inv.discountInr,
        inv.taxInr,
        inv.totalInr,
        inv.couponCode ?? null,
        inv.dueDate,
        inv.paidAt ?? null,
        inv.paymentGateway ?? null,
        inv.paymentRef ?? null,
        inv.createdAt,
        inv.updatedAt,
      ],
    );
    for (const item of inv.items) {
      await pool.query(
        `INSERT INTO public.p_invoice_items (id, invoice_id, description, quantity, unit_price_inr, total_inr, service_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET
           description = EXCLUDED.description,
           quantity = EXCLUDED.quantity,
           unit_price_inr = EXCLUDED.unit_price_inr,
           total_inr = EXCLUDED.total_inr`,
        [item.id, inv.id, item.description, item.quantity, item.unitPriceInr, item.totalInr, item.serviceId ?? null],
      );
    }
  });
}

async function upsertTicketPg(t: PaymenterTicket): Promise<void> {
  await syncDiskToPgIfAvailable(async (pool) => {
    await pool.query(
      `INSERT INTO public.p_tickets (id, ticket_number, user_email, user_uid, user_name, subject, department, priority, status, service_id, assigned_admin, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET
         priority = EXCLUDED.priority,
         status = EXCLUDED.status,
         assigned_admin = EXCLUDED.assigned_admin,
         updated_at = EXCLUDED.updated_at`,
      [
        t.id,
        t.ticketNumber,
        t.userEmail,
        t.userUid,
        t.userName,
        t.subject,
        t.department,
        t.priority,
        t.status,
        t.serviceId ?? null,
        t.assignedAdmin ?? null,
        t.createdAt,
        t.updatedAt,
      ],
    );
    for (const msg of t.messages) {
      await pool.query(
        `INSERT INTO public.p_ticket_messages (id, ticket_id, sender_email, sender_name, sender_role, body, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [msg.id, t.id, msg.senderEmail, msg.senderName, msg.senderRole, msg.body, msg.createdAt],
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Member Governance
// ---------------------------------------------------------------------------

export async function getMemberProfile(email: string): Promise<PaymenterMemberProfile> {
  const clean = normalizeEmail(email);
  const store = readDiskStore();
  const existing = store.members[clean];
  if (existing) return existing;
  const ts = nowIso();
  return {
    email: clean,
    userUid: deriveFiveDigitUid(clean),
    fullName: clean.split("@")[0] || "Client",
    status: "active",
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function isMemberBlocked(
  email: string,
): Promise<{ blocked: boolean; status: PaymenterMemberStatus; reason?: string; message?: string }> {
  const profile = await getMemberProfile(email);
  if (profile.status === "active") return { blocked: false, status: "active" };
  const label = profile.status === "banned" ? "permanently banned" : "temporarily suspended";
  const reasonSuffix = profile.suspendedReason ? ` Reason: ${profile.suspendedReason}` : "";
  return {
    blocked: true,
    status: profile.status,
    ...(profile.suspendedReason ? { reason: profile.suspendedReason } : {}),
    message: `Your SparrowX account has been ${label}.${reasonSuffix} Contact support@sparrowx.net or open a Discord ticket for assistance.`,
  };
}

export async function recordMemberLogin(email: string, fullName?: string): Promise<PaymenterMemberProfile> {
  const clean = normalizeEmail(email);
  if (!clean) throw new Error("Email is required");
  return withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const existing = store.members[clean];
    const updated: PaymenterMemberProfile = existing
      ? {
          ...existing,
          fullName: fullName?.trim() || existing.fullName,
          lastLoginAt: ts,
          updatedAt: ts,
        }
      : {
          email: clean,
          userUid: deriveFiveDigitUid(clean),
          fullName: fullName?.trim() || clean.split("@")[0] || "Client",
          status: "active",
          lastLoginAt: ts,
          createdAt: ts,
          updatedAt: ts,
        };
    store.members[clean] = updated;
    writeDiskStore(store);
    await upsertMemberPg(updated);
    return updated;
  });
}

export async function updateMemberProfile(input: {
  email: string;
  fullName?: string | undefined;
  adminNotes?: string | undefined;
  status?: PaymenterMemberStatus | undefined;
  suspendedReason?: string | undefined;
}): Promise<PaymenterMemberProfile> {
  const clean = normalizeEmail(input.email);
  if (!clean || !clean.includes("@")) throw new Error("Valid member email is required.");
  return withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const prev = store.members[clean] ?? {
      email: clean,
      userUid: deriveFiveDigitUid(clean),
      fullName: clean.split("@")[0] || "Client",
      status: "active" as PaymenterMemberStatus,
      createdAt: ts,
      updatedAt: ts,
    };
    const next: PaymenterMemberProfile = {
      ...prev,
      fullName: input.fullName !== undefined ? input.fullName.trim().slice(0, 120) || prev.fullName : prev.fullName,
      adminNotes: input.adminNotes !== undefined ? input.adminNotes.trim().slice(0, 2000) : prev.adminNotes,
      status: input.status ?? prev.status,
      suspendedReason:
        input.status === "active"
          ? undefined
          : input.suspendedReason !== undefined
            ? input.suspendedReason.trim().slice(0, 300)
            : prev.suspendedReason,
      updatedAt: ts,
    };
    store.members[clean] = next;
    writeDiskStore(store);
    await upsertMemberPg(next);
    return next;
  });
}

export async function setMemberStatus(
  email: string,
  status: PaymenterMemberStatus,
  reason?: string,
): Promise<PaymenterMemberProfile> {
  return updateMemberProfile({ email, status, suspendedReason: reason });
}

export async function listAdminMembers(
  search?: string,
  statusFilter?: PaymenterMemberStatus | "all",
): Promise<PaymenterAdminMemberSummary[]> {
  const store = readDiskStore();
  const byEmail = new Map<string, PaymenterAdminMemberSummary>();

  try {
    const { adminListUsersWithCoins } = await import("@/services/billing/server/sparrowx-wallet.server");
    const walletUsers = await adminListUsersWithCoins();
    for (const u of walletUsers) {
      const clean = normalizeEmail(u.email);
      if (!clean) continue;
      const profile = store.members[clean];
      byEmail.set(clean, {
        uid: normalizeFiveDigitUid(u.uid) || deriveFiveDigitUid(clean),
        email: clean,
        fullName: profile?.fullName || u.fullName || clean.split("@")[0] || "Client",
        role: u.role,
        status: profile?.status ?? "active",
        ...(profile?.suspendedReason ? { suspendedReason: profile.suspendedReason } : {}),
        ...(profile?.adminNotes ? { adminNotes: profile.adminNotes } : {}),
        coins: u.coins,
        activeServicesCount: 0,
        totalServicesCount: 0,
        unpaidInvoicesCount: 0,
        openTicketsCount: 0,
        totalSpentInr: 0,
        ...(profile?.lastLoginAt ? { lastLoginAt: profile.lastLoginAt } : {}),
        createdAt: profile?.createdAt || u.createdAt || nowIso(),
        source: u.source,
      });
    }
  } catch {
    // Wallet store optional during isolated tests
  }

  // Merge any emails known to Paymenter profiles, services, invoices, or tickets
  const touchMember = (email: string, fallbackName?: string) => {
    const clean = normalizeEmail(email);
    if (!clean) return;
    if (byEmail.has(clean)) return;
    const profile = store.members[clean];
    byEmail.set(clean, {
      uid: profile?.userUid || deriveFiveDigitUid(clean),
      email: clean,
      fullName: profile?.fullName || fallbackName || clean.split("@")[0] || "Client",
      role: "client",
      status: profile?.status ?? "active",
      ...(profile?.suspendedReason ? { suspendedReason: profile.suspendedReason } : {}),
      ...(profile?.adminNotes ? { adminNotes: profile.adminNotes } : {}),
      coins: 0,
      activeServicesCount: 0,
      totalServicesCount: 0,
      unpaidInvoicesCount: 0,
      openTicketsCount: 0,
      totalSpentInr: 0,
      ...(profile?.lastLoginAt ? { lastLoginAt: profile.lastLoginAt } : {}),
      createdAt: profile?.createdAt || nowIso(),
      source: "ledger",
    });
  };

  for (const m of Object.values(store.members)) touchMember(m.email, m.fullName);
  for (const s of store.services) {
    touchMember(s.userEmail);
    const row = byEmail.get(normalizeEmail(s.userEmail));
    if (!row) continue;
    row.totalServicesCount += 1;
    if (s.status === "active") row.activeServicesCount += 1;
  }
  for (const inv of store.invoices) {
    touchMember(inv.userEmail);
    const row = byEmail.get(normalizeEmail(inv.userEmail));
    if (!row) continue;
    if (inv.status === "unpaid" || inv.status === "overdue") row.unpaidInvoicesCount += 1;
    if (inv.status === "paid") row.totalSpentInr += inv.totalInr;
  }
  for (const t of store.tickets) {
    touchMember(t.userEmail, t.userName);
    const row = byEmail.get(normalizeEmail(t.userEmail));
    if (!row) continue;
    if (t.status !== "closed") row.openTicketsCount += 1;
  }

  let rows = Array.from(byEmail.values());
  if (statusFilter && statusFilter !== "all") {
    rows = rows.filter((r) => r.status === statusFilter);
  }
  const q = String(search || "").trim().toLowerCase().replace(/^#/, "");
  if (q) {
    rows = rows.filter(
      (r) =>
        r.email.includes(q) ||
        r.uid.toLowerCase().includes(q) ||
        r.fullName.toLowerCase().includes(q) ||
        r.role.includes(q) ||
        r.status.includes(q),
    );
  }
  return rows.sort((a, b) => (b.lastLoginAt || b.createdAt).localeCompare(a.lastLoginAt || a.createdAt));
}

// ---------------------------------------------------------------------------
// Services Lifecycle
// ---------------------------------------------------------------------------

export async function listServicesForEmail(email: string): Promise<PaymenterService[]> {
  const clean = normalizeEmail(email);
  await reconcileTerminatedInfraPaymenterServices(clean).catch(() => 0);
  const native = readDiskStore().services.filter((s) => normalizeEmail(s.userEmail) === clean);
  const remote = await fetchRemotePaymenterUserData(clean).catch(() => null);
  const merged = [...native];
  if (remote?.ok && remote.services.length > 0) {
    const seen = new Set(merged.map((s) => s.provisionRef || s.id));
    for (const rsvc of remote.services) {
      const key = rsvc.provisionRef || rsvc.id;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(rsvc);
      }
    }
  }
  return merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listAllServices(filters?: {
  status?: PaymenterServiceStatus | "all" | undefined;
  serviceKey?: string | undefined;
  q?: string | undefined;
}): Promise<PaymenterService[]> {
  let rows = readDiskStore().services.slice();
  if (filters?.status && filters.status !== "all") {
    rows = rows.filter((s) => s.status === filters.status);
  }
  if (filters?.serviceKey && filters.serviceKey !== "all") {
    const sk = normalizeServiceKey(filters.serviceKey);
    rows = rows.filter((s) => s.serviceKey === sk);
  }
  const q = String(filters?.q || "").trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.userEmail.includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        s.serviceKey.includes(q),
    );
  }
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getServiceById(id: string): Promise<PaymenterService | null> {
  return readDiskStore().services.find((s) => s.id === id) ?? null;
}

export async function adminGrantOrCreateServiceWithSync(input: {
  email: string;
  serviceKey: string;
  productName: string;
  planId?: string | undefined;
  billingCycle?: PaymenterBillingCycle | undefined;
  priceInr?: number | undefined;
  status?: PaymenterServiceStatus | undefined;
  durationDays?: number | undefined;
  autoRenew?: boolean | undefined;
  orderId?: string | undefined;
  provisionRef?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  actorEmail?: string | undefined;
}): Promise<{ service: PaymenterService; backendSynced: boolean; backendNote: string }> {
  const clean = normalizeEmail(input.email);
  if (!clean || !clean.includes("@")) throw new Error("Valid user email is required.");
  const svc = await withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const cycle = input.billingCycle ?? "monthly";
    const days = Math.max(1, Math.min(3650, input.durationDays ?? cycleToDays(cycle)));
    const status = input.status ?? "active";
    const expiresAt = status === "active" ? addDaysIso(ts, days) : undefined;
    const created: PaymenterService = {
      id: generateId("SVC"),
      userEmail: clean,
      userUid: deriveFiveDigitUid(clean),
      ...(input.orderId ? { orderId: input.orderId } : {}),
      serviceKey: normalizeServiceKey(input.serviceKey),
      productName: input.productName.trim().slice(0, 140) || "SparrowX Service",
      planId: (input.planId || "custom").trim().slice(0, 80),
      billingCycle: cycle,
      priceInr: Math.max(0, Math.round(Number(input.priceInr) || 0)),
      currency: "INR",
      status,
      ...(expiresAt ? { nextDueDate: expiresAt, expiresAt } : {}),
      autoRenew: input.autoRenew ?? true,
      ...(input.provisionRef ? { provisionRef: input.provisionRef } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    store.services.unshift(created);
    writeDiskStore(store);
    return created;
  });

  await upsertServicePg(svc);
  const sync =
    svc.status === "active"
      ? await syncServiceLifecycleToBackend(svc, svc.status, {
          actorEmail: input.actorEmail,
          hasOtherActiveSameKey: false,
        })
      : { backendSynced: false, backendNote: `Service created in ${svc.status} state.` };
  return { service: svc, ...sync };
}

export async function adminGrantOrCreateService(input: {
  email: string;
  serviceKey: string;
  productName: string;
  planId?: string | undefined;
  billingCycle?: PaymenterBillingCycle | undefined;
  priceInr?: number | undefined;
  status?: PaymenterServiceStatus | undefined;
  durationDays?: number | undefined;
  autoRenew?: boolean | undefined;
  orderId?: string | undefined;
  provisionRef?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
}): Promise<PaymenterService> {
  const res = await adminGrantOrCreateServiceWithSync(input);
  return res.service;
}

export async function updateServiceStatusWithSync(
  id: string,
  status: PaymenterServiceStatus,
  opts?: {
    extendDays?: number | undefined;
    cancellationReason?: string | undefined;
    autoRenew?: boolean | undefined;
    actorEmail?: string | undefined;
  },
): Promise<{ service: PaymenterService; backendSynced: boolean; backendNote: string }> {
  const { svcSnapshot, hasOtherActiveSameKey } = await withStoreLock(async () => {
    const store = readDiskStore();
    const svc = store.services.find((s) => s.id === id);
    if (!svc) throw new Error("Service not found.");
    const ts = nowIso();
    svc.status = status;
    if (opts?.extendDays && opts.extendDays > 0) {
      const base =
        svc.expiresAt && Date.parse(svc.expiresAt) > Date.now() ? svc.expiresAt : ts;
      const next = addDaysIso(base, opts.extendDays);
      svc.expiresAt = next;
      svc.nextDueDate = next;
    } else if (status === "active" && (!svc.expiresAt || Date.parse(svc.expiresAt) <= Date.now())) {
      const next = addDaysIso(ts, cycleToDays(svc.billingCycle));
      svc.expiresAt = next;
      svc.nextDueDate = next;
    }
    if (status === "cancelled" || status === "terminated") {
      svc.autoRenew = false;
    }
    if (opts?.cancellationReason !== undefined) {
      svc.cancellationReason = opts.cancellationReason.trim().slice(0, 300);
    }
    if (opts?.autoRenew !== undefined) {
      svc.autoRenew = opts.autoRenew;
    }
    svc.updatedAt = ts;
    writeDiskStore(store);

    const key = normalizeServiceKey(svc.serviceKey);
    const cleanEmail = normalizeEmail(svc.userEmail);
    const otherActive = store.services.some(
      (other) =>
        other.id !== svc.id &&
        normalizeEmail(other.userEmail) === cleanEmail &&
        normalizeServiceKey(other.serviceKey) === key &&
        other.status === "active" &&
        (!other.expiresAt || Date.parse(other.expiresAt) > Date.now()),
    );
    return { svcSnapshot: { ...svc }, hasOtherActiveSameKey: otherActive };
  });

  await upsertServicePg(svcSnapshot);
  const sync = await syncServiceLifecycleToBackend(svcSnapshot, svcSnapshot.status, {
    actorEmail: opts?.actorEmail,
    hasOtherActiveSameKey,
  });
  return { service: svcSnapshot, ...sync };
}

export async function updateServiceStatus(
  id: string,
  status: PaymenterServiceStatus,
  opts?: { extendDays?: number | undefined; cancellationReason?: string | undefined; autoRenew?: boolean | undefined },
): Promise<PaymenterService> {
  const res = await updateServiceStatusWithSync(id, status, opts);
  return res.service;
}

export async function toggleServiceAutoRenew(
  id: string,
  email: string,
  autoRenew: boolean,
): Promise<PaymenterService> {
  if (id.startsWith("paym_svc_")) {
    const cfg = getPaymenterRemoteConfig();
    const rid = id.slice("paym_svc_".length);
    const portalLink = cfg ? `${cfg.publicUrl}/services/${encodeURIComponent(rid)}` : "https://game.sparrowx.net";
    throw new Error(`This game subscription is managed at ${portalLink}. Open it to update auto-renew.`);
  }
  const clean = normalizeEmail(email);
  return withStoreLock(async () => {
    const store = readDiskStore();
    const svc = store.services.find((s) => s.id === id);
    if (!svc) throw new Error("Service not found.");
    if (normalizeEmail(svc.userEmail) !== clean) throw new Error("Forbidden: service belongs to another account.");
    if (svc.status === "cancelled" || svc.status === "terminated") {
      throw new Error(`Cannot change auto-renew on a ${svc.status} service.`);
    }
    svc.autoRenew = Boolean(autoRenew);
    svc.updatedAt = nowIso();
    writeDiskStore(store);
    await upsertServicePg(svc);
    return svc;
  });
}

export async function requestServiceCancellation(
  id: string,
  email: string,
  reason: string,
): Promise<PaymenterService> {
  if (id.startsWith("paym_svc_")) {
    const cfg = getPaymenterRemoteConfig();
    const rid = id.slice("paym_svc_".length);
    const portalLink = cfg ? `${cfg.publicUrl}/services/${encodeURIComponent(rid)}` : "https://game.sparrowx.net";
    throw new Error(`This game subscription is managed at ${portalLink}. Open it to request cancellation.`);
  }
  const clean = normalizeEmail(email);
  const { svcSnapshot, hasOtherActiveSameKey } = await withStoreLock(async () => {
    const store = readDiskStore();
    const svc = store.services.find((s) => s.id === id);
    if (!svc) throw new Error("Service not found.");
    if (normalizeEmail(svc.userEmail) !== clean) throw new Error("Forbidden: service belongs to another account.");
    if (svc.status === "terminated") {
      throw new Error("Service is already terminated.");
    }
    svc.status = "cancelled";
    svc.autoRenew = false;
    svc.cancellationReason = reason.trim().slice(0, 300) || "Requested by client";
    svc.updatedAt = nowIso();
    writeDiskStore(store);

    const key = normalizeServiceKey(svc.serviceKey);
    const otherActive = store.services.some(
      (other) =>
        other.id !== svc.id &&
        normalizeEmail(other.userEmail) === clean &&
        normalizeServiceKey(other.serviceKey) === key &&
        other.status === "active" &&
        (!other.expiresAt || Date.parse(other.expiresAt) > Date.now()),
    );
    return { svcSnapshot: { ...svc }, hasOtherActiveSameKey: otherActive };
  });
  await upsertServicePg(svcSnapshot);
  await syncServiceLifecycleToBackend(svcSnapshot, "cancelled", {
    actorEmail: clean,
    hasOtherActiveSameKey,
  });
  return svcSnapshot;
}

// ---------------------------------------------------------------------------
// Invoices & Invoice Items
// ---------------------------------------------------------------------------

export async function listInvoicesForEmail(email: string): Promise<PaymenterInvoice[]> {
  const clean = normalizeEmail(email);
  return readDiskStore()
    .invoices.filter((i) => normalizeEmail(i.userEmail) === clean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listAllInvoices(filters?: {
  status?: PaymenterInvoiceStatus | "all" | undefined;
  q?: string | undefined;
}): Promise<PaymenterInvoice[]> {
  let rows = readDiskStore().invoices.slice();
  if (filters?.status && filters.status !== "all") {
    rows = rows.filter((i) => i.status === filters.status);
  }
  const q = String(filters?.q || "").trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (i) =>
        i.id.toLowerCase().includes(q) ||
        i.invoiceNumber.toLowerCase().includes(q) ||
        i.userEmail.includes(q) ||
        i.items.some((it) => it.description.toLowerCase().includes(q)),
    );
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getInvoiceById(id: string): Promise<PaymenterInvoice | null> {
  return readDiskStore().invoices.find((i) => i.id === id || i.invoiceNumber === id) ?? null;
}

export async function createInvoice(input: {
  email: string;
  serviceId?: string | undefined;
  orderId?: string | undefined;
  dueDate?: string | undefined;
  status?: PaymenterInvoiceStatus | undefined;
  discountInr?: number | undefined;
  taxInr?: number | undefined;
  couponCode?: string | undefined;
  paymentGateway?: string | undefined;
  paymentRef?: string | undefined;
  items: Array<{
    description: string;
    quantity?: number | undefined;
    unitPriceInr: number;
    serviceId?: string | undefined;
  }>;
}): Promise<PaymenterInvoice> {
  const clean = normalizeEmail(input.email);
  if (!clean || !clean.includes("@")) throw new Error("Valid customer email is required.");
  if (!input.items.length) throw new Error("Invoice requires at least one line item.");
  return withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const invoiceId = generateId("INV");
    const items: PaymenterInvoiceItem[] = input.items.map((it) => {
      const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
      const unit = Math.max(0, Math.round(Number(it.unitPriceInr) || 0));
      return {
        id: generateId("ITM"),
        invoiceId,
        description: it.description.trim().slice(0, 240) || "SparrowX Service",
        quantity: qty,
        unitPriceInr: unit,
        totalInr: qty * unit,
        ...(it.serviceId || input.serviceId ? { serviceId: it.serviceId || input.serviceId } : {}),
      };
    });
    const subtotalInr = items.reduce((s, it) => s + it.totalInr, 0);
    const discountInr = Math.max(0, Math.min(subtotalInr, Math.round(Number(input.discountInr) || 0)));
    const taxInr = Math.max(0, Math.round(Number(input.taxInr) || 0));
    const totalInr = Math.max(0, subtotalInr - discountInr + taxInr);
    const status = input.status ?? "unpaid";

    const inv: PaymenterInvoice = {
      id: invoiceId,
      invoiceNumber: formatInvoiceNumber(store.nextInvoiceSeq++),
      userEmail: clean,
      userUid: deriveFiveDigitUid(clean),
      ...(input.serviceId ? { serviceId: input.serviceId } : {}),
      ...(input.orderId ? { orderId: input.orderId } : {}),
      status,
      currency: "INR",
      subtotalInr,
      discountInr,
      taxInr,
      totalInr,
      ...(input.couponCode ? { couponCode: input.couponCode } : {}),
      dueDate: input.dueDate || addDaysIso(ts, 7),
      ...(status === "paid" ? { paidAt: ts } : {}),
      ...(input.paymentGateway ? { paymentGateway: input.paymentGateway } : {}),
      ...(input.paymentRef ? { paymentRef: input.paymentRef } : {}),
      items,
      createdAt: ts,
      updatedAt: ts,
    };
    store.invoices.unshift(inv);
    writeDiskStore(store);
    await upsertInvoicePg(inv);
    return inv;
  });
}

export async function createRenewalInvoiceForService(
  serviceId: string,
  callerEmail?: string,
): Promise<PaymenterInvoice> {
  if (serviceId.startsWith("paym_svc_")) {
    const cfg = getPaymenterRemoteConfig();
    const rid = serviceId.slice("paym_svc_".length);
    const portalLink = cfg ? `${cfg.publicUrl}/services/${encodeURIComponent(rid)}` : "https://game.sparrowx.net";
    throw new Error(`This game subscription is renewed at ${portalLink}. Open it to pay or renew.`);
  }
  return withStoreLock(async () => {
    const store = readDiskStore();
    const svc = store.services.find((s) => s.id === serviceId);
    if (!svc) throw new Error("Service not found.");
    if (callerEmail && normalizeEmail(svc.userEmail) !== normalizeEmail(callerEmail)) {
      throw new Error("Forbidden: service belongs to another account.");
    }
    if (svc.status === "cancelled" || svc.status === "terminated") {
      throw new Error(`Cannot create a renewal invoice for a ${svc.status} service.`);
    }
    const existing = store.invoices.find(
      (inv) => inv.serviceId === svc.id && (inv.status === "unpaid" || inv.status === "overdue"),
    );
    if (existing) return existing;

    const ts = nowIso();
    const invoiceId = generateId("INV");
    const unit = Math.max(0, Math.round(Number(svc.priceInr) || 0));
    const item: PaymenterInvoiceItem = {
      id: generateId("ITM"),
      invoiceId,
      description: `${svc.productName} (${svc.billingCycle} renewal)`,
      quantity: 1,
      unitPriceInr: unit,
      totalInr: unit,
      serviceId: svc.id,
    };
    const inv: PaymenterInvoice = {
      id: invoiceId,
      invoiceNumber: formatInvoiceNumber(store.nextInvoiceSeq++),
      userEmail: normalizeEmail(svc.userEmail),
      userUid: deriveFiveDigitUid(svc.userEmail),
      serviceId: svc.id,
      status: "unpaid",
      currency: "INR",
      subtotalInr: unit,
      discountInr: 0,
      taxInr: 0,
      totalInr: unit,
      dueDate: svc.nextDueDate || addDaysIso(ts, 7),
      items: [item],
      createdAt: ts,
      updatedAt: ts,
    };
    store.invoices.unshift(inv);
    writeDiskStore(store);
    await upsertInvoicePg(inv);
    return inv;
  });
}

export async function applyCouponToInvoice(
  invoiceId: string,
  callerEmail: string,
  rawCode: string,
): Promise<PaymenterInvoice> {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!code) throw new Error("Enter a coupon code.");
  const clean = normalizeEmail(callerEmail);

  let matchedPromo: {
    rewardType: "coins" | "percent_discount" | "flat_discount";
    coins: number;
    discountPercent: number;
    discountFlat: number;
  } | null = null;
  try {
    const { listPromoCodes } = await import("@/services/billing/server/promo-codes.server");
    const promos = await listPromoCodes();
    const match = promos.find((p) => p.code.toUpperCase() === code && p.active);
    if (match) {
      if (match.expiresAt && Date.parse(match.expiresAt) < Date.now()) {
        throw new Error("This coupon code has expired.");
      }
      if (match.maxUses !== null && match.maxUses > 0 && match.usesCount >= match.maxUses) {
        throw new Error("This coupon code has reached its redemption limit.");
      }
      matchedPromo = {
        rewardType: match.rewardType,
        coins: Math.max(0, Math.round(Number(match.coins) || 0)),
        discountPercent: Math.max(0, Math.min(100, Math.round(Number(match.discountPercent) || 0))),
        discountFlat: Math.max(0, Math.round(Number(match.discountFlat) || 0)),
      };
    }
  } catch (err) {
    if (err instanceof Error && /expired|limit/i.test(err.message)) throw err;
  }

  if (!matchedPromo) {
    throw new Error("Invalid or inactive coupon code.");
  }

  return withStoreLock(async () => {
    const store = readDiskStore();
    const inv = store.invoices.find((i) => i.id === invoiceId || i.invoiceNumber === invoiceId);
    if (!inv) throw new Error("Invoice not found.");
    if (normalizeEmail(inv.userEmail) !== clean) throw new Error("Forbidden: invoice belongs to another account.");
    if (inv.status !== "unpaid" && inv.status !== "overdue") {
      throw new Error("Coupons can only be applied to unpaid invoices.");
    }
    const rawDiscount =
      matchedPromo.rewardType === "percent_discount"
        ? Math.round((inv.subtotalInr * matchedPromo.discountPercent) / 100)
        : matchedPromo.rewardType === "flat_discount"
          ? matchedPromo.discountFlat
          : matchedPromo.coins;
    if (rawDiscount <= 0) {
      throw new Error("Invalid or inactive coupon code.");
    }
    const capped = Math.min(inv.subtotalInr, rawDiscount);
    inv.couponCode = code;
    inv.discountInr = capped;
    inv.totalInr = Math.max(0, inv.subtotalInr - capped + inv.taxInr);
    inv.updatedAt = nowIso();
    writeDiskStore(store);
    await upsertInvoicePg(inv);
    return inv;
  });
}

function activateLinkedServiceInStore(
  store: DiskPaymenterStore,
  inv: PaymenterInvoice,
  ts: string,
  wasAlreadyPaid = false,
): PaymenterService | null {
  const targetServiceId = inv.serviceId || inv.items.find((it) => it.serviceId)?.serviceId;
  const svc = targetServiceId
    ? store.services.find((s) => s.id === targetServiceId)
    : inv.orderId
      ? store.services.find((s) => s.orderId === inv.orderId)
      : null;
  if (!svc) return null;
  if (wasAlreadyPaid && svc.status === "active") {
    return svc;
  }
  const baseIso = svc.expiresAt && Date.parse(svc.expiresAt) > Date.now() ? svc.expiresAt : ts;
  const nextExpiry = addDaysIso(baseIso, cycleToDays(svc.billingCycle));
  svc.status = "active";
  svc.expiresAt = nextExpiry;
  svc.nextDueDate = nextExpiry;
  svc.updatedAt = ts;
  return svc;
}

function extractPteroServerIdFromService(svc: PaymenterService): number | null {
  const metaId = Number(svc.metadata?.pteroServerId);
  if (Number.isInteger(metaId) && metaId > 0) return metaId;
  const m = String(svc.provisionRef || "").match(/^ptero:(\d+)$/i);
  if (m?.[1]) {
    const parsed = Number(m[1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function extractInfraCandidateRef(svc: PaymenterService): { serverId?: string; vmid?: number } {
  const metaServerId =
    typeof svc.metadata?.infraServerId === "string"
      ? svc.metadata.infraServerId.trim()
      : typeof svc.metadata?.serverId === "string"
        ? svc.metadata.serverId.trim()
        : "";
  const ref = String(svc.provisionRef || "").trim();
  const cleanRef = ref && !/^ptero:/i.test(ref) ? ref : "";

  const metaVmid = Number(svc.metadata?.vmid);
  let vmid: number | undefined = Number.isInteger(metaVmid) && metaVmid > 0 ? metaVmid : undefined;
  if (!vmid && cleanRef) {
    const m = cleanRef.match(/^(?:vmid:|pve-[^-]+-)(\d+)$/i);
    if (m?.[1]) {
      const parsed = Number(m[1]);
      if (Number.isInteger(parsed) && parsed > 0) vmid = parsed;
    }
  }

  const serverId = metaServerId || (cleanRef && !/^vmid:/i.test(cleanRef) ? cleanRef : undefined);
  return {
    ...(serverId ? { serverId } : {}),
    ...(vmid ? { vmid } : {}),
  };
}

export async function syncServiceLifecycleToBackend(
  svc: PaymenterService,
  targetStatus: PaymenterServiceStatus,
  opts?: { actorEmail?: string | undefined; hasOtherActiveSameKey?: boolean | undefined },
): Promise<ServiceBackendSyncResult> {
  const key = normalizeServiceKey(svc.serviceKey);
  const actorEmail = opts?.actorEmail?.trim() || "system";
  const hasOtherActiveSameKey = Boolean(opts?.hasOtherActiveSameKey);

  // 1. Authoritative entitlement synchronization (immediate access grant/revocation)
  let entitlementSynced = false;
  try {
    const { isEntitledService, upsertEntitlementGrant } = await import("@/services/billing/server/entitlements.server");
    if (isEntitledService(key)) {
      if (targetStatus === "active") {
        upsertEntitlementGrant({
          email: svc.userEmail,
          service: key,
          active: true,
          plan: svc.productName,
          expiresAt: svc.expiresAt,
          note: `Activated via Paymenter service ${svc.id}`,
          grantedBy: actorEmail,
        });
        entitlementSynced = true;
      } else if (
        (targetStatus === "suspended" || targetStatus === "terminated" || targetStatus === "cancelled") &&
        !hasOtherActiveSameKey
      ) {
        upsertEntitlementGrant({
          email: svc.userEmail,
          service: key,
          active: false,
          plan: svc.productName,
          note: `Revoked (${targetStatus}) via Paymenter service ${svc.id}`,
          grantedBy: actorEmail,
        });
        entitlementSynced = true;
      }
    }
  } catch {
    // Non-fatal entitlement sync fallback
  }

  // 2. Cloud Infra (Proxmox KVM VPS/VDS via real node `spa`)
  if (key === "infra") {
    if (targetStatus === "pending") {
      return {
        backendSynced: false,
        backendNote: "Infra service set to pending; no Proxmox VM power change executed.",
      };
    }

    const proxmoxAction: "start" | "stop" | "terminate" =
      targetStatus === "terminated"
        ? "terminate"
        : targetStatus === "suspended" || targetStatus === "cancelled"
          ? "stop"
          : "start";

    try {
      const proxmox = await import("@/services/infra/server/proxmox.server");
      const candidate = extractInfraCandidateRef(svc);
      let linkedServerId: string | null = null;

      if (candidate.serverId) {
        const direct = await proxmox.getManagedInfraServerById(candidate.serverId).catch(() => null);
        if (direct) linkedServerId = direct.id;
      }

      if (!linkedServerId) {
        const listed = await proxmox
          .listManagedInfraServers({ suppressQueueDrain: true })
          .catch(() => ({ servers: [] }));
        const cleanEmail = normalizeEmail(svc.userEmail);
        const byRefOrVmid = listed.servers.find(
          (s) =>
            (candidate.serverId && s.id === candidate.serverId) ||
            (candidate.vmid !== undefined && s.vmid === candidate.vmid),
        );
        if (byRefOrVmid) {
          linkedServerId = byRefOrVmid.id;
        } else {
          const ownedMatches = listed.servers.filter(
            (s) =>
              s.subscriptionStatus !== "terminated" &&
              Boolean(s.ownerEmail) &&
              normalizeEmail(s.ownerEmail!) === cleanEmail &&
              (s.planId === svc.planId ||
                s.name.toLowerCase() === svc.productName.toLowerCase() ||
                s.hostname.toLowerCase() === svc.productName.toLowerCase()),
          );
          if (ownedMatches.length === 1 && ownedMatches[0]) {
            linkedServerId = ownedMatches[0].id;
          }
        }
      }

      if (!linkedServerId && candidate.serverId) {
        // Still attempt direct action in case a test/mock handles serverId directly
        linkedServerId = candidate.serverId;
      }

      if (!linkedServerId) {
        return {
          backendSynced: false,
          backendNote:
            targetStatus === "active"
              ? "Service marked active (awaiting Proxmox VM provisioning)."
              : "No provisioned Proxmox VM linked to this service; billing & entitlement state updated.",
        };
      }

      const res = await proxmox.executeServerAction(
        { serverId: linkedServerId, action: proxmoxAction },
        { email: actorEmail, isAdmin: true },
      );

      if (res.ok) {
        return {
          backendSynced: true,
          backendNote:
            res.message || `Proxmox VM ${linkedServerId} ${proxmoxAction} executed on node spa.`,
        };
      }
      if (res.statusCode === 410 || res.statusCode === 404) {
        return {
          backendSynced: true,
          backendNote:
            res.message ||
            `Proxmox VM ${linkedServerId} already absent/terminated; billing state synchronized.`,
        };
      }
      if (res.statusCode === 409 && targetStatus === "active") {
        return {
          backendSynced: false,
          backendNote:
            res.message || `Service marked active; Proxmox VM ${linkedServerId} is awaiting provisioning.`,
        };
      }
      return {
        backendSynced: false,
        backendNote:
          res.message || `Proxmox ${proxmoxAction} could not be executed; billing state updated.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Proxmox backend error";
      return {
        backendSynced: false,
        backendNote: `Proxmox ${proxmoxAction} skipped (${msg}); billing & entitlement state updated.`,
      };
    }
  }

  // 3. Game Hosting (Pterodactyl Application API + PG subscriptions)
  if (key === "game") {
    const pteroServerId = extractPteroServerIdFromService(svc);
    const subId =
      typeof svc.metadata?.subscriptionId === "string" ? svc.metadata.subscriptionId.trim() : "";

    if (subId && integrations().database) {
      try {
        const db = await import("@/services/database/server/db.server");
        if (targetStatus === "active") {
          await db
            .updateSubscription(subId, {
              status: "active",
              ...(svc.expiresAt ? { expires_at: svc.expiresAt } : {}),
            })
            .catch(() => {});
        } else if (targetStatus === "suspended") {
          await db.updateSubscription(subId, { status: "expired" }).catch(() => {});
        } else if (targetStatus === "cancelled" || targetStatus === "terminated") {
          await db.updateSubscription(subId, { status: "cancelled" }).catch(() => {});
        }
      } catch {
        // Non-fatal PG subscription mirror
      }
    }

    if (targetStatus === "pending") {
      return {
        backendSynced: false,
        backendNote: "Game service set to pending; no Pterodactyl action executed.",
      };
    }

    if (!pteroServerId) {
      return {
        backendSynced: false,
        backendNote:
          "No Pterodactyl server ID linked to this service; billing & entitlement state updated.",
      };
    }

    try {
      const ptero = await import("@/services/game/server/ptero.server");
      if (targetStatus === "suspended" || targetStatus === "cancelled") {
        await ptero.suspendServer(pteroServerId);
        return {
          backendSynced: true,
          backendNote: `Pterodactyl server #${pteroServerId} suspended.`,
        };
      }
      if (targetStatus === "active") {
        await ptero.unsuspendServer(pteroServerId);
        return {
          backendSynced: true,
          backendNote: `Pterodactyl server #${pteroServerId} unsuspended and active.`,
        };
      }
      if (targetStatus === "terminated") {
        await ptero.deleteServer(pteroServerId);
        return {
          backendSynced: true,
          backendNote: `Pterodactyl server #${pteroServerId} deleted.`,
        };
      }
    } catch (err) {
      const status =
        err && typeof err === "object" && "status" in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      const msg = err instanceof Error ? err.message : String(err);
      if (status === 404 || /404|not found/i.test(msg)) {
        return {
          backendSynced: true,
          backendNote: `Pterodactyl server #${pteroServerId} was already deleted or not found; billing state synchronized.`,
        };
      }
      return {
        backendSynced: false,
        backendNote: `Pterodactyl sync failed (${msg}); billing & entitlement state updated.`,
      };
    }
  }

  // 4. Entitlement-managed services (db, deploy, shield, drop, ai, gateway/api, agents, dpdp)
  if (targetStatus === "active") {
    return {
      backendSynced: entitlementSynced,
      backendNote: entitlementSynced
        ? `Entitlement for ${key} activated for ${svc.userEmail}.`
        : `Service ${key} marked active.`,
    };
  }
  if (targetStatus === "suspended" || targetStatus === "terminated" || targetStatus === "cancelled") {
    return {
      backendSynced: true,
      backendNote: hasOtherActiveSameKey
        ? `Service marked ${targetStatus}; user retains ${key} entitlement via another active service.`
        : `Entitlement for ${key} revoked (${targetStatus}) for ${svc.userEmail}.`,
    };
  }
  return {
    backendSynced: false,
    backendNote: `Service ${key} set to ${targetStatus}.`,
  };
}

/**
 * One-way sync invoked when a Cloud Infra VPS/VDS is permanently terminated from
 * the Proxmox/Infra dashboard. Marks linked Paymenter `infra` service records
 * terminated, disables auto-renew, and cancels open unpaid/overdue renewal
 * invoices while preserving historical paid invoices.
 */
export async function markInfraPaymenterServicesTerminated(input: {
  serverId: string;
  ownerEmail?: string | undefined;
  vmid?: number | undefined;
  orderId?: string | undefined;
  reason?: string | undefined;
}): Promise<PaymenterService[]> {
  const cleanServerId = input.serverId.trim().toLowerCase();
  const derivedOrderId =
    cleanServerId.startsWith("srv-") && cleanServerId.length > 4
      ? cleanServerId.slice(4)
      : "";
  const explicitOrderId = (input.orderId || "").trim().toLowerCase();
  const cleanEmail = input.ownerEmail ? normalizeEmail(input.ownerEmail) : "";
  const hasVmid = typeof input.vmid === "number" && Number.isInteger(input.vmid) && input.vmid > 0;
  if (!cleanServerId && !derivedOrderId && !explicitOrderId && !hasVmid) return [];

  const matchesSvc = (svc: PaymenterService): boolean => {
    if (normalizeServiceKey(svc.serviceKey) !== "infra") return false;
    if (svc.status === "terminated") return false;
    const refLower = (svc.provisionRef || "").trim().toLowerCase();
    const orderLower = (svc.orderId || "").trim().toLowerCase();
    if (cleanServerId && refLower === cleanServerId) return true;
    if (orderLower && (orderLower === derivedOrderId || (explicitOrderId && orderLower === explicitOrderId))) {
      return true;
    }
    if (hasVmid && Number(svc.metadata?.vmid || 0) === input.vmid) return true;
    if (cleanEmail && normalizeEmail(svc.userEmail) === cleanEmail && refLower && refLower === cleanServerId) {
      return true;
    }
    return false;
  };

  if (!readDiskStore().services.some(matchesSvc)) {
    return [];
  }

  const { updatedServices, cancelledInvoices } = await withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const nextReason = (input.reason || "Server terminated from Cloud Infra").trim().slice(0, 300);
    const updated: PaymenterService[] = [];
    const terminatedIds = new Set<string>();

    for (const svc of store.services) {
      if (!matchesSvc(svc)) continue;
      svc.status = "terminated";
      svc.autoRenew = false;
      svc.cancellationReason = nextReason;
      svc.updatedAt = ts;
      terminatedIds.add(svc.id);
      updated.push({ ...svc });
    }

    const cancelled: PaymenterInvoice[] = [];
    if (terminatedIds.size > 0) {
      for (const inv of store.invoices) {
        if (
          inv.serviceId &&
          terminatedIds.has(inv.serviceId) &&
          (inv.status === "unpaid" || inv.status === "overdue")
        ) {
          inv.status = "cancelled";
          inv.updatedAt = ts;
          cancelled.push({ ...inv });
        }
      }
      writeDiskStore(store);
    }
    return { updatedServices: updated, cancelledInvoices: cancelled };
  });

  if (updatedServices.length > 0) {
    await Promise.all([
      ...updatedServices.map((s) => upsertServicePg(s)),
      ...cancelledInvoices.map((inv) => upsertInvoicePg(inv)),
    ]);
  }
  return updatedServices;
}

/**
 * Self-heals stale `infra` Paymenter services whose linked Cloud Infra VM is
 * already marked `terminated` in the Proxmox/Infra server registry (never calls
 * back into Proxmox APIs — strictly synchronous snapshot read).
 */
export async function reconcileTerminatedInfraPaymenterServices(email?: string): Promise<number> {
  const cleanEmail = email ? normalizeEmail(email) : "";
  let snap: {
    terminatedIds: Set<string>;
    terminatedOrderIds: Set<string>;
    terminatedVmids: Set<number>;
    activeIds: Set<string>;
  } | null = null;
  try {
    const proxmox = await import("@/services/infra/server/proxmox.server");
    if (typeof proxmox.getInfraServerLifecycleSnapshot !== "function") return 0;
    snap = proxmox.getInfraServerLifecycleSnapshot();
  } catch {
    return 0;
  }
  if (!snap || (snap.terminatedIds.size === 0 && snap.terminatedOrderIds.size === 0 && snap.terminatedVmids.size === 0)) {
    return 0;
  }

  const isStaleTerminated = (svc: PaymenterService): boolean => {
    if (cleanEmail && normalizeEmail(svc.userEmail) !== cleanEmail) return false;
    if (normalizeServiceKey(svc.serviceKey) !== "infra") return false;
    if (svc.status === "terminated") return false;
    const refLower = (svc.provisionRef || "").trim().toLowerCase();
    const orderLower = (svc.orderId || "").trim().toLowerCase();
    const metaVmid = Number(svc.metadata?.vmid || 0);
    if (refLower && snap!.terminatedIds.has(refLower)) return true;
    if (orderLower && (snap!.terminatedOrderIds.has(orderLower) || snap!.terminatedIds.has(`srv-${orderLower}`))) {
      return true;
    }
    if (Number.isInteger(metaVmid) && metaVmid > 0 && snap!.terminatedVmids.has(metaVmid)) {
      return true;
    }
    return false;
  };

  if (!readDiskStore().services.some(isStaleTerminated)) {
    return 0;
  }

  const { updatedServices, cancelledInvoices } = await withStoreLock(async () => {
    const store = readDiskStore();
    const ts = nowIso();
    const updated: PaymenterService[] = [];
    const terminatedIds = new Set<string>();

    for (const svc of store.services) {
      if (!isStaleTerminated(svc)) continue;
      svc.status = "terminated";
      svc.autoRenew = false;
      svc.cancellationReason = svc.cancellationReason || "Reconciled: Cloud Infra server terminated";
      svc.updatedAt = ts;
      terminatedIds.add(svc.id);
      updated.push({ ...svc });
    }

    const cancelled: PaymenterInvoice[] = [];
    if (terminatedIds.size > 0) {
      for (const inv of store.invoices) {
        if (
          inv.serviceId &&
          terminatedIds.has(inv.serviceId) &&
          (inv.status === "unpaid" || inv.status === "overdue")
        ) {
          inv.status = "cancelled";
          inv.updatedAt = ts;
          cancelled.push({ ...inv });
        }
      }
      writeDiskStore(store);
    }
    return { updatedServices: updated, cancelledInvoices: cancelled };
  });

  if (updatedServices.length > 0) {
    await Promise.all([
      ...updatedServices.map((s) => upsertServicePg(s)),
      ...cancelledInvoices.map((inv) => upsertInvoicePg(inv)),
    ]);
  }
  return updatedServices.length;
}

function findMatchingGameService(
  store: DiskPaymenterStore,
  email: string,
  opts: { pteroServerId?: number | null | undefined; subscriptionId?: string | undefined; planName?: string | undefined },
): PaymenterService | null {
  const clean = normalizeEmail(email);
  const pteroRef =
    typeof opts.pteroServerId === "number" && opts.pteroServerId > 0
      ? `ptero:${opts.pteroServerId}`
      : "";
  const subId = (opts.subscriptionId || "").trim();
  const planNameLower = (opts.planName || "").trim().toLowerCase();

  return (
    store.services.find(
      (s) =>
        normalizeEmail(s.userEmail) === clean &&
        s.serviceKey === "game" &&
        ((pteroRef && s.provisionRef === pteroRef) ||
          (subId && s.metadata?.subscriptionId === subId)),
    ) ??
    (planNameLower
      ? store.services.find(
          (s) =>
            normalizeEmail(s.userEmail) === clean &&
            s.serviceKey === "game" &&
            s.productName.toLowerCase().includes(planNameLower),
        ) ?? null
      : null)
  );
}

export async function syncGameServerDeploymentToPaymenter(input: {
  email: string;
  userName?: string | undefined;
  serverName: string;
  pteroServerId: number;
  pteroIdentifier?: string | undefined;
  serviceType: string;
  planId: string;
  planName: string;
  priceCoins: number;
  expiresAt: string;
  subscriptionId?: string | undefined;
}): Promise<{ service: PaymenterService; invoice: PaymenterInvoice }> {
  const clean = normalizeEmail(input.email);
  if (!clean) throw new Error("Customer email is required.");
  const ts = nowIso();
  const amount = Math.max(0, Math.round(input.priceCoins));
  const pteroRef = input.pteroServerId > 0 ? `ptero:${input.pteroServerId}` : undefined;
  const productName =
    input.serverName && input.serverName.trim() && input.serverName.trim() !== input.planName
      ? `${input.serverName.trim()} (${input.planName})`
      : input.planName;

  if (input.userName) {
    await recordMemberLogin(clean, input.userName).catch(() => {});
  }

  return withStoreLock(async () => {
    const store = readDiskStore();
    if (!store.members[clean]) {
      store.members[clean] = {
        email: clean,
        userUid: deriveFiveDigitUid(clean),
        fullName: input.userName?.trim() || clean.split("@")[0] || "Player",
        status: "active",
        createdAt: ts,
        updatedAt: ts,
      };
    }

    let svc = findMatchingGameService(store, clean, {
      pteroServerId: input.pteroServerId,
      subscriptionId: input.subscriptionId,
    });

    if (svc) {
      svc.productName = productName;
      svc.planId = input.planId;
      svc.priceInr = amount;
      svc.status = "active";
      svc.nextDueDate = input.expiresAt;
      svc.expiresAt = input.expiresAt;
      if (pteroRef) svc.provisionRef = pteroRef;
      svc.metadata = {
        ...(svc.metadata ?? {}),
        ...(input.pteroServerId > 0 ? { pteroServerId: input.pteroServerId } : {}),
        ...(input.pteroIdentifier ? { pteroIdentifier: input.pteroIdentifier } : {}),
        serviceType: input.serviceType,
        ...(input.subscriptionId ? { subscriptionId: input.subscriptionId } : {}),
        serverName: input.serverName,
      };
      svc.updatedAt = ts;
    } else {
      svc = {
        id: generateId("SVC"),
        userEmail: clean,
        userUid: deriveFiveDigitUid(clean),
        serviceKey: "game",
        productName,
        planId: input.planId,
        billingCycle: "monthly",
        priceInr: amount,
        currency: "INR",
        status: "active",
        nextDueDate: input.expiresAt,
        expiresAt: input.expiresAt,
        autoRenew: true,
        ...(pteroRef ? { provisionRef: pteroRef } : {}),
        metadata: {
          ...(input.pteroServerId > 0 ? { pteroServerId: input.pteroServerId } : {}),
          ...(input.pteroIdentifier ? { pteroIdentifier: input.pteroIdentifier } : {}),
          serviceType: input.serviceType,
          ...(input.subscriptionId ? { subscriptionId: input.subscriptionId } : {}),
          serverName: input.serverName,
        },
        createdAt: ts,
        updatedAt: ts,
      };
      store.services.unshift(svc);
    }

    const deployPayRef =
      input.pteroServerId > 0
        ? `GAME-DEPLOY-${input.pteroServerId}`
        : `GAME-SUB-${input.subscriptionId || svc.id}`;

    let inv = store.invoices.find(
      (i) =>
        normalizeEmail(i.userEmail) === clean &&
        i.serviceId === svc!.id &&
        i.status === "paid" &&
        (i.paymentRef === deployPayRef || i.dueDate === input.expiresAt),
    );

    if (!inv) {
      const invoiceId = generateId("INV");
      inv = {
        id: invoiceId,
        invoiceNumber: formatInvoiceNumber(store.nextInvoiceSeq++),
        userEmail: clean,
        userUid: deriveFiveDigitUid(clean),
        serviceId: svc.id,
        status: "paid",
        currency: "INR",
        subtotalInr: amount,
        discountInr: 0,
        taxInr: 0,
        totalInr: amount,
        dueDate: input.expiresAt,
        paidAt: ts,
        paymentGateway: "sparrowx_coins",
        paymentRef: deployPayRef,
        items: [
          {
            id: generateId("ITM"),
            invoiceId,
            description: `${productName} (Game Server Deployment)`,
            quantity: 1,
            unitPriceInr: amount,
            totalInr: amount,
            serviceId: svc.id,
          },
        ],
        createdAt: ts,
        updatedAt: ts,
      };
      store.invoices.unshift(inv);
    }

    writeDiskStore(store);
    await upsertServicePg(svc);
    await upsertInvoicePg(inv);
    return { service: svc, invoice: inv };
  });
}

export async function syncGameSubscriptionRenewalToPaymenter(input: {
  email: string;
  pteroServerId?: number | null | undefined;
  subscriptionId?: string | undefined;
  planName: string;
  serviceType: string;
  priceCoins: number;
  days: number;
  nextExpiry: string;
}): Promise<{ service: PaymenterService; invoice: PaymenterInvoice }> {
  const clean = normalizeEmail(input.email);
  if (!clean) throw new Error("Customer email is required.");
  const ts = nowIso();
  const amount = Math.max(0, Math.round(input.priceCoins));
  const pteroRef =
    typeof input.pteroServerId === "number" && input.pteroServerId > 0
      ? `ptero:${input.pteroServerId}`
      : undefined;

  return withStoreLock(async () => {
    const store = readDiskStore();
    let svc = findMatchingGameService(store, clean, {
      pteroServerId: input.pteroServerId,
      subscriptionId: input.subscriptionId,
      planName: input.planName,
    });

    if (svc) {
      svc.status = "active";
      svc.expiresAt = input.nextExpiry;
      svc.nextDueDate = input.nextExpiry;
      if (pteroRef && !svc.provisionRef) svc.provisionRef = pteroRef;
      svc.updatedAt = ts;
    } else {
      svc = {
        id: generateId("SVC"),
        userEmail: clean,
        userUid: deriveFiveDigitUid(clean),
        serviceKey: "game",
        productName: input.planName,
        planId: `${input.serviceType}-game`,
        billingCycle: "monthly",
        priceInr: amount,
        currency: "INR",
        status: "active",
        nextDueDate: input.nextExpiry,
        expiresAt: input.nextExpiry,
        autoRenew: true,
        ...(pteroRef ? { provisionRef: pteroRef } : {}),
        metadata: {
          ...(input.pteroServerId && input.pteroServerId > 0 ? { pteroServerId: input.pteroServerId } : {}),
          serviceType: input.serviceType,
          ...(input.subscriptionId ? { subscriptionId: input.subscriptionId } : {}),
        },
        createdAt: ts,
        updatedAt: ts,
      };
      store.services.unshift(svc);
    }

    const invoiceId = generateId("INV");
    const inv: PaymenterInvoice = {
      id: invoiceId,
      invoiceNumber: formatInvoiceNumber(store.nextInvoiceSeq++),
      userEmail: clean,
      userUid: deriveFiveDigitUid(clean),
      serviceId: svc.id,
      status: "paid",
      currency: "INR",
      subtotalInr: amount,
      discountInr: 0,
      taxInr: 0,
      totalInr: amount,
      dueDate: input.nextExpiry,
      paidAt: ts,
      paymentGateway: "sparrowx_coins",
      paymentRef: `GAME-RENEW-${svc.id}-${Date.now()}`,
      items: [
        {
          id: generateId("ITM"),
          invoiceId,
          description: `${svc.productName} (+${input.days}d renewal)`,
          quantity: 1,
          unitPriceInr: amount,
          totalInr: amount,
          serviceId: svc.id,
        },
      ],
      createdAt: ts,
      updatedAt: ts,
    };
    store.invoices.unshift(inv);

    writeDiskStore(store);
    await upsertServicePg(svc);
    await upsertInvoicePg(inv);
    return { service: svc, invoice: inv };
  });
}

export async function syncGameSubscriptionStatusToPaymenter(input: {
  email: string;
  pteroServerId?: number | null | undefined;
  subscriptionId?: string | undefined;
  status: PaymenterServiceStatus;
  expiresAt?: string | undefined;
}): Promise<PaymenterService | null> {
  const clean = normalizeEmail(input.email);
  if (!clean) return null;

  return withStoreLock(async () => {
    const store = readDiskStore();
    const svc = findMatchingGameService(store, clean, {
      pteroServerId: input.pteroServerId,
      subscriptionId: input.subscriptionId,
    });
    if (!svc) return null;
    svc.status = input.status;
    if (input.expiresAt) {
      svc.expiresAt = input.expiresAt;
      svc.nextDueDate = input.expiresAt;
    }
    svc.updatedAt = nowIso();
    writeDiskStore(store);
    await upsertServicePg(svc);
    return svc;
  });
}

export async function payInvoiceWithCoins(
  invoiceId: string,
  callerEmail: string,
): Promise<
  | { ok: true; invoice: PaymenterInvoice; service: PaymenterService | null; balance: number }
  | { ok: false; status: number; error: string; balance?: number; shortfall?: number }
> {
  const clean = normalizeEmail(callerEmail);
  return withStoreLock(async () => {
    const store = readDiskStore();
    const inv = store.invoices.find((i) => i.id === invoiceId || i.invoiceNumber === invoiceId);
    if (!inv) return { ok: false, status: 404, error: "Invoice not found." };
    if (normalizeEmail(inv.userEmail) !== clean) {
      return { ok: false, status: 403, error: "Forbidden: invoice belongs to another account." };
    }
    const member = store.members[clean];
    if (member?.status === "banned") {
      return { ok: false, status: 403, error: "Account is banned from billing operations." };
    }
    if (inv.status === "paid") {
      const { getUnifiedWalletForEmail } = await import("@/services/billing/server/sparrowx-wallet.server");
      const w = await getUnifiedWalletForEmail(clean, 1);
      const linkedSvc = inv.serviceId ? store.services.find((s) => s.id === inv.serviceId) ?? null : null;
      return { ok: true, invoice: inv, service: linkedSvc, balance: w.coins };
    }
    if (inv.status === "cancelled" || inv.status === "refunded") {
      return { ok: false, status: 400, error: `Invoice is already ${inv.status}.` };
    }

    let balanceAfter = 0;
    let debitedAmount = 0;
    if (inv.totalInr > 0) {
      const { spendUnifiedWalletCoins } = await import("@/services/billing/server/sparrowx-wallet.server");
      const spend = await spendUnifiedWalletCoins({
        email: clean,
        coins: inv.totalInr,
        description: `Invoice ${inv.invoiceNumber} (${inv.items[0]?.description || "SparrowX Service"})`,
      });
      if (!spend.ok) {
        return {
          ok: false,
          status: 402,
          error: spend.error,
          balance: spend.balance,
          shortfall: spend.shortfall,
        };
      }
      balanceAfter = spend.balance;
      debitedAmount = inv.totalInr;
    } else {
      const { getUnifiedWalletForEmail } = await import("@/services/billing/server/sparrowx-wallet.server");
      balanceAfter = (await getUnifiedWalletForEmail(clean, 1)).coins;
    }

    const ref = `COIN-${inv.invoiceNumber}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const ts = nowIso();
    try {
      inv.status = "paid";
      inv.paidAt = ts;
      inv.paymentGateway = "sparrowx_coins";
      inv.paymentRef = ref;
      inv.updatedAt = ts;
      const svc = activateLinkedServiceInStore(store, inv, ts);
      writeDiskStore(store);
      await upsertInvoicePg(inv);
      if (svc) {
        await upsertServicePg(svc);
        await syncServiceLifecycleToBackend(svc, svc.status, { actorEmail: clean }).catch(() => {});
      }
      return { ok: true, invoice: inv, service: svc, balance: balanceAfter };
    } catch {
      if (debitedAmount > 0) {
        const { creditUnifiedWalletCoins } = await import("@/services/billing/server/sparrowx-wallet.server");
        await creditUnifiedWalletCoins({
          email: clean,
          coins: debitedAmount,
          type: "refund",
          description: `Auto-refund: failed to settle ${inv.invoiceNumber}`,
          reference: `inv-rollback:${inv.id}:${Date.now()}`,
        }).catch(() => {});
      }
      return { ok: false, status: 500, error: "Unable to complete invoice settlement. Credits were refunded." };
    }
  });
}

export async function adminUpdateInvoiceStatus(
  invoiceId: string,
  action: "mark_paid" | "refund" | "cancel",
  actorEmail: string,
): Promise<{
  invoice: PaymenterInvoice;
  service: PaymenterService | null;
  backendSynced: boolean;
  backendNote: string;
}> {
  const { invSnapshot, svcSnapshot, hasOtherActiveSameKey } = await withStoreLock(async () => {
    const store = readDiskStore();
    const inv = store.invoices.find((i) => i.id === invoiceId || i.invoiceNumber === invoiceId);
    if (!inv) throw new Error("Invoice not found.");
    const ts = nowIso();
    let svc: PaymenterService | null = null;
    const wasAlreadyPaid = inv.status === "paid";

    if (action === "mark_paid") {
      inv.status = "paid";
      inv.paidAt = inv.paidAt || ts;
      inv.paymentGateway = inv.paymentGateway || "admin_manual";
      inv.paymentRef = inv.paymentRef || `ADMIN-${actorEmail.split("@")[0]}-${Date.now()}`;
      svc = activateLinkedServiceInStore(store, inv, ts, wasAlreadyPaid);
    } else if (action === "refund") {
      inv.status = "refunded";
      if (wasAlreadyPaid && inv.totalInr > 0) {
        const { creditUnifiedWalletCoins } = await import("@/services/billing/server/sparrowx-wallet.server");
        await creditUnifiedWalletCoins({
          email: inv.userEmail,
          coins: inv.totalInr,
          type: "refund",
          description: `Refund for Invoice ${inv.invoiceNumber}`,
          reference: `inv-refund:${inv.id}`,
        });
      }
      const targetServiceId = inv.serviceId || inv.items.find((it) => it.serviceId)?.serviceId;
      if (targetServiceId) {
        const targetSvc = store.services.find((s) => s.id === targetServiceId);
        if (targetSvc) {
          targetSvc.status = "suspended";
          targetSvc.updatedAt = ts;
          svc = targetSvc;
        }
      }
    } else {
      inv.status = "cancelled";
    }

    inv.updatedAt = ts;
    writeDiskStore(store);

    let otherActive = false;
    if (svc) {
      const key = normalizeServiceKey(svc.serviceKey);
      const cleanEmail = normalizeEmail(svc.userEmail);
      otherActive = store.services.some(
        (other) =>
          other.id !== svc!.id &&
          normalizeEmail(other.userEmail) === cleanEmail &&
          normalizeServiceKey(other.serviceKey) === key &&
          other.status === "active" &&
          (!other.expiresAt || Date.parse(other.expiresAt) > Date.now()),
      );
    }

    return {
      invSnapshot: { ...inv, items: inv.items.map((it) => ({ ...it })) },
      svcSnapshot: svc ? { ...svc } : null,
      hasOtherActiveSameKey: otherActive,
    };
  });

  await upsertInvoicePg(invSnapshot);
  if (svcSnapshot) {
    await upsertServicePg(svcSnapshot);
    const sync = await syncServiceLifecycleToBackend(svcSnapshot, svcSnapshot.status, {
      actorEmail,
      hasOtherActiveSameKey,
    });
    return { invoice: invSnapshot, service: svcSnapshot, ...sync };
  }

  return {
    invoice: invSnapshot,
    service: null,
    backendSynced: true,
    backendNote:
      action === "mark_paid"
        ? `Invoice ${invSnapshot.invoiceNumber} marked paid (no linked service).`
        : action === "refund"
          ? `Invoice ${invSnapshot.invoiceNumber} refunded.`
          : `Invoice ${invSnapshot.invoiceNumber} cancelled.`,
  };
}

/**
 * Idempotently records any PAID SparrowX Pay order (UPI / Binance / Coins) into
 * the Paymenter engine: settles its linked invoice (if present) or creates a paid
 * invoice + activates/extends the corresponding service.
 */
export async function syncPaidOrderToPaymenterEngine(
  order: SparrowxPayOrder,
): Promise<{ invoice: PaymenterInvoice; service: PaymenterService | null } | null> {
  if (order.status !== "PAID") return null;
  const email = normalizeEmail(order.customerEmail);
  if (!email) return null;

  return withStoreLock(async () => {
    const store = readDiskStore();
    const ts = order.paidAt || nowIso();

    // Idempotency: if already synced by orderId, return existing
    const alreadySynced = store.invoices.find((i) => i.orderId === order.orderId && i.status === "paid");
    if (alreadySynced) {
      const existingSvc = alreadySynced.serviceId
        ? store.services.find((s) => s.id === alreadySynced.serviceId) ?? null
        : null;
      return { invoice: alreadySynced, service: existingSvc };
    }

    // Check if paying an existing invoice via metadata.invoiceId
    const linkedInvoiceId = order.metadata?.invoiceId;
    if (linkedInvoiceId) {
      const inv = store.invoices.find((i) => i.id === linkedInvoiceId || i.invoiceNumber === linkedInvoiceId);
      if (inv) {
        inv.status = "paid";
        inv.paidAt = ts;
        inv.orderId = order.orderId;
        inv.paymentGateway = order.method;
        inv.paymentRef = order.verifiedRef || order.orderId;
        inv.updatedAt = ts;
        const svc = activateLinkedServiceInStore(store, inv, ts);
        writeDiskStore(store);
        await upsertInvoicePg(inv);
        if (svc) {
          await upsertServicePg(svc);
          await syncServiceLifecycleToBackend(svc, svc.status, { actorEmail: email }).catch(() => {});
        }
        return { invoice: inv, service: svc };
      }
    }

    let svc: PaymenterService | null = null;
    if (order.service !== "wallet") {
      const cycle: PaymenterBillingCycle =
        order.metadata?.billingCycle === "annual"
          ? "annual"
          : order.metadata?.billingCycle === "quarterly"
            ? "quarterly"
            : "monthly";
      const days =
        typeof order.metadata?.periodDays === "number" && order.metadata.periodDays > 0
          ? Math.round(order.metadata.periodDays)
          : cycleToDays(cycle);
      const expiresAt = addDaysIso(ts, days);
      svc = {
        id: generateId("SVC"),
        userEmail: email,
        userUid: deriveFiveDigitUid(email),
        orderId: order.orderId,
        serviceKey: normalizeServiceKey(order.service),
        productName: order.planName,
        planId: order.planId,
        billingCycle: cycle,
        priceInr: Math.max(0, Math.round(order.amountInr)),
        currency: "INR",
        status: "active",
        nextDueDate: expiresAt,
        expiresAt,
        autoRenew: true,
        ...(order.provisionedServer?.id ? { provisionRef: order.provisionedServer.id } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      store.services.unshift(svc);
    }

    const invoiceId = generateId("INV");
    const inv: PaymenterInvoice = {
      id: invoiceId,
      invoiceNumber: formatInvoiceNumber(store.nextInvoiceSeq++),
      userEmail: email,
      userUid: deriveFiveDigitUid(email),
      ...(svc ? { serviceId: svc.id } : {}),
      orderId: order.orderId,
      status: "paid",
      currency: "INR",
      subtotalInr: Math.max(0, Math.round(order.amountInr)),
      discountInr: 0,
      taxInr: 0,
      totalInr: Math.max(0, Math.round(order.amountInr)),
      dueDate: ts,
      paidAt: ts,
      paymentGateway: order.method,
      paymentRef: order.verifiedRef || order.orderId,
      items: [
        {
          id: generateId("ITM"),
          invoiceId,
          description: order.planName,
          quantity: 1,
          unitPriceInr: Math.max(0, Math.round(order.amountInr)),
          totalInr: Math.max(0, Math.round(order.amountInr)),
          ...(svc ? { serviceId: svc.id } : {}),
        },
      ],
      createdAt: ts,
      updatedAt: ts,
    };
    store.invoices.unshift(inv);
    writeDiskStore(store);
    if (svc) await upsertServicePg(svc);
    await upsertInvoicePg(inv);
    return { invoice: inv, service: svc };
  });
}

// ---------------------------------------------------------------------------
// Support Tickets
// ---------------------------------------------------------------------------

export async function listTicketsForEmail(email: string): Promise<PaymenterTicket[]> {
  const clean = normalizeEmail(email);
  return readDiskStore()
    .tickets.filter((t) => normalizeEmail(t.userEmail) === clean)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listAllTickets(filters?: {
  status?: PaymenterTicketStatus | "all" | undefined;
  department?: PaymenterTicketDepartment | "all" | undefined;
  q?: string | undefined;
}): Promise<PaymenterTicket[]> {
  let rows = readDiskStore().tickets.slice();
  if (filters?.status && filters.status !== "all") {
    rows = rows.filter((t) => t.status === filters.status);
  }
  if (filters?.department && filters.department !== "all") {
    rows = rows.filter((t) => t.department === filters.department);
  }
  const q = String(filters?.q || "").trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (t) =>
        t.subject.toLowerCase().includes(q) ||
        t.userEmail.includes(q) ||
        String(t.ticketNumber).includes(q) ||
        t.id.toLowerCase().includes(q),
    );
  }
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getTicketById(id: string): Promise<PaymenterTicket | null> {
  return readDiskStore().tickets.find((t) => t.id === id) ?? null;
}

export async function createTicket(input: {
  userEmail: string;
  userName?: string | undefined;
  subject: string;
  department?: PaymenterTicketDepartment | undefined;
  priority?: PaymenterTicketPriority | undefined;
  serviceId?: string | undefined;
  message: string;
}): Promise<PaymenterTicket> {
  const clean = normalizeEmail(input.userEmail);
  const subject = input.subject.trim().slice(0, 180);
  const body = input.message.trim().slice(0, 4000);
  if (!clean || !clean.includes("@")) throw new Error("Valid email is required.");
  if (subject.length < 3) throw new Error("Ticket subject must be at least 3 characters.");
  if (body.length < 5) throw new Error("Ticket message must be at least 5 characters.");

  return withStoreLock(async () => {
    const store = readDiskStore();
    if (input.serviceId) {
      const linkedSvc = store.services.find((s) => s.id === input.serviceId);
      if (!linkedSvc || normalizeEmail(linkedSvc.userEmail) !== clean) {
        throw new Error("Forbidden: referenced service does not belong to your account.");
      }
    }
    const ts = nowIso();
    const id = generateId("TKT");
    const senderName = input.userName?.trim() || clean.split("@")[0] || "Client";
    const ticket: PaymenterTicket = {
      id,
      ticketNumber: store.nextTicketSeq++,
      userEmail: clean,
      userUid: deriveFiveDigitUid(clean),
      userName: senderName,
      subject,
      department: input.department ?? "technical",
      priority: input.priority ?? "medium",
      status: "open",
      ...(input.serviceId ? { serviceId: input.serviceId } : {}),
      messages: [
        {
          id: generateId("MSG"),
          ticketId: id,
          senderEmail: clean,
          senderName,
          senderRole: "client",
          body,
          createdAt: ts,
        },
      ],
      createdAt: ts,
      updatedAt: ts,
    };
    store.tickets.unshift(ticket);
    writeDiskStore(store);
    await upsertTicketPg(ticket);
    return ticket;
  });
}

export async function replyToTicket(input: {
  ticketId: string;
  senderEmail: string;
  senderName?: string | undefined;
  senderRole: "client" | "admin";
  body: string;
}): Promise<PaymenterTicket> {
  const clean = normalizeEmail(input.senderEmail);
  const text = input.body.trim().slice(0, 4000);
  if (!text) throw new Error("Reply message cannot be empty.");

  return withStoreLock(async () => {
    const store = readDiskStore();
    const ticket = store.tickets.find((t) => t.id === input.ticketId);
    if (!ticket) throw new Error("Ticket not found.");
    if (input.senderRole !== "admin" && normalizeEmail(ticket.userEmail) !== clean) {
      throw new Error("Forbidden: ticket belongs to another account.");
    }
    const ts = nowIso();
    ticket.messages.push({
      id: generateId("MSG"),
      ticketId: ticket.id,
      senderEmail: clean,
      senderName: input.senderName?.trim() || clean.split("@")[0] || (input.senderRole === "admin" ? "Staff" : "Client"),
      senderRole: input.senderRole,
      body: text,
      createdAt: ts,
    });
    ticket.status = input.senderRole === "admin" ? "answered" : "awaiting_reply";
    if (input.senderRole === "admin") ticket.assignedAdmin = clean;
    ticket.updatedAt = ts;
    writeDiskStore(store);
    await upsertTicketPg(ticket);
    return ticket;
  });
}

export async function updateTicketStatus(
  ticketId: string,
  status: PaymenterTicketStatus,
  actorEmail: string,
  isAdmin: boolean,
  priority?: PaymenterTicketPriority,
): Promise<PaymenterTicket> {
  const clean = normalizeEmail(actorEmail);
  return withStoreLock(async () => {
    const store = readDiskStore();
    const ticket = store.tickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error("Ticket not found.");
    if (!isAdmin && normalizeEmail(ticket.userEmail) !== clean) {
      throw new Error("Forbidden: ticket belongs to another account.");
    }
    ticket.status = status;
    if (isAdmin && priority) ticket.priority = priority;
    ticket.updatedAt = nowIso();
    writeDiskStore(store);
    await upsertTicketPg(ticket);
    return ticket;
  });
}

// ---------------------------------------------------------------------------
// Payment Gateways Registry
// ---------------------------------------------------------------------------

export async function listPaymentGateways(): Promise<PaymenterGatewayConfig[]> {
  const store = readDiskStore();
  let payCfg = {
    upiConfigured: false,
    binanceTrc20Configured: false,
    binanceBep20Configured: false,
  };
  try {
    const { getSparrowxPayPublicConfig } = await import("@/services/billing/server/sparrowx-pay.server");
    const pub = getSparrowxPayPublicConfig();
    payCfg = {
      upiConfigured: Boolean(pub.upi.configured),
      binanceTrc20Configured: Boolean(pub.binance.trc20Ready),
      binanceBep20Configured: Boolean(pub.binance.bep20Ready),
    };
  } catch {
    // ignore
  }
  const ints = integrations();

  return DEFAULT_GATEWAY_META.map((meta) => {
    const override = store.gateways[meta.id];
    let configured = true;
    let configHint = "Ready";
    if (meta.id === "upi") {
      configured = payCfg.upiConfigured;
      configHint = configured ? "SPARROWX_UPI_ID active" : "Set SPARROWX_UPI_ID in .env";
    } else if (meta.id === "binance_usdt_trc20") {
      configured = payCfg.binanceTrc20Configured;
      configHint = configured ? "TRC20 address configured" : "Set SPARROWX_BINANCE_USDT_TRC20 in .env";
    } else if (meta.id === "binance_usdt_bep20") {
      configured = payCfg.binanceBep20Configured;
      configHint = configured ? "BEP20 address configured" : "Set SPARROWX_BINANCE_USDT_BEP20 in .env";
    } else if (meta.id === "razorpay") {
      configured = Boolean(ints.razorpay);
      configHint = configured ? "Razorpay keys configured" : "Set RAZORPAY_KEY_ID & SECRET in .env";
    } else {
      configHint = "Always active (1 Coin = ₹1 INR)";
    }
    return {
      ...meta,
      enabled:
        override !== undefined
          ? override.enabled
          : meta.id === "razorpay"
            ? configured
            : meta.id === "sparrowx_coins",
      configured,
      configHint,
      displayOrder: override?.displayOrder ?? meta.displayOrder,
    };
  }).sort((a, b) => a.displayOrder - b.displayOrder);
}

export async function setPaymentGatewayEnabled(
  gatewayId: PaymenterGatewayId,
  enabled: boolean,
  actorEmail: string,
): Promise<PaymenterGatewayConfig[]> {
  await withStoreLock(async () => {
    const store = readDiskStore();
    const meta = DEFAULT_GATEWAY_META.find((g) => g.id === gatewayId);
    if (!meta) throw new Error("Unknown payment gateway.");
    const ts = nowIso();
    store.gateways[gatewayId] = {
      enabled: Boolean(enabled),
      displayOrder: meta.displayOrder,
      updatedBy: normalizeEmail(actorEmail),
      updatedAt: ts,
    };
    writeDiskStore(store);
    await syncDiskToPgIfAvailable((pool) =>
      pool
        .query(
          `INSERT INTO public.p_gateway_settings (gateway_id, enabled, display_order, updated_by, updated_at)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (gateway_id) DO UPDATE SET
             enabled = EXCLUDED.enabled,
             updated_by = EXCLUDED.updated_by,
             updated_at = EXCLUDED.updated_at`,
          [gatewayId, Boolean(enabled), meta.displayOrder, normalizeEmail(actorEmail), ts],
        )
        .then(() => undefined),
    );
  });
  return listPaymentGateways();
}

// ---------------------------------------------------------------------------
// Recurring Billing Automation (Cron Equivalent of php artisan app:cron-job)
// ---------------------------------------------------------------------------

export async function runBillingAutomationCycle(nowOverrideIso?: string): Promise<BillingAutomationReport> {
  const nowMs = nowOverrideIso ? Date.parse(nowOverrideIso) : Date.now();
  const currentIso = new Date(nowMs).toISOString();
  const details: string[] = [];
  let renewalInvoicesCreated = 0;
  let autoPaidInvoices = 0;
  let overdueInvoicesMarked = 0;
  let servicesSuspended = 0;

  // 1. Create renewal invoices for active services due within 7 days
  const snapshotServices = readDiskStore().services.filter(
    (s) => s.status === "active" && s.billingCycle !== "one_time" && s.nextDueDate,
  );
  const renewalCandidates: Array<{ invoiceId: string; email: string }> = [];

  for (const svc of snapshotServices) {
    const dueMs = Date.parse(svc.nextDueDate!);
    if (!Number.isFinite(dueMs)) continue;
    const daysUntilDue = (dueMs - nowMs) / 86_400_000;
    if (daysUntilDue > 7) continue;

    const existingOpen = readDiskStore().invoices.find(
      (i) => i.serviceId === svc.id && (i.status === "unpaid" || i.status === "overdue"),
    );
    if (existingOpen) {
      if (svc.autoRenew && existingOpen.status === "unpaid") {
        renewalCandidates.push({ invoiceId: existingOpen.id, email: svc.userEmail });
      }
      continue;
    }

    const inv = await createInvoice({
      email: svc.userEmail,
      serviceId: svc.id,
      dueDate: svc.nextDueDate,
      items: [
        {
          description: `${svc.productName} (${svc.billingCycle} renewal)`,
          quantity: 1,
          unitPriceInr: Math.max(0, svc.priceInr),
          serviceId: svc.id,
        },
      ],
    });
    renewalInvoicesCreated += 1;
    details.push(`Generated renewal invoice ${inv.invoiceNumber} for ${svc.productName} (${svc.userEmail})`);
    if (svc.autoRenew) {
      renewalCandidates.push({ invoiceId: inv.id, email: svc.userEmail });
    }
  }

  // 2. Attempt automatic Coin payment for autoRenew invoices
  for (const candidate of renewalCandidates) {
    const payRes = await payInvoiceWithCoins(candidate.invoiceId, candidate.email);
    if (payRes.ok) {
      autoPaidInvoices += 1;
      details.push(`Auto-paid ${payRes.invoice.invoiceNumber} via SparrowX Coins for ${candidate.email}`);
    }
  }

  // 3. Mark invoices > 3 days past due as overdue and suspend linked active service
  const suspendedForSync: Array<{ svc: PaymenterService; hasOtherActiveSameKey: boolean }> = [];
  await withStoreLock(async () => {
    const store = readDiskStore();
    for (const inv of store.invoices) {
      if (inv.status !== "unpaid") continue;
      const dueMs = Date.parse(inv.dueDate);
      if (!Number.isFinite(dueMs)) continue;
      const overdueDays = (nowMs - dueMs) / 86_400_000;
      if (overdueDays > 3) {
        inv.status = "overdue";
        inv.updatedAt = currentIso;
        overdueInvoicesMarked += 1;
        await upsertInvoicePg(inv);
        if (inv.serviceId) {
          const svc = store.services.find((s) => s.id === inv.serviceId);
          if (svc && svc.status === "active") {
            svc.status = "suspended";
            svc.updatedAt = currentIso;
            servicesSuspended += 1;
            await upsertServicePg(svc);
            const key = normalizeServiceKey(svc.serviceKey);
            const cleanEmail = normalizeEmail(svc.userEmail);
            const otherActive = store.services.some(
              (other) =>
                other.id !== svc.id &&
                normalizeEmail(other.userEmail) === cleanEmail &&
                normalizeServiceKey(other.serviceKey) === key &&
                other.status === "active",
            );
            suspendedForSync.push({ svc: { ...svc }, hasOtherActiveSameKey: otherActive });
            details.push(`Suspended ${svc.productName} (${svc.userEmail}) due to overdue ${inv.invoiceNumber}`);
          }
        }
      }
    }
    writeDiskStore(store);
  });

  for (const item of suspendedForSync) {
    await syncServiceLifecycleToBackend(item.svc, "suspended", {
      actorEmail: "billing-cron",
      hasOtherActiveSameKey: item.hasOtherActiveSameKey,
    }).catch(() => {});
  }

  return {
    ranAt: currentIso,
    renewalInvoicesCreated,
    autoPaidInvoices,
    overdueInvoicesMarked,
    servicesSuspended,
    details,
  };
}

// ---------------------------------------------------------------------------
// Unified Client Billing Dashboard Aggregator
// ---------------------------------------------------------------------------

export async function getClientBillingDashboard(email: string): Promise<ClientBillingDashboardData> {
  const clean = normalizeEmail(email);

  // Best-effort backfill of legacy game subscriptions into Paymenter store
  if (!process.env.VITEST && process.env.NODE_ENV !== "test" && integrations().database) {
    try {
      const db = await import("@/services/database/server/db.server");
      const client = await db.findClientByEmail(clean).catch(() => null);
      if (client) {
        const legacySubs = await db.listSubscriptions(client.id).catch(() => []);
        const currentServices = await listServicesForEmail(clean);
        for (const sub of legacySubs) {
          if (sub.status !== "active") continue;
          const pteroRef = sub.pteroServerId ? `ptero:${sub.pteroServerId}` : "";
          const exists = currentServices.some(
            (s) =>
              s.serviceKey === "game" &&
              ((pteroRef && s.provisionRef === pteroRef) ||
                s.metadata?.subscriptionId === sub.id),
          );
          if (!exists) {
            await syncGameServerDeploymentToPaymenter({
              email: clean,
              serverName: sub.planName,
              pteroServerId: sub.pteroServerId ?? 0,
              serviceType: sub.serviceType,
              planId: `${sub.serviceType}-game`,
              planName: sub.planName,
              priceCoins: sub.priceCoins,
              expiresAt: sub.expiresAt,
              subscriptionId: sub.id,
            }).catch(() => {});
          }
        }
      }
    } catch {
      // Non-fatal backfill
    }
  }

  const degradedReasons: string[] = [];
  const safeRead = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      degradedReasons.push(label);
      return fallback;
    }
  };

  const [profile, nativeServices, nativeInvoices, nativeTickets, gateways, remoteData] = await Promise.all([
    safeRead("profile", () => getMemberProfile(clean), {
      email: clean,
      userUid: deriveFiveDigitUid(clean),
      fullName: clean.split("@")[0] || "Client",
      status: "active" as PaymenterMemberStatus,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }),
    safeRead("services", () => {
      return reconcileTerminatedInfraPaymenterServices(clean)
        .catch(() => 0)
        .then(() =>
          readDiskStore()
            .services.filter((s) => normalizeEmail(s.userEmail) === clean)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        );
    }, [] as PaymenterService[]),
    safeRead("invoices", () => listInvoicesForEmail(clean), [] as PaymenterInvoice[]),
    safeRead("tickets", () => listTicketsForEmail(clean), [] as PaymenterTicket[]),
    safeRead("gateways", () => listPaymentGateways(), [] as PaymenterGatewayConfig[]),
    safeRead("remote_paymenter", () => fetchRemotePaymenterUserData(clean), null),
  ]);

  // Merge remote Paymenter v1 services/invoices/tickets (https://game.sparrowx.net/) cleanly with native records
  const services = [...nativeServices];
  const invoices = [...nativeInvoices];
  const tickets = [...nativeTickets];
  let usedRemote = false;
  if (remoteData?.ok && remoteData.found) {
    usedRemote = true;
    const seenSvc = new Set(services.map((s) => s.provisionRef || s.id));
    for (const rsvc of remoteData.services) {
      const key = rsvc.provisionRef || rsvc.id;
      if (!seenSvc.has(key)) {
        seenSvc.add(key);
        services.push(rsvc);
      }
    }
    const seenInv = new Set(invoices.map((i) => i.id));
    for (const rinv of remoteData.invoices) {
      if (!seenInv.has(rinv.id)) {
        seenInv.add(rinv.id);
        invoices.push(rinv);
      }
    }
    const seenTkt = new Set(tickets.map((t) => t.id));
    for (const rtkt of remoteData.tickets) {
      if (!seenTkt.has(rtkt.id)) {
        seenTkt.add(rtkt.id);
        tickets.push(rtkt);
      }
    }
    services.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    invoices.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    tickets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  let coinsBalance = 0;
  try {
    const { getUnifiedWalletForEmail } = await import("@/services/billing/server/sparrowx-wallet.server");
    coinsBalance = (await getUnifiedWalletForEmail(clean, 1)).coins;
  } catch {
    coinsBalance = 0;
    degradedReasons.push("wallet");
  }

  const nowMs = Date.now();
  const renewalTimestamps = services
    .filter((s) => s.status === "active" && s.billingCycle !== "one_time")
    .map((s) => s.nextDueDate || s.expiresAt || "")
    .map((iso) => ({ iso, ms: Date.parse(iso) }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => a.ms - b.ms);
  const dueSoonCount = renewalTimestamps.filter((entry) => {
    const days = (entry.ms - nowMs) / 86_400_000;
    return days >= -3 && days <= 7;
  }).length;
  const nextRenewalAt = renewalTimestamps[0]?.iso ?? null;

  const unpaid = invoices.filter((i) => i.status === "unpaid" || i.status === "overdue");
  const isDegraded = degradedReasons.length > 0;
  const remoteConfigured = getPaymenterRemoteConfig() !== null;
  return {
    email: clean,
    userUid: profile.userUid || deriveFiveDigitUid(clean),
    memberStatus: profile.status,
    source: usedRemote ? "remote" : "native",
    remoteConfigured,
    ...(profile.suspendedReason ? { suspendedReason: profile.suspendedReason } : {}),
    kpis: {
      activeServices: services.filter((s) => s.status === "active").length,
      suspendedServices: services.filter((s) => s.status === "suspended").length,
      unpaidInvoicesCount: unpaid.length,
      unpaidInvoices: unpaid.length,
      unpaidInvoicesTotalInr: unpaid.reduce((sum, i) => sum + i.totalInr, 0),
      openTicketsCount: tickets.filter((t) => t.status !== "closed").length,
      openTickets: tickets.filter((t) => t.status !== "closed").length,
      coinsBalance,
      dueSoonCount,
      nextRenewalAt,
      nextDueDate: nextRenewalAt,
    },
    degraded: isDegraded,
    ...(isDegraded
      ? {
          degradedReason:
            "Some billing services are temporarily unreachable. Showing the latest cached account data.",
        }
      : {}),
    services,
    invoices,
    tickets,
    gateways,
  };
}
