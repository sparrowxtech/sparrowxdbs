import { createFileRoute } from "@tanstack/react-router";
import {
  buildDeleteRowSql,
  buildInsertRowSql,
  buildUpdateRowSql,
  quotePgIdent,
  sanitizePgObjectName,
} from "@/services/database/lib/studio-sql";

async function resolveGatewayContext(
  request: Request,
  requiredScope: "read" | "write",
): Promise<
  | {
      ok: true;
      dbName: string;
      actorEmail: string;
      tenantId?: string | undefined;
      isAdmin: boolean;
    }
  | { ok: false; response: Response }
> {
  const { authorizeDbRequest, checkDbRateLimit, extractClientIp } = await import(
    "@/services/database/server/db-auth.server"
  );
  const ip = extractClientIp(request);
  const rate = checkDbRateLimit(`gw-v1:${ip}`, 120, 60_000);
  if (!rate.allowed) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
      ),
    };
  }

  const rawKey =
    request.headers.get("x-sparrowx-gateway-key") ||
    request.headers.get("apikey") ||
    request.headers.get("authorization");

  const { authenticateGatewayApiKey } = await import("@/services/gateway/server/gateway-api.server");
  const keyMatch = await authenticateGatewayApiKey(rawKey);
  if (keyMatch) {
    if (!keyMatch.scopes.includes(requiredScope)) {
      return {
        ok: false,
        response: Response.json(
          { ok: false, error: `Forbidden: API key lacks "${requiredScope}" scope.` },
          { status: 403, headers: { "Cache-Control": "no-store" } },
        ),
      };
    }
    return {
      ok: true,
      dbName: keyMatch.dbName,
      actorEmail: keyMatch.ownerEmail,
      tenantId: keyMatch.tenantId ?? undefined,
      isAdmin: false,
    };
  }

  const auth = await authorizeDbRequest(request);
  if (!auth.authorized || !auth.actorEmail) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Unauthorized: pass x-sparrowx-gateway-key or sign in." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  const url = new URL(request.url);
  let dbName = url.searchParams.get("dbName")?.trim() || "";
  if (!dbName) {
    const { listProvisionedDatabases } = await import("@/services/database/server/pg-provisioner.server");
    const summary = await listProvisionedDatabases({
      userEmail: auth.actorEmail,
      ...(auth.tenantId ? { tenantId: auth.tenantId } : {}),
      isAdmin: auth.isAdmin,
    }).catch(() => ({ databases: [] }));
    dbName = summary.databases[0]?.dbName || "";
  }
  if (!dbName) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "No provisioned database found for this account." },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  return {
    ok: true,
    dbName,
    actorEmail: auth.actorEmail,
    tenantId: auth.tenantId,
    isAdmin: auth.isAdmin,
  };
}

