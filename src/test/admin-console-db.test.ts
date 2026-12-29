import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pgQueryMock = vi.fn();
const pgEndMock = vi.fn().mockResolvedValue(undefined);
const pgOnMock = vi.fn();

vi.mock("pg", () => {
  class MockPool {
    query = (...args: unknown[]) => pgQueryMock(...args);
    end = (...args: unknown[]) => pgEndMock(...args);
    on = (...args: unknown[]) => pgOnMock(...args);
  }
  return {
    default: { Pool: MockPool },
    Pool: MockPool,
  };
});

describe("Game Portal Admin Console DB & ovh/schema.sql self-healing", () => {
  const savedEnv: Record<string, string | undefined> = {};
  const ENV_KEYS = [
    "DATABASE_URL",
    "POSTGRES_HOST",
    "PGHOST",
    "POSTGRES_PASSWORD",
    "PGPASSWORD",
    "POSTGRES_USER",
    "POSTGRES_DB",
    "POSTGREST_URL",
    "POSTGREST_INTERNAL_URL",
    "SPARROWX_DB_REST_URL",
  ] as const;

  beforeEach(async () => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    pgQueryMock.mockReset();
    pgEndMock.mockClear();
    pgOnMock.mockClear();
    const { resetGameDbPoolForTests } = await import("@/services/database/server/db.server");
    await resetGameDbPoolForTests();
  });

  afterEach(async () => {
    const { resetGameDbPoolForTests } = await import("@/services/database/server/db.server");
    await resetGameDbPoolForTests();
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    vi.restoreAllMocks();
  });

  it("keeps ovh/schema.sql populated with all Game Portal tables, RPCs, reload trigger, and PII revokes", () => {
    const schemaPath = path.resolve(process.cwd(), "ovh", "schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf8");
    expect(sql.length).toBeGreaterThan(5000);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.clients");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.subscriptions");
    expect(sql).toContain("CHECK (price_coins >= 0)");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.coin_transactions");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.promo_codes");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.spend_coins");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.credit_coins");
    expect(sql).toContain("REVOKE ALL ON public.contact_inquiries FROM web_anon");
    expect(sql).toContain("REVOKE ALL ON public.email_verification_codes FROM web_anon");
    expect(sql).toContain("NOTIFY pgrst, 'reload schema'");
  });

  it("detects direct PostgreSQL configuration in integrations().database even without POSTGREST_URL", async () => {
    const { integrations } = await import("@/services/platform/server/config.server");
    expect(integrations().database).toBe(false);

    process.env.POSTGRES_HOST = "postgres";
    process.env.POSTGRES_PASSWORD = "test-strong-password-1234";
    expect(integrations().database).toBe(true);
  });

  it("auto-bootstraps Game Portal schema and serves Admin Console queries directly via PostgreSQL", async () => {
    process.env.POSTGRES_HOST = "127.0.0.1";
    process.env.POSTGRES_PASSWORD = "test-strong-password-1234";
    process.env.POSTGRES_DB = "sparrowx_db";

    const createdAt = new Date("2026-11-28T10:00:00.000Z");
    const expiresAt = new Date("2026-12-28T10:00:00.000Z");

    pgQueryMock.mockImplementation(async (sql: string) => {
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      if (sql.includes("CREATE TABLE IF NOT EXISTS public.clients")) return { rows: [] };
      if (sql.includes("FROM public.clients") && sql.includes("ORDER BY created_at DESC")) {
        return {
          rows: [
            {
              id: "11111111-1111-1111-1111-111111111111",
              discord_id: "google:atchu",
              discord_username: "Atchu Kriz",
              discord_avatar: null,
              email: "atchukriz@gmail.com",
              ptero_user_id: 1,
              ptero_username: "atchukriz_ao24",
              ptero_password_enc: null,
              coins: "250",
              created_at: createdAt,
            },
          ],
        };
      }
      if (sql.includes("FROM public.subscriptions")) {
        return {
          rows: [
            {
              id: "22222222-2222-2222-2222-222222222222",
              client_id: "11111111-1111-1111-1111-111111111111",
              ptero_server_id: 12,
              service_type: "minecraft",
              plan_name: "Diamond Network",
              price_coins: "349",
              status: "active",
              expires_at: expiresAt,
              created_at: createdAt,
            },
          ],
        };
      }
      if (sql.includes("FROM public.coin_transactions")) {
        return {
          rows: [
            {
              id: "33333333-3333-3333-3333-333333333333",
              client_id: "11111111-1111-1111-1111-111111111111",
              amount: "250",
              type: "bonus",
              description: "Admin top-up",
              created_at: createdAt,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const db = await import("@/services/database/server/db.server");
    const [clients, subs, txs] = await Promise.all([
      db.listAllClients(250),
      db.listAllSubscriptions(400),
      db.listRecentTransactions(60),
    ]);

    // Schema bootstrap DDL executed once against PostgreSQL
    const ddlCalls = pgQueryMock.mock.calls.filter(
      (c) => typeof c[0] === "string" && c[0].includes("CREATE TABLE IF NOT EXISTS public.clients"),
    );
    expect(ddlCalls.length).toBe(1);

    expect(clients).toHaveLength(1);
    expect(clients[0]?.email).toBe("atchukriz@gmail.com");
    expect(clients[0]?.coins).toBe(250);
    expect(clients[0]?.created_at).toBe("2026-11-28T10:00:00.000Z");

    expect(subs).toHaveLength(1);
    expect(subs[0]?.price_coins).toBe(349);
    expect(subs[0]?.expires_at).toBe("2026-12-28T10:00:00.000Z");

    expect(txs).toHaveLength(1);
    expect(txs[0]?.amount).toBe(250);
  });

  it("maps insufficient_coins PostgreSQL exceptions to DbError(400) and falls back to PostgREST when PG is not configured", async () => {
    process.env.POSTGRES_HOST = "127.0.0.1";
    process.env.POSTGRES_PASSWORD = "test-strong-password-1234";

    pgQueryMock.mockImplementation(async (sql: string) => {
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      if (sql.includes("CREATE TABLE IF NOT EXISTS public.clients")) return { rows: [] };
      if (sql.includes("public.spend_coins")) {
        throw new Error("insufficient_coins");
      }
      return { rows: [] };
    });

    const db = await import("@/services/database/server/db.server");
    await expect(
      db.spendCoins("11111111-1111-1111-1111-111111111111", 500, "Test debit"),
    ).rejects.toMatchObject({
      status: 400,
      body: "insufficient_coins",
    });

    // Now switch to PostgREST-only mode
    await db.resetGameDbPoolForTests();
    delete process.env.POSTGRES_HOST;
    delete process.env.POSTGRES_PASSWORD;
    process.env.POSTGREST_URL = "http://postgrest.local:3001";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "44444444-4444-4444-4444-444444444444",
            discord_id: "google:postgrest",
            discord_username: "Fallback Client",
            discord_avatar: null,
            email: "fallback@sparrowx.net",
            ptero_user_id: null,
            ptero_username: null,
            ptero_password_enc: null,
            coins: 100,
            created_at: "2026-11-28T12:00:00.000Z",
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const clients = await db.listAllClients(50);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://postgrest.local:3001/clients?order=created_at.desc&limit=50",
      expect.anything(),
    );
    expect(clients[0]?.email).toBe("fallback@sparrowx.net");
  });

  it("records sanitized PG auth diagnostics without leaking passwords and verifies deploy scripts use -U for role sync", async () => {
    process.env.POSTGRES_HOST = "127.0.0.1";
    process.env.POSTGRES_PASSWORD = "SuperSecretPassword_9999!";
    process.env.POSTGRES_DB = "sparrowx_db";

    pgQueryMock.mockRejectedValue(
      Object.assign(new Error('password authentication failed for user "sparrowx"'), { code: "28P01" }),
    );

    const db = await import("@/services/database/server/db.server");
    await expect(db.listAllClients(10)).rejects.toThrow(/28P01/);

    const diag = db.getLastDbDiagnostic();
    expect(diag).toContain("28P01");
    expect(diag).not.toContain("SuperSecretPassword_9999!");

    for (const rel of ["update.sh", "ovh/update.sh", "public/update.sh"]) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(content).not.toContain('docker exec -u postgres sparrowx-postgres psql -d postgres -c "ALTER ROLE');
      expect(content).toContain('psql -U "${_pg_cand}" -d postgres');
    }
    const nodeSrv = fs.readFileSync(path.resolve(process.cwd(), "ovh", "node-server.mjs"), "utf8");
    expect(nodeSrv).toContain('resolve(process.cwd(), ".env")');
  });
});
