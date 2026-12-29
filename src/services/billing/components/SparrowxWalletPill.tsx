import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Copy, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { UpiAutoPayModal } from "@/services/billing/components/UpiAutoPayModal";
import { deriveFiveDigitUid, formatUserUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";

export const WALLET_REFRESH_EVENT = "sparrowx:wallet-updated";

export function notifySparrowxWalletUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT));
  }
}

const TOPUP_PACKS = [
  { amountInr: 500, coinsLabel: "500 Coins", bonus: "", fallbackLabel: "Base pack", popular: false },
  { amountInr: 1500, coinsLabel: "1,500 Coins", bonus: "+100 Bonus", fallbackLabel: "", popular: true },
  { amountInr: 3000, coinsLabel: "3,000 Coins", bonus: "+300 Bonus", fallbackLabel: "", popular: false },
  { amountInr: 10000, coinsLabel: "10,000 Coins", bonus: "+1,500 Bonus", fallbackLabel: "", popular: false },
] as const;

export interface SparrowxWalletPillProps {
  className?: string;
  compact?: boolean;
  hideUid?: boolean;
  defaultTopUpInr?: number;
  customerEmail?: string;
}

/**
 * Universal SparrowX Coins Header Pill (1 Coin = ₹1 INR).
 * Shows live authenticated Coin balance + 1-click Top-Up modal on ANY SparrowX subdomain/service.
 */
