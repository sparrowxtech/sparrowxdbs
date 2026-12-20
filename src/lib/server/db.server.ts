// Game Hosting Portal data access: Direct PostgreSQL (with automatic schema self-healing)
// plus PostgREST HTTP fallback when only POSTGREST_URL is configured.
import pg from "pg";
import { env } from "./config.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "../user-uid";
import type { Subscription, Transaction, TxType } from "../portal-types";
import type { ServiceId } from "../services";

const { Pool } = pg;

export type ClientRow = {
  id: string;
  user_uid?: string | null;
  discord_id: string;
  discord_username: string;
  discord_avatar: string | null;
  email: string | null;
  ptero_user_id: number | null;
  ptero_username: string | null;
  ptero_password_enc: string | null;
  coins: number;
  created_at: string;
};

type SubRow = {
  id: string;
  client_id: string;
  ptero_server_id: number | null;
  service_type: ServiceId;
  plan_name: string;
  price_coins: number;
  status: Subscription["status"];
  expires_at: string;
  created_at: string;
};

type TxRow = {
  id: string;
  client_id: string;
  amount: number;
  type: TxType;
  description: string;
  created_at: string;
};

export class DbError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`Database request failed [${status}]: ${body}`);
    this.name = "DbError";
  }
}

// ---------------- Direct PostgreSQL Pool + Auto-Schema Bootstrap ----------------

let cachedPool: pg.Pool | null = null;
let poolInitPromise: Promise<pg.Pool | null> | null = null;
let schemaReady = false;
let schemaPromise: Promise<void> | null = null;
let lastPgFailureAt = 0;
let lastDirectPgDiag: string | null = null;
const PG_RETRY_BACKOFF_MS = 15_000;

export function getLastDbDiagnostic(): string | null {
  return lastDirectPgDiag;
}

function formatSafePgError(err: unknown, target: string): string {
  const rec = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  const code = typeof rec.code === "string" ? rec.code : "";
  const msg = typeof rec.message === "string" ? rec.message : String(err ?? "");

  if (code === "28P01" || /password authentication failed/i.test(msg)) {
    return `PG auth failed (28P01) on ${target}`;
  }
  if (code === "3D000" || /database .* does not exist/i.test(msg)) {
    return `PG database missing (3D000) on ${target}`;
  }
  if (code === "28000" || /role .* does not exist/i.test(msg)) {
    return `PG role missing (28000) on ${target}`;
  }
  if (code === "42501" || /permission denied/i.test(msg)) {
    return `PG permission denied (42501) on ${target}`;
  }
  if (code === "42P01" || /relation .* does not exist/i.test(msg)) {
    return `PG table missing (42P01) on ${target}`;
  }
  if (code === "ECONNREFUSED" || /ECONNREFUSED/i.test(msg)) {
    return `PG refused (ECONNREFUSED) on ${target}`;
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || /ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return `PG host unresolved (${code || "ENOTFOUND"}) on ${target}`;
  }
  if (code === "ETIMEDOUT" || /timeout|timed out/i.test(msg)) {
    return `PG timeout on ${target}`;
  }
  return `PG error (${code || "ERR"}) on ${target}`;
}

export function hasDirectPostgresConfig(): boolean {
  return Boolean(
    env("DATABASE_URL") ||
      env("POSTGRES_HOST") ||
      env("PGHOST") ||
      env("POSTGRES_PASSWORD") ||
      env("PGPASSWORD"),
  );
}

function hasPostgrestConfig(): boolean {
  return Boolean(env("POSTGREST_URL") || env("POSTGREST_INTERNAL_URL") || env("SPARROWX_DB_REST_URL"));
}

