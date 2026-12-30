import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as db from "@/services/database/server/db.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";

export interface WalletTxItem {
  id: string;
  amount: number;
  type: "topup" | "promo" | "purchase" | "refund" | "bonus";
  description: string;
  reference?: string | undefined;
  createdAt: string;
}

export interface WalletSummary {
  uid: string;
  email: string;
  coins: number;
  inrValue: number;
  transactions: WalletTxItem[];
  source: "postgres" | "ledger";
}

export interface AdminCoinUserRecord {
  uid: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  coins: number;
  clientId?: string | undefined;
  createdAt?: string | undefined;
  source: "postgres" | "ledger";
}

interface DiskWalletAccount {
  uid?: string;
  email: string;
  fullName?: string;
  role?: "admin" | "client";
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

/**
 * Keeps the local disk ledger mirrored to the authoritative PostgreSQL balance
 * so a transient PG outage/restart can never revert a spent wallet to a stale higher balance.
 */
function syncDiskMirrorForEmail(email: string, coins: number, uid?: string | null): void {
  const clean = email.trim().toLowerCase();
  if (!clean) return;
  const safeCoins = Math.max(0, Math.round(Number(coins) || 0));
  const store = readDiskStore();
  const existing = store.accounts[clean];
  if (existing && existing.coins === safeCoins && (!uid || existing.uid === uid)) {
    return;
  }
  store.accounts[clean] = {
    ...(existing ?? { email: clean, transactions: [] }),
    uid: normalizeFiveDigitUid(uid) || normalizeFiveDigitUid(existing?.uid) || deriveFiveDigitUid(clean),
    email: clean,
    coins: safeCoins,
  };
  writeDiskStore(store);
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
      const resolvedUid = normalizeFiveDigitUid(pgClient.user_uid) || deriveFiveDigitUid(clean);
      syncDiskMirrorForEmail(clean, coins, resolvedUid);
      return {
        uid: resolvedUid,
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
    uid: normalizeFiveDigitUid(acct.uid) || deriveFiveDigitUid(clean),
    email: clean,
    coins: acct.coins,
    inrValue: acct.coins,
    source: "ledger",
    transactions: acct.transactions.slice(0, limit),
  };
}

let diskWalletMutex: Promise<void> = Promise.resolve();

async function withDiskWalletLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const prev = diskWalletMutex;
  let release!: () => void;
  diskWalletMutex = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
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
      const res = await db.creditCoins(pgClient.id, amount, txType, input.description, ref);
      syncDiskMirrorForEmail(clean, res.balance, pgClient.user_uid);
      void db.syncBillingCreditsForEmail(clean, res.balance).catch(() => {});
      return res;
    } catch {
      // Fall through to disk ledger
    }
  }

  return withDiskWalletLock(() => {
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
  });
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
      syncDiskMirrorForEmail(clean, nextBalance, pgClient.user_uid);
      void db.syncBillingCreditsForEmail(clean, nextBalance).catch(() => {});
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

  return withDiskWalletLock(() => {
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
  });
}

/**
 * Lists all users with their unique 5-digit UID and live SparrowCoins balance
 * for the Master Client Admin Area and SSH CLI.
 */
