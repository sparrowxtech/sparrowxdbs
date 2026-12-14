#!/usr/bin/env bash
# ==============================================================================
# SparrowX Coins & 5-Digit UID Interactive SSH CLI (sparrowx-coins)
# Usage:
#   sparrowx-coins                        # Launch interactive user selector & wallet menu
#   sparrowx-coins list [query]           # List users with #row, 5-digit UID, email & coins
#   sparrowx-coins add  <uid|email> <amt> [note...]
#   sparrowx-coins set  <uid|email> <amt> [note...]
#   sparrowx-coins sub  <uid|email> <amt> [note...]
#   sparrowx-coins promo <CODE> <COINS>
# ==============================================================================
set -Eeuo pipefail

PG_CONTAINER="${SPARROWX_PG_CONTAINER:-sparrowx-postgres}"
PG_USER="${PG_USER:-sparrowx}"
PG_DB="${PG_DB:-sparrowxdb}"

BOLD='\033[1m'
DIM='\033[2m'
CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

load_sparrowx_env() {
  local env_file line key val
  for env_file in /opt/sparrowxdbs/.env /opt/sparrowx/.env /root/sparrowxdbs/.env ./.env; do
    if [[ -f "$env_file" ]]; then
      while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"
        [[ -z "$line" || "$line" == \#* ]] && continue
        if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
          key="${BASH_REMATCH[2]}"
          val="${BASH_REMATCH[3]}"
          if [[ "$val" =~ ^\"(.*)\"[[:space:]]*$ ]]; then
            val="${BASH_REMATCH[1]}"
          elif [[ "$val" =~ ^\'(.*)\'[[:space:]]*$ ]]; then
            val="${BASH_REMATCH[1]}"
          fi
          export "${key}=${val}"
        fi
      done < "$env_file"
      break
    fi
  done
  PG_USER="${POSTGRES_USER:-${PG_USER}}"
  PG_DB="${POSTGRES_DB:-${PG_DB}}"
}

sql_escape() {
  printf '%s' "$1" | sed "s/'/''/g"
}

run_psql() {
  local sql="$1"
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -AtF $'\t' <<< "$sql"
  elif command -v psql >/dev/null 2>&1 && [[ -n "${DATABASE_URL:-}" ]]; then
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -AtF $'\t' <<< "$sql"
  else
    echo -e "${RED}[ERROR] Cannot reach Postgres container (${PG_CONTAINER}) or DATABASE_URL.${NC}" >&2
    exit 1
  fi
}

notify_discord_coin_event() {
  local title="$1"
  local msg="$2"
  local webhook="${DISCORD_WEBHOOK_URL:-}"
  [[ -z "$webhook" ]] && return 0
  command -v curl >/dev/null 2>&1 || return 0
  local payload
  payload=$(cat <<JSON
{"username":"SparrowX Coins SSH","embeds":[{"title":"${title//\"/\\\"}","description":"${msg//\"/\\\"}","color":5814783}]}
JSON
)
  curl -fsS -m 4 -H "Content-Type: application/json" -d "$payload" "$webhook" >/dev/null 2>&1 || true
}

ensure_schema_and_uids() {
  run_psql "
    ALTER TABLE IF EXISTS public.app_users ADD COLUMN IF NOT EXISTS user_uid TEXT;
    ALTER TABLE IF EXISTS public.clients ADD COLUMN IF NOT EXISTS user_uid TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_user_uid ON public.app_users (user_uid) WHERE user_uid IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_user_uid ON public.clients (user_uid) WHERE user_uid IS NOT NULL;

    DO \$\$
    DECLARE
      r RECORD;
      candidate TEXT;
      n BIGINT;
    BEGIN
      IF to_regclass('public.app_users') IS NOT NULL THEN
        FOR r IN SELECT id, lower(email) AS email_lc FROM public.app_users WHERE user_uid IS NULL OR user_uid !~ '^[0-9]{5}\$' LOOP
          n := (abs(hashtext(COALESCE(r.email_lc, r.id::text))) % 90000) + 10000;
          LOOP
            candidate := n::text;
            EXIT WHEN NOT EXISTS (SELECT 1 FROM public.app_users WHERE user_uid = candidate)
                  AND (to_regclass('public.clients') IS NULL OR NOT EXISTS (SELECT 1 FROM public.clients WHERE user_uid = candidate));
            n := ((n - 10000 + 1) % 90000) + 10000;
          END LOOP;
          UPDATE public.app_users SET user_uid = candidate WHERE id = r.id;
        END LOOP;
      END IF;

      IF to_regclass('public.clients') IS NOT NULL THEN
        FOR r IN SELECT id, lower(email) AS email_lc FROM public.clients WHERE user_uid IS NULL OR user_uid !~ '^[0-9]{5}\$' LOOP
          candidate := NULL;
          IF to_regclass('public.app_users') IS NOT NULL AND r.email_lc IS NOT NULL THEN
            SELECT user_uid INTO candidate FROM public.app_users WHERE lower(email) = r.email_lc LIMIT 1;
          END IF;
          IF candidate IS NULL THEN
            n := (abs(hashtext(COALESCE(r.email_lc, r.id::text))) % 90000) + 10000;
            LOOP
              candidate := n::text;
              EXIT WHEN NOT EXISTS (SELECT 1 FROM public.clients WHERE user_uid = candidate);
              n := ((n - 10000 + 1) % 90000) + 10000;
            END LOOP;
          END IF;
          UPDATE public.clients SET user_uid = candidate WHERE id = r.id;
        END LOOP;
      END IF;
    END \$\$;
  " >/dev/null
}

fetch_user_rows() {
  local filter="${1:-}"
  local esc_filter
  esc_filter=$(sql_escape "$(printf '%s' "$filter" | sed 's/^#//')")
  local where_clause=""
  if [[ -n "$esc_filter" ]]; then
    where_clause="WHERE u.uid ILIKE '%${esc_filter}%' OR u.email ILIKE '%${esc_filter}%' OR u.full_name ILIKE '%${esc_filter}%'"
  fi

  run_psql "
    WITH combined AS (
      SELECT
        COALESCE(
          NULLIF(c.user_uid, ''),
          NULLIF(a.user_uid, ''),
          LPAD(((abs(hashtext(COALESCE(lower(a.email), lower(c.email), c.id::text))) % 90000) + 10000)::text, 5, '0')
        ) AS uid,
        COALESCE(lower(c.email), lower(a.email)) AS email,
        COALESCE(NULLIF(a.full_name, ''), NULLIF(c.discord_username, ''), split_part(COALESCE(c.email, a.email), '@', 1)) AS full_name,
        CASE WHEN lower(COALESCE(a.admin, 'no')) IN ('yes', 'true', '1', 'admin') THEN 'admin' ELSE 'client' END AS role,
        GREATEST(
          COALESCE(c.coins, 0),
          COALESCE((
            SELECT bc.balance::bigint FROM public.billing_credits bc
            WHERE (a.tenant_id IS NOT NULL AND bc.tenant_id = a.tenant_id)
               OR lower(bc.user_email) = lower(COALESCE(c.email, a.email))
            ORDER BY bc.balance DESC LIMIT 1
          ), 0)
        )::bigint AS coins
      FROM public.app_users a
      FULL OUTER JOIN public.clients c ON lower(a.email) = lower(c.email)
      WHERE COALESCE(c.email, a.email) IS NOT NULL
    )
    SELECT row_number() OVER (ORDER BY coins DESC, email ASC) AS idx, uid, email, full_name, role, coins
    FROM combined u
    ${where_clause}
    ORDER BY coins DESC, email ASC
    LIMIT 200;
  "
}

resolve_target_email() {
  local raw_target="${1#\#}"
  local esc
  esc=$(sql_escape "$raw_target")

  run_psql "
    SELECT COALESCE(lower(c.email), lower(a.email)) AS email,
           COALESCE(NULLIF(c.user_uid, ''), NULLIF(a.user_uid, '')) AS uid
    FROM public.app_users a
    FULL OUTER JOIN public.clients c ON lower(a.email) = lower(c.email)
    WHERE COALESCE(NULLIF(c.user_uid, ''), NULLIF(a.user_uid, '')) = '${esc}'
       OR lower(COALESCE(c.email, a.email)) = lower('${esc}')
    LIMIT 1;
  " | head -n 1
}

apply_coin_adjustment() {
  local target_email="$1"
  local mode="$2"
  local amount="$3"
  local note="${4:-SSH Admin Coins CLI}"

  if [[ ! "$amount" =~ ^[0-9]+$ ]]; then
    echo -e "${RED}Amount must be a non-negative integer.${NC}"
    return 1
  fi

  local esc_email esc_note esc_mode
  esc_email=$(sql_escape "$(printf '%s' "$target_email" | tr '[:upper:]' '[:lower:]')")
  esc_note=$(sql_escape "$note")
  esc_mode=$(sql_escape "$mode")

  local out
  out=$(run_psql "
    DO \$\$
    DECLARE
      v_email TEXT := lower('${esc_email}');
      v_client_id uuid;
      v_uid TEXT;
      v_tenant_id TEXT;
      v_username TEXT := split_part(v_email, '@', 1);
      v_prev BIGINT := 0;
      v_next BIGINT := 0;
      v_delta BIGINT := 0;
      v_amt BIGINT := ${amount}::bigint;
      v_ref TEXT := 'ssh:coins:' || extract(epoch from clock_timestamp())::bigint::text || ':' || substr(md5(random()::text), 1, 6);
      v_tx_type TEXT := CASE WHEN '${esc_mode}' = 'subtract' THEN 'purchase' ELSE 'bonus' END;
    BEGIN
      IF to_regclass('public.app_users') IS NOT NULL THEN
        SELECT user_uid, tenant_id, COALESCE(NULLIF(full_name, ''), v_username)
          INTO v_uid, v_tenant_id, v_username
          FROM public.app_users
         WHERE lower(email) = v_email
         LIMIT 1;
      END IF;

      SELECT id, COALESCE(user_uid, v_uid), COALESCE(coins, 0)
        INTO v_client_id, v_uid, v_prev
        FROM public.clients
       WHERE lower(email) = v_email
       LIMIT 1;

      IF v_uid IS NULL THEN
        v_uid := ((abs(hashtext(v_email)) % 90000) + 10000)::text;
      END IF;

      IF v_client_id IS NULL THEN
        INSERT INTO public.clients (discord_id, discord_username, email, user_uid, coins, created_at)
        VALUES ('email:' || v_email, v_username, v_email, v_uid, 0, NOW())
        ON CONFLICT (discord_id) DO UPDATE SET
          email = EXCLUDED.email,
          user_uid = COALESCE(public.clients.user_uid, EXCLUDED.user_uid)
        RETURNING id, COALESCE(coins, 0), COALESCE(user_uid, v_uid) INTO v_client_id, v_prev, v_uid;
      ELSE
        UPDATE public.clients SET user_uid = COALESCE(user_uid, v_uid) WHERE id = v_client_id;
      END IF;

      IF '${esc_mode}' = 'set' THEN
        v_next := GREATEST(0, v_amt);
      ELSIF '${esc_mode}' = 'subtract' THEN
        v_next := GREATEST(0, v_prev - v_amt);
      ELSE
        v_next := v_prev + v_amt;
      END IF;

      v_delta := v_next - v_prev;

      IF v_delta > 0 AND to_regprocedure('public.credit_coins(uuid, integer, text, text, text)') IS NOT NULL THEN
        SELECT balance INTO v_next
          FROM public.credit_coins(v_client_id, v_delta::integer, 'bonus', '${esc_note}', v_ref);
      ELSE
        UPDATE public.clients SET coins = v_next::integer WHERE id = v_client_id;
        IF v_delta <> 0 AND to_regclass('public.coin_transactions') IS NOT NULL THEN
          INSERT INTO public.coin_transactions (client_id, amount, type, description, reference, created_at)
          VALUES (v_client_id, v_delta::integer, v_tx_type, '${esc_note}', v_ref, NOW());
        END IF;
      END IF;

      IF to_regclass('public.billing_credits') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.billing_credits WHERE lower(user_email) = v_email) THEN
          UPDATE public.billing_credits
             SET balance = v_next::numeric,
                 updated_at = NOW()
           WHERE lower(user_email) = v_email;
        ELSE
          INSERT INTO public.billing_credits (id, tenant_id, user_email, balance, updated_at)
          VALUES ('CRD-' || substr(md5(random()::text || v_email), 1, 8), v_tenant_id, v_email, v_next::numeric, NOW());
        END IF;
      END IF;

      IF v_delta <> 0 AND to_regclass('public.billing_transactions') IS NOT NULL THEN
        INSERT INTO public.billing_transactions (id, tenant_id, user_email, type, credits, cost_usd, payment_method, title)
        VALUES (
          'TX-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10),
          v_tenant_id,
          v_email,
          CASE WHEN v_delta >= 0 THEN 'admin_coin_grant' ELSE 'admin_coin_deduct' END,
          v_delta::numeric,
          0,
          'SSH Coins CLI',
          '${esc_note}'
        );
      END IF;

      IF to_regclass('public.audit_logs') IS NOT NULL THEN
        INSERT INTO public.audit_logs (id, actor, role, action, target, severity, timestamp)
        VALUES (
          'AUD-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10),
          'SSH Admin CLI',
          'SuperAdmin',
          'Coins ' || '${esc_mode}' || ' for UID #' || v_uid || ': ' || v_prev || ' -> ' || v_next || ' (' || '${esc_note}' || ')',
          v_email,
          'Info',
          NOW()::text
        );
      END IF;

      RAISE NOTICE 'RESULT|%|%|%|%', v_uid, v_email, v_prev, v_next;
    END \$\$;
  " 2>&1 || true)

  local parsed
  parsed=$(printf '%s\n' "$out" | grep 'RESULT|' | tail -n 1 || true)
  if [[ -z "$parsed" ]]; then
    echo -e "${RED}[ERROR] Coin update failed:${NC} $out"
    return 1
  fi

  local r_uid r_email r_prev r_next
  IFS='|' read -r _ r_uid r_email r_prev r_next <<< "$parsed"
  echo -e "${GREEN}[OK]${NC} Updated ${BOLD}UID #${r_uid}${NC} (${r_email}): ${YELLOW}${r_prev}${NC} -> ${GREEN}${BOLD}${r_next} Coins${NC}"
  notify_discord_coin_event "SSH Admin Coins Update" "UID #${r_uid} (${r_email}): ${r_prev} -> ${r_next} Coins (mode=${mode}, note=${note})"
}

create_promo_interactive() {
  read -r -p "Promo code (e.g. LAUNCH500): " p_code
  p_code=$(printf '%s' "$p_code" | tr '[:lower:]' '[:upper:]' | tr -d ' ')
  [[ -z "$p_code" ]] && echo "Cancelled." && return 0
  read -r -p "Coins per claim [500]: " p_coins
  p_coins="${p_coins:-500}"
  create_promo_direct "$p_code" "$p_coins"
}

create_promo_direct() {
  local code esc_code coins
  code=$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')
  esc_code=$(sql_escape "$code")
  coins="$2"
  run_psql "
    INSERT INTO public.promo_codes (code, coins, active)
    VALUES ('${esc_code}', ${coins}, true)
    ON CONFLICT (code) DO UPDATE SET coins = EXCLUDED.coins, active = true;
  " >/dev/null
  echo -e "${GREEN}[OK]${NC} Promo ${BOLD}${code}${NC} active (${coins} Coins)."
}

print_users_table() {
  local filter="${1:-}"
  local raw
  raw=$(fetch_user_rows "$filter")

  echo ""
  echo -e "${CYAN}${BOLD}==================================================================================${NC}"
  echo -e "${CYAN}${BOLD} SparrowX Coins & 5-Digit UID User Directory${NC}"
  echo -e "${CYAN}${BOLD}==================================================================================${NC}"
  printf "${BOLD}%-4s  %-8s  %-7s  %-12s  %-32s  %s${NC}\n" "#" "UID" "ROLE" "COINS" "EMAIL" "NAME"
  printf "%-4s  %-8s  %-7s  %-12s  %-32s  %s\n" "---" "-------" "------" "-----------" "-------------------------------" "----------------"

  ROWS_INDEX=()
  local count=0
  while IFS=$'\t' read -r idx uid email full_name role coins; do
    [[ -z "$email" ]] && continue
    count=$((count + 1))
    ROWS_INDEX+=("${uid}|${email}|${full_name}|${role}|${coins}")
    printf "%-4s  #%-7s  %-7s  %-12s  %-32s  %s\n" "$idx" "$uid" "$role" "$coins" "$email" "$full_name"
  done <<< "$raw"

  if [[ "$count" -eq 0 ]]; then
    echo -e "${DIM}  (No users matched. Press [r] to refresh or enter an email directly.)${NC}"
  fi
  echo ""
}

user_action_menu() {
  local uid="$1"
  local email="$2"
  local full_name="$3"
  local role="$4"
  local coins="$5"

  while true; do
    echo ""
    echo -e "${CYAN}------------------------------------------------------------------${NC}"
    echo -e " Selected User: ${BOLD}${full_name}${NC}  |  ${GREEN}UID #${uid}${NC}  |  Role: ${role}"
    echo -e " Email: ${email}  |  Balance: ${YELLOW}${BOLD}${coins} Coins${NC} (₹${coins})"
    echo -e "${CYAN}------------------------------------------------------------------${NC}"
    echo "  [1] Add Coins"
    echo "  [2] Set Exact Balance"
    echo "  [3] Subtract Coins"
    echo "  [4] Recent Transactions"
    echo "  [5] Back to User List"
    read -r -p "Choose option [1-5]: " opt

    case "$opt" in
      1)
        read -r -p "Coins to ADD: " amt
        read -r -p "Note [SSH Admin Bonus]: " note
        apply_coin_adjustment "$email" "add" "$amt" "${note:-SSH Admin Bonus}"
        coins=$(fetch_user_rows "$email" | head -n 1 | cut -f6 || echo "$coins")
        ;;
      2)
        read -r -p "New exact Coin balance: " amt
        read -r -p "Note [SSH Admin Balance Set]: " note
        apply_coin_adjustment "$email" "set" "$amt" "${note:-SSH Admin Balance Set}"
        coins=$(fetch_user_rows "$email" | head -n 1 | cut -f6 || echo "$coins")
        ;;
      3)
        read -r -p "Coins to SUBTRACT: " amt
        read -r -p "Note [SSH Admin Deduction]: " note
        apply_coin_adjustment "$email" "subtract" "$amt" "${note:-SSH Admin Deduction}"
        coins=$(fetch_user_rows "$email" | head -n 1 | cut -f6 || echo "$coins")
        ;;
      4)
        echo ""
        echo -e "${BOLD}Recent Transactions for UID #${uid} (${email}):${NC}"
        local esc_e
        esc_e=$(sql_escape "$email")
        run_psql "
          SELECT t.created_at::text, t.type, t.amount, t.description
          FROM public.coin_transactions t
          JOIN public.clients c ON c.id = t.client_id
          WHERE lower(c.email) = lower('${esc_e}')
          ORDER BY t.created_at DESC
          LIMIT 10;
        " | awk -F'\t' '{printf "  %-20s | %-8s | %+8s | %s\n", substr($1,1,19), $2, $3, $4}' || true
        ;;
      5|"")
        return 0
        ;;
      *)
        echo "Invalid choice."
        ;;
    esac
  done
}

