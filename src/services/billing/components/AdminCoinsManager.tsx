import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Coins,
  Copy,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  UserCheck,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { notifySparrowxWalletUpdated } from "@/services/billing/components/SparrowxWalletPill";
import { emitEngineToast } from "@/services/platform/components/BackgroundEngineToaster";
import { formatUserUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";

export interface AdminCoinUser {
  uid: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  coins: number;
  createdAt: string;
  source: "db" | "app_users" | "wallet";
}

const PRESET_AMOUNTS = [100, 500, 1000, 5000, 10000] as const;

export function AdminCoinsManager({
  showToast,
}: {
  showToast?: (msg: string, tone?: "info" | "error") => void;
}) {
  const [users, setUsers] = useState<AdminCoinUser[]>([]);
  const [totalCoins, setTotalCoins] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authError, setAuthError] = useState<boolean>(false);
  const [search, setSearch] = useState("");
  const [selectedUser, setSelectedUser] = useState<AdminCoinUser | null>(null);
  const [targetInput, setTargetInput] = useState("");
  const [mode, setMode] = useState<"add" | "set" | "subtract">("add");
  const [amountInput, setAmountInput] = useState("500");
  const [noteInput, setNoteInput] = useState("");
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    uid: string;
    email: string;
    previousCoins: number;
    newCoins: number;
    delta: number;
  } | null>(null);

  const notify = useCallback(
    (msg: string, tone: "info" | "error" = "info") => {
      if (showToast) {
        showToast(msg, tone);
      } else {
        emitEngineToast(msg);
      }
    },
    [showToast],
  );

  const loadUsers = useCallback(async (query?: string) => {
    setLoading(true);
    setErrorMsg(null);
    setAuthError(false);
    try {
      const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
      const res = await fetch(`/api/admin/coins${qs}`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) {
        setAuthError(true);
      }
      const rawText = await res.text();
      let json: {
        ok?: boolean;
        users?: AdminCoinUser[];
        totalCoins?: number;
        error?: string;
      } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as typeof json) : {};
      } catch {
        throw new Error(`Unexpected server response (${res.status})`);
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Request failed (${res.status})`);
      }
      const list = json.users ?? [];
      setUsers(list);
      setTotalCoins(typeof json.totalCoins === "number" ? json.totalCoins : 0);
      setSelectedUser((prev) => {
        if (!prev) return list[0] ?? null;
        return list.find((u) => u.uid === prev.uid || u.email === prev.email) ?? list[0] ?? null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load user wallets");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#/, "");
    if (!q) return users;
    return users.filter(
      (u) =>
        u.uid.includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    );
  }, [users, search]);

  const handleSelectUser = (user: AdminCoinUser) => {
    setSelectedUser(user);
    setTargetInput(`${user.uid} (${user.email})`);
  };

  const handleCopyUid = (uid: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid((cur) => (cur === uid ? null : cur)), 1400);
    }
  };

  const resolveTargetPayload = (): { uid?: string; email?: string } | null => {
    const raw = targetInput.trim();
    if (raw) {
      const uidMatch = raw.match(/\b(\d{5})\b/);
      const uid = uidMatch ? normalizeFiveDigitUid(uidMatch[1]) : normalizeFiveDigitUid(raw);
      const emailMatch = raw.match(/([^\s()]+@[^\s()]+\.[^\s()]+)/i);
      if (uid && emailMatch?.[1]) {
        return { uid, email: emailMatch[1].toLowerCase() };
      }
      if (uid) return { uid };
      if (raw.includes("@")) return { email: raw.toLowerCase() };
    }
    if (selectedUser) {
      return { uid: selectedUser.uid, email: selectedUser.email };
    }
    return null;
  };

  const handleApplyCoins = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = resolveTargetPayload();
    if (!target) {
      notify("Select a user from the table or enter a 5-digit UID / email.", "error");
      return;
    }
    const parsedAmount = Math.max(0, Math.floor(Number(amountInput)));
    if (!Number.isFinite(parsedAmount) || (mode !== "set" && parsedAmount <= 0)) {
      notify("Enter a valid positive coin amount.", "error");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/coins", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...target,
          mode,
          amount: parsedAmount,
          note: noteInput.trim() || undefined,
        }),
      });
      const rawText = await res.text();
      let json: {
        ok?: boolean;
        error?: string;
        message?: string;
        backendNote?: string;
        users?: AdminCoinUser[];
        totalCoins?: number;
        result?: {
          uid: string;
          email: string;
          previousCoins: number;
          newCoins: number;
          delta: number;
        };
      } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as typeof json) : {};
      } catch {
        throw new Error(`Unexpected server response (${res.status})`);
      }

      if (!res.ok || !json.ok || !json.result) {
        throw new Error(json.error || `Failed (${res.status})`);
      }

      setLastResult(json.result);
      if (Array.isArray(json.users)) {
        setUsers(json.users);
        const refreshed = json.users.find(
          (u) => u.uid === json.result!.uid || u.email === json.result!.email,
        );
        if (refreshed) {
          setSelectedUser(refreshed);
          setTargetInput(`${refreshed.uid} (${refreshed.email})`);
        }
      } else {
        await loadUsers(search);
      }
      if (typeof json.totalCoins === "number") {
        setTotalCoins(json.totalCoins);
      }
      setNoteInput("");
      notifySparrowxWalletUpdated();
      const extraNote = json.backendNote || json.message;
      notify(
        `Updated UID #${json.result.uid} (${json.result.email}): ${json.result.previousCoins.toLocaleString("en-IN")} -> ${json.result.newCoins.toLocaleString("en-IN")} Coins.${extraNote ? ` (${extraNote})` : ""}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update SparrowCoins";
      setErrorMsg(msg);
      notify(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-primary">
            <SparrowxCoinIcon className="size-4 shrink-0" size={16} />
            <span>SparrowX Universal Wallet &amp; 5-Digit UID Registry</span>
          </div>
          <h1 className="text-2xl font-semibold text-foreground sm:text-[28px]">
            Coins &amp; Users Management
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Identify any user by their unique 5-digit UID or email, inspect balances across all services,
            and instantly credit, subtract, or set SparrowCoins (1 Coin = ₹1 INR).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadUsers(search)}
            disabled={loading}
            className="min-h-[44px] sm:min-h-0 gap-1.5 text-xs"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Registry
          </Button>
        </div>
      </section>

      {/* Summary KPI strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Registered Users</span>
            <Users className="size-4 text-primary shrink-0" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-foreground">{users.length}</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            Every account assigned a unique 5-digit UID
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Circulating Coins</span>
            <SparrowxCoinIcon className="size-4 shrink-0" size={16} />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-foreground tabular-nums truncate">
            {totalCoins.toLocaleString("en-IN")}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            Equivalent Value: ₹{totalCoins.toLocaleString("en-IN")}
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-border bg-card p-4 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Selected Account</span>
            <UserCheck className="size-4 text-emerald-500 shrink-0" />
          </div>
          <div className="mt-1.5 truncate text-sm font-bold font-mono text-foreground">
            {selectedUser ? `${formatUserUid(selectedUser.uid)} · ${selectedUser.coins.toLocaleString("en-IN")} Coins` : "None selected"}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {selectedUser ? selectedUser.email : "Click any user row below"}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive flex flex-wrap items-center justify-between gap-2">
          <span>{errorMsg}</span>
          {authError && (
            <a
              href="/login?next=/"
              className="rounded border border-destructive/40 bg-background/70 px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-background"
            >
              Sign in as Admin &rarr;
            </a>
          )}
        </div>
      )}

      {lastResult && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-400 flex flex-wrap items-center justify-between gap-2">
          <span>
            Wallet updated for <strong>{formatUserUid(lastResult.uid)}</strong> ({lastResult.email}):{" "}
            <span className="font-mono">{lastResult.previousCoins.toLocaleString("en-IN")}</span> &rarr;{" "}
            <strong className="font-mono">{lastResult.newCoins.toLocaleString("en-IN")} Coins</strong> (
            {lastResult.delta >= 0 ? `+${lastResult.delta}` : lastResult.delta})
          </span>
          <button
            type="button"
            onClick={() => setLastResult(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: User directory with 5-digit UID */}
        <section className="lg:col-span-7 min-w-0 rounded-lg border border-border bg-card overflow-hidden">
          <div className="border-b border-border p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">All Users &amp; Wallet Balances</h2>
              <p className="text-[11px] text-muted-foreground">
                Click a user row to load their 5-digit UID into the Coins editor.
              </p>
            </div>
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search 5-digit UID, email, name..."
                className="h-11 sm:h-8 w-full rounded-md border border-border bg-background pl-8 pr-2.5 text-xs text-foreground outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="max-h-[460px] overflow-x-auto overflow-y-auto max-w-full">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="sticky top-0 bg-muted/60 backdrop-blur border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">#</th>
                  <th className="px-3.5 py-2.5">5-Digit UID</th>
                  <th className="px-3.5 py-2.5">User / Email</th>
                  <th className="px-3.5 py-2.5 text-right">SparrowCoins</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {loading && filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                      Loading user directory...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                      No matching users found. You can still credit any email directly on the right.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u, idx) => {
                    const isSelected =
                      selectedUser?.uid === u.uid && selectedUser?.email === u.email;
                    return (
                      <tr
                        key={`${u.uid}-${u.email}`}
                        onClick={() => handleSelectUser(u)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-primary/12 hover:bg-primary/15"
                            : "hover:bg-muted/40"
                        }`}
                      >
                        <td className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground">
                          {idx + 1}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyUid(u.uid);
                            }}
                            title="Copy 5-digit UID"
                            className="inline-flex items-center gap-1 rounded border border-primary/35 bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-bold text-primary hover:bg-primary/20 cursor-pointer"
                          >
                            <span>#{u.uid}</span>
                            {copiedUid === u.uid ? (
                              <Check className="size-2.5 text-emerald-500" />
                            ) : (
                              <Copy className="size-2.5 opacity-70" />
                            )}
                          </button>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground truncate max-w-[170px]">
                              {u.fullName || u.email}
                            </span>
                            {u.role === "admin" && (
                              <span className="rounded bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.2 text-[10px] font-mono font-semibold text-amber-400">
                                ADMIN
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground truncate max-w-[230px]">
                            {u.email}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold tabular-nums text-foreground">
                          <span className="inline-flex items-center gap-1">
                            <SparrowxCoinIcon className="size-3.5" size={14} lowPriority />
                            {u.coins.toLocaleString("en-IN")}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Quick Coins Editor */}
        <section className="lg:col-span-5 min-w-0 space-y-4">
          <form
            onSubmit={(e) => void handleApplyCoins(e)}
            className="rounded-lg border border-border bg-card p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Coins className="size-4 text-primary shrink-0" />
                  <span>Grant / Adjust SparrowCoins</span>
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Applies immediately across Cloud Infra, Game, DB, Deploy, AI &amp; Shield.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-coins-target"
                className="text-xs font-medium text-muted-foreground"
              >
                Target User (5-Digit UID or Email)
              </label>
              <input
                id="admin-coins-target"
                type="text"
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                placeholder="e.g. 48291 or user@domain.com"
                className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground outline-none focus:border-primary"
              />
            </div>

            <div>
              <span className="text-xs font-medium text-muted-foreground">Adjustment Mode</span>
              <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: "add" as const, label: "Add Coins", icon: Plus },
                  { id: "set" as const, label: "Set Exact", icon: Coins },
                  { id: "subtract" as const, label: "Subtract", icon: Minus },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMode(opt.id)}
                      className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-coins-amount"
                className="text-xs font-medium text-muted-foreground"
              >
                Coin Amount (1 Coin = ₹1 INR)
              </label>
              <input
                id="admin-coins-amount"
                type="number"
                min={mode === "set" ? 0 : 1}
                step={1}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-sm font-bold text-foreground outline-none focus:border-primary"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRESET_AMOUNTS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmountInput(String(preset))}
                    className="min-h-[36px] sm:min-h-0 rounded border border-border bg-muted/40 hover:bg-primary/15 hover:border-primary/40 px-2.5 py-1 font-mono text-[11px] font-semibold text-foreground transition-colors cursor-pointer"
                  >
                    {mode === "subtract" ? `-${preset.toLocaleString("en-IN")}` : `+${preset.toLocaleString("en-IN")}`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-coins-note"
                className="text-xs font-medium text-muted-foreground"
              >
                Reason / Audit Note (optional)
              </label>
              <input
                id="admin-coins-note"
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Manual UPI credit verification or giveaway bonus"
                className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-primary"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full gap-2 text-xs font-semibold"
            >
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <SparrowxCoinIcon className="size-4" size={16} />
              )}
              {submitting
                ? "Updating Wallet..."
                : mode === "add"
                  ? `Add ${Number(amountInput || 0).toLocaleString("en-IN")} Coins`
                  : mode === "set"
                    ? `Set Balance to ${Number(amountInput || 0).toLocaleString("en-IN")} Coins`
                    : `Subtract ${Number(amountInput || 0).toLocaleString("en-IN")} Coins`}
            </Button>
          </form>

          {/* SSH CLI Hint Box */}
          <div className="rounded-lg border border-border bg-card p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Terminal className="size-3.5 text-primary" />
              SSH Command-Line Coins App
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              On your VPS over SSH, run the interactive picker to select a user by row #, 5-digit UID,
              or email:
            </p>
            <pre className="rounded-md border border-border bg-background p-2.5 font-mono text-[11px] text-primary overflow-x-auto">
              sparrowx-coins{"\n"}sparrowx-coins add {selectedUser?.uid ?? "48291"} 500
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