export async function adminListUsersWithCoins(search?: string): Promise<AdminCoinUserRecord[]> {
  const byEmail = new Map<string, AdminCoinUserRecord>();

  if (isPostgresAvailable()) {
    try {
      const [clients, appUsers] = await Promise.all([
        db.listAllClientsWithUid(400),
        db.listAllAppUsersWithUid(400),
      ]);
      for (const c of clients) {
        const email = (c.email || "").trim().toLowerCase();
        if (!email) continue;
        byEmail.set(email, {
          uid: normalizeFiveDigitUid(c.user_uid) || deriveFiveDigitUid(email),
          email,
          fullName: c.discord_username || email.split("@")[0] || "Client",
          role: "client",
          coins: Math.max(0, Number(c.coins) || 0),
          clientId: c.id,
          createdAt: c.created_at,
          source: "postgres",
        });
      }
      for (const u of appUsers) {
        const email = (u.email || "").trim().toLowerCase();
        if (!email) continue;
        const role: "admin" | "client" = u.admin === "yes" ? "admin" : "client";
        const existing = byEmail.get(email);
        if (existing) {
          existing.role = role;
          if (u.full_name) existing.fullName = u.full_name;
          if (u.user_uid) existing.uid = normalizeFiveDigitUid(u.user_uid) || existing.uid;
        } else {
          byEmail.set(email, {
            uid: normalizeFiveDigitUid(u.user_uid) || deriveFiveDigitUid(email),
            email,
            fullName: u.full_name || email.split("@")[0] || "Client",
            role,
            coins: 0,
            source: "postgres",
          });
        }
      }
    } catch {
      // Continue to local seed/disk stores
    }
  }

  // Merge app_users from local JSON DB store if present (dev/local/seeded environments)
  try {
    const dataDir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
    const dbJsonPath = path.join(dataDir, "sparrowx-ovh-db.json");
    if (fs.existsSync(dbJsonPath)) {
      const raw = JSON.parse(fs.readFileSync(dbJsonPath, "utf8")) as {
        app_users?: Array<{
          email?: string;
          full_name?: string;
          admin?: string;
          user_uid?: string;
          created_at?: string;
        }>;
      };
      for (const u of raw.app_users ?? []) {
        const email = String(u.email || "").trim().toLowerCase();
        if (!email || !email.includes("@")) continue;
        const existing = byEmail.get(email);
        const role: "admin" | "client" =
          String(u.admin || "no").toLowerCase() === "yes" ? "admin" : "client";
        if (existing) {
          existing.role = role;
          if (u.full_name) existing.fullName = u.full_name;
          if (u.user_uid) existing.uid = normalizeFiveDigitUid(u.user_uid) || existing.uid;
        } else {
          byEmail.set(email, {
            uid: normalizeFiveDigitUid(u.user_uid) || deriveFiveDigitUid(email),
            email,
            fullName: u.full_name || email.split("@")[0] || "Client",
            role,
            coins: 0,
            createdAt: u.created_at,
            source: "ledger",
          });
        }
      }
    }
  } catch {
    // ignore optional JSON store errors
  }

  // Overlay disk wallet ledger balances
  const disk = readDiskStore();
  for (const [k, acct] of Object.entries(disk.accounts)) {
    const email = (acct.email || k || "").trim().toLowerCase();
    if (!email) continue;
    const existing = byEmail.get(email);
    if (existing) {
      if (existing.source === "ledger") {
        existing.coins = Math.max(0, Number(acct.coins) || 0);
      }
    } else {
      byEmail.set(email, {
        uid: normalizeFiveDigitUid(acct.uid) || deriveFiveDigitUid(email),
        email,
        fullName: acct.fullName || email.split("@")[0] || "Client",
        role: acct.role || "client",
        coins: Math.max(0, Number(acct.coins) || 0),
        source: "ledger",
      });
    }
  }

  let list = Array.from(byEmail.values()).sort(
    (a, b) => b.coins - a.coins || a.email.localeCompare(b.email),
  );

  const q = (search || "").trim().toLowerCase().replace(/^#/, "");
  if (q) {
    list = list.filter(
      (u) =>
        u.uid.includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q),
    );
  }
  return list;
}

/**
 * Credits, subtracts, or sets exact SparrowCoins for any user identified by
 * 5-digit UID or email, across PostgreSQL and disk wallet fallback.
 */
