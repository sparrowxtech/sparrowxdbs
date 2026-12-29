import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  CreditCard,
  Loader2,
  Plus,
  RefreshCw,
  ToggleLeft,
  ToggleRight,
  XCircle,
} from "lucide-react";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { renewSubscription } from "@/services/game/lib/portal.functions";
import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";
import { SERVICES } from "@/services/platform/lib/services";
import type { PaymenterInvoice, PaymenterService } from "@/services/billing/server/paymenter-engine.server";
import { errorText, usePaymenterBilling, useRefreshAll, useSubscriptions } from "@/services/game/components/hooks";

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

function getServiceStatusBadge(status: string, days: number): { label: string; className: string } {
  if (status === "suspended") {
    return {
      label: "Suspended",
      className: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    };
  }
  if (status === "pending") {
    return {
      label: "Pending",
      className: "border-sky-500/35 bg-sky-500/10 text-sky-300",
    };
  }
  if (status === "cancelled" || status === "terminated") {
    return {
      label: status === "cancelled" ? "Cancelled" : "Terminated",
      className: "border-white/15 bg-white/[0.04] text-zinc-400",
    };
  }
  if (status === "active" && days <= 7 && days >= 0) {
    return {
      label: "Expiring Soon",
      className: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    };
  }
  if (status === "active" && days < 0) {
    return {
      label: "Overdue",
      className: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    };
  }
  return {
    label: "Active",
    className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  };
}

