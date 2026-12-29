import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Transaction } from "@/services/game/lib/portal-types";
import { useTransactions } from "@/services/game/components/hooks";

type TxFilter = "verified" | "topup" | "purchase" | "promo" | "refund";

/**
 * Separates verified ledger entries from rolled-back failed deploy pairs so
 * immediate refund rollbacks do not artificially inflate Credited/Spent totals.
 */
export function summarizeVerifiedLedger(items: Transaction[]) {
  const rolledBackIds = new Set<string>();
  const refunds = items.filter((t) => t.type === "refund" && t.amount > 0);
  const purchases = items.filter((t) => t.type === "purchase" && t.amount < 0);

  // Pair failed-deploy refund rows with their matching purchase debit (same coin amount within 5 min)
  const usedPurchaseIds = new Set<string>();
  for (const r of refunds) {
    rolledBackIds.add(r.id);
    if (!/deploy failed/i.test(r.description)) continue;
    const rTime = Date.parse(r.createdAt);
    const match = purchases.find((p) => {
      if (usedPurchaseIds.has(p.id)) return false;
      if (Math.abs(p.amount) !== r.amount) return false;
      const pTime = Date.parse(p.createdAt);
      if (Number.isFinite(rTime) && Number.isFinite(pTime)) {
        return Math.abs(rTime - pTime) <= 5 * 60 * 1000;
      }
      return true;
    });
    if (match) {
      usedPurchaseIds.add(match.id);
      rolledBackIds.add(match.id);
    }
  }

  const verifiedItems = items.filter((t) => !rolledBackIds.has(t.id));
  const totalCredited = items
    .filter((t) => t.amount > 0 && t.type !== "refund")
    .reduce((acc, t) => acc + t.amount, 0);
  const grossSpent = items
    .filter((t) => t.amount < 0)
    .reduce((acc, t) => acc + Math.abs(t.amount), 0);
  const totalRefunded = refunds.reduce((acc, t) => acc + t.amount, 0);
  const netSpent = Math.max(0, grossSpent - totalRefunded);

  return {
    verifiedItems,
    rolledBackIds,
    earned: totalCredited,
    spent: netSpent,
    refunded: totalRefunded,
    refundCount: refunds.length,
  };
}

function txTypeBadgeClass(type: Transaction["type"]): string {
  switch (type) {
    case "topup":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "purchase":
      return "border-sky-500/30 bg-sky-500/10 text-sky-300";
    case "promo":
      return "border-amber-500/30 bg-amber-500/10 text-amber-300";
    case "refund":
      return "border-white/15 bg-white/[0.04] text-zinc-300";
    default:
      return "border-white/10 bg-[#0A0A0A] text-zinc-400";
  }
}

