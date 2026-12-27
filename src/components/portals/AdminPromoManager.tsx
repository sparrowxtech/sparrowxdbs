import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Gift, Loader2, Plus, RefreshCw, Trash2, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface PromoRow {
  code: string;
  coins: number;
  active: boolean;
  rewardType: "coins" | "percent_discount" | "flat_discount";
  discountPercent: number;
  discountFlat: number;
  maxUses: number | null;
  usesCount: number;
  maxUsesPerUser: number;
  firstPaidOnly: boolean;
  expiresAt: string | null;
  description: string;
}

interface RedemptionRow {
  id: string;
  code: string;
  clientEmail: string | null;
  rewardDesc: string;
  redeemedAt: string;
}

async function safeJson<T>(res: Response): Promise<T> {
  const txt = await res.text();
  if (!txt) return {} as T;
  try {
    return JSON.parse(txt) as T;
  } catch {
    return { error: `Unexpected server response (${res.status})` } as T;
  }
}

export function AdminPromoManager() {
  const [promos, setPromos] = useState<PromoRow[]>([]);
  const [redemptions, setRedemptions] = useState<RedemptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const [code, setCode] = useState("");
  const [rewardType, setRewardType] = useState<PromoRow["rewardType"]>("coins");
  const [value, setValue] = useState("200");
  const [maxUses, setMaxUses] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [firstPaidOnly, setFirstPaidOnly] = useState(false);
  const [description, setDescription] = useState("");

  const isBusy = busyKey !== null;

  const showStatus = useCallback((tone: "ok" | "err", text: string) => {
    setNotice({ tone, text });
    if (tone === "ok") toast.success(text);
    else toast.error(text);
  }, []);

  const loadPromos = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/promos", {
        credentials: "include",
        cache: "no-store",
      });
      const json = await safeJson<{
        ok?: boolean;
        promos?: PromoRow[];
        redemptions?: RedemptionRow[];
        error?: string;
      }>(res);
      if (!res.ok || !json.ok) throw new Error(json.error || `Failed to load promos (${res.status}).`);
      setPromos(json.promos ?? []);
      setRedemptions(json.redemptions ?? []);
    } catch (err) {
      showStatus("err", err instanceof Error ? err.message : "Failed to load promo codes.");
    } finally {
      setLoading(false);
    }
  }, [showStatus]);

  useEffect(() => {
    void loadPromos();
  }, [loadPromos]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusyKey("create");
    try {
      const numVal = Math.max(1, Math.floor(Number(value) || 0));
      const res = await fetch("/api/admin/promos", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          rewardType,
          coins: rewardType === "coins" ? numVal : 0,
          discountPercent: rewardType === "percent_discount" ? Math.min(100, numVal) : 0,
          discountFlat: rewardType === "flat_discount" ? numVal : 0,
          maxUses: maxUses.trim() ? Number(maxUses) : null,
          maxUsesPerUser: 1,
          firstPaidOnly,
          expiresAt: expiresAt.trim() || null,
          description: description.trim(),
          active: true,
        }),
      });
      const json = await safeJson<{
        ok?: boolean;
        promos?: PromoRow[];
        error?: string;
        message?: string;
        backendNote?: string;
      }>(res);
      if (!res.ok || !json.ok) {
        showStatus("err", json.error || `Failed to create promo code (${res.status}).`);
        return;
      }
      setPromos(json.promos ?? []);
      const savedCode = code.trim().toUpperCase();
      setCode("");
      setDescription("");
      const extra = json.backendNote || json.message;
      showStatus("ok", extra ? `Promo ${savedCode} saved — ${extra}` : `Promo code ${savedCode} saved & live.`);
    } catch (err) {
      showStatus("err", err instanceof Error ? err.message : "Network error creating promo code.");
    } finally {
      setBusyKey(null);
    }
  };

  const toggleActive = async (p: PromoRow) => {
    setBusyKey(`toggle-${p.code}`);
    try {
      const res = await fetch("/api/admin/promos", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: p.code, active: !p.active }),
      });
      const json = await safeJson<{
        ok?: boolean;
        promos?: PromoRow[];
        error?: string;
        message?: string;
        backendNote?: string;
      }>(res);
      if (!res.ok || !json.ok) {
        showStatus("err", json.error || `Update failed (${res.status}).`);
        return;
      }
      setPromos(json.promos ?? []);
      const extra = json.backendNote || json.message;
      showStatus(
        "ok",
        extra
          ? `${p.code} ${!p.active ? "activated" : "paused"} — ${extra}`
          : `${p.code} ${!p.active ? "activated" : "paused"}.`,
      );
    } catch (err) {
      showStatus("err", err instanceof Error ? err.message : "Network error updating promo code.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelete = async (targetCode: string) => {
    if (!window.confirm(`Permanently delete promo code "${targetCode}"?`)) return;
    setBusyKey(`delete-${targetCode}`);
    try {
      const res = await fetch(`/api/admin/promos?code=${encodeURIComponent(targetCode)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const json = await safeJson<{
        ok?: boolean;
        promos?: PromoRow[];
        error?: string;
        message?: string;
        backendNote?: string;
      }>(res);
      if (!res.ok || !json.ok) {
        showStatus("err", json.error || `Delete failed (${res.status}).`);
        return;
      }
      setPromos(json.promos ?? []);
      const extra = json.backendNote || json.message;
      showStatus("ok", extra ? `Deleted ${targetCode} — ${extra}` : `Deleted promo code ${targetCode}.`);
    } catch (err) {
      showStatus("err", err instanceof Error ? err.message : "Network error deleting promo code.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-5 text-zinc-100 min-w-0 max-w-full overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <Gift className="size-5 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-white">Promo Codes Studio</h2>
            <p className="text-xs text-zinc-400">
              Create Coin rewards, % OFF upgrade discounts, or flat discounts with usage caps &amp; expiry dates.
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={loading}
          className="min-h-[44px] sm:min-h-0"
          onClick={() => void loadPromos()}
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 break-words">
            {notice.tone === "ok" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="size-4 shrink-0 text-rose-400" />
            )}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:grid-cols-6"
      >
        <Input
          placeholder="CODE (e.g. LAUNCH50)"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] font-mono text-xs sm:col-span-2"
          required
        />
        <select
          value={rewardType}
          onChange={(e) => setRewardType(e.target.value as PromoRow["rewardType"])}
          className="h-11 sm:h-9 rounded-md border border-white/[0.08] bg-[#000000] px-2.5 py-2 text-xs text-white"
        >
          <option value="coins">Sparrow Coins Grant</option>
          <option value="percent_discount">% Discount</option>
          <option value="flat_discount">Flat ₹ Discount</option>
        </select>
        <Input
          type="number"
          min={1}
          placeholder={rewardType === "coins" ? "Coins" : rewardType === "percent_discount" ? "%" : "₹"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
          required
        />
        <Input
          type="number"
          min={1}
          placeholder="Max Uses (optional)"
          value={maxUses}
          onChange={(e) => setMaxUses(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs"
        />
        <Button type="submit" disabled={isBusy} className="min-h-[44px] sm:min-h-0 bg-sky-500 text-zinc-950 font-semibold hover:bg-sky-400">
          {busyKey === "create" ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Save Code
        </Button>
        <Input
          placeholder="Description (shown in admin ledger)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs sm:col-span-3"
        />
        <Input
          type="date"
          value={expiresAt}
          onChange={(e) => setExpiresAt(e.target.value)}
          className="h-11 sm:h-9 border-white/[0.08] bg-[#000000] text-xs sm:col-span-2"
        />
        <label className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-2 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={firstPaidOnly}
            onChange={(e) => setFirstPaidOnly(e.target.checked)}
            className="accent-sky-500"
          />
          First paid only
        </label>
      </form>

      <div className="overflow-x-auto max-w-full rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="border-b border-white/[0.08] bg-[#000000] text-[10px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Reward</th>
              <th className="px-4 py-3">Usage</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {promos.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                  No promo codes yet. Create one above.
                </td>
              </tr>
            ) : (
              promos.map((p) => (
                <tr key={p.code}>
                  <td className="px-4 py-3">
                    <span className="font-mono font-bold text-white">{p.code}</span>
                    {p.description && <p className="text-[10px] text-zinc-400">{p.description}</p>}
                  </td>
                  <td className="px-4 py-3 font-mono text-sky-300">
                    {p.rewardType === "coins"
                      ? `+${p.coins} Coins`
                      : p.rewardType === "percent_discount"
                        ? `${p.discountPercent}% OFF`
                        : `₹${p.discountFlat} OFF`}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-zinc-300">
                    {p.usesCount} / {p.maxUses ?? "∞"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase ${
                        p.active ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-700/40 text-zinc-400"
                      }`}
                    >
                      {p.active ? "Active" : "Paused"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => void toggleActive(p)}
                    >
                      {busyKey === `toggle-${p.code}` && <Loader2 className="size-3 animate-spin" />}
                      {p.active ? "Pause" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      className="text-rose-400 hover:bg-rose-500/15"
                      onClick={() => void handleDelete(p.code)}
                    >
                      {busyKey === `delete-${p.code}` ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="size-3.5" />
                      )}
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {redemptions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Recent Redemptions
          </h3>
          <div className="max-h-48 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0A0A0A] divide-y divide-white/[0.06] text-xs">
            {redemptions.map((r) => (
              <div key={r.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-4 py-2.5">
                <span className="min-w-0 break-all">
                  <strong className="font-mono text-white">{r.code}</strong> · {r.clientEmail || "user"}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-emerald-300">{r.rewardDesc}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
