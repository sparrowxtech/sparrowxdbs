-- ============================================================================
-- SPARROWX SOVEREIGN SELF-HOSTED POSTGRESQL SCHEMA (OVH UBUNTU SERVER)
-- ============================================================================
-- Initializes all core workspace tables, multi-tenant IP tables, billing
-- ledgers, and PostgREST API roles so SparrowX runs 100% on your own OVH
-- server with zero third-party cloud dependencies.
-- ============================================================================

BEGIN;

-- 0. Enable pgcrypto & pgvector (SparrowX DB Vector Engine) whenever available
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END
$$;

-- 1. Create PostgREST roles for self-hosted REST API (/rest/v1/*)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'web_anon') THEN
    CREATE ROLE web_anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticator') THEN
    -- Password is set at deploy time via ALTER ROLE authenticator (never commit static passwords)
    CREATE ROLE authenticator NOINHERIT NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'sparrowx_service') THEN
    CREATE ROLE sparrowx_service NOLOGIN;
  END IF;
END
$$;

GRANT web_anon TO authenticator;
GRANT sparrowx_service TO authenticator;
GRANT USAGE ON SCHEMA public TO web_anon;
GRANT USAGE ON SCHEMA public TO sparrowx_service;

-- 2. Security Incidents Table
CREATE TABLE IF NOT EXISTS public.incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  time TEXT NOT NULL DEFAULT 'Just now',
  severity TEXT NOT NULL DEFAULT 'Medium',
  status TEXT NOT NULL DEFAULT 'Open',
  assignee TEXT NOT NULL DEFAULT 'Unassigned',
  summary TEXT NOT NULL DEFAULT '',
  playbook TEXT NOT NULL DEFAULT 'Standard Triage Playbook',
  affected_assets INTEGER NOT NULL DEFAULT 1,
  tenant_id TEXT DEFAULT 'default',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Threat Intelligence Feeds (IOCs & Blocklist)
CREATE TABLE IF NOT EXISTS public.threat_feeds (
  id TEXT PRIMARY KEY,
  indicator TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'IPv4',
  actor TEXT NOT NULL DEFAULT 'Unknown',
  confidence INTEGER NOT NULL DEFAULT 85,
  severity TEXT NOT NULL DEFAULT 'High',
  region TEXT NOT NULL DEFAULT 'Global',
  blocked BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen TEXT NOT NULL DEFAULT 'Just now',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Protected Infrastructure Assets
CREATE TABLE IF NOT EXISTS public.assets (
  id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'API Gateway',
  ip TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL DEFAULT 'Production',
  owner TEXT NOT NULL DEFAULT '',
  risk_score INTEGER NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'Protected',
  last_checkin TEXT NOT NULL DEFAULT 'Just now',
  tenant_id TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. CVE & Vulnerability Ledger
CREATE TABLE IF NOT EXISTS public.vulnerabilities (
  id TEXT PRIMARY KEY,
  cve TEXT NOT NULL,
  package_name TEXT NOT NULL DEFAULT '',
  cvss NUMERIC(4,1) NOT NULL DEFAULT 5.0,
  severity TEXT NOT NULL DEFAULT 'Medium',
  affected_hosts INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'Open',
  fix_version TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Compliance & Executive Reports
CREATE TABLE IF NOT EXISTS public.reports (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  framework TEXT NOT NULL DEFAULT 'SOC 2 Type II',
  period TEXT NOT NULL DEFAULT '',
  generated_at TEXT NOT NULL DEFAULT 'Just now',
  author TEXT NOT NULL DEFAULT 'SparrowX Autonomous Compliance',
  status TEXT NOT NULL DEFAULT 'Ready',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Protected Web, API & AI Services
CREATE TABLE IF NOT EXISTS public.protected_services (
  id TEXT PRIMARY KEY,
  tenant_id TEXT DEFAULT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Web App & Website',
  endpoint TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'Active Shield',
  requests_24h TEXT NOT NULL DEFAULT '0',
  blocked_threats INTEGER NOT NULL DEFAULT 0,
  api_key TEXT NOT NULL,
  prompt_shield BOOLEAN NOT NULL DEFAULT FALSE,
  pii_redaction BOOLEAN NOT NULL DEFAULT TRUE,
  tool_call_firewall BOOLEAN NOT NULL DEFAULT FALSE,
  last_heartbeat TEXT NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. SOC Team Members
CREATE TABLE IF NOT EXISTS public.team_members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  initials TEXT NOT NULL DEFAULT 'OP',
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Incident Responder',
  mfa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  on_call BOOLEAN NOT NULL DEFAULT FALSE,
  shift TEXT NOT NULL DEFAULT 'Primary Shift',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. External Integrations
CREATE TABLE IF NOT EXISTS public.integrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  connected BOOLEAN NOT NULL DEFAULT TRUE,
  events_per_min TEXT NOT NULL DEFAULT 'Active',
  last_sync TEXT NOT NULL DEFAULT 'Live',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Multi-Tenant Client Workspaces
CREATE TABLE IF NOT EXISTS public.client_tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  primary_domain TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'Growth',
  status TEXT NOT NULL DEFAULT 'Active',
  enabled_modules JSONB NOT NULL DEFAULT '["web_security"]'::jsonb,
  api_key TEXT NOT NULL,
  api_client_id TEXT DEFAULT NULL,
  database_name TEXT DEFAULT NULL,
  ip_table_name TEXT DEFAULT NULL,
  sdk_verified BOOLEAN NOT NULL DEFAULT FALSE,
  guardrails_active BOOLEAN NOT NULL DEFAULT TRUE,
  requests_per_min INTEGER NOT NULL DEFAULT 0,
  blocked_threats INTEGER NOT NULL DEFAULT 0,
  avg_latency_ms INTEGER NOT NULL DEFAULT 12,
  quota_used_pct INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Dedicated Tenant IP Database Table (Isolated by tenant_id & table_name)
CREATE TABLE IF NOT EXISTS public.tenant_ips (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  database_name TEXT NOT NULL,
  table_name TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'Server Origin Host',
  type TEXT NOT NULL DEFAULT 'server_wan',
  status TEXT NOT NULL DEFAULT 'Active',
  last_probe_status TEXT DEFAULT 'Pending',
  last_probe_latency_ms INTEGER DEFAULT NULL,
  last_probe_at TIMESTAMPTZ DEFAULT NULL,
  notes TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Platform Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL DEFAULT 'System Automation',
  role TEXT NOT NULL DEFAULT 'Platform',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'Info',
  timestamp TEXT NOT NULL DEFAULT 'Just now',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Authenticated Operators & Client Users
CREATE TABLE IF NOT EXISTS public.app_users (
  id TEXT PRIMARY KEY,
  user_uid TEXT,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL DEFAULT '',
  admin TEXT NOT NULL DEFAULT 'no',
  tenant_id TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS user_uid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_user_uid ON public.app_users (user_uid) WHERE user_uid IS NOT NULL;

-- 14. Billing Credits & Subscription Balances
CREATE TABLE IF NOT EXISTS public.billing_credits (
  id TEXT PRIMARY KEY,
  tenant_id TEXT DEFAULT NULL,
  user_email TEXT DEFAULT NULL,
  balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Billing & Subscription Transactions Ledger
CREATE TABLE IF NOT EXISTS public.billing_transactions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT DEFAULT NULL,
  user_email TEXT DEFAULT NULL,
  type TEXT NOT NULL DEFAULT 'service_purchase',
  credits NUMERIC(12,2) NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Payment Gateway',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  receipt_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast tenant & time-series queries
CREATE INDEX IF NOT EXISTS idx_incidents_created_at ON public.incidents (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_tenant_id ON public.incidents (tenant_id);
CREATE INDEX IF NOT EXISTS idx_client_tenants_created_at ON public.client_tenants (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tenant_ips_tenant_id ON public.tenant_ips (tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_users_email ON public.app_users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_billing_tx_tenant ON public.billing_transactions (tenant_id, created_at DESC);

-- Security invariant: grant full CRUD on platform tables ONLY to sparrowx_service (never web_anon).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sparrowx_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sparrowx_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM web_anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM web_anon;

COMMIT;

-- 15. Public Contact Inquiries (insert via POST /api/v1/contact; ip stored hashed only)
CREATE TABLE IF NOT EXISTS public.contact_inquiries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_contact_inquiries_created_at ON public.contact_inquiries (created_at DESC);
-- Inquiries contain personal data: the anonymous PostgREST role may only insert, never read back.
REVOKE ALL ON public.contact_inquiries FROM web_anon;
GRANT INSERT ON public.contact_inquiries TO web_anon;

-- 15b. SparrowX Infra OVH Tunnel 1:1 NAT IPAM Pool (server-only, never exposed to web_anon)
CREATE TABLE IF NOT EXISTS public.infra_ip_pool (
  id TEXT PRIMARY KEY,
  public_ipv4 TEXT NOT NULL UNIQUE,
  tunnel_private_ip TEXT NOT NULL UNIQUE,
  cidr_prefix INTEGER NOT NULL DEFAULT 24,
  gateway TEXT NOT NULL DEFAULT '10.10.10.1',
  bridge TEXT NOT NULL DEFAULT 'vmbr1',
  region TEXT NOT NULL DEFAULT 'sg-sin',
  status TEXT NOT NULL DEFAULT 'free',
  assigned_server_id TEXT,
  assigned_vmid INTEGER,
  assigned_owner_email TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_infra_ip_pool_status ON public.infra_ip_pool (status, region);
REVOKE ALL ON public.infra_ip_pool FROM web_anon;

-- 16. SparrowX Game Hosting Portal (/game & /game/dashboard)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS user_uid TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS discord_oauth_id TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS discord_oauth_username TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS discord_linked_at TIMESTAMPTZ;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS ban_reason TEXT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_user_uid ON public.clients (user_uid) WHERE user_uid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_discord_oauth_id ON public.clients (discord_oauth_id) WHERE discord_oauth_id IS NOT NULL;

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
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_price_coins_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_price_coins_check CHECK (price_coins >= 0);
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS is_free_tier BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS free_plan_id TEXT;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS ptero_node_id INTEGER;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS ptero_egg_id INTEGER;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS grace_delete_at TIMESTAMPTZ;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS discord_left_at TIMESTAMPTZ;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS claimed_ip TEXT;
CREATE INDEX IF NOT EXISTS subscriptions_client_idx ON public.subscriptions(client_id);
CREATE INDEX IF NOT EXISTS subscriptions_expiry_idx ON public.subscriptions(expires_at) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_free_server_per_client
  ON public.subscriptions (client_id)
  WHERE is_free_tier = TRUE AND status IN ('active', 'expired');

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
  code              TEXT PRIMARY KEY,
  coins             INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  reward_type       TEXT NOT NULL DEFAULT 'coins' CHECK (reward_type IN ('coins', 'percent_discount', 'flat_discount')),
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
ALTER TABLE public.promo_codes DROP CONSTRAINT IF EXISTS promo_codes_coins_check;
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_coins_check CHECK (coins >= 0);
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS reward_type TEXT NOT NULL DEFAULT 'coins';
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS discount_percent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS discount_flat INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS max_uses INTEGER;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS uses_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS max_uses_per_user INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS first_paid_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.promo_codes ADD COLUMN IF NOT EXISTS created_by TEXT;

CREATE TABLE IF NOT EXISTS public.promo_redemptions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code         TEXT NOT NULL REFERENCES public.promo_codes(code) ON DELETE CASCADE,
  client_id    UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  reward_desc  TEXT NOT NULL,
  redeemed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (code, client_id)
);

CREATE TABLE IF NOT EXISTS public.free_hosting_config (
  id                         TEXT PRIMARY KEY DEFAULT 'default',
  enabled                    BOOLEAN NOT NULL DEFAULT TRUE,
  batch_label                TEXT NOT NULL DEFAULT 'Batch #1',
  global_slot_cap            INTEGER NOT NULL DEFAULT 60,
  renewal_days               INTEGER NOT NULL DEFAULT 5,
  grace_delete_days          INTEGER NOT NULL DEFAULT 5,
  idle_sleep_minutes         INTEGER NOT NULL DEFAULT 20,
  login_inactivity_hours     INTEGER NOT NULL DEFAULT 12,
  inactivity_delete_days     INTEGER NOT NULL DEFAULT 3,
  auto_hibernate_empty       BOOLEAN NOT NULL DEFAULT TRUE,
  hibernate_all_servers      BOOLEAN NOT NULL DEFAULT TRUE,
  require_verified_email     BOOLEAN NOT NULL DEFAULT TRUE,
  require_discord_oauth      BOOLEAN NOT NULL DEFAULT TRUE,
  require_discord_guild      BOOLEAN NOT NULL DEFAULT TRUE,
  discord_leave_grace_hours  INTEGER NOT NULL DEFAULT 24,
  discord_guild_id           TEXT,
  discord_invite_url         TEXT,
  motd_branding              TEXT NOT NULL DEFAULT 'Powered by SparrowX.net',
  upgrade_banner_text        TEXT NOT NULL DEFAULT 'Want Modpacks, Backups, Zero-Lag NVMe & Singapore/Sydney nodes? Upgrade with Sparrow Coins or 50% OFF.',
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.free_hosting_nodes (
  ptero_node_id      INTEGER PRIMARY KEY,
  ptero_location_id  INTEGER NOT NULL,
  name               TEXT NOT NULL,
  fqdn               TEXT,
  public_alias       TEXT,
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  max_slots          INTEGER NOT NULL DEFAULT 60,
  priority           INTEGER NOT NULL DEFAULT 10,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.free_hosting_plans (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  ram_mb             INTEGER NOT NULL,
  cpu_percent        INTEGER NOT NULL,
  disk_mb            INTEGER NOT NULL,
  databases_limit    INTEGER NOT NULL DEFAULT 0,
  backups_limit      INTEGER NOT NULL DEFAULT 0,
  allocations_limit  INTEGER NOT NULL DEFAULT 1,
  io_weight          INTEGER NOT NULL DEFAULT 100,
  slot_cap           INTEGER NOT NULL,
  allowed_egg_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
  startup_env        JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ptero_security_policy (
  id                        TEXT PRIMARY KEY DEFAULT 'default',
  enabled                   BOOLEAN NOT NULL DEFAULT TRUE,
  scan_interval_minutes     INTEGER NOT NULL DEFAULT 5,
  enforcement_mode          TEXT NOT NULL DEFAULT 'auto_suspend'
    CHECK (enforcement_mode IN ('audit_only', 'auto_suspend', 'auto_ban', 'auto_purge')),
  cpu_abuse_threshold_pct   INTEGER NOT NULL DEFAULT 95,
  cpu_abuse_strikes         INTEGER NOT NULL DEFAULT 3,
  disk_abuse_threshold_pct  INTEGER NOT NULL DEFAULT 98,
  block_disallowed_eggs     BOOLEAN NOT NULL DEFAULT TRUE,
  detect_miner_signatures   BOOLEAN NOT NULL DEFAULT TRUE,
  detect_ghost_runners      BOOLEAN NOT NULL DEFAULT TRUE,
  auto_purge_ghost_runners  BOOLEAN NOT NULL DEFAULT TRUE,
  block_multi_account_ip    BOOLEAN NOT NULL DEFAULT TRUE,
  max_free_per_ip           INTEGER NOT NULL DEFAULT 1,
  whitelisted_server_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.ptero_security_policy DROP CONSTRAINT IF EXISTS ptero_security_policy_enforcement_mode_check;
ALTER TABLE public.ptero_security_policy ADD CONSTRAINT ptero_security_policy_enforcement_mode_check
  CHECK (enforcement_mode IN ('audit_only', 'auto_suspend', 'auto_ban', 'auto_purge'));
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS detect_ghost_runners BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS auto_purge_ghost_runners BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS anti_alt_auto_ban BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_disposable_emails BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_device_fingerprint_alts BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS min_discord_account_age_days INTEGER NOT NULL DEFAULT 14;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS max_free_per_subnet INTEGER NOT NULL DEFAULT 3;
ALTER TABLE public.ptero_security_policy ADD COLUMN IF NOT EXISTS block_vpn_proxy BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS public.client_security_fingerprints (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id                 UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  ip_address                TEXT,
  ip_subnet                 TEXT,
  device_fp_hash            TEXT,
  device_cookie_id          TEXT,
  canonical_email           TEXT,
  discord_oauth_id          TEXT,
  discord_account_age_days  INTEGER,
  user_agent_hash           TEXT,
  risk_score                INTEGER NOT NULL DEFAULT 0,
  flags                     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_client_fp_client ON public.client_security_fingerprints (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_fp_ip ON public.client_security_fingerprints (ip_address) WHERE ip_address IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_fp_subnet ON public.client_security_fingerprints (ip_subnet) WHERE ip_subnet IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_fp_device ON public.client_security_fingerprints (device_fp_hash) WHERE device_fp_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_fp_cookie ON public.client_security_fingerprints (device_cookie_id) WHERE device_cookie_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_fp_email ON public.client_security_fingerprints (canonical_email) WHERE canonical_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ptero_security_audit_logs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ptero_server_id  INTEGER,
  server_ident     TEXT,
  client_id        UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  client_email     TEXT,
  rule_code        TEXT NOT NULL,
  severity         TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  action_taken     TEXT NOT NULL,
  evidence         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ptero_sec_audit_created ON public.ptero_security_audit_logs (created_at DESC);

INSERT INTO public.free_hosting_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.ptero_security_policy (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

INSERT INTO public.free_hosting_plans (id, name, enabled, ram_mb, cpu_percent, disk_mb, databases_limit, backups_limit, allocations_limit, io_weight, slot_cap, allowed_egg_ids, startup_env, sort_order)
VALUES
  ('free-lite', 'Free Lite', TRUE, 512, 75, 3072, 1, 0, 1, 100, 30, '[]'::jsonb, '{}'::jsonb, 1),
  ('free-bedrock', 'Free Bedrock', TRUE, 1024, 100, 4096, 0, 0, 1, 100, 15, '[]'::jsonb, '{"SERVER_NAME":"Powered by SparrowX.net"}'::jsonb, 2),
  ('free-papermc', 'Free PaperMC', TRUE, 2048, 100, 5120, 0, 0, 1, 100, 15, '[]'::jsonb, '{"VIEW_DISTANCE":"6","SIMULATION_DISTANCE":"4","MAX_PLAYERS":"8","SERVER_MOTD":"Powered by SparrowX.net","MOTD":"Powered by SparrowX.net"}'::jsonb, 3)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.promo_codes (code, coins, active, reward_type, discount_percent, discount_flat, max_uses, max_uses_per_user, first_paid_only, description, created_by)
VALUES
  ('SPARROW200', 200, TRUE, 'coins', 0, 0, NULL, 1, FALSE, 'Batch #1 launch bonus — 200 free Sparrow Coins', 'system'),
  ('UPGRADE50', 0, TRUE, 'percent_discount', 50, 0, NULL, 1, TRUE, '50% OFF first paid game server upgrade', 'system')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.spend_coins(p_client_id UUID, p_amount INTEGER, p_description TEXT)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE
  new_balance INTEGER;
  v_email TEXT;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  UPDATE public.clients SET coins = coins - p_amount
   WHERE id = p_client_id AND coins >= p_amount
   RETURNING coins, email INTO new_balance, v_email;
  IF new_balance IS NULL THEN RAISE EXCEPTION 'insufficient_coins'; END IF;
  INSERT INTO public.coin_transactions (client_id, amount, type, description)
  VALUES (p_client_id, -p_amount, 'purchase', p_description);
  IF v_email IS NOT NULL AND to_regclass('public.billing_credits') IS NOT NULL THEN
    UPDATE public.billing_credits
       SET balance = GREATEST(0, new_balance)::numeric, updated_at = NOW()
     WHERE LOWER(user_email) = LOWER(v_email);
  END IF;
  RETURN new_balance;
END $$;

CREATE OR REPLACE FUNCTION public.credit_coins(
  p_client_id UUID, p_amount INTEGER, p_type TEXT, p_description TEXT, p_reference TEXT
) RETURNS TABLE (balance INTEGER, applied BOOLEAN) LANGUAGE plpgsql AS $$
DECLARE
  inserted BOOLEAN := FALSE;
  v_coins INTEGER;
  v_email TEXT;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  INSERT INTO public.coin_transactions (client_id, amount, type, description, reference)
  VALUES (p_client_id, p_amount, p_type, p_description, p_reference)
  ON CONFLICT (reference) DO NOTHING
  RETURNING TRUE INTO inserted;
  IF COALESCE(inserted, FALSE) THEN
    UPDATE public.clients SET coins = coins + p_amount WHERE id = p_client_id
     RETURNING coins, email INTO v_coins, v_email;
    IF v_email IS NOT NULL AND to_regclass('public.billing_credits') IS NOT NULL THEN
      UPDATE public.billing_credits
         SET balance = GREATEST(0, COALESCE(v_coins, 0))::numeric, updated_at = NOW()
       WHERE LOWER(user_email) = LOWER(v_email);
    END IF;
  END IF;
  RETURN QUERY SELECT c.coins, COALESCE(inserted, FALSE) FROM public.clients c WHERE c.id = p_client_id;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sparrowx_service') THEN
    CREATE ROLE sparrowx_service NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO sparrowx_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clients, public.subscriptions, public.coin_transactions, public.promo_codes, public.promo_redemptions, public.free_hosting_config, public.free_hosting_nodes, public.free_hosting_plans, public.ptero_security_policy, public.ptero_security_audit_logs, public.client_security_fingerprints TO sparrowx_service;
GRANT EXECUTE ON FUNCTION public.spend_coins(UUID, INTEGER, TEXT) TO sparrowx_service;
GRANT EXECUTE ON FUNCTION public.credit_coins(UUID, INTEGER, TEXT, TEXT, TEXT) TO sparrowx_service;
REVOKE ALL ON public.clients, public.subscriptions, public.coin_transactions, public.promo_codes, public.promo_redemptions, public.free_hosting_config, public.free_hosting_nodes, public.free_hosting_plans, public.ptero_security_policy, public.ptero_security_audit_logs, public.client_security_fingerprints FROM web_anon;
REVOKE EXECUTE ON FUNCTION public.spend_coins(UUID, INTEGER, TEXT) FROM web_anon;
REVOKE EXECUTE ON FUNCTION public.credit_coins(UUID, INTEGER, TEXT, TEXT, TEXT) FROM web_anon;

-- 17. NetSec DDoS Control Panel (netsec.sparrowx.net / sparrowx.sbs) tables backed by sovereign PostgreSQL
CREATE TABLE IF NOT EXISTS public.sbs_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sign_in_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sbs_users_email ON public.sbs_users (LOWER(email));

CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT,
  master_user_id TEXT,
  tenant_id TEXT,
  api_key TEXT UNIQUE NOT NULL,
  agent_id TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'approved',
  tunnel_status TEXT DEFAULT 'inactive',
  client_ip TEXT,
  tunnel_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_profiles_email ON public.user_profiles (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_user_profiles_agent_id ON public.user_profiles (agent_id);

CREATE TABLE IF NOT EXISTS public.threat_radar (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip TEXT NOT NULL,
  score INTEGER DEFAULT 0,
  reason TEXT DEFAULT '',
  country TEXT DEFAULT '',
  abuseipdb_score INTEGER DEFAULT 0,
  action TEXT DEFAULT 'watched',
  target_ip TEXT,
  target_agent_id TEXT,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_threat_radar_ip ON public.threat_radar (ip);
CREATE INDEX IF NOT EXISTS idx_threat_radar_detected_at ON public.threat_radar (detected_at DESC);

-- 18. Unified Email Verification (Self-Hosted Postfix/OpenDKIM SMTP across all SparrowX services)
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.email_verification_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT DEFAULT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ DEFAULT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_verif_email_created ON public.email_verification_codes (LOWER(email), created_at DESC);
REVOKE ALL ON public.email_verification_codes FROM web_anon;

-- 19. Paymenter-Modeled Billing, Services Lifecycle, Invoices, Support Tickets & Member Governance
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
CREATE INDEX IF NOT EXISTS idx_p_services_user_email ON public.p_services (LOWER(user_email));
CREATE INDEX IF NOT EXISTS idx_p_services_status ON public.p_services (status);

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
CREATE INDEX IF NOT EXISTS idx_p_invoices_user_email ON public.p_invoices (LOWER(user_email));
CREATE INDEX IF NOT EXISTS idx_p_invoices_status ON public.p_invoices (status);

CREATE TABLE IF NOT EXISTS public.p_invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES public.p_invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_inr INTEGER NOT NULL DEFAULT 0,
  total_inr INTEGER NOT NULL DEFAULT 0,
  service_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_p_invoice_items_invoice_id ON public.p_invoice_items (invoice_id);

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
CREATE INDEX IF NOT EXISTS idx_p_tickets_user_email ON public.p_tickets (LOWER(user_email));
CREATE INDEX IF NOT EXISTS idx_p_tickets_status ON public.p_tickets (status);

CREATE TABLE IF NOT EXISTS public.p_ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES public.p_tickets(id) ON DELETE CASCADE,
  sender_email TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_p_ticket_messages_ticket_id ON public.p_ticket_messages (ticket_id);

CREATE TABLE IF NOT EXISTS public.p_gateway_settings (
  gateway_id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

REVOKE ALL ON public.p_member_profiles, public.p_services, public.p_invoices, public.p_invoice_items, public.p_tickets, public.p_ticket_messages, public.p_gateway_settings FROM web_anon;

-- Reload PostgREST schema cache immediately so newly created tables & RPCs are live
NOTIFY pgrst, 'reload schema';
