import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Ban,
  Check,
  CheckCircle2,
  Coins,
  CreditCard,
  FileText,
  LifeBuoy,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { notifySparrowxWalletUpdated } from "@/services/billing/components/SparrowxWalletPill";
import type {
  BillingAutomationReport,
  PaymenterAdminMemberSummary,
  PaymenterBillingCycle,
  PaymenterGatewayConfig,
  PaymenterInvoice,
  PaymenterMemberStatus,
  PaymenterService,
  PaymenterTicket,
} from "@/services/billing/server/paymenter-engine.server";

export type AdminBillingSection = "members" | "services" | "invoices" | "tickets";

interface AdminConsolePayload {
  ok: true;
  kpis: {
    totalMembers: number;
    suspendedMembers: number;
    activeServices: number;
    unpaidInvoices: number;
    paidRevenueInr: number;
    openTickets: number;
  };
  members: PaymenterAdminMemberSummary[];
  services: PaymenterService[];
  invoices: PaymenterInvoice[];
  tickets: PaymenterTicket[];
  gateways: PaymenterGatewayConfig[];
}

interface AdminActionResponse {
  ok?: boolean;
  error?: string;
  message?: string;
  backendSynced?: boolean;
  backendNote?: string;
  report?: BillingAutomationReport;
  service?: PaymenterService & { backendNote?: string };
  result?: {
    uid?: string;
    email?: string;
    previousCoins?: number;
    newCoins?: number;
    delta?: number;
  };
}

function pillClass(status: string): string {
  switch (status) {
    case "active":
    case "paid":
    case "answered":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    case "suspended":
    case "banned":
    case "overdue":
    case "urgent":
    case "terminated":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "open":
    case "pending":
    case "awaiting_reply":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    case "unpaid":
    case "high":
    case "cancelled":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    default:
      return "border-white/15 bg-white/[0.04] text-zinc-300";
  }
}

function fmtDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

async function safeParseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return { error: `Unexpected server response (${res.status})` } as T;
  }
}

