import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDashboard, getServers, getSubscriptions, getTransactions } from "@/lib/portal.functions";

export const qk = {
  dashboard: ["dashboard"] as const,
  servers: ["servers"] as const,
  subs: ["subscriptions"] as const,
  txs: ["transactions"] as const,
};

export function isUnauthenticatedError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /^UNAUTHENTICATED:/i.test(m) || /please sign in/i.test(m);
}

const retryNonAuth = (failureCount: number, error: Error) =>
  !isUnauthenticatedError(error) && failureCount < 2;

export const useDashboard = () =>
  useQuery({ queryKey: qk.dashboard, queryFn: () => getDashboard(), retry: retryNonAuth });
export const useServers = () =>
  useQuery({ queryKey: qk.servers, queryFn: () => getServers(), refetchInterval: 15_000, retry: retryNonAuth });
export const useSubscriptions = () =>
  useQuery({ queryKey: qk.subs, queryFn: () => getSubscriptions(), retry: retryNonAuth });
export const useTransactions = () =>
  useQuery({ queryKey: qk.txs, queryFn: () => getTransactions(), retry: retryNonAuth });

export function useRefreshAll() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: qk.dashboard }),
      qc.invalidateQueries({ queryKey: qk.servers }),
      qc.invalidateQueries({ queryKey: qk.subs }),
      qc.invalidateQueries({ queryKey: qk.txs }),
    ]);
}

/** Server errors arrive as "CODE: message" — show only the human part. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/^[A-Z_]+:\s*/, "");
}
