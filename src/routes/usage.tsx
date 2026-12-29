import React, { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Activity, Cpu, HardDrive, Network, Plus } from "lucide-react";
import { DeployAppShell } from "@/services/deploy/components/DeployAppShell";
import { StatusBadge, useDeploySession } from "@/services/deploy/components/deploy-ui";
import { SparrowxCoinsMarketingBanner } from "@/services/billing/components/SparrowxCoinVisuals";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";

export const Route = createFileRoute("/usage")({
  head: () =>
    buildNoIndexHead(
      "Usage & Quotas — SparrowX Deploy",
      "Inspect compute, transfer, and project quota usage on SparrowX Deploy.",
      "/logos/sparrowx-network.png",
    ),
  component: UsageAndQuotasPage,
});

interface UsageResponse {
  workspace: {
    name: string;
    plan: string;
    projectLimit: number;
    projectsUsed: number;
    monthlyTransferLimitGb: number;
  };
  totals: {
    activeProjects: number;
    totalProjects: number;
    avgCpuPct: number;
    memoryUsedMb: number;
    memoryLimitMb: number;
    transferUsedGb: number;
    transferLimitGb: number;
  };
  perProject: Array<{
    projectId: string;
    name: string;
    slug: string;
    tier: string;
    status: string;
    cpuPct: number;
    memoryMb: number;
    transferGb: number;
  }>;
  tiers: Array<{
    id: string;
    label: string;
    vcpu: number;
    ramMb: number;
    bandwidthMbps: number;
    monthlyTransferGb: number;
    priceInr: number;
    badge: string;
  }>;
}

function UsageAndQuotasPage() {
  if (isServiceTemporarilyDisabled("deploy")) {
    return <ServiceDisabledNotice service="deploy" />;
  }
  return <UsageAndQuotasPageContent />;
}

function UsageAndQuotasPageContent() {
  const { user, checking } = useDeploySession(true);
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    void fetch("/api/deploy/usage", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok) setUsage(d as UsageResponse);
      })
      .finally(() => setLoading(false));
  }, [user]);

  if (checking || !user) {
    return (
      <div className="min-h-screen bg-[#05060A] flex items-center justify-center text-xs spx-mono text-zinc-400">
        Verifying session...
      </div>
    );
  }

  const transferPct = usage
    ? Math.min(
        100,
        Math.round((usage.totals.transferUsedGb / Math.max(1, usage.totals.transferLimitGb)) * 100),
      )
    : 0;
  const memoryPct = usage
    ? Math.min(
        100,
        Math.round((usage.totals.memoryUsedMb / Math.max(1, usage.totals.memoryLimitMb)) * 100),
      )
    : 0;

  return (
    <DeployAppShell user={user} activeNav="usage">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Usage &amp; Quotas
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Live CPU, RAM, and bandwidth across your workspace.
            </p>
          </div>
          <a
            href="/deploy/new"
            className="h-9 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
          >
            <Plus className="size-3.5" />
            <span>New Project</span>
          </a>
        </div>

        {loading || !usage ? (
          <div className="space-y-6 animate-pulse">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-28 rounded-xl spx-obsidian-card p-5 space-y-3">
                  <div className="h-3.5 w-24 rounded bg-white/[0.06]" />
                  <div className="h-7 w-28 rounded bg-white/[0.08]" />
                  <div className="h-1.5 w-full rounded-full bg-white/[0.05]" />
                </div>
              ))}
            </div>
            <div className="h-44 rounded-2xl spx-obsidian-card" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-32 rounded-2xl spx-obsidian-card" />
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl spx-obsidian-card p-5 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Average CPU</span>
                  <Cpu className="size-4 text-sky-400" />
                </div>
                <div className="text-2xl font-semibold text-white spx-mono tabular-nums">
                  {usage.totals.avgCpuPct}%
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full bg-sky-400"
                    style={{ width: `${Math.max(2, Math.min(100, usage.totals.avgCpuPct))}%` }}
                  />
                </div>
                <div className="text-[11px] text-zinc-500 tabular-nums">
                  {usage.totals.totalProjects} / {usage.workspace.projectLimit} projects
                </div>
              </div>

              <div className="rounded-xl spx-obsidian-card p-5 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Memory Allocated</span>
                  <HardDrive className="size-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-semibold text-white spx-mono tabular-nums">
                  {usage.totals.memoryUsedMb} MB
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full bg-emerald-400"
                    style={{ width: `${Math.max(2, memoryPct)}%` }}
                  />
                </div>
                <div className="text-[11px] spx-mono text-zinc-500 tabular-nums">
                  Limit: {usage.totals.memoryLimitMb} MB ({memoryPct}%)
                </div>
              </div>

              <div className="rounded-xl spx-obsidian-card p-5 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Monthly Transfer</span>
                  <Network className="size-4 text-amber-400" />
                </div>
                <div className="text-2xl font-semibold text-white spx-mono tabular-nums">
                  {usage.totals.transferUsedGb} GB
                  <span className="text-xs font-normal text-zinc-500 ml-1">
                    / {usage.totals.transferLimitGb} GB
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-sky-400 to-emerald-400"
                    style={{ width: `${Math.max(2, transferPct)}%` }}
                  />
                </div>
                <div className="text-[11px] spx-mono text-zinc-500 tabular-nums">
                  {transferPct}% of monthly allowance
                </div>
              </div>
            </div>

            {/* Per-Project Breakdown */}
            <div className="rounded-2xl spx-obsidian-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.07] flex items-center gap-2 text-sm font-semibold text-white">
                <Activity className="size-4 text-sky-400" />
                <span>Per-Project Resource Usage</span>
              </div>
              {usage.perProject.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <div className="text-sm font-semibold text-white">No active projects</div>
                  <p className="text-xs text-zinc-400">
                    Deploy an app to track live CPU, RAM, and transfer.
                  </p>
                  <a
                    href="/deploy/new"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg spx-silver-btn px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                  >
                    <Plus className="size-3.5" />
                    <span>Deploy Project</span>
                  </a>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {usage.perProject.map((p) => (
                    <div
                      key={p.projectId}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-white/[0.015]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <a
                          href={`/projects/${p.projectId}`}
                          className="font-semibold text-white hover:underline truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                        >
                          {p.name}
                        </a>
                        <StatusBadge status={p.status} />
                        <span className="spx-mono text-[10px] uppercase text-zinc-500">
                          {p.tier}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 spx-mono text-[11px] text-zinc-300 tabular-nums">
                        <span>CPU {p.cpuPct}%</span>
                        <span>RAM {p.memoryMb} MB</span>
                        <span>Transfer {p.transferGb} GB</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Flat INR Compute Plans */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {usage.tiers.map((t) => (
                <div key={t.id} className="rounded-2xl spx-obsidian-card p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">{t.label}</span>
                    <span className="spx-mono text-sm font-semibold text-emerald-400 tabular-nums">
                      ₹{t.priceInr}/mo
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400">{t.badge}</div>
                  <div className="pt-2 border-t border-white/[0.06] space-y-1 text-xs spx-mono text-zinc-300 tabular-nums">
                    <div>
                      {t.vcpu} vCPU · {(t.ramMb / 1024).toFixed(0)} GB RAM
                    </div>
                    <div>
                      {t.bandwidthMbps} Mbps Port · {t.monthlyTransferGb} GB/mo
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Unified SparrowX Coins Ecosystem Banner */}
            <SparrowxCoinsMarketingBanner
              variant="compact"
              ctaLabel="Open SparrowX Coins Wallet"
              ctaHref="https://sparrowx.net/"
            />
          </>
        )}
      </div>
    </DeployAppShell>
  );
}