export function AdminBillingConsole({
  initialSection = "members",
}: {
  initialSection?: AdminBillingSection;
}) {
  const [section, setSection] = useState<AdminBillingSection>(initialSection);
  const [data, setData] = useState<AdminConsolePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [cronReport, setCronReport] = useState<BillingAutomationReport | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Member Inspector
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"profile" | "credits" | "services" | "invoices" | "tickets">("profile");
  const [editNotes, setEditNotes] = useState("");
  const [editName, setEditName] = useState("");
  const [suspendReason, setSuspendReason] = useState("");
  const [coinMode, setCoinMode] = useState<"add" | "subtract" | "set">("add");
  const [coinAmount, setCoinAmount] = useState("500");
  const [grantKey, setGrantKey] = useState("infra");
  const [grantName, setGrantName] = useState("Core VPS-2");
  const [grantPrice, setGrantPrice] = useState("839");
  const [grantDays, setGrantDays] = useState("30");
  const [grantCycle, setGrantCycle] = useState<PaymenterBillingCycle>("monthly");
  const [invDesc, setInvDesc] = useState("");
  const [invAmount, setInvAmount] = useState("499");

  // Ticket reply
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [staffReply, setStaffReply] = useState("");

  const isBusy = busyKey !== null;

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const toast = useCallback((tone: "ok" | "err", text: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice({ tone, text });
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 7000);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ view: section });
      if (search.trim()) qs.set("q", search.trim());
      if (statusFilter !== "all") qs.set("status", statusFilter);
      const res = await fetch(`/api/admin/members?${qs.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = await safeParseJson<AdminConsolePayload & { error?: string }>(res);
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Unable to load Admin Console (${res.status}).`);
      }
      setData(json);
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Failed to load Admin Console.");
    } finally {
      setLoading(false);
    }
  }, [section, search, statusFilter, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const postAction = async (
    payload: Record<string, unknown>,
    fallbackOkMessage: string,
    actionKey: string,
  ): Promise<boolean> => {
    setBusyKey(actionKey);
    try {
      const res = await fetch("/api/admin/members", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await safeParseJson<AdminActionResponse>(res);
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Action failed (${res.status}).`);
      }
      if (json.report) setCronReport(json.report);

      if (payload.action === "adjust_member_coins") {
        notifySparrowxWalletUpdated();
      }

      const backendNote =
        json.backendNote ||
        json.service?.backendNote ||
        json.message ||
        (payload.action === "adjust_member_coins" &&
        typeof json.result?.previousCoins === "number" &&
        typeof json.result?.newCoins === "number"
          ? `Coins updated: ${json.result.previousCoins.toLocaleString("en-IN")} -> ${json.result.newCoins.toLocaleString("en-IN")}`
          : undefined);

      const syncPrefix =
        json.backendSynced === false ? " [Backend sync pending]" : "";
      const finalMessage = backendNote
        ? `${fallbackOkMessage}${syncPrefix} — ${backendNote}`
        : `${fallbackOkMessage}${syncPrefix}`;
      toast("ok", finalMessage);
      await loadData();
      return true;
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Action failed.");
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  const handleMemberStatusChange = (email: string, nextStatus: PaymenterMemberStatus) => {
    if (nextStatus === "banned") {
      const confirmed = window.confirm(
        `Ban member ${email}? Their portal access and linked services will be restricted.`,
      );
      if (!confirmed) return;
    }
    void postAction(
      { action: "set_member_status", email, status: nextStatus, reason: suspendReason.trim() || undefined },
      `Member ${email} marked ${nextStatus}.`,
      `member-status-${email}-${nextStatus}`,
    );
  };

  const handleServiceAction = (
    svc: PaymenterService,
    nextStatus: "active" | "suspended" | "terminated" | "cancelled",
    opts?: { extendDays?: number; cancellationReason?: string; label?: string },
  ) => {
    if (nextStatus === "terminated") {
      const confirmed = window.confirm(
        `PERMANENTLY TERMINATE "${svc.productName}" (${svc.serviceKey}) for ${svc.userEmail}?\n\nThis will tear down any live VPS / Game Server / Database linked to this service and cannot be undone.`,
      );
      if (!confirmed) return;
    }
    const label = opts?.label || `Service "${svc.productName}" marked ${nextStatus}.`;
    void postAction(
      {
        action: "update_service",
        serviceId: svc.id,
        status: nextStatus,
        ...(opts?.extendDays ? { extendDays: opts.extendDays } : {}),
        ...(opts?.cancellationReason !== undefined ? { cancellationReason: opts.cancellationReason } : {}),
      },
      label,
      `svc-${svc.id}-${nextStatus}${opts?.extendDays ? `-ext${opts.extendDays}` : ""}`,
    );
  };

  const selectedMember = data?.members.find((m) => m.email === selectedEmail) ?? null;
  const memberServices = selectedMember
    ? (data?.services ?? []).filter((s) => s.userEmail.toLowerCase() === selectedMember.email.toLowerCase())
    : [];
  const memberInvoices = selectedMember
    ? (data?.invoices ?? []).filter((i) => i.userEmail.toLowerCase() === selectedMember.email.toLowerCase())
    : [];
  const memberTickets = selectedMember
    ? (data?.tickets ?? []).filter((t) => t.userEmail.toLowerCase() === selectedMember.email.toLowerCase())
    : [];

  useEffect(() => {
    if (selectedMember) {
      setEditName(selectedMember.fullName);
      setEditNotes(selectedMember.adminNotes || "");
      setSuspendReason(selectedMember.suspendedReason || "");
    }
  }, [selectedMember?.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeTicket =
    data?.tickets.find((t) => t.id === activeTicketId) ?? data?.tickets[0] ?? null;

  return (
    <div className="space-y-5 text-[#F4F6FA] min-w-0 max-w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <img
            src="/sparrowx-logo.png"
            alt="SparrowX"
            width={28}
            height={28}
            className="size-7 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-white">
              Admin Console — Members, Billing &amp; Support
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Manage member accounts, active services, invoices, payment gateways, renewals, and support tickets.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              void postAction(
                { action: "run_billing_cron" },
                "Renewal & suspension cycle finished.",
                "run-billing-cron",
              )
            }
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black px-3 py-2 sm:py-1.5 text-xs font-semibold cursor-pointer"
          >
            {busyKey === "run-billing-cron" ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            <span>Run Renewal Cycle</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0A0A0A] hover:bg-white/[0.06] disabled:opacity-50 px-3 py-2 sm:py-1.5 text-xs text-zinc-200 cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 break-words">
            {notice.tone === "ok" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" aria-hidden="true" />
            ) : (
              <XCircle className="size-4 shrink-0 text-rose-400" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {cronReport && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
          <span>
            Cycle complete: <strong>{cronReport.renewalInvoicesCreated}</strong> invoices created,{" "}
            <strong>{cronReport.autoPaidInvoices}</strong> auto-paid,{" "}
            <strong>{cronReport.overdueInvoicesMarked}</strong> marked overdue,{" "}
            <strong>{cronReport.servicesSuspended}</strong> services suspended.
          </span>
          <button type="button" onClick={() => setCronReport(null)} className="text-amber-200 hover:text-white cursor-pointer">
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
        {[
          { label: "Members", value: data?.kpis.totalMembers ?? 0, tone: "text-white" },
          { label: "Suspended", value: data?.kpis.suspendedMembers ?? 0, tone: "text-rose-300" },
          { label: "Active Services", value: data?.kpis.activeServices ?? 0, tone: "text-emerald-300" },
          { label: "Unpaid Invoices", value: data?.kpis.unpaidInvoices ?? 0, tone: "text-amber-300" },
          { label: "Revenue (INR)", value: `₹${(data?.kpis.paidRevenueInr ?? 0).toLocaleString("en-IN")}`, tone: "text-sky-300" },
          { label: "Open Tickets", value: data?.kpis.openTickets ?? 0, tone: "text-indigo-300" },
        ].map((kpi) => (
          <div key={kpi.label} className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">{kpi.label}</p>
            <p className={`text-xl font-bold mt-1 tabular-nums truncate ${kpi.tone}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Section Tabs + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full rounded-xl border border-white/[0.08] bg-[#050505] p-1">
          {[
            { id: "members" as const, label: "Members", icon: Users },
            { id: "services" as const, label: "Services & Orders", icon: Server },
            { id: "invoices" as const, label: "Invoices & Gateways", icon: FileText },
            { id: "tickets" as const, label: "Support Inbox", icon: LifeBuoy },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSection(t.id);
                  setStatusFilter("all");
                }}
                className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  section === t.id ? "bg-[#5B87FF] text-white font-semibold" : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
          <div className="relative flex-1 sm:flex-none">
            <Search className="size-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, UID, ID…"
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/[0.08] bg-[#000000] pl-8 pr-3 py-2 sm:py-1.5 text-xs text-white placeholder:text-zinc-500 w-full sm:w-52"
            />
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 py-2 sm:py-1.5 text-xs text-white"
          >
            <option value="all">All Status</option>
            {section === "members" && (
              <>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="banned">Banned</option>
              </>
            )}
            {section === "services" && (
              <>
                <option value="active">Active</option>
                <option value="pending">Pending</option>
                <option value="suspended">Suspended</option>
                <option value="cancelled">Cancelled</option>
                <option value="terminated">Terminated</option>
              </>
            )}
            {section === "invoices" && (
              <>
                <option value="unpaid">Unpaid</option>
                <option value="overdue">Overdue</option>
                <option value="paid">Paid</option>
                <option value="refunded">Refunded</option>
                <option value="cancelled">Cancelled</option>
              </>
            )}
            {section === "tickets" && (
              <>
                <option value="open">Open</option>
                <option value="awaiting_reply">Awaiting Reply</option>
                <option value="answered">Answered</option>
                <option value="closed">Closed</option>
              </>
            )}
          </select>
        </div>
      </div>

      {loading && !data && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-8 text-center text-xs text-zinc-400">
          <Loader2 className="size-4 animate-spin inline mr-2" aria-hidden="true" /> Loading Admin Console…
        </div>
      )}

      {/* MEMBERS SECTION + INSPECTOR */}
      {data && section === "members" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className={`${selectedMember ? "xl:col-span-7" : "xl:col-span-12"} min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] overflow-hidden`}>
            <div tabIndex={0} role="region" aria-label="Members directory" className="spx-responsive-table-wrap">
              <table className="text-left text-xs">
                <thead className="bg-[#000000] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Role / Status</th>
                    <th className="px-4 py-3">Coins</th>
                    <th className="px-4 py-3">Services</th>
                    <th className="px-4 py-3">Spent</th>
                    <th className="px-4 py-3 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.members.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-zinc-400">
                        No members match your search.
                      </td>
                    </tr>
                  ) : (
                    data.members.map((m) => (
                      <tr
                        key={m.email}
                        className={`hover:bg-white/[0.03] ${selectedEmail === m.email ? "bg-[#5B87FF]/10" : ""}`}
                      >
                        <td data-label="Member" className="px-4 py-3">
                          <div className="min-w-0">
                            <div className="font-semibold text-white break-words">{m.fullName}</div>
                            <div className="text-[11px] text-zinc-400 font-mono break-all">#{m.uid} · {m.email}</div>
                          </div>
                        </td>
                        <td data-label="Role / Status" className="px-4 py-3 space-x-1">
                          <span className="rounded border border-white/[0.08] bg-[#050505] px-1.5 py-0.5 text-[10px] font-mono uppercase text-zinc-200">
                            {m.role}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass(m.status)}`}>
                            {m.status}
                          </span>
                        </td>
                        <td data-label="Coins" className="px-4 py-3 font-mono text-emerald-300 tabular-nums">
                          {m.coins.toLocaleString("en-IN")}
                        </td>
                        <td data-label="Services" className="px-4 py-3 text-zinc-200 tabular-nums">
                          {m.activeServicesCount}/{m.totalServicesCount}
                        </td>
                        <td data-label="Spent" className="px-4 py-3 font-mono text-zinc-200 tabular-nums">
                          ₹{m.totalSpentInr.toLocaleString("en-IN")}
                        </td>
                        <td data-label="Manage" className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEmail(m.email);
                              setInspectorTab("profile");
                            }}
                            className="rounded-md border border-[#5B87FF]/40 bg-[#5B87FF]/15 hover:bg-[#5B87FF]/25 px-2.5 py-1 text-[11px] font-semibold text-[#C7D2FE] cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedMember && (
            <aside className="xl:col-span-5 min-w-0 rounded-xl border border-white/[0.08] bg-[#050505] p-4 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] pb-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white truncate">{selectedMember.fullName}</h3>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">#{selectedMember.uid} · {selectedMember.email}</p>
                </div>
                <button type="button" onClick={() => setSelectedEmail(null)} aria-label="Close inspector" className="shrink-0 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 grid place-items-center p-1 text-zinc-400 hover:text-white cursor-pointer">
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-1">
                {(["profile", "credits", "services", "invoices", "tickets"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setInspectorTab(t)}
                    className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-md px-2.5 py-1.5 sm:py-1 text-[11px] font-medium capitalize cursor-pointer ${
                      inspectorTab === t ? "bg-[#5B87FF] text-white" : "bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {inspectorTab === "profile" && (
                <div className="space-y-3 text-xs">
                  <label className="block space-y-1">
                    <span className="text-zinc-400">Display Name</span>
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-1.5 text-white" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-400">Internal Admin Notes</span>
                    <textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="w-full rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-1.5 text-white resize-none" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void postAction(
                          { action: "update_member", email: selectedMember.email, fullName: editName, adminNotes: editNotes },
                          "Member profile saved.",
                          `save-profile-${selectedMember.email}`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B87FF] hover:bg-[#4B76EE] disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      {busyKey === `save-profile-${selectedMember.email}` && <Loader2 className="size-3 animate-spin" />}
                      <span>Save Profile</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void postAction(
                          {
                            action: "update_member",
                            email: selectedMember.email,
                            role: selectedMember.role === "admin" ? "client" : "admin",
                          },
                          `Role updated for ${selectedMember.email}.`,
                          `toggle-role-${selectedMember.email}`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0A0A0A] hover:bg-white/[0.06] disabled:opacity-50 px-3 py-1.5 text-xs text-zinc-200 cursor-pointer"
                    >
                      {busyKey === `toggle-role-${selectedMember.email}` && <Loader2 className="size-3 animate-spin" />}
                      <span>{selectedMember.role === "admin" ? "Demote to Client" : "Promote to Admin"}</span>
                    </button>
                  </div>

                  <div className="border-t border-white/[0.08] pt-3 space-y-2">
                    <p className="text-[11px] font-mono uppercase text-zinc-400">Account Governance</p>
                    <input
                      value={suspendReason}
                      onChange={(e) => setSuspendReason(e.target.value)}
                      placeholder="Suspension / ban reason (shown to user)"
                      className="w-full rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-1.5 text-white"
                    />
                    <div className="flex flex-wrap gap-2">
                      {(["active", "suspended", "banned"] as PaymenterMemberStatus[]).map((st) => {
                        const actionKey = `member-status-${selectedMember.email}-${st}`;
                        const label =
                          st === "active"
                            ? selectedMember.status === "banned"
                              ? "Unban / Activate"
                              : "Activate"
                            : st === "suspended"
                              ? "Suspend"
                              : "Ban";
                        return (
                          <button
                            key={st}
                            type="button"
                            disabled={isBusy || selectedMember.status === st}
                            onClick={() => handleMemberStatusChange(selectedMember.email, st)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${pillClass(st)}`}
                          >
                            {busyKey === actionKey ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : st === "active" ? (
                              <UserCheck className="size-3" />
                            ) : st === "banned" ? (
                              <Ban className="size-3" />
                            ) : (
                              <ShieldAlert className="size-3" />
                            )}
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {inspectorTab === "credits" && (
                <div className="space-y-3 text-xs">
                  <p className="text-zinc-300">
                    Current balance: <strong className="text-emerald-300 font-mono">{selectedMember.coins.toLocaleString("en-IN")} Coins</strong>
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select value={coinMode} onChange={(e) => setCoinMode(e.target.value as "add" | "subtract" | "set")} className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 py-1.5 text-white">
                      <option value="add">Add Coins</option>
                      <option value="subtract">Subtract Coins</option>
                      <option value="set">Set Exact Balance</option>
                    </select>
                    <input type="number" min={0} value={coinAmount} onChange={(e) => setCoinAmount(e.target.value)} className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/[0.08] bg-[#000000] px-2.5 py-1.5 text-white" />
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      const parsedAmt = Math.max(0, Math.floor(Number(coinAmount)));
                      if (!Number.isFinite(parsedAmt) || (coinMode !== "set" && parsedAmt <= 0)) {
                        toast("err", "Enter a valid positive coin amount.");
                        return;
                      }
                      void postAction(
                        { action: "adjust_member_coins", email: selectedMember.email, mode: coinMode, amount: parsedAmt },
                        `Credits adjusted for ${selectedMember.email}.`,
                        `adjust-coins-${selectedMember.email}`,
                      );
                    }}
                    className="min-h-[44px] sm:min-h-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-3 py-2 sm:py-1.5 text-xs font-semibold text-black cursor-pointer"
                  >
                    {busyKey === `adjust-coins-${selectedMember.email}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Coins className="size-3.5" aria-hidden="true" />
                    )}
                    <span>Apply Adjustment</span>
                  </button>
                </div>
              )}

              {inspectorTab === "services" && (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-3 space-y-2">
                    <p className="font-semibold text-white">Grant New Service</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select value={grantKey} onChange={(e) => setGrantKey(e.target.value)} className="min-h-[44px] sm:min-h-0 rounded border border-white/[0.08] bg-[#000000] px-2 py-1 text-white">
                        <option value="infra">Cloud Infra</option>
                        <option value="game">Game Hosting</option>
                        <option value="db">Cloud DB</option>
                        <option value="deploy">Deploy PaaS</option>
                        <option value="ai">AI Hosting</option>
                        <option value="shield">Shield WAF</option>
                        <option value="gateway">API Gateway</option>
                        <option value="dpdp">DPDP Suite</option>
                      </select>
                      <input value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="Plan name" className="min-h-[44px] sm:min-h-0 rounded border border-white/[0.08] bg-[#000000] px-2 py-1 text-white" />
                      <input type="number" min={0} value={grantPrice} onChange={(e) => setGrantPrice(e.target.value)} placeholder="INR price" className="min-h-[44px] sm:min-h-0 rounded border border-white/[0.08] bg-[#000000] px-2 py-1 text-white" />
                      <input type="number" min={1} value={grantDays} onChange={(e) => setGrantDays(e.target.value)} placeholder="Days" className="min-h-[44px] sm:min-h-0 rounded border border-white/[0.08] bg-[#000000] px-2 py-1 text-white" />
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                      <select value={grantCycle} onChange={(e) => setGrantCycle(e.target.value as PaymenterBillingCycle)} className="min-h-[44px] sm:min-h-0 rounded border border-white/[0.08] bg-[#000000] px-2 py-1 text-white">
                        <option value="monthly">Monthly</option>
                        <option value="quarterly">Quarterly</option>
                        <option value="annual">Annual</option>
                        <option value="one_time">One-Time</option>
                      </select>
                      <button
                        type="button"
                        disabled={isBusy || !grantName.trim()}
                        onClick={() =>
                          void postAction(
                            {
                              action: "grant_service",
                              email: selectedMember.email,
                              serviceKey: grantKey,
                              productName: grantName.trim(),
                              priceInr: Math.max(0, Number(grantPrice) || 0),
                              durationDays: Math.max(1, Number(grantDays) || 30),
                              billingCycle: grantCycle,
                            },
                            `Granted ${grantName.trim()} to ${selectedMember.email}.`,
                            `grant-service-${selectedMember.email}`,
                          )
                        }
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1 rounded bg-[#5B87FF] hover:bg-[#4B76EE] disabled:opacity-50 px-3 py-1.5 sm:py-1 text-xs font-semibold text-white cursor-pointer"
                      >
                        {busyKey === `grant-service-${selectedMember.email}` ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Plus className="size-3" aria-hidden="true" />
                        )}
                        <span>Grant Service</span>
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto">
                    {memberServices.length === 0 ? (
                      <p className="text-zinc-500 text-center py-4">No services on this account.</p>
                    ) : (
                      memberServices.map((s) => (
                        <div key={s.id} className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-2.5 space-y-2">
                          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">{s.productName}</p>
                              <p className="text-[10px] text-zinc-400">{s.status} · Due {fmtDate(s.nextDueDate)}</p>
                              {s.cancellationReason && (
                                <p className="text-[10px] text-amber-300 mt-0.5 break-words">
                                  Cancel note: {s.cancellationReason}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleServiceAction(s, "active", {
                                    extendDays: 30,
                                    label: `Extended "${s.productName}" by 30 days.`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 px-1.5 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                              >
                                {busyKey === `svc-${s.id}-active-ext30` && <Loader2 className="size-2.5 animate-spin" />}
                                +30d
                              </button>
                              {s.status === "pending" && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleServiceAction(s, "active", {
                                      label: `Activated "${s.productName}".`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 px-1.5 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-active` && <Loader2 className="size-2.5 animate-spin" />}
                                  Activate
                                </button>
                              )}
                              {s.status === "active" && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleServiceAction(s, "suspended", {
                                      label: `Suspended "${s.productName}".`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 px-1.5 py-0.5 text-[10px] text-amber-300 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-suspended` && <Loader2 className="size-2.5 animate-spin" />}
                                  Suspend
                                </button>
                              )}
                              {s.status === "suspended" && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleServiceAction(s, "active", {
                                      label: `Unsuspended "${s.productName}".`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 px-1.5 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-active` && <Loader2 className="size-2.5 animate-spin" />}
                                  Unsuspend
                                </button>
                              )}
                              {s.status !== "terminated" && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleServiceAction(s, "terminated", {
                                      label: `Terminated "${s.productName}".`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 px-1.5 py-0.5 text-[10px] text-rose-300 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-terminated` && <Loader2 className="size-2.5 animate-spin" />}
                                  Terminate
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === "invoices" && (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input value={invDesc} onChange={(e) => setInvDesc(e.target.value)} placeholder="Line item description" className="min-h-[44px] sm:min-h-0 flex-1 rounded border border-white/[0.08] bg-[#000000] px-2.5 py-1.5 sm:py-1 text-white" />
                    <input type="number" min={0} value={invAmount} onChange={(e) => setInvAmount(e.target.value)} className="min-h-[44px] sm:min-h-0 w-full sm:w-24 rounded border border-white/[0.08] bg-[#000000] px-2.5 py-1.5 sm:py-1 text-white" />
                    <button
                      type="button"
                      disabled={isBusy || !invDesc.trim()}
                      onClick={async () => {
                        const ok = await postAction(
                          { action: "create_invoice", email: selectedMember.email, description: invDesc.trim(), amountInr: Math.max(0, Number(invAmount) || 0) },
                          "Custom invoice created.",
                          `create-inv-${selectedMember.email}`,
                        );
                        if (ok) setInvDesc("");
                      }}
                      className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1 rounded bg-[#5B87FF] hover:bg-[#4B76EE] disabled:opacity-50 px-3 py-1.5 sm:py-1 font-semibold text-white cursor-pointer shrink-0"
                    >
                      {busyKey === `create-inv-${selectedMember.email}` && <Loader2 className="size-3 animate-spin" />}
                      <span>Create</span>
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {memberInvoices.length === 0 ? (
                      <p className="text-zinc-500 text-center py-4">No invoices for this member.</p>
                    ) : (
                      memberInvoices.map((inv) => (
                        <div key={inv.id} className="rounded-lg border border-white/[0.08] bg-[#0A0A0A] p-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-mono text-white">{inv.invoiceNumber} · ₹{inv.totalInr}</p>
                            <p className="text-[10px] text-zinc-400">{inv.status}</p>
                          </div>
                          {inv.status !== "paid" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void postAction(
                                  { action: "update_invoice", invoiceId: inv.id, invoiceAction: "mark_paid" },
                                  `Invoice ${inv.invoiceNumber} marked paid.`,
                                  `inv-${inv.id}-mark_paid`,
                                )
                              }
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 px-2 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                            >
                              {busyKey === `inv-${inv.id}-mark_paid` && <Loader2 className="size-2.5 animate-spin" />}
                              Mark Paid
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === "tickets" && (
                <div className="space-y-2 text-xs max-h-60 overflow-y-auto">
                  {memberTickets.length === 0 ? (
                    <p className="text-zinc-400">No tickets from this member.</p>
                  ) : (
                    memberTickets.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setActiveTicketId(t.id);
                          setSection("tickets");
                        }}
                        className="w-full text-left rounded-lg border border-white/[0.08] bg-[#0A0A0A] hover:bg-white/[0.05] p-2.5 cursor-pointer"
                      >
                        <div className="flex justify-between">
                          <span className="font-semibold text-white">#{t.ticketNumber} {t.subject}</span>
                          <span className={`rounded-full border px-2 py-0.2 text-[10px] ${pillClass(t.status)}`}>{t.status}</span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}

      {/* SERVICES SECTION */}
      {data && section === "services" && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] overflow-hidden">
          <div tabIndex={0} role="region" aria-label="All services table" className="spx-responsive-table-wrap">
            <table className="text-left text-xs">
              <thead className="bg-[#000000] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-4 py-3">Service</th>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Due</th>
                  <th className="px-4 py-3 text-right">Lifecycle Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {data.services.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-zinc-400">
                      No services match your filter.
                    </td>
                  </tr>
                ) : (
                  data.services.map((s) => {
                    const hasPendingCancellation =
                      s.status === "cancelled" ||
                      (Boolean(s.cancellationReason) && s.status !== "terminated");
                    return (
                      <tr key={s.id} className="hover:bg-white/[0.02]">
                        <td data-label="Service" className="px-4 py-3">
                          <div className="font-semibold text-white">{s.productName}</div>
                          <div className="text-[11px] font-mono text-zinc-500">{s.serviceKey} · ₹{s.priceInr}/{s.billingCycle}</div>
                          {s.cancellationReason && (
                            <div className="mt-1 inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                              Cancellation: {s.cancellationReason}
                            </div>
                          )}
                        </td>
                        <td data-label="Member" className="px-4 py-3 font-mono text-zinc-300 break-all">{s.userEmail}</td>
                        <td data-label="Status" className="px-4 py-3">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass(s.status)}`}>{s.status}</span>
                        </td>
                        <td data-label="Due" className="px-4 py-3 text-zinc-400">{fmtDate(s.nextDueDate)}</td>
                        <td data-label="Lifecycle" className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {hasPendingCancellation && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    if (
                                      !window.confirm(
                                        `Approve cancellation and TERMINATE "${s.productName}" (${s.serviceKey}) for ${s.userEmail}?\n\nThis will tear down any live VPS / Game Server / Database linked to this service and cannot be undone.`,
                                      )
                                    ) {
                                      return;
                                    }
                                    void postAction(
                                      {
                                        action: "approve_cancellation",
                                        serviceId: s.id,
                                        terminateBackend: true,
                                        reason: s.cancellationReason || "Cancellation approved by admin",
                                      },
                                      `Approved cancellation & terminated "${s.productName}".`,
                                      `svc-${s.id}-approve-cancel`,
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 px-2 py-1 text-[10px] font-semibold text-rose-200 disabled:opacity-40 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-approve-cancel` ? (
                                    <Loader2 className="size-3 animate-spin" />
                                  ) : (
                                    <Check className="size-3" />
                                  )}
                                  Approve Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleServiceAction(s, "active", {
                                      cancellationReason: "",
                                      label: `Rejected cancellation & restored "${s.productName}" to active.`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-2 py-1 text-[10px] font-semibold text-emerald-200 disabled:opacity-40 cursor-pointer"
                                >
                                  {busyKey === `svc-${s.id}-active` ? (
                                    <Loader2 className="size-3 animate-spin" />
                                  ) : (
                                    <X className="size-3" />
                                  )}
                                  Reject Cancel
                                </button>
                              </>
                            )}
                            {!hasPendingCancellation && (s.status === "pending" || s.status === "suspended") && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleServiceAction(s, "active", {
                                    label:
                                      s.status === "suspended"
                                        ? `Unsuspended "${s.productName}".`
                                        : `Activated "${s.productName}".`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-2 py-1 text-[10px] font-semibold text-emerald-200 disabled:opacity-40 cursor-pointer"
                              >
                                {busyKey === `svc-${s.id}-active` && <Loader2 className="size-3 animate-spin" />}
                                {s.status === "suspended" ? "Unsuspend" : "Activate"}
                              </button>
                            )}
                            {s.status === "active" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleServiceAction(s, "suspended", {
                                    label: `Suspended "${s.productName}".`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[10px] font-semibold text-amber-200 disabled:opacity-40 cursor-pointer"
                              >
                                {busyKey === `svc-${s.id}-suspended` && <Loader2 className="size-3 animate-spin" />}
                                Suspend
                              </button>
                            )}
                            {s.status !== "terminated" && !hasPendingCancellation && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleServiceAction(s, "terminated", {
                                    label: `Terminated "${s.productName}".`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 px-2 py-1 text-[10px] font-semibold text-rose-200 disabled:opacity-40 cursor-pointer"
                              >
                                {busyKey === `svc-${s.id}-terminated` ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Trash2 className="size-3" />
                                )}
                                Terminate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INVOICES & GATEWAYS */}
      {data && section === "invoices" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.gateways.map((gw) => (
              <div key={gw.id} className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <CreditCard className="size-3.5 text-[#93B4FF]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-white">{gw.name}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{gw.configHint}</p>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void postAction(
                      { action: "toggle_gateway", gatewayId: gw.id, enabled: !gw.enabled },
                      `${gw.name} ${!gw.enabled ? "enabled" : "disabled"}.`,
                      `gw-${gw.id}`,
                    )
                  }
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50 cursor-pointer ${
                    gw.enabled ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-white/15 bg-white/[0.04] text-zinc-400"
                  }`}
                >
                  {busyKey === `gw-${gw.id}` && <Loader2 className="size-2.5 animate-spin" />}
                  {gw.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] overflow-hidden">
            <div tabIndex={0} role="region" aria-label="All invoices table" className="spx-responsive-table-wrap">
              <table className="text-left text-xs">
                <thead className="bg-[#000000] text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.invoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-zinc-400">
                        No invoices match your filter.
                      </td>
                    </tr>
                  ) : (
                    data.invoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-white/[0.02]">
                        <td data-label="Invoice" className="px-4 py-3 font-mono text-white break-all">{inv.invoiceNumber}</td>
                        <td data-label="Member" className="px-4 py-3 font-mono text-zinc-300 break-all">{inv.userEmail}</td>
                        <td data-label="Amount" className="px-4 py-3 font-semibold text-white">₹{inv.totalInr.toLocaleString("en-IN")}</td>
                        <td data-label="Status" className="px-4 py-3">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass(inv.status)}`}>{inv.status}</span>
                        </td>
                        <td data-label="Actions" className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {inv.status !== "paid" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void postAction(
                                    { action: "update_invoice", invoiceId: inv.id, invoiceAction: "mark_paid" },
                                    `Invoice ${inv.invoiceNumber} marked paid.`,
                                    `inv-${inv.id}-mark_paid`,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 px-2 py-1 text-[10px] font-semibold text-emerald-300 cursor-pointer"
                              >
                                {busyKey === `inv-${inv.id}-mark_paid` && <Loader2 className="size-2.5 animate-spin" />}
                                Mark Paid
                              </button>
                            )}
                            {inv.status === "paid" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  if (!window.confirm(`Refund invoice ${inv.invoiceNumber} (₹${inv.totalInr.toLocaleString("en-IN")}) to ${inv.userEmail}'s wallet?`)) return;
                                  void postAction(
                                    { action: "update_invoice", invoiceId: inv.id, invoiceAction: "refund" },
                                    `Invoice ${inv.invoiceNumber} refunded to wallet.`,
                                    `inv-${inv.id}-refund`,
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 px-2 py-1 text-[10px] font-semibold text-amber-300 cursor-pointer"
                              >
                                {busyKey === `inv-${inv.id}-refund` && <Loader2 className="size-2.5 animate-spin" />}
                                Refund
                              </button>
                            )}
                            {inv.status !== "cancelled" && inv.status !== "refunded" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void postAction(
                                    { action: "update_invoice", invoiceId: inv.id, invoiceAction: "cancel" },
                                    `Invoice ${inv.invoiceNumber} cancelled.`,
                                    `inv-${inv.id}-cancel`,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 px-2 py-1 text-[10px] font-semibold text-rose-300 cursor-pointer"
                              >
                                {busyKey === `inv-${inv.id}-cancel` && <Loader2 className="size-2.5 animate-spin" />}
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUPPORT INBOX */}
      {data && section === "tickets" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3 space-y-2 max-h-[500px] overflow-y-auto">
            {data.tickets.length === 0 ? (
              <p className="text-xs text-zinc-400 p-6 text-center">Support inbox is empty.</p>
            ) : (
              data.tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTicketId(t.id)}
                  className={`w-full text-left rounded-lg border p-3 cursor-pointer ${
                    activeTicket?.id === t.id ? "border-[#5B87FF]/55 bg-[#5B87FF]/10" : "border-white/[0.08] bg-[#050505]"
                  }`}
                >
                  <div className="flex flex-wrap justify-between gap-1 text-[10px] font-mono text-zinc-400">
                    <span className="break-all">#{t.ticketNumber} · {t.userEmail}</span>
                    <span className={`shrink-0 rounded-full border px-2 py-0.2 uppercase ${pillClass(t.status)}`}>{t.status}</span>
                  </div>
                  <p className="text-xs font-semibold text-white mt-1 truncate">{t.subject}</p>
                </button>
              ))
            )}
          </div>
          <div className="lg:col-span-7 min-w-0 rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 flex flex-col min-h-[360px]">
            {!activeTicket ? (
              <p className="m-auto text-xs text-zinc-500">Select a ticket to reply.</p>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-white/[0.08] pb-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white break-words">#{activeTicket.ticketNumber} — {activeTicket.subject}</h3>
                    <p className="text-[11px] text-zinc-400 break-all">{activeTicket.userEmail} · {activeTicket.department}</p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void postAction(
                        {
                          action: "update_ticket",
                          ticketId: activeTicket.id,
                          status: activeTicket.status === "closed" ? "open" : "closed",
                        },
                        `Ticket #${activeTicket.ticketNumber} ${activeTicket.status === "closed" ? "reopened" : "closed"}.`,
                        `ticket-toggle-${activeTicket.id}`,
                      )
                    }
                    className="self-start shrink-0 min-h-[36px] sm:min-h-0 inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#050505] hover:bg-white/[0.06] disabled:opacity-40 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                  >
                    {busyKey === `ticket-toggle-${activeTicket.id}` && <Loader2 className="size-3 animate-spin" />}
                    <span>{activeTicket.status === "closed" ? "Reopen" : "Close"}</span>
                  </button>
                </div>
                <div className="flex-1 space-y-2 py-3 overflow-y-auto overflow-x-auto max-h-72">
                  {activeTicket.messages.map((m) => (
                    <div key={m.id} className={`rounded-lg border p-2.5 text-xs ${m.senderRole === "admin" ? "border-[#5B87FF]/35 bg-[#5B87FF]/10 ml-2 sm:ml-4" : "border-white/[0.08] bg-[#050505] mr-2 sm:mr-4"}`}>
                      <div className="flex flex-wrap justify-between gap-1 text-[10px] font-mono text-zinc-400 mb-1">
                        <span>{m.senderName} ({m.senderRole})</span>
                        <span>{fmtDate(m.createdAt)}</span>
                      </div>
                      <p className="text-zinc-200 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!staffReply.trim()) return;
                    const ok = await postAction(
                      { action: "reply_ticket", ticketId: activeTicket.id, message: staffReply.trim() },
                      "Staff reply sent.",
                      `ticket-reply-${activeTicket.id}`,
                    );
                    if (ok) setStaffReply("");
                  }}
                  className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row gap-2"
                >
                  <input value={staffReply} onChange={(e) => setStaffReply(e.target.value)} placeholder="Reply as SparrowX Staff…" className="min-h-[44px] sm:min-h-0 flex-1 rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-2 text-xs text-white" />
                  <button type="submit" disabled={isBusy || !staffReply.trim()} className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1 rounded-lg bg-[#5B87FF] hover:bg-[#4B76EE] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    {busyKey === `ticket-reply-${activeTicket.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="size-3.5" aria-hidden="true" />
                    )}
                    <span>Reply</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