interactive_loop() {
  local search_filter=""
  while true; do
    print_users_table "$search_filter"
    echo -e "${DIM}Commands: [# row number]  [5-digit UID]  [email]  [s] Search  [p] Promo  [r] Refresh  [q] Quit${NC}"
    read -r -p "Select user or command: " choice

    case "$choice" in
      q|quit|exit)
        echo "Bye!"
        exit 0
        ;;
      r|refresh|"")
        search_filter=""
        continue
        ;;
      s|search)
        read -r -p "Filter by 5-digit UID, email, or name (blank = show all): " search_filter
        continue
        ;;
      p|promo)
        create_promo_interactive
        continue
        ;;
    esac

    if [[ "$choice" =~ ^[0-9]+$ ]] && [[ "$choice" -ge 1 ]] && [[ "$choice" -le "${#ROWS_INDEX[@]}" ]]; then
      local entry="${ROWS_INDEX[$((choice - 1))]}"
      local s_uid s_email s_name s_role s_coins
      IFS='|' read -r s_uid s_email s_name s_role s_coins <<< "$entry"
      user_action_menu "$s_uid" "$s_email" "$s_name" "$s_role" "$s_coins"
      continue
    fi

    local matched
    matched=$(resolve_target_email "$choice" || true)
    if [[ -n "$matched" ]]; then
      local m_email m_uid row_line s_uid s_email s_name s_role s_coins
      IFS=$'\t' read -r m_email m_uid <<< "$matched"
      row_line=$(fetch_user_rows "$m_email" | head -n 1 || true)
      if [[ -n "$row_line" ]]; then
        IFS=$'\t' read -r _ s_uid s_email s_name s_role s_coins <<< "$row_line"
        user_action_menu "$s_uid" "$s_email" "$s_name" "$s_role" "$s_coins"
        continue
      fi
    fi

    if [[ "$choice" == *"@"* ]]; then
      echo -e "${YELLOW}User '${choice}' not found yet in Postgres.${NC}"
      read -r -p "Create wallet entry & manage coins for '${choice}'? [y/N]: " confirm_new
      if [[ "$confirm_new" =~ ^[Yy]$ ]]; then
        user_action_menu "pending" "$(printf '%s' "$choice" | tr '[:upper:]' '[:lower:]')" "${choice%@*}" "client" "0"
      fi
    else
      echo -e "${RED}No user matched '${choice}'. Try row #, 5-digit UID, or email.${NC}"
    fi
  done
}

