import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Coins, FileText, LifeBuoy, Server, Shield, X } from "lucide-react";
import {
  ClientBillingHub,
  type BillingTicketContext,
  type ClientBillingTab,
} from "@/services/billing/components/ClientBillingHub";
import { AdminBillingConsole } from "@/services/billing/components/AdminBillingConsole";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export type BillingDrawerMode =
  | { open: false }
  | {
      open: true;
      mode: "client";
      tab: ClientBillingTab;
      serviceFilter?: string | undefined;
      ticketContext?: BillingTicketContext | undefined;
    }
  | { open: true; mode: "admin" };

export function PaymenterSidebarBillingLinks({
  onOpen,
  isAdmin = false,
  className = "",
}: {
  onOpen: (target: { mode: "client"; tab: ClientBillingTab } | { mode: "admin" }) => void;
  isAdmin?: boolean;
  className?: string;
}) {
  const [badges, setBadges] = useState<{ unpaid: number; tickets: number; isAdmin: boolean }>({
    unpaid: 0,
    tickets: 0,
    isAdmin,
  });

  useEffect(() => {
    let active = true;
    fetch("/api/billing/dashboard", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { kpis?: { unpaidInvoicesCount?: number; openTicketsCount?: number }; isAdmin?: boolean } | null) => {
        if (!active || !json?.kpis) return;
        setBadges({
          unpaid: json.kpis.unpaidInvoicesCount ?? 0,
          tickets: json.kpis.openTicketsCount ?? 0,
          isAdmin: Boolean(json.isAdmin || isAdmin),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const items: Array<{
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number | undefined;
    onClick: () => void;
  }> = [
    { label: "My Services", icon: Server, onClick: () => onOpen({ mode: "client", tab: "services" }) },
    {
      label: "Invoices",
      icon: FileText,
      badge: badges.unpaid || undefined,
      onClick: () => onOpen({ mode: "client", tab: "invoices" }),
    },
    {
      label: "Support Tickets",
      icon: LifeBuoy,
      badge: badges.tickets || undefined,
      onClick: () => onOpen({ mode: "client", tab: "tickets" }),
    },
    { label: "Credits & Wallet", icon: Coins, onClick: () => onOpen({ mode: "client", tab: "credits" }) },
  ];

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="px-2.5 text-[10px] font-mono uppercase tracking-wider text-zinc-500">
        Account &amp; Billing
      </div>
      <div className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Icon className="size-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge ? (
                <span className="rounded-full bg-amber-500/15 border border-amber-500/35 px-1.5 py-0.2 text-[10px] font-mono font-semibold text-amber-300 tabular-nums">
                  {item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
        {badges.isAdmin && (
          <button
            type="button"
            onClick={() => onOpen({ mode: "admin" })}
            className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[#93B4FF] hover:bg-[#5B87FF]/15 transition-colors cursor-pointer"
          >
            <Shield className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">Admin Console</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ServiceBillingDrawer({
  state,
  onClose,
  serviceFilter,
  customerEmail,
}: {
  state: BillingDrawerMode;
  onClose: () => void;
  serviceFilter?: string | undefined;
  customerEmail?: string | undefined;
}) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const { resolvedTheme } = useDashboardTheme(false);

  useEffect(() => {
    if (!state.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.open, onClose]);

  useEffect(() => {
    if (!state.open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [state.open]);

  if (!state.open) return null;

  const drawerNode = (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      aria-label={state.mode === "admin" ? "Admin Console" : "Billing & Support"}
      data-dash-theme={resolvedTheme}
      onClick={(e) => {
        if (e.target === backdropRef.current) onClose();
      }}
      className="spx-dash-root fixed inset-0 z-[120] flex justify-end bg-black/75 backdrop-blur-sm"
    >
      <div className="h-[100dvh] max-h-[100dvh] w-full sm:w-[min(96vw,72rem)] bg-background text-foreground border-l border-border shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 pt-safe flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-border bg-card">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX Logo"
              width={20}
              height={20}
              className="size-5 object-contain shrink-0"
            />
            <span className="text-xs font-semibold uppercase tracking-wider text-foreground truncate">
              {state.mode === "admin" ? "SparrowX Admin Console" : "Client Area · Billing, Invoices & Support"}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <DashboardThemeToggle compact />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close billing panel"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-muted/60 hover:bg-muted px-3 py-1.5 text-xs font-semibold text-foreground transition-colors cursor-pointer"
            >
              <X className="size-4 shrink-0" aria-hidden="true" />
              <span>Close</span>
              <span className="hidden sm:inline font-mono text-[10px] text-muted-foreground ml-0.5">ESC</span>
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-background p-4 sm:p-6">
          {state.mode === "admin" ? (
            <AdminBillingConsole initialSection="members" />
          ) : (
            <ClientBillingHub
              initialTab={state.tab}
              serviceFilter={state.serviceFilter ?? serviceFilter}
              customerEmail={customerEmail}
              initialTicketContext={state.ticketContext}
              compact
            />
          )}
        </div>
        <div className="sm:hidden shrink-0 border-t border-border bg-card px-4 py-2.5 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-muted/70 hover:bg-muted text-xs font-semibold text-foreground cursor-pointer"
          >
            <X className="size-4" aria-hidden="true" />
            <span>Close Panel</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(drawerNode, document.body);
  }
  return drawerNode;
}
