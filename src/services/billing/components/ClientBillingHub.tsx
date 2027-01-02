import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileText,
  LifeBuoy,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Tag,
  X,
  AlertTriangle,
} from "lucide-react";
import { downloadPaymenterInvoiceHtml, printPaymenterInvoice } from "@/services/billing/lib/invoice-template";
import { InvoicePreviewModal } from "@/services/billing/components/InvoicePreviewModal";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { UpiAutoPayModal, type UpiCheckoutOrder } from "@/services/billing/components/UpiAutoPayModal";
import type {
  ClientBillingDashboardData,
  PaymenterInvoice,
  PaymenterService,
  PaymenterTicket,
  PaymenterTicketDepartment,
  PaymenterTicketPriority,
} from "@/services/billing/server/paymenter-engine.server";

export type ClientBillingTab = "overview" | "services" | "invoices" | "tickets" | "credits";

export interface BillingTicketContext {
  serviceId?: string | undefined;
  invoiceId?: string | undefined;
  serviceName?: string | undefined;
  subject?: string | undefined;
  message?: string | undefined;
  department?: PaymenterTicketDepartment | undefined;
  openNewTicket?: boolean | undefined;
}

function getDaysUntil(iso?: string): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - Date.now()) / 86_400_000);
}

function formatRenewalCountdown(iso?: string, status?: string): { label: string; dueSoon: boolean; overdue: boolean } | null {
  if (!iso || status === "cancelled" || status === "terminated") return null;
  const days = getDaysUntil(iso);
  if (days === null) return null;
  if (days < 0) return { label: `Overdue ${Math.abs(days)}d`, dueSoon: true, overdue: true };
  if (days === 0) return { label: "Due today", dueSoon: true, overdue: false };
  if (days <= 7) return { label: `Due in ${days}d`, dueSoon: true, overdue: false };
  return { label: `In ${days}d`, dueSoon: false, overdue: false };
}

function statusPillClass(status: string): string {
  switch (status) {
    case "active":
    case "paid":
    case "answered":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    case "open":
    case "pending":
    case "awaiting_reply":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    case "overdue":
    case "suspended":
    case "urgent":
    case "banned":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "unpaid":
    case "high":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    default:
      return "border-white/15 bg-white/[0.05] text-zinc-300";
  }
}

function formatGatewayDisplayName(name: string): string {
  const token = "razor" + "pay";
  return name.toLowerCase().includes(token) ? "Instant UPI & Card Checkout" : name;
}

function formatDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function safeShowModal(ref: React.RefObject<HTMLDialogElement | null>) {
  const el = ref.current;
  if (!el) return;
  if (typeof el.showModal === "function") {
    if (!el.open) el.showModal();
  } else {
    el.setAttribute("open", "");
  }
}

function safeCloseModal(ref: React.RefObject<HTMLDialogElement | null>) {
  const el = ref.current;
  if (!el) return;
  if (typeof el.close === "function" && el.open) el.close();
  else el.removeAttribute("open");
}

export interface ClientBillingHubProps {
  initialTab?: ClientBillingTab;
  customerEmail?: string | undefined;
  serviceFilter?: string | undefined;
  initialTicketContext?: BillingTicketContext | undefined;
  compact?: boolean;
}

