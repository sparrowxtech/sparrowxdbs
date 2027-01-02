import React, { useCallback, useEffect, useState } from "react";
import {
  Ban,
  CheckCircle2,
  Coins,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import type { UnifiedClientOverview } from "@/services/platform/server/unified-client-services.server";
import type {
  ClientBillingDashboardData,
  PaymenterAdminMemberSummary,
  PaymenterMemberProfile,
} from "@/services/billing/server/paymenter-engine.server";

interface FreeServerQuickItem {
  id: string;
  serverName: string;
  planName: string;
  eggName: string;
  status: string;
  nextRenewAt?: string;
  pteroIdentifier?: string;
  warnings?: number;
}

interface LookupSelectedPayload {
  member: PaymenterAdminMemberSummary | null;
  profile: PaymenterMemberProfile;
  overview: UnifiedClientOverview;
  billing: ClientBillingDashboardData;
  freeServers: FreeServerQuickItem[];
}

interface LookupResponse {
  ok: boolean;
  error?: string;
  members?: PaymenterAdminMemberSummary[];
  kpis?: {
    totalMembers: number;
    activeServices: number;
    unpaidInvoices: number;
    openTickets: number;
    freeServersCount: number;
  };
  selected?: LookupSelectedPayload | null;
}

export interface AdminQuickClientInspectorProps {
  /** Pass true when parent dashboard already verified admin role; skips extra auth check. */
  isAdmin?: boolean;
  /** Set true on dashboards without a local role flag so this widget checks /api/auth/master-sso once. */
  autoDetectAdmin?: boolean;
}

export function AdminQuickClientInspector({
  isAdmin = false,
  autoDetectAdmin = false,
}: AdminQuickClientInspectorProps) {
  const [verifiedAdmin, setVerifiedAdmin] = useState(Boolean(isAdmin));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [payload, setPayload] = useState<LookupResponse | null>(null);

  useEffect(() => {
    setVerifiedAdmin(Boolean(isAdmin));
  }, [isAdmin]);

  useEffect(() => {
    if (!autoDetectAdmin || isAdmin) return;
    let cancelled = false;
    fetch("/api/auth/master-sso", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { authenticated?: boolean; user?: { role?: string } } | null) => {
        if (!cancelled && json?.authenticated && json.user?.role === "admin") {
          setVerifiedAdmin(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [autoDetectAdmin, isAdmin]);

  const fetchLookup = useCallback(async (searchTerm: string) => {
    setLoading(true);
    try {
      const qs = searchTerm.trim() ? `?q=${encodeURIComponent(searchTerm.trim())}` : "";
      const res = await fetch(`/api/admin/client-lookup${qs}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json()) as LookupResponse;
      if (!res.ok || !json.ok) {
        setNotice({ tone: "err", text: json.error || "Unable to load admin client lookup." });
        return;
      }
      setPayload(json);
    } catch {
      setNotice({ tone: "err", text: "Network error querying admin lookup." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !verifiedAdmin) return;
    void fetchLookup(query);
  }, [open, verifiedAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAction = async (key: string, body: Record<string, unknown>) => {
    setBusyKey(key);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/client-lookup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Action failed.");
      setNotice({ tone: "ok", text: json.message || "Updated successfully." });
      await fetchLookup(query);
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Failed to run admin action.",
      });
    } finally {
      setBusyKey(null);
    }
  };

  if (!verifiedAdmin) return null;

  const selected = payload?.selected ?? null;
  const members = payload?.members ?? [];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Admin Quick Panel"
        className="fixed bottom-4 left-4 z-40 inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-2 rounded-full border border-emerald-500/40 bg-[#050807]/95 px-3.5 py-2 text-xs font-semibold text-emerald-200 shadow-2xl backdrop-blur-md transition-colors hover:border-emerald-400 hover:bg-emerald-950/80 hover:text-white cursor-pointer"
      >
        <ShieldCheck className="size-4 text-emerald-400 shrink-0" aria-hidden="true" />
        <span>Admin Quick Panel</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="SparrowX Admin Quick Client & Subscription Panel"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-dvh w-full max-w-2xl flex-col border-l border-white/[0.1] bg-[#050505] text-zinc-100 shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 sm:px-5 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="grid size-8 place-items-center rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-400 shrink-0">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-white truncate">
                    Admin Quick Panel — User &amp; Subscriptions
                  </h2>
                  <p className="text-[11px] text-zinc-400 truncate">
                    Inspect any user, wallet, and paid/free services across all SparrowX servers
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href="https://sparrowx.net/?tab=admin"
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.09]"
                >
                  <span>Master Console</span>
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close Admin Quick Panel"
                  className="size-9 rounded-lg border border-white/[0.1] bg-black text-zinc-400 hover:text-white grid place-items-center cursor-pointer"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Search bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchLookup(query);
              }}
              className="flex items-center gap-2 border-b border-white/[0.08] bg-[#080808] px-4 sm:px-5 py-3"
            >
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search user by email or 5-digit UID (e.g. #11160)…"
                  aria-label="Search client by email or UID"
                  className="min-h-[40px] w-full rounded-lg border border-white/[0.12] bg-black pl-8 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400/50 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="min-h-[40px] rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3.5 text-xs font-semibold text-black cursor-pointer shrink-0 disabled:opacity-60"
              >
                {loading ? "Searching…" : "Lookup"}
              </button>
              <button
                type="button"
                onClick={() => void fetchLookup(query)}
                disabled={loading}
                aria-label="Refresh lookup"
                className="size-10 rounded-lg border border-white/[0.12] bg-black text-zinc-300 hover:text-white grid place-items-center cursor-pointer shrink-0"
              >
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              </button>
            </form>

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-5">
              {notice && (
                <div
                  role="status"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    notice.tone === "ok"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                      : "border-rose-500/35 bg-rose-500/10 text-rose-200"
                  }`}
                >
                  {notice.text}
                </div>
              )}

              {payload?.kpis && !selected && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { label: "Members", value: payload.kpis.totalMembers },
                    { label: "Paid Active", value: payload.kpis.activeServices },
                    { label: "Free Servers", value: payload.kpis.freeServersCount },
                    { label: "Unpaid Inv", value: payload.kpis.unpaidInvoices },
                  ].map((k) => (
                    <div key={k.label} className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3">
                      <p className="text-[10px] font-mono uppercase text-zinc-400">{k.label}</p>
                      <p className="mt-1 text-lg font-bold text-white tabular-nums">{k.value}</p>
                    </div>
                  ))}
                </div>
              )}

              {loading && !payload ? (
                <div className="space-y-3">
                  <Skeleton className="h-24 w-full rounded-xl" />
                  <Skeleton className="h-32 w-full rounded-xl" />
                  <Skeleton className="h-32 w-full rounded-xl" />
                </div>
              ) : selected ? (
                <div className="space-y-5">
                  {/* User Identity & Quick Actions */}
                  <section className="rounded-xl border border-white/[0.1] bg-[#0A0A0A] p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white truncate">
                            {selected.profile.fullName || selected.overview.user.fullName}
                          </span>
                          <span className="rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                            #{selected.overview.user.uid}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              selected.profile.status === "active"
                                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                            }`}
                          >
                            {selected.profile.status}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-zinc-400 break-all">
                          {selected.overview.user.email}
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-[10px] font-mono uppercase text-zinc-400">Wallet</p>
                        <p className="text-base font-bold text-emerald-300 tabular-nums">
                          {selected.overview.wallet.coins.toLocaleString("en-IN")} Coins
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runAction("coins-add", {
                            action: "adjust_member_coins",
                            email: selected.overview.user.email,
                            mode: "add",
                            amount: 100,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 cursor-pointer"
                      >
                        <Coins className="size-3" aria-hidden="true" />
                        <span>+100 Coins</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runAction("coins-sub", {
                            action: "adjust_member_coins",
                            email: selected.overview.user.email,
                            mode: "subtract",
                            amount: 100,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.09] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 cursor-pointer"
                      >
                        <span>-100 Coins</span>
                      </button>
                      {selected.profile.status === "active" ? (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runAction("suspend-user", {
                              action: "set_member_status",
                              email: selected.overview.user.email,
                              status: "suspended",
                              reason: "Suspended from Admin Quick Panel",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 cursor-pointer"
                        >
                          <Ban className="size-3" aria-hidden="true" />
                          <span>Suspend User</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runAction("activate-user", {
                              action: "set_member_status",
                              email: selected.overview.user.email,
                              status: "active",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 cursor-pointer"
                        >
                          <UserCheck className="size-3" aria-hidden="true" />
                          <span>Restore User</span>
                        </button>
                      )}
                    </div>
                  </section>

                  {/* All Paid & Free Services */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                        <Server className="size-3.5" aria-hidden="true" />
                        <span>All Paid &amp; Free Services ({selected.overview.services.length})</span>
                      </h3>
                    </div>

                    {selected.overview.services.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
                        <EmptyState
                          compact
                          icon={<Server className="size-4" />}
                          title="No active services"
                          description="This user has no provisioned paid or free services yet."
                        />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selected.overview.services.map((svc) => {
                          const isFree = svc.tierKind === "free" || svc.priceCoins === 0;
                          const paySvcId = svc.paymenterServiceId;
                          const isRemote = Boolean(paySvcId?.startsWith("paym_svc_"));
                          const isSuspended = svc.status.toLowerCase() === "suspended";
                          return (
                            <div
                              key={svc.id}
                              className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-3.5 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-semibold text-white truncate">
                                      {svc.name}
                                    </span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                        isFree
                                          ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                                          : "bg-purple-500/15 text-purple-300 border border-purple-500/30"
                                      }`}
                                    >
                                      {isFree ? "FREE" : "PAID"}
                                    </span>
                                    <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-300">
                                      {svc.platformLabel}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 font-mono text-[11px] text-zinc-400 truncate">
                                    {svc.endpoint} · {svc.planName}
                                  </p>
                                </div>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    isSuspended
                                      ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
                                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                  }`}
                                >
                                  {svc.status}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <a
                                  href={svc.dashboardUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.1]"
                                >
                                  <span>Open</span>
                                  <ExternalLink className="size-3" aria-hidden="true" />
                                </a>

                                {svc.freeServerId && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        void runAction(`free-renew-${svc.freeServerId}`, {
                                          action: "free_server_action",
                                          serverId: svc.freeServerId,
                                          freeAction: "renew",
                                        })
                                      }
                                      className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
                                    >
                                      Renew Free
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        void runAction(`free-toggle-${svc.freeServerId}`, {
                                          action: "free_server_action",
                                          serverId: svc.freeServerId,
                                          freeAction: isSuspended ? "unsuspend" : "suspend",
                                        })
                                      }
                                      className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                                    >
                                      {isSuspended ? "Unsuspend" : "Suspend"}
                                    </button>
                                  </>
                                )}

                                {paySvcId && !isRemote && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        void runAction(`svc-ext-${paySvcId}`, {
                                          action: "update_service",
                                          serviceId: paySvcId,
                                          status: "active",
                                          extendDays: 30,
                                        })
                                      }
                                      className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
                                    >
                                      +30d Active
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        void runAction(`svc-toggle-${paySvcId}`, {
                                          action: "update_service",
                                          serviceId: paySvcId,
                                          status: isSuspended ? "active" : "suspended",
                                        })
                                      }
                                      className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                                    >
                                      {isSuspended ? "Unsuspend" : "Suspend"}
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Recent Invoices */}
                  <section className="space-y-2.5">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <FileText className="size-3.5" aria-hidden="true" />
                      <span>Invoices ({selected.billing.invoices.length})</span>
                    </h3>
                    {selected.billing.invoices.length === 0 ? (
                      <p className="text-xs text-zinc-500">No invoices for this user.</p>
                    ) : (
                      <div className="space-y-2">
                        {selected.billing.invoices.slice(0, 6).map((inv) => {
                          const canMarkPaid =
                            (inv.status === "unpaid" || inv.status === "overdue") &&
                            !inv.id.startsWith("paym_inv_");
                          return (
                            <div
                              key={inv.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-mono font-semibold text-white">{inv.invoiceNumber}</p>
                                <p className="text-[11px] text-zinc-400 tabular-nums">
                                  ₹{inv.totalInr.toLocaleString("en-IN")} · {inv.status.toUpperCase()}
                                </p>
                              </div>
                              {canMarkPaid && (
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void runAction(`inv-paid-${inv.id}`, {
                                      action: "update_invoice",
                                      invoiceId: inv.id,
                                      invoiceAction: "mark_paid",
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-semibold text-black cursor-pointer"
                                >
                                  <CheckCircle2 className="size-3" aria-hidden="true" />
                                  <span>Mark Paid</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              ) : (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <Users className="size-3.5" aria-hidden="true" />
                    <span>Select a Member to Inspect</span>
                  </h3>
                  {members.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<Users className="size-4" />}
                      title="No members matched"
                      description="Try searching by full email or 5-digit UID."
                    />
                  ) : (
                    <div className="space-y-1.5">
                      {members.slice(0, 15).map((m) => (
                        <button
                          key={m.email}
                          type="button"
                          onClick={() => {
                            setQuery(m.email);
                            void fetchLookup(m.email);
                          }}
                          className="w-full flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-left hover:border-emerald-500/40 hover:bg-white/[0.03] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {m.fullName} <span className="font-mono text-zinc-400">#{m.uid}</span>
                            </p>
                            <p className="font-mono text-[11px] text-zinc-400 truncate">{m.email}</p>
                          </div>
                          <div className="text-right shrink-0 text-[11px] font-mono">
                            <span className="text-emerald-300 font-semibold">
                              {m.coins.toLocaleString("en-IN")} Coins
                            </span>
                            <p className="text-zinc-500">{m.activeServicesCount} active</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