export function SparrowxWalletPill({
  className,
  compact = false,
  hideUid = false,
  defaultTopUpInr = 1500,
  customerEmail = "",
}: SparrowxWalletPillProps) {
  const [authenticated, setAuthenticated] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [email, setEmail] = useState(customerEmail);
  const [coins, setCoins] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedAmount, setSelectedAmount] = useState<number>(defaultTopUpInr);
  const [checkoutAmount, setCheckoutAmount] = useState<number | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadWallet = useCallback(async () => {
    try {
      const res = await fetch("/api/pay/wallet", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        authenticated?: boolean;
        uid?: string | null;
        email?: string | null;
        coins?: number;
      };
      if (json.ok) {
        setAuthenticated(Boolean(json.authenticated));
        if (json.email) setEmail(json.email);
        const resolvedUid =
          normalizeFiveDigitUid(json.uid) ||
          (json.email ? deriveFiveDigitUid(json.email) : null);
        setUid(resolvedUid);
        setCoins(typeof json.coins === "number" ? json.coins : 0);
      }
    } catch {
      // Non-fatal offline state
    }
  }, []);

  useEffect(() => {
    void loadWallet();
    if (typeof window === "undefined") return;
    const handler = () => void loadWallet();
    window.addEventListener(WALLET_REFRESH_EVENT, handler);
    return () => window.removeEventListener(WALLET_REFRESH_EVENT, handler);
  }, [loadWallet]);

  useEffect(() => {
    if (!pickerOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pickerOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyUid = () => {
    if (!uid) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(uid);
    }
    setCopiedUid(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => setCopiedUid(false), 1500);
  };

  return (
    <div ref={containerRef} className={cn("relative inline-flex items-center", className)}>
      <button
        type="button"
        aria-expanded={pickerOpen}
        aria-haspopup="dialog"
        onClick={() => {
          if (!authenticated) {
            const next =
              typeof window !== "undefined"
                ? `${window.location.pathname}${window.location.search}`
                : "/";
            window.location.assign(`/login?next=${encodeURIComponent(next)}`);
            return;
          }
          setPickerOpen((v) => !v);
        }}
        title={
          authenticated && uid
            ? `Account ${formatUserUid(uid)} · SparrowX Coins Universal Wallet · 1 Coin = ₹1 INR`
            : "SparrowX Coins Universal Wallet · 1 Coin = ₹1 INR across all services"
        }
        className={cn(
          "inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#0A0A0A] hover:bg-[#111111] hover:border-white/25 text-white font-mono font-semibold transition-colors cursor-pointer",
          compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs",
        )}
      >
        <SparrowxCoinIcon className="size-4" size={16} lowPriority />
        {authenticated && uid && !hideUid && (
          <span className="hidden sm:inline-flex items-center rounded-md border border-white/[0.10] bg-black px-1.5 py-0.5 text-[10px] font-mono font-bold tracking-wider text-zinc-300">
            #{uid}
          </span>
        )}
        {authenticated && coins !== null ? (
          <span className="tabular-nums">{coins.toLocaleString("en-IN")} Coins</span>
        ) : (
          <span>1 Coin = ₹1</span>
        )}
        <span className="inline-flex items-center justify-center rounded-md bg-white/[0.10] px-1 py-0.5 text-[10px] text-white">
          <Plus className="size-2.5" aria-hidden="true" />
        </span>
      </button>

      {pickerOpen && authenticated && (
        <div
          role="dialog"
          aria-label="SparrowX Coins Wallet"
          data-testid="sparrowx-wallet-popover"
          className="absolute right-0 top-full mt-2 z-50 w-[332px] max-w-[calc(100vw-24px)] rounded-2xl border border-white/[0.12] bg-[#050505] p-4 text-white shadow-[0_24px_64px_rgba(0,0,0,0.88)] space-y-3.5"
        >
          {/* Header Row */}
          <div className="space-y-3 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.14em] text-zinc-400">
                SPARROWX COINS WALLET
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-emerald-300 whitespace-nowrap shrink-0">
                  1:1 INR
                </span>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  aria-label="Close wallet menu"
                  className="inline-flex items-center justify-center rounded-md border border-white/[0.08] bg-[#0A0A0A] p-1 text-zinc-400 hover:border-white/20 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Balance Display */}
            <div className="flex items-center gap-2.5">
              <SparrowxCoinIcon className="size-7 shrink-0" size={28} lowPriority />
              <div className="min-w-0">
                <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-white leading-tight">
                  {(coins ?? 0).toLocaleString("en-IN")} Coins
                </div>
                <div className="text-xs font-mono tabular-nums text-zinc-400">
                  ₹{(coins ?? 0).toLocaleString("en-IN")}
                </div>
              </div>
            </div>

            {/* Single-line Account / UID Bar */}
            {uid && (
              <div className="w-full bg-[#0A0A0A] border border-white/[0.08] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="whitespace-nowrap shrink-0 font-mono text-[11px] font-semibold text-zinc-100">
                    {formatUserUid(uid)}
                  </span>
                  {email && (
                    <>
                      <span className="text-zinc-600 shrink-0" aria-hidden="true">
                        ·
                      </span>
                      <span className="min-w-0 truncate font-mono text-[11px] text-zinc-400" title={email}>
                        {email}
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyUid}
                  title="Copy your 5-digit SparrowX Account UID"
                  aria-label={copiedUid ? "Copied UID" : "Copy UID"}
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#050505] hover:border-white/25 hover:text-white px-1.5 py-0.5 text-[10px] font-mono text-zinc-300 shrink-0 transition-colors cursor-pointer"
                >
                  {copiedUid ? (
                    <>
                      <Check className="size-2.5 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-2.5 shrink-0 text-zinc-400" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* 2x2 Coin Pack Grid */}
          <div className="space-y-2">
            <div className="text-[11px] text-zinc-400 leading-snug">
              Valid across <span className="text-zinc-200 font-medium">Cloud Infra VPS/VDS</span>, Game Hosting, Cloud DB, Deploy, Shield, AI &amp; DPDP.
            </div>

            <div className="grid grid-cols-2 gap-2">
              {TOPUP_PACKS.map((pack) => {
                const isSelected = selectedAmount === pack.amountInr;
                return (
                  <button
                    key={pack.amountInr}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedAmount(pack.amountInr)}
                    className={cn(
                      "flex h-full flex-col justify-between rounded-xl border p-3 text-left transition-colors cursor-pointer",
                      isSelected
                        ? "border-white/45 bg-[#111111] ring-1 ring-white/20"
                        : "border-white/[0.10] bg-[#0A0A0A] hover:border-white/25 hover:bg-[#0E0E0E]",
                    )}
                  >
                    <div className="w-full space-y-0.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold font-mono tabular-nums text-white whitespace-nowrap">
                          {pack.coinsLabel}
                        </span>
                        {pack.popular && (
                          <span className="rounded border border-white/15 bg-white/[0.06] px-1 py-0.5 text-[8px] font-mono font-semibold uppercase tracking-wider text-zinc-200 shrink-0">
                            POPULAR
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-zinc-400">
                        ₹{pack.amountInr.toLocaleString("en-IN")}
                      </div>
                    </div>

                    <div className="mt-2.5">
                      {pack.bonus ? (
                        <span className="text-[10px] font-mono font-semibold tabular-nums text-emerald-400">
                          {pack.bonus}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-zinc-500">
                          {pack.fallbackLabel}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary CTA */}
          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              setCheckoutAmount(selectedAmount);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 py-2.5 px-4 text-xs font-bold text-black transition-colors cursor-pointer"
          >
            <span className="tabular-nums">
              Top Up &amp; Pay · ₹{selectedAmount.toLocaleString("en-IN")}
            </span>
            <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
          </button>

          {/* Compact Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 text-[10px] font-mono text-zinc-500">
            <span>Instant credit · Never expires</span>
            <a
              href="/billing"
              onClick={() => setPickerOpen(false)}
              className="text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Billing →
            </a>
          </div>
        </div>
      )}

      {checkoutAmount !== null && (
        <UpiAutoPayModal
          open={true}
          onClose={() => setCheckoutAmount(null)}
          service="wallet"
          planId={`coins-${checkoutAmount}`}
          planName={`SparrowX Coins Pack (${checkoutAmount.toLocaleString("en-IN")} Coins)`}
          amountInr={checkoutAmount}
          customerEmail={email || customerEmail}
          onPaymentConfirmed={() => {
            void loadWallet();
            notifySparrowxWalletUpdated();
          }}
        />
      )}
    </div>
  );
}
