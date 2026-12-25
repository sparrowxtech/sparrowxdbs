import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { WhatsAppLogo } from "@/components/WhatsAppPlansToaster";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { SparrowxMascotAvatar } from "@/components/SparrowxMascot";
import { invalidateEntitlementsCache } from "@/components/support/ServiceDemoGate";

export type CheckoutPayMethod =
  | "razorpay"
  | "sparrowx_coins"
  | "upi"
  | "binance_usdt_trc20"
  | "binance_usdt_bep20";

export interface UpiCheckoutOrder {
  orderId: string;
  method?: CheckoutPayMethod;
  service: "infra" | "game" | "db" | "shield" | "netsec" | "wallet" | "drop" | "deploy" | "gateway";
  planId: string;
  planName: string;
  amountInr: number;
  exactAmountInr?: string;
  exactAmount?: string;
  currency?: "INR" | "USDT" | "COINS";
  upiId?: string;
  merchantName?: string;
  upiUri?: string;
  network?: "TRC20" | "BEP20";
  depositAddress?: string;
  razorpayOrderId?: string;
  razorpayKeyId?: string;
  status: "PENDING" | "PAID" | "EXPIRED";
  utr?: string;
  verifiedRef?: string;
  confirmedVia?: string;
  provisionedServer?: {
    id: string;
    name: string;
    ipv4: string;
    hostname: string;
  };
}

interface UpiAutoPayModalProps {
  open: boolean;
  onClose: () => void;
  service: UpiCheckoutOrder["service"];
  planId: string;
  planName: string;
  amountInr: number;
  customerEmail: string;
  metadata?:
    | {
        category?: "bare-metal" | "dedicated" | "vds" | "vps";
        hostname?: string;
        region?: string;
        os?: string;
        osId?: string;
        sshPublicKey?: string;
        cpuCores?: number;
        ramTotalGb?: number;
        diskTotalGb?: number;
        bandwidthQuotaTb?: number;
        billingCycle?: "monthly" | "quarterly" | "semiannual" | "annual";
        extraIpv4?: number;
        enableNightlyBackup?: boolean;
        enableWireguardMesh?: boolean;
        invoiceId?: string;
      }
    | undefined;
  onPaymentConfirmed?: (order: UpiCheckoutOrder) => void;
}

/**
 * Deterministic crisp vector QR-style matrix visual for offline preview + real UPI QR image via standard QR SVG encoder.
 */
function buildQrMatrix(text: string, size = 25): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  const placeFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (grid[r0 + r]) grid[r0 + r]![c0 + c] = border || inner;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder =
        (r < 8 && c < 8) ||
        (r < 8 && c >= size - 8) ||
        (r >= size - 8 && c < 8);
      if (inFinder) continue;
      const charCode = text.charCodeAt((r * size + c) % text.length) || 31;
      hash ^= charCode + r * 17 + c * 31;
      hash = Math.imul(hash, 16777619);
      grid[r]![c] = ((hash >>> 12) & 1) === 1;
    }
  }
  return grid;
}

type RazorpayCheckoutInstance = {
  open: () => void;
  on: (event: string, handler: (resp: { error?: { description?: string } }) => void) => void;
};
type RazorpayCheckoutCtor = new (opts: Record<string, unknown>) => RazorpayCheckoutInstance;

function loadRazorpayCheckout(): Promise<RazorpayCheckoutCtor> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Checkout is only available in the browser."));
  }
  const w = window as unknown as { Razorpay?: RazorpayCheckoutCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () =>
        w.Razorpay ? resolve(w.Razorpay) : reject(new Error("Razorpay failed to load")),
      );
      existing.addEventListener("error", () => reject(new Error("Razorpay failed to load")));
      return;
    }
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () =>
      w.Razorpay ? resolve(w.Razorpay) : reject(new Error("Razorpay failed to load"));
    s.onerror = () => reject(new Error("Razorpay failed to load"));
    document.body.appendChild(s);
  });
}