function buildPgCandidateConfigs(): Array<{ cfg: pg.PoolConfig; label: string }> {
  const databaseUrl = env("DATABASE_URL");
  if (databaseUrl) {
    let label = "DATABASE_URL";
    try {
      const u = new URL(databaseUrl);
      label = `${u.hostname}:${u.port || "5432"}/${u.pathname.replace(/^\//, "") || "db"}`;
    } catch {
      // keep safe label
    }
    return [
      {
        label,
        cfg: {
          connectionString: databaseUrl,
          max: 6,
          connectionTimeoutMillis: 2500,
          idleTimeoutMillis: 30_000,
        },
      },
    ];
  }

  const isProd = process.env.NODE_ENV === "production";
  const host = env("POSTGRES_HOST") || env("PGHOST") || (isProd ? "postgres" : "127.0.0.1");
  const rawPort = Number(env("POSTGRES_PORT") || env("PGPORT") || 5432);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 5432;
  const rawHostPort = Number(env("PG_HOST_PORT") || port);
  const hostPort = Number.isFinite(rawHostPort) && rawHostPort > 0 ? rawHostPort : port;
  const user = env("POSTGRES_USER") || env("PGUSER") || "sparrowx";
  const password = env("POSTGRES_PASSWORD") || env("PGPASSWORD") || "";
  const database = env("POSTGRES_DB") || env("PGDATABASE") || "sparrowx_db";

  const seen = new Set<string>();
  const out: Array<{ cfg: pg.PoolConfig; label: string }> = [];
  const add = (h: string, p: number) => {
    const key = `${h}:${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      label: `${h}:${p}/${database}`,
      cfg: {
        host: h,
        port: p,
        user,
        password,
        database,
        max: 6,
        connectionTimeoutMillis: 2500,
        idleTimeoutMillis: 30_000,
      },
    });
  };

  add(host, port);
  if (host !== "127.0.0.1") {
    if (isProd) {
      add("postgres", 5432);
      add("sparrowx-postgres", 5432);
    }
    add("127.0.0.1", hostPort);
    add("127.0.0.1", port);
    if (isProd) {
      add("host.docker.internal", hostPort);
    }
  } else if (hostPort !== port) {
    add("127.0.0.1", hostPort);
  }
  return out;
}

const GAME_PORTAL_SCHEMA_SQL = `
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.clients (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid            TEXT,
  discord_id          TEXT NOT NULL UNIQUE,
  discord_username    TEXT NOT NULL,
  discord_avatar      TEXT,
  email               TEXT,
  ptero_user_id       INTEGER UNIQUE,
  ptero_username      TEXT,
  ptero_password_enc  TEXT,
  coins               INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS user_uid TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_user_uid ON public.clients (user_uid) WHERE user_uid IS NOT NULL;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  ptero_server_id  INTEGER,
  service_type     TEXT NOT NULL CHECK (service_type IN ('fivem','samp','minecraft','discord')),
  plan_name        TEXT NOT NULL,
  price_coins      INTEGER NOT NULL CHECK (price_coins >= 0),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
  expires_at       TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_price_coins_check;
  ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_price_coins_check CHECK (price_coins >= 0);
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE INDEX IF NOT EXISTS subscriptions_client_idx ON public.subscriptions(client_id);
CREATE INDEX IF NOT EXISTS subscriptions_expiry_idx ON public.subscriptions(expires_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.coin_transactions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  amount       INTEGER NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('topup','promo','purchase','refund','bonus')),
  description  TEXT NOT NULL,
  reference    TEXT UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS coin_tx_client_idx ON public.coin_transactions(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.promo_codes (
  code        TEXT PRIMARY KEY,
  coins       INTEGER NOT NULL CHECK (coins > 0),
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.spend_coins(p_client_id UUID, p_amount INTEGER, p_description TEXT)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  UPDATE public.clients SET coins = coins - p_amount
   WHERE id = p_client_id AND coins >= p_amount
   RETURNING coins INTO new_balance;
  IF new_balance IS NULL THEN RAISE EXCEPTION 'insufficient_coins'; END IF;
  INSERT INTO public.coin_transactions (client_id, amount, type, description)
  VALUES (p_client_id, -p_amount, 'purchase', p_description);
  RETURN new_balance;
END $$;

CREATE OR REPLACE FUNCTION public.credit_coins(
  p_client_id UUID, p_amount INTEGER, p_type TEXT, p_description TEXT, p_reference TEXT
) RETURNS TABLE (balance INTEGER, applied BOOLEAN) LANGUAGE plpgsql AS $$
DECLARE inserted BOOLEAN := FALSE;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  INSERT INTO public.coin_transactions (client_id, amount, type, description, reference)
  VALUES (p_client_id, p_amount, p_type, p_description, p_reference)
  ON CONFLICT (reference) DO NOTHING
  RETURNING TRUE INTO inserted;
  IF COALESCE(inserted, FALSE) THEN
    UPDATE public.clients SET coins = coins + p_amount WHERE id = p_client_id;
  END IF;
  RETURN QUERY SELECT c.coins, COALESCE(inserted, FALSE) FROM public.clients c WHERE c.id = p_client_id;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sparrowx_service') THEN
    GRANT USAGE ON SCHEMA public TO sparrowx_service;
    GRANT SELECT, INSERT, UPDATE ON public.clients, public.subscriptions, public.coin_transactions TO sparrowx_service;
    GRANT SELECT ON public.promo_codes TO sparrowx_service;
    GRANT EXECUTE ON FUNCTION public.spend_coins(UUID, INTEGER, TEXT) TO sparrowx_service;
    GRANT EXECUTE ON FUNCTION public.credit_coins(UUID, INTEGER, TEXT, TEXT, TEXT) TO sparrowx_service;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web_anon') THEN
    -- Security invariant: web_anon MUST NEVER have access to wallet/subscription tables or coin RPCs
    REVOKE ALL ON public.clients, public.subscriptions, public.coin_transactions, public.promo_codes FROM web_anon;
    REVOKE EXECUTE ON FUNCTION public.spend_coins(UUID, INTEGER, TEXT) FROM web_anon;
    REVOKE EXECUTE ON FUNCTION public.credit_coins(UUID, INTEGER, TEXT, TEXT, TEXT) FROM web_anon;
  END IF;
  PERFORM pg_notify('pgrst', 'reload schema');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
`;

async function ensureGamePortalSchema(pool: pg.Pool): Promise<void> {
  if (schemaReady) return;
  if (!schemaPromise) {
    schemaPromise = pool
      .query(GAME_PORTAL_SCHEMA_SQL)
      .then(() => {
        schemaReady = true;
      })
      .catch((err) => {
        schemaPromise = null;
        throw err;
      });
  }
  await schemaPromise;
}

async function getDirectPgPool(): Promise<pg.Pool | null> {
  if (!hasDirectPostgresConfig()) return null;

  if (cachedPool) {
    try {
      await ensureGamePortalSchema(cachedPool);
      return cachedPool;
    } catch (err) {
      console.error("[SparrowX Game DB] Cached PostgreSQL pool error, resetting:", err);
      const stale = cachedPool;
      cachedPool = null;
      schemaReady = false;
      schemaPromise = null;
      await stale.end().catch(() => {});
    }
  }

  if (hasPostgrestConfig() && lastPgFailureAt > 0 && Date.now() - lastPgFailureAt < PG_RETRY_BACKOFF_MS) {
    return null;
  }

  if (poolInitPromise) {
    return poolInitPromise;
  }

  poolInitPromise = (async () => {
    const candidates = buildPgCandidateConfigs();
    let lastErr: unknown = null;
    let lastDiag: string | null = null;

    for (const { cfg, label } of candidates) {
      const pool = new Pool(cfg);
      pool.on("error", (poolErr) => {
        console.error("[SparrowX Game DB] Idle PostgreSQL client error:", poolErr);
        if (cachedPool === pool) {
          cachedPool = null;
          schemaReady = false;
          schemaPromise = null;
        }
      });
      try {
        await pool.query("SELECT 1");
        await ensureGamePortalSchema(pool);
        cachedPool = pool;
        lastPgFailureAt = 0;
        lastDirectPgDiag = null;
        return pool;
      } catch (err) {
        lastErr = err;
        const diag = formatSafePgError(err, label);
        // Prefer preserving auth/database/permission diagnostics over subsequent ECONNREFUSED on secondary fallback hosts
        if (!lastDiag || /28P01|3D000|28000|42501|42P01/.test(diag) || !/28P01|3D000|28000|42501|42P01/.test(lastDiag)) {
          lastDiag = diag;
        }
        await pool.end().catch(() => {});
      }
    }

    lastPgFailureAt = Date.now();
    lastDirectPgDiag = lastDiag;
    console.warn(
      "[SparrowX Game DB] Direct PostgreSQL unavailable:",
      lastDiag ?? (lastErr instanceof Error ? lastErr.message : lastErr),
    );
    if (!hasPostgrestConfig()) {
      throw new DbError(503, lastDiag ?? (lastErr instanceof Error ? lastErr.message : "PostgreSQL connection failed"));
    }
    return null;
  })().finally(() => {
    poolInitPromise = null;
  });

  return poolInitPromise;
}

export async function resetGameDbPoolForTests(): Promise<void> {
  poolInitPromise = null;
  if (cachedPool) {
    const stale = cachedPool;
    cachedPool = null;
    await stale.end().catch(() => {});
  }
  schemaReady = false;
  schemaPromise = null;
  lastPgFailureAt = 0;
  lastDirectPgDiag = null;
}

// ---------------- Row Normalizers ----------------

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : String(value ?? "");
}

function normalizeClientRow(r: Record<string, unknown>): ClientRow {
  const email = r.email == null ? null : String(r.email);
  const discordId = String(r.discord_id);
  const uid =
    normalizeFiveDigitUid(r.user_uid) || deriveFiveDigitUid(email || discordId || String(r.id));
  return {
    id: String(r.id),
    user_uid: uid,
    discord_id: discordId,
    discord_username: String(r.discord_username),
    discord_avatar: r.discord_avatar == null ? null : String(r.discord_avatar),
    email,
    ptero_user_id: r.ptero_user_id == null ? null : Number(r.ptero_user_id),
    ptero_username: r.ptero_username == null ? null : String(r.ptero_username),
    ptero_password_enc: r.ptero_password_enc == null ? null : String(r.ptero_password_enc),
    coins: Number(r.coins) || 0,
    created_at: toIso(r.created_at),
  };
}

function normalizeSubRow(r: Record<string, unknown>): SubRow {
  return {
    id: String(r.id),
    client_id: String(r.client_id),
    ptero_server_id: r.ptero_server_id == null ? null : Number(r.ptero_server_id),
    service_type: String(r.service_type) as ServiceId,
    plan_name: String(r.plan_name),
    price_coins: Number(r.price_coins) || 0,
    status: String(r.status) as Subscription["status"],
    expires_at: toIso(r.expires_at),
    created_at: toIso(r.created_at),
  };
}

function normalizeTxRow(r: Record<string, unknown>): TxRow {
  return {
    id: String(r.id),
    client_id: String(r.client_id),
    amount: Number(r.amount) || 0,
    type: String(r.type) as TxType,
    description: String(r.description),
    created_at: toIso(r.created_at),
  };
}

function isInvalidUuidError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "22P02";
}

// ---------------- PostgREST Fallback Client ----------------

function buildPostgrestBaseUrls(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | undefined) => {
    if (!raw) return;
    const clean = raw.trim().replace(/\/+$/, "");
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  add(env("POSTGREST_URL"));
  add(env("POSTGREST_INTERNAL_URL"));
  add(env("SPARROWX_DB_REST_URL"));
  if (process.env.NODE_ENV === "production" && out.length > 0) {
    const pgrstPort = env("PGRST_HOST_PORT") || env("POSTGREST_PORT") || "3001";
    add(`http://127.0.0.1:${pgrstPort}`);
  }
  return out;
}

async function pgRest<T>(path: string, init: RequestInit & { prefer?: string } = {}): Promise<T> {
  const bases = buildPostgrestBaseUrls();
  if (bases.length === 0) {
    throw new DbError(503, "Database is not configured (set POSTGRES_HOST/PASSWORD or POSTGREST_URL)");
  }
  const key = env("POSTGREST_API_KEY");
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (init.prefer) headers.Prefer = init.prefer;

  let lastNetErr: unknown = null;
  for (const base of bases) {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { ...init, headers });
    } catch (err) {
      lastNetErr = err;
      continue;
    }
    const text = await res.text();
    if (!res.ok) {
      console.error(`PostgREST ${init.method ?? "GET"} ${path} [${res.status}]: ${text}`);
      throw new DbError(res.status, text);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  const netMsg = lastNetErr instanceof Error ? lastNetErr.message : String(lastNetErr ?? "PostgREST unreachable");
  throw new DbError(503, `PostgREST unreachable: ${netMsg}`);
}

const q = encodeURIComponent;

// ---------------- Data Operations ----------------

export async function findClientByDiscordId(discordId: string): Promise<ClientRow | null> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at
       FROM public.clients
       WHERE discord_id = $1
       LIMIT 1`,
      [discordId],
    );
    return res.rows[0] ? normalizeClientRow(res.rows[0]) : null;
  }
  const rows = await pgRest<ClientRow[]>(`/clients?discord_id=eq.${q(discordId)}&limit=1`);
  return rows[0] ?? null;
}

export async function findClientByEmail(email: string): Promise<ClientRow | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at
       FROM public.clients
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [clean],
    );
    return res.rows[0] ? normalizeClientRow(res.rows[0]) : null;
  }
  const rows = await pgRest<ClientRow[]>(`/clients?email=eq.${q(clean)}&limit=1`);
  return rows[0] ?? null;
}

export async function findClientByUid(uid: string): Promise<ClientRow | null> {
  const cleanUid = normalizeFiveDigitUid(uid);
  if (!cleanUid) return null;
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at
       FROM public.clients
       WHERE user_uid = $1
       LIMIT 1`,
      [cleanUid],
    );
    if (res.rows[0]) return normalizeClientRow(res.rows[0]);
    const all = await listAllClients(400);
    return all.find((c) => normalizeFiveDigitUid(c.user_uid) === cleanUid) ?? null;
  }
  const rows = await pgRest<ClientRow[]>(`/clients?user_uid=eq.${q(cleanUid)}&limit=1`);
  return rows[0] ?? null;
}

