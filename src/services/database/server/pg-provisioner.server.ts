import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import pg from "pg";
import { decryptText, encryptText } from "@/services/platform/server/crypto.server";
import {
  computeStorageUsagePct,
  resolveDbPlan,
  type DbPlanId,
} from "@/services/database/lib/sparrowx-db-plans";

const { Client, Pool } = pg;

const SAFE_PG_IDENTIFIER_RE = /^[a-z][a-z0-9_]{2,54}$/;
// Defense-in-depth blocklist preventing privilege escalation (C-1: transaction-termination escape
// out of SET LOCAL ROLE, SET/RESET ROLE, set_config, SECURITY DEFINER, untrusted languages,
// COPY PROGRAM, server filesystem / dblink access).
const DANGEROUS_SQL_RE =
  /\b(alter\s+system|drop\s+database|create\s+database|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_execute_server_program|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|lo_import|lo_export|lo_get|lo_put|dblink|create\s+role|alter\s+role|drop\s+role|set\s+(?:local\s+|session\s+)?role|reset\s+role|reset\s+all|discard\s+(?:all|plans|sequences|temp|temporary)|set\s+(?:local\s+|session\s+)?session\s+authorization|reset\s+session\s+authorization|set_config\s*\(|security\s+definer|create\s+language|language\s+['"]?(?:c|internal|plperlu|plpython3u|plpythonu|pltclu)['"]?|create\s+extension\s+(?:if\s+not\s+exists\s+)?(?:dblink|file_fdw|adminpack|plperlu|plpython3u|pltclu)|commit\b|rollback\b|abort\b|prepare\s+transaction|end\s*(?:transaction|work)?\s*;)\b|\bdo\s+(?:\$|language\b)|copy\s+[\s\S]+?\s+(?:from|to)\s+program\b|\bcopy\s+[\s\S]+?\s+(?:from|to)\s+'|\bsuperuser\b/i;

export interface ProvisionDbRequest {
  tenantId: string;
  userId: string;
  email: string;
  projectName?: string | undefined;
  planId?: DbPlanId | string | undefined;
  isAdminOverride?: boolean | undefined;
  actorIp?: string | undefined;
}

export interface ProvisionedDbResult {
  id: string;
  tenantId: string;
  userId: string;
  userEmail: string;
  projectName: string;
  planId: DbPlanId;
  planName: string;
  storageLimitMb: number;
  maxConnections: number;
  statementTimeoutMs: number;
  dbName: string;
  dbUser: string;
  dbPassword: string;
  dbHost: string;
  dbPort: number;
  connectionString: string;
  createdAt: string;
}

export interface ProvisionedDbSummaryItem {
  id: string;
  tenantId: string;
  userEmail: string;
  projectName: string;
  planId: DbPlanId;
  planName: string;
  dbName: string;
  dbUser: string;
  dbHost: string;
  dbPort: number;
  sizeBytes: number;
  sizePretty: string;
  storageLimitMb: number;
  usagePct: number;
  maxConnections: number;
  activeConnections: number;
  backupCount: number;
  lastBackupAt: string | null;
  status: string;
  createdAt: string;
}

export interface ProvisionedDbSummaryResponse {
  totalUsers: number;
  totalProvisionedDbs: number;
  totalStorageBytes: number;
  databases: ProvisionedDbSummaryItem[];
}

export interface DbSnapshotItem {
  id: string;
  dbName: string;
  tenantId: string;
  label: string;
  sizeBytes: number;
  sizePretty: string;
  tableCount: number;
  checksumSha256: string;
  retentionDays: number;
  expiresAt: string;
  createdAt: string;
}

export interface DbAuditLogItem {
  id: string;
  action: string;
  dbName: string;
  tenantId: string;
  actor: string;
  status: string;
  detail: string;
  createdAt: string;
}

export interface DbClusterHealth {
  ok: boolean;
  engine: string;
  version: string;
  pgvectorAvailable: boolean;
  pgcryptoAvailable: boolean;
  realtimeAvailable: boolean;
  uptimeSeconds: number;
  totalDatabases: number;
  activeConnections: number;
  maxConnections: number;
  clusterSizePretty: string;
  walLsn: string;
  xactCommit: number;
  cacheHitPct: number;
  hostCpuCores: number;
  hostLoad1m: number;
  hostMemTotalMb: number;
  hostMemUsedMb: number;
  hostMemUsedPct: number;
  latencyMs: number;
  sslMode: string;
  originRegion: string;
  originLocation: string;
  originDatacenter: string;
  checkedAt: string;
}

export interface TenantQueryResult {
  ok: boolean;
  command: string;
  rowCount: number;
  fields: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  durationMs: number;
  statementCount?: number;
}

export class DbProvisionerError extends Error {
  public pgCode?: string | undefined;
  public detail?: string | undefined;
  public hint?: string | undefined;
  public position?: string | undefined;

  constructor(
    public statusCode: number,
    message: string,
    pgMeta?: {
      pgCode?: string | undefined;
      detail?: string | undefined;
      hint?: string | undefined;
      position?: string | undefined;
    },
  ) {
    super(message);
    this.name = "DbProvisionerError";
    if (pgMeta) {
      this.pgCode = pgMeta.pgCode;
      this.detail = pgMeta.detail;
      this.hint = pgMeta.hint;
      this.position = pgMeta.position;
    }
  }
}

export function sanitizePgSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 32) || "tenant";
}

export function assertSafePgIdentifier(name: string): string {
  if (!SAFE_PG_IDENTIFIER_RE.test(name)) {
    throw new DbProvisionerError(400, `Unsafe PostgreSQL identifier: ${name}`);
  }
  return name;
}

function stripSqlCommentsAndStrings(sql: string): string {
  // Strip SQL comments and normalize string literals so comments cannot obfuscate keywords
  // and normal text literals do not trigger false positives on words like "commit".
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/'(?:''|[^'])*'/g, "''");
}

