import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gift, Loader2, MessageCircle, Plus, Smartphone } from "lucide-react";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { redeemPromo } from "@/lib/portal.functions";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { cn } from "@/lib/utils";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { errorText, useRefreshAll } from "./hooks";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";

const PRESETS = [100, 250, 500, 1000, 2000];

type CheckoutGatewayCtor = new (opts: Record<string, unknown>) => {
  open: () => void;
  on: (event: string, handler: (resp: { error?: { description?: string } }) => void) => void;
};

interface PayConfigResponse {
  ok?: boolean;
  config?: {
    checkoutReady?: boolean;
    razorpay?: {
      configured?: boolean;
      keyId?: string | null;
      missingEnvVars?: string[];
    };
  };
}

function loadCheckoutScript(): Promise<CheckoutGatewayCtor> {
  const w = window as unknown as { Razorpay?: CheckoutGatewayCtor };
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
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [liveConfigured, setLiveConfigured] = useState<boolean | null>(null);
  const [missingEnvVars, setMissingEnvVars] = useState<string[]>([]);
  const [checkingConfig, setCheckingConfig] = useState(false);
  const refresh = useRefreshAll();

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCheckingConfig(true);
    void fetch("/api/pay/order?config=1", {
      credentials: "include",
      cache: "no-store",
    })
      .then((res) => (res.ok ? (res.json() as Promise<PayConfigResponse>) : null))
      .then((json) => {
        if (!active || !json?.ok || !json.config) return;
        const ready = Boolean(json.config.checkoutReady || json.config.razorpay?.configured);
        setLiveConfigured(ready);
        setMissingEnvVars(
          Array.isArray(json.config.razorpay?.missingEnvVars)
            ? json.config.razorpay.missingEnvVars
            : [],
        );
      })
      .catch(() => {
        // Keep prop fallback when live config probe is unreachable
      })
      .finally(() => {
        if (active) setCheckingConfig(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const pay = useMutation({
    mutationFn: async () => {
      try {
        const orderRes = await fetch("/api/pay/order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            method: "razorpay",
            service: "wallet",
            planId: `coins-${amount}`,
            planName: `${amount.toLocaleString("en-IN")} SparrowCoins`,
            amountInr: amount,
          }),
        });
        const orderJson = (await orderRes.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          order?: {
            orderId: string;
            amountInr: number;
            razorpayOrderId?: string;
            razorpayKeyId?: string;
          };
        } | null;
        if (!orderRes.ok || !orderJson?.ok || !orderJson.order?.razorpayOrderId || !orderJson.order?.razorpayKeyId) {
          throw new Error(orderJson?.error || "Unable to initialize online checkout.");
        }
        const order = orderJson.order;
        const CheckoutCtor = await loadCheckoutScript();
        return await new Promise<number>((resolve, reject) => {
          const checkout = new CheckoutCtor({
            key: order.razorpayKeyId,
            amount: Math.round(order.amountInr * 100),
            currency: "INR",
            name: "SparrowX",
            description: `${amount} SparrowCoins`,
            order_id: order.razorpayOrderId,
            theme: { color: "#000000" },
            handler: (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
              void fetch("/api/pay/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({
                  orderId: order.orderId,
                  razorpayOrderId: resp.razorpay_order_id,
                  razorpayPaymentId: resp.razorpay_payment_id,
                  razorpaySignature: resp.razorpay_signature,
                }),
              })
                .then(async (verifyRes) => {
                  const verifyJson = (await verifyRes.json().catch(() => null)) as {
                    ok?: boolean;
                    verified?: boolean;
                    error?: string;
                    message?: string;
                  } | null;
                  if (!verifyRes.ok || !verifyJson?.ok || !verifyJson?.verified) {
                    throw new Error(verifyJson?.error || verifyJson?.message || "Payment verification failed.");
                  }
                  resolve(amount);
                })
                .catch(reject)
                .finally(() => setCheckoutOpen(false));
            },
            modal: {
              ondismiss: () => {
                setCheckoutOpen(false);
                reject(new Error("Payment cancelled"));
              },
            },
          });
          checkout.on("payment.failed", (resp) => {
            setCheckoutOpen(false);
            reject(new Error(resp.error?.description || "Payment failed. Please try again."));
          });
          setCheckoutOpen(true);
          checkout.open();
        });
      } catch (err) {
        setCheckoutOpen(false);
        throw err;
      }
    },
    onSuccess: async (credited) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sparrowx:wallet-updated"));
      }
      await refresh();
      toast.success(`${credited.toLocaleString("en-IN")} SparrowCoins added`, {
        description: "Your SparrowX wallet balance has been updated.",
      });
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

  const checkoutEnabled = demo || (liveConfigured !== null ? liveConfigured : razorpay);
  const payDisabled = !checkoutEnabled;

  return (
    <Dialog open={open && !checkoutOpen} onOpenChange={onOpenChange}>
      <DialogContent className="theme-dashboard surface-3d w-[calc(100vw-1.5rem)] max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl sm:rounded-3xl border border-white/[0.08] bg-[#050505] p-4 sm:p-6 text-white shadow-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 font-display text-white">
            <SparrowxCoinIcon className="size-6 shrink-0" size={24} lowPriority /> Top Up SparrowCoins
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            1 Coin = ₹1. Coins never expire and pay for any SparrowX plan.
          </DialogDescription>
        </DialogHeader>
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0A0A0A] flex items-center gap-3 p-2.5 sm:p-3">
          <picture className="shrink-0">
            <source type="image/webp" srcSet="/images/sparrowx-coins-stack.webp" />
            <img
              src="/images/sparrowx-coins-stack.jpg"
              alt="SparrowX Coins bundle"
              width={112}
              height={87}
              fetchPriority="low"
              decoding="async"
              className="h-14 w-16 sm:h-16 sm:w-20 rounded-xl object-cover border border-white/[0.08]"
            />
          </picture>
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-white">SparrowX Wallet</p>
            <p className="text-[11px] text-zinc-400 leading-snug">
              Instant UPI / Card top-up. Spend SparrowCoins on game servers, renewals, and upgrades.
            </p>
          </div>
        </div>
        <Tabs defaultValue="upi">
          <TabsList className="grid h-auto min-h-[44px] w-full grid-cols-2 border border-white/[0.08] bg-[#0A0A0A] p-1">
            <TabsTrigger value="upi" className="min-h-[36px] text-xs sm:text-sm data-[state=active]:bg-white/10 data-[state=active]:text-white">
              <Smartphone className="mr-1.5 size-4 shrink-0" /> Pay (UPI / Card)
            </TabsTrigger>
            <TabsTrigger value="promo" className="min-h-[36px] text-xs sm:text-sm data-[state=active]:bg-white/10 data-[state=active]:text-white">
              <Gift className="mr-1.5 size-4 shrink-0" /> Promo code
            </TabsTrigger>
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
                    amount === p
                      ? "border-white/30 bg-white/10 text-white"
                      : "border-white/[0.08] bg-[#0A0A0A] text-zinc-400 hover:border-white/20 hover:text-white",
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="amount" className="text-xs text-zinc-400">Custom amount (₹10 – ₹50,000)</label>
              <Input
                id="amount"
                type="number"
                min={10}
                max={50000}
                value={amount}
                onChange={(e) => setAmount(Math.floor(Number(e.target.value) || 0))}
                className="mt-1 h-11 border-white/[0.08] bg-[#0A0A0A] font-mono text-white"
              />
            </div>
            <Button
              variant="ivory"
              size="xl"
              className="w-full min-h-[44px] font-semibold"
              disabled={pay.isPending || payDisabled || amount < 10 || amount > 50000}
              onClick={() => pay.mutate()}
            >
              {pay.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Pay ₹{amount.toLocaleString("en-IN")}
            </Button>
            {payDisabled && !checkingConfig ? (
              <div
                role="status"
                className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-xs text-zinc-300 leading-relaxed"
              >
                {missingEnvVars.length > 0 ? (
                  <>
                    Online checkout requires server configuration (
                    <span className="font-mono text-white">{missingEnvVars.join(", ")}</span>
                    ). Contact{" "}
                  </>
                ) : (
                  <>Online checkout is not configured on this server yet. Contact </>
                )}
                <a
                  href="mailto:support@sparrowx.net"
                  className="text-white underline underline-offset-2"
                >
                  support@sparrowx.net
                </a>{" "}
                or use WhatsApp Support / a promo code below.
              </div>
            ) : checkingConfig && payDisabled ? (
              <p className="text-center text-[11px] text-zinc-400">
                Checking online checkout availability…
              </p>
            ) : (
              <p className="text-center text-[11px] text-zinc-400">
                Instant Pay · UPI, cards, netbanking &amp; wallets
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
            <Input
              placeholder="Enter promo code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className="h-11 border-white/[0.08] bg-[#0A0A0A] font-mono uppercase text-white"
            />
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