function formatCountdownText(days: number, status: string): string {
  if (status === "cancelled" || status === "terminated") return "Cycle ended";
  if (days < 0) return `Overdue ${Math.abs(days)}d`;
  if (days === 0) return "Due today";
  return `${days}d left`;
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
  const [cancelTarget, setCancelTarget] = useState<PaymenterService | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const cancelDialogRef = useRef<HTMLDialogElement | null>(null);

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

  const openCancelDialog = (svc: PaymenterService) => {
    setCancelTarget(svc);
    setCancelReason("");
    const el = cancelDialogRef.current;
    if (!el) return;
    if (typeof el.showModal === "function") {
      if (!el.open) el.showModal();
    } else {
      el.setAttribute("open", "");
    }
  };

  const closeCancelDialog = () => {
    const el = cancelDialogRef.current;
    if (el) {
      if (typeof el.close === "function" && el.open) el.close();
      else el.removeAttribute("open");
    }
    setCancelTarget(null);
    setCancelReason("");
  };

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
        toast.error(sanitizePublicUiError(json.error, "Could not update auto-renew."));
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
        toast.error(sanitizePublicUiError(invJson.error, "Failed to generate renewal invoice."));
        return;
      }

      const payRes = await fetch("/api/billing/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "pay_with_coins",
          invoiceId: invJson.invoice.id,
        }),
      });
      const payJson = (await payRes.json()) as {
        ok?: boolean;
        balance?: number;
        error?: string;
      };
      if (!payRes.ok || !payJson.ok) {
        toast.error(sanitizePublicUiError(payJson.error, "Invoice created — pay it in Billing & Invoices."));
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

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusyId(`cn-${cancelTarget.id}`);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "request_cancel",
          serviceId: cancelTarget.id,
          reason: cancelReason.trim() || "Cancelled by client",
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(sanitizePublicUiError(json.error, "Could not submit cancellation request."));
        return;
      }
      toast.success(`Cancellation recorded for ${cancelTarget.productName}`);
      closeCancelDialog();
      await refresh();
    } catch {
      toast.error("Network error submitting cancellation request.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section id="subscriptions" className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] scroll-mt-24">
      {/* Active Game Services & Renewals (Paymenter-Backed) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-6 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-[#0A0A0A] text-zinc-200">
              <CreditCard className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-white">Game Services &amp; Renewals</h2>
              <p className="text-xs text-zinc-400">
                Synced with Paymenter billing · Auto-renew, instant renewal &amp; lifecycle controls
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-white/[0.08] bg-[#000000] px-3 py-1 font-mono text-xs text-zinc-300 tabular-nums">
            {totalCount} {totalCount === 1 ? "service" : "services"}
          </span>
        </div>

        <div className="mt-5 space-y-2.5">
          {isLoading && [0, 1].map((i) => <Skeleton key={i} className="h-24 rounded-xl bg-[#0A0A0A]" />)}
          {error && (
            <div role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              {errorText(error)}
            </div>
          )}
          {!isLoading && totalCount === 0 && (
            <div className="rounded-xl border border-dashed border-white/[0.08] bg-[#000000] p-6 text-center">
              <p className="text-sm text-zinc-400">
                No active game subscriptions yet. Deploy a server from the Deploy tab to create a managed service and invoice automatically.
              </p>
            </div>
          )}

          {paymenterGameServices.map((svc) => {
            const dueIso = svc.expiresAt || svc.nextDueDate;
            const days = daysRemaining(dueIso);
            const canAfford = coins >= svc.priceInr;
            const isEnded = svc.status === "cancelled" || svc.status === "terminated";
            const badge = getServiceStatusBadge(svc.status, days);
            const countdownLabel = formatCountdownText(days, svc.status);

            return (
              <div
                key={svc.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold text-sm text-white">{svc.productName}</p>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <CalendarClock className="size-3.5 text-zinc-500" aria-hidden="true" />
                      <span>Due {formatDueDate(dueIso)}</span>
                      <span
                        className={
                          !isEnded && days <= 7
                            ? days < 0
                              ? "font-mono text-rose-300"
                              : "font-mono text-amber-300"
                            : "font-mono text-zinc-500"
                        }
                      >
                        ({countdownLabel})
                      </span>
                    </span>
                    <span className="font-mono text-zinc-200 tabular-nums">
                      ₹{svc.priceInr.toLocaleString("en-IN")} / {svc.billingCycle}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                  {!isEnded && (
                    <button
                      type="button"
                      disabled={busyId === `ar-${svc.id}`}
                      onClick={() => void handleToggleAutoRenew(svc)}
                      aria-pressed={svc.autoRenew}
                      className="inline-flex min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 text-[11px] font-medium text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer disabled:opacity-50"
                    >
                      {busyId === `ar-${svc.id}` ? (
                        <Loader2 className="size-3.5 animate-spin text-zinc-400" aria-hidden="true" />
                      ) : svc.autoRenew ? (
                        <ToggleRight className="size-4 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <ToggleLeft className="size-4 text-zinc-500" aria-hidden="true" />
                      )}
                      <span>Auto-Renew</span>
                    </button>
                  )}

                  {!isEnded && (
                    canAfford ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ivory"
                        className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none rounded-lg px-3 text-xs font-semibold"
                        disabled={busyId === `rn-${svc.id}`}
                        onClick={() => void handleRenewPaymenterService(svc)}
                      >
                        {busyId === `rn-${svc.id}` ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="size-3.5" aria-hidden="true" />
                        )}
                        Renew / Pay
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none rounded-lg px-3 text-xs"
                        onClick={onOpenCoinStore}
                      >
                        <SparrowxCoinIcon className="size-3.5" /> Add Coins
                      </Button>
                    )
                  )}

                  {!isEnded && (
                    <button
                      type="button"
                      disabled={busyId === `cn-${svc.id}`}
                      onClick={() => openCancelDialog(svc)}
                      className="inline-flex min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="size-3.5" aria-hidden="true" />
                      <span>Cancel</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {legacyOnlySubs.map((sub) => {
            const svc = SERVICES[sub.serviceType];
            const days = daysRemaining(sub.expiresAt);
            const canAfford = coins >= sub.priceCoins;
            const badge = getServiceStatusBadge(sub.status, days);
            return (
              <div
                key={sub.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold text-sm text-white">
                      {svc?.name ?? sub.serviceType} · {sub.planName}
                    </p>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="size-3.5 text-zinc-500" aria-hidden="true" />
                      Due {formatDueDate(sub.expiresAt)} ({formatCountdownText(days, sub.status)})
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
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="size-3.5" aria-hidden="true" />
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

      {/* Clean Jet-Black SparrowCoins Wallet */}
      <div
        id="coin-store"
        className="rounded-2xl border border-white/[0.08] bg-[#050505] p-5 sm:p-6 flex flex-col justify-between"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
                <SparrowxCoinIcon className="size-5" size={20} />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold text-white">SparrowCoins Wallet</h2>
                <p className="text-xs text-zinc-400">1 Coin = ₹1 INR · Zero expiry</p>
              </div>
            </div>
            <span className="rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
              {coins.toLocaleString("en-IN")} Coins
            </span>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {COIN_PACKS.map((pack) => (
              <button
                key={pack.coins}
                type="button"
                onClick={onOpenCoinStore}
                className="group rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-display text-base font-bold text-white tabular-nums">
                    <SparrowxCoinIcon className="size-4" />
                    {pack.coins.toLocaleString("en-IN")}
                  </span>
                  <span className="rounded border border-white/[0.08] bg-[#000000] px-1.5 py-0.5 font-mono text-[9px] font-medium text-zinc-300">
                    {pack.tag}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-500">{pack.label}</p>
                <p className="mt-2 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                  {pack.price} →
                </p>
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
          <Plus className="size-4" aria-hidden="true" /> Add SparrowCoins
        </Button>
      </div>

      {/* Native <dialog> — Service Cancellation Request Confirmation */}
      <dialog
        ref={cancelDialogRef}
        className="spx-native-dialog w-[calc(100vw-1rem)] sm:w-full max-w-md"
        aria-labelledby="spx-sub-cancel-title"
      >
        <form
          onSubmit={handleConfirmCancel}
          className="max-h-[90dvh] overflow-y-auto rounded-2xl border border-rose-500/30 bg-[#0A0A0A] p-4 sm:p-6 space-y-4 w-full"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300">
              <AlertTriangle className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="spx-sub-cancel-title" className="text-base font-semibold text-white">
                Request Cancellation for {cancelTarget?.productName}?
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Auto-renew will be disabled immediately and this service will be marked cancelled. You can contact support anytime to restore it.
              </p>
            </div>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-zinc-300">Reason (optional)</span>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Switching plans, no longer needed..."
              className="w-full rounded-lg border border-white/[0.12] bg-[#000000] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              autoFocus
              onClick={closeCancelDialog}
              className="rounded-lg border border-white/[0.12] bg-[#050505] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
            >
              Keep Service
            </button>
            <button
              type="submit"
              disabled={Boolean(busyId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              {busyId?.startsWith("cn-") && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              <span>Confirm Cancellation</span>
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
