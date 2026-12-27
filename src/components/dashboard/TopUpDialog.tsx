import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gift, Loader2, MessageCircle, Plus, Smartphone } from "lucide-react";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { confirmTopup, redeemPromo, startTopup } from "@/lib/portal.functions";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { cn } from "@/lib/utils";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { NotConfiguredNotice } from "@/components/ui/NotConfiguredNotice";
import { errorText, useRefreshAll } from "./hooks";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";

const PRESETS = [100, 250, 500, 1000, 2000];

type RazorpayCtor = new (opts: Record<string, unknown>) => {
  open: () => void;
  on: (event: string, handler: (resp: { error?: { description?: string } }) => void) => void;
};

function loadRazorpay(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () =>
        w.Razorpay ? resolve(w.Razorpay) : reject(new Error("Checkout failed to load")),
      );
      existing.addEventListener("error", () => reject(new Error("Checkout failed to load")));
      return;
    }
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error("Checkout failed to load")));
    s.onerror = () => reject(new Error("Checkout failed to load"));
    document.body.appendChild(s);
  });
}

export function TopUpDialog({ open, onOpenChange, demo, razorpay }: { open: boolean; onOpenChange: (o: boolean) => void; demo: boolean; razorpay: boolean }) {
  const [amount, setAmount] = useState(500);
  const [code, setCode] = useState("");
  const [razorpayOpen, setRazorpayOpen] = useState(false);
  const refresh = useRefreshAll();

  const pay = useMutation({
    mutationFn: async () => {
      try {
        const r = await startTopup({ data: { amount } });
        const Razorpay = await loadRazorpay();
        return await new Promise<number>((resolve, reject) => {
          const rz = new Razorpay({
            key: r.keyId,
            amount: r.amount,
            currency: "INR",
            name: "SparrowX Game Hosting",
            description: `${amount} SparrowCoins`,
            order_id: r.orderId,
            theme: { color: "#000000" },
            handler: (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
              confirmTopup({ data: { orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature } })
                .then((x) => resolve(x.coins))
                .catch(reject)
                .finally(() => setRazorpayOpen(false));
            },
            modal: {
              ondismiss: () => {
                setRazorpayOpen(false);
                reject(new Error("Payment cancelled"));
              },
            },
          });
          rz.on("payment.failed", (resp) => {
            setRazorpayOpen(false);
            reject(new Error(resp.error?.description || "Payment failed. Please try again."));
          });
          setRazorpayOpen(true);
          rz.open();
        });
      } catch (err) {
        setRazorpayOpen(false);
        throw err;
      }
    },
    onSuccess: async (coins) => {
      await refresh();
      toast.success(`${amount} coins added`, { description: `New balance: ${coins} SparrowCoins` });
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const promo = useMutation({
    mutationFn: () => redeemPromo({ data: { code } }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(`+${r.added} coins from promo`, { description: `New balance: ${r.coins} SparrowCoins` });
      setCode("");
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const payDisabled = !demo && !razorpay;

  return (
    <Dialog open={open && !razorpayOpen} onOpenChange={onOpenChange}>
      <DialogContent className="theme-dashboard surface-3d w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl sm:rounded-3xl border-border p-4 sm:p-6 text-foreground">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 font-display">
            <SparrowxCoinIcon className="size-6 shrink-0" size={24} lowPriority /> Top Up SparrowCoins
          </DialogTitle>
          <DialogDescription>1 Coin = ₹1. Coins never expire and pay for any SparrowX plan.</DialogDescription>
        </DialogHeader>
        <div className="relative overflow-hidden rounded-2xl border border-[#A5B4FC]/25 bg-[#060914] flex items-center gap-3 p-2.5 sm:p-3">
          <picture className="shrink-0">
            <source type="image/webp" srcSet="/images/sparrowx-coins-stack.webp" />
            <img
              src="/images/sparrowx-coins-stack.jpg"
              alt="SparrowX Coins bundle"
              width={112}
              height={87}
              fetchPriority="low"
              decoding="async"
              className="h-14 w-16 sm:h-16 sm:w-20 rounded-xl object-cover border border-white/10"
            />
          </picture>
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-white">SparrowX Game Hosting Wallet</p>
            <p className="text-[11px] text-zinc-400 leading-snug">
              Instant UPI / Card top-up. Spend SparrowCoins on game servers, renewals, and upgrades.
            </p>
          </div>
        </div>
        <Tabs defaultValue="upi">
          <TabsList className="grid h-auto min-h-[44px] w-full grid-cols-2 bg-background/50 p-1">
            <TabsTrigger value="upi" className="min-h-[36px] text-xs sm:text-sm"><Smartphone className="mr-1.5 size-4 shrink-0" /> UPI / Card</TabsTrigger>
            <TabsTrigger value="promo" className="min-h-[36px] text-xs sm:text-sm"><Gift className="mr-1.5 size-4 shrink-0" /> Promo code</TabsTrigger>
          </TabsList>
          <TabsContent value="upi" className="mt-4 space-y-4">
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setAmount(p)}
                  className={cn(
                    "min-h-[44px] sm:min-h-0 rounded-xl border py-2.5 sm:py-2 font-mono text-sm transition-colors",
                    amount === p ? "border-sheen bg-primary/20 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="amount" className="text-xs text-muted-foreground">Custom amount (₹10 – ₹50,000)</label>
              <Input id="amount" type="number" min={10} max={50000} value={amount} onChange={(e) => setAmount(Math.floor(Number(e.target.value) || 0))} className="mt-1 h-11 bg-background/50 font-mono" />
            </div>
            <Button variant="discord" size="xl" className="w-full min-h-[44px]" disabled={pay.isPending || payDisabled || amount < 10 || amount > 50000} onClick={() => pay.mutate()}>
              {pay.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Pay ₹{amount.toLocaleString("en-IN")}
            </Button>
            {payDisabled ? (
              <div
                role="status"
                className="rounded-xl border border-white/10 bg-[#0A0D14] px-3.5 py-2.5 text-xs text-zinc-300 leading-relaxed"
              >
                Online checkout is currently being enabled. Contact{" "}
                <a
                  href="mailto:support@sparrowx.net"
                  className="text-white underline underline-offset-2"
                >
                  support@sparrowx.net
                </a>{" "}
                or use WhatsApp Support / a promo code below.
              </div>
            ) : (
              <p className="text-center text-[11px] text-muted-foreground">
                Secured Pay · UPI, cards, netbanking
              </p>
            )}
            <div className={cn("grid grid-cols-1 gap-2", !IAAS_ONLY_REVIEW_MODE && "sm:grid-cols-2")}>
              {!IAAS_ONLY_REVIEW_MODE && (
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#5865F2]/45 bg-[#5865F2]/15 px-3 py-2.5 text-xs font-semibold text-indigo-200 hover:bg-[#5865F2]/28 transition-colors"
              >
                <DiscordLogo className="size-4 shrink-0 text-[#8B95FF]" />
                <span>Discord Support</span>
              </a>
              )}
              <a
                href={buildWhatsAppSupportUrl(
                  `Hi SparrowX, I want to add ${amount} SparrowCoins (₹${amount.toLocaleString("en-IN")}) to my account.`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors"
              >
                <MessageCircle className="size-4 shrink-0" />
                <span className="truncate">WhatsApp ({WHATSAPP_SUPPORT_DISPLAY})</span>
              </a>
            </div>
          </TabsContent>
          <TabsContent value="promo" className="mt-4 space-y-4">
            <Input placeholder="Enter promo code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="h-11 bg-background/50 font-mono uppercase" />
            <Button variant="ivory" size="xl" className="w-full min-h-[44px]" disabled={promo.isPending || code.trim().length < 3} onClick={() => promo.mutate()}>
              {promo.isPending ? <Loader2 className="animate-spin" /> : <Gift />} Redeem code
            </Button>
          </TabsContent>
        </Tabs>
        <PurchasePolicyNotice compact />
      </DialogContent>
    </Dialog>
  );
}