export function UpiAutoPayModal({
  open,
  onClose,
  service,
  planId,
  planName,
  amountInr,
  customerEmail,
  metadata,
  onPaymentConfirmed,
}: UpiAutoPayModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [payMethod, setPayMethod] = useState<CheckoutPayMethod>("razorpay");
  const [order, setOrder] = useState<UpiCheckoutOrder | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [utrInput, setUtrInput] = useState("");
  const [verifyingUtr, setVerifyingUtr] = useState(false);
  const [openingRazorpay, setOpeningRazorpay] = useState(false);
  const [copiedField, setCopiedField] = useState<string>("");
  const [walletAuth, setWalletAuth] = useState<boolean>(false);
  const [walletCoins, setWalletCoins] = useState<number>(0);
  const [payingCoins, setPayingCoins] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    if (service === "wallet" && payMethod === "sparrowx_coins") {
      setPayMethod("razorpay");
    }
    let mounted = true;
    void fetch("/api/pay/wallet", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((json: { ok?: boolean; authenticated?: boolean; coins?: number }) => {
        if (!mounted || !json.ok) return;
        setWalletAuth(Boolean(json.authenticated));
        setWalletCoins(typeof json.coins === "number" ? json.coins : 0);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [open, service, payMethod]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCreating(true);
    setError("");
    setUtrInput("");
    setOrder(null);

    void fetch("/api/pay/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        method: payMethod,
        service,
        planId,
        planName,
        amountInr,
        customerEmail,
        metadata,
      }),
    })
      .then((res) => res.json())
      .then((json: { ok?: boolean; order?: UpiCheckoutOrder; error?: string }) => {
        if (!active) return;
        if (json.ok && json.order) {
          setOrder({
            ...json.order,
            exactAmountInr: json.order.exactAmountInr || json.order.exactAmount || `${amountInr}.00`,
          });
        } else {
          setError(json.error || "Unable to initialize SparrowX Pay order.");
        }
      })
      .catch(() => {
        if (active) setError("Could not reach SparrowX Pay backend endpoint.");
      })
      .finally(() => {
        if (active) setCreating(false);
      });

    return () => {
      active = false;
    };
    // Stabilize metadata via JSON value so inline object literals never loop order creation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payMethod, service, planId, planName, amountInr, customerEmail, JSON.stringify(metadata ?? null)]);

  // Automatic 4s server-side status polling (UPI bank ledger + Binance Spot Read-Only API)
  useEffect(() => {
    if (!open || !order || order.status !== "PENDING" || order.currency === "COINS") return;
    const timer = window.setInterval(() => {
      void fetch(`/api/pay/order?orderId=${encodeURIComponent(order.orderId)}`, {
        credentials: "include",
        cache: "no-store",
      })
        .then((r) => r.json())
        .then((json: { ok?: boolean; order?: UpiCheckoutOrder }) => {
          if (json.ok && json.order && json.order.status === "PAID") {
            const resolvedUtr = json.order.utr || json.order.verifiedRef;
            const normalized: UpiCheckoutOrder = {
              ...json.order,
              exactAmountInr: json.order.exactAmountInr || json.order.exactAmount || `${amountInr}.00`,
              ...(resolvedUtr ? { utr: resolvedUtr } : {}),
            };
            setOrder(normalized);
            invalidateEntitlementsCache();
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("sparrowx:wallet-updated"));
            }
            onPaymentConfirmed?.(normalized);
          }
        })
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, order, amountInr, onPaymentConfirmed]);

  const handlePayWithCoins = async () => {
    if (!order || payingCoins) return;
    setPayingCoins(true);
    setError("");
    try {
      const res = await fetch("/api/pay/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderId: order.orderId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        balance?: number;
        error?: string;
        order?: UpiCheckoutOrder;
      };
      if (res.ok && json.ok && json.order) {
        if (typeof json.balance === "number") setWalletCoins(json.balance);
        const resolvedRef = json.order.utr || json.order.verifiedRef || "SPARROWX-COINS";
        const normalized: UpiCheckoutOrder = {
          ...json.order,
          exactAmountInr: `${json.order.amountInr}`,
          utr: resolvedRef,
        };
        setOrder(normalized);
        invalidateEntitlementsCache();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("sparrowx:wallet-updated"));
        }
        onPaymentConfirmed?.(normalized);
      } else {
        if (typeof json.balance === "number") setWalletCoins(json.balance);
        setError(json.error || "Unable to complete SparrowX Coins checkout.");
      }
    } catch {
      setError("Network error processing SparrowX Coins payment.");
    } finally {
      setPayingCoins(false);
    }
  };

  const qrPayload = order?.upiUri || order?.depositAddress || "";
  const qrMatrix = useMemo(
    () => (qrPayload ? buildQrMatrix(qrPayload, 25) : []),
    [qrPayload],
  );

  const handleCopy = (val: string, field: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(val);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(""), 1800);
    }
  };

  const handleVerifyUtr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setVerifyingUtr(true);
    setError("");
    try {
      const res = await fetch("/api/pay/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderId: order.orderId, utr: utrInput }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        verified?: boolean;
        message?: string;
        error?: string;
        order?: UpiCheckoutOrder;
      };
      if (json.ok && json.verified && json.order) {
        const resolvedUtr = json.order.utr || json.order.verifiedRef;
        const normalized: UpiCheckoutOrder = {
          ...json.order,
          exactAmountInr: json.order.exactAmountInr || json.order.exactAmount || `${amountInr}.00`,
          ...(resolvedUtr ? { utr: resolvedUtr } : {}),
        };
        setOrder(normalized);
        invalidateEntitlementsCache();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("sparrowx:wallet-updated"));
        }
        onPaymentConfirmed?.(normalized);
      } else {
        setError(json.message || json.error || "Not confirmed in bank/Binance ledger yet.");
      }
    } catch {
      setError("Network error verifying payment reference.");
    } finally {
      setVerifyingUtr(false);
    }
  };

  const handleOpenRazorpay = async () => {
    if (!order || openingRazorpay) return;
    if (!order.razorpayOrderId || !order.razorpayKeyId) {
      setError("Razorpay order is not ready yet. Please reopen checkout.");
      return;
    }
    setOpeningRazorpay(true);
    setError("");
    try {
      const Razorpay = await loadRazorpayCheckout();
      const rz = new Razorpay({
        key: order.razorpayKeyId,
        amount: Math.round(order.amountInr * 100),
        currency: "INR",
        name: "SparrowX Technologies",
        description: order.planName,
        order_id: order.razorpayOrderId,
        prefill: customerEmail ? { email: customerEmail } : undefined,
        theme: { color: "#000000" },
        handler: (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          setVerifyingUtr(true);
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
            .then((r) => r.json())
            .then(
              (json: {
                ok?: boolean;
                verified?: boolean;
                message?: string;
                error?: string;
                order?: UpiCheckoutOrder;
              }) => {
                if (json.ok && json.verified && json.order) {
                  const normalized: UpiCheckoutOrder = {
                    ...json.order,
                    exactAmountInr: json.order.exactAmountInr || json.order.exactAmount || `${amountInr}.00`,
                    utr: resp.razorpay_payment_id,
                  };
                  setOrder(normalized);
                  invalidateEntitlementsCache();
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("sparrowx:wallet-updated"));
                  }
                  onPaymentConfirmed?.(normalized);
                } else {
                  setError(json.message || json.error || "Payment verification failed.");
                }
              },
            )
            .catch(() => setError("Network error verifying Razorpay payment."))
            .finally(() => {
              setVerifyingUtr(false);
              setOpeningRazorpay(false);
            });
        },
        modal: {
          ondismiss: () => {
            setOpeningRazorpay(false);
          },
        },
      });
      rz.on("payment.failed", (resp) => {
        setError(resp.error?.description || "Payment failed. Please try again.");
        setOpeningRazorpay(false);
      });
      rz.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load Razorpay checkout.");
      setOpeningRazorpay(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      className="spx-native-dialog m-auto w-[min(640px,calc(100vw-1.5rem))] max-h-[92dvh] rounded-2xl border border-white/12 bg-[#000000] p-0 text-[#F4F6FA] shadow-[0_32px_90px_rgba(0,0,0,0.95)] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-4 border-b border-white/10 bg-[#080808] px-6 py-5">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="size-11 rounded-xl bg-white/[0.06] border border-white/15 grid place-items-center shrink-0">
            <SparrowxCoinIcon className="size-7" size={28} lowPriority />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-white tracking-tight truncate">
              SparrowX Checkout
            </h2>
            <p className="text-xs text-zinc-400 truncate">
              Secured by Razorpay · UPI, Cards, NetBanking &amp; Wallets
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close SparrowX checkout"
          className="size-9 rounded-xl border border-white/12 bg-[#000000] hover:bg-white/10 grid place-items-center text-zinc-300 hover:text-white cursor-pointer shrink-0 transition-colors"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="overflow-y-auto overflow-x-hidden max-h-[calc(92dvh-82px)] p-5 sm:p-7 space-y-6">
        {/* Payment Method Selector Tabs */}
        {service !== "wallet" && (
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#080808] p-1.5">
            {(
              [
                { id: "razorpay", label: "Razorpay (UPI / Card)" },
                {
                  id: "sparrowx_coins",
                  label:
                    walletAuth && walletCoins >= amountInr
                      ? `SparrowX Coins (${walletCoins.toLocaleString("en-IN")})`
                      : "SparrowX Coins",
                },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setPayMethod(m.id)}
                className={`min-h-[42px] rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  payMethod === m.id
                    ? "bg-white text-black shadow-sm"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                }`}
              >
                {m.id === "sparrowx_coins" && <SparrowxCoinIcon className="size-4" size={16} lowPriority />}
                <span className="truncate">{m.label}</span>
              </button>
            ))}
          </div>
        )}

        {service === "wallet" && (
          <div className="rounded-xl border border-[#9EB2FF]/25 bg-[#8B9CFF]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-2 text-[#E0E7FF] font-semibold">
              <SparrowxCoinIcon className="size-4" size={16} lowPriority />
              <span>
                You receive{" "}
                <strong className="text-white font-mono">
                  {Math.round(amountInr).toLocaleString("en-IN")} SparrowX Coins
                </strong>
                {amountInr >= 10000
                  ? " + 1,500 Bonus Coins!"
                  : amountInr >= 3000
                    ? " + 300 Bonus Coins!"
                    : amountInr >= 1500
                      ? " + 100 Bonus Coins!"
                      : " (1 Coin = ₹1 INR)"}
              </span>
            </span>
            <span className="font-mono text-[11px] text-emerald-300">Accepted Across All 12 Services</span>
          </div>
        )}
        {creating && (
          <div className="py-12 flex flex-col items-center gap-3 text-sm text-zinc-300">
            <Loader2 className="size-6 animate-spin text-white" aria-hidden="true" />
            <span>Preparing Razorpay checkout...</span>
          </div>
        )}

        {!creating && order && order.status === "PAID" && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-5 space-y-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="size-7 text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-base font-bold text-white">
                  {order.currency === "COINS"
                    ? "Paid Instantly with SparrowX Coins"
                    : order.currency === "USDT"
                      ? "Transfer Confirmed"
                      : "Payment Confirmed"}
                </div>
                <div className="text-xs text-emerald-200/80 tabular-nums">
                  Order {order.orderId} · Ref {order.utr} ·{" "}
                  {order.currency === "COINS"
                    ? `${order.amountInr.toLocaleString("en-IN")} SparrowX Coins (₹${order.amountInr.toLocaleString("en-IN")})`
                    : `₹${order.exactAmountInr}`}
                </div>
              </div>
            </div>

            {order.provisionedServer && (
              <div className="rounded-lg border border-white/12 bg-[#070A10] p-4 space-y-1.5 text-xs">
                <div className="font-semibold text-white">
                  SparrowX Infra Instance Provisioned
                </div>
                <div className="text-zinc-300">
                  Server: <span className="text-white font-medium">{order.provisionedServer.name}</span>
                </div>
                <div className="text-zinc-300 tabular-nums">
                  IPv4: <span className="text-sky-400 font-semibold">{order.provisionedServer.ipv4}</span> · SSH:{" "}
                  <code className="text-emerald-300">ssh root@{order.provisionedServer.ipv4}</code>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href={
                  service === "infra"
                    ? "/infra/dashboard"
                    : service === "game"
                      ? "/game/dashboard"
                      : service === "deploy"
                        ? "/deploy"
                        : service === "db"
                          ? "/db"
                          : service === "shield"
                            ? "/shield"
                            : service === "drop"
                              ? "/drop"
                              : "/"
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 py-2 text-sm font-semibold text-black"
              >
                <span>Open Service Dashboard</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-zinc-200 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {!creating && order && order.status === "PENDING" && order.currency === "COINS" && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#9EB2FF]/30 bg-gradient-to-br from-[#080B16] via-[#0B1022] to-[#060811] p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div className="flex items-center gap-3.5">
                  <SparrowxMascotAvatar size="lg" showOnlineDot />
                  <div>
                    <div className="text-xs font-mono uppercase tracking-wider text-[#A5B4FC]">
                      SparrowX Coins Instant Checkout · 1 Coin = ₹1.00
                    </div>
                    <div className="text-base sm:text-lg font-bold text-white">{order.planName}</div>
                    <div className="text-xs text-zinc-400">
                      Order Ref <span className="font-mono text-sky-400">{order.orderId}</span> · Zero UTR wait, instant provisioning
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-[#A5B4FC]/30 bg-[#05070E] px-4 py-2.5 text-right tabular-nums">
                  <div className="text-[10px] font-mono uppercase text-zinc-400">Order Cost</div>
                  <div className="text-xl font-extrabold text-white inline-flex items-center gap-1.5">
                    <SparrowxCoinIcon className="size-5" size={20} lowPriority />
                    <span>{order.amountInr.toLocaleString("en-IN")} Coins</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                <div className="rounded-xl border border-white/10 bg-[#05070C] p-3.5 space-y-1">
                  <div className="text-zinc-400">Your Wallet Balance</div>
                  <div className="text-base font-bold text-white flex items-center gap-1.5">
                    <SparrowxCoinIcon className="size-4" size={16} lowPriority />
                    <span>{walletAuth ? `${walletCoins.toLocaleString("en-IN")} Coins` : "Sign in required"}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#05070C] p-3.5 space-y-1">
                  <div className="text-zinc-400">Required (1:1 INR)</div>
                  <div className="text-base font-bold text-[#C7D2FE]">
                    {order.amountInr.toLocaleString("en-IN")} Coins (₹{order.amountInr.toLocaleString("en-IN")})
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#05070C] p-3.5 space-y-1">
                  <div className="text-zinc-400">
                    {walletAuth && walletCoins >= order.amountInr ? "Remaining After Pay" : "Shortfall"}
                  </div>
                  <div
                    className={`text-base font-bold ${
                      walletAuth && walletCoins >= order.amountInr ? "text-emerald-400" : "text-amber-300"
                    }`}
                  >
                    {!walletAuth
                      ? "—"
                      : walletCoins >= order.amountInr
                        ? `${(walletCoins - order.amountInr).toLocaleString("en-IN")} Coins`
                        : `Need ${(order.amountInr - walletCoins).toLocaleString("en-IN")} more`}
                  </div>
                </div>
              </div>

              {!walletAuth ? (
                <a
                  href={`/login?next=${encodeURIComponent(
                    typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/",
                  )}`}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 px-5 py-3 text-sm font-bold text-black transition-colors"
                >
                  <span>Sign In to Pay with SparrowX Coins</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </a>
              ) : walletCoins >= order.amountInr ? (
                <button
                  type="button"
                  disabled={payingCoins}
                  onClick={() => void handlePayWithCoins()}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#E0E7FF] via-[#C7D2FE] to-[#93C5FD] hover:from-white hover:to-[#BFDBFE] disabled:opacity-60 px-5 py-3 text-sm font-extrabold text-[#05060A] shadow-[0_10px_30px_rgba(147,168,255,0.28)] cursor-pointer transition-all"
                >
                  {payingCoins ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <SparrowxCoinIcon className="size-5" size={20} lowPriority />
                  )}
                  <span>
                    {payingCoins
                      ? "Debiting Coins & Activating Service…"
                      : `Pay ${order.amountInr.toLocaleString("en-IN")} SparrowX Coins & Deploy Instantly`}
                  </span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPayMethod("razorpay")}
                    className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2.5 text-sm font-bold text-black cursor-pointer transition-colors"
                  >
                    <span>Pay ₹{order.amountInr.toLocaleString("en-IN")} with Razorpay</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
            <PurchasePolicyNotice compact />
          </div>
        )}

        {!creating && order && order.status === "PENDING" && order.currency !== "COINS" && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-white/10 bg-[#080808] p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div className="min-w-0">
                  <div className="text-base sm:text-lg font-semibold text-white truncate">
                    {order.planName}
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5 font-mono">
                    Order {order.orderId}
                  </div>
                </div>
                <div className="text-left sm:text-right tabular-nums">
                  <div className="text-xs text-zinc-400">Total due</div>
                  <div className="text-2xl font-bold text-white font-mono">
                    ₹{order.amountInr.toLocaleString("en-IN")}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={openingRazorpay || verifyingUtr}
                onClick={() => void handleOpenRazorpay()}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-60 px-5 py-3 text-sm font-bold text-black cursor-pointer transition-colors"
              >
                {openingRazorpay || verifyingUtr ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-4" aria-hidden="true" />
                )}
                <span>
                  {verifyingUtr
                    ? "Verifying payment..."
                    : openingRazorpay
                      ? "Opening Razorpay..."
                      : `Pay ₹${order.amountInr.toLocaleString("en-IN")} with Razorpay`}
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>

              <p className="text-xs text-zinc-400 text-center">
                UPI, Credit &amp; Debit Cards, NetBanking, and Wallets — verified automatically by Razorpay.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <a
                  href={DISCORD_SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#000000] hover:bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors"
                >
                  <DiscordLogo className="size-4 text-[#8B95FF] shrink-0" />
                  <span className="truncate">Discord Support</span>
                </a>
                <a
                  href={buildWhatsAppSupportUrl(
                    `Hi SparrowX, I need help paying for ${order.planName} (₹${order.amountInr}, Order: ${order.orderId}, Email: ${customerEmail}).`,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#000000] hover:bg-emerald-500/10 hover:border-emerald-500/35 px-3 py-2 text-xs font-medium text-zinc-200 hover:text-emerald-300 transition-colors"
                >
                  <WhatsAppLogo className="size-4 text-[#25D366] shrink-0" />
                  <span className="truncate">WhatsApp {WHATSAPP_SUPPORT_DISPLAY}</span>
                </a>
              </div>
            </div>

            <PurchasePolicyNotice compact />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
          >
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