export async function getClient(id: string): Promise<ClientRow | null> {
  const pool = await getDirectPgPool();
  if (pool) {
    try {
      const res = await pool.query<Record<string, unknown>>(
        `SELECT id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at
         FROM public.clients
         WHERE id = $1::uuid
         LIMIT 1`,
        [id],
      );
      return res.rows[0] ? normalizeClientRow(res.rows[0]) : null;
    } catch (err) {
      if (isInvalidUuidError(err)) return null;
      throw err;
    }
  }
  const rows = await pgRest<ClientRow[]>(`/clients?id=eq.${q(id)}&limit=1`);
  return rows[0] ?? null;
}

export async function insertClient(row: Omit<ClientRow, "id" | "created_at" | "coins">): Promise<ClientRow> {
  const assignedUid =
    normalizeFiveDigitUid(row.user_uid) || deriveFiveDigitUid(row.email || row.discord_id);
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `INSERT INTO public.clients (user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at`,
      [
        assignedUid,
        row.discord_id,
        row.discord_username,
        row.discord_avatar,
        row.email,
        row.ptero_user_id,
        row.ptero_username,
        row.ptero_password_enc,
      ],
    );
    const first = res.rows[0];
    if (!first) throw new Error("Failed to insert client row");
    return normalizeClientRow(first);
  }
  const rows = await pgRest<ClientRow[]>(`/clients`, {
    method: "POST",
    body: JSON.stringify({ ...row, user_uid: assignedUid }),
    prefer: "return=representation",
  });
  const first = rows[0];
  if (!first) throw new Error("Failed to insert client row");
  return first;
}

