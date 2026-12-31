import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  RotateCw,
  Server as ServerIcon,
  Sliders,
  Square,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { serverPowerAction } from "@/services/game/lib/portal.functions";
import { SERVICES } from "@/services/platform/lib/services";
import type { ServerView } from "@/services/game/lib/portal-types";
import { cn } from "@/lib/utils";
import { errorText, useRefreshAll, useServers } from "@/services/game/components/hooks";
import { buildPanelSsoHref, ServerConfigModal } from "@/services/game/components/ServerConfigModal";
import { ServerSmartToolbox } from "@/services/game/components/ServerSmartToolbox";

type PowerSignal = "start" | "restart" | "stop";

type ExtendedServerView = ServerView & {
  diskUsedMb?: number | null;
  diskUsedGb?: number | null;
  uptimeMs?: number | null;
  isInstalling?: boolean;
  isSuspended?: boolean;
  telemetryDegraded?: boolean;
  ssoUrl?: string;
};

interface StatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

const STATUS_META: Record<string, StatusMeta> = {
  ONLINE: {
    label: "Online",
    badgeClass: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400 animate-pulse",
  },
  STARTING: {
    label: "Starting",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400 animate-pulse",
  },
  INSTALLING: {
    label: "Installing",
    badgeClass: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    dotClass: "bg-amber-400 animate-pulse",
  },
  OFFLINE: {
    label: "Offline",
    badgeClass: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    dotClass: "bg-rose-400",
  },
  SUSPENDED: {
    label: "Suspended",
    badgeClass: "border-white/15 bg-white/[0.06] text-zinc-300",
    dotClass: "bg-zinc-400",
  },
};

function getStatusMeta(server: ExtendedServerView): StatusMeta {
  if (server.isSuspended) return STATUS_META.SUSPENDED!;
  if (server.isInstalling) return STATUS_META.INSTALLING!;
  const key = String(server.status || "OFFLINE").toUpperCase();
  return STATUS_META[key] ?? STATUS_META.OFFLINE!;
}

function countdown(iso: string | null) {
  if (!iso) return "No renewal on file";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "Renewal due";
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  return `Renews in ${d}d ${h}h`;
}