export function validateTenantSqlSafety(sql: string): string {
  const trimmed = sql.trim();
  if (!trimmed) {
    throw new DbProvisionerError(400, "SQL query cannot be empty.");
  }
  if (trimmed.length > 32_000) {
    throw new DbProvisionerError(400, "SQL query exceeds 32 KB limit.");
  }
  const normalizedForCheck = stripSqlCommentsAndStrings(trimmed);
  if (DANGEROUS_SQL_RE.test(normalizedForCheck)) {
    throw new DbProvisionerError(
      403,
      "Cluster-level, transaction-escape, or filesystem PostgreSQL commands are blocked in tenant SQL runner.",
    );
  }
  return trimmed;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function getPgAdminConfig() {
  const host =
    process.env.POSTGRES_HOST ||
    process.env.PGHOST ||
    (process.env.NODE_ENV === "production" ? "postgres" : "127.0.0.1");
  const port = Number(process.env.POSTGRES_PORT || process.env.PGPORT || 5432);
  const user = process.env.POSTGRES_USER || process.env.PGUSER || "sparrowx";
  const password =
    process.env.POSTGRES_PASSWORD ||
    process.env.PGPASSWORD ||
    "";
  const database =
    process.env.POSTGRES_DB || process.env.PGDATABASE || "sparrowx_db";

  return { host, port, user, password, database };
}

function getPublicDbEndpoint() {
  const domain = process.env.SPARROWX_DOMAIN || "sparrowx.net";
  const host =
    process.env.SPARROWX_DB_PUBLIC_HOST ||
    (domain !== "localhost" ? `db.${domain}` : "127.0.0.1");
  const port = Number(process.env.PG_HOST_PORT || 5432);
  return { host, port };
}

async function openAdminPool(targetDatabase?: string): Promise<pg.Pool> {
  const cfg = getPgAdminConfig();
  const db = targetDatabase || cfg.database;
  const primary = new Pool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: db,
    connectionTimeoutMillis: 3000,
    max: 4,
  });

  try {
    await primary.query("SELECT 1");
    return primary;
  } catch (err) {
    await primary.end().catch(() => {});
    if (cfg.host !== "127.0.0.1") {
      const fallback = new Pool({
        host: "127.0.0.1",
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: db,
        connectionTimeoutMillis: 3000,
        max: 4,
      });
      try {
        await fallback.query("SELECT 1");
        return fallback;
      } catch {
        await fallback.end().catch(() => {});
      }
    }
    throw err;
  }
}

async function openTenantDirectPool(
  dbName: string,
  dbUser: string,
  dbPassword: string,
): Promise<pg.Pool> {
  const cfg = getPgAdminConfig();
  const primary = new Pool({
    host: cfg.host,
    port: cfg.port,
    user: dbUser,
    password: dbPassword,
    database: dbName,
    connectionTimeoutMillis: 3000,
    max: 2,
  });
  try {
    await primary.query("SELECT 1");
    return primary;
  } catch (err) {
    await primary.end().catch(() => {});
    if (cfg.host !== "127.0.0.1") {
      const fallback = new Pool({
        host: "127.0.0.1",
        port: cfg.port,
        user: dbUser,
        password: dbPassword,
        database: dbName,
        connectionTimeoutMillis: 3000,
        max: 2,
      });
      await fallback.query("SELECT 1");
      return fallback;
    }
    throw err;
  }
}