export function Transactions() {
  const { data, isLoading } = useTransactions();
  const [filter, setFilter] = useState<TxFilter>("verified");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { filtered, earned, spent, refunded, refundCount } = useMemo(() => {
    const items = data ?? [];
    const summary = summarizeVerifiedLedger(items);
    let next: Transaction[];
    if (filter === "verified") {
      next = summary.verifiedItems;
    } else if (filter === "refund") {
      next = items.filter((t) => summary.rolledBackIds.has(t.id));
    } else if (filter === "purchase") {
      next = summary.verifiedItems.filter((t) => t.type === "purchase");
    } else {
      next = items.filter((t) => t.type === filter);
    }

    const q = query.trim().toLowerCase();
    if (q) {
      next = next.filter(
        (t) =>
          t.description.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q),
      );
    }

    return {
      filtered: next,
      earned: summary.earned,
      spent: summary.spent,
      refunded: summary.refunded,
      refundCount: summary.refundCount,
    };
  }, [data, filter, query]);

  const handleCopyReceipt = async (t: Transaction) => {
    const formattedDate = new Date(t.createdAt).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const receipt = [
      `SparrowX Transaction Receipt`,
      `Transaction ID: ${t.id}`,
      `Date: ${formattedDate}`,
      `Type: ${t.type.toUpperCase()}`,
      `Description: ${t.description}`,
      `Amount: ${t.amount >= 0 ? "+" : ""}${t.amount.toLocaleString("en-IN")} SparrowCoins`,
    ].join("\n");

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(receipt);
      }
      setCopiedId(t.id);
      toast.success("Copied transaction receipt");
      window.setTimeout(() => setCopiedId((prev) => (prev === t.id ? null : prev)), 2000);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-6 min-w-0">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
            <SparrowxCoinIcon className="size-5 shrink-0" /> SparrowCoins Ledger
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400 tabular-nums">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <ArrowDownLeft className="size-3.5" aria-hidden="true" /> +{earned.toLocaleString("en-IN")} Credited
            </span>
            <span className="inline-flex items-center gap-1 text-zinc-200">
              <ArrowUpRight className="size-3.5" aria-hidden="true" /> -{spent.toLocaleString("en-IN")} Net Spent
            </span>
            {refundCount > 0 && (
              <span className="inline-flex items-center gap-1 text-zinc-400">
                <RotateCcw className="size-3" aria-hidden="true" /> {refunded.toLocaleString("en-IN")} Refunded ({refundCount})
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center w-full lg:w-auto">
          <div className="relative w-full sm:w-48">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID or description…"
              aria-label="Search transactions"
              className="h-11 sm:h-8 w-full rounded-lg border border-white/[0.08] bg-[#000000] pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
            />
          </div>

          <div className="flex w-full sm:w-auto max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#000000] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(["verified", "topup", "purchase", "promo", "refund"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  "shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-lg px-3 sm:px-2.5 py-1.5 sm:py-1 text-xs font-medium capitalize transition-colors cursor-pointer",
                  filter === tab
                    ? "bg-white text-black font-semibold"
                    : "text-zinc-400 hover:text-white",
                )}
              >
                {tab === "verified"
                  ? "Verified"
                  : tab === "topup"
                    ? "Top-ups"
                    : tab === "purchase"
                      ? "Deploys"
                      : tab === "promo"
                        ? "Promos"
                        : `Refunds${refundCount > 0 ? ` (${refundCount})` : ""}`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        role="region"
        aria-label="SparrowCoins transaction history"
        tabIndex={0}
        className="mt-4 max-w-full overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0A0A0A] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
      >
        {isLoading ? (
          <Skeleton className="h-40 rounded-xl bg-[#0A0A0A]" />
        ) : (
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow className="border-white/[0.08] bg-[#000000] hover:bg-[#000000]">
                <TableHead className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">Date</TableHead>
                <TableHead className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">ID</TableHead>
                <TableHead className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">Description</TableHead>
                <TableHead className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">Type</TableHead>
                <TableHead className="text-right font-mono text-[11px] uppercase tracking-wider text-zinc-400">Coins</TableHead>
                <TableHead className="text-right font-mono text-[11px] uppercase tracking-wider text-zinc-400">Receipt</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow className="border-white/[0.06]">
                  <TableCell colSpan={6} className="py-8 text-center text-xs text-zinc-400">
                    {query.trim()
                      ? `No transactions matching "${query.trim()}"`
                      : `No ${filter === "verified" ? "verified " : `${filter} `}transactions yet`}
                  </TableCell>
                </TableRow>
              )}
              {filtered.map((t) => (
                <TableRow key={t.id} className="border-white/[0.06] hover:bg-white/[0.02]">
                  <TableCell className="whitespace-nowrap font-mono text-xs text-zinc-400 tabular-nums">
                    {new Date(t.createdAt).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-[11px] text-zinc-400">
                    {t.id.slice(0, 12)}
                  </TableCell>
                  <TableCell className="text-xs text-zinc-200">{t.description}</TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        "inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide",
                        txTypeBadgeClass(t.type),
                      )}
                    >
                      {t.type}
                    </span>
                  </TableCell>
                  <TableCell
                    className={cn(
                      "whitespace-nowrap text-right font-mono text-xs font-semibold tabular-nums",
                      t.amount >= 0 ? "text-emerald-300" : "text-white",
                    )}
                  >
                    {t.amount >= 0 ? "+" : ""}
                    {t.amount.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="text-right">
                    <button
                      type="button"
                      onClick={() => void handleCopyReceipt(t)}
                      aria-label={`Copy receipt for ${t.id}`}
                      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#000000] px-2 py-1 text-[11px] text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
                    >
                      {copiedId === t.id ? (
                        <Check className="size-3 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3" aria-hidden="true" />
                      )}
                      <span>{copiedId === t.id ? "Copied" : "Copy"}</span>
                    </button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}
