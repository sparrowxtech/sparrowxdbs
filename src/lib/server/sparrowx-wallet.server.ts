import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as db from "./db.server";

export interface WalletTxItem {
  id: string;
  amount: number;
  type: "topup" | "promo" | "purchase" | "refund" | "bonus";
  description: string;
  reference?: string | undefined;
  createdAt: string;
}

export interface WalletSummary {
  email: string;
  coins: number;
  inrValue: number;
  transactions: WalletTxItem[];
  source: "postgres" | "ledger";
}

interface DiskWalletAccount {
  email: string;
  coins: number;
  transactions: WalletTxItem[];
}

interface DiskWalletStore {
  accounts: Record<string, DiskWalletAccount>;
  appliedReferences: string[];
}

export const SPARROWX_COIN_BONUS_TIERS = [
  { minInr: 10_000, bonusCoins: 1_500, label: "10,000 Coins (+1,500 Bonus)" },
  { minInr: 3_000, bonusCoins: 300, label: "3,000 Coins (+300 Bonus)" },
  { minInr: 1_500, bonusCoins: 100, label: "1,500 Coins (+100 Bonus)" },
] as const;

export function computeTopUpCoinsWithBonus(amountInr: number): {
  baseCoins: number;
  bonusCoins: number;
  totalCoins: number;
} {
  const baseCoins = Math.max(0, Math.round(Number(amountInr) || 0));
  let bonusCoins = 0;
  for (const tier of SPARROWX_COIN_BONUS_TIERS) {
    if (baseCoins >= tier.minInr) {
      bonusCoins = tier.bonusCoins;
      break;
    }
  }
  return {
    baseCoins,
    bonusCoins,
    totalCoins: baseCoins + bonusCoins,
  };
}

function getWalletDiskPath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "sparrowx-wallet-ledger.json");
}

function readDiskStore(): DiskWalletStore {
  const fp = getWalletDiskPath();
  try {
    if (!fs.existsSync(fp)) return { accounts: {}, appliedReferences: [] };
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<DiskWalletStore>;
    return {
      accounts: raw.accounts && typeof raw.accounts === "object" ? raw.accounts : {},
      appliedReferences: Array.isArray(raw.appliedReferences) ? raw.appliedReferences : [],
    };
  } catch {
    return { accounts: {}, appliedReferences: [] };
  }
}

function writeDiskStore(store: DiskWalletStore): void {
  const fp = getWalletDiskPath();
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, fp);
  } catch {
    // Non-fatal in read-only sandbox/test environments
  }
}

