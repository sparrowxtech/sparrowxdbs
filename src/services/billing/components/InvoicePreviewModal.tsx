import React from "react";
import { Check, Coins, Copy, CreditCard, Download, LifeBuoy, Printer, Tag, X } from "lucide-react";
import type { PaymenterInvoice } from "@/services/billing/server/paymenter-engine.server";

export interface InvoicePreviewModalProps {
  invoice: PaymenterInvoice | null;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  busy?: boolean;
  copied?: boolean;
  onClose: () => void;
  onPrintPdf: (inv: PaymenterInvoice) => void;
  onDownloadHtml: (inv: PaymenterInvoice) => void;
  onCopySummary: (inv: PaymenterInvoice) => void;
  onOpenTicket: (inv: PaymenterInvoice) => void;
  onPayWithCoins?: (inv: PaymenterInvoice) => void;
  onPayNow?: (inv: PaymenterInvoice) => void;
}

function formatDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function statusPillClass(status: string): string {
  switch (status.toLowerCase()) {
    case "paid":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    case "overdue":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "unpaid":
    case "pending":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    case "refunded":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    default:
      return "border-white/15 bg-white/[0.06] text-zinc-300";
  }
}

export function InvoicePreviewModal({
  invoice,
  dialogRef,
  busy = false,
  copied = false,
  onClose,
  onPrintPdf,
  onDownloadHtml,
  onCopySummary,
  onOpenTicket,
  onPayWithCoins,
  onPayNow,
}: InvoicePreviewModalProps) {
  const isPayable = invoice ? invoice.status === "unpaid" || invoice.status === "overdue" : false;
  const items =
    invoice && invoice.items && invoice.items.length > 0
      ? invoice.items
      : invoice
        ? [
            {
              id: `${invoice.id}-fallback`,
              invoiceId: invoice.id,
              description: `SparrowX Cloud Service — ${invoice.invoiceNumber}`,
              quantity: 1,
              unitPriceInr: invoice.subtotalInr,
              totalInr: invoice.totalInr,
            },
          ]
        : [];

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label="Invoice Preview"
      className="m-auto w-[min(820px,calc(100vw-1.5rem))] max-h-[92vh] overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#050505] p-0 text-white backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      {/* Top Sticky Action Bar — strictly 0 <h1> and exactly 1 <h2> */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0A0A0A]/95 px-5 py-3.5 backdrop-blur-md">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
            Invoice Preview
          </p>
          <h2 className="font-mono text-sm font-bold text-white truncate">
            {invoice ? invoice.invoiceNumber : "Invoice Preview"}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {invoice && (
            <>
              <button
                type="button"
                onClick={() => onPrintPdf(invoice)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <Printer className="size-3.5" aria-hidden="true" />
                <span>Print / PDF</span>
              </button>
              <button
                type="button"
                onClick={() => onDownloadHtml(invoice)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-200 transition-colors cursor-pointer"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Download HTML</span>
              </button>
              <button
                type="button"
                onClick={() => onCopySummary(invoice)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-200 transition-colors cursor-pointer"
              >
                {copied ? (
                  <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenTicket(invoice)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-200 transition-colors cursor-pointer"
              >
                <LifeBuoy className="size-3.5" aria-hidden="true" />
                <span>Ticket</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice preview"
            className="grid size-8 place-items-center rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Accent hairline */}
      <div
        aria-hidden="true"
        className="h-[3px] w-full bg-gradient-to-r from-[#5B87FF] via-sky-400 to-[#5B87FF]/15"
      />

      {invoice ? (
        <div className="p-5 sm:p-8 space-y-6">
          {/* Brand Header */}
          <div className="flex flex-wrap items-start justify-between gap-5 border-b border-white/[0.08] pb-6">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX"
                width={36}
                height={36}
                className="h-9 w-auto object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="text-base sm:text-lg font-bold tracking-tight text-white">
                  SparrowX Technologies
                </div>
                <p className="text-xs text-zinc-400">
                  sparrowx.net · support@sparrowx.net · Mumbai, India
                </p>
              </div>
            </div>

            <div className="sm:text-right space-y-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500">
                Invoice
              </p>
              <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums">
                {invoice.invoiceNumber}
              </div>
              <span
                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${statusPillClass(invoice.status)}`}
              >
                {invoice.status}
              </span>
            </div>
          </div>

          {/* 3-Column Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Billed To
              </p>
              <p className="text-xs font-semibold text-white">SparrowX Client</p>
              <p className="text-xs text-zinc-400 break-all">{invoice.userEmail}</p>
              <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
                UID #{invoice.userUid || "—"}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-1.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Invoice Dates
              </p>
              <div className="text-xs text-zinc-400">
                Issued: <span className="font-medium text-white">{formatDate(invoice.createdAt)}</span>
              </div>
              <div className="text-xs text-zinc-400">
                Due: <span className="font-medium text-white">{formatDate(invoice.dueDate)}</span>
              </div>
              {invoice.paidAt ? (
                <div className="text-xs text-zinc-400">
                  Paid: <span className="font-medium text-emerald-300">{formatDate(invoice.paidAt)}</span>
                </div>
              ) : (
                <div className="text-xs text-zinc-400">
                  Status:{" "}
                  <span className="font-semibold uppercase text-amber-300">
                    {invoice.status}
                  </span>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Payment &amp; Reference
              </p>
              <p className="text-xs font-semibold text-white">
                {invoice.paymentGateway || (invoice.status === "paid" ? "SparrowX Pay" : "Pending")}
              </p>
              <p className="font-mono text-[11px] text-zinc-400 break-all">
                Ref: {invoice.paymentRef || invoice.orderId || invoice.id}
              </p>
              <p className="font-mono text-[11px] text-zinc-500 break-all">
                {invoice.serviceId || "Account Billing"}
              </p>
            </div>
          </div>

          {/* Itemized Line Items */}
          <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-[#070709] font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                  <tr>
                    <th className="w-10 px-4 py-3">#</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="w-16 px-4 py-3 text-right">Qty</th>
                    <th className="w-28 px-4 py-3 text-right">Unit Price</th>
                    <th className="w-28 px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {items.map((item, idx) => (
                    <tr key={item.id}>
                      <td className="px-4 py-3.5 font-mono text-zinc-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-white break-words">
                          {item.description || "SparrowX Service"}
                        </div>
                        {item.serviceId && (
                          <div className="mt-0.5 font-mono text-[11px] text-zinc-500 break-all">
                            Service ID: {item.serviceId}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-zinc-300 tabular-nums">
                        {item.quantity}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-zinc-300 tabular-nums">
                        ₹{item.unitPriceInr.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-semibold text-white tabular-nums">
                        ₹{item.totalInr.toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Totals Block */}
          <div className="flex justify-end">
            <div className="w-full max-w-xs rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between text-zinc-400">
                <span>Subtotal</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  ₹{invoice.subtotalInr.toLocaleString("en-IN")}
                </span>
              </div>
              {invoice.discountInr > 0 && (
                <div className="flex items-center justify-between text-emerald-300">
                  <span className="inline-flex items-center gap-1">
                    <Tag className="size-3" aria-hidden="true" />
                    <span>{invoice.couponCode || "Discount"}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    −₹{invoice.discountInr.toLocaleString("en-IN")}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between text-zinc-400">
                <span>Tax</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  ₹{invoice.taxInr.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex items-baseline justify-between border-t border-white/[0.1] pt-3">
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  {invoice.status === "paid" ? "Total Paid" : "Amount Due"}
                </span>
                <div className="text-right">
                  <div className="font-mono text-xl font-bold text-white tabular-nums">
                    ₹{invoice.totalInr.toLocaleString("en-IN")}
                  </div>
                  <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
                    {invoice.totalInr.toLocaleString("en-IN")} SparrowX Coins
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Payable CTA Bar */}
          {isPayable && (onPayWithCoins || onPayNow) && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3.5">
              <div className="text-xs text-amber-100">
                <span className="font-semibold">Payment required.</span> Settle this invoice instantly with SparrowX Coins or UPI / Crypto.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onPayWithCoins && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPayWithCoins(invoice)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-black transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Coins className="size-3.5" aria-hidden="true" />
                    <span>Pay with Coins</span>
                  </button>
                )}
                {onPayNow && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPayNow(invoice)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <CreditCard className="size-3.5" aria-hidden="true" />
                    <span>Pay Now (UPI / Crypto)</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Verification Footer */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#070709] px-4 py-3.5 text-[11px] text-zinc-400">
            <div className="space-y-1 min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Cryptographic Verification
              </p>
              <p className="font-mono text-zinc-200 break-all">
                Ref: {invoice.paymentRef || invoice.id}
              </p>
              <p className="font-mono text-zinc-500 break-all">Invoice ID: {invoice.id}</p>
            </div>
            <div className="sm:text-right shrink-0">
              <p>
                Questions? Contact{" "}
                <span className="font-medium text-white">support@sparrowx.net</span>
              </p>
              <p className="text-zinc-500 mt-0.5">Official digital invoice · SparrowX</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-8 text-center text-xs text-zinc-400">
          Select an invoice to preview details.
        </div>
      )}
    </dialog>
  );
}
