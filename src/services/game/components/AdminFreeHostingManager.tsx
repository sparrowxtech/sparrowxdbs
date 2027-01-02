import { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Server,
  Sliders,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface FreeConfig {
  enabled: boolean;
  batchLabel: string;
  globalSlotCap: number;
  renewalDays: number;
  graceDeleteDays: number;
  idleSleepMinutes: number;
  loginInactivityHours: number;
  inactivityDeleteDays: number;
  autoHibernateEmpty: boolean;
  hibernateAllServers: boolean;
  requireVerifiedEmail: boolean;
  requireDiscordOauth: boolean;
  requireDiscordGuild: boolean;
  discordLeaveGraceHours: number;
  discordGuildId: string;
  discordInviteUrl: string;
  motdBranding: string;
  upgradeBannerText: string;
}

interface FreeNode {
  pteroNodeId: number;
  pteroLocationId: number;
  name: string;
  fqdn: string;
  publicAlias: string;
  enabled: boolean;
  maxSlots: number;
  priority: number;
}

interface LivePteroNode {
  id: number;
  name: string;
  fqdn: string;
  locationId: number;
  locationShort: string | null;
  memoryMb: number;
  diskMb: number;
  maintenanceMode: boolean;
  freeAllocationsCount: number;
  totalAllocationsCount: number;
}

interface LiveEgg {
  nest: number;
  egg: number;
  nestName: string;
  eggName: string;
}

interface FreePlan {
  id: string;
  name: string;
  enabled: boolean;
  ramMb: number;
  cpuPercent: number;
  diskMb: number;
  databasesLimit: number;
  backupsLimit: number;
  allocationsLimit: number;
  ioWeight: number;
  slotCap: number;
  allowedEggs: Array<{ nestId: number; eggId: number; label: string }>;
  startupEnv: Record<string, string>;
  sortOrder: number;
}

interface FreeServer {
  subscriptionId: string;
  clientEmail: string | null;
  discordUsername: string | null;
  pteroServerId: number | null;
  planName: string;
  pteroNodeId: number | null;
  status: string;
  expiresAt: string;
  suspendedReason: string | null;
}

type SubTab = "nodes" | "plans" | "settings" | "servers";

export function AdminFreeHostingManager() {
  const [subTab, setSubTab] = useState<SubTab>("nodes");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [config, setConfig] = useState<FreeConfig | null>(null);
  const [nodes, setNodes] = useState<FreeNode[]>([]);
  const [liveNodes, setLiveNodes] = useState<LivePteroNode[]>([]);
  const [liveEggs, setLiveEggs] = useState<LiveEgg[]>([]);
  const [plans, setPlans] = useState<FreePlan[]>([]);
  const [servers, setServers] = useState<FreeServer[]>([]);
  const [freePanelUrl, setFreePanelUrl] = useState<string>("https://free.game.sparrowx.net");
  const [panelError, setPanelError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const isBusy = busy !== null;

  const [manualNodeId, setManualNodeId] = useState("");
  const [manualLocId, setManualLocId] = useState("1");
  const [manualNodeName, setManualNodeName] = useState("India — Free Game Node");
  const [manualMaxSlots, setManualMaxSlots] = useState("60");
  const [manualAlias, setManualAlias] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/free-hosting", {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        config?: FreeConfig;
        nodes?: FreeNode[];
        liveNodes?: LivePteroNode[];
        liveEggs?: LiveEgg[];
        plans?: FreePlan[];
        freeServers?: FreeServer[];
        freePanelUrl?: string;
        panelError?: string | null;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed (${res.status})`);
      }
      if (json.config) setConfig(json.config);
      setNodes(json.nodes ?? []);
      setLiveNodes(json.liveNodes ?? []);
      setLiveEggs(json.liveEggs ?? []);
      setPlans(json.plans ?? []);
      setServers(json.freeServers ?? []);
      if (json.freePanelUrl) setFreePanelUrl(json.freePanelUrl);
      setPanelError(json.panelError ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load Free Hosting admin config.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const postAction = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/free-hosting", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const rawText = await res.text();
      let json: {
        ok?: boolean;
        error?: string;
        message?: string;
        backendNote?: string;
        config?: FreeConfig;
        nodes?: FreeNode[];
        plans?: FreePlan[];
        freeServers?: FreeServer[];
        suspendedExpired?: number;
        deletedPastGrace?: number;
        deletedInactive?: number;
        stoppedInactiveLogin?: number;
        hibernatedEmpty?: number;
      } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as typeof json) : {};
      } catch {
        throw new Error(`Unexpected server response (${res.status})`);
      }
      if (!res.ok || !json.ok) {
        const errText = json.error || `Action failed (${res.status}).`;
        setNotice({ tone: "err", text: errText });
        toast.error(errText);
        return;
      }
      if (json.config) setConfig(json.config);
      if (json.nodes) setNodes(json.nodes);
      if (json.plans) setPlans(json.plans);
      if (json.freeServers) setServers(json.freeServers);
      const extra = json.backendNote || json.message;
      const baseMsg =
        typeof json.suspendedExpired === "number"
          ? `Sweep done: ${json.suspendedExpired} suspended, ${json.stoppedInactiveLogin ?? 0} stopped (no login), ${json.hibernatedEmpty ?? 0} hibernated (0 players), ${(json.deletedPastGrace ?? 0) + (json.deletedInactive ?? 0)} deleted.`
          : extra || "Saved to live Free Hosting configuration.";
      setNotice({ tone: "ok", text: baseMsg });
      toast.success(baseMsg);
    } catch (err) {
      const errText = err instanceof Error ? err.message : "Request failed.";
      setNotice({ tone: "err", text: errText });
      toast.error(errText);
    } finally {
      setBusy(null);
    }
  };

  const removeNode = async (nodeId: number) => {
    if (!window.confirm(`Remove Node #${nodeId} from the Free Hosting Pool?`)) return;
    setBusy(`del-node-${nodeId}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/free-hosting?nodeId=${nodeId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const rawText = await res.text();
      let json: { ok?: boolean; nodes?: FreeNode[]; error?: string; message?: string; backendNote?: string } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as typeof json) : {};
      } catch {
        throw new Error(`Unexpected server response (${res.status})`);
      }
      if (!res.ok || !json.ok) {
        const errText = json.error || `Failed to remove node (${res.status}).`;
        setNotice({ tone: "err", text: errText });
        toast.error(errText);
        return;
      }
      setNodes(json.nodes ?? []);
      const okMsg = json.backendNote || json.message || `Removed Node #${nodeId} from Free Pool.`;
      setNotice({ tone: "ok", text: okMsg });
      toast.success(okMsg);
    } catch (err) {
      const errText = err instanceof Error ? err.message : "Failed to remove node.";
      setNotice({ tone: "err", text: errText });
      toast.error(errText);
    } finally {
      setBusy(null);
    }
  };

  const toggleEggOnPlan = (planId: string, egg: LiveEgg) => {
    setPlans((prev) =>
      prev.map((p) => {
        if (p.id !== planId) return p;
        const exists = p.allowedEggs.some((e) => e.eggId === egg.egg);
        const allowedEggs = exists
          ? p.allowedEggs.filter((e) => e.eggId !== egg.egg)
          : [...p.allowedEggs, { nestId: egg.nest, eggId: egg.egg, label: egg.eggName }];
        return { ...p, allowedEggs };
      }),
    );
  };

  if (loading && !config) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#050505] p-6 text-sm text-zinc-400">
        <Loader2 className="size-4 animate-spin text-sky-400" /> Loading Free Hosting &amp; Nodes…
      </div>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#050505] p-4 sm:p-5 text-zinc-100 min-w-0 max-w-full overflow-hidden">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <img
            src="/sparrowx-logo.png"
            alt="SparrowX"
            width={28}
            height={28}
            className="size-7 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-white">
              Free Hosting &amp; Node Pool Manager
            </h2>
            <p className="text-xs text-zinc-400">
              Connected to <span className="font-mono text-sky-400">{freePanelUrl}</span> — add free game nodes, edit Batch #1 caps, allowlist eggs, and configure Discord gates live.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-[44px] sm:min-h-0"
            disabled={isBusy}
            onClick={() => void postAction({ action: "run_cleanup" }, "cleanup")}
          >
            {busy === "cleanup" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Run Cleanup Now
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={loading} className="min-h-[44px] sm:min-h-0" onClick={() => void loadAll()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Sync Panel
          </Button>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 break-words">
            {notice.tone === "ok" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="size-4 shrink-0 text-rose-400" />
            )}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
            className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}
      {panelError && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
          Panel Live Sync Note: {panelError}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto max-w-full border-b border-white/10 pb-2">
        {(
          [
            { id: "nodes" as const, label: `Nodes Pool (${nodes.length})`, icon: Server },
            { id: "plans" as const, label: `Plans & Egg Allowlist (${plans.length})`, icon: Sliders },
            { id: "settings" as const, label: "Discord Gate & Settings", icon: Users },
            { id: "servers" as const, label: `Active Free Servers (${servers.length})`, icon: Server },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                subTab === t.id
                  ? "bg-sky-500 text-zinc-950"
                  : "bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
              }`}
            >
              <Icon className="size-3.5 shrink-0" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* NODES TAB */}
      {subTab === "nodes" && (
        <div className="space-y-5">
          {liveNodes.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Live Pterodactyl Panel Nodes
              </h3>
              <div className="grid gap-3 md:grid-cols-2">
                {liveNodes.map((ln) => {
                  const configured = nodes.find((n) => n.pteroNodeId === ln.id);
                  return (
                    <div
                      key={ln.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#05060A] p-3.5 min-w-0"
                    >
                      <div className="text-xs space-y-0.5 min-w-0">
                        <p className="font-semibold text-white break-words">
                          #{ln.id} · {ln.name}
                        </p>
                        <p className="font-mono text-[11px] text-zinc-400 break-words">
                          Loc #{ln.locationId} ({ln.locationShort || "—"}) · {Math.round(ln.memoryMb / 1024)} GB RAM ·{" "}
                          {ln.freeAllocationsCount}/{ln.totalAllocationsCount} free ports
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy === `add-node-${ln.id}`}
                        className={`shrink-0 min-h-[40px] sm:min-h-0 ${configured ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/35" : "bg-sky-500 text-zinc-950"}`}
                        onClick={() =>
                          void postAction(
                            {
                              action: "upsert_node",
                              pteroNodeId: ln.id,
                              pteroLocationId: ln.locationId,
                              name: ln.name,
                              fqdn: ln.fqdn,
                              publicAlias: configured?.publicAlias || "",
                              enabled: configured ? !configured.enabled : true,
                              maxSlots: configured?.maxSlots ?? 60,
                              priority: configured?.priority ?? 10,
                            },
                            `add-node-${ln.id}`,
                          )
                        }
                      >
                        {configured ? (configured.enabled ? "Enabled" : "Disabled") : "Add to Free Pool"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Configured Free Pool Nodes */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Configured Free Pool Nodes
            </h3>
            {nodes.length === 0 ? (
              <p className="rounded-xl border border-white/10 bg-[#05060A] p-4 text-xs text-zinc-400">
                No nodes added yet. Click &ldquo;Add to Free Pool&rdquo; above or register a Node ID below.
              </p>
            ) : (
              <div className="space-y-2">
                {nodes.map((n) => (
                  <div
                    key={n.pteroNodeId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#05060A] p-3.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        Node #{n.pteroNodeId} · {n.name}
                      </p>
                      <p className="font-mono text-[11px] text-zinc-400">
                        Loc #{n.pteroLocationId} · Max {n.maxSlots} slots · Alias: {n.publicAlias || n.fqdn || "Default"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() =>
                          void postAction(
                            { action: "upsert_node", ...n, enabled: !n.enabled },
                            `toggle-${n.pteroNodeId}`,
                          )
                        }
                      >
                        {busy === `toggle-${n.pteroNodeId}` && <Loader2 className="size-3 animate-spin" />}
                        {n.enabled ? "Disable" : "Enable"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        className="text-rose-400 hover:bg-rose-500/15"
                        onClick={() => void removeNode(n.pteroNodeId)}
                      >
                        {busy === `del-node-${n.pteroNodeId}` ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="size-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manual Node Registration */}
          <form
            className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#05060A] p-4 sm:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              const nid = Number(manualNodeId);
              const lid = Number(manualLocId);
              if (!Number.isInteger(nid) || nid <= 0) {
                toast.error("Enter a valid Pterodactyl Node ID.");
                return;
              }
              void postAction(
                {
                  action: "upsert_node",
                  pteroNodeId: nid,
                  pteroLocationId: Number.isInteger(lid) && lid > 0 ? lid : 1,
                  name: manualNodeName.trim() || `Node #${nid}`,
                  fqdn: "",
                  publicAlias: manualAlias.trim(),
                  enabled: true,
                  maxSlots: Number(manualMaxSlots) || 60,
                  priority: 10,
                },
                "manual-node",
              );
              setManualNodeId("");
            }}
          >
            <Input
              placeholder="Node ID (e.g. 2)"
              value={manualNodeId}
              onChange={(e) => setManualNodeId(e.target.value)}
              className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
            />
            <Input
              placeholder="Location ID (e.g. 2)"
              value={manualLocId}
              onChange={(e) => setManualLocId(e.target.value)}
              className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
            />
            <Input
              placeholder="Label (India — Free Game Node)"
              value={manualNodeName}
              onChange={(e) => setManualNodeName(e.target.value)}
              className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs sm:col-span-2"
            />
            <Input
              placeholder="Max Slots (60)"
              value={manualMaxSlots}
              onChange={(e) => setManualMaxSlots(e.target.value)}
              className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
            />
            <Button type="submit" size="sm" disabled={isBusy} className="min-h-[44px] sm:min-h-0 bg-sky-500 text-zinc-950 font-semibold">
              {busy === "manual-node" ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add Node
            </Button>
            <Input
              placeholder="Optional public IP/alias (e.g. in-free.sparrowx.net)"
              value={manualAlias}
              onChange={(e) => setManualAlias(e.target.value)}
              className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs sm:col-span-6"
            />
          </form>
        </div>
      )}

      {/* PLANS & EGG ALLOWLIST TAB */}
      {subTab === "plans" && (
        <div className="space-y-4">
          {plans.map((plan) => (
            <div key={plan.id} className="rounded-xl border border-white/10 bg-[#05060A] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-white">
                    {plan.name} <span className="font-mono text-[11px] text-zinc-400">({plan.id})</span>
                  </h3>
                  <p className="font-mono text-[11px] text-zinc-400">
                    {plan.ramMb} MB RAM · {plan.cpuPercent}% CPU · {Math.round(plan.diskMb / 1024)} GB Disk · IO {plan.ioWeight} · {plan.slotCap} Slots
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy === `plan-${plan.id}`}
                  className="bg-sky-500 text-zinc-950 font-semibold"
                  onClick={() => void postAction({ action: "upsert_plan", ...plan }, `plan-${plan.id}`)}
                >
                  <Save className="size-3.5" /> Save {plan.name}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <label className="text-[10px] text-zinc-400 space-y-1">
                  RAM (MB)
                  <Input
                    type="number"
                    value={plan.ramMb}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, ramMb: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  CPU (%)
                  <Input
                    type="number"
                    value={plan.cpuPercent}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, cpuPercent: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  Disk (MB)
                  <Input
                    type="number"
                    value={plan.diskMb}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, diskMb: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  DBs
                  <Input
                    type="number"
                    value={plan.databasesLimit}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, databasesLimit: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  Backups
                  <Input
                    type="number"
                    value={plan.backupsLimit}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, backupsLimit: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  Slot Cap
                  <Input
                    type="number"
                    value={plan.slotCap}
                    onChange={(e) =>
                      setPlans((prev) =>
                        prev.map((p) => (p.id === plan.id ? { ...p, slotCap: Number(e.target.value) } : p)),
                      )
                    }
                    className="border-white/10 bg-[#090B11] text-xs"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-zinc-300">
                  Allowed Discord Bot &amp; Minecraft Eggs ({plan.allowedEggs.length} selected)
                </p>
                {liveEggs.length === 0 ? (
                  <p className="text-[11px] text-zinc-500">
                    Connect `PTERO_FREE_APPLICATION_API_KEY` to pick Discord Bot (Node.js / Python) &amp; Minecraft eggs directly from your Panel (unsupported/heavy game eggs like FiveM, Forge, Fabric, Rust, ARK, CS2 are rejected server-side).
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                    {liveEggs.map((egg) => {
                      const active = plan.allowedEggs.some((e) => e.eggId === egg.egg);
                      return (
                        <button
                          key={`${egg.nest}-${egg.egg}`}
                          type="button"
                          onClick={() => toggleEggOnPlan(plan.id, egg)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${
                            active
                              ? "border-sky-400 bg-sky-500/20 text-sky-200"
                              : "border-white/10 bg-[#090B11] text-zinc-400 hover:text-white"
                          }`}
                        >
                          {active && <Check className="size-3" />}
                          {egg.eggName} <span className="opacity-60">#{egg.egg}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* SETTINGS TAB */}
      {subTab === "settings" && config && (
        <form
          className="space-y-4 rounded-xl border border-white/10 bg-[#05060A] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void postAction({ action: "update_config", ...config }, "save-config");
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-[11px] text-zinc-400 space-y-1">
              Batch Label
              <Input
                value={config.batchLabel}
                onChange={(e) => setConfig({ ...config, batchLabel: e.target.value })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Global Slot Cap
              <Input
                type="number"
                value={config.globalSlotCap}
                onChange={(e) => setConfig({ ...config, globalSlotCap: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Renewal Days
              <Input
                type="number"
                value={config.renewalDays}
                onChange={(e) => setConfig({ ...config, renewalDays: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Grace Delete Days
              <Input
                type="number"
                value={config.graceDeleteDays}
                onChange={(e) => setConfig({ ...config, graceDeleteDays: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              No-Login Auto-Stop (hours)
              <Input
                type="number"
                min={1}
                max={168}
                value={config.loginInactivityHours ?? 12}
                onChange={(e) => setConfig({ ...config, loginInactivityHours: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Inactive Auto-Delete (days)
              <Input
                type="number"
                min={1}
                max={30}
                value={config.inactivityDeleteDays ?? 3}
                onChange={(e) => setConfig({ ...config, inactivityDeleteDays: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Empty Hibernate (minutes)
              <Input
                type="number"
                min={5}
                max={240}
                value={config.idleSleepMinutes ?? 20}
                onChange={(e) => setConfig({ ...config, idleSleepMinutes: Number(e.target.value) })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Discord Guild ID
              <Input
                value={config.discordGuildId}
                onChange={(e) => setConfig({ ...config, discordGuildId: e.target.value })}
                placeholder="123456789012345678"
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1">
              Discord Invite URL
              <Input
                value={config.discordInviteUrl}
                onChange={(e) => setConfig({ ...config, discordInviteUrl: e.target.value })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1 sm:col-span-2 lg:col-span-3">
              Locked MOTD Branding
              <Input
                value={config.motdBranding}
                onChange={(e) => setConfig({ ...config, motdBranding: e.target.value })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
            <label className="text-[11px] text-zinc-400 space-y-1 sm:col-span-2 lg:col-span-3">
              Upgrade Conversion Banner
              <Input
                value={config.upgradeBannerText}
                onChange={(e) => setConfig({ ...config, upgradeBannerText: e.target.value })}
                className="h-11 sm:h-9 border-white/10 bg-[#090B11] text-xs"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-zinc-200">
            {(
              [
                ["enabled", "Free Hosting Live"],
                ["autoHibernateEmpty", "Auto-Hibernate Empty Servers (0 players)"],
                ["hibernateAllServers", "Hibernate All Game Servers"],
                ["requireVerifiedEmail", "Require Verified Email"],
                ["requireDiscordOauth", "Require Discord OAuth"],
                ["requireDiscordGuild", "Require Discord Guild Member"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config[key]}
                  onChange={(e) => setConfig({ ...config, [key]: e.target.checked })}
                  className="accent-sky-500"
                />
                {label}
              </label>
            ))}
          </div>

          <Button
            type="submit"
            disabled={busy === "save-config"}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 bg-sky-500 text-zinc-950 font-semibold"
          >
            <Save className="size-3.5" /> Save Global Settings
          </Button>
        </form>
      )}

      {/* ACTIVE SERVERS TAB */}
      {subTab === "servers" && (
        <div className="overflow-x-auto max-w-full rounded-xl border border-white/10 bg-[#05060A]">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-white/10 text-[10px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-3">User / Discord</th>
                <th className="px-4 py-3">Plan &amp; Panel ID</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Expires</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {servers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-zinc-500">
                    No active free servers yet.
                  </td>
                </tr>
              ) : (
                servers.map((s) => (
                  <tr key={s.subscriptionId}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-white">{s.clientEmail || "—"}</p>
                      <p className="text-[11px] text-zinc-400">{s.discordUsername || "Unlinked"}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-white">{s.planName}</p>
                      <p className="font-mono text-[11px] text-zinc-400">
                        Panel #{s.pteroServerId ?? "pending"} · Node #{s.pteroNodeId ?? "?"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase ${
                          s.status === "active"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {s.status}
                      </span>
                      {s.suspendedReason && (
                        <p className="mt-0.5 text-[10px] text-amber-300">{s.suspendedReason}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-zinc-300">
                      {new Date(s.expiresAt).toLocaleDateString("en-IN")}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() =>
                          void postAction(
                            { action: "server_action", subscriptionId: s.subscriptionId, serverAction: "renew" },
                            `srv-renew-${s.subscriptionId}`,
                          )
                        }
                      >
                        {busy === `srv-renew-${s.subscriptionId}` && <Loader2 className="size-3 animate-spin" />}
                        Renew
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() =>
                          void postAction(
                            {
                              action: "server_action",
                              subscriptionId: s.subscriptionId,
                              serverAction: s.status === "active" ? "suspend" : "unsuspend",
                            },
                            `srv-toggle-${s.subscriptionId}`,
                          )
                        }
                      >
                        {busy === `srv-toggle-${s.subscriptionId}` && <Loader2 className="size-3 animate-spin" />}
                        {s.status === "active" ? "Suspend" : "Unsuspend"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        className="text-rose-400 hover:bg-rose-500/15"
                        onClick={() => {
                          if (
                            !window.confirm(
                              `PERMANENTLY DELETE Free Server #${s.pteroServerId ?? "?"} (${s.planName}) for ${s.clientEmail || s.discordUsername || "user"}? This cannot be undone.`,
                            )
                          ) {
                            return;
                          }
                          void postAction(
                            { action: "server_action", subscriptionId: s.subscriptionId, serverAction: "delete" },
                            `srv-delete-${s.subscriptionId}`,
                          );
                        }}
                      >
                        {busy === `srv-delete-${s.subscriptionId}` && <Loader2 className="size-3 animate-spin" />}
                        Terminate
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
