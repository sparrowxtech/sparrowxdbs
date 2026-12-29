import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDashboard, getServers, getSubscriptions, getTransactions } from "@/services/game/lib/portal.functions";
import type { ClientBillingDashboardData } from "@/services/billing/server/paymenter-engine.server";

export const qk = {
  dashboard: ["dashboard"] as const,
  servers: ["servers"] as const,
  subs: ["subscriptions"] as const,
  txs: ["transactions"] as const,
  billing: ["paymenter-billing"] as const,
};

export function isUnauthenticatedError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /^UNAUTHENTICATED:/i.test(m) || /please sign in/i.test(m);
}

const retryNonAuth = (failureCount: number, error: Error) =>
  !isUnauthenticatedError(error) && failureCount < 2;

export const useDashboard = () =>
  useQuery({
    queryKey: qk.dashboard,
    queryFn: () => getDashboard(),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
    retry: retryNonAuth,
  });

export const useServers = () =>
  useQuery({
    queryKey: qk.servers,
    queryFn: () => getServers(),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
    retry: retryNonAuth,
  });

export const useSubscriptions = () =>
  useQuery({ queryKey: qk.subs, queryFn: () => getSubscriptions(), retry: retryNonAuth });
export const useTransactions = () =>
  useQuery({ queryKey: qk.txs, queryFn: () => getTransactions(), retry: retryNonAuth });

export const usePaymenterBilling = () =>
  useQuery<ClientBillingDashboardData | null>({
    queryKey: qk.billing,
    queryFn: async () => {
      const res = await fetch("/api/billing/dashboard", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return null;
      const json = (await res.json()) as ClientBillingDashboardData & { ok?: boolean };
      return json.ok ? json : null;
    },
    staleTime: 20_000,
    placeholderData: (prev) => prev,
    retry: 1,
  });

export function useRefreshAll() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: qk.dashboard }),
      qc.invalidateQueries({ queryKey: qk.servers }),
      qc.invalidateQueries({ queryKey: qk.subs }),
      qc.invalidateQueries({ queryKey: qk.txs }),
      qc.invalidateQueries({ queryKey: qk.billing }),
    ]);
}

import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";

/** Server errors arrive as "CODE: message" — show only a clean, user-friendly message. */
export function errorText(e: unknown): string {
  return sanitizePublicUiError(e, "Something went wrong. Please try again or contact support.");
}
