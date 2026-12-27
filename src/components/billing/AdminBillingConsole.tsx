import React, { useCallback, useEffect, useState } from "react";
import {
  Ban,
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
  UserCheck,
  Users,
  X,
} from "lucide-react";
import type {
  BillingAutomationReport,
  PaymenterAdminMemberSummary,
  PaymenterBillingCycle,
  PaymenterGatewayConfig,
  PaymenterInvoice,
  PaymenterMemberStatus,
  PaymenterService,
  PaymenterServiceStatus,
  PaymenterTicket,
} from "@/lib/server/paymenter-engine.server";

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
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "open":
    case "pending":
    case "awaiting_reply":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    case "unpaid":
    case "high":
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

export function AdminBillingConsole({
  initialSection = "members",
}: {
  initialSection?: AdminBillingSection;
}) {
  const [section, setSection] = useState<AdminBillingSection>(initialSection);
  const [data, setData] = useState<AdminConsolePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [cronReport, setCronReport] = useState<BillingAutomationReport | null>(null);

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

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const toast = (tone: "ok" | "err", text: string) => {
    setNotice({ tone, text });
    window.setTimeout(() => setNotice(null), 5000);
  };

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
      const json = (await res.json()) as AdminConsolePayload & { error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Unable to load Admin Console.");
      }
      setData(json);
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }, [section, search, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const postAction = async (payload: Record<string, unknown>, okMessage: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/members", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; report?: BillingAutomationReport };
      if (!res.ok || !json.ok) throw new Error(json.error || "Action failed.");
      if (json.report) setCronReport(json.report);
      toast("ok", okMessage);
      await loadData();
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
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
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-foreground">
            Admin Console — Members, Billing &amp; Support
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage member accounts, active services, invoices, payment gateways, renewals, and support tickets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void postAction({ action: "run_billing_cron" }, "Renewal & suspension cycle finished.")}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black px-3 py-2 sm:py-1.5 text-xs font-semibold cursor-pointer"
          >
            <Play className="size-3.5" aria-hidden="true" />
            <span>Run Renewal Cycle</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-border bg-card hover:bg-muted px-3 py-2 sm:py-1.5 text-xs text-foreground cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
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
          { label: "Members", value: data?.kpis.totalMembers ?? 0, tone: "text-foreground" },
          { label: "Suspended", value: data?.kpis.suspendedMembers ?? 0, tone: "text-rose-500 dark:text-rose-300" },
          { label: "Active Services", value: data?.kpis.activeServices ?? 0, tone: "text-emerald-600 dark:text-emerald-300" },
          { label: "Unpaid Invoices", value: data?.kpis.unpaidInvoices ?? 0, tone: "text-amber-600 dark:text-amber-300" },
          { label: "Revenue (INR)", value: `₹${(data?.kpis.paidRevenueInr ?? 0).toLocaleString("en-IN")}`, tone: "text-sky-600 dark:text-sky-300" },
          { label: "Open Tickets", value: data?.kpis.openTickets ?? 0, tone: "text-indigo-600 dark:text-indigo-300" },
        ].map((kpi) => (
          <div key={kpi.label} className="min-w-0 rounded-xl border border-border bg-card p-3.5 shadow-sm">
            <p className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">{kpi.label}</p>
            <p className={`text-xl font-bold mt-1 tabular-nums truncate ${kpi.tone}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Section Tabs + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full rounded-xl border border-border bg-muted/60 p-1">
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
                  section === t.id ? "bg-[#5B87FF] text-white font-semibold" : "text-muted-foreground hover:bg-background hover:text-foreground"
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
            <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, UID, ID…"
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-border bg-background pl-8 pr-3 py-2 sm:py-1.5 text-xs text-foreground w-full sm:w-52"
            />
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-lg border border-border bg-background px-2.5 py-2 sm:py-1.5 text-xs text-foreground"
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
        <div className="rounded-xl border border-white/10 bg-[#0A0A0A] p-8 text-center text-xs text-zinc-400">
          <Loader2 className="size-4 animate-spin inline mr-2" aria-hidden="true" /> Loading Admin Console…
        </div>
      )}

      {/* MEMBERS SECTION + INSPECTOR */}
      {data && section === "members" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className={`${selectedMember ? "xl:col-span-7" : "xl:col-span-12"} min-w-0 rounded-xl border border-border bg-card overflow-hidden shadow-sm`}>
            <div tabIndex={0} role="region" aria-label="Members directory" className="spx-responsive-table-wrap">
              <table className="text-left text-xs">
                <thead className="bg-muted/70 text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Role / Status</th>
                    <th className="px-4 py-3">Coins</th>
                    <th className="px-4 py-3">Services</th>
                    <th className="px-4 py-3">Spent</th>
                    <th className="px-4 py-3 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.members.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        No members match your search.
                      </td>
                    </tr>
                  ) : (
                    data.members.map((m) => (
                      <tr
                        key={m.email}
                        className={`hover:bg-muted/40 ${selectedEmail === m.email ? "bg-[#5B87FF]/10" : ""}`}
                      >
                        <td data-label="Member" className="px-4 py-3">
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground break-words">{m.fullName}</div>
                            <div className="text-[11px] text-muted-foreground font-mono break-all">#{m.uid} · {m.email}</div>
                          </div>
                        </td>
                        <td data-label="Role / Status" className="px-4 py-3 space-x-1">
                          <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-mono uppercase text-foreground">
                            {m.role}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass(m.status)}`}>
                            {m.status}
                          </span>
                        </td>
                        <td data-label="Coins" className="px-4 py-3 font-mono text-emerald-600 dark:text-emerald-300 tabular-nums">
                          {m.coins.toLocaleString("en-IN")}
                        </td>
                        <td data-label="Services" className="px-4 py-3 text-foreground tabular-nums">
                          {m.activeServicesCount}/{m.totalServicesCount}
                        </td>
                        <td data-label="Spent" className="px-4 py-3 font-mono text-foreground tabular-nums">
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
            <aside className="xl:col-span-5 min-w-0 rounded-xl border border-[#5B87FF]/30 bg-[#080808] p-4 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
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
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full rounded-lg border border-white/15 bg-[#000000] px-3 py-1.5 text-white" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-zinc-400">Internal Admin Notes</span>
                    <textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="w-full rounded-lg border border-white/15 bg-[#000000] px-3 py-1.5 text-white resize-none" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void postAction(
                          { action: "update_member", email: selectedMember.email, fullName: editName, adminNotes: editNotes },
                          "Member profile saved.",
                        )
                      }
                      className="rounded-lg bg-[#5B87FF] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      Save Profile
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void postAction(
                          {
                            action: "update_member",
                            email: selectedMember.email,
                            role: selectedMember.role === "admin" ? "client" : "admin",
                          },
                          `Role updated.`,
                        )
                      }
                      className="rounded-lg border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-200 cursor-pointer"
                    >
                      {selectedMember.role === "admin" ? "Demote to Client" : "Promote to Admin"}
                    </button>
                  </div>

                  <div className="border-t border-white/10 pt-3 space-y-2">
                    <p className="text-[11px] font-mono uppercase text-zinc-400">Account Governance</p>
                    <input
                      value={suspendReason}
                      onChange={(e) => setSuspendReason(e.target.value)}
                      placeholder="Suspension / ban reason (shown to user)"
                      className="w-full rounded-lg border border-white/15 bg-[#000000] px-3 py-1.5 text-white"
                    />
                    <div className="flex flex-wrap gap-2">
                      {(["active", "suspended", "banned"] as PaymenterMemberStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busy || selectedMember.status === st}
                          onClick={() =>
                            void postAction(
                              { action: "set_member_status", email: selectedMember.email, status: st, reason: suspendReason },
                              `Member marked ${st}.`,
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold capitalize cursor-pointer disabled:opacity-40 ${pillClass(st)}`}
                        >
                          {st === "active" ? <UserCheck className="size-3" /> : st === "banned" ? <Ban className="size-3" /> : <ShieldAlert className="size-3" />}
                          <span>{st}</span>
                        </button>
                      ))}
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
                    <select value={coinMode} onChange={(e) => setCoinMode(e.target.value as "add" | "subtract" | "set")} className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/15 bg-[#000000] px-2.5 py-1.5 text-white">
                      <option value="add">Add Coins</option>
                      <option value="subtract">Subtract Coins</option>
                      <option value="set">Set Exact Balance</option>
                    </select>
                    <input type="number" min={0} value={coinAmount} onChange={(e) => setCoinAmount(e.target.value)} className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/15 bg-[#000000] px-2.5 py-1.5 text-white" />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void postAction(
                        { action: "adjust_member_coins", email: selectedMember.email, mode: coinMode, amount: Number(coinAmount) },
                        "Member credits updated.",
                      )
                    }
                    className="min-h-[44px] sm:min-h-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-2 sm:py-1.5 text-xs font-semibold text-black cursor-pointer"
                  >
                    <Coins className="size-3.5" aria-hidden="true" />
                    <span>Apply Adjustment</span>
                  </button>
                </div>
              )}

              {inspectorTab === "services" && (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-2">
                    <p className="font-semibold text-white">Grant New Service</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select value={grantKey} onChange={(e) => setGrantKey(e.target.value)} className="min-h-[44px] sm:min-h-0 rounded border border-white/15 bg-[#000000] px-2 py-1 text-white">
                        <option value="infra">Cloud Infra</option>
                        <option value="game">Game Hosting</option>
                        <option value="db">Cloud DB</option>
                        <option value="deploy">Deploy PaaS</option>
                        <option value="ai">AI Hosting</option>
                        <option value="shield">Shield WAF</option>
                        <option value="gateway">API Gateway</option>
                        <option value="dpdp">DPDP Suite</option>
                      </select>
                      <input value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="Plan name" className="min-h-[44px] sm:min-h-0 rounded border border-white/15 bg-[#000000] px-2 py-1 text-white" />
                      <input type="number" value={grantPrice} onChange={(e) => setGrantPrice(e.target.value)} placeholder="INR price" className="min-h-[44px] sm:min-h-0 rounded border border-white/15 bg-[#000000] px-2 py-1 text-white" />
                      <input type="number" value={grantDays} onChange={(e) => setGrantDays(e.target.value)} placeholder="Days" className="min-h-[44px] sm:min-h-0 rounded border border-white/15 bg-[#000000] px-2 py-1 text-white" />
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                      <select value={grantCycle} onChange={(e) => setGrantCycle(e.target.value as PaymenterBillingCycle)} className="min-h-[44px] sm:min-h-0 rounded border border-white/15 bg-[#000000] px-2 py-1 text-white">
                        <option value="monthly">Monthly</option>
                        <option value="quarterly">Quarterly</option>
                        <option value="annual">Annual</option>
                        <option value="one_time">One-Time</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void postAction(
                            {
                              action: "grant_service",
                              email: selectedMember.email,
                              serviceKey: grantKey,
                              productName: grantName,
                              priceInr: Number(grantPrice),
                              durationDays: Number(grantDays),
                              billingCycle: grantCycle,
                            },
                            `Granted ${grantName}.`,
                          )
                        }
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1 rounded bg-[#5B87FF] px-3 py-1.5 sm:py-1 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Plus className="size-3" aria-hidden="true" /> Grant
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {memberServices.map((s) => (
                      <div key={s.id} className="rounded-lg border border-white/10 bg-white/[0.02] p-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{s.productName}</p>
                          <p className="text-[10px] text-zinc-400">{s.status} · Due {fmtDate(s.nextDueDate)}</p>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <button type="button" onClick={() => void postAction({ action: "update_service", serviceId: s.id, status: "active", extendDays: 30 }, "Extended 30d.")} className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300 cursor-pointer">+30d</button>
                          <button type="button" onClick={() => void postAction({ action: "update_service", serviceId: s.id, status: s.status === "suspended" ? "active" : "suspended" }, "Service updated.")} className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300 cursor-pointer">{s.status === "suspended" ? "Resume" : "Suspend"}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {inspectorTab === "invoices" && (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input value={invDesc} onChange={(e) => setInvDesc(e.target.value)} placeholder="Line item description" className="min-h-[44px] sm:min-h-0 flex-1 rounded border border-white/15 bg-[#000000] px-2.5 py-1.5 sm:py-1 text-white" />
                    <input type="number" value={invAmount} onChange={(e) => setInvAmount(e.target.value)} className="min-h-[44px] sm:min-h-0 w-full sm:w-24 rounded border border-white/15 bg-[#000000] px-2.5 py-1.5 sm:py-1 text-white" />
                    <button
                      type="button"
                      disabled={busy || !invDesc.trim()}
                      onClick={() => {
                        void postAction(
                          { action: "create_invoice", email: selectedMember.email, description: invDesc, amountInr: Number(invAmount) },
                          "Custom invoice created.",
                        );
                        setInvDesc("");
                      }}
                      className="min-h-[44px] sm:min-h-0 rounded bg-[#5B87FF] px-3 py-1.5 sm:py-1 font-semibold text-white cursor-pointer shrink-0"
                    >
                      Create
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {memberInvoices.map((inv) => (
                      <div key={inv.id} className="rounded-lg border border-white/10 bg-white/[0.02] p-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-white">{inv.invoiceNumber} · ₹{inv.totalInr}</p>
                          <p className="text-[10px] text-zinc-400">{inv.status}</p>
                        </div>
                        {inv.status !== "paid" && (
                          <button type="button" onClick={() => void postAction({ action: "update_invoice", invoiceId: inv.id, invoiceAction: "mark_paid" }, "Marked paid.")} className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300 cursor-pointer">Mark Paid</button>
                        )}
                      </div>
                    ))}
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
                        className="w-full text-left rounded-lg border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] p-2.5 cursor-pointer"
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
        <div className="rounded-xl border border-white/10 bg-[#0A0A0A] overflow-hidden">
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
                {data.services.map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.02]">
                    <td data-label="Service" className="px-4 py-3">
                      <div className="font-semibold text-white">{s.productName}</div>
                      <div className="text-[11px] font-mono text-zinc-500">{s.serviceKey} · ₹{s.priceInr}/{s.billingCycle}</div>
                    </td>
                    <td data-label="Member" className="px-4 py-3 font-mono text-zinc-300 break-all">{s.userEmail}</td>
                    <td data-label="Status" className="px-4 py-3">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${pillClass(s.status)}`}>{s.status}</span>
                    </td>
                    <td data-label="Due" className="px-4 py-3 text-zinc-400">{fmtDate(s.nextDueDate)}</td>
                    <td data-label="Lifecycle" className="px-4 py-3 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {(["active", "suspended", "terminated"] as PaymenterServiceStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={busy || s.status === st}
                            onClick={() => void postAction({ action: "update_service", serviceId: s.id, status: st }, `Service marked ${st}.`)}
                            className="rounded border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] px-2 py-1 text-[10px] capitalize text-zinc-200 disabled:opacity-40 cursor-pointer"
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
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
              <div key={gw.id} className="rounded-xl border border-white/10 bg-[#0A0A0A] p-4 flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <CreditCard className="size-3.5 text-[#93B4FF]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-white">{gw.name}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{gw.configHint}</p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void postAction(
                      { action: "toggle_gateway", gatewayId: gw.id, enabled: !gw.enabled },
                      `${gw.name} ${!gw.enabled ? "enabled" : "disabled"}.`,
                    )
                  }
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold cursor-pointer ${
                    gw.enabled ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-white/15 bg-white/[0.04] text-zinc-400"
                  }`}
                >
                  {gw.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0A0A0A] overflow-hidden">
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
                  {data.invoices.map((inv) => (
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
                            <button type="button" onClick={() => void postAction({ action: "update_invoice", invoiceId: inv.id, invoiceAction: "mark_paid" }, "Invoice marked paid.")} className="rounded bg-emerald-500/20 px-2 py-1 text-[10px] font-semibold text-emerald-300 cursor-pointer">Mark Paid</button>
                          )}
                          {inv.status === "paid" && (
                            <button type="button" onClick={() => void postAction({ action: "update_invoice", invoiceId: inv.id, invoiceAction: "refund" }, "Invoice refunded to wallet.")} className="rounded bg-amber-500/20 px-2 py-1 text-[10px] font-semibold text-amber-300 cursor-pointer">Refund</button>
                          )}
                          {inv.status !== "cancelled" && inv.status !== "refunded" && (
                            <button type="button" onClick={() => void postAction({ action: "update_invoice", invoiceId: inv.id, invoiceAction: "cancel" }, "Invoice cancelled.")} className="rounded bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-300 cursor-pointer">Cancel</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUPPORT INBOX */}
      {data && section === "tickets" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 min-w-0 rounded-xl border border-white/10 bg-[#0A0A0A] p-3 space-y-2 max-h-[500px] overflow-y-auto">
            {data.tickets.length === 0 ? (
              <p className="text-xs text-zinc-400 p-6 text-center">Support inbox is empty.</p>
            ) : (
              data.tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTicketId(t.id)}
                  className={`w-full text-left rounded-lg border p-3 cursor-pointer ${
                    activeTicket?.id === t.id ? "border-[#5B87FF]/55 bg-[#5B87FF]/10" : "border-white/10 bg-white/[0.02]"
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
          <div className="lg:col-span-7 min-w-0 rounded-xl border border-white/10 bg-[#0A0A0A] p-4 flex flex-col min-h-[360px]">
            {!activeTicket ? (
              <p className="m-auto text-xs text-zinc-500">Select a ticket to reply.</p>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-white/10 pb-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white break-words">#{activeTicket.ticketNumber} — {activeTicket.subject}</h3>
                    <p className="text-[11px] text-zinc-400 break-all">{activeTicket.userEmail} · {activeTicket.department}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void postAction(
                        {
                          action: "update_ticket",
                          ticketId: activeTicket.id,
                          status: activeTicket.status === "closed" ? "open" : "closed",
                        },
                        "Ticket status updated.",
                      )
                    }
                    className="self-start shrink-0 min-h-[36px] sm:min-h-0 rounded border border-white/15 px-2.5 py-1 text-[11px] text-zinc-200 cursor-pointer"
                  >
                    {activeTicket.status === "closed" ? "Reopen" : "Close"}
                  </button>
                </div>
                <div className="flex-1 space-y-2 py-3 overflow-y-auto overflow-x-auto max-h-72">
                  {activeTicket.messages.map((m) => (
                    <div key={m.id} className={`rounded-lg border p-2.5 text-xs ${m.senderRole === "admin" ? "border-[#5B87FF]/35 bg-[#5B87FF]/10 ml-2 sm:ml-4" : "border-white/10 bg-white/[0.03] mr-2 sm:mr-4"}`}>
                      <div className="flex flex-wrap justify-between gap-1 text-[10px] font-mono text-zinc-400 mb-1">
                        <span>{m.senderName} ({m.senderRole})</span>
                        <span>{fmtDate(m.createdAt)}</span>
                      </div>
                      <p className="text-zinc-200 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!staffReply.trim()) return;
                    void postAction({ action: "reply_ticket", ticketId: activeTicket.id, message: staffReply }, "Staff reply sent.");
                    setStaffReply("");
                  }}
                  className="pt-3 border-t border-white/10 flex flex-col sm:flex-row gap-2"
                >
                  <input value={staffReply} onChange={(e) => setStaffReply(e.target.value)} placeholder="Reply as SparrowX Staff…" className="min-h-[44px] sm:min-h-0 flex-1 rounded-lg border border-white/15 bg-[#000000] px-3 py-2 text-xs text-white" />
                  <button type="submit" disabled={busy || !staffReply.trim()} className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1 rounded-lg bg-[#5B87FF] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    <Send className="size-3.5" aria-hidden="true" /> Reply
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