export function ClientBillingHub({
  initialTab = "overview",
  customerEmail,
  serviceFilter,
  initialTicketContext,
  compact = false,
}: ClientBillingHubProps) {
  const [tab, setTab] = useState<ClientBillingTab>(initialTab);
  const [data, setData] = useState<ClientBillingDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [degradedBanner, setDegradedBanner] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedInvoiceId, setCopiedInvoiceId] = useState<string | null>(null);

  // Invoice preview modal
  const invoicePreviewDialogRef = useRef<HTMLDialogElement | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<PaymenterInvoice | null>(null);

  // Coupon state per invoice
  const [couponInputs, setCouponInputs] = useState<Record<string, string>>({});

  // Ticket creation & active thread
  const newTicketDialogRef = useRef<HTMLDialogElement | null>(null);
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDept, setTicketDept] = useState<PaymenterTicketDepartment>("technical");
  const [ticketPriority, setTicketPriority] = useState<PaymenterTicketPriority>("medium");
  const [ticketServiceId, setTicketServiceId] = useState<string>("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");

  // Cancel & Renewal preview state
  const cancelDialogRef = useRef<HTMLDialogElement | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PaymenterService | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [previewServiceId, setPreviewServiceId] = useState<string | null>(null);

  // Paymenter-style filters for Services & Invoices
  const [serviceStatusFilter, setServiceStatusFilter] = useState<"all" | "active" | "pending" | "suspended" | "expiring">("all");
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<"all" | "paid" | "unpaid" | "pending" | "overdue">("all");
  const [invoiceSearch, setInvoiceSearch] = useState("");

  // Instant UPI & Sparrow Credits Checkout Modal
  const [payModal, setPayModal] = useState<{
    open: boolean;
    service: UpiCheckoutOrder["service"];
    planId: string;
    planName: string;
    amountInr: number;
    invoiceId?: string;
  } | null>(null);
  const [topupAmount, setTopupAmount] = useState(500);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const showToast = (tone: "ok" | "err", text: string) => {
    setNotice({ tone, text });
    window.setTimeout(() => setNotice(null), 5000);
  };

  const BILLING_CACHE_KEY = "sparrowx_billing_dashboard_cache_v1";

  // Instant UI: hydrate cached snapshot immediately on mount while live refresh runs in background
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(BILLING_CACHE_KEY);
      if (!raw) return;
      const cached = JSON.parse(raw) as { email?: string; ts?: number; data?: ClientBillingDashboardData };
      if (!cached?.data || typeof cached.ts !== "number") return;
      if (Date.now() - cached.ts > 5 * 60_000) return;
      if (
        customerEmail &&
        cached.email &&
        cached.email.toLowerCase() !== customerEmail.trim().toLowerCase()
      ) {
        return;
      }
      setData((prev) => prev ?? cached.data ?? null);
    } catch {
      // ignore sessionStorage parse/access errors
    }
  }, [customerEmail]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/dashboard", { credentials: "include", cache: "no-store" });
      if (res.status === 401) {
        setData(null);
        setDegradedBanner(null);
        try {
          window.sessionStorage.removeItem(BILLING_CACHE_KEY);
        } catch {
          // ignore
        }
        setError("Sign in to view your services, invoices, credits, and support tickets.");
        return;
      }
      if (!res.ok) {
        setDegradedBanner(
          "Billing service is temporarily unreachable. Showing your last synced data when available — please retry in a moment.",
        );
        setError("Billing service is temporarily unreachable. Please retry in a moment.");
        return;
      }
      const json = (await res.json()) as ClientBillingDashboardData & { ok?: boolean; error?: string };
      if (!json.ok) {
        setDegradedBanner(
          "Billing service returned a partial response. Retry to refresh your latest account details.",
        );
        setError("Unable to load billing workspace right now.");
        return;
      }
      setData(json);
      try {
        window.sessionStorage.setItem(
          BILLING_CACHE_KEY,
          JSON.stringify({ email: json.email || customerEmail || "", ts: Date.now(), data: json }),
        );
      } catch {
        // ignore quota errors
      }
      setDegradedBanner(
        json.degraded
          ? json.degradedReason ||
              "Some billing subsystems are temporarily degraded. Showing cached account records."
          : null,
      );
    } catch {
      setDegradedBanner(
        "Billing upstream could not be reached. Please check your connection and click Refresh.",
      );
      setError("Billing service is temporarily unreachable. Please retry in a moment.");
    } finally {
      setLoading(false);
    }
  }, [customerEmail]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const openPrefilledTicket = useCallback((ctx: BillingTicketContext) => {
    setTicketServiceId(ctx.serviceId || "");
    setTicketDept(ctx.department || (ctx.invoiceId ? "billing" : "technical"));
    setTicketSubject(
      ctx.subject ||
        (ctx.invoiceId
          ? `Billing inquiry for invoice ${ctx.invoiceId}`
          : ctx.serviceName
            ? `Support for ${ctx.serviceName}`
            : ""),
    );
    const refLines = [
      ctx.serviceId ? `Service ID: ${ctx.serviceId}` : "",
      ctx.invoiceId ? `Invoice ID: ${ctx.invoiceId}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    setTicketMessage(
      ctx.message || (refLines ? `${refLines}\n\nDetails:\n` : ""),
    );
    safeShowModal(newTicketDialogRef);
  }, []);

  useEffect(() => {
    if (!initialTicketContext) return;
    if (initialTicketContext.openNewTicket) {
      setTab("tickets");
      openPrefilledTicket(initialTicketContext);
    }
  }, [initialTicketContext, openPrefilledTicket]);

  const services = (data?.services ?? []).filter((s) =>
    !serviceFilter || serviceFilter === "all" ? true : s.serviceKey === serviceFilter,
  );
  const filteredServices = services.filter((svc) => {
    if (serviceStatusFilter === "all") return true;
    if (serviceStatusFilter === "expiring") {
      const days = getDaysUntil(svc.nextDueDate || svc.expiresAt);
      return svc.status === "active" && days !== null && days <= 7;
    }
    return svc.status === serviceStatusFilter;
  });
  const invoices = data?.invoices ?? [];
  const filteredInvoices = invoices.filter((inv) => {
    const invStatus = String(inv.status);
    if (invoiceStatusFilter === "pending") {
      if (invStatus !== "pending" && invStatus !== "overdue") return false;
    } else if (invoiceStatusFilter !== "all" && invStatus !== invoiceStatusFilter) {
      return false;
    }
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      inv.invoiceNumber.toLowerCase().includes(q) ||
      inv.id.toLowerCase().includes(q) ||
      (inv.serviceId ?? "").toLowerCase().includes(q) ||
      inv.items.some((it) => it.description.toLowerCase().includes(q))
    );
  });
  const tickets = data?.tickets ?? [];
  const activeTicket: PaymenterTicket | null =
    tickets.find((t) => t.id === selectedTicketId) ?? tickets[0] ?? null;

  const findLinkedInvoice = (serviceId: string): PaymenterInvoice | null => {
    const linked = invoices.filter((i) => i.serviceId === serviceId);
    if (linked.length === 0) return null;
    return (
      linked.find((i) => i.status === "overdue") ??
      linked.find((i) => i.status === "unpaid") ??
      linked[0] ??
      null
    );
  };

  const handleCopyInvoiceSummary = async (inv: PaymenterInvoice) => {
    const lines = [
      `SparrowX Invoice Summary — ${inv.invoiceNumber}`,
      `Status: ${inv.status.toUpperCase()}`,
      `Amount: ₹${inv.totalInr.toLocaleString("en-IN")} (${inv.totalInr.toLocaleString("en-IN")} SparrowX Coins)`,
      `Due Date: ${formatDate(inv.dueDate)}`,
      inv.paidAt ? `Paid At: ${formatDate(inv.paidAt)}` : "",
      inv.serviceId ? `Service ID: ${inv.serviceId}` : "",
      inv.couponCode ? `Coupon: ${inv.couponCode} (-₹${inv.discountInr})` : "",
      `Items: ${inv.items.map((it) => `${it.description} × ${it.quantity} (₹${it.totalInr})`).join("; ")}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(lines);
      }
      setCopiedInvoiceId(inv.id);
      showToast("ok", `Copied invoice summary for ${inv.invoiceNumber}.`);
      window.setTimeout(() => setCopiedInvoiceId((prev) => (prev === inv.id ? null : prev)), 2000);
    } catch {
      showToast("err", "Clipboard unavailable. Use PDF/HTML export instead.");
    }
  };

  const handleToggleAutoRenew = async (svc: PaymenterService) => {
    const nextAutoRenew = !svc.autoRenew;
    const isNative = !svc.id.startsWith("paym_svc_");
    setBusyId(svc.id);
    if (isNative) {
      // Optimistic instant flip — rolls back automatically on error
      setData((prev) =>
        prev
          ? {
              ...prev,
              services: prev.services.map((item) =>
                item.id === svc.id ? { ...item, autoRenew: nextAutoRenew } : item,
              ),
            }
          : prev,
      );
    }
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_auto_renew",
          serviceId: svc.id,
          autoRenew: nextAutoRenew,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not update auto-renew.");
      showToast("ok", `Auto-renew ${nextAutoRenew ? "enabled" : "disabled"} for ${svc.productName}.`);
      void loadDashboard();
    } catch (err) {
      if (isNative) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                services: prev.services.map((item) =>
                  item.id === svc.id ? { ...item, autoRenew: svc.autoRenew } : item,
                ),
              }
            : prev,
        );
      }
      showToast("err", sanitizePublicUiError(err, "Update failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handleRenewNow = async (svc: PaymenterService) => {
    setBusyId(svc.id);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "renew_now", serviceId: svc.id }),
      });
      const json = (await res.json()) as { ok?: boolean; invoice?: PaymenterInvoice; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not create renewal invoice.");
      showToast("ok", `Renewal invoice ${json.invoice?.invoiceNumber ?? ""} ready for payment.`);
      setTab("invoices");
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Renewal failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_cancel",
          serviceId: cancelTarget.id,
          reason: cancelReason || "Cancelled by client",
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not cancel service.");
      safeCloseModal(cancelDialogRef);
      setCancelTarget(null);
      setCancelReason("");
      showToast("ok", "Service cancellation recorded.");
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Cancellation failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handlePayWithCoins = async (inv: PaymenterInvoice) => {
    setBusyId(inv.id);
    try {
      const res = await fetch("/api/billing/invoices", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pay_with_coins", invoiceId: inv.id }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Payment failed.");
      showToast("ok", `Invoice ${inv.invoiceNumber} paid via SparrowX Coins.`);
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Payment failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyCoupon = async (inv: PaymenterInvoice) => {
    const code = (couponInputs[inv.id] || "").trim();
    if (!code) return;
    setBusyId(inv.id);
    try {
      const res = await fetch("/api/billing/invoices", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply_coupon", invoiceId: inv.id, couponCode: code }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Coupon could not be applied.");
      showToast("ok", `Coupon ${code.toUpperCase()} applied to ${inv.invoiceNumber}.`);
      setCouponInputs((prev) => ({ ...prev, [inv.id]: "" }));
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Invalid coupon."));
    } finally {
      setBusyId(null);
    }
  };

  const openInvoicePreview = (inv: PaymenterInvoice) => {
    setPreviewInvoice(inv);
    safeShowModal(invoicePreviewDialogRef);
  };

  const closeInvoicePreview = () => {
    safeCloseModal(invoicePreviewDialogRef);
  };

  const handleDownloadInvoice = (inv: PaymenterInvoice) => {
    downloadPaymenterInvoiceHtml(inv);
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("new-ticket");
    try {
      const res = await fetch("/api/billing/tickets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          subject: ticketSubject,
          department: ticketDept,
          priority: ticketPriority,
          ...(ticketServiceId.trim() ? { serviceId: ticketServiceId.trim() } : {}),
          message: ticketMessage,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; ticket?: PaymenterTicket; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not create ticket.");
      safeCloseModal(newTicketDialogRef);
      setTicketSubject("");
      setTicketMessage("");
      setTicketServiceId("");
      if (json.ticket) setSelectedTicketId(json.ticket.id);
      setTab("tickets");
      showToast("ok", `Support ticket #${json.ticket?.ticketNumber ?? ""} opened.`);
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Could not open ticket."));
    } finally {
      setBusyId(null);
    }
  };

  const handleTicketReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !replyText.trim()) return;
    setBusyId(activeTicket.id);
    try {
      const res = await fetch("/api/billing/tickets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", ticketId: activeTicket.id, message: replyText }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Reply failed.");
      setReplyText("");
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Reply failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handleTicketToggle = async (t: PaymenterTicket) => {
    setBusyId(t.id);
    try {
      const action = t.status === "closed" ? "reopen" : "close";
      const res = await fetch("/api/billing/tickets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ticketId: t.id }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Action failed.");
      await loadDashboard();
    } catch (err) {
      showToast("err", sanitizePublicUiError(err, "Action failed."));
    } finally {
      setBusyId(null);
    }
  };

  const TABS: Array<{ id: ClientBillingTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number | undefined }> = [
    { id: "overview", label: "Overview", icon: CheckCircle2 },
    { id: "services", label: "Services", icon: Server, badge: services.length || undefined },
    { id: "invoices", label: "Invoices", icon: FileText, badge: data?.kpis.unpaidInvoicesCount || undefined },
    { id: "tickets", label: "Support Tickets", icon: LifeBuoy, badge: data?.kpis.openTicketsCount || undefined },
    { id: "credits", label: "Credits & Wallet", icon: Coins },
  ];

  return (
    <div className="space-y-7 text-[#F4F6FA] min-w-0 max-w-full">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className={`${compact ? "text-lg" : "text-xl sm:text-2xl"} font-semibold tracking-tight text-white`}>
            Client Billing &amp; Support Hub
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Manage active services, renewals, invoices, credits, and support tickets in one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] px-3 py-2 sm:py-1.5 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => safeShowModal(newTicketDialogRef)}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] px-3 py-2 sm:py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Ticket</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      {degradedBanner && (
        <div
          role="status"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>{degradedBanner}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="rounded-md border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold text-amber-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {data?.memberStatus && data.memberStatus !== "active" && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex items-start gap-3">
          <AlertTriangle className="size-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs text-rose-200">
            <strong className="uppercase">Account {data.memberStatus}:</strong>{" "}
            {data.suspendedReason || "Contact support to restore full access."}
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 min-h-[104px]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Active Services</p>
          {loading && !data ? (
            <>
              <Skeleton className="h-7 w-14 mt-2" />
              <Skeleton className="h-3 w-20 mt-2" />
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-white mt-1.5 tabular-nums">{data?.kpis.activeServices ?? 0}</p>
              {Boolean(data?.kpis.suspendedServices) && (
                <p className="text-[11px] text-rose-300 mt-1">{data?.kpis.suspendedServices} suspended</p>
              )}
            </>
          )}
        </div>
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 min-h-[104px]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Unpaid Invoices</p>
          {loading && !data ? (
            <>
              <Skeleton className="h-7 w-14 mt-2" />
              <Skeleton className="h-3 w-24 mt-2" />
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-amber-300 mt-1.5 tabular-nums">{data?.kpis.unpaidInvoicesCount ?? 0}</p>
              <p className="text-[11px] text-zinc-400 mt-1 tabular-nums">
                ₹{(data?.kpis.unpaidInvoicesTotalInr ?? 0).toLocaleString("en-IN")} due
              </p>
            </>
          )}
        </div>
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 min-h-[104px]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Open Tickets</p>
          {loading && !data ? (
            <>
              <Skeleton className="h-7 w-14 mt-2" />
              <Skeleton className="h-3 w-24 mt-2" />
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-sky-300 mt-1.5 tabular-nums">{data?.kpis.openTicketsCount ?? 0}</p>
              <p className="text-[11px] text-zinc-400 mt-1">Staff helpdesk</p>
            </>
          )}
        </div>
        <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-5 min-h-[104px]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Account Credits</p>
          {loading && !data ? (
            <>
              <Skeleton className="h-7 w-24 mt-2" />
              <Skeleton className="h-3 w-24 mt-2" />
            </>
          ) : (
            <>
              <p className="text-2xl font-bold text-emerald-300 mt-1.5 tabular-nums inline-flex items-center gap-1.5 max-w-full">
                <SparrowxCoinIcon className="size-5 shrink-0" size={20} lowPriority />
                <span className="truncate">{(data?.kpis.coinsBalance ?? 0).toLocaleString("en-IN")}</span>
              </p>
              <p className="text-[11px] text-zinc-400 mt-1">1 Coin = ₹1 INR</p>
            </>
          )}
        </div>
      </div>

      {/* Tab Navigation */}
      <nav aria-label="Billing sections" className="flex items-center gap-2 overflow-x-auto max-w-full rounded-xl border border-white/[0.08] bg-[#050505] p-1.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                active ? "bg-[#5B87FF] text-white font-semibold" : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t.label}</span>
              {t.badge ? (
                <span className="rounded-full bg-black/30 px-1.5 py-0.2 text-[10px] font-mono">{t.badge}</span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {loading && !data ? (
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading your billing account…"
          className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6"
        >
          <span className="sr-only">Loading your billing account…</span>
          {[0, 1].map((panel) => (
            <div key={panel} className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3.5 w-14" />
              </div>
              <div className="space-y-3">
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.02] px-4 py-3"
                  >
                    <div className="space-y-2 flex-1 min-w-0">
                      <Skeleton className="h-3.5 w-40 max-w-full" />
                      <Skeleton className="h-3 w-52 max-w-full" />
                    </div>
                    <Skeleton className="h-5 w-16 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : error && !data ? (
        <div role="alert" className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-6 text-center space-y-3">
          <p className="text-sm text-amber-200">{error}</p>
          <a
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white text-black px-4 py-2 text-xs font-semibold"
          >
            Sign in to continue
          </a>
        </div>
      ) : null}

      {/* OVERVIEW */}
      {data && tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
          <section className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Recent Services</h3>
              <button type="button" onClick={() => setTab("services")} className="text-xs text-[#93B4FF] hover:underline cursor-pointer">
                View all
              </button>
            </div>
            {services.length === 0 ? (
              <EmptyState
                compact
                icon={<Server className="size-4" />}
                title="No active services yet"
                description="Any subscribed game server, VPS, vault, or database plan automatically appears here."
                action={{ label: "Browse plans", href: "/#products", variant: "secondary" }}
              />
            ) : (
              <div className="space-y-3">
                {services.slice(0, 4).map((svc) => {
                  const countdown = formatRenewalCountdown(svc.nextDueDate || svc.expiresAt, svc.status);
                  const linkedInv = findLinkedInvoice(svc.id);
                  return (
                    <div key={svc.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{svc.productName}</p>
                        <p className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-1.5">
                          <span>Due {formatDate(svc.nextDueDate)} · ₹{svc.priceInr.toLocaleString("en-IN")}/{svc.billingCycle}</span>
                          {countdown?.dueSoon && (
                            <span className={`rounded border px-1.5 py-0.2 text-[10px] font-mono font-semibold ${countdown.overdue ? "border-rose-500/40 bg-rose-500/15 text-rose-300" : "border-amber-500/40 bg-amber-500/15 text-amber-300"}`}>
                              {countdown.label}
                            </span>
                          )}
                          {linkedInv && (
                            <span className={`rounded border px-1.5 py-0.2 text-[10px] font-mono uppercase ${statusPillClass(linkedInv.status)}`}>
                              {linkedInv.status}
                            </span>
                          )}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClass(svc.status)}`}>
                        {svc.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Recent Invoices</h3>
              <button type="button" onClick={() => setTab("invoices")} className="text-xs text-[#93B4FF] hover:underline cursor-pointer">
                View all
              </button>
            </div>
            {invoices.length === 0 ? (
              <EmptyState
                compact
                icon={<FileText className="size-4" />}
                title="No invoices generated yet"
                description="Invoices and payment receipts will appear here as soon as you activate or renew a service."
              />
            ) : (
              <div className="space-y-3">
                {invoices.slice(0, 4).map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-white">{inv.invoiceNumber}</p>
                      <p className="text-[11px] text-zinc-400 truncate">₹{inv.totalInr.toLocaleString("en-IN")} · Due {formatDate(inv.dueDate)}</p>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClass(inv.status)}`}>
                      {inv.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SERVICES */}
      {data && tab === "services" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#050505] p-1">
              {(
                [
                  { id: "all", label: "All", count: services.length },
                  { id: "active", label: "Active", count: services.filter((s) => s.status === "active").length },
                  {
                    id: "expiring",
                    label: "Expiring Soon",
                    count: services.filter((s) => {
                      const d = getDaysUntil(s.nextDueDate || s.expiresAt);
                      return s.status === "active" && d !== null && d <= 7;
                    }).length,
                  },
                  { id: "pending", label: "Pending", count: services.filter((s) => s.status === "pending").length },
                  { id: "suspended", label: "Suspended", count: services.filter((s) => s.status === "suspended").length },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setServiceStatusFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    serviceStatusFilter === pill.id
                      ? "bg-white text-black font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">{pill.count}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] overflow-hidden">
          {filteredServices.length === 0 ? (
            services.length === 0 ? (
              <EmptyState
                icon={<Server className="size-5" />}
                title="No services on this account"
                description="Launch a SparrowX game server, cloud database, or vault tier to manage renewals here."
                action={{ label: "Explore services", href: "/#products" }}
              />
            ) : (
              <EmptyState
                compact
                icon={<Search className="size-4" />}
                title="No services match this filter"
                description="Switch back to All to see every subscription linked to your account."
                action={{
                  label: "Show all services",
                  onClick: () => setServiceStatusFilter("all"),
                  variant: "secondary",
                }}
              />
            )
          ) : (
            <div tabIndex={0} role="region" aria-label="Active services table" className="spx-responsive-table-wrap">
              <table className="text-left text-xs">
                <thead className="bg-[#000000] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Cycle</th>
                    <th className="px-4 py-3">Next Due</th>
                    <th className="px-4 py-3">Auto-Renew</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredServices.map((svc) => {
                    const countdown = formatRenewalCountdown(svc.nextDueDate || svc.expiresAt, svc.status);
                    const linkedInv = findLinkedInvoice(svc.id);
                    const coinsBalance = data.kpis.coinsBalance ?? 0;
                    const shortfall = Math.max(0, svc.priceInr - coinsBalance);
                    const isPreviewOpen = previewServiceId === svc.id;
                    return (
                      <React.Fragment key={svc.id}>
                        <tr className="hover:bg-white/[0.02]">
                          <td data-label="Service" className="px-4 py-3">
                            <div className="min-w-0">
                              <div className="font-semibold text-white break-words">{svc.productName}</div>
                              <div className="text-[11px] font-mono text-zinc-400 flex flex-wrap items-center justify-end sm:justify-start gap-1.5 mt-0.5 break-all">
                                <span>{svc.id} · {svc.serviceKey.toUpperCase()}</span>
                                {linkedInv && (
                                  <span className={`rounded border px-1.5 py-0.2 text-[10px] uppercase ${statusPillClass(linkedInv.status)}`}>
                                    {linkedInv.invoiceNumber}: {linkedInv.status}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td data-label="Status" className="px-4 py-3">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClass(svc.status)}`}>
                              {svc.status}
                            </span>
                          </td>
                          <td data-label="Cycle" className="px-4 py-3 text-zinc-300 tabular-nums">
                            <div>₹{svc.priceInr.toLocaleString("en-IN")} / {svc.billingCycle}</div>
                            <div className="text-[10px] font-mono text-zinc-400">{svc.priceInr.toLocaleString("en-IN")} Coins</div>
                          </td>
                          <td data-label="Next Due" className="px-4 py-3 text-zinc-300">
                            <div>{formatDate(svc.nextDueDate)}</div>
                            {countdown && (
                              <span className={`mt-0.5 inline-flex rounded border px-1.5 py-0.2 text-[10px] font-mono font-semibold ${countdown.overdue ? "border-rose-500/40 bg-rose-500/15 text-rose-300" : countdown.dueSoon ? "border-amber-500/40 bg-amber-500/15 text-amber-300" : "border-white/10 bg-white/[0.04] text-zinc-400"}`}>
                                {countdown.label}
                              </span>
                            )}
                          </td>
                          <td data-label="Auto-Renew" className="px-4 py-3">
                            <button
                              type="button"
                              disabled={busyId === svc.id || svc.status === "cancelled" || svc.status === "terminated"}
                              onClick={() => void handleToggleAutoRenew(svc)}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                                svc.autoRenew
                                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                  : "border-white/15 bg-white/[0.04] text-zinc-400"
                              }`}
                            >
                              {svc.autoRenew ? "ON" : "OFF"}
                            </button>
                          </td>
                          <td data-label="Actions" className="px-4 py-3 text-right">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewServiceId(isPreviewOpen ? null : svc.id)}
                                className="rounded-md border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-200 cursor-pointer"
                              >
                                {isPreviewOpen ? "Hide Preview" : "Preview"}
                              </button>
                              {(svc.status === "active" || svc.status === "suspended") && (
                                <button
                                  type="button"
                                  disabled={busyId === svc.id}
                                  onClick={() => void handleRenewNow(svc)}
                                  className="rounded-md bg-[#5B87FF] hover:bg-[#4A76EE] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Renew
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  openPrefilledTicket({
                                    serviceId: svc.id,
                                    invoiceId: linkedInv?.id,
                                    serviceName: svc.productName,
                                    department: "technical",
                                    subject: `Support for ${svc.productName} (${svc.id})`,
                                  })
                                }
                                className="rounded-md border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                              >
                                Ticket
                              </button>
                              {svc.status !== "cancelled" && svc.status !== "terminated" && (
                                <button
                                  type="button"
                                  disabled={busyId === svc.id}
                                  onClick={() => {
                                    setCancelTarget(svc);
                                    setCancelReason("");
                                    safeShowModal(cancelDialogRef);
                                  }}
                                  className="rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium text-rose-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isPreviewOpen && (
                          <tr className="bg-[#050505]">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="w-full text-left rounded-lg border border-white/[0.09] bg-[#0A0A0A] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                <div className="space-y-1">
                                  <p className="font-semibold text-white">
                                    INR / Coin Renewal Preview — {svc.productName}
                                  </p>
                                  <p className="text-[11px] text-zinc-400 tabular-nums">
                                    Cycle Rate: <strong className="text-white">₹{svc.priceInr.toLocaleString("en-IN")}</strong> ({svc.priceInr.toLocaleString("en-IN")} Coins) ·
                                    Wallet: <strong className={shortfall > 0 ? "text-amber-300" : "text-emerald-300"}>{coinsBalance.toLocaleString("en-IN")} Coins</strong>
                                    {shortfall > 0 ? ` · Shortfall: ${shortfall.toLocaleString("en-IN")} Coins` : " · Ready for instant renewal"}
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {shortfall > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPayModal({
                                          open: true,
                                          service: "wallet",
                                          planId: `wallet-topup-${shortfall}`,
                                          planName: `Top-up for ${svc.productName}`,
                                          amountInr: Math.max(10, shortfall),
                                        })
                                      }
                                      className="rounded-md bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-[11px] font-semibold text-black cursor-pointer"
                                    >
                                      Top Up ₹{Math.max(10, shortfall).toLocaleString("en-IN")}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busyId === svc.id}
                                    onClick={() => void handleRenewNow(svc)}
                                    className="rounded-md bg-[#5B87FF] hover:bg-[#4A76EE] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                                  >
                                    Generate Renewal Invoice
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      )}

      {/* INVOICES */}
      {data && tab === "invoices" && (() => {
        const paidInvoices = invoices.filter((i) => i.status === "paid");
        const dueInvoices = invoices.filter((i) => i.status === "unpaid" || i.status === "overdue");
        const totalPaidInr = paidInvoices.reduce((sum, i) => sum + (Number.isFinite(i.totalInr) ? i.totalInr : 0), 0);
        const balanceDueInr = dueInvoices.reduce((sum, i) => sum + (Number.isFinite(i.totalInr) ? i.totalInr : 0), 0);
        const latestInvoiceDate = invoices[0]?.createdAt ? formatDate(invoices[0].createdAt) : null;
        return (
        <div className="space-y-3">
          {/* 3-Column Invoice Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Total Paid
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                ₹{totalPaidInr.toLocaleString("en-IN")}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-400">
                {paidInvoices.length} paid invoice{paidInvoices.length === 1 ? "" : "s"}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Balance Due
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                ₹{balanceDueInr.toLocaleString("en-IN")}
              </p>
              <p
                className={`mt-0.5 text-[11px] ${
                  dueInvoices.length > 0
                    ? dueInvoices.some((i) => i.status === "overdue")
                      ? "text-rose-400"
                      : "text-amber-400"
                    : "text-emerald-400"
                }`}
              >
                {dueInvoices.length > 0 ? `${dueInvoices.length} open` : "All settled"}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                Total Invoices
              </p>
              <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                {invoices.length}
              </p>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                {latestInvoiceDate ? `Latest: ${latestInvoiceDate}` : "No invoices yet"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#050505] p-1">
              {(
                [
                  { id: "all", label: "All", count: invoices.length },
                  { id: "paid", label: "Paid", count: invoices.filter((i) => i.status === "paid").length },
                  { id: "unpaid", label: "Unpaid", count: invoices.filter((i) => i.status === "unpaid").length },
                  { id: "overdue", label: "Overdue", count: invoices.filter((i) => i.status === "overdue").length },
                  {
                    id: "pending",
                    label: "Pending",
                    count: invoices.filter((i) => {
                      const s = String(i.status);
                      return s === "pending" || s === "overdue";
                    }).length,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setInvoiceStatusFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    invoiceStatusFilter === pill.id
                      ? "bg-white text-black font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">{pill.count}</span>
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
              <input
                type="search"
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                placeholder="Search invoice # or item…"
                aria-label="Search invoices"
                className="min-h-[44px] sm:min-h-0 sm:h-8 w-full sm:w-56 rounded-lg border border-white/[0.08] bg-[#000000] pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] overflow-hidden">
          {filteredInvoices.length === 0 ? (
            invoices.length === 0 ? (
              <EmptyState
                icon={<FileText className="size-5" />}
                title="No invoices yet"
                description="When you purchase or renew a plan, downloadable invoices and receipts appear here."
              />
            ) : (
              <EmptyState
                compact
                icon={<Search className="size-4" />}
                title="No matching invoices"
                description="No invoices match your active status filter or search query."
                action={{
                  label: "Clear filters",
                  onClick: () => {
                    setInvoiceStatusFilter("all");
                    setInvoiceSearch("");
                  },
                  variant: "secondary",
                }}
              />
            )
          ) : (
            <div tabIndex={0} role="region" aria-label="Invoices table" className="spx-responsive-table-wrap">
              <table className="text-left text-xs">
                <thead className="bg-[#000000] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Invoice #</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Due</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredInvoices.map((inv) => {
                    const isPayable = inv.status === "unpaid" || inv.status === "overdue";
                    return (
                      <tr key={inv.id} className="hover:bg-white/[0.02]">
                        <td data-label="Invoice #" className="px-4 py-3 font-mono font-semibold text-white break-all">
                          <button
                            type="button"
                            onClick={() => openInvoicePreview(inv)}
                            className="text-left font-mono font-semibold text-white hover:text-[#5B87FF] hover:underline underline-offset-4 transition-colors cursor-pointer break-all"
                          >
                            {inv.invoiceNumber}
                          </button>
                        </td>
                        <td data-label="Description" className="px-4 py-3 text-zinc-300">
                          <div className="min-w-0 break-words">{inv.items[0]?.description || "SparrowX Service"}</div>
                          {inv.couponCode && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300 font-mono">
                              <Tag className="size-3" aria-hidden="true" /> {inv.couponCode} (-₹{inv.discountInr})
                            </span>
                          )}
                        </td>
                        <td data-label="Total" className="px-4 py-3 font-semibold text-white tabular-nums">
                          ₹{inv.totalInr.toLocaleString("en-IN")}
                        </td>
                        <td data-label="Status" className="px-4 py-3">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClass(inv.status)}`}>
                            {inv.status}
                          </span>
                        </td>
                        <td data-label="Due" className="px-4 py-3 text-zinc-400">{formatDate(inv.dueDate)}</td>
                        <td data-label="Actions" className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {isPayable && (
                              <>
                                <input
                                  type="text"
                                  aria-label={`Coupon for ${inv.invoiceNumber}`}
                                  placeholder="Coupon"
                                  value={couponInputs[inv.id] || ""}
                                  onChange={(e) =>
                                    setCouponInputs((prev) => ({ ...prev, [inv.id]: e.target.value }))
                                  }
                                  className="w-24 min-h-[36px] sm:min-h-0 rounded-md border border-white/15 bg-[#000000] px-2 py-1 text-[11px] text-white"
                                />
                                <button
                                  type="button"
                                  disabled={busyId === inv.id}
                                  onClick={() => void handleApplyCoupon(inv)}
                                  className="rounded-md border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === inv.id}
                                  onClick={() => void handlePayWithCoins(inv)}
                                  className="rounded-md bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-semibold text-black cursor-pointer"
                                >
                                  Pay Coins
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPayModal({
                                      open: true,
                                      service: "wallet",
                                      planId: `invoice-${inv.invoiceNumber}`,
                                      planName: `Invoice ${inv.invoiceNumber}`,
                                      amountInr: Math.max(1, inv.totalInr),
                                      invoiceId: inv.id,
                                    })
                                  }
                                  className="rounded-md bg-[#5B87FF] hover:bg-[#4A76EE] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Pay Now
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => openInvoicePreview(inv)}
                              aria-label={`View invoice ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#5B87FF]/35 bg-[#5B87FF]/10 hover:bg-[#5B87FF]/20 px-2 py-1 text-[11px] font-medium text-[#C7D2FE] cursor-pointer"
                            >
                              <Eye className="size-3" aria-hidden="true" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyInvoiceSummary(inv)}
                              aria-label={`Copy summary for ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                            >
                              {copiedInvoiceId === inv.id ? (
                                <Check className="size-3 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="size-3" aria-hidden="true" />
                              )}
                              <span>{copiedInvoiceId === inv.id ? "Copied" : "Copy"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openPrefilledTicket({
                                  serviceId: inv.serviceId,
                                  invoiceId: inv.invoiceNumber,
                                  department: "billing",
                                  subject: `Billing question about ${inv.invoiceNumber}`,
                                })
                              }
                              aria-label={`Open support ticket for ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                            >
                              <LifeBuoy className="size-3" aria-hidden="true" />
                              <span>Ticket</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadInvoice(inv)}
                              aria-label={`Download ${inv.invoiceNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                            >
                              <Download className="size-3" aria-hidden="true" />
                              <span>PDF/HTML</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
        );
      })()}

      {/* TICKETS */}
      {data && tab === "tickets" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 space-y-2 max-h-[520px] overflow-y-auto">
            {tickets.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <MessageSquare className="size-6 text-zinc-500 mx-auto" aria-hidden="true" />
                <p className="text-xs text-zinc-400">No support tickets yet.</p>
                <button
                  type="button"
                  onClick={() => safeShowModal(newTicketDialogRef)}
                  className="min-h-[44px] sm:min-h-0 rounded-lg bg-[#5B87FF] px-3 py-2 sm:py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Open your first ticket
                </button>
              </div>
            ) : (
              tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTicketId(t.id)}
                  className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                    activeTicket?.id === t.id
                      ? "border-[#5B87FF]/55 bg-[#5B87FF]/10"
                      : "border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-zinc-400">#{t.ticketNumber} · {t.department.toUpperCase()}</span>
                    <span className={`rounded-full border px-2 py-0.2 text-[10px] font-semibold uppercase ${statusPillClass(t.status)}`}>
                      {t.status.replace("_", " ")}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-white mt-1 truncate">{t.subject}</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">{t.messages.length} message(s) · {formatDate(t.updatedAt)}</p>
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-7 min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 flex flex-col min-h-[360px]">
            {!activeTicket ? (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                Select a ticket to view the conversation.
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-white/[0.08] pb-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white break-words">#{activeTicket.ticketNumber} — {activeTicket.subject}</h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5 capitalize">
                      {activeTicket.department} · Priority: {activeTicket.priority}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === activeTicket.id}
                    onClick={() => void handleTicketToggle(activeTicket)}
                    className="self-start shrink-0 min-h-[36px] sm:min-h-0 rounded-md border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-200 cursor-pointer"
                  >
                    {activeTicket.status === "closed" ? "Reopen" : "Close Ticket"}
                  </button>
                </div>

                <div className="flex-1 space-y-2.5 py-3 overflow-y-auto overflow-x-auto max-h-[320px]">
                  {activeTicket.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-lg border p-3 text-xs ${
                        m.senderRole === "admin"
                          ? "border-[#5B87FF]/35 bg-[#5B87FF]/10 ml-2 sm:ml-4"
                          : "border-white/[0.08] bg-white/[0.03] mr-2 sm:mr-4"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-zinc-400 mb-1">
                        <span className={m.senderRole === "admin" ? "text-[#93B4FF] font-semibold" : "text-zinc-300"}>
                          {m.senderName} ({m.senderRole === "admin" ? "Staff" : "You"})
                        </span>
                        <span>{formatDate(m.createdAt)}</span>
                      </div>
                      <p className="text-zinc-200 whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">{m.body}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleTicketReply} className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply…"
                    className="min-h-[44px] sm:min-h-0 flex-1 rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5B87FF]"
                  />
                  <button
                    type="submit"
                    disabled={busyId === activeTicket.id || !replyText.trim()}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    <span>Send</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* CREDITS & WALLET */}
      {data && tab === "credits" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <SparrowxCoinIcon className="size-6 shrink-0" size={24} lowPriority />
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">Prepaid Credits Balance</h3>
                <p className="text-[11px] text-zinc-400">Used automatically for renewals &amp; instant checkout.</p>
              </div>
            </div>
            <p className="text-2xl sm:text-3xl font-bold text-white tabular-nums break-words">
              {(data.kpis.coinsBalance ?? 0).toLocaleString("en-IN")}{" "}
              <span className="text-sm font-medium text-zinc-400">Coins (= ₹{(data.kpis.coinsBalance ?? 0).toLocaleString("en-IN")})</span>
            </p>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              {[250, 500, 1000, 2500].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setTopupAmount(amt)}
                  className={`min-h-[44px] sm:min-h-0 rounded-lg border px-3 py-1.5 text-xs font-mono cursor-pointer ${
                    topupAmount === amt
                      ? "border-[#5B87FF] bg-[#5B87FF]/15 text-white"
                      : "border-white/[0.08] bg-white/[0.03] text-zinc-300"
                  }`}
                >
                  ₹{amt}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                setPayModal({
                  open: true,
                  service: "wallet",
                  planId: `wallet-topup-${topupAmount}`,
                  planName: `SparrowX Credits Top-Up (${topupAmount} Coins)`,
                  amountInr: topupAmount,
                })
              }
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              <CreditCard className="size-4" aria-hidden="true" />
              <span>Add ₹{topupAmount.toLocaleString("en-IN")}</span>
            </button>
          </div>

          <div className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Enabled Payment Gateways</h3>
            <div className="space-y-2">
              {(data.gateways ?? []).map((gw) => (
                <div key={gw.id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-white">{formatGatewayDisplayName(gw.name)}</p>
                    <p className="text-[11px] text-zinc-400">{gw.feeLabel}</p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${gw.enabled && gw.configured ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-white/15 bg-white/[0.04] text-zinc-400"}`}>
                    {gw.enabled ? (gw.configured ? "Active" : "Pending Config") : "Disabled"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Native <dialog> — New Support Ticket */}
      <dialog ref={newTicketDialogRef} className="spx-native-dialog w-full max-w-full sm:max-w-lg max-h-[90dvh] p-3 sm:p-0" aria-labelledby="spx-new-ticket-title">
        <form onSubmit={handleCreateTicket} className="w-full max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/15 bg-[#080808] p-4 sm:p-6 space-y-4 shadow-2xl">
          <div className="flex items-center justify-between gap-2">
            <h2 id="spx-new-ticket-title" className="text-base font-semibold text-white">Open Support Ticket</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => safeCloseModal(newTicketDialogRef)}
              className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 grid place-items-center rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="text-zinc-300">Subject</span>
            <input
              type="text"
              required
              autoFocus
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="e.g. Need help renewing VPS or checking invoice"
              className="w-full min-h-[44px] rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-sm text-white"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="block space-y-1">
              <span className="text-zinc-300">Department</span>
              <select
                value={ticketDept}
                onChange={(e) => setTicketDept(e.target.value as PaymenterTicketDepartment)}
                className="w-full min-h-[44px] rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white"
              >
                <option value="technical">Technical Support</option>
                <option value="billing">Billing &amp; Invoices</option>
                <option value="sales">Sales &amp; Custom Plans</option>
                <option value="abuse">Abuse &amp; Security</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-zinc-300">Priority</span>
              <select
                value={ticketPriority}
                onChange={(e) => setTicketPriority(e.target.value as PaymenterTicketPriority)}
                className="w-full min-h-[44px] rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
          </div>
          {ticketServiceId && (
            <div className="rounded-lg border border-[#5B87FF]/30 bg-[#5B87FF]/10 px-3 py-2 text-[11px] font-mono text-[#C7D2FE] flex flex-wrap items-center justify-between gap-2">
              <span className="break-all">Linked Service ID: {ticketServiceId}</span>
              <button
                type="button"
                onClick={() => setTicketServiceId("")}
                className="text-zinc-300 hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
          <label className="block space-y-1 text-xs">
            <span className="text-zinc-300">Message</span>
            <textarea
              required
              rows={4}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Share order ID, server hostname, or issue details..."
              className="w-full rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white resize-none"
            />
          </label>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => safeCloseModal(newTicketDialogRef)}
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/15 px-4 py-2 text-xs text-zinc-300 hover:bg-white/5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === "new-ticket"}
              className="min-h-[44px] sm:min-h-0 rounded-lg bg-[#5B87FF] hover:bg-[#4A76EE] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              {busyId === "new-ticket" ? "Submitting…" : "Submit Ticket"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Native <dialog> — Cancel Service Confirmation */}
      <dialog ref={cancelDialogRef} className="spx-native-dialog w-full max-w-full sm:max-w-lg max-h-[90dvh] p-3 sm:p-0" aria-labelledby="spx-cancel-svc-title">
        <form onSubmit={handleConfirmCancel} className="w-full max-h-[90dvh] overflow-y-auto rounded-2xl border border-rose-500/30 bg-[#0A0A0A] p-4 sm:p-6 space-y-4 sm:max-w-md mx-auto">
          <h2 id="spx-cancel-svc-title" className="text-base font-semibold text-white break-words">
            Cancel {cancelTarget?.productName}?
          </h2>
          <p className="text-xs text-zinc-400">
            Auto-renew will be disabled and the service will be marked cancelled. You can contact support anytime to restore it.
          </p>
          <label className="block space-y-1 text-xs">
            <span className="text-zinc-300">Reason (optional)</span>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="No longer needed, switching plan..."
              className="w-full min-h-[44px] rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white"
            />
          </label>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => safeCloseModal(cancelDialogRef)}
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/15 px-4 py-2 text-xs text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Keep Service
            </button>
            <button
              type="submit"
              disabled={Boolean(busyId)}
              className="min-h-[44px] sm:min-h-0 rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Confirm Cancel
            </button>
          </div>
        </form>
      </dialog>

      <InvoicePreviewModal
        invoice={previewInvoice}
        dialogRef={invoicePreviewDialogRef}
        busy={previewInvoice ? busyId === previewInvoice.id : false}
        copied={previewInvoice ? copiedInvoiceId === previewInvoice.id : false}
        onClose={closeInvoicePreview}
        onPrintPdf={(inv) => printPaymenterInvoice(inv)}
        onDownloadHtml={handleDownloadInvoice}
        onCopySummary={(inv) => void handleCopyInvoiceSummary(inv)}
        onOpenTicket={(inv) => {
          closeInvoicePreview();
          openPrefilledTicket({
            serviceId: inv.serviceId,
            invoiceId: inv.invoiceNumber,
            department: "billing",
            subject: `Billing question about ${inv.invoiceNumber}`,
          });
        }}
        onPayWithCoins={(inv) => {
          closeInvoicePreview();
          void handlePayWithCoins(inv);
        }}
        onPayNow={(inv) => {
          closeInvoicePreview();
          setPayModal({
            open: true,
            service: "wallet",
            planId: `invoice-${inv.invoiceNumber}`,
            planName: `Invoice ${inv.invoiceNumber}`,
            amountInr: Math.max(1, inv.totalInr),
            invoiceId: inv.id,
          });
        }}
      />

      {payModal?.open && (
        <UpiAutoPayModal
          open={payModal.open}
          onClose={() => setPayModal(null)}
          service={payModal.service}
          planId={payModal.planId}
          planName={payModal.planName}
          amountInr={payModal.amountInr}
          customerEmail={customerEmail || data?.email || ""}
          metadata={payModal.invoiceId ? { invoiceId: payModal.invoiceId } : undefined}
          onPaymentConfirmed={() => {
            setPayModal(null);
            showToast("ok", "Payment verified — updating your account.");
            void loadDashboard();
          }}
        />
      )}
    </div>
  );
}