export function resetDiskWalletForTests(): void {
  const fp = getWalletDiskPath();
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

function isPostgresAvailable(): boolean {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return false;
  return Boolean(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_HOST ||
      process.env.PGHOST ||
      process.env.POSTGREST_URL ||
      process.env.POSTGREST_INTERNAL_URL,
  );
}

async function ensurePgClientForEmail(email: string): Promise<db.ClientRow | null> {
  if (!isPostgresAvailable()) return null;
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  try {
    const existing = await db.findClientByEmail(clean);
    if (existing) return existing;
    const uname = (clean.split("@")[0] || "operator").replace(/[^a-z0-9._-]/gi, "").slice(0, 24) || "operator";
    return await db.insertClient({
      discord_id: `sso:${clean}`,
      discord_username: uname,
      discord_avatar: null,
      email: clean,
      ptero_user_id: null,
      ptero_username: null,
      ptero_password_enc: null,
    });
  } catch {
    return null;
  }
}

/**
 * Returns the live SparrowX Coins balance (1 Coin = ₹1 INR) and recent transactions
 * for an authenticated SparrowX operator across any subdomain.
 */
export async function getUnifiedWalletForEmail(email: string, limit = 20): Promise<WalletSummary> {
  const clean = email.trim().toLowerCase();
  const pgClient = await ensurePgClientForEmail(clean);
  if (pgClient) {
    try {
      const txs = await db.listTransactions(pgClient.id, limit);
      const coins = Math.max(0, Number(pgClient.coins) || 0);
      return {
        email: clean,
        coins,
        inrValue: coins,
        source: "postgres",
        transactions: txs.map((t) => ({
          id: String(t.id),
          amount: Number(t.amount) || 0,
          type: t.type,
          description: t.description,
          createdAt: t.createdAt,
        })),
      };
    } catch {
      // Fall through to disk ledger
    }
  }

  const store = readDiskStore();
  const acct = store.accounts[clean] ?? { email: clean, coins: 0, transactions: [] };
  return {
    email: clean,
    coins: acct.coins,
    inrValue: acct.coins,
    source: "ledger",
    transactions: acct.transactions.slice(0, limit),
  };
}

/**
 * Idempotently credits SparrowX Coins (e.g. from verified UPI / Binance USDT wallet top-up or bonus).
 */
export async function creditUnifiedWalletCoins(input: {
  email: string;
  coins: number;
  type?: WalletTxItem["type"];
  description: string;
  reference: string;
}): Promise<{ balance: number; applied: boolean }> {
  const clean = input.email.trim().toLowerCase();
  const amount = Math.max(1, Math.round(Number(input.coins) || 0));
  const txType = input.type ?? "topup";
  const ref = input.reference.trim();

  const pgClient = await ensurePgClientForEmail(clean);
  if (pgClient) {
    try {
      return await db.creditCoins(pgClient.id, amount, txType, input.description, ref);
    } catch {
      // Fall through to disk ledger
    }
  }

  const store = readDiskStore();
  if (ref && store.appliedReferences.includes(ref)) {
    const existing = store.accounts[clean]?.coins ?? 0;
    return { balance: existing, applied: false };
  }
  const acct = store.accounts[clean] ?? { email: clean, coins: 0, transactions: [] };
  acct.coins += amount;
  acct.transactions.unshift({
    id: `ctx_${crypto.randomBytes(6).toString("hex")}`,
    amount,
    type: txType,
    description: input.description,
    reference: ref,
    createdAt: new Date().toISOString(),
  });
  store.accounts[clean] = acct;
  if (ref) store.appliedReferences.push(ref);
  writeDiskStore(store);
  return { balance: acct.coins, applied: true };
}

/**
 * Atomically spends SparrowX Coins (1 Coin = ₹1 INR) to purchase or renew any SparrowX service.
 */
export async function spendUnifiedWalletCoins(input: {
  email: string;
  coins: number;
  description: string;
}): Promise<{ ok: true; balance: number } | { ok: false; shortfall: number; balance: number; error: string }> {
  const clean = input.email.trim().toLowerCase();
  const cost = Math.max(1, Math.round(Number(input.coins) || 0));

  const pgClient = await ensurePgClientForEmail(clean);
  if (pgClient) {
    const current = Math.max(0, Number(pgClient.coins) || 0);
    if (current < cost) {
      return {
        ok: false,
        balance: current,
        shortfall: cost - current,
        error: `Insufficient SparrowX Coins: need ${cost.toLocaleString("en-IN")} Coins, current balance is ${current.toLocaleString("en-IN")} Coins.`,
      };
    }
    try {
      const nextBalance = await db.spendCoins(pgClient.id, cost, input.description);
      return { ok: true, balance: nextBalance };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("insufficient_coins")) {
        return {
          ok: false,
          balance: current,
          shortfall: Math.max(1, cost - current),
          error: `Insufficient SparrowX Coins for this ${cost.toLocaleString("en-IN")}-Coin purchase.`,
        };
      }
      throw err;
    }
  }

  const store = readDiskStore();
  const acct = store.accounts[clean] ?? { email: clean, coins: 0, transactions: [] };
  if (acct.coins < cost) {
    return {
      ok: false,
      balance: acct.coins,
      shortfall: cost - acct.coins,
      error: `Insufficient SparrowX Coins: need ${cost.toLocaleString("en-IN")} Coins, current balance is ${acct.coins.toLocaleString("en-IN")} Coins.`,
    };
  }
  acct.coins -= cost;
  acct.transactions.unshift({
    id: `ctx_${crypto.randomBytes(6).toString("hex")}`,
    amount: -cost,
    type: "purchase",
    description: input.description,
    createdAt: new Date().toISOString(),
  });
  store.accounts[clean] = acct;
  writeDiskStore(store);
  return { ok: true, balance: acct.coins };
}
