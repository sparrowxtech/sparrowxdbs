import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { UpiAutoPayModal } from "@/components/UpiAutoPayModal";
import { deriveFiveDigitUid, formatUserUid, normalizeFiveDigitUid } from "@/lib/user-uid";

export const WALLET_REFRESH_EVENT = "sparrowx:wallet-updated";

export function notifySparrowxWalletUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT));
  }
}

const TOPUP_PACKS = [
  { amountInr: 500, coinsLabel: "500 Coins", bonus: "" },
  { amountInr: 1500, coinsLabel: "1,500 Coins", bonus: "+100 Bonus" },
  { amountInr: 3000, coinsLabel: "3,000 Coins", bonus: "+300 Bonus" },
  { amountInr: 10000, coinsLabel: "10,000 Coins", bonus: "+1,500 Bonus" },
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
  const [checkoutAmount, setCheckoutAmount] = useState<number | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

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

  return (
    <div className={cn("relative inline-flex items-center", className)}>
      <button
        type="button"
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
          "inline-flex items-center gap-1.5 rounded-xl border border-[#9EB2FF]/35 bg-[#8B9CFF]/12 hover:bg-[#8B9CFF]/22 text-[#E0E7FF] font-mono font-semibold transition-colors cursor-pointer",
          compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs",
        )}
      >
        <SparrowxCoinIcon className="size-4" size={16} lowPriority />
        {authenticated && uid && !hideUid && (
          <span className="hidden sm:inline-flex items-center rounded-md border border-[#9EB2FF]/30 bg-[#080B14]/70 px-1.5 py-0.5 text-[10px] font-mono font-bold tracking-wider text-[#C7D2FE]">
            #{uid}
          </span>
        )}
        {authenticated && coins !== null ? (
          <span className="tabular-nums">{coins.toLocaleString("en-IN")} Coins</span>
        ) : (
          <span>1 Coin = ₹1</span>
        )}
        <span className="inline-flex items-center justify-center rounded-md bg-white/15 px-1 py-0.5 text-[10px] text-white">
          <Plus className="size-2.5" aria-hidden="true" />
        </span>
      </button>

      {pickerOpen && authenticated && (
        <div className="absolute right-0 top-full mt-2 z-50 w-72 rounded-2xl border border-[#9EB2FF]/30 bg-[#080B14]/98 p-3.5 text-white shadow-[0_24px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
            <div className="space-y-0.5 min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#A5B4FC]">
                SparrowX Coins Wallet
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-white flex items-center gap-1.5">
                <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                <span>{(coins ?? 0).toLocaleString("en-IN")} Coins</span>
                <span className="text-[11px] font-normal text-zinc-400">
                  (₹{(coins ?? 0).toLocaleString("en-IN")})
                </span>
              </div>
              {uid && (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof navigator !== "undefined" && navigator.clipboard) {
                      void navigator.clipboard.writeText(uid);
                      setCopiedUid(true);
                      setTimeout(() => setCopiedUid(false), 1500);
                    }
                  }}
                  title="Click to copy your 5-digit SparrowX Account UID"
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md border border-[#9EB2FF]/25 bg-white/[0.04] hover:bg-white/[0.09] px-1.5 py-0.5 text-[10px] font-mono text-zinc-200 max-w-full cursor-pointer"
                >
                  <span className="font-bold text-[#C7D2FE]">{formatUserUid(uid)}</span>
                  {email && <span className="truncate text-zinc-400">· {email}</span>}
                  {copiedUid ? (
                    <Check className="size-2.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="size-2.5 shrink-0 text-zinc-400" />
                  )}
                </button>
              )}
            </div>
            <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-mono text-emerald-300 shrink-0">
              1:1 INR
            </span>
          </div>

          <div className="text-[11px] text-zinc-300 leading-snug">
            Valid across <strong>Cloud Infra VPS/VDS</strong>, Game Hosting, Cloud DB, Deploy, Shield, AI, Agents &amp; DPDP.
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {TOPUP_PACKS.map((pack) => (
              <button
                key={pack.amountInr}
                type="button"
                onClick={() => {
                  setPickerOpen(false);
                  setCheckoutAmount(pack.amountInr);
                }}
                className="flex flex-col items-start rounded-xl border border-white/12 bg-white/[0.04] hover:bg-[#8B9CFF]/18 hover:border-[#A5B4FC]/45 p-2.5 text-left transition-colors cursor-pointer"
              >
                <span className="text-xs font-bold font-mono text-white">{pack.coinsLabel}</span>
                <span className="text-[10px] font-mono text-zinc-400">
                  ₹{pack.amountInr.toLocaleString("en-IN")}
                </span>
                {pack.bonus && (
                  <span className="mt-0.5 text-[10px] font-mono font-bold text-emerald-400">
                    {pack.bonus}
                  </span>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              setCheckoutAmount(defaultTopUpInr);
            }}
            className="w-full rounded-xl bg-gradient-to-b from-[#F3F6FA] to-[#CFD6E2] hover:from-white hover:to-[#E2E8F0] py-2 text-xs font-bold text-[#05060A] cursor-pointer"
          >
            Top Up via UPI QR / USDT
          </button>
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