export async function adminAdjustUserCoinsByUidOrEmail(input: {
  uid?: string | undefined;
  email?: string | undefined;
  mode: "add" | "subtract" | "set";
  amount: number;
  note?: string | undefined;
  actorEmail?: string | undefined;
}): Promise<{
  uid: string;
  email: string;
  previousCoins: number;
  newCoins: number;
  delta: number;
}> {
  const cleanAmount = Math.max(0, Math.floor(Number(input.amount) || 0));
  if (!Number.isFinite(cleanAmount) || cleanAmount > 10_000_000) {
    throw new Error("Amount must be a valid whole number between 0 and 10,000,000.");
  }
  if ((input.mode === "add" || input.mode === "subtract") && cleanAmount <= 0) {
    throw new Error("Amount must be greater than 0.");
  }

  const normalizedUid = normalizeFiveDigitUid(input.uid);
  let targetEmail = (input.email || "").trim().toLowerCase();

  if (!targetEmail && normalizedUid) {
    const allUsers = await adminListUsersWithCoins();
    const matched = allUsers.find((u) => u.uid === normalizedUid);
    if (!matched) {
      throw new Error(`No user found with 5-digit UID #${normalizedUid}.`);
    }
    targetEmail = matched.email;
  }

  if (!targetEmail || !targetEmail.includes("@")) {
    throw new Error("A valid user email or 5-digit UID is required.");
  }

  const resolvedUid = normalizedUid || deriveFiveDigitUid(targetEmail);
  const noteText = (input.note || "").trim().slice(0, 140);
  const actorLabel = input.actorEmail?.trim() || "Master Admin";

  // 1. Primary PostgreSQL path
  const pgClient = await ensurePgClientForEmail(targetEmail);
  if (pgClient) {
    const previousCoins = Math.max(0, Number(pgClient.coins) || 0);
    let targetBalance = previousCoins;
    if (input.mode === "add") targetBalance = previousCoins + cleanAmount;
    else if (input.mode === "subtract") targetBalance = Math.max(0, previousCoins - cleanAmount);
    else targetBalance = cleanAmount;

    const delta = targetBalance - previousCoins;
    if (delta > 0) {
      const ref = `admin:${Date.now()}:${crypto.randomBytes(4).toString("hex")}`;
      const res = await db.creditCoins(
        pgClient.id,
        delta,
        "bonus",
        noteText || `Admin credit by ${actorLabel}`,
        ref,
      );
      targetBalance = res.balance;
    } else if (delta < 0) {
      targetBalance = await db.spendCoins(
        pgClient.id,
        Math.abs(delta),
        noteText || `Admin adjustment by ${actorLabel}`,
      );
    }

    await db.syncBillingCreditsForEmail(targetEmail, targetBalance);
    syncDiskMirrorForEmail(
      targetEmail,
      targetBalance,
      normalizeFiveDigitUid(pgClient.user_uid) || resolvedUid,
    );

    return {
      uid: normalizeFiveDigitUid(pgClient.user_uid) || resolvedUid,
      email: targetEmail,
      previousCoins,
      newCoins: targetBalance,
      delta: targetBalance - previousCoins,
    };
  }

  // 2. Disk wallet ledger fallback
  const store = readDiskStore();
  const acct = store.accounts[targetEmail] ?? {
    uid: resolvedUid,
    email: targetEmail,
    coins: 0,
    transactions: [],
  };
  acct.uid = normalizeFiveDigitUid(acct.uid) || resolvedUid;
  const previousCoins = Math.max(0, Number(acct.coins) || 0);
  let nextCoins = previousCoins;
  if (input.mode === "add") nextCoins = previousCoins + cleanAmount;
  else if (input.mode === "subtract") nextCoins = Math.max(0, previousCoins - cleanAmount);
  else nextCoins = cleanAmount;

  const delta = nextCoins - previousCoins;
  acct.coins = nextCoins;
  if (delta !== 0) {
    acct.transactions.unshift({
      id: `ctx_${crypto.randomBytes(6).toString("hex")}`,
      amount: delta,
      type: delta > 0 ? "bonus" : "purchase",
      description: noteText || `Admin ${input.mode} by ${actorLabel}`,
      reference: `admin:${Date.now()}:${crypto.randomBytes(3).toString("hex")}`,
      createdAt: new Date().toISOString(),
    });
  }
  store.accounts[targetEmail] = acct;
  writeDiskStore(store);

  return {
    uid: acct.uid,
    email: targetEmail,
    previousCoins,
    newCoins: nextCoins,
    delta,
  };
}
