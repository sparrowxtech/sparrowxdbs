import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, RotateCcw } from "lucide-react";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Transaction } from "@/lib/portal-types";
import { useTransactions } from "./hooks";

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

export function Transactions() {
  const { data, isLoading } = useTransactions();
  const [filter, setFilter] = useState<TxFilter>("verified");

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
    return {
      filtered: next,
      earned: summary.earned,
      spent: summary.spent,
      refunded: summary.refunded,
      refundCount: summary.refundCount,
    };
  }, [data, filter]);

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <SparrowxCoinIcon className="size-5" /> SparrowCoins Ledger
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <ArrowDownLeft className="size-3.5" /> +{earned.toLocaleString("en-IN")} Credited
            </span>
            <span className="inline-flex items-center gap-1 text-secondary-foreground">
              <ArrowUpRight className="size-3.5" /> -{spent.toLocaleString("en-IN")} Net Spent
            </span>
            {refundCount > 0 && (
              <span className="inline-flex items-center gap-1 text-muted-foreground/80">
                <RotateCcw className="size-3" /> {refunded.toLocaleString("en-IN")} Refunded ({refundCount})
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/[0.08] bg-black p-1">
          {(["verified", "topup", "purchase", "promo", "refund"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                filter === tab ? "bg-primary/25 text-foreground" : "text-muted-foreground hover:text-foreground",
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

      <div
        role="region"
        aria-label="SparrowCoins transaction history"
        tabIndex={0}
        className="mt-4 overflow-x-auto rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-sheen/60"
      >
        {isLoading ? (
          <Skeleton className="h-40 rounded-2xl bg-background/40" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground">Date</TableHead>
                <TableHead className="text-muted-foreground">Description</TableHead>
                <TableHead className="text-muted-foreground">Type</TableHead>
                <TableHead className="text-right text-muted-foreground">Coins</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow className="border-border">
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                    No {filter === "verified" ? "verified " : `${filter} `}transactions yet
                  </TableCell>
                </TableRow>
              )}
              {filtered.map((t) => (
                <TableRow key={t.id} className="border-border hover:bg-accent/40">
                  <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {new Date(t.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </TableCell>
                  <TableCell className="text-secondary-foreground">{t.description}</TableCell>
                  <TableCell>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {t.type}
                    </span>
                  </TableCell>
                  <TableCell className={cn("text-right font-mono font-semibold", t.amount >= 0 ? "text-success" : "text-foreground")}>
                    {t.amount >= 0 ? "+" : ""}{t.amount.toLocaleString("en-IN")}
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
