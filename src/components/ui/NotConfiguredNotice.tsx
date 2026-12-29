import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Settings2 } from "lucide-react";
import type {
  SystemConfigStatusPayload,
  SystemIntegrationCheck,
  SystemIntegrationId,
} from "@/services/platform/server/system-config-status.server";

let cachedStatusPromise: Promise<SystemConfigStatusPayload | null> | null = null;

export function resetSystemConfigStatusCache(): void {
  cachedStatusPromise = null;
}

async function fetchSystemConfigStatusOnce(): Promise<SystemConfigStatusPayload | null> {
  if (typeof window === "undefined") return null;
  if (!cachedStatusPromise) {
    cachedStatusPromise = fetch("/api/system/config-status", {
      credentials: "include",
      cache: "no-store",
    })
      .then((res) => (res.ok ? (res.json() as Promise<SystemConfigStatusPayload>) : null))
      .catch(() => null);
  }
  return cachedStatusPromise;
}

export function useSystemConfigStatus(): {
  status: SystemConfigStatusPayload | null;
  loading: boolean;
  refresh: () => void;
} {
  const [status, setStatus] = useState<SystemConfigStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchSystemConfigStatusOnce().then((data) => {
      if (!active) return;
      setStatus(data);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [tick]);

  const refresh = () => {
    resetSystemConfigStatusCache();
    setTick((t) => t + 1);
  };

  return { status, loading, refresh };
}

export function NotConfiguredBadge({ label = "Not Configured" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300">
      <AlertTriangle className="size-2.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function NotConfiguredNotice({
  feature,
  requirement,
  configureHint,
  envVars,
  actionLabel,
  onAction,
  compact = false,
  className = "",
}: {
  feature: string;
  requirement?: string;
  configureHint?: string;
  envVars?: string[];
  actionLabel?: string;
  onAction?: () => void;
  compact?: boolean;
  className?: string;
}) {
  const hintText = requirement || configureHint || "Configure the required environment variables in .env to enable this capability.";
  return (
    <div
      role="status"
      className={`rounded-xl border border-amber-500/35 bg-amber-500/[0.06] ${
        compact ? "px-3.5 py-2.5" : "p-4"
      } flex flex-wrap items-start justify-between gap-3 ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <div className="mt-0.5 size-7 rounded-lg border border-amber-500/35 bg-amber-500/15 grid place-items-center text-amber-300 shrink-0">
          <Settings2 className="size-3.5" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-white">{feature}</span>
            <NotConfiguredBadge />
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">{hintText}</p>
          {envVars && envVars.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {envVars.map((v) => (
                <code
                  key={v}
                  className="rounded border border-amber-500/25 bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                >
                  {v}
                </code>
              ))}
            </div>
          )}
        </div>
      </div>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors cursor-pointer shrink-0"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Automatically inspects live backend readiness for a service's required integrations
 * and renders clear "Not Configured — Configure X to use this" notices whenever
 * any dependency is missing. Renders nothing when every required dependency is configured.
 */
export function ServiceConfigGuard({
  required,
  className = "",
  compact = true,
  adminOnly = true,
}: {
  required: SystemIntegrationId[];
  className?: string;
  compact?: boolean;
  adminOnly?: boolean;
}) {
  const { status } = useSystemConfigStatus();
  if (!status) return null;
  if (adminOnly && !status.isAdmin) return null;

  const missing: SystemIntegrationCheck[] = required
    .map((id) => status.integrations[id])
    .filter((item): item is SystemIntegrationCheck => Boolean(item && !item.configured));

  if (missing.length === 0) return null;

  return (
    <div className={`space-y-2 ${className}`}>
      {missing.map((item) => (
        <NotConfiguredNotice
          key={item.id}
          feature={
            item.label.toLowerCase().startsWith(item.service.toLowerCase())
              ? item.label
              : `${item.service} · ${item.label}`
          }
          requirement={item.configureHint}
          envVars={item.envVars}
          compact={compact}
        />
      ))}
    </div>
  );
}

/** Full live readiness overview panel for Admin / Settings dashboards. */
export function SystemReadinessMatrix({
  className = "",
  title = "Live Platform Configuration Status",
}: {
  className?: string;
  title?: string;
}) {
  const { status, loading, refresh } = useSystemConfigStatus();

  if (loading && !status) {
    return (
      <div className={`rounded-xl border border-white/10 bg-[#090B11] p-4 text-xs font-mono text-zinc-400 ${className}`}>
        Inspecting live server integration configuration...
      </div>
    );
  }

  if (!status) {
    return (
      <NotConfiguredNotice
        feature="System Readiness API"
        requirement="Unable to reach system readiness status. Please retry shortly."
        className={className}
      />
    );
  }

  if (status.isAdmin === false) return null;

  return (
    <div className={`rounded-xl border border-white/10 bg-[#090B11] overflow-hidden ${className}`}>
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">
            {title}
          </h3>
          <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
            {status.configuredCount} / {status.totalCount} integrations configured on this server
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.09] px-3 py-1.5 font-mono text-[11px] text-zinc-200 cursor-pointer"
        >
          Re-check
        </button>
      </div>
      <div className="divide-y divide-white/[0.06]">
        {status.list.map((item) => (
          <div
            key={item.id}
            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-white">{item.label}</span>
                <span className="font-mono text-[10px] text-zinc-500">({item.service})</span>
              </div>
              {!item.configured && (
                <p className="text-[11px] text-amber-200/85 leading-relaxed">
                  {item.configureHint}
                </p>
              )}
            </div>
            <div className="shrink-0">
              {item.configured ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>Configured</span>
                </span>
              ) : (
                <NotConfiguredBadge />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