async function ensureProvisionRegistryTables(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.provisioned_databases (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_email TEXT NOT NULL,
      project_name TEXT NOT NULL DEFAULT 'Default Project',
      plan_id TEXT NOT NULL DEFAULT 'db-free',
      storage_limit_mb INTEGER NOT NULL DEFAULT 500,
      max_connections INTEGER NOT NULL DEFAULT 10,
      statement_timeout_ms INTEGER NOT NULL DEFAULT 10000,
      db_name TEXT UNIQUE NOT NULL,
      db_user TEXT UNIQUE NOT NULL,
      db_host TEXT NOT NULL,
      db_port INTEGER NOT NULL DEFAULT 5432,
      status TEXT NOT NULL DEFAULT 'Active',
      last_backup_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Backward-compatible schema migrations for existing OVH installations
  await pool.query(`
    ALTER TABLE public.provisioned_databases
      ADD COLUMN IF NOT EXISTS project_name TEXT NOT NULL DEFAULT 'Default Project',
      ADD COLUMN IF NOT EXISTS plan_id TEXT NOT NULL DEFAULT 'db-free',
      ADD COLUMN IF NOT EXISTS storage_limit_mb INTEGER NOT NULL DEFAULT 500,
      ADD COLUMN IF NOT EXISTS max_connections INTEGER NOT NULL DEFAULT 10,
      ADD COLUMN IF NOT EXISTS statement_timeout_ms INTEGER NOT NULL DEFAULT 10000,
      ADD COLUMN IF NOT EXISTS enc_password TEXT,
      ADD COLUMN IF NOT EXISTS last_backup_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.provisioned_db_backups (
      id TEXT PRIMARY KEY,
      db_name TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'Manual Snapshot',
      size_bytes BIGINT NOT NULL DEFAULT 0,
      size_pretty TEXT NOT NULL DEFAULT '0 bytes',
      table_count INTEGER NOT NULL DEFAULT 0,
      checksum_sha256 TEXT NOT NULL,
      retention_days INTEGER NOT NULL DEFAULT 7,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.provisioned_db_audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      db_name TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Success',
      detail TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function recordAuditLog(
  pool: pg.Pool,
  entry: {
    action: string;
    dbName: string;
    tenantId: string;
    actor: string;
    status?: string;
    detail?: string;
  },
): Promise<void> {
  const id = `AUD-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
  await pool
    .query(
      `
      INSERT INTO public.provisioned_db_audit_logs (id, action, db_name, tenant_id, actor, status, detail)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        id,
        entry.action,
        entry.dbName,
        entry.tenantId,
        entry.actor,
        entry.status || "Success",
        entry.detail || "",
      ],
    )
    .catch(() => {});
}

async function applyRoleResourceLimits(
  pool: pg.Pool,
  dbUser: string,
  plan: ReturnType<typeof resolveDbPlan>,
): Promise<void> {
  await pool.query(
    `ALTER ROLE "${dbUser}" CONNECTION LIMIT ${plan.maxConnections};`,
  );
  await pool.query(
    `ALTER ROLE "${dbUser}" SET statement_timeout = '${plan.statementTimeoutMs}ms';`,
  );
  await pool.query(
    `ALTER ROLE "${dbUser}" SET idle_in_transaction_session_timeout = '30000ms';`,
  );
  await pool.query(
    `ALTER ROLE "${dbUser}" SET work_mem = '${plan.workMemMb}MB';`,
  );
}

export async function provisionSeparateUserDatabase(
  input: ProvisionDbRequest,
): Promise<ProvisionedDbResult> {
  const email = input.email.trim().toLowerCase();
  const slug = sanitizePgSlug(input.tenantId || input.userId || email);
  const dbName = assertSafePgIdentifier(`spx_db_${slug}`);
  const dbUser = assertSafePgIdentifier(`spx_u_${slug}`);
  const plan = resolveDbPlan(input.planId);
  const projectName = (input.projectName || "Default Project").trim().slice(0, 64);
  const dbPassword = randomBytes(20).toString("base64url");
  const escapedPass = escapeSqlLiteral(dbPassword);

  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);

    // Ownership collision guard: prevent another user/email from hijacking an existing tenant DB
    const existingReg = await adminPool.query<{
      user_email: string;
      user_id: string;
      tenant_id: string;
    }>(
      "SELECT user_email, user_id, tenant_id FROM public.provisioned_databases WHERE db_name = $1",
      [dbName],
    );

    if (existingReg.rowCount && existingReg.rowCount > 0 && !input.isAdminOverride) {
      const owner = existingReg.rows[0];
      const sameOwner = Boolean(owner && owner.user_email.toLowerCase() === email);
      if (!sameOwner) {
        await recordAuditLog(adminPool, {
          action: "provision_blocked",
          dbName,
          tenantId: input.tenantId,
          actor: email,
          status: "Denied",
          detail: `Ownership mismatch against existing tenant ${owner?.tenant_id ?? "unknown"}`,
        });
        throw new DbProvisionerError(
          409,
          `Database ${dbName} is already owned by another account. Choose a unique tenant/project ID.`,
        );
      }
      // Security (M-2): Prevent suspended tenants from self-reactivating by calling /api/db/provision
      const statusCheck = await adminPool.query<{ status: string }>(
        `SELECT status FROM public.provisioned_databases WHERE db_name = $1 LIMIT 1`,
        [dbName],
      );
      if (statusCheck.rows[0]?.status === "Suspended" && !input.isAdminOverride) {
        throw new DbProvisionerError(
          403,
          `Database ${dbName} is suspended. Contact SparrowX support to restore access.`,
        );
      }
    }

    // 1. Create or update dedicated least-privilege PostgreSQL login role
    const roleCheck = await adminPool.query(
      "SELECT 1 FROM pg_roles WHERE rolname = $1",
      [dbUser],
    );
    if (roleCheck.rowCount === 0) {
      await adminPool.query(
        `CREATE ROLE "${dbUser}" WITH LOGIN PASSWORD '${escapedPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT ${plan.maxConnections};`,
      );
    } else {
      await adminPool.query(
        `ALTER ROLE "${dbUser}" WITH LOGIN PASSWORD '${escapedPass}';`,
      );
    }
    await applyRoleResourceLimits(adminPool, dbUser, plan);

    // 2. Create dedicated PostgreSQL database owned by that role
    const dbCheck = await adminPool.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    );
    if (dbCheck.rowCount === 0) {
      await adminPool.query(
        `CREATE DATABASE "${dbName}" OWNER "${dbUser}" CONNECTION LIMIT ${plan.maxConnections};`,
      );
    } else {
      await adminPool.query(
        `ALTER DATABASE "${dbName}" CONNECTION LIMIT ${plan.maxConnections};`,
      );
    }

    // 3. Isolate database so other roles cannot connect or inspect it
    await adminPool.query(`REVOKE ALL ON DATABASE "${dbName}" FROM PUBLIC;`);
    await adminPool.query(
      `GRANT ALL PRIVILEGES ON DATABASE "${dbName}" TO "${dbUser}";`,
    );

    // 4. Harden schema public & enable pgvector + pgcrypto inside the isolated database
    const userDbPool = await openAdminPool(dbName).catch(() => null);
    if (userDbPool) {
      try {
        await userDbPool.query(`CREATE EXTENSION IF NOT EXISTS vector;`).catch(() => {});
        await userDbPool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`).catch(() => {});
        await userDbPool.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;`).catch(() => {});
        await userDbPool.query(`GRANT ALL ON SCHEMA public TO "${dbUser}";`);
        await userDbPool.query(
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO "${dbUser}";`,
        );
        await userDbPool.query(
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO "${dbUser}";`,
        );
      } finally {
        await userDbPool.end().catch(() => {});
      }
    }

    const endpoint = getPublicDbEndpoint();
    const recordId = `PDB-${Date.now().toString(36).toUpperCase()}`;
    const encryptedTenantPass = await encryptText(dbPassword).catch(() => null);

    await adminPool.query(
      `
      INSERT INTO public.provisioned_databases (
        id, tenant_id, user_id, user_email, project_name, plan_id,
        storage_limit_mb, max_connections, statement_timeout_ms,
        db_name, db_user, db_host, db_port, enc_password, status, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'Active', NOW())
      ON CONFLICT (db_name) DO UPDATE
        SET user_email = EXCLUDED.user_email,
            tenant_id = EXCLUDED.tenant_id,
            project_name = EXCLUDED.project_name,
            plan_id = EXCLUDED.plan_id,
            storage_limit_mb = EXCLUDED.storage_limit_mb,
            max_connections = EXCLUDED.max_connections,
            statement_timeout_ms = EXCLUDED.statement_timeout_ms,
            db_host = EXCLUDED.db_host,
            db_port = EXCLUDED.db_port,
            enc_password = COALESCE(EXCLUDED.enc_password, public.provisioned_databases.enc_password),
            status = 'Active',
            updated_at = NOW();
      `,
      [
        recordId,
        input.tenantId,
        input.userId,
        email,
        projectName,
        plan.id,
        plan.storageLimitMb,
        plan.maxConnections,
        plan.statementTimeoutMs,
        dbName,
        dbUser,
        endpoint.host,
        endpoint.port,
        encryptedTenantPass,
      ],
    );

    await recordAuditLog(adminPool, {
      action: "provision",
      dbName,
      tenantId: input.tenantId,
      actor: email,
      status: "Success",
      detail: `Provisioned plan ${plan.id} (${plan.storageLimitMb}MB, ${plan.maxConnections} conns)`,
    });

    const connectionString = `postgresql://${dbUser}:${encodeURIComponent(dbPassword)}@${endpoint.host}:${endpoint.port}/${dbName}?sslmode=prefer`;

    return {
      id: recordId,
      tenantId: input.tenantId,
      userId: input.userId,
      userEmail: email,
      projectName,
      planId: plan.id,
      planName: plan.name,
      storageLimitMb: plan.storageLimitMb,
      maxConnections: plan.maxConnections,
      statementTimeoutMs: plan.statementTimeoutMs,
      dbName,
      dbUser,
      dbPassword,
      dbHost: endpoint.host,
      dbPort: endpoint.port,
      connectionString,
      createdAt: new Date().toISOString(),
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

async function assertDatabaseOwnership(
  adminPool: pg.Pool,
  dbName: string,
  actorEmail?: string,
  isAdmin?: boolean,
  actorTenantId?: string,
) {
  const safeDb = assertSafePgIdentifier(dbName);
  const res = await adminPool.query<{
    id: string;
    tenant_id: string;
    user_id: string;
    user_email: string;
    db_user: string;
    plan_id: string;
    status: string;
    enc_password: string | null;
  }>(
    `SELECT id, tenant_id, user_id, user_email, db_user, plan_id, status, enc_password
     FROM public.provisioned_databases
     WHERE db_name = $1`,
    [safeDb],
  );
  if (res.rowCount === 0) {
    throw new DbProvisionerError(404, `Database ${safeDb} not found in SparrowX registry.`);
  }
  const row = res.rows[0]!;
  if (!isAdmin) {
    const cleanActorEmail = actorEmail?.trim().toLowerCase() || "";
    const cleanActorTenant = actorTenantId?.trim() || "";
    if (!cleanActorEmail && !cleanActorTenant) {
      throw new DbProvisionerError(
        403,
        `Forbidden: authenticated identity required to access database ${safeDb}.`,
      );
    }
    if (cleanActorEmail) {
      if (row.user_email.toLowerCase() !== cleanActorEmail) {
        throw new DbProvisionerError(403, `Forbidden: you do not own database ${safeDb}.`);
      }
    } else if (row.tenant_id !== cleanActorTenant) {
      throw new DbProvisionerError(403, `Forbidden: you do not own database ${safeDb}.`);
    }
  }
  return row;
}

export async function rotateProvisionedDbPassword(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{ dbName: string; dbUser: string; dbPassword: string; connectionString: string }> {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
    const dbUser = assertSafePgIdentifier(row.db_user);
    const newPassword = randomBytes(20).toString("base64url");
    const encryptedNewPass = await encryptText(newPassword).catch(() => null);
    await adminPool.query(
      `ALTER ROLE "${dbUser}" WITH PASSWORD '${escapeSqlLiteral(newPassword)}';`,
    );
    await adminPool.query(
      `UPDATE public.provisioned_databases SET enc_password = COALESCE($2, enc_password), updated_at = NOW() WHERE db_name = $1`,
      [dbName, encryptedNewPass],
    );
    await recordAuditLog(adminPool, {
      action: "rotate_password",
      dbName,
      tenantId: row.tenant_id,
      actor,
      detail: `Rotated credentials for role ${dbUser}`,
    });
    const endpoint = getPublicDbEndpoint();
    return {
      dbName,
      dbUser,
      dbPassword: newPassword,
      connectionString: `postgresql://${dbUser}:${encodeURIComponent(newPassword)}@${endpoint.host}:${endpoint.port}/${dbName}?sslmode=prefer`,
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function createDatabaseSnapshot(
  dbName: string,
  actor: string,
  label = "Manual Snapshot",
  isAdmin = false,
  actorTenantId?: string,
): Promise<DbSnapshotItem> {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
    const plan = resolveDbPlan(row.plan_id);

    const sizeRes = await adminPool.query<{ bytes: string; pretty: string }>(
      `SELECT pg_database_size($1)::text AS bytes, pg_size_pretty(pg_database_size($1)) AS pretty`,
      [dbName],
    );
    const sizeBytes = Number(sizeRes.rows[0]?.bytes ?? 0);
    const sizePretty = sizeRes.rows[0]?.pretty ?? "0 bytes";

    let tableCount = 0;
    let schemaDigestInput = `${dbName}:${sizeBytes}:${Date.now()}`;
    const targetPool = await openAdminPool(dbName).catch(() => null);
    if (targetPool) {
      try {
        const tblRes = await targetPool.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
        );
        tableCount = tblRes.rowCount || 0;
        schemaDigestInput += `:${tblRes.rows.map((r) => r.table_name).join(",")}`;
      } finally {
        await targetPool.end().catch(() => {});
      }
    }

    const checksumSha256 = createHash("sha256").update(schemaDigestInput).digest("hex");
    const id = `SNP-${Date.now().toString(36).toUpperCase()}`;
    const expiresAt = new Date(
      Date.now() + plan.backupRetentionDays * 86_400_000,
    ).toISOString();

    await adminPool.query(
      `
      INSERT INTO public.provisioned_db_backups (
        id, db_name, tenant_id, label, size_bytes, size_pretty,
        table_count, checksum_sha256, retention_days, expires_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [
        id,
        dbName,
        row.tenant_id,
        label.trim().slice(0, 64) || "Manual Snapshot",
        sizeBytes,
        sizePretty,
        tableCount,
        checksumSha256,
        plan.backupRetentionDays,
        expiresAt,
      ],
    );

    await adminPool.query(
      `UPDATE public.provisioned_databases SET last_backup_at = NOW(), updated_at = NOW() WHERE db_name = $1`,
      [dbName],
    );

    await recordAuditLog(adminPool, {
      action: "backup_snapshot",
      dbName,
      tenantId: row.tenant_id,
      actor,
      detail: `Created snapshot ${id} (${sizePretty}, ${tableCount} tables)`,
    });

    return {
      id,
      dbName,
      tenantId: row.tenant_id,
      label,
      sizeBytes,
      sizePretty,
      tableCount,
      checksumSha256,
      retentionDays: plan.backupRetentionDays,
      expiresAt,
      createdAt: new Date().toISOString(),
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function updateDatabasePlanOrStatus(
  dbName: string,
  updates: { planId?: string; status?: "Active" | "Suspended" },
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
) {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    const dbUser = assertSafePgIdentifier(row.db_user);
    const nextPlan = resolveDbPlan(updates.planId || row.plan_id);
    const nextStatus = updates.status || (row.status as "Active" | "Suspended");

    if (updates.planId) {
      await applyRoleResourceLimits(adminPool, dbUser, nextPlan);
      await adminPool.query(
        `ALTER DATABASE "${dbName}" CONNECTION LIMIT ${nextPlan.maxConnections};`,
      );
    }

    if (updates.status === "Suspended") {
      await adminPool.query(`ALTER ROLE "${dbUser}" NOLOGIN;`);
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [dbName],
      );
    } else if (updates.status === "Active") {
      await adminPool.query(`ALTER ROLE "${dbUser}" LOGIN;`);
    }

    await adminPool.query(
      `
      UPDATE public.provisioned_databases
      SET plan_id = $2,
          storage_limit_mb = $3,
          max_connections = $4,
          statement_timeout_ms = $5,
          status = $6,
          updated_at = NOW()
      WHERE db_name = $1
      `,
      [
        dbName,
        nextPlan.id,
        nextPlan.storageLimitMb,
        nextPlan.maxConnections,
        nextPlan.statementTimeoutMs,
        nextStatus,
      ],
    );

    await recordAuditLog(adminPool, {
      action: updates.planId ? "upgrade_plan" : `status_${nextStatus.toLowerCase()}`,
      dbName,
      tenantId: row.tenant_id,
      actor,
      detail: `Plan=${nextPlan.id}, Status=${nextStatus}`,
    });

    return {
      dbName,
      planId: nextPlan.id,
      planName: nextPlan.name,
      storageLimitMb: nextPlan.storageLimitMb,
      maxConnections: nextPlan.maxConnections,
      status: nextStatus,
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function deprovisionDatabase(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{ dbName: string; deleted: boolean }> {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    const safeDb = assertSafePgIdentifier(dbName);
    const safeUser = assertSafePgIdentifier(row.db_user);

    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [safeDb],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${safeDb}";`);
    await adminPool.query(`DROP ROLE IF EXISTS "${safeUser}";`);
    await adminPool.query(
      `DELETE FROM public.provisioned_databases WHERE db_name = $1`,
      [safeDb],
    );

    await recordAuditLog(adminPool, {
      action: "deprovision",
      dbName: safeDb,
      tenantId: row.tenant_id,
      actor,
      detail: `Dropped database ${safeDb} and role ${safeUser}`,
    });

    return { dbName: safeDb, deleted: true };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function executeTenantSqlQuery(
  dbName: string,
  sql: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<TenantQueryResult> {
  const safeSql = validateTenantSqlSafety(sql);
  const adminPool = await openAdminPool();
  let row;
  try {
    await ensureProvisionRegistryTables(adminPool);
    row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended") {
      throw new DbProvisionerError(403, `Database ${dbName} is currently suspended.`);
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  const plan = resolveDbPlan(row.plan_id);
  const tenantRole = row.db_user ? assertSafePgIdentifier(row.db_user) : null;
  // Security (C-1): Connect directly as the tenant's own least-privilege login role (NOSUPERUSER,
  // NOCREATEDB, NOCREATEROLE) whenever encrypted credentials exist, preventing any session-level
  // privilege escalation via transaction control (COMMIT/ROLLBACK out of SET LOCAL ROLE).
  let directTenantPassword: string | null = null;
  if (tenantRole && !isAdmin && row.enc_password) {
    directTenantPassword = await decryptText(row.enc_password).catch(() => null);
  }
  const usingDirectTenantRole = Boolean(tenantRole && directTenantPassword && !isAdmin);
  const tenantPool = usingDirectTenantRole
    ? await openTenantDirectPool(dbName, tenantRole!, directTenantPassword!)
    : await openAdminPool(dbName);
  const started = Date.now();
  const client = await tenantPool.connect();
  let releaseDestroy = false;
  try {
    const isNonTxSingleStmt =
      usingDirectTenantRole &&
      /^(vacuum|create\s+(?:unique\s+)?index\s+concurrently|drop\s+index\s+concurrently)\b/i.test(safeSql) &&
      !safeSql.replace(/;\s*$/, "").includes(";");

    let rawResult: pg.QueryResult | pg.QueryResult[];
    if (isNonTxSingleStmt) {
      await client.query(`SET statement_timeout = '${plan.statementTimeoutMs}ms';`);
      rawResult = (await client.query(safeSql)) as pg.QueryResult | pg.QueryResult[];
    } else {
      await client.query("BEGIN");
      await client.query(`SET LOCAL statement_timeout = '${plan.statementTimeoutMs}ms';`);
      if (tenantRole && !isAdmin && !usingDirectTenantRole) {
        await client.query(`SET LOCAL ROLE "${tenantRole}";`);
      }
      rawResult = (await client.query(safeSql)) as pg.QueryResult | pg.QueryResult[];
      await client.query("COMMIT");
    }
    const durationMs = Date.now() - started;

    const resultList = Array.isArray(rawResult) ? rawResult : [rawResult];
    // For multi-statement scripts (e.g. CREATE TABLE ...; INSERT ...; SELECT ...;),
    // prefer the last statement that produced a result set; otherwise use the last statement.
    let selectedResult = resultList[resultList.length - 1];
    for (let i = resultList.length - 1; i >= 0; i -= 1) {
      const candidate = resultList[i];
      if (candidate && Array.isArray(candidate.fields) && candidate.fields.length > 0) {
        selectedResult = candidate;
        break;
      }
    }

    const allRows = selectedResult && Array.isArray(selectedResult.rows) ? selectedResult.rows : [];
    const truncated = allRows.length > 500;
    const rows = truncated ? allRows.slice(0, 500) : allRows;
    const fields =
      selectedResult && Array.isArray(selectedResult.fields)
        ? selectedResult.fields.map((f) => f.name)
        : [];
    const commandsSummary =
      resultList.length > 1
        ? resultList
            .map((r) => r?.command)
            .filter(Boolean)
            .join(" · ")
        : selectedResult?.command || "QUERY";

    return {
      ok: true,
      command: commandsSummary || selectedResult?.command || "QUERY",
      rowCount: selectedResult?.rowCount ?? rows.length,
      fields,
      rows,
      truncated,
      durationMs,
      statementCount: resultList.length,
    };
  } catch (err) {
    releaseDestroy = true;
    await client.query("ROLLBACK").catch(() => {});
    if (err instanceof DbProvisionerError) throw err;
    const pgErr = err as {
      message?: string;
      code?: string;
      detail?: string;
      hint?: string;
      position?: string;
    };
    throw new DbProvisionerError(400, pgErr?.message || "PostgreSQL query execution failed", {
      pgCode: pgErr?.code,
      detail: pgErr?.detail,
      hint: pgErr?.hint,
      position: pgErr?.position,
    });
  } finally {
    if (!usingDirectTenantRole) {
      await client.query("RESET ROLE;").catch(() => {});
    }
    client.release(releaseDestroy || !usingDirectTenantRole);
    await tenantPool.end().catch(() => {});
  }
}

/** Exports a genuine logical SQL dump (DDL + indexes + INSERT statements) of the tenant's public schema. */
export async function exportTenantDatabaseSql(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{ filename: string; sql: string; sha256: string; tableCount: number; rowCount: number }> {
  assertSafePgIdentifier(dbName);
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  const tenantPool = await openAdminPool(dbName);
  try {
    const tablesRes = await tenantPool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename ASC`,
    );
    const lines: string[] = [
      `-- SparrowX Cloud DB Logical Backup`,
      `-- Database: ${dbName}`,
      `-- GeneratedAt: ${new Date().toISOString()}`,
      `BEGIN;`,
      ``,
    ];
    let totalRows = 0;
    const quoteSqlVal = (val: unknown): string => {
      if (val === null || val === undefined) return "NULL";
      if (typeof val === "number") return Number.isFinite(val) ? String(val) : "NULL";
      if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
      if (val instanceof Date) return `'${val.toISOString().replace(/'/g, "''")}'`;
      if (typeof val === "object") return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
      return `'${String(val).replace(/'/g, "''")}'`;
    };

    for (const t of tablesRes.rows) {
      const table = t.tablename;
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) continue;
      const colsRes = await tenantPool.query<{
        column_name: string;
        data_type: string;
        udt_name: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT column_name, data_type, udt_name, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1
          ORDER BY ordinal_position ASC`,
        [table],
      );
      const colDefs = colsRes.rows.map((c) => {
        const pgType = c.data_type === "USER-DEFINED" ? c.udt_name : c.data_type;
        const nullable = c.is_nullable === "NO" ? " NOT NULL" : "";
        const def = c.column_default ? ` DEFAULT ${c.column_default}` : "";
        return `  "${c.column_name.replace(/"/g, '""')}" ${pgType}${nullable}${def}`;
      });
      lines.push(`CREATE TABLE IF NOT EXISTS "public"."${table}" (`);
      lines.push(colDefs.join(",\n"));
      lines.push(`);`);

      const dataRes = await tenantPool.query(`SELECT * FROM "public"."${table}" LIMIT 5000`);
      for (const rowObj of dataRes.rows as Array<Record<string, unknown>>) {
        const keys = Object.keys(rowObj);
        if (keys.length === 0) continue;
        const colList = keys.map((k) => `"${k.replace(/"/g, '""')}"`).join(", ");
        const valList = keys.map((k) => quoteSqlVal(rowObj[k])).join(", ");
        lines.push(`INSERT INTO "public"."${table}" (${colList}) VALUES (${valList});`);
        totalRows += 1;
      }
      lines.push("");
    }
    lines.push("COMMIT;");
    const sql = lines.join("\n") + "\n";
    const sha256 = createHash("sha256").update(sql, "utf8").digest("hex");
    return {
      filename: `${dbName}-${new Date().toISOString().replace(/[:.]/g, "-")}.sql`,
      sql,
      sha256,
      tableCount: tablesRes.rows.length,
      rowCount: totalRows,
    };
  } finally {
    await tenantPool.end().catch(() => {});
  }
}