export const Route = createFileRoute("/api/gateway/v1")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const ctx = await resolveGatewayContext(request, "read");
        if (!ctx.ok) return ctx.response;
        const url = new URL(request.url);
        const { executeTenantSqlQuery } = await import("@/services/database/server/pg-provisioner.server");

        try {
          if (url.searchParams.get("meta") === "tables") {
            const res = await executeTenantSqlQuery(
              ctx.dbName,
              `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name ASC;`,
              ctx.actorEmail,
              ctx.isAdmin,
              ctx.tenantId,
            );
            return Response.json(
              {
                ok: true,
                dbName: ctx.dbName,
                tables: res.rows.map((r) => String(r.table_name)),
                durationMs: res.durationMs,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }

          const rawTable = url.searchParams.get("table")?.trim() || "";
          if (!rawTable) {
            return Response.json(
              { ok: false, error: "Query parameter ?table=<name> or ?meta=tables is required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          const table = sanitizePgObjectName(rawTable);
          const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 25));
          const offset = Math.max(0, Math.min(100_000, Number(url.searchParams.get("offset")) || 0));
          const orderParam = url.searchParams.get("order")?.trim() || "";
          let orderClause = "";
          if (orderParam) {
            const [col, dir] = orderParam.split(".");
            if (col) {
              const safeCol = sanitizePgObjectName(col);
              const safeDir = dir?.toLowerCase() === "desc" ? "DESC" : "ASC";
              orderClause = ` ORDER BY ${quotePgIdent(safeCol)} ${safeDir}`;
            }
          }

          const sql = `SELECT * FROM "public".${quotePgIdent(table)}${orderClause} LIMIT ${limit} OFFSET ${offset};`;
          const res = await executeTenantSqlQuery(
            ctx.dbName,
            sql,
            ctx.actorEmail,
            ctx.isAdmin,
            ctx.tenantId,
          );
          return Response.json(
            {
              ok: true,
              dbName: ctx.dbName,
              table,
              count: res.rows.length,
              durationMs: res.durationMs,
              data: res.rows,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 400;
          return Response.json(
            {
              ok: false,
              error:
                status >= 500
                  ? "We ran into an error executing your query. Please try again."
                  : sanitizePublicErrorMessage(err, "Query failed."),
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        const ctx = await resolveGatewayContext(request, "write");
        if (!ctx.ok) return ctx.response;
        const url = new URL(request.url);
        const rawTable = url.searchParams.get("table")?.trim() || "";
        if (!rawTable) {
          return Response.json({ ok: false, error: "Query parameter ?table=<name> is required." }, { status: 400 });
        }
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return Response.json({ ok: false, error: "JSON object body is required." }, { status: 400 });
        }
        try {
          const table = sanitizePgObjectName(rawTable);
          const sql = buildInsertRowSql(table, body);
          const { executeTenantSqlQuery } = await import("@/services/database/server/pg-provisioner.server");
          const res = await executeTenantSqlQuery(
            ctx.dbName,
            sql,
            ctx.actorEmail,
            ctx.isAdmin,
            ctx.tenantId,
          );
          return Response.json(
            { ok: true, dbName: ctx.dbName, table, durationMs: res.durationMs, data: res.rows },
            { status: 201, headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 400;
          return Response.json(
            {
              ok: false,
              error:
                status >= 500
                  ? "We ran into an error inserting data. Please try again."
                  : sanitizePublicErrorMessage(err, "Insert failed."),
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      PATCH: async ({ request }) => {
        const ctx = await resolveGatewayContext(request, "write");
        if (!ctx.ok) return ctx.response;
        const url = new URL(request.url);
        const rawTable = url.searchParams.get("table")?.trim() || "";
        const pkCol = url.searchParams.get("pkCol")?.trim() || "id";
        const pkVal = url.searchParams.get("pkVal")?.trim() || "";
        if (!rawTable || !pkVal) {
          return Response.json(
            { ok: false, error: "Query parameters ?table=<name>&pkVal=<id> are required." },
            { status: 400 },
          );
        }
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return Response.json({ ok: false, error: "JSON object body is required." }, { status: 400 });
        }
        try {
          const table = sanitizePgObjectName(rawTable);
          const sql = buildUpdateRowSql(table, pkCol, pkVal, body);
          const { executeTenantSqlQuery } = await import("@/services/database/server/pg-provisioner.server");
          const res = await executeTenantSqlQuery(
            ctx.dbName,
            sql,
            ctx.actorEmail,
            ctx.isAdmin,
            ctx.tenantId,
          );
          return Response.json(
            { ok: true, dbName: ctx.dbName, table, durationMs: res.durationMs, data: res.rows },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 400;
          return Response.json(
            {
              ok: false,
              error:
                status >= 500
                  ? "We ran into an error updating data. Please try again."
                  : sanitizePublicErrorMessage(err, "Update failed."),
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      DELETE: async ({ request }) => {
        const ctx = await resolveGatewayContext(request, "write");
        if (!ctx.ok) return ctx.response;
        const url = new URL(request.url);
        const rawTable = url.searchParams.get("table")?.trim() || "";
        const pkCol = url.searchParams.get("pkCol")?.trim() || "id";
        const pkVal = url.searchParams.get("pkVal")?.trim() || "";
        if (!rawTable || !pkVal) {
          return Response.json(
            { ok: false, error: "Query parameters ?table=<name>&pkVal=<id> are required." },
            { status: 400 },
          );
        }
        try {
          const table = sanitizePgObjectName(rawTable);
          const sql = buildDeleteRowSql(table, pkCol, pkVal);
          const { executeTenantSqlQuery } = await import("@/services/database/server/pg-provisioner.server");
          const res = await executeTenantSqlQuery(
            ctx.dbName,
            sql,
            ctx.actorEmail,
            ctx.isAdmin,
            ctx.tenantId,
          );
          return Response.json(
            { ok: true, dbName: ctx.dbName, table, durationMs: res.durationMs, deleted: res.rows },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 400;
          return Response.json(
            {
              ok: false,
              error:
                status >= 500
                  ? "We ran into an error deleting data. Please try again."
                  : sanitizePublicErrorMessage(err, "Delete failed."),
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