const CLIENT_UPDATABLE_COLS = [
  "user_uid",
  "discord_id",
  "discord_username",
  "discord_avatar",
  "email",
  "ptero_user_id",
  "ptero_username",
  "ptero_password_enc",
  "coins",
] as const;

export async function updateClient(id: string, patch: Partial<ClientRow>): Promise<ClientRow> {
  const pool = await getDirectPgPool();
  if (pool) {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const col of CLIENT_UPDATABLE_COLS) {
      if (Object.prototype.hasOwnProperty.call(patch, col) && patch[col] !== undefined) {
        values.push(patch[col]);
        sets.push(`${col} = $${values.length}`);
      }
    }
    if (sets.length === 0) {
      const existing = await getClient(id);
      if (!existing) throw new Error("Failed to update client row");
      return existing;
    }
    values.push(id);
    const res = await pool.query<Record<string, unknown>>(
      `UPDATE public.clients
       SET ${sets.join(", ")}
       WHERE id = $${values.length}::uuid
       RETURNING id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at`,
      values,
    );
    const first = res.rows[0];
    if (!first) throw new Error("Failed to update client row");
    return normalizeClientRow(first);
  }
  const rows = await pgRest<ClientRow[]>(`/clients?id=eq.${q(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
    prefer: "return=representation",
  });
  const first = rows[0];
  if (!first) throw new Error("Failed to update client row");
  return first;
}

/** Atomic debit (SQL function). Throws DbError with "insufficient_coins" when the balance is too low. */
export async function spendCoins(clientId: string, amount: number, description: string): Promise<number> {
  const pool = await getDirectPgPool();
  if (pool) {
    try {
      const res = await pool.query<{ balance: number }>(
        `SELECT public.spend_coins($1::uuid, $2::integer, $3::text) AS balance`,
        [clientId, amount, description],
      );
      const first = res.rows[0];
      if (!first) throw new DbError(500, "spend_coins returned no rows");
      return Number(first.balance) || 0;
    } catch (err) {
      if (err instanceof DbError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new DbError(msg.includes("insufficient_coins") || msg.includes("invalid_amount") ? 400 : 500, msg);
    }
  }
  return pgRest<number>(`/rpc/spend_coins`, {
    method: "POST",
    body: JSON.stringify({ p_client_id: clientId, p_amount: amount, p_description: description }),
  });
}

/** Idempotent credit: a repeated reference is ignored. Returns the balance and whether it was applied. */
export async function creditCoins(
  clientId: string,
  amount: number,
  type: TxType,
  description: string,
  reference: string | null,
): Promise<{ balance: number; applied: boolean }> {
  const pool = await getDirectPgPool();
  if (pool) {
    try {
      const res = await pool.query<{ balance: number; applied: boolean }>(
        `SELECT balance, applied FROM public.credit_coins($1::uuid, $2::integer, $3::text, $4::text, $5::text)`,
        [clientId, amount, type, description, reference],
      );
      const first = res.rows[0];
      if (!first) throw new DbError(500, "credit_coins returned empty result");
      return { balance: Number(first.balance) || 0, applied: Boolean(first.applied) };
    } catch (err) {
      if (err instanceof DbError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new DbError(msg.includes("invalid_amount") ? 400 : 500, msg);
    }
  }
  const rows = await pgRest<{ balance: number; applied: boolean }[]>(`/rpc/credit_coins`, {
    method: "POST",
    body: JSON.stringify({
      p_client_id: clientId,
      p_amount: amount,
      p_type: type,
      p_description: description,
      p_reference: reference,
    }),
  });
  if (Array.isArray(rows)) {
    const first = rows[0];
    if (!first) throw new Error("credit_coins returned empty array");
    return first;
  }
  return rows as unknown as { balance: number; applied: boolean };
}

export async function listTransactions(clientId: string, limit = 25): Promise<Transaction[]> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, client_id, amount, type, description, created_at
       FROM public.coin_transactions
       WHERE client_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT $2`,
      [clientId, limit],
    );
    return res.rows.map((raw) => {
      const r = normalizeTxRow(raw);
      return { id: r.id, amount: r.amount, type: r.type, description: r.description, createdAt: r.created_at };
    });
  }
  const rows = await pgRest<TxRow[]>(`/coin_transactions?client_id=eq.${q(clientId)}&order=created_at.desc&limit=${limit}`);
  return rows.map((r) => ({ id: r.id, amount: r.amount, type: r.type, description: r.description, createdAt: r.created_at }));
}

