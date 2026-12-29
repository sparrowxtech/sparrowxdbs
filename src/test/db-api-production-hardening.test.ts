import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as dbAuth from "@/services/database/server/db-auth.server";
import * as redisRl from "@/services/platform/server/redis-rate-limit.server";
import * as pgProvisioner from "@/services/database/server/pg-provisioner.server";
import { Route as SummaryRoute } from "@/routes/api/db/summary";
import { Route as QueryRoute } from "@/routes/api/db/query";
import { Route as LifecycleRoute } from "@/routes/api/db/lifecycle";
import { Route as RealtimeRoute } from "@/routes/api/db/realtime";
import { Route as HealthRoute } from "@/routes/api/db/health";

type RouteHandler = (ctx: { request: Request }) => Promise<Response>;
type RouteWithHandlers = {
  options: {
    server?: {
      handlers?: {
        GET?: RouteHandler;
        POST?: RouteHandler;
      };
    };
  };
};

function getHandler(route: unknown, method: "GET" | "POST"): RouteHandler {
  const fn = (route as RouteWithHandlers).options.server?.handlers?.[method];
  if (!fn) throw new Error(`Missing ${method} handler`);
  return fn;
}

describe("db.sparrowx.net API production hardening", () => {
  const prevNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = "production";
    vi.spyOn(redisRl, "checkRedisRateLimit").mockResolvedValue({
      allowed: true,
      retryAfterSec: 0,
      backend: "memory",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  });

  it("extractClientIp rejects malformed or injected IP header values", () => {
    const req = new Request("https://db.sparrowx.net/api/db/query", {
      headers: {
        "x-real-ip": "999; DROP TABLE users\r\n",
        "x-forwarded-for": "not-an-ip, 203.0.113.55",
      },
    });
    expect(dbAuth.extractClientIp(req)).toBe("203.0.113.55");

    const allBad = new Request("https://db.sparrowx.net/api/db/query", {
      headers: {
        "x-real-ip": "invalid header value",
        "x-forwarded-for": "also invalid",
      },
    });
    expect(dbAuth.extractClientIp(allBad)).toBe("127.0.0.1");
  });

  it("/api/db/health returns sanitized public payload without internal host metrics for unauthenticated callers", async () => {
    vi.spyOn(dbAuth, "authorizeDbRequest").mockResolvedValue({
      authorized: false,
      isAdmin: false,
      actorId: "anonymous",
    });
    vi.spyOn(pgProvisioner, "getDbClusterHealth").mockResolvedValue({
      ok: true,
      engine: "PostgreSQL Sovereign Cluster",
      version: "PostgreSQL 16.4",
      pgvectorAvailable: true,
      pgcryptoAvailable: true,
      realtimeAvailable: true,
      uptimeSeconds: 9999,
      totalDatabases: 42,
      activeConnections: 19,
      maxConnections: 100,
      clusterSizePretty: "12 GB",
      walLsn: "0/1234ABCD",
      xactCommit: 500000,
      cacheHitPct: 99.8,
      hostCpuCores: 16,
      hostLoad1m: 0.42,
      hostMemTotalMb: 65536,
      hostMemUsedMb: 12000,
      hostMemUsedPct: 18.3,
      latencyMs: 2,
      sslMode: "prefer",
      originRegion: "in-mum",
      originLocation: "Mumbai, India",
      originDatacenter: "SparrowX BOM-1",
      checkedAt: "2026-12-28T10:00:00.000Z",
    });

    const res = await getHandler(HealthRoute, "GET")({
      request: new Request("https://db.sparrowx.net/api/db/health"),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ok).toBe(true);
    expect(json.totalDatabases).toBeUndefined();
    expect(json.walLsn).toBeUndefined();
    expect(json.hostMemTotalMb).toBeUndefined();
  });

  it("/api/db/summary enforces Redis rate limit and sets Cache-Control: no-store", async () => {
    vi.spyOn(redisRl, "checkRedisRateLimit").mockResolvedValueOnce({
      allowed: false,
      retryAfterSec: 17,
      backend: "redis",
    });

    const res = await getHandler(SummaryRoute, "GET")({
      request: new Request("https://db.sparrowx.net/api/db/summary"),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("/api/db/query rejects oversized SQL (>64KB) with 413", async () => {
    const res = await getHandler(QueryRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dbName: "spx_db_demo", sql: "SELECT 1; " + "a".repeat(70_000) }),
      }),
    });
    expect(res.status).toBe(413);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("/api/db/query masks infrastructure SQLSTATEs as sanitized 503 while preserving user SQL errors", async () => {
    vi.spyOn(dbAuth, "authorizeDbRequest").mockResolvedValue({
      authorized: true,
      isAdmin: false,
      actorId: "usr-1",
      actorEmail: "alice@sparrowx.net",
      tenantId: "TNT-ALICE",
    });

    vi.spyOn(pgProvisioner, "executeTenantSqlQuery").mockRejectedValueOnce(
      new pgProvisioner.DbProvisionerError(
        400,
        'password authentication failed for user "spx_admin"',
        { pgCode: "28P01", detail: "internal pg detail" },
      ),
    );
    const infraRes = await getHandler(QueryRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dbName: "spx_db_alice", sql: "SELECT 1;" }),
      }),
    });
    expect(infraRes.status).toBe(503);
    const infraJson = (await infraRes.json()) as Record<string, unknown>;
    expect(infraJson.error).toBe("Database query service is temporarily unavailable. Please try again.");
    expect(infraJson.pgCode).toBeUndefined();
    expect(infraJson.detail).toBeUndefined();
    expect(JSON.stringify(infraJson)).not.toContain("spx_admin");

    vi.spyOn(pgProvisioner, "executeTenantSqlQuery").mockRejectedValueOnce(
      new pgProvisioner.DbProvisionerError(400, 'syntax error at or near "bogus"', {
        pgCode: "42601",
        position: "1",
      }),
    );
    const syntaxRes = await getHandler(QueryRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dbName: "spx_db_alice", sql: "bogus" }),
      }),
    });
    expect(syntaxRes.status).toBe(400);
    const syntaxJson = (await syntaxRes.json()) as Record<string, unknown>;
    expect(syntaxJson.pgCode).toBe("42601");
    expect(String(syntaxJson.error)).toContain("syntax error");
  });

  it("/api/db/lifecycle rejects unsupported actions with 400 and Cache-Control: no-store", async () => {
    const authSpy = vi.spyOn(dbAuth, "authorizeDbRequest");
    const res = await getHandler(LifecycleRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "drop_cluster", dbName: "spx_db_alice" }),
      }),
    });
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(authSpy).not.toHaveBeenCalled();
  });

  it("/api/db/realtime validates broadcast payload type and size", async () => {
    vi.spyOn(dbAuth, "authorizeDbRequest").mockResolvedValue({
      authorized: true,
      isAdmin: false,
      actorId: "usr-1",
      actorEmail: "alice@sparrowx.net",
      tenantId: "TNT-ALICE",
    });

    const badTypeRes = await getHandler(RealtimeRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/realtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "broadcast",
          dbName: "spx_db_alice",
          payload: ["not", "an", "object"],
        }),
      }),
    });
    expect(badTypeRes.status).toBe(400);
    expect(badTypeRes.headers.get("Cache-Control")).toBe("no-store");

    const tooBigRes = await getHandler(RealtimeRoute, "POST")({
      request: new Request("https://db.sparrowx.net/api/db/realtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "broadcast",
          dbName: "spx_db_alice",
          payload: { data: "x".repeat(20_000) },
        }),
      }),
    });
    expect(tooBigRes.status).toBe(413);
    expect(tooBigRes.headers.get("Cache-Control")).toBe("no-store");
  });
});
