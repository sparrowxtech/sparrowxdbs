import { createFileRoute } from "@tanstack/react-router";

const MAX_SQL_PAYLOAD_BYTES = 64 * 1024;
const INFRA_SQLSTATE_RE = /^(?:08|28|3D000|53300|53400|57P0[123]|58|XX)/;

export const Route = createFileRoute("/api/db/query")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const {
          authorizeDbRequest,
          extractClientIp,
        } = await import("@/services/database/server/db-auth.server");
        const { checkRedisRateLimit } = await import("@/services/platform/server/redis-rate-limit.server");
        const { sendDiscordTelemetry } = await import(
          "@/services/platform/server/discord-webhook.server"
        );
        const ip = extractClientIp(request);
        const rate = await checkRedisRateLimit(`query:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          void sendDiscordTelemetry({
            category: "security",
            severity: "high",
            service: "SparrowX Cloud DB",
            title: "SQL Query Rate Limit Triggered",
            ip,
            fields: { RetryAfterSec: rate.retryAfterSec },
          });
          return Response.json(
            { ok: false, error: `Query rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }

        let body: { dbName?: string; sql?: string; email?: string };
        try {
          body = await request.json();
        } catch {
          return Response.json(
            { ok: false, error: "Invalid JSON payload" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const dbName = typeof body.dbName === "string" ? body.dbName.trim() : "";
        const sql = typeof body.sql === "string" ? body.sql : "";
        const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : undefined;

        if (!dbName || !sql.trim()) {
          return Response.json(
            { ok: false, error: "dbName and sql are required" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        if (sql.length > MAX_SQL_PAYLOAD_BYTES) {
          return Response.json(
            { ok: false, error: "SQL query exceeds maximum allowed size (64 KB)." },
            { status: 413, headers: { "Cache-Control": "no-store" } },
          );
        }

        const auth = await authorizeDbRequest(request, email ? { targetEmail: email } : {});
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          const { executeTenantSqlQuery } = await import(
            "@/services/database/server/pg-provisioner.server"
          );
          const result = await executeTenantSqlQuery(
            dbName,
            sql,
            auth.actorEmail || (auth.actorId === "studio-user" || auth.isAdmin ? email || auth.actorId : auth.actorId),
            auth.isAdmin,
            auth.tenantId,
          );
          return Response.json(result, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          const pgErr = err as {
            statusCode?: number;
            message?: string;
            pgCode?: string;
            code?: string;
            detail?: string;
            hint?: string;
            position?: string;
          };
          const rawCode = pgErr?.pgCode || pgErr?.code || "";
          const isFiveCharSqlstate = /^[0-9A-Z]{5}$/.test(rawCode);
          const isInfraFailure = isFiveCharSqlstate && INFRA_SQLSTATE_RE.test(rawCode);
          const status = isInfraFailure
            ? 503
            : pgErr?.statusCode
              ? Number(pgErr.statusCode)
              : 400;
          const isUserSqlError = isFiveCharSqlstate && !isInfraFailure && status < 500;
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const message =
            status >= 500
              ? "Database query service is temporarily unavailable. Please try again."
              : isUserSqlError && err instanceof Error
                ? err.message
                : sanitizePublicErrorMessage(err, "Query execution failed.");
          return Response.json(
            {
              ok: false,
              error: message,
              ...(isUserSqlError ? { pgCode: rawCode } : {}),
              ...(isUserSqlError && typeof pgErr?.detail === "string"
                ? { detail: pgErr.detail.slice(0, 500) }
                : {}),
              ...(isUserSqlError && typeof pgErr?.hint === "string"
                ? { hint: pgErr.hint.slice(0, 500) }
                : {}),
              ...(isUserSqlError && typeof pgErr?.position === "string"
                ? { position: pgErr.position.slice(0, 32) }
                : {}),
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