export async function listSubscriptions(clientId: string): Promise<Subscription[]> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at, created_at
       FROM public.subscriptions
       WHERE client_id = $1::uuid
       ORDER BY created_at DESC`,
      [clientId],
    );
    return res.rows.map((r) => subFromRow(normalizeSubRow(r)));
  }
  const rows = await pgRest<SubRow[]>(`/subscriptions?client_id=eq.${q(clientId)}&order=created_at.desc`);
  return rows.map(subFromRow);
}

export async function listAllClients(limit = 250): Promise<ClientRow[]> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, user_uid, discord_id, discord_username, discord_avatar, email, ptero_user_id, ptero_username, ptero_password_enc, coins, created_at
       FROM public.clients
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return res.rows.map(normalizeClientRow);
  }
  return pgRest<ClientRow[]>(`/clients?order=created_at.desc&limit=${limit}`);
}

export async function listAllClientsWithUid(limit = 300): Promise<Array<ClientRow & { user_uid: string }>> {
  const rows = await listAllClients(limit);
  return rows.map((r) => ({
    ...r,
    user_uid: normalizeFiveDigitUid(r.user_uid) || deriveFiveDigitUid(r.email || r.discord_id || r.id),
  }));
}

export async function listAllSubscriptions(limit = 400): Promise<SubRow[]> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at, created_at
       FROM public.subscriptions
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return res.rows.map(normalizeSubRow);
  }
  return pgRest<SubRow[]>(`/subscriptions?order=created_at.desc&limit=${limit}`);
}

export async function getSubscriptionById(id: string): Promise<SubRow | null> {
  const pool = await getDirectPgPool();
  if (pool) {
    try {
      const res = await pool.query<Record<string, unknown>>(
        `SELECT id, client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at, created_at
         FROM public.subscriptions
         WHERE id = $1::uuid
         LIMIT 1`,
        [id],
      );
      return res.rows[0] ? normalizeSubRow(res.rows[0]) : null;
    } catch (err) {
      if (isInvalidUuidError(err)) return null;
      throw err;
    }
  }
  const rows = await pgRest<SubRow[]>(`/subscriptions?id=eq.${q(id)}&limit=1`);
  return rows[0] ?? null;
}

export async function listRecentTransactions(limit = 60): Promise<TxRow[]> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `SELECT id, client_id, amount, type, description, created_at
       FROM public.coin_transactions
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    return res.rows.map(normalizeTxRow);
  }
  return pgRest<TxRow[]>(`/coin_transactions?order=created_at.desc&limit=${limit}`);
}