main() {
  load_sparrowx_env
  ensure_schema_and_uids

  local cmd="${1:-}"
  case "$cmd" in
    ""|menu)
      interactive_loop
      ;;
    list)
      shift || true
      print_users_table "${1:-}"
      ;;
    add|set|sub|subtract)
      shift || true
      local target="${1:-}"
      local amt="${2:-}"
      shift 2 2>/dev/null || true
      local note="${*:-SSH Admin Coins CLI}"
      if [[ -z "$target" || -z "$amt" ]]; then
        echo "Usage: sparrowx-coins ${cmd} <5-digit-uid|email> <amount> [note...]" >&2
        exit 1
      fi
      local resolved
      resolved=$(resolve_target_email "$target" || true)
      local email=""
      if [[ -n "$resolved" ]]; then
        email=$(printf '%s' "$resolved" | cut -f1)
      elif [[ "$target" == *"@"* ]]; then
        email="$target"
      else
        echo -e "${RED}Could not find any user with 5-digit UID '${target}'.${NC}" >&2
        exit 1
      fi
      local mode="$cmd"
      [[ "$mode" == "sub" ]] && mode="subtract"
      apply_coin_adjustment "$email" "$mode" "$amt" "$note"
      ;;
    promo)
      shift || true
      if [[ -z "${1:-}" || -z "${2:-}" ]]; then
        echo "Usage: sparrowx-coins promo <CODE> <COINS>" >&2
        exit 1
      fi
      create_promo_direct "$1" "$2"
      ;;
    -h|--help|help)
      sed -n '2,12p' "$0"
      ;;
    *)
      echo "Unknown command: $cmd (try: sparrowx-coins --help)" >&2
      exit 1
      ;;
  esac
}

main "$@"