function UsageBar({
  label,
  used,
  limit,
  unit,
}: {
  label: string;
  used: number | null;
  limit: number;
  unit: string;
}) {
  const pct = used == null || !limit ? 0 : Math.min(100, Math.max(0, (used / limit) * 100));
  const barTone =
    pct >= 92 ? "bg-rose-400" : pct >= 78 ? "bg-amber-400" : "bg-emerald-400";

  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#0A0A0A] px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px]">
        <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">{label}</span>
        <span className="font-mono text-[11px] text-zinc-200 tabular-nums">
          {used == null ? `— / ${limit}${unit}` : `${used} / ${limit}${unit}`}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className={cn("h-full rounded-full transition-all duration-500", barTone)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

const CARD_QUICK_SSO = [
  { id: "console", label: "Console", subpath: "", icon: Terminal },
  { id: "files", label: "Files", subpath: "/files", icon: FolderOpen },
  { id: "databases", label: "Databases", subpath: "/databases", icon: Database },
  { id: "backups", label: "Backups", subpath: "/backups", icon: Archive },
] as const;

function ServerCard({
  s,
  onDiagnoseServer,
}: {
  s: ExtendedServerView;
  onDiagnoseServer?: ((identifier: string) => void) | undefined;
}) {
  const svc = s.service ? SERVICES[s.service] : null;
  const refresh = useRefreshAll();
  const [installing, setInstalling] = useState(false);
  const [installedNow, setInstalledNow] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [configTab, setConfigTab] = useState<"startup" | "egg-switch" | "profile" | "panel-map">("startup");
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [pendingSignal, setPendingSignal] = useState<PowerSignal | null>(null);
  const [powerError, setPowerError] = useState<string | null>(null);

  const statusMeta = getStatusMeta(s);
  const statusUpper = String(s.status || "OFFLINE").toUpperCase();

  const diskUsedGb =
    typeof s.diskUsedGb === "number"
      ? Number(s.diskUsedGb.toFixed(1))
      : typeof s.diskUsedMb === "number"
        ? Number((s.diskUsedMb / 1024).toFixed(1))
        : null;

  const power = useMutation({
    mutationFn: (signal: PowerSignal) =>
      serverPowerAction({ data: { identifier: s.identifier, signal } }),
    onMutate: (signal) => {
      setPendingSignal(signal);
      setPowerError(null);
    },
    onSuccess: async (res) => {
      toast.success(res.message);
      await refresh();
    },
    onError: (e) => {
      const msg = errorText(e);
      setPowerError(msg);
      toast.error(msg);
    },
    onSettled: () => {
      setPendingSignal(null);
    },
  });

  const handleAutoInstall = async () => {
    setInstalling(true);
    setPowerError(null);
    toast.info(`Booting ${s.name} (${s.eggName ?? svc?.name ?? "Server"})…`, {
      description: "Starting container with configured egg runtime and startup variables.",
    });
    try {
      await serverPowerAction({ data: { identifier: s.identifier, signal: "start" } });
      setInstalledNow(true);
      toast.success(`${s.name} started!`, {
        description: "Click Configure to edit live Startup Variables or switch Eggs anytime.",
      });
      await refresh();
    } catch (e) {
      const msg = errorText(e);
      setPowerError(msg);
      toast.error(msg);
    } finally {
      setInstalling(false);
    }
  };

  const openConfigurator = (tab: "startup" | "egg-switch" | "profile" | "panel-map" = "startup") => {
    setConfigTab(tab);
    setConfigOpen(true);
  };

  const copyAddr = () => {
    if (!s.address) return;
    navigator.clipboard.writeText(s.address).then(
      () => {
        setCopiedAddr(true);
        toast.success("Connect address copied");
        setTimeout(() => setCopiedAddr(false), 1800);
      },
      () => toast.error("Couldn't access clipboard"),
    );
  };

  const ssoConsoleHref = s.ssoUrl || buildPanelSsoHref(s.identifier, "");
  const isSuspended = statusUpper === "SUSPENDED" || Boolean(s.isSuspended);

  return (
    <article className="rounded-2xl border border-white/[0.08] bg-black p-6 flex flex-col justify-between transition-colors hover:border-white/20">
      <div>
        {/* Card Header + Live Status Dot */}
        <div className="flex items-start gap-3">
          {svc ? (
            <img
              src={svc.image}
              alt={`${svc.name} game server node`}
              width={44}
              height={44}
              className="size-11 rounded-xl object-cover border border-white/[0.08] shrink-0"
            />
          ) : (
            <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-[#0A0A0A]">
              <ServerIcon className="size-5 text-zinc-300" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-white">{s.name}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
              {s.eggName && (
                <span className="rounded border border-white/[0.08] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                  {s.eggName}
                </span>
              )}
              <span className="truncate">
                {[svc?.name, s.planName].filter(Boolean).join(" · ") || "Managed Server"}
              </span>
            </div>
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide shrink-0",
              statusMeta.badgeClass,
            )}
          >
            <span className={cn("size-1.5 rounded-full shrink-0", statusMeta.dotClass)} aria-hidden="true" />
            <span>{statusMeta.label}</span>
          </span>
        </div>

        {/* 1-Click Copy Connect Address */}
        <button
          type="button"
          onClick={copyAddr}
          disabled={!s.address}
          className="mt-4 flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3 py-2 font-mono text-xs hover:border-white/25 transition-colors disabled:opacity-60 cursor-pointer"
          aria-label={s.address ? `Copy connect address ${s.address}` : "Allocating server address"}
        >
          <span className="truncate text-zinc-100">{s.address ?? "Allocating address…"}</span>
          <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400 shrink-0">
            {copiedAddr ? (
              <>
                <Check className="size-3.5 text-emerald-400" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </span>
        </button>

        {/* CPU / RAM / Disk Usage Bars */}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <UsageBar label="CPU" used={s.cpuUsed} limit={s.cpuLimit} unit="%" />
          <UsageBar label="RAM" used={s.ramUsedMb} limit={s.ramLimitMb} unit="MB" />
          <UsageBar label="Disk" used={diskUsedGb} limit={s.diskLimitGb} unit="GB" />
        </div>
        {s.telemetryDegraded && (
          <p className="mt-1.5 font-mono text-[10px] text-amber-300/90">
            Live node telemetry temporarily unavailable — controls remain active.
          </p>
        )}

        {/* Direct Auto-SSO Deep-Links straight to Panel sub-pages */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label={`Quick Panel SSO links for ${s.name}`}>
          {CARD_QUICK_SSO.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.id}
                href={buildPanelSsoHref(s.identifier, item.subpath)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2 py-2 text-[11px] font-medium text-zinc-300 hover:border-white/25 hover:text-white transition-colors"
              >
                <Icon className="size-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </a>
            );
          })}
        </div>

        {(statusUpper === "OFFLINE" || statusUpper === "INSTALLING") && !installedNow && !isSuspended && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-[#0A0805] px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-amber-200">Ready to Configure &amp; Boot</p>
              <p className="text-[11px] text-zinc-400">
                Start node immediately or adjust Startup Variables &amp; Eggs first.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => openConfigurator("startup")}
                className="h-8 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 text-xs text-zinc-200 hover:text-white"
              >
                <Sliders className="size-3.5" /> Configure
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={installing}
                onClick={handleAutoInstall}
                className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-zinc-200"
              >
                {installing ? <Loader2 className="size-3.5 animate-spin" /> : <Rocket className="size-3.5" />}
                <span>{installing ? "Starting…" : "Boot Node"}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Inline Power Error Feedback */}
        {powerError && (
          <div
            role="alert"
            className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-rose-500/40 bg-[#0A0505] px-3 py-2 text-xs text-rose-200"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-rose-400" />
              <span className="break-words">{powerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setPowerError(null)}
              aria-label="Dismiss power error"
              className="rounded p-0.5 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      <div>
        {/* Power Controls + Primary Configure Server & Open Panel Actions */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3.5">
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 rounded-lg px-2 text-xs text-emerald-300 hover:bg-emerald-500/15 hover:text-emerald-200"
              disabled={pendingSignal !== null || isSuspended}
              onClick={() => power.mutate("start")}
              title="Start server"
            >
              {pendingSignal === "start" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              <span>Start</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 rounded-lg px-2 text-xs text-amber-300 hover:bg-amber-500/15 hover:text-amber-200"
              disabled={pendingSignal !== null || isSuspended}
              onClick={() => power.mutate("restart")}
              title="Restart server"
            >
              {pendingSignal === "restart" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RotateCw className="size-3.5" />
              )}
              <span>Restart</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 rounded-lg px-2 text-xs text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
              disabled={pendingSignal !== null || isSuspended}
              onClick={() => power.mutate("stop")}
              title="Stop server"
            >
              {pendingSignal === "stop" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Square className="size-3.5" />
              )}
              <span>Stop</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onDiagnoseServer && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 text-xs text-emerald-300 hover:border-emerald-500/40 hover:bg-emerald-500/10"
                onClick={() => onDiagnoseServer(s.identifier)}
                title="Run diagnostics and auto-fix errors"
              >
                <Wrench className="size-3.5" /> Auto-Fix
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 text-xs text-zinc-200 hover:border-white/25 hover:text-white"
              onClick={() => openConfigurator("startup")}
            >
              <Sliders className="size-3.5" /> Configure
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 text-xs text-zinc-200 hover:border-white/25 hover:text-white"
              title="Switch Egg / Runtime"
              onClick={() => openConfigurator("egg-switch")}
            >
              <Layers className="size-3.5 text-zinc-300" />
              <span className="hidden sm:inline">Egg</span>
            </Button>
            <Button
              asChild
              size="sm"
              className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-zinc-200"
            >
              <a href={ssoConsoleHref} target="_blank" rel="noreferrer">
                Open Panel <ExternalLink className="size-3" />
              </a>
            </Button>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span className="flex items-center gap-1.5">
            <Clock className="size-3" /> {countdown(s.expiresAt)}
          </span>
          <span className="font-mono">
            {s.diskLimitGb}GB NVMe · ID: {s.identifier}
          </span>
        </div>

        <ServerSmartToolbox server={s} onOpenConfigurator={openConfigurator} />
      </div>

      <ServerConfigModal
        server={s}
        open={configOpen}
        initialTab={configTab}
        onClose={() => setConfigOpen(false)}
      />
    </article>
  );
}

export function ServerList({
  onDiagnoseServer,
}: {
  onDiagnoseServer?: ((identifier: string) => void) | undefined;
} = {}) {
  const { data, isLoading, isFetching, error, refetch } = useServers();

  return (
    <section id="servers" className="rounded-2xl border border-white/[0.08] bg-[#050505] scroll-mt-24 p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">Your Servers · Live Panel Control</h2>
          <p className="text-xs text-zinc-400">
            Manage power, copy connect endpoints, edit live startup variables, or open Console, Files, Databases &amp; Backups via 1-click Panel SSO.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#0A0A0A] px-2.5 py-1 font-mono text-[11px] text-zinc-300">
            <span
              className={cn(
                "size-1.5 rounded-full",
                error ? "bg-amber-400" : "bg-emerald-400 animate-pulse",
              )}
            />
            <span>{error ? "Panel sync retrying" : "Live · 15s sync"}</span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={isFetching}
            onClick={() => void refetch()}
            className="h-8 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 text-xs text-zinc-200 hover:border-white/25 hover:text-white"
            aria-label="Refresh server status"
          >
            <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-[#0A0805] px-3.5 py-2.5 text-xs text-amber-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="size-4 shrink-0 text-amber-400" />
            <span>
              {data && data.length > 0
                ? "Panel telemetry is temporarily unreachable — showing last known server state."
                : errorText(error)}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void refetch()}
            className="h-7 rounded-lg border border-white/10 bg-[#0A0A0A] px-2.5 text-xs text-white"
          >
            Retry
          </Button>
        </div>
      )}

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {isLoading &&
          [0, 1].map((i) => <Skeleton key={i} className="h-60 rounded-2xl bg-[#0A0A0A]" />)}
        {!isLoading && data?.length === 0 && (
          <p className="col-span-full rounded-2xl border border-dashed border-white/[0.12] bg-black p-8 text-center text-sm text-zinc-400">
            No servers yet — deploy your first server from the Deploy Server tab.
          </p>
        )}
        {data?.map((s) => (
          <ServerCard key={s.id} s={s} onDiagnoseServer={onDiagnoseServer} />
        ))}
      </div>
    </section>
  );
}
