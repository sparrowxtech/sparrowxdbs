import React, { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { sanitizePublicUiError } from "@/services/platform/lib/sanitize-public-error";
import {
  Activity,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Globe,
  KeyRound,
  LayoutGrid,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { DeployAppShell } from "@/services/deploy/components/DeployAppShell";
import { buildGithubLoginHref } from "@/services/auth/components/GoogleSignInButton";
import {
  formatRelativeTime,
  FrameworkIcon,
  StatusBadge,
  useDeploySession,
} from "@/services/deploy/components/deploy-ui";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";

import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";

function BuildElapsedTicker({
  startRef,
  durationMs,
  estimatedTotalSec,
  isBuildActive,
  isFailed,
  isReady,
  sseConnected,
}: {
  startRef?: string | undefined;
  durationMs?: number | null | undefined;
  estimatedTotalSec: number;
  isBuildActive: boolean;
  isFailed: boolean;
  isReady: boolean;
  sseConnected: boolean;
}) {
  const [nowTs, setNowTs] = useState(() => Date.now());

  useVisibilityAwareInterval(
    () => {
      setNowTs(Date.now());
    },
    1000,
    { enabled: isBuildActive },
  );

  const startMs = startRef ? new Date(startRef).getTime() : nowTs;
  const elapsedSec = durationMs
    ? Math.max(0, Math.round(durationMs / 1000))
    : Math.max(0, Math.floor((nowTs - startMs) / 1000));
  const fmtClock = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const remainingSec = Math.max(5, estimatedTotalSec - elapsedSec);
  const etaLabel = isFailed
    ? "Build failed"
    : isReady
      ? `Completed in ${durationMs ? `${(durationMs / 1000).toFixed(1)}s` : `${elapsedSec}s`}`
      : elapsedSec > estimatedTotalSec
        ? "Finalizing (~10–20s left)"
        : `ETA ~${remainingSec}s remaining`;
  const buildProgress = { elapsedLabel: fmtClock(elapsedSec), etaLabel };

  return (
    <div className="flex flex-wrap items-center gap-3 text-[11px] spx-mono">
      <span className="inline-flex items-center gap-1.5 text-zinc-300 tabular-nums">
        <Clock className="size-3 text-zinc-500" />
        <span>Elapsed {buildProgress.elapsedLabel}</span>
      </span>
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 tabular-nums ${
          isFailed
            ? "border-red-500/35 bg-red-500/10 text-red-300"
            : isReady
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-sky-400/35 bg-sky-500/10 text-sky-200"
        }`}
      >
        <span>{buildProgress.etaLabel}</span>
      </span>
      <span className="inline-flex items-center gap-1.5 text-zinc-400">
        <span
          className={`size-1.5 rounded-full ${
            sseConnected || isBuildActive ? "bg-sky-400 animate-pulse" : "bg-zinc-600"
          }`}
        />
        <span>
          {sseConnected
            ? "SSE Stream Live"
            : isBuildActive
              ? "Auto-sync Live"
              : "History Loaded"}
        </span>
      </span>
    </div>
  );
}

export const Route = createFileRoute("/projects/$id")({
  head: () =>
    buildNoIndexHead(
      "Project Control Plane — SparrowX Deploy",
      "Manage deployments, build logs, environment variables, and domains on SparrowX Deploy.",
      "/logos/sparrowx-network.png",
    ),
  component: ProjectControlPlanePage,
});

type ControlTab = "overview" | "deployments" | "logs" | "env" | "domains" | "settings";

interface ProjectControlPayload {
  project: {
    id: string;
    name: string;
    slug: string;
    repoUrl: string;
    branch: string;
    framework: string;
    buildMethod: "railpack" | "dockerfile";
    buildCommand: string;
    startCommand: string;
    outputDir: string;
    rootDir: string;
    port: number;
    healthcheckPath: string;
    region: string;
    tier: "starter" | "growth" | "scale";
    status: string;
    autoDeploy: boolean;
    webhookSecret?: string | null;
    activeDeploymentId?: string | null;
    activeContainerName?: string | null;
    activeImageTag?: string | null;
    customDomain?: string | null;
    commitSha?: string | null;
    commitMessage: string;
    managedPostgresAttached: boolean;
    createdAt: string;
    lastDeployedAt: string;
  };
  deployments: Array<{
    id: string;
    status: string;
    triggerSource: string;
    branch: string;
    commitSha?: string | null;
    commitMessage: string;
    commitAuthor?: string | null;
    imageTag?: string | null;
    durationMs?: number | null;
    errorMessage?: string | null;
    createdAt: string;
  }>;
  logs: Array<{
    id: string;
    deploymentId: string;
    stage: string;
    level: string;
    message: string;
    createdAt: string;
  }>;
  envVars: Array<{
    id: string;
    key: string;
    value: string;
    target: "Production" | "Preview" | "Development";
    updatedAt: string;
  }>;
  domains: Array<{
    id: string;
    domain: string;
    isDefault: boolean;
    verified: boolean;
    tlsStatus: string;
    verificationTarget: string;
    lastCheckedAt: string | null;
  }>;
  metrics: Array<{
    cpuPct: number;
    memoryMb: number;
    networkRxMb: number;
    networkTxMb: number;
    recordedAt: string;
  }>;
  analytics?: {
    source: "nginx-json" | "none";
    windowHours: number;
    uniqueVisitors: number;
    pageViews: number;
    totalRequests: number;
    bandwidthMb: number;
    avgLatencyMs: number;
    wafBlockedCount: number;
    errorRatePct: number;
    statusBreakdown: {
      s2xx: number;
      s3xx: number;
      s4xx: number;
      s5xx: number;
    };
    topPaths: Array<{
      path: string;
      requests: number;
      avgLatencyMs: number;
    }>;
    hourlySeries: Array<{
      t: string;
      visitors: number;
      requests: number;
      blocked: number;
    }>;
    waf: {
      active: boolean;
      autoSsl: boolean;
      rateLimitRps: number;
      shieldHeaders: boolean;
    };
  };
  hostDomain: string;
}

const BUILD_STAGES = [
  { id: "clone", label: "Cloning" },
  { id: "build", label: "Railpack / BuildKit" },
  { id: "healthcheck", label: "Healthcheck" },
  { id: "route", label: "Routing SSL" },
] as const;

function ProjectControlPlanePage() {
  if (isServiceTemporarilyDisabled("deploy")) {
    return <ServiceDisabledNotice service="deploy" />;
  }
  return <ProjectControlPlanePageContent />;
}

function ProjectControlPlanePageContent() {
  const { id } = Route.useParams();
  const { user, checking } = useDeploySession(true);
  const [tab, setTab] = useState<ControlTab>(() => {
    if (typeof window !== "undefined") {
      const q = new URLSearchParams(window.location.search).get("tab");
      if (
        q === "overview" ||
        q === "deployments" ||
        q === "logs" ||
        q === "env" ||
        q === "domains" ||
        q === "settings"
      ) {
        return q;
      }
    }
    return "overview";
  });

  const [data, setData] = useState<ProjectControlPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("github_connected") === "1") {
      toast.success("GitHub reconnected — click Redeploy to retry.");
      sp.delete("github_connected");
      const nextSearch = sp.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`,
      );
    }
  }, []);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live SSE Logs state
  const [streamLogs, setStreamLogs] = useState<ProjectControlPayload["logs"]>([]);
  const [logSearch, setLogSearch] = useState("");
  const [logLevel, setLogLevel] = useState<"all" | "info" | "warn" | "error" | "success">("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const logBottomRef = useRef<HTMLDivElement | null>(null);

  // Env Vars state
  const [envKey, setEnvKey] = useState("");
  const [envVal, setEnvVal] = useState("");
  const [envTarget, setEnvTarget] = useState<"Production" | "Preview" | "Development">(
    "Production",
  );
  const [bulkEnv, setBulkEnv] = useState("");
  const [revealedEnvMap, setRevealedEnvMap] = useState<Record<string, string>>({});
  const [envDirty, setEnvDirty] = useState(false);

  // Domains state
  const [newDomain, setNewDomain] = useState("");
  const [verifyingDomainId, setVerifyingDomainId] = useState<string | null>(null);

  // Settings form state
  const [cfgBranch, setCfgBranch] = useState("main");
  const [cfgRootDir, setCfgRootDir] = useState("./");
  const [cfgBuildMethod, setCfgBuildMethod] = useState<"railpack" | "dockerfile">("railpack");
  const [cfgBuildCmd, setCfgBuildCmd] = useState("");
  const [cfgStartCmd, setCfgStartCmd] = useState("");
  const [cfgHealthPath, setCfgHealthPath] = useState("/");
  const [cfgAutoDeploy, setCfgAutoDeploy] = useState(true);
  const [cfgTier, setCfgTier] = useState<"starter" | "growth" | "scale">("starter");

  const switchTab = (next: ControlTab) => {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const loadProject = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        credentials: "include",
      });
      if (res.status === 401) {
        window.location.replace(`/login?next=${encodeURIComponent(`/projects/${id}`)}`);
        return;
      }
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to load project");
      }
      const payload = json as ProjectControlPayload;
      setData(payload);
      setStreamLogs(payload.logs);
      setCfgBranch(payload.project.branch);
      setCfgRootDir(payload.project.rootDir);
      setCfgBuildMethod(payload.project.buildMethod);
      setCfgBuildCmd(payload.project.buildCommand);
      setCfgStartCmd(payload.project.startCommand);
      setCfgHealthPath(payload.project.healthcheckPath);
      setCfgAutoDeploy(payload.project.autoDeploy);
      setCfgTier(payload.project.tier);
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Failed to load project."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) void loadProject();
  }, [user, id]);

  // Real-time SSE log subscription when on Logs tab
  const activeDeploymentId = data?.project.activeDeploymentId || data?.deployments[0]?.id || null;
  useEffect(() => {
    if (!user || tab !== "logs" || !activeDeploymentId) return;
    if (typeof EventSource === "undefined") return;

    const es = new EventSource(
      `/api/deploy/deployments/${encodeURIComponent(activeDeploymentId)}/stream`,
      { withCredentials: true },
    );

    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener("log", (ev) => {
      try {
        const entry = JSON.parse(
          (ev as MessageEvent).data,
        ) as ProjectControlPayload["logs"][number];
        setStreamLogs((prev) =>
          prev.some((x) => x.id === entry.id) ? prev : [...prev.slice(-499), entry],
        );
      } catch {
        // ignore malformed event
      }
    });

    return () => {
      setSseConnected(false);
      es.close();
    };
  }, [user, tab, activeDeploymentId]);

  useEffect(() => {
    if (autoScroll && tab === "logs") {
      logBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [streamLogs, autoScroll, tab]);

  const activeDeployment = useMemo(() => {
    if (!data) return null;
    if (activeDeploymentId) {
      return data.deployments.find((d) => d.id === activeDeploymentId) ?? data.deployments[0] ?? null;
    }
    return data.deployments[0] ?? null;
  }, [data, activeDeploymentId]);

  const isBuildActive = Boolean(
    data &&
      (data.project.status === "Queued" ||
        data.project.status === "Building" ||
        activeDeployment?.status === "Queued" ||
        activeDeployment?.status === "Building"),
  );

  // Auto-sync polling (4s) while Queued or Building — pauses automatically when tab is hidden
  useVisibilityAwareInterval(
    () => {
      void (async () => {
        try {
          const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
            credentials: "include",
          });
          if (!res.ok) return;
          const json = await res.json();
          if (!json?.ok) return;
          const payload = json as ProjectControlPayload;
          setData(payload);
          setStreamLogs((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const merged = [...prev];
            for (const entry of payload.logs) {
              if (!seen.has(entry.id)) {
                merged.push(entry);
                seen.add(entry.id);
              }
            }
            return merged.length > prev.length ? merged.slice(-500) : prev;
          });
        } catch {
          // ignore transient polling failure
        }
      })();
    },
    4000,
    { enabled: Boolean(user && isBuildActive) },
  );

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(key);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
  };

  const runLifecycle = async (
    action: "redeploy" | "rollback" | "start" | "stop" | "restart",
    targetDeploymentId?: string,
  ) => {
    setBusyAction(action);
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action,
          ...(targetDeploymentId ? { targetDeploymentId } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `${action} failed`);
      toast.success(
        action === "rollback"
          ? "1-click rollback queued on immutable image tag."
          : `Action "${action}" executed cleanly.`,
      );
      setEnvDirty(false);
      await loadProject();
      if (action === "redeploy" || action === "rollback") switchTab("logs");
    } catch (err) {
      toast.error(sanitizePublicUiError(err, `${action} failed.`));
    } finally {
      setBusyAction(null);
    }
  };

  useEffect(() => {
    const dlg = deleteDialogRef.current;
    if (!dlg) return;
    if (confirmDeleteOpen && !dlg.open) {
      dlg.showModal?.();
    } else if (!confirmDeleteOpen && dlg.open) {
      dlg.close?.();
    }
  }, [confirmDeleteOpen]);

  const handleDeleteProject = async () => {
    setConfirmDeleteOpen(false);
    setBusyAction("delete");
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Project deleted.");
      window.location.replace("/deploy");
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Delete failed."));
      setBusyAction(null);
    }
  };

  const handleSaveEnvVar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!envKey.trim()) return;
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "bulk-env",
          envVars: [{ key: envKey.trim(), value: envVal, target: envTarget }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Failed to save env var");
      setEnvKey("");
      setEnvVal("");
      setEnvDirty(true);
      toast.success("Encrypted secret stored (AES-256-GCM).");
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Failed to save secret."));
    }
  };

  const handleBulkEnvImport = async () => {
    const items: Array<{ key: string; value: string; target: typeof envTarget }> = [];
    for (const raw of bulkEnv.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const k = line
        .slice(0, eq)
        .trim()
        .replace(/^export\s+/, "");
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) {
        items.push({ key: k, value: v, target: envTarget });
      }
    }
    if (items.length === 0) {
      toast.error("No valid KEY=VALUE entries found.");
      return;
    }
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "bulk-env", envVars: items }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Bulk import failed");
      setBulkEnv("");
      setEnvDirty(true);
      toast.success(`Imported & encrypted ${items.length} variables.`);
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Bulk import failed."));
    }
  };

  const handleRevealEnv = async (envId: string) => {
    if (revealedEnvMap[envId] !== undefined) {
      setRevealedEnvMap((prev) => {
        const next = { ...prev };
        delete next[envId];
        return next;
      });
      return;
    }
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "reveal-env", envId }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Unable to decrypt secret");
      setRevealedEnvMap((prev) => ({ ...prev, [envId]: json.envVar.value }));
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Unable to reveal secret."));
    }
  };

  const handleDeleteEnv = async (envId: string) => {
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "remove-env", envId }),
      });
      if (!res.ok) throw new Error("Failed to remove env var");
      setEnvDirty(true);
      toast.success("Environment variable removed.");
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Failed to remove env var."));
    }
  };

  const handleAttachDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    try {
      const res = await fetch("/api/deploy/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId: id, domain: newDomain.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Failed to add domain");
      setNewDomain("");
      toast.success("Custom domain added — configure CNAME/A record then verify DNS.");
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Failed to attach domain."));
    }
  };

  const handleVerifyDomain = async (domainId: string) => {
    setVerifyingDomainId(domainId);
    try {
      const res = await fetch("/api/deploy/domains", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ domainId }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "DNS verification failed");
      if (json.verified) toast.success(json.detail || "DNS verified & TLS active.");
      else toast.warning(json.detail || "DNS record not detected yet.");
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "DNS check failed."));
    } finally {
      setVerifyingDomainId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction("settings");
    try {
      const res = await fetch(`/api/deploy/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          branch: cfgBranch,
          rootDir: cfgRootDir,
          buildMethod: cfgBuildMethod,
          buildCommand: cfgBuildCmd,
          startCommand: cfgStartCmd,
          healthcheckPath: cfgHealthPath,
          autoDeploy: cfgAutoDeploy,
          tier: cfgTier,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Failed to save settings");
      toast.success("Project settings updated.");
      await loadProject();
    } catch (err) {
      toast.error(sanitizePublicUiError(err, "Failed to save settings."));
    } finally {
      setBusyAction(null);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return streamLogs.filter((l) => {
      if (logLevel !== "all" && l.level !== logLevel) return false;
      if (!q) return true;
      return l.message.toLowerCase().includes(q) || l.stage.toLowerCase().includes(q);
    });
  }, [streamLogs, logSearch, logLevel]);

  const previousRollbackTarget = useMemo(() => {
    if (!data) return null;
    return (
      data.deployments.find(
        (d) => Boolean(d.imageTag) && d.id !== data.project.activeDeploymentId,
      ) ?? null
    );
  }, [data]);

  const copyLogsToClipboard = () => {
    if (filteredLogs.length === 0) {
      toast.warning("No logs to copy yet.");
      return;
    }
    const body = filteredLogs
      .map(
        (l) =>
          `[${new Date(l.createdAt).toLocaleTimeString("en-US", { hour12: false })}] [${l.stage.toUpperCase()}] ${l.message}`,
      )
      .join("\n");
    copyText("copy-all-logs", body);
  };

  const downloadLogs = () => {
    const body = filteredLogs
      .map(
        (l) =>
          `[${l.createdAt}] [${l.stage.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`,
      )
      .join("\n");
    const blob = new Blob([body], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${data?.project.slug || id}-logs.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (checking || !user) {
    return (
      <div className="min-h-[100dvh] bg-[#05060A] flex items-center justify-center px-4 text-xs spx-mono text-zinc-400">
        Verifying SparrowX session...
      </div>
    );
  }

  const project = data?.project;
  const hostDomain = data?.hostDomain || "sparrowx.net";
  const defaultProjectDomain = project ? `${project.slug}.deploy.${hostDomain}` : "";
  const defaultProjectUrl = defaultProjectDomain ? `https://${defaultProjectDomain}` : "";
  const primaryUrl = project
    ? `https://${project.customDomain || defaultProjectDomain}`
    : "";

  const buildProgress = (() => {
    const depStatus = (activeDeployment?.status || project?.status || "Queued").toLowerCase();
    const stagesSeen = new Set(streamLogs.map((l) => l.stage));
    const isFailed = depStatus === "failed";
    const isReady = depStatus === "live" || depStatus === "ready";
    const lastStage =
      streamLogs.length > 0 ? streamLogs[streamLogs.length - 1]?.stage : undefined;

    let currentStage: "queued" | "clone" | "build" | "healthcheck" | "route" | "ready" | "failed" =
      "queued";
    let progressPct = 8;
    let activeStepText = "Waiting for an available build runner...";
    let estimatedTotalSec = 75;

    if (isFailed) {
      currentStage = "failed";
      progressPct = 100;
      activeStepText = activeDeployment?.errorMessage || "Build failed — inspect the error lines below.";
    } else if (isReady) {
      currentStage = "ready";
      progressPct = 100;
      activeStepText = `Live and serving HTTPS traffic at ${defaultProjectDomain}`;
    } else if (stagesSeen.has("route") || lastStage === "route") {
      currentStage = "route";
      progressPct = 95;
      activeStepText = `Activating HTTPS route for ${defaultProjectDomain}...`;
      estimatedTotalSec = 75;
    } else if (stagesSeen.has("healthcheck") || lastStage === "healthcheck") {
      currentStage = "healthcheck";
      progressPct = 84;
      activeStepText = `Verifying container healthcheck on port ${project?.port ?? 3000}...`;
      estimatedTotalSec = 75;
    } else if (stagesSeen.has("build") || lastStage === "build") {
      currentStage = "build";
      progressPct = 58;
      activeStepText = `Building container image & installing dependencies (${project?.buildMethod === "dockerfile" ? "Docker BuildKit" : "Railpack"})...`;
      estimatedTotalSec = 85;
    } else if (stagesSeen.has("clone") || lastStage === "clone") {
      currentStage = "clone";
      progressPct = 24;
      activeStepText = `Cloning repository from GitHub (branch: ${project?.branch || "main"})...`;
      estimatedTotalSec = 75;
    }

    const startRef = activeDeployment?.createdAt || streamLogs[0]?.createdAt;

    return {
      currentStage,
      stagesSeen,
      isFailed,
      isReady,
      progressPct,
      activeStepText,
      startRef,
      estimatedTotalSec,
    };
  })();

  const chartData =
    data && data.metrics.length > 0
      ? data.metrics.map((m) => ({
          t: new Date(m.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          cpu: m.cpuPct,
          ram: m.memoryMb,
          net: Number((m.networkRxMb + m.networkTxMb).toFixed(2)),
        }))
      : [{ t: "Now", cpu: 0, ram: 0, net: 0 }];

  return (
    <DeployAppShell
      user={user}
      activeNav="overview"
      {...(project?.name ? { breadcrumbProject: project.name } : {})}
      onQuickRedeploy={() => void runLifecycle("redeploy")}
    >
      {loading || !project ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-8 w-56 rounded bg-white/[0.06]" />
          <div className="h-44 rounded-2xl spx-obsidian-card" />
        </div>
      ) : (
        <div className="space-y-5 sm:space-y-6 min-w-0">
          {/* Header + Lifecycle Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <a
                href="/deploy"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
              >
                <ArrowLeft className="size-3.5" />
                <span>All Projects</span>
              </a>
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div className="size-9 rounded-lg border border-white/10 bg-[#090B11] grid place-items-center shrink-0">
                  <FrameworkIcon framework={project.framework} className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white break-words">
                      {project.name}
                    </h1>
                    <StatusBadge status={project.status} />
                  </div>
                  <a
                    href={primaryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs spx-mono text-zinc-400 hover:text-white mt-0.5 max-w-full break-all"
                  >
                    <span className="break-all">{primaryUrl}</span>
                    <ExternalLink className="size-3 shrink-0" />
                  </a>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={primaryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-ghost-btn inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <ExternalLink className="size-3.5 text-emerald-400" />
                <span>Open Live</span>
              </a>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runLifecycle("redeploy")}
                className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              >
                <RefreshCw
                  className={`size-3.5 ${busyAction === "redeploy" ? "animate-spin" : ""}`}
                />
                <span>Redeploy</span>
              </button>
              {previousRollbackTarget && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runLifecycle("rollback", previousRollbackTarget.id)}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-ghost-btn inline-flex items-center justify-center gap-1.5 px-3 text-xs text-sky-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40"
                >
                  <RotateCcw className="size-3.5" />
                  <span>Rollback</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runLifecycle("restart")}
                className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-ghost-btn inline-flex items-center justify-center gap-1.5 px-3 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <RefreshCw className="size-3.5" />
                <span>Restart</span>
              </button>
              {project.status === "Stopped" ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runLifecycle("start")}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-ghost-btn inline-flex items-center justify-center gap-1.5 px-3 text-xs text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/40"
                >
                  <Play className="size-3.5" />
                  <span>Start</span>
                </button>
              ) : (
                  <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runLifecycle("stop")}
                  className="min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-ghost-btn inline-flex items-center justify-center gap-1.5 px-3 text-xs text-amber-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/40"
                >
                  <Square className="size-3.5" />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>

          {/* 6 URL-Synced Control Plane Tabs */}
          <nav
            aria-label="Project Control Plane Tabs"
            className="flex items-center gap-1 border-b border-white/[0.07] overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0"
          >
            {(
              [
                { id: "overview", label: "Overview", icon: LayoutGrid },
                { id: "deployments", label: "Deployments", icon: Rocket },
                { id: "logs", label: "Live Logs", icon: Terminal },
                { id: "env", label: "Environment Variables", icon: KeyRound },
                { id: "domains", label: "Domains & SSL", icon: Globe },
                { id: "settings", label: "Settings", icon: Settings },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3.5 min-h-[44px] sm:min-h-0 sm:py-2.5 text-xs font-medium border-b-2 -mb-px transition-colors cursor-pointer shrink-0 ${
                    active
                      ? "border-white text-white"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="size-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* TAB 1: OVERVIEW */}
          {tab === "overview" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Production Deployment Card */}
                <div className="lg:col-span-7 rounded-2xl spx-obsidian-card p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white">Production Deployment</h2>
                    <span className="text-[11px] spx-mono text-zinc-400">
                      {project.region} · {project.buildMethod}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-lg border border-white/[0.06] bg-[#06080E] p-3">
                      <div className="text-[10px] text-zinc-500">Branch</div>
                      <div className="spx-mono text-white mt-1 truncate">{project.branch}</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#06080E] p-3">
                      <div className="text-[10px] text-zinc-500">Commit SHA</div>
                      <div className="spx-mono text-sky-400 mt-1">
                        {project.commitSha?.slice(0, 7) || "HEAD"}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#06080E] p-3">
                      <div className="text-[10px] text-zinc-500">Container</div>
                      <div className="spx-mono text-zinc-200 mt-1 truncate">
                        {project.activeContainerName || "Pending"}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#06080E] p-3">
                      <div className="text-[10px] text-zinc-500">Last Deploy</div>
                      <div className="spx-mono text-zinc-200 mt-1 tabular-nums">
                        {formatRelativeTime(project.lastDeployedAt)}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.06] bg-[#06080E] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-zinc-300">{project.commitMessage}</span>
                    <button
                      type="button"
                      onClick={() => switchTab("logs")}
                      className="text-sky-400 hover:text-sky-300 spx-mono text-[11px] shrink-0 cursor-pointer"
                    >
                      Inspect Logs →
                    </button>
                  </div>
                </div>

                {/* Telemetry Sparklines (CPU / RAM / Network) */}
                <div className="lg:col-span-5 rounded-2xl spx-obsidian-card p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Activity className="size-4 text-sky-400" />
                      <span>Runtime Telemetry</span>
                    </h2>
                    <span className="text-[10px] spx-mono text-zinc-500">CPU % &amp; RAM MB</span>
                  </div>
                  <div className="h-40 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData}>
                        <XAxis dataKey="t" stroke="#52525B" fontSize={10} />
                        <YAxis stroke="#52525B" fontSize={10} width={32} />
                        <Tooltip
                          contentStyle={{
                            background: "#090B11",
                            border: "1px solid rgba(255,255,255,0.12)",
                            borderRadius: 8,
                            fontSize: 11,
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="cpu"
                          name="CPU %"
                          stroke="#38BDF8"
                          fill="rgba(56,189,248,0.16)"
                        />
                        <Area
                          type="monotone"
                          dataKey="ram"
                          name="RAM MB"
                          stroke="#10B981"
                          fill="rgba(16,185,129,0.12)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Vercel-Style Visitor, Traffic, WAF & Edge Usage Analytics */}
              {(() => {
                const analytics = data.analytics ?? {
                  source: "none" as const,
                  windowHours: 24,
                  uniqueVisitors: 0,
                  pageViews: 0,
                  totalRequests: 0,
                  bandwidthMb: 0,
                  avgLatencyMs: 0,
                  wafBlockedCount: 0,
                  errorRatePct: 0,
                  statusBreakdown: { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 },
                  topPaths: [],
                  hourlySeries: [],
                  waf: { active: true, autoSsl: true, rateLimitRps: 45, shieldHeaders: true },
                };
                const totalStatus =
                  analytics.statusBreakdown.s2xx +
                  analytics.statusBreakdown.s3xx +
                  analytics.statusBreakdown.s4xx +
                  analytics.statusBreakdown.s5xx;
                const series =
                  analytics.hourlySeries.length > 0
                    ? analytics.hourlySeries
                    : [{ t: "Now", visitors: 0, requests: 0, blocked: 0 }];
                return (
                  <div className="rounded-2xl spx-obsidian-card p-5 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                          <Globe className="size-4 text-emerald-400" />
                          <span>Visitor, Usage &amp; WAF Analytics</span>
                        </h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Live {analytics.windowHours}h traffic &amp; WAF logs for{" "}
                          <span className="spx-mono text-zinc-200">{defaultProjectDomain}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] spx-mono">
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                          <ShieldCheck className="size-3" />
                          <span>SparrowX WAF Active</span>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-sky-300">
                          <span>Auto-SSL TLS 1.3</span>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-violet-300">
                          <span>5s Zipped Backup</span>
                        </span>
                      </div>
                    </div>

                    {/* 4 Vercel-Style KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 space-y-1">
                        <div className="text-[11px] text-zinc-400">Unique Visitors (24h)</div>
                        <div className="text-2xl font-semibold text-white tabular-nums spx-mono">
                          {analytics.uniqueVisitors.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-500 spx-mono">
                          SHA-256 privacy-hashed IPs
                        </div>
                      </div>
                      <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 space-y-1">
                        <div className="text-[11px] text-zinc-400">Page Views &amp; Requests</div>
                        <div className="text-2xl font-semibold text-white tabular-nums spx-mono">
                          {analytics.pageViews.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-500 spx-mono tabular-nums">
                          {analytics.totalRequests.toLocaleString()} total requests
                        </div>
                      </div>
                      <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 space-y-1">
                        <div className="text-[11px] text-zinc-400">WAF Threats Blocked</div>
                        <div className="text-2xl font-semibold text-emerald-300 tabular-nums spx-mono">
                          {analytics.wafBlockedCount.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-500 spx-mono">
                          HTTP 403 / 429 · {analytics.waf.rateLimitRps} rps limit
                        </div>
                      </div>
                      <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 space-y-1">
                        <div className="text-[11px] text-zinc-400">Bandwidth &amp; Avg Latency</div>
                        <div className="text-2xl font-semibold text-sky-300 tabular-nums spx-mono">
                          {analytics.bandwidthMb.toFixed(2)} MB
                        </div>
                        <div className="text-[10px] text-zinc-500 spx-mono tabular-nums">
                          {analytics.avgLatencyMs}ms avg · {analytics.errorRatePct}% 5xx
                        </div>
                      </div>
                    </div>

                    {/* Chart + Top Paths / Status Breakdown */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-7 rounded-xl border border-white/[0.07] bg-[#06080E] p-4 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-200">
                            Visitors &amp; Edge Traffic (12h)
                          </span>
                          <span className="text-[10px] spx-mono text-zinc-500">
                            Visitors · Requests · Blocked
                          </span>
                        </div>
                        {analytics.totalRequests === 0 ? (
                          <div className="h-44 flex items-center justify-center text-center text-xs text-zinc-500 px-4">
                            Waiting for first live visitor request on {defaultProjectDomain}. Real
                            traffic, visitor counts, and WAF blocks appear automatically.
                          </div>
                        ) : (
                          <div className="h-44 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <AreaChart data={series}>
                                <XAxis dataKey="t" stroke="#52525B" fontSize={10} />
                                <YAxis stroke="#52525B" fontSize={10} width={30} />
                                <Tooltip
                                  contentStyle={{
                                    background: "#090B11",
                                    border: "1px solid rgba(255,255,255,0.12)",
                                    borderRadius: 8,
                                    fontSize: 11,
                                  }}
                                />
                                <Area
                                  type="monotone"
                                  dataKey="requests"
                                  name="Requests"
                                  stroke="#38BDF8"
                                  fill="rgba(56,189,248,0.16)"
                                />
                                <Area
                                  type="monotone"
                                  dataKey="visitors"
                                  name="Visitors"
                                  stroke="#10B981"
                                  fill="rgba(16,185,129,0.14)"
                                />
                                <Area
                                  type="monotone"
                                  dataKey="blocked"
                                  name="WAF Blocked"
                                  stroke="#F59E0B"
                                  fill="rgba(245,158,11,0.14)"
                                />
                              </AreaChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-5 rounded-xl border border-white/[0.07] bg-[#06080E] p-4 space-y-4">
                        <div className="space-y-2">
                          <div className="text-xs font-medium text-zinc-200">
                            HTTP Status Breakdown
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[11px] spx-mono tabular-nums">
                            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 py-2">
                              <div className="text-emerald-300 font-semibold">
                                {analytics.statusBreakdown.s2xx}
                              </div>
                              <div className="text-[10px] text-zinc-500">2xx</div>
                            </div>
                            <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 py-2">
                              <div className="text-sky-300 font-semibold">
                                {analytics.statusBreakdown.s3xx}
                              </div>
                              <div className="text-[10px] text-zinc-500">3xx</div>
                            </div>
                            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 py-2">
                              <div className="text-amber-300 font-semibold">
                                {analytics.statusBreakdown.s4xx}
                              </div>
                              <div className="text-[10px] text-zinc-500">4xx</div>
                            </div>
                            <div className="rounded-lg border border-red-500/20 bg-red-500/5 py-2">
                              <div className="text-red-300 font-semibold">
                                {analytics.statusBreakdown.s5xx}
                              </div>
                              <div className="text-[10px] text-zinc-500">5xx</div>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-200">Top Paths</span>
                            <span className="text-[10px] spx-mono text-zinc-500">
                              {totalStatus} total
                            </span>
                          </div>
                          {analytics.topPaths.length === 0 ? (
                            <div className="text-[11px] text-zinc-500 py-2">
                              No route hits logged yet.
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {analytics.topPaths.map((tp) => (
                                <div
                                  key={tp.path}
                                  className="flex items-center justify-between gap-2 text-[11px] spx-mono"
                                >
                                  <span className="text-zinc-300 truncate">{tp.path}</span>
                                  <span className="text-zinc-500 shrink-0 tabular-nums">
                                    {tp.requests} req · {tp.avgLatencyMs}ms
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB 2: DEPLOYMENTS TIMELINE + 1-CLICK ROLLBACK */}
          {tab === "deployments" && (
            <div className="rounded-2xl spx-obsidian-card overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">Deployment History</h2>
                  <p className="text-xs text-zinc-400">
                    Immutable OCI image tags allow 1-click zero-rebuild rollback to any prior build.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {data.deployments.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    No deployments recorded yet.
                  </div>
                ) : (
                  data.deployments.map((dep) => (
                    <div
                      key={dep.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={dep.status} />
                          <span className="spx-mono text-xs text-white font-medium">
                            {dep.commitSha?.slice(0, 7) || dep.id.slice(-7)}
                          </span>
                          <span className="rounded border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] spx-mono text-zinc-400">
                            {dep.triggerSource}
                          </span>
                          <span className="text-[11px] spx-mono text-zinc-500">
                            <GitBranch className="size-3 inline mr-1" />
                            {dep.branch}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300 truncate">{dep.commitMessage}</p>
                        <div className="text-[11px] spx-mono text-zinc-500 tabular-nums">
                          {formatRelativeTime(dep.createdAt)}
                          {dep.durationMs ? ` · ${(dep.durationMs / 1000).toFixed(1)}s build` : ""}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => switchTab("logs")}
                          className="h-8 rounded-md spx-ghost-btn px-3 text-xs cursor-pointer"
                        >
                          Logs
                        </button>
                        {dep.imageTag && dep.id !== project.activeDeploymentId && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void runLifecycle("rollback", dep.id)}
                            className="h-8 rounded-md spx-silver-btn px-3 text-xs font-semibold cursor-pointer"
                          >
                            Rollback
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: FULL-BLEED JETBRAINS MONO LIVE SSE LOG TERMINAL */}
          {tab === "logs" && (
            <div className="rounded-2xl spx-obsidian-card overflow-hidden">
              {/* Live Build Progress & ETA Header */}
              <div className="px-4 py-3.5 border-b border-white/[0.07] bg-[#07090F] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {BUILD_STAGES.map((s, idx) => {
                      const stageIdx = BUILD_STAGES.findIndex(
                        (x) => x.id === buildProgress.currentStage,
                      );
                      const isDone =
                        buildProgress.isReady ||
                        (buildProgress.stagesSeen.has(s.id) &&
                          (buildProgress.currentStage !== s.id || buildProgress.isFailed));
                      const isActive =
                        isBuildActive &&
                        buildProgress.currentStage === s.id &&
                        !buildProgress.isReady &&
                        !buildProgress.isFailed;
                      const isPending = !isDone && !isActive && stageIdx < idx;
                      return (
                        <span
                          key={s.id}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] spx-mono ${
                            isDone
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : isActive
                                ? "border-sky-400/45 bg-sky-500/15 text-sky-200"
                                : isPending
                                  ? "border-white/[0.07] bg-white/[0.02] text-zinc-500"
                                  : "border-white/[0.07] bg-white/[0.02] text-zinc-400"
                          }`}
                        >
                          {isDone ? (
                            <Check className="size-3 text-emerald-400" />
                          ) : isActive ? (
                            <Loader2 className="size-3 text-sky-300 animate-spin" />
                          ) : (
                            <span>0{idx + 1}</span>
                          )}
                          <span>{s.label}</span>
                        </span>
                      );
                    })}
                  </div>

                  <BuildElapsedTicker
                    startRef={buildProgress.startRef}
                    durationMs={activeDeployment?.durationMs}
                    estimatedTotalSec={buildProgress.estimatedTotalSec}
                    isBuildActive={isBuildActive}
                    isFailed={buildProgress.isFailed}
                    isReady={buildProgress.isReady}
                    sseConnected={sseConnected}
                  />
                </div>

                {/* Animated Progress Bar & Active Step */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-200 truncate">
                      {isBuildActive ? (
                        <Loader2 className="size-3.5 text-sky-400 animate-spin shrink-0" />
                      ) : buildProgress.isReady ? (
                        <Check className="size-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Terminal className="size-3.5 text-red-400 shrink-0" />
                      )}
                      <span className="truncate">{buildProgress.activeStepText}</span>
                    </span>
                    <span className="spx-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                      {buildProgress.progressPct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${
                        buildProgress.isFailed
                          ? "bg-red-500"
                          : buildProgress.isReady
                            ? "bg-emerald-500"
                            : "bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 animate-pulse"
                      }`}
                      style={{ width: `${buildProgress.progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Useful Deployment Info Strip */}
                {project && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-0.5 text-[11px] spx-mono">
                    <div className="rounded-lg border border-white/[0.06] bg-[#040508]/90 px-3 py-2 flex items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Live Domain
                        </div>
                        <a
                          href={defaultProjectUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-300 hover:underline truncate block"
                        >
                          {defaultProjectDomain}
                        </a>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText("logs-domain", defaultProjectUrl)}
                        className="text-zinc-500 hover:text-white shrink-0 cursor-pointer"
                        title="Copy live URL"
                      >
                        {copiedId === "logs-domain" ? (
                          <Check className="size-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#040508]/90 px-3 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Source
                      </div>
                      <div className="text-zinc-200 truncate">
                        {project.branch}
                        {activeDeployment?.commitSha || project.commitSha
                          ? ` · ${(activeDeployment?.commitSha || project.commitSha || "").slice(0, 7)}`
                          : ""}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#040508]/90 px-3 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Build
                      </div>
                      <div className="text-zinc-200 truncate">
                        {project.framework} · {project.buildMethod} · :{project.port}
                      </div>
                    </div>
                    <div className="rounded-lg border border-white/[0.06] bg-[#040508]/90 px-3 py-2 min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Compute
                      </div>
                      <div className="text-zinc-200 truncate tabular-nums">
                        {project.tier} · {project.region} · {streamLogs.length} lines
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Ready Hand-Off Banner when Live */}
              {project && buildProgress.isFailed && (() => {
                const authPattern =
                  /invalid username or token|authentication failed|could not read username|reconnect github|requires github authentication|git exited with code 128/i;
                const isGitAuthError =
                  authPattern.test(activeDeployment?.errorMessage || "") ||
                  streamLogs.some(
                    (l) =>
                      (l.stage === "clone" || l.stage === "build") && authPattern.test(l.message),
                  );
                if (!isGitAuthError) return null;
                return (
                  <div className="px-4 py-3 border-b border-amber-500/30 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-semibold text-amber-200">
                        Private GitHub repo or expired OAuth token detected
                      </div>
                      <p className="text-[11px] text-amber-100/80 leading-relaxed">
                        Reconnect your GitHub account to refresh repository access. For private
                        organization repos, ensure the SparrowX GitHub App has{" "}
                        <span className="font-semibold text-amber-100">Contents: Read-only</span>{" "}
                        access — or add a{" "}
                        <code className="spx-mono text-amber-200">GITHUB_TOKEN</code> variable in
                        Environment Variables.
                      </p>
                    </div>
                    <a
                      href={buildGithubLoginHref(`/projects/${project.id}?tab=logs`, {
                        scope: "repo",
                      })}
                      className="h-8 rounded-md bg-amber-400 hover:bg-amber-300 text-[#05060A] font-semibold inline-flex items-center gap-1.5 px-3 text-xs shrink-0 transition-colors"
                    >
                      <GitBranch className="size-3.5" />
                      <span>Reconnect GitHub</span>
                    </a>
                  </div>
                );
              })()}

              {project && buildProgress.isReady && (
                <div className="px-4 py-3 border-b border-emerald-500/25 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="inline-flex items-center justify-center size-6 rounded-full bg-emerald-500/20 text-emerald-300 shrink-0">
                      <Check className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-emerald-200">
                        Your Website Is Live!
                      </div>
                      <a
                        href={defaultProjectUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] spx-mono text-emerald-300 hover:underline truncate block"
                      >
                        {defaultProjectUrl}
                      </a>
                    </div>
                    <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] spx-mono text-emerald-200">
                      <ShieldCheck className="size-3" />
                      <span>WAF Protected · Auto-SSL · Analytics Live</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyText("handoff-url", defaultProjectUrl)}
                      className="h-8 rounded-md spx-ghost-btn inline-flex items-center gap-1.5 px-3 text-xs cursor-pointer"
                    >
                      {copiedId === "handoff-url" ? (
                        <Check className="size-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                      <span>Copy URL</span>
                    </button>
                    <a
                      href={defaultProjectUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#05060A] font-semibold inline-flex items-center gap-1.5 px-3 text-xs transition-colors"
                    >
                      <span>Open Live Site</span>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>
                </div>
              )}

              {/* Log Toolbar */}
              <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/[0.07] flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:flex-1 sm:min-w-[180px]">
                  <Search className="size-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Filter build & runtime logs..."
                    className="w-full min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-obsidian-input pl-8 pr-3 text-xs spx-mono"
                  />
                </div>
                <select
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value as typeof logLevel)}
                  className="min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-obsidian-input px-2.5 text-xs"
                >
                  <option value="all" className="bg-[#090B11]">
                    All Levels
                  </option>
                  <option value="info" className="bg-[#090B11]">
                    Info
                  </option>
                  <option value="success" className="bg-[#090B11]">
                    Success
                  </option>
                  <option value="warn" className="bg-[#090B11]">
                    Warn
                  </option>
                  <option value="error" className="bg-[#090B11]">
                    Error
                  </option>
                </select>
                  <button
                    type="button"
                    onClick={() => setAutoScroll((v) => !v)}
                    className={`min-h-[40px] sm:min-h-0 sm:h-8 rounded-md px-2.5 text-xs border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                      autoScroll
                        ? "border-sky-400/35 bg-sky-400/10 text-sky-300"
                        : "border-white/10 text-zinc-400"
                    }`}
                  >
                    Auto-scroll: {autoScroll ? "ON" : "OFF"}
                  </button>
                  <button
                    type="button"
                    onClick={copyLogsToClipboard}
                    className="min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-ghost-btn inline-flex items-center gap-1.5 px-2.5 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                  >
                    {copiedId === "copy-all-logs" ? (
                      <Check className="size-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedId === "copy-all-logs" ? "Copied" : "Copy Logs"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadLogs}
                    className="min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-ghost-btn inline-flex items-center gap-1.5 px-2.5 text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                  >
                    <Download className="size-3.5" />
                    <span>Download</span>
                  </button>
              </div>

              {/* Terminal Viewport */}
              <div className="spx-terminal-dark bg-[#040508] p-3 sm:p-4 h-[55dvh] sm:h-[460px] overflow-auto spx-mono text-xs space-y-1.5">
                {filteredLogs.length === 0 ? (
                  <div className="text-zinc-500 py-10 text-center">
                    Waiting for deployment output...
                  </div>
                ) : (
                  filteredLogs.map((l) => (
                    <div key={l.id} className="flex items-start gap-2 sm:gap-2.5 leading-relaxed min-w-0">
                      <span className="text-zinc-600 shrink-0 tabular-nums text-[10px] sm:text-xs">
                        {new Date(l.createdAt).toLocaleTimeString("en-US", { hour12: false })}
                      </span>
                      <span className="text-zinc-500 uppercase shrink-0 w-16 sm:w-20 truncate text-[10px] sm:text-xs">
                        [{l.stage}]
                      </span>
                      <span
                        className={`whitespace-pre-wrap break-all min-w-0 ${
                          l.level === "error"
                            ? "text-red-400"
                            : l.level === "warn"
                              ? "text-amber-300"
                              : l.level === "success"
                                ? "text-emerald-400"
                                : "text-zinc-200"
                        }`}
                      >
                        {l.message}
                      </span>
                    </div>
                  ))
                )}
                {isBuildActive && (
                  <div className="flex items-center gap-2 pt-2 text-sky-300/90 animate-pulse">
                    <span>▸</span>
                    <span>{buildProgress.activeStepText} streaming live output</span>
                  </div>
                )}
                <div ref={logBottomRef} />
              </div>
            </div>
          )}

          {/* TAB 4: ENCRYPTED ENVIRONMENT VARIABLES */}
          {tab === "env" && (
            <div className="space-y-5 max-w-4xl">
              {envDirty && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
                  <span>Environment variables changed — redeploy to apply to live container.</span>
                  <button
                    type="button"
                    onClick={() => void runLifecycle("redeploy")}
                    className="h-8 rounded-md spx-silver-btn px-3 text-xs font-semibold cursor-pointer"
                  >
                    Save &amp; Trigger Redeploy
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSaveEnvVar}
                className="rounded-2xl spx-obsidian-card p-5 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
              >
                <input
                  type="text"
                  value={envKey}
                  onChange={(e) => setEnvKey(e.target.value)}
                  placeholder="DATABASE_URL"
                  className="sm:col-span-4 h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                />
                <input
                  type="password"
                  value={envVal}
                  onChange={(e) => setEnvVal(e.target.value)}
                  placeholder="Encrypted secret value"
                  className="sm:col-span-4 h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                />
                <select
                  value={envTarget}
                  onChange={(e) => setEnvTarget(e.target.value as typeof envTarget)}
                  className="sm:col-span-2 h-10 rounded-lg spx-obsidian-input px-2 text-xs"
                >
                  <option value="Production" className="bg-[#090B11]">
                    Production
                  </option>
                  <option value="Preview" className="bg-[#090B11]">
                    Preview
                  </option>
                  <option value="Development" className="bg-[#090B11]">
                    Development
                  </option>
                </select>
                <button
                  type="submit"
                  className="sm:col-span-2 h-10 rounded-lg spx-silver-btn text-xs font-semibold cursor-pointer"
                >
                  Save Secret
                </button>
              </form>

              <div className="rounded-2xl spx-obsidian-card p-5 space-y-2.5">
                <div className="text-xs font-medium text-zinc-300">Bulk Import (.env)</div>
                <textarea
                  rows={3}
                  value={bulkEnv}
                  onChange={(e) => setBulkEnv(e.target.value)}
                  placeholder="KEY_A=value_a&#10;KEY_B=value_b"
                  className="w-full rounded-lg spx-obsidian-input p-3 text-xs spx-mono"
                />
                <button
                  type="button"
                  onClick={() => void handleBulkEnvImport()}
                  className="h-8 rounded-lg spx-ghost-btn px-3 text-xs cursor-pointer"
                >
                  Import &amp; Encrypt Block
                </button>
              </div>

              <div className="rounded-2xl spx-obsidian-card divide-y divide-white/[0.06]">
                {data.envVars.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500">
                    No environment variables saved for this project.
                  </div>
                ) : (
                  data.envVars.map((v) => {
                    const revealed = revealedEnvMap[v.id];
                    return (
                      <div
                        key={v.id}
                        className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs spx-mono font-semibold text-white break-all">
                            {v.key}
                          </div>
                          <div className="text-[11px] spx-mono text-zinc-400 mt-0.5 break-all">
                            {revealed !== undefined ? revealed : v.value} ·{" "}
                            <span className="text-zinc-500">{v.target}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {revealed !== undefined && (
                            <button
                              type="button"
                              onClick={() => copyText(`env-${v.id}`, revealed)}
                              aria-label={`Copy ${v.key} value`}
                              className="size-10 sm:size-8 rounded-md spx-ghost-btn grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                            >
                              {copiedId === `env-${v.id}` ? (
                                <Check className="size-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="size-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRevealEnv(v.id)}
                            aria-label="Reveal value"
                            className="size-10 sm:size-8 rounded-md spx-ghost-btn grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                          >
                            {revealed !== undefined ? (
                              <EyeOff className="size-3.5" />
                            ) : (
                              <Eye className="size-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteEnv(v.id)}
                            aria-label="Delete variable"
                            className="size-10 sm:size-8 rounded-md spx-ghost-btn hover:text-red-400 grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/35"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 5: DOMAINS & AUTOMATED LET'S ENCRYPT SSL */}
          {tab === "domains" && (() => {
            const isCustomDomainLocked =
              project.tier === "starter" && user?.role !== "admin";
            return (
              <div className="space-y-5 max-w-4xl">
                {isCustomDomainLocked ? (
                  <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="text-sm font-semibold text-amber-200">
                        Custom Domains Require a Paid Plan
                      </div>
                      <p className="text-xs text-amber-100/80 leading-relaxed">
                        Free Starter deployments use your SparrowX-assigned domain (
                        <span className="spx-mono text-amber-100">{defaultProjectDomain}</span>).
                        Upgrade to <span className="font-semibold">Growth</span> or{" "}
                        <span className="font-semibold">Scale</span> to connect your own custom
                        domain with automated Let&apos;s Encrypt SSL.
                      </p>
                    </div>
                    <a
                      href="/billing"
                      className="h-9 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#05060A] font-semibold inline-flex items-center justify-center px-4 text-xs shrink-0 transition-colors"
                    >
                      Upgrade to Paid Plan
                    </a>
                  </div>
                ) : (
                  <form
                    onSubmit={handleAttachDomain}
                    className="rounded-2xl spx-obsidian-card p-5 flex flex-col sm:flex-row gap-3"
                  >
                    <input
                      type="text"
                      value={newDomain}
                      onChange={(e) => setNewDomain(e.target.value)}
                      placeholder="app.yourdomain.in"
                      className="flex-1 h-10 rounded-lg spx-obsidian-input px-3.5 text-sm spx-mono"
                    />
                    <button
                      type="submit"
                      className="h-10 rounded-lg spx-silver-btn inline-flex items-center justify-center gap-1.5 px-5 text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="size-3.5" />
                      <span>Add Custom Domain</span>
                    </button>
                  </form>
                )}

              <div className="rounded-2xl spx-obsidian-card divide-y divide-white/[0.06]">
                {data.domains.map((dom) => (
                  <div key={dom.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm spx-mono font-semibold text-white break-all">
                          {dom.domain}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {dom.isDefault ? "Default SparrowX Subdomain" : "Custom Domain"} · TLS:{" "}
                          <span className="spx-mono text-zinc-200">{dom.tlsStatus}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge status={dom.verified ? "Active" : "Pending"} />
                        {!dom.isDefault && (
                          <button
                            type="button"
                            disabled={verifyingDomainId === dom.id}
                            onClick={() => void handleVerifyDomain(dom.id)}
                            className="min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-ghost-btn px-3 text-xs cursor-pointer"
                          >
                            {verifyingDomainId === dom.id ? "Checking DNS..." : "Verify DNS"}
                          </button>
                        )}
                      </div>
                    </div>

                    {!dom.isDefault && !dom.verified && (
                      <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs spx-mono">
                        <div>
                          <div className="text-[10px] text-zinc-500">TYPE</div>
                          <div className="text-zinc-200 mt-0.5">CNAME</div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] text-zinc-500">NAME</div>
                          <div className="text-zinc-200 mt-0.5 break-all">{dom.domain}</div>
                        </div>
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="min-w-0">
                            <div className="text-[10px] text-zinc-500">VALUE</div>
                            <div className="text-sky-400 mt-0.5 break-all">{dom.verificationTarget}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(dom.id, dom.verificationTarget)}
                            aria-label="Copy verification target"
                            className="size-10 sm:size-7 rounded spx-ghost-btn grid place-items-center cursor-pointer shrink-0"
                          >
                            {copiedId === dom.id ? (
                              <Check className="size-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            );
          })()}

          {/* TAB 6: SETTINGS & DANGER ZONE */}
          {tab === "settings" && (
            <div className="space-y-6 max-w-4xl">
              <form
                onSubmit={handleSaveSettings}
                className="rounded-2xl spx-obsidian-card p-4 sm:p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">Build &amp; Git Settings</h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Auto-deploy branch webhooks, build commands, and healthchecks.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={cfgAutoDeploy}
                      onChange={(e) => setCfgAutoDeploy(e.target.checked)}
                      className="size-4 accent-white"
                    />
                    <span>Git Push Auto-Deploy</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Production Branch</label>
                    <input
                      type="text"
                      value={cfgBranch}
                      onChange={(e) => setCfgBranch(e.target.value)}
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Root Directory</label>
                    <input
                      type="text"
                      value={cfgRootDir}
                      onChange={(e) => setCfgRootDir(e.target.value)}
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Build Command</label>
                    <input
                      type="text"
                      value={cfgBuildCmd}
                      onChange={(e) => setCfgBuildCmd(e.target.value)}
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Start Command</label>
                    <input
                      type="text"
                      value={cfgStartCmd}
                      onChange={(e) => setCfgStartCmd(e.target.value)}
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Healthcheck Path</label>
                    <input
                      type="text"
                      value={cfgHealthPath}
                      onChange={(e) => setCfgHealthPath(e.target.value)}
                      placeholder="/health"
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs spx-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-300 block">Compute Tier</label>
                    <select
                      value={cfgTier}
                      onChange={(e) => setCfgTier(e.target.value as typeof cfgTier)}
                      className="w-full h-10 rounded-lg spx-obsidian-input px-3 text-xs"
                    >
                      <option value="starter" className="bg-[#090B11]">
                        Starter (1 vCPU / 1 GB RAM)
                      </option>
                      <option value="growth" className="bg-[#090B11]">
                        Growth (2 vCPU / 4 GB RAM)
                      </option>
                      <option value="scale" className="bg-[#090B11]">
                        Scale (4 vCPU / 8 GB RAM)
                      </option>
                    </select>
                  </div>
                </div>

                {/* GitHub Webhook Endpoint Info */}
                <div className="rounded-xl border border-white/[0.07] bg-[#06080E] p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-zinc-300 font-medium flex items-center gap-1.5">
                      <ShieldCheck className="size-3.5 text-emerald-400 shrink-0" />
                      <span>GitHub Push Webhook (HMAC-SHA256)</span>
                    </div>
                    <div className="spx-mono text-[11px] text-zinc-400 break-all">
                      https://deploy.{hostDomain}/api/webhooks/github
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText("wh-url", `https://deploy.${hostDomain}/api/webhooks/github`)
                    }
                    className="min-h-[40px] sm:min-h-0 sm:h-8 rounded-md spx-ghost-btn px-3 text-xs cursor-pointer shrink-0"
                  >
                    Copy Webhook URL
                  </button>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busyAction === "settings"}
                    className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg spx-silver-btn px-4 text-xs font-semibold cursor-pointer"
                  >
                    {busyAction === "settings" ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>

              {/* Danger Zone */}
              <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.05] p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-red-300">Danger Zone</h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Deletes this project, secrets, routes, and container permanently.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyAction === "delete"}
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 px-4 text-xs font-semibold text-red-200 cursor-pointer shrink-0"
                >
                  Delete Project
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <dialog
        ref={deleteDialogRef}
        className="spx-native-dialog"
        aria-labelledby="confirm-delete-project-title"
        onCancel={() => setConfirmDeleteOpen(false)}
      >
        <div className="w-full rounded-2xl border border-red-500/30 bg-[#080A0F] p-6 text-zinc-100 shadow-2xl">
          <h2 id="confirm-delete-project-title" className="text-base font-semibold text-white">
            Delete &ldquo;{data?.project.name}&rdquo;?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            This permanently deletes the project, its encrypted environment variables, proxy
            routes, and running container. This action cannot be undone.
          </p>
          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className="h-9 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] px-4 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyAction === "delete"}
              onClick={() => void handleDeleteProject()}
              className="h-9 rounded-lg border border-red-500/45 bg-red-500/20 hover:bg-red-500/30 px-4 text-xs font-semibold text-red-100 cursor-pointer"
            >
              {busyAction === "delete" ? "Deleting..." : "Confirm Delete"}
            </button>
          </div>
        </div>
      </dialog>
    </DeployAppShell>
  );
}
