-- =============================================================================
-- SparrowX Security Hardening Migration (2026-12-05)
-- Addresses Audit Finding C-02: Revokes excessive anonymous (web_anon / anon)
-- database privileges and enforces fail-closed PostgreSQL access controls.
--
-- Run as PostgreSQL superuser against your production database AFTER verifying
-- the app connects via direct PostgreSQL credentials (POSTGRES_USER/PASSWORD)
-- or an authenticated PostgREST service JWT role (never web_anon).
-- =============================================================================

BEGIN;

-- 1. Revoke all table and sequence privileges from anonymous roles
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'web_anon') THEN
    REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM web_anon;
    REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM web_anon;
    REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM web_anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM web_anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM web_anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM web_anon;
  END IF;
END $$;

-- 2. Enable Row-Level Security on all sensitive tables (fail-closed by default)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'app_users',
    'client_tenants',
    'clients',
    'subscriptions',
    'coin_transactions',
    'promo_codes',
    'billing_credits',
    'billing_transactions',
    'provisioned_databases',
    'provisioned_db_backups',
    'provisioned_db_audit_logs',
    'email_verification_codes',
    'incidents',
    'tenant_ips',
    'audit_logs'
  ]
  LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END IF;
  END LOOP;
END $$;

-- 3. Rotate the PostgREST authenticator role password out of source defaults:
--    Run manually with a strong random password:
--    ALTER ROLE authenticator WITH PASSWORD '<32+ random chars>';

COMMIT;
