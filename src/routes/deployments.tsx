import React, { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Activity, CheckCircle2, GitBranch, Rocket, Search, Terminal, XCircle } from "lucide-react";
import { DeployAppShell } from "@/services/deploy/components/DeployAppShell";
import {
  formatRelativeTime,
  FrameworkIcon,
  StatusBadge,
  useDeploySession,
} from "@/services/deploy/components/deploy-ui";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";

export const Route = createFileRoute("/deployments")({
  head: () =>
    buildNoIndexHead(
      "Deployments — SparrowX Deploy",
      "View and manage active Git-to-Edge deployments on SparrowX Deploy.",
      "/logos/sparrowx-network.png",
    ),
  component: GlobalDeploymentsPage,
});

interface GlobalDeploymentItem {
  id: string;
  projectId: string;
  projectName: string;
  projectSlug: string;
  framework: string;
  status: string;
  triggerSource: string;
  branch: string;
  commitSha?: string | null;
  commitMessage: string;
  durationMs?: number | null;
  createdAt: string;
}

function GlobalDeploymentsPage() {
  if (isServiceTemporarilyDisabled("deploy")) {
    return <ServiceDisabledNotice service="deploy" />;
  }
  return <GlobalDeploymentsPageContent />;
}

function GlobalDeploymentsPageContent() {
  const { user, checking } = useDeploySession(true);
  const [deployments, setDeployments] = useState<GlobalDeploymentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | "live" | "building" | "failed">("all");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!user) return;
    void fetch("/api/deploy/deployments", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && Array.isArray(d.deployments)) setDeployments(d.deployments);
      })
      .finally(() => setLoading(false));
  }, [user]);

  const counts = useMemo(() => {
    let live = 0;
    let building = 0;
    let failed = 0;
    for (const d of deployments) {
      const s = d.status.toLowerCase();
      if (s === "ready" || s === "live") live++;
      else if (s === "building" || s === "queued") building++;
      else if (s === "failed" || s === "error") failed++;
    }
    return { total: deployments.length, live, building, failed };
  }, [deployments]);

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployments.filter((d) => {
      const s = d.status.toLowerCase();
      if (statusFilter === "live" && s !== "ready" && s !== "live") return false;
      if (statusFilter === "building" && s !== "building" && s !== "queued") return false;
      if (statusFilter === "failed" && s !== "failed" && s !== "error") return false;
      if (!q) return true;
      return (
        d.projectName.toLowerCase().includes(q) ||
        d.branch.toLowerCase().includes(q) ||
        d.commitMessage.toLowerCase().includes(q) ||
        (d.commitSha || "").toLowerCase().includes(q)
      );
    });
  }, [deployments, statusFilter, searchQuery]);

  if (checking || !user) {
    return (
      <div className="min-h-screen bg-[#05060A] flex items-center justify-center text-xs spx-mono text-zinc-400">
        Verifying session...
      </div>
    );
  }

  return (
    <DeployAppShell user={user} activeNav="deployments">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Deployments
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Live build and rollout history across all projects.
            </p>
          </div>
          <a
            href="/deploy/new"
            className="h-9 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
          >
            <Rocket className="size-3.5" />
            <span>New Deployment</span>
          </a>
        </div>

        {/* Compact Metrics */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-xl spx-obsidian-card p-4 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Total Builds</span>
              <Activity className="size-3.5 text-zinc-500" />
            </div>
            <div className="text-2xl font-semibold text-white spx-mono tabular-nums">
              {loading ? "—" : counts.total}
            </div>
          </div>
          <div className="rounded-xl spx-obsidian-card p-4 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Live Rollouts</span>
              <CheckCircle2 className="size-3.5 text-emerald-400" />
            </div>
            <div className="text-2xl font-semibold text-emerald-400 spx-mono tabular-nums">
              {loading ? "—" : counts.live}
            </div>
          </div>
          <div className="rounded-xl spx-obsidian-card p-4 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Building / Failed</span>
              <XCircle className="size-3.5 text-amber-400" />
            </div>
            <div className="text-2xl font-semibold text-white spx-mono tabular-nums">
              {loading ? "—" : `${counts.building} / ${counts.failed}`}
            </div>
          </div>
        </section>

        {/* Filters */}
        {deployments.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="size-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search project, branch, or commit..."
                className="w-full h-9 rounded-lg spx-obsidian-input pl-9 pr-3 text-xs"
              />
            </div>
            <div
              role="group"
              aria-label="Filter deployments by status"
              className="inline-flex rounded-lg border border-white/[0.07] bg-[#0A0A0A] p-0.5 text-xs shrink-0"
            >
              {(["all", "live", "building", "failed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={statusFilter === f}
                  onClick={() => setStatusFilter(f)}
                  className={`px-2.5 py-1.5 rounded-md capitalize font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                    statusFilter === f
                      ? "bg-white/[0.1] text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-2xl spx-obsidian-card overflow-hidden">
          {loading ? (
            <div className="divide-y divide-white/[0.06] animate-pulse">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-1">
                    <div className="size-9 rounded-lg bg-white/[0.05] shrink-0" />
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-48 rounded bg-white/[0.07]" />
                      <div className="h-3 w-72 max-w-full rounded bg-white/[0.04]" />
                    </div>
                  </div>
                  <div className="h-8 w-16 rounded-md bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : deployments.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="mx-auto size-10 rounded-xl border border-white/10 bg-white/[0.03] grid place-items-center">
                <Rocket className="size-5 text-zinc-400" />
              </div>
              <div className="text-sm font-semibold text-white">No deployments yet</div>
              <p className="text-xs text-zinc-400">
                Import a repo to stream your first live build.
              </p>
              <a
                href="/deploy/new"
                className="inline-flex h-9 items-center rounded-lg spx-silver-btn px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                Import Repository
              </a>
            </div>
          ) : filteredDeployments.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-white">No matching deployments</div>
              <p className="text-xs text-zinc-400">Clear your filters to view all builds.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("all");
                }}
                className="h-8 rounded-lg spx-ghost-btn px-3.5 text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {filteredDeployments.map((dep) => (
                <div
                  key={dep.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="size-9 rounded-lg border border-white/10 bg-[#06080E] grid place-items-center shrink-0">
                      <FrameworkIcon framework={dep.framework} className="size-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/projects/${dep.projectId}`}
                          className="text-sm font-semibold text-white hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                        >
                          {dep.projectName}
                        </a>
                        <StatusBadge status={dep.status} />
                        <span className="spx-mono text-[11px] text-sky-400">
                          {dep.commitSha?.slice(0, 7) || dep.id.slice(-7)}
                        </span>
                        <span className="text-[11px] spx-mono text-zinc-500">
                          <GitBranch className="size-3 inline mr-1" />
                          {dep.branch}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 truncate">{dep.commitMessage}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] spx-mono text-zinc-500 tabular-nums">
                      {formatRelativeTime(dep.createdAt)}
                      {dep.durationMs ? ` · ${(dep.durationMs / 1000).toFixed(1)}s` : ""}
                    </span>
                    <a
                      href={`/projects/${dep.projectId}?tab=logs`}
                      className="h-8 rounded-md spx-ghost-btn inline-flex items-center gap-1.5 px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                    >
                      <Terminal className="size-3.5 text-sky-400" />
                      <span>Logs</span>
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DeployAppShell>
  );
}
