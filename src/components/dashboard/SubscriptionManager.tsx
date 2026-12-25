import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, CreditCard, Loader2, RefreshCw, Sparkles, ToggleLeft, ToggleRight } from "lucide-react";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { renewSubscription } from "@/lib/portal.functions";
import { SERVICES } from "@/lib/services";
import type { PaymenterInvoice, PaymenterService } from "@/lib/server/paymenter-engine.server";
import { errorText, usePaymenterBilling, useRefreshAll, useSubscriptions } from "./hooks";

const COIN_PACKS = [
  { coins: 100, price: "₹100", label: "Starter Pack", tag: "Instant" },
  { coins: 250, price: "₹250", label: "Builder Pack", tag: "Popular" },
  { coins: 500, price: "₹500", label: "Pro Pack", tag: "Best Value" },
  { coins: 1000, price: "₹1,000", label: "Studio Pack", tag: "Multi-Node" },
] as const;

function formatDueDate(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function daysRemaining(iso?: string) {
  if (!iso) return 0;
  const diff = new Date(iso).getTime() - Date.now();
  return Math.ceil(diff / 86400000);
}

export function SubscriptionManager({
  coins,
  onOpenCoinStore,
}: {
  coins: number;
  onOpenCoinStore: () => void;
}) {
  const { data: billing, isLoading: billingLoading } = usePaymenterBilling();
  const { data: subs, isLoading: subsLoading, error } = useSubscriptions();
  const refresh = useRefreshAll();
  const [busyId, setBusyId] = useState<string | null>(null);

  const paymenterGameServices: PaymenterService[] = (billing?.services ?? []).filter(
    (s) => s.serviceKey === "game",
  );

  // Deduplicate legacy subscriptions already represented in Paymenter
  const representedSubIds = new Set(
    paymenterGameServices
      .map((s) => (typeof s.metadata?.subscriptionId === "string" ? s.metadata.subscriptionId : ""))
      .filter(Boolean),
  );
  const representedPteroRefs = new Set(
    paymenterGameServices.map((s) => s.provisionRef || "").filter(Boolean),
  );
  const legacyOnlySubs = (subs ?? []).filter((sub) => {
    if (representedSubIds.has(sub.id)) return false;
    if (sub.pteroServerId && representedPteroRefs.has(`ptero:${sub.pteroServerId}`)) return false;
    return true;
  });

  const totalCount = paymenterGameServices.length + legacyOnlySubs.length;
  const isLoading = billingLoading && subsLoading;

  const renewLegacy = useMutation({
    mutationFn: (subscriptionId: string) => renewSubscription({ data: { subscriptionId, days: 30 } }),
    onSuccess: async (res) => {
      await refresh();
      toast.success("Subscription renewed +30 days", {
        description: `Remaining balance: ${res.coins.toLocaleString("en-IN")} SparrowCoins`,
      });
    },
    onError: (e) => {
      const msg = errorText(e);
      toast.error(msg);
      if (msg.toLowerCase().includes("sparrowcoins")) onOpenCoinStore();
    },
  });

  const handleToggleAutoRenew = async (svc: PaymenterService) => {
    setBusyId(`ar-${svc.id}`);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "toggle_auto_renew",
          serviceId: svc.id,
          autoRenew: !svc.autoRenew,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Could not update auto-renew.");
        return;
      }
      toast.success(`Auto-renew ${!svc.autoRenew ? "enabled" : "disabled"} for ${svc.productName}`);
      await refresh();
    } catch {
      toast.error("Network error updating auto-renew.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRenewPaymenterService = async (svc: PaymenterService) => {
    if (coins < svc.priceInr) {
      toast.error(`You need ${(svc.priceInr - coins).toLocaleString("en-IN")} more SparrowCoins to renew.`);
      onOpenCoinStore();
      return;
    }
    setBusyId(`rn-${svc.id}`);
    try {
      const invRes = await fetch("/api/billing/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "renew_now", serviceId: svc.id }),
      });
      const invJson = (await invRes.json()) as {
        ok?: boolean;
        invoice?: PaymenterInvoice;
        error?: string;
      };
      if (!invRes.ok || !invJson.ok || !invJson.invoice) {
        toast.error(invJson.error || "Failed to generate renewal invoice.");
        return;
      }

      const payRes = await fetch("/api/billing/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "pay_coins",
          invoiceId: invJson.invoice.id,
        }),
      });
      const payJson = (await payRes.json()) as {
        ok?: boolean;
        balance?: number;
        error?: string;
      };
      if (!payRes.ok || !payJson.ok) {
        toast.error(payJson.error || "Invoice created — pay it in Billing & Tickets.");
        if (payRes.status === 402) onOpenCoinStore();
        await refresh();
        return;
      }
      toast.success(`Renewed ${svc.productName} via invoice ${invJson.invoice.invoiceNumber}`, {
        description: `Remaining balance: ${(payJson.balance ?? coins).toLocaleString("en-IN")} SparrowCoins`,
      });
      await refresh();
    } catch {
      toast.error("Network error renewing service.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section id="subscriptions" className="grid gap-5 lg:grid-cols-[1.35fr_1fr] scroll-mt-24">
      {/* Active Game Services & Renewals (Paymenter-Backed) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-200">
              <CreditCard className="size-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-white">Game Services &amp; Renewals</h2>
              <p className="text-xs text-zinc-400">
                Synced with Paymenter billing · Auto-renew &amp; instant invoice settlement
              </p>
            </div>
          </div>
          <span className="rounded-full border border-white/10 bg-black px-3 py-1 font-mono text-xs text-zinc-300">
            {totalCount} {totalCount === 1 ? "service" : "services"}
          </span>
        </div>

        <div className="mt-5 space-y-2.5">
          {isLoading && [0, 1].map((i) => <Skeleton key={i} className="h-20 rounded-xl bg-black" />)}
          {error && <p className="text-sm text-rose-400">{errorText(error)}</p>}
          {!isLoading && totalCount === 0 && (
            <div className="rounded-xl border border-dashed border-white/10 bg-black p-6 text-center">
              <p className="text-sm text-zinc-400">
                No active game subscriptions yet. Deploy a server from the Deploy tab to create a managed service and invoice automatically.
              </p>
            </div>
          )}

          {paymenterGameServices.map((svc) => {
            const dueIso = svc.expiresAt || svc.nextDueDate;
            const days = daysRemaining(dueIso);
            const canAfford = coins >= svc.priceInr;
            return (
              <div
                key={svc.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-black p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold text-sm text-white">{svc.productName}</p>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        svc.status === "active"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : svc.status === "suspended"
                            ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                            : "border-white/10 bg-white/[0.04] text-zinc-300"
                      }`}
                    >
                      {svc.status}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                    <span className="flex items-center gap-1">
                      <CalendarClock className="size-3.5" /> Due {formatDueDate(dueIso)} (
                      {days > 0 ? `${days}d left` : "Due now"})
                    </span>
                    <span className="font-mono text-zinc-200">
                      ₹{svc.priceInr.toLocaleString("en-IN")} / {svc.billingCycle}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === `ar-${svc.id}`}
                    onClick={() => void handleToggleAutoRenew(svc)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#0A0C12] px-2.5 text-[11px] font-medium text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer disabled:opacity-50"
                  >
                    {svc.autoRenew ? (
                      <ToggleRight className="size-4 text-emerald-400" />
                    ) : (
                      <ToggleLeft className="size-4 text-zinc-500" />
                    )}
                    <span>Auto-Renew</span>
                  </button>
                  {canAfford ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ivory"
                      className="h-8 rounded-lg px-3 text-xs font-semibold"
                      disabled={busyId === `rn-${svc.id}`}
                      onClick={() => void handleRenewPaymenterService(svc)}
                    >
                      {busyId === `rn-${svc.id}` ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      Renew +30d
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-8 rounded-lg px-3 text-xs"
                      onClick={onOpenCoinStore}
                    >
                      <SparrowxCoinIcon className="size-3.5" /> Add Coins
                    </Button>
                  )}
                </div>
              </div>
            );
          })}

          {legacyOnlySubs.map((sub) => {
            const svc = SERVICES[sub.serviceType];
            const days = daysRemaining(sub.expiresAt);
            const canAfford = coins >= sub.priceCoins;
            return (
              <div
                key={sub.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-black p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-semibold text-sm text-white">
                      {svc?.name ?? sub.serviceType} · {sub.planName}
                    </p>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        sub.status === "active"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {sub.status}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                    <span className="flex items-center gap-1">
                      <CalendarClock className="size-3.5" /> Due {formatDueDate(sub.expiresAt)} (
                      {days > 0 ? `${days}d left` : "Overdue"})
                    </span>
                    <span className="font-mono text-zinc-200">
                      {sub.priceCoins.toLocaleString("en-IN")} Coins / 30d
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canAfford ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ivory"
                      className="h-8 rounded-lg px-3 text-xs font-semibold"
                      disabled={renewLegacy.isPending}
                      onClick={() => renewLegacy.mutate(sub.id)}
                    >
                      {renewLegacy.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      Renew +30d
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-8 rounded-lg px-3 text-xs"
                      onClick={onOpenCoinStore}
                    >
                      <SparrowxCoinIcon className="size-3.5" /> Add Coins
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Clean Jet-Black SparrowCoins Store */}
      <div id="coin-store" className="rounded-2xl border border-white/[0.08] bg-[#06070B] p-5 sm:p-6 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
              <SparrowxCoinIcon className="size-5" size={20} />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-white">SparrowCoins Wallet</h2>
              <p className="text-xs text-zinc-400">1 Coin = ₹1 INR · Zero expiry</p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {COIN_PACKS.map((pack) => (
              <button
                key={pack.coins}
                type="button"
                onClick={onOpenCoinStore}
                className="group rounded-xl border border-white/[0.08] bg-black p-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-display text-base font-bold text-white">
                    <SparrowxCoinIcon className="size-4" />
                    {pack.coins.toLocaleString("en-IN")}
                  </span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] font-medium text-zinc-300">
                    {pack.tag}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-500">{pack.label}</p>
                <p className="mt-2 font-mono text-xs font-semibold text-emerald-400">{pack.price} →</p>
              </button>
            ))}
          </div>
        </div>

        <Button
          type="button"
          variant="ivory"
          className="mt-5 w-full rounded-xl"
          onClick={onOpenCoinStore}
        >
          <Sparkles className="size-4" /> Add SparrowCoins
        </Button>
      </div>
    </section>
  );
}