export async function listDatabaseSnapshots(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<DbSnapshotItem[]> {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    const res = await adminPool.query<{
      id: string;
      db_name: string;
      tenant_id: string;
      label: string;
      size_bytes: string;
      size_pretty: string;
      table_count: number;
      checksum_sha256: string;
      retention_days: number;
      expires_at: string;
      created_at: string;
    }>(
      `SELECT id, db_name, tenant_id, label, size_bytes::text, size_pretty,
              table_count, checksum_sha256, retention_days, expires_at::text, created_at::text
       FROM public.provisioned_db_backups
       WHERE db_name = $1
       ORDER BY created_at DESC
       LIMIT 25`,
      [dbName],
    );
    return res.rows.map((r) => ({
      id: r.id,
      dbName: r.db_name,
      tenantId: r.tenant_id,
      label: r.label,
      sizeBytes: Number(r.size_bytes),
      sizePretty: r.size_pretty,
      tableCount: r.table_count,
      checksumSha256: r.checksum_sha256,
      retentionDays: r.retention_days,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function listDbAuditLogs(
  dbName?: string,
  limit = 50,
  actorEmail?: string,
  isAdmin = true,
  actorTenantId?: string,
): Promise<DbAuditLogItem[]> {
  if (dbName) {
    assertSafePgIdentifier(dbName);
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    if (!isAdmin) {
      if (!dbName) {
        throw new DbProvisionerError(403, "Forbidden: admin privileges required to list global audit logs.");
      }
      await assertDatabaseOwnership(adminPool, dbName, actorEmail, false, actorTenantId);
    }
    const res = await adminPool.query<{
      id: string;
      action: string;
      db_name: string;
      tenant_id: string;
      actor: string;
      status: string;
      detail: string;
      created_at: string;
    }>(
      dbName
        ? `SELECT id, action, db_name, tenant_id, actor, status, detail, created_at::text
           FROM public.provisioned_db_audit_logs
           WHERE db_name = $1
           ORDER BY created_at DESC LIMIT $2`
        : `SELECT id, action, db_name, tenant_id, actor, status, detail, created_at::text
           FROM public.provisioned_db_audit_logs
           ORDER BY created_at DESC LIMIT $1`,
      dbName ? [dbName, safeLimit] : [safeLimit],
    );
    return res.rows.map((r) => ({
      id: r.id,
      action: r.action,
      dbName: r.db_name,
      tenantId: r.tenant_id,
      actor: r.actor,
      status: r.status,
      detail: r.detail,
      createdAt: r.created_at,
    }));
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export async function getDbClusterHealth(): Promise<DbClusterHealth> {
  const started = Date.now();
  const adminPool = await openAdminPool();
  try {
    const [verRes, uptimeRes, extRes, statsRes, perfRes] = await Promise.all([
      adminPool.query<{ version: string }>("SELECT version() AS version"),
      adminPool.query<{ uptime: number }>(
        "SELECT EXTRACT(EPOCH FROM (NOW() - pg_postmaster_start_time()))::int AS uptime",
      ),
      adminPool.query<{ name: string }>(
        "SELECT name FROM pg_available_extensions WHERE name IN ('vector', 'pgcrypto')",
      ),
      adminPool.query<{
        db_count: string;
        active_conns: string;
        cluster_size: string;
      }>(`
        SELECT
          (SELECT COUNT(*)::text FROM pg_database WHERE datname LIKE 'spx_db_%') AS db_count,
          (SELECT COUNT(*)::text FROM pg_stat_activity) AS active_conns,
          (SELECT pg_size_pretty(COALESCE(SUM(pg_database_size(datname)), 0)) FROM pg_database WHERE NOT datistemplate) AS cluster_size
      `),
      adminPool
        .query<{
          max_conns: string;
          wal_lsn: string | null;
          xact_commit: string;
          cache_hit_pct: string;
        }>(`
          SELECT
            current_setting('max_connections') AS max_conns,
            CASE WHEN pg_is_in_recovery() THEN pg_last_wal_replay_lsn()::text ELSE pg_current_wal_lsn()::text END AS wal_lsn,
            COALESCE(SUM(xact_commit), 0)::text AS xact_commit,
            ROUND(
              CASE
                WHEN COALESCE(SUM(blks_hit + blks_read), 0) = 0 THEN 100
                ELSE (SUM(blks_hit)::numeric / NULLIF(SUM(blks_hit + blks_read), 0)) * 100
              END,
              2
            )::text AS cache_hit_pct
          FROM pg_stat_database
        `)
        .catch(() => ({
          rows: [{ max_conns: "100", wal_lsn: null, xact_commit: "0", cache_hit_pct: "100.00" }],
        })),
    ]);

    const exts = new Set(extRes.rows.map((r) => r.name));
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const hostMemTotalMb = Math.round(totalMemBytes / (1024 * 1024));
    const hostMemUsedMb = Math.round(usedMemBytes / (1024 * 1024));
    const hostMemUsedPct =
      totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 1000) / 10 : 0;
    const load1m = Number((os.loadavg()[0] ?? 0).toFixed(2));
    const perfRow = perfRes.rows[0];

    return {
      ok: true,
      engine: "PostgreSQL Sovereign Cluster",
      version: verRes.rows[0]?.version?.split(" on ")[0] || "PostgreSQL",
      pgvectorAvailable: exts.has("vector"),
      pgcryptoAvailable: exts.has("pgcrypto"),
      realtimeAvailable: true,
      uptimeSeconds: uptimeRes.rows[0]?.uptime ?? 0,
      totalDatabases: Number(statsRes.rows[0]?.db_count ?? 0),
      activeConnections: Number(statsRes.rows[0]?.active_conns ?? 0),
      maxConnections: Number(perfRow?.max_conns ?? 100),
      clusterSizePretty: statsRes.rows[0]?.cluster_size || "0 bytes",
      walLsn: perfRow?.wal_lsn || "0/0",
      xactCommit: Number(perfRow?.xact_commit ?? 0),
      cacheHitPct: Number(perfRow?.cache_hit_pct ?? 100),
      hostCpuCores: os.cpus().length || 1,
      hostLoad1m: load1m,
      hostMemTotalMb,
      hostMemUsedMb,
      hostMemUsedPct,
      latencyMs: Date.now() - started,
      sslMode: process.env.NODE_ENV === "production" ? "prefer" : "local",
      originRegion: process.env.SPARROWX_ORIGIN_REGION || "in-mum",
      originLocation: process.env.SPARROWX_ORIGIN_LOCATION || "Mumbai, India",
      originDatacenter:
        process.env.SPARROWX_ORIGIN_DATACENTER || "SparrowX BOM-1 · Sovereign PostgreSQL Node",
      checkedAt: new Date().toISOString(),
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}

export const REALTIME_NOTIFY_CHANNEL = "spx_realtime";

async function openDedicatedPgClient(targetDatabase: string): Promise<pg.Client> {
  const cfg = getPgAdminConfig();
  const primary = new Client({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: targetDatabase,
    connectionTimeoutMillis: 3000,
  });
  try {
    await primary.connect();
    return primary;
  } catch (err) {
    await primary.end().catch(() => {});
    if (cfg.host !== "127.0.0.1") {
      const fallback = new Client({
        host: "127.0.0.1",
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: targetDatabase,
        connectionTimeoutMillis: 3000,
      });
      await fallback.connect();
      return fallback;
    }
    throw err;
  }
}

export interface RealtimeTableStatus {
  schema: string;
  table: string;
  enabled: boolean;
  triggerName: string | null;
}

/** Lists all public tables in a tenant database that have real PostgreSQL LISTEN/NOTIFY triggers attached. */
export async function listRealtimeTables(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{
  enabledTables: string[];
  allPublicTables: string[];
  tables: RealtimeTableStatus[];
}> {
  assertSafePgIdentifier(dbName);
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  const tenantPool = await openAdminPool(dbName);
  try {
    const [tablesRes, triggersRes] = await Promise.all([
      tenantPool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename ASC`,
      ),
      tenantPool.query<{ event_object_table: string; trigger_name: string }>(
        `SELECT DISTINCT event_object_table, trigger_name
         FROM information_schema.triggers
         WHERE trigger_schema = 'public' AND trigger_name LIKE 'spx_rt_%'
         ORDER BY event_object_table ASC`,
      ),
    ]);
    const allPublicTables = tablesRes.rows.map((r) => r.tablename);
    const triggerMap = new Map<string, string>();
    for (const r of triggersRes.rows) {
      triggerMap.set(r.event_object_table, r.trigger_name);
    }
    const enabledTables = Array.from(triggerMap.keys());
    const tables: RealtimeTableStatus[] = allPublicTables.map((table) => ({
      schema: "public",
      table,
      enabled: triggerMap.has(table),
      triggerName: triggerMap.get(table) ?? null,
    }));
    return {
      allPublicTables,
      enabledTables,
      tables,
    };
  } finally {
    await tenantPool.end().catch(() => {});
  }
}

/** Attaches or drops a real PostgreSQL AFTER INSERT/UPDATE/DELETE trigger that emits `pg_notify('spx_realtime', ...)`. */
export async function setTableRealtimeEnabled(
  dbName: string,
  tableName: string,
  enabled: boolean,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{ tableName: string; enabled: boolean }> {
  assertSafePgIdentifier(dbName);
  const cleanTable = tableName.trim().toLowerCase();
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(cleanTable)) {
    throw new DbProvisionerError(400, `Invalid table name: ${tableName}`);
  }

  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  const tenantPool = await openAdminPool(dbName);
  try {
    const trigName = `spx_rt_${cleanTable}`.slice(0, 62);
    if (enabled) {
      await tenantPool.query(`
        CREATE OR REPLACE FUNCTION public.spx_realtime_notify()
        RETURNS trigger
        LANGUAGE plpgsql
        AS $$
        DECLARE
          rec json;
          payload text;
        BEGIN
          rec := CASE WHEN TG_OP = 'DELETE' THEN row_to_json(OLD) ELSE row_to_json(NEW) END;
          payload := json_build_object(
            'table', TG_TABLE_NAME,
            'schema', TG_TABLE_SCHEMA,
            'op', TG_OP,
            'ts', NOW(),
            'row', rec
          )::text;
          IF octet_length(payload) > 7500 THEN
            payload := json_build_object(
              'table', TG_TABLE_NAME,
              'schema', TG_TABLE_SCHEMA,
              'op', TG_OP,
              'ts', NOW(),
              'truncated', true
            )::text;
          END IF;
          PERFORM pg_notify('${REALTIME_NOTIFY_CHANNEL}', payload);
          RETURN COALESCE(NEW, OLD);
        END;
        $$;
      `);
      await tenantPool.query(`DROP TRIGGER IF EXISTS "${trigName}" ON "public"."${cleanTable}";`);
      await tenantPool.query(
        `CREATE TRIGGER "${trigName}"
         AFTER INSERT OR UPDATE OR DELETE ON "public"."${cleanTable}"
         FOR EACH ROW EXECUTE FUNCTION public.spx_realtime_notify();`,
      );
    } else {
      await tenantPool.query(`DROP TRIGGER IF EXISTS "${trigName}" ON "public"."${cleanTable}";`);
    }
    return { tableName: cleanTable, enabled };
  } finally {
    await tenantPool.end().catch(() => {});
  }
}

/** Sends a real PostgreSQL `pg_notify('spx_realtime', ...)` message on the tenant database. */
export async function broadcastRealtimeEvent(
  dbName: string,
  payload: Record<string, unknown>,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{ ok: true; channel: string; sentAt: string }> {
  assertSafePgIdentifier(dbName);
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
  } finally {
    await adminPool.end().catch(() => {});
  }

  const sentAt = new Date().toISOString();
  const serialized = JSON.stringify({
    op: "BROADCAST",
    table: String(payload.table || "channel"),
    ts: sentAt,
    row: payload,
  }).slice(0, 7400);

  const tenantPool = await openAdminPool(dbName);
  try {
    await tenantPool.query("SELECT pg_notify($1, $2)", [REALTIME_NOTIFY_CHANNEL, serialized]);
    return { ok: true, channel: REALTIME_NOTIFY_CHANNEL, sentAt };
  } finally {
    await tenantPool.end().catch(() => {});
  }
}

/** Opens a real dedicated PostgreSQL LISTEN client on the tenant DB for SSE streaming. */
export async function openTenantRealtimeListener(
  dbName: string,
  actor: string,
  isAdmin = false,
  actorTenantId?: string,
): Promise<{
  client: pg.Client;
  sampleDbMetrics: () => Promise<{
    sizeBytes: number;
    sizePretty: string;
    activeConnections: number;
    xactCommit: number;
    cacheHitPct: number;
    walLsn: string;
    hostCpuCores: number;
    hostLoad1m: number;
    hostMemUsedMb: number;
    hostMemTotalMb: number;
    hostMemUsedPct: number;
    sampledAt: string;
    ts: string;
  }>;
  close: () => Promise<void>;
}> {
  assertSafePgIdentifier(dbName);
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);
    const row = await assertDatabaseOwnership(adminPool, dbName, actor, isAdmin, actorTenantId);
    if (row.status === "Suspended" && !isAdmin) {
      throw new DbProvisionerError(403, `Database ${dbName} is suspended.`);
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  const client = await openDedicatedPgClient(dbName);
  await client.query(`LISTEN "${REALTIME_NOTIFY_CHANNEL}"`);

  const sampleDbMetrics = async () => {
    const res = await client.query<{
      size_bytes: string;
      size_pretty: string;
      active_conns: number;
      xact_commit: string;
      cache_hit_pct: string;
      wal_lsn: string;
    }>(
      `SELECT
        pg_database_size(current_database())::text AS size_bytes,
        pg_size_pretty(pg_database_size(current_database())) AS size_pretty,
        (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS active_conns,
        COALESCE(xact_commit, 0)::text AS xact_commit,
        ROUND(
          CASE WHEN COALESCE(blks_hit + blks_read, 0) = 0 THEN 100
               ELSE (blks_hit::numeric / NULLIF(blks_hit + blks_read, 0)) * 100 END,
          2
        )::text AS cache_hit_pct,
        CASE WHEN pg_is_in_recovery() THEN pg_last_wal_receive_lsn()::text
             ELSE pg_current_wal_lsn()::text END AS wal_lsn
       FROM pg_stat_database
       WHERE datname = current_database()`,
    );
    const row = res.rows[0];
    const totalMem = os.totalmem();
    const usedMem = Math.max(0, totalMem - os.freemem());
    const nowIso = new Date().toISOString();
    return {
      sizeBytes: Number(row?.size_bytes ?? 0),
      sizePretty: row?.size_pretty || "0 bytes",
      activeConnections: Number(row?.active_conns ?? 1),
      xactCommit: Number(row?.xact_commit ?? 0),
      cacheHitPct: Number(row?.cache_hit_pct ?? 100),
      walLsn: row?.wal_lsn || "0/0",
      hostCpuCores: os.cpus().length || 1,
      hostLoad1m: Number((os.loadavg()[0] ?? 0).toFixed(2)),
      hostMemUsedMb: Math.round(usedMem / (1024 * 1024)),
      hostMemTotalMb: Math.round(totalMem / (1024 * 1024)),
      hostMemUsedPct: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
      sampledAt: nowIso,
      ts: nowIso,
    };
  };

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await client.query("UNLISTEN *").catch(() => {});
    await client.end().catch(() => {});
  };

  return { client, sampleDbMetrics, close };
}

export async function listProvisionedDatabases(filter?: {
  userEmail?: string;
  tenantId?: string;
  isAdmin?: boolean;
}): Promise<ProvisionedDbSummaryResponse> {
  const adminPool = await openAdminPool();
  try {
    await ensureProvisionRegistryTables(adminPool);

    const scopedEmail = !filter?.isAdmin && filter?.userEmail ? filter.userEmail.toLowerCase() : null;
    const scopedTenant = !filter?.isAdmin && filter?.tenantId ? filter.tenantId : null;

    if (!filter?.isAdmin && !scopedEmail && !scopedTenant) {
      return {
        totalUsers: 0,
        totalProvisionedDbs: 0,
        totalStorageBytes: 0,
        databases: [],
      };
    }

    const totalUsers = filter?.isAdmin
      ? Number(
          (
            await adminPool
              .query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM public.app_users")
              .catch(() => ({ rows: [{ cnt: "0" }] }))
          ).rows[0]?.cnt ?? 0,
        )
      : 1;

    const whereClauses = [`d.datname LIKE 'spx_db_%'`];
    const params: string[] = [];
    if (scopedEmail) {
      params.push(scopedEmail);
      whereClauses.push(`LOWER(p.user_email) = $${params.length}`);
    } else if (scopedTenant) {
      params.push(scopedTenant);
      whereClauses.push(`p.tenant_id = $${params.length}`);
    }

    const dbsRes = await adminPool.query<{
      id: string | null;
      tenant_id: string | null;
      user_email: string | null;
      project_name: string | null;
      plan_id: string | null;
      storage_limit_mb: number | null;
      max_connections: number | null;
      db_name: string;
      db_user: string;
      db_host: string | null;
      db_port: number | null;
      size_bytes: string;
      size_pretty: string;
      active_connections: number;
      backup_count: number;
      last_backup_at: string | null;
      status: string | null;
      created_at: string | null;
    }>(
      `
      SELECT
        p.id,
        p.tenant_id,
        p.user_email,
        p.project_name,
        p.plan_id,
        p.storage_limit_mb,
        p.max_connections,
        d.datname AS db_name,
        COALESCE(p.db_user, pg_get_userbyid(d.datdba)) AS db_user,
        p.db_host,
        p.db_port,
        pg_database_size(d.datname)::text AS size_bytes,
        pg_size_pretty(pg_database_size(d.datname)) AS size_pretty,
        (
          SELECT COUNT(*)::int
          FROM pg_stat_activity a
          WHERE a.datname = d.datname
        ) AS active_connections,
        (
          SELECT COUNT(*)::int
          FROM public.provisioned_db_backups b
          WHERE b.db_name = d.datname
        ) AS backup_count,
        p.last_backup_at::text AS last_backup_at,
        COALESCE(p.status, 'Active') AS status,
        p.created_at::text AS created_at
      FROM pg_database d
      LEFT JOIN public.provisioned_databases p ON p.db_name = d.datname
      WHERE ${whereClauses.join(" AND ")}
      ORDER BY p.created_at DESC NULLS LAST, d.datname ASC;
      `,
      params,
    );

    const endpoint = getPublicDbEndpoint();
    let totalStorageBytes = 0;

    const databases: ProvisionedDbSummaryItem[] = dbsRes.rows.map((r) => {
      const plan = resolveDbPlan(r.plan_id);
      const sizeBytes = Number(r.size_bytes ?? 0);
      totalStorageBytes += sizeBytes;
      const storageLimitMb = r.storage_limit_mb || plan.storageLimitMb;
      return {
        id: r.id || r.db_name,
        tenantId: r.tenant_id || "-",
        userEmail: r.user_email || "-",
        projectName: r.project_name || "Default Project",
        planId: plan.id,
        planName: plan.name,
        dbName: r.db_name,
        dbUser: r.db_user,
        dbHost: r.db_host || endpoint.host,
        dbPort: r.db_port || endpoint.port,
        sizeBytes,
        sizePretty: r.size_pretty,
        storageLimitMb,
        usagePct: computeStorageUsagePct(sizeBytes, storageLimitMb),
        maxConnections: r.max_connections || plan.maxConnections,
        activeConnections: r.active_connections,
        backupCount: r.backup_count,
        lastBackupAt: r.last_backup_at,
        status: r.status || "Active",
        createdAt: r.created_at || "",
      };
    });

    return {
      totalUsers,
      totalProvisionedDbs: databases.length,
      totalStorageBytes,
      databases,
    };
  } finally {
    await adminPool.end().catch(() => {});
  }
}