export async function insertSubscription(row: Omit<SubRow, "id" | "created_at">): Promise<Subscription> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<Record<string, unknown>>(
      `INSERT INTO public.subscriptions (client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::timestamptz)
       RETURNING id, client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at, created_at`,
      [
        row.client_id,
        row.ptero_server_id,
        row.service_type,
        row.plan_name,
        row.price_coins,
        row.status,
        row.expires_at,
      ],
    );
    const first = res.rows[0];
    if (!first) throw new Error("Failed to insert subscription row");
    return subFromRow(normalizeSubRow(first));
  }
  const rows = await pgRest<SubRow[]>(`/subscriptions`, {
    method: "POST",
    body: JSON.stringify(row),
    prefer: "return=representation",
  });
  const first = rows[0];
  if (!first) throw new Error("Failed to insert subscription row");
  return subFromRow(first);
}

const SUB_UPDATABLE_COLS = ["status", "expires_at", "price_coins", "plan_name", "service_type"] as const;

export async function updateSubscription(
  id: string,
  patch: Partial<Pick<SubRow, "status" | "expires_at" | "price_coins" | "plan_name" | "service_type">>,
): Promise<Subscription> {
  const pool = await getDirectPgPool();
  if (pool) {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const col of SUB_UPDATABLE_COLS) {
      if (Object.prototype.hasOwnProperty.call(patch, col) && patch[col] !== undefined) {
        values.push(patch[col]);
        sets.push(col === "expires_at" ? `${col} = $${values.length}::timestamptz` : `${col} = $${values.length}`);
      }
    }
    if (sets.length === 0) {
      const existing = await getSubscriptionById(id);
      if (!existing) throw new Error("Failed to update subscription row");
      return subFromRow(existing);
    }
    values.push(id);
    const res = await pool.query<Record<string, unknown>>(
      `UPDATE public.subscriptions
       SET ${sets.join(", ")}
       WHERE id = $${values.length}::uuid
       RETURNING id, client_id, ptero_server_id, service_type, plan_name, price_coins, status, expires_at, created_at`,
      values,
    );
    const first = res.rows[0];
    if (!first) throw new Error("Failed to update subscription row");
    return subFromRow(normalizeSubRow(first));
  }
  const rows = await pgRest<SubRow[]>(`/subscriptions?id=eq.${q(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
    prefer: "return=representation",
  });
  const first = rows[0];
  if (!first) throw new Error("Failed to update subscription row");
  return subFromRow(first);
}

export async function findPromo(code: string): Promise<{ code: string; coins: number } | null> {
  const pool = await getDirectPgPool();
  if (pool) {
    const res = await pool.query<{ code: string; coins: number }>(
      `SELECT code, coins FROM public.promo_codes WHERE code = $1 AND active IS TRUE LIMIT 1`,
      [code],
    );
    const first = res.rows[0];
    return first ? { code: String(first.code), coins: Number(first.coins) || 0 } : null;
  }
  const rows = await pgRest<{ code: string; coins: number }[]>(
    `/promo_codes?code=eq.${q(code)}&active=is.true&select=code,coins&limit=1`,
  );
  return rows[0] ?? null;
}

export interface AppUserUidRow {
  id: string;
  email: string;
  full_name: string;
  admin: string;
  user_uid: string | null;
  tenant_id: string | null;
  created_at?: string;
}

/**
 * Lists users from `public.app_users` (including Google/GitHub/email Master SSO users)
 * with their assigned 5-digit UID so admin coin management covers all registered accounts.
 */
export async function listAllAppUsersWithUid(limit = 400): Promise<AppUserUidRow[]> {
  const pool = await getDirectPgPool();
  if (!pool) return [];
  const cap = Math.min(Math.max(1, Math.floor(limit)), 1000);
  try {
    await pool
      .query(`ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS user_uid TEXT`)
      .catch(() => {});
    const res = await pool.query<{
      id: string;
      email: string;
      full_name: string | null;
      admin: string | null;
      user_uid: string | null;
      tenant_id: string | null;
    }>(
      `SELECT id, email, full_name, admin, user_uid, tenant_id
       FROM public.app_users
       WHERE email IS NOT NULL AND TRIM(email) <> ''
       ORDER BY email ASC
       LIMIT $1`,
      [cap],
    );
    return res.rows.map((r) => {
      const email = String(r.email || "").trim().toLowerCase();
      return {
        id: String(r.id),
        email,
        full_name: String(r.full_name || email.split("@")[0] || "Client"),
        admin: String(r.admin || "no").toLowerCase() === "yes" ? "yes" : "no",
        user_uid: normalizeFiveDigitUid(r.user_uid) || deriveFiveDigitUid(email),
        tenant_id: r.tenant_id ? String(r.tenant_id) : null,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Mirrors updated client wallet balance into `public.billing_credits` when present
 * so Master Portal Billing & Game/Cloud wallets stay synchronized.
 */
export async function syncBillingCreditsForEmail(
  email: string,
  balance: number,
  tenantId?: string | null,
): Promise<void> {
  const pool = await getDirectPgPool();
  if (!pool) return;
  const cleanEmail = email.trim().toLowerCase();
  const safeBalance = Math.max(0, Math.round(Number(balance) || 0));
  if (!cleanEmail) return;
  try {
    const checkTable = await pool.query<{ reg: string | null }>(
      `SELECT to_regclass('public.billing_credits')::text AS reg`,
    );
    if (!checkTable.rows[0]?.reg) return;
    const upd = await pool.query(
      `UPDATE public.billing_credits
       SET balance = $2::numeric, updated_at = NOW()
       WHERE LOWER(user_email) = LOWER($1)`,
      [cleanEmail, safeBalance],
    );
    if ((upd.rowCount ?? 0) === 0) {
      let resolvedTenant = tenantId?.trim() || null;
      if (!resolvedTenant) {
        const tRes = await pool
          .query<{ tenant_id: string | null }>(
            `SELECT tenant_id FROM public.app_users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
            [cleanEmail],
          )
          .catch(() => ({ rows: [] as Array<{ tenant_id: string | null }> }));
        resolvedTenant = tRes.rows[0]?.tenant_id || null;
      }
      const id = `CRD-${cleanEmail.replace(/[^a-z0-9]/g, "").slice(0, 8)}-${Date.now().toString(36)}`;
      await pool.query(
        `INSERT INTO public.billing_credits (id, tenant_id, user_email, balance, updated_at)
         VALUES ($1, $2, $3, $4::numeric, NOW())`,
        [id, resolvedTenant, cleanEmail, safeBalance],
      );
    }
  } catch {
    // Non-fatal mirror sync
  }
}

function subFromRow(r: SubRow): Subscription {
  return {
    id: r.id,
    pteroServerId: r.ptero_server_id,
    serviceType: r.service_type,
    planName: r.plan_name,
    priceCoins: r.price_coins,
    status: r.status,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
  };
}
