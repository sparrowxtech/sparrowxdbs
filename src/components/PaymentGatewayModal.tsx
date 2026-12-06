import React from "react";
import { X } from "lucide-react";
import { UpiAutoPayModal } from "@/components/UpiAutoPayModal";
import { SupportChannelButtons } from "@/components/support/SupportChannelButtons";

export interface PaymentGatewayModalProps {
  currentBalance: number;
  neededCredits?: number | undefined;
  tenantId?: string | undefined;
  tenantName?: string | undefined;
  userEmail?: string | undefined;
  onClose: () => void;
  onCreditsAdded: (newBalance: number, creditsAdded: number) => void;
  showToast: (msg: string) => void;
}

/**
 * Functional SparrowX Wallet & Subscription Checkout Modal.
 * Routes signed-in users with an email straight to server-verified UPI / Binance USDT checkout,
 * and always provides direct Discord + WhatsApp Support Desk fallback.
 */
export function PaymentGatewayModal({
  currentBalance,
  neededCredits,
  tenantName,
  userEmail,
  onClose,
  onCreditsAdded,
  showToast,
}: PaymentGatewayModalProps): React.ReactElement {
  const amountInr = Math.max(100, Math.round(neededCredits && neededCredits > 0 ? neededCredits : 500));

  if (userEmail && userEmail.includes("@")) {
    return (
      <UpiAutoPayModal
        open={true}
        onClose={onClose}
        service="wallet"
        planId={`coins-${amountInr}`}
        planName={`${amountInr.toLocaleString("en-IN")} SparrowX Coins${tenantName ? ` · ${tenantName}` : ""}`}
        amountInr={amountInr}
        customerEmail={userEmail}
        onPaymentConfirmed={() => {
          onCreditsAdded(currentBalance + amountInr, amountInr);
          showToast(`Payment confirmed — ${amountInr} SparrowX Coins credited.`);
          onClose();
        }}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SparrowX Billing & Support Desk"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#090C14] p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white">SparrowX Billing &amp; Demo Desk</h2>
            <p className="text-xs text-zinc-400 mt-1">
              Connect with our team on Discord or WhatsApp to top up SparrowX Coins or activate a plan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close billing dialog"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <SupportChannelButtons
          whatsappMessage={`Hi SparrowX, I'd like to top up ${amountInr} SparrowX Coins or activate a subscription.`}
          discordLabel="Billing on Discord"
          whatsappLabel="Billing on WhatsApp"
        />
      </div>
    </div>
  );
}
