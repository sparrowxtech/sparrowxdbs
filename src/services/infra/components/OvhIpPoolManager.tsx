import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, ArrowUp, Globe, Network, Plus, RefreshCw, Rocket, RotateCcw, Server, ShieldCheck, Trash2, Upload } from "lucide-react";
import type { OvhTunnelIpEntry, RegionIpPoolCounts } from "@/services/infra/server/ovh-ip-pool.server";
import type { InfraMaintainerStatus } from "@/services/infra/server/infra-maintainer.server";
import type {
  ManagedInfraServer,
  ProxmoxTemplateSummary,
  QueuedAwaitingIpServer,
} from "@/services/infra/server/proxmox.server";

interface OvhIpPoolManagerProps {
  initialTemplates?: ProxmoxTemplateSummary[] | undefined;
  servers?: ManagedInfraServer[] | undefined;
  onIpSwapped?: (() => void) | undefined;
}

const REGION_PRESETS = [
  { id: "auto", label: "Auto-Detect (IP GeoIP)", shortLabel: "AUTO", gateway: "", bridge: "" },
  { id: "in-mum", label: "Mumbai, India (in-mum · vmbr2)", shortLabel: "IN", gateway: "10.10.20.1", bridge: "vmbr2" },
  { id: "sg-sin", label: "Singapore (sg-sin · vmbr1)", shortLabel: "SG", gateway: "10.10.10.1", bridge: "vmbr1" },
  { id: "au-syd", label: "Sydney (au-syd · vmbr1)", shortLabel: "AU", gateway: "10.10.10.1", bridge: "vmbr1" },
  { id: "eu-fra", label: "Frankfurt, EU (eu-fra · vmbr1)", shortLabel: "EU", gateway: "10.10.10.1", bridge: "vmbr1" },
  { id: "us-east", label: "US East (us-east · vmbr1)", shortLabel: "US", gateway: "10.10.10.1", bridge: "vmbr1" },
] as const;

const REGION_SHORT_LABELS: Record<string, string> = {
  "in-mum": "IN",
  "sg-sin": "SG",
  "au-syd": "AU",
  "eu-fra": "EU",
  "us-east": "US",
};

async function parseJsonResponse<T>(
  res: Response,
): Promise<{ data: T | null; rawError: string }> {
  const rawText = await res.text();
  if (!rawText) {
    return { data: null, rawError: res.ok ? "" : `HTTP ${res.status} ${res.statusText || "Error"}`.trim() };
  }
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { data: parsed as T, rawError: "" };
    }
  } catch {
    // Non-JSON response (e.g. Nginx 502/504 HTML gateway error)
  }
  const trimmed = rawText.trim();
  const isHtml = /^<!doctype\s+html\b|^<html\b|<\/(?:html|body|head|title)>/i.test(trimmed);
  if (isHtml || trimmed.length > 220) {
    return {
      data: null,
      rawError: `Server returned HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ""} — please retry in a moment.`,
    };
  }
  return { data: null, rawError: trimmed };
}

export function OvhIpPoolManager({ initialTemplates, servers = [], onIpSwapped }: OvhIpPoolManagerProps) {
  const [entries, setEntries] = useState<OvhTunnelIpEntry[]>([]);
  const [queuedServers, setQueuedServers] = useState<QueuedAwaitingIpServer[]>([]);
  const [byRegion, setByRegion] = useState<Record<string, RegionIpPoolCounts>>({});
  const [templates, setTemplates] = useState<ProxmoxTemplateSummary[]>(initialTemplates ?? []);
  const [counts, setCounts] = useState({ total: 0, free: 0, natReady: 0, assigned: 0 });
  const [poolFilter, setPoolFilter] = useState<"all" | "free" | "assigned">("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [maintainerLog, setMaintainerLog] = useState<string[]>([]);
  const [maintainer, setMaintainer] = useState<InfraMaintainerStatus | null>(null);
  const [testingLinks, setTestingLinks] = useState(false);

  // Single-add form (defaults to Auto-Detect via GeoIP)
  const [publicIpv4, setPublicIpv4] = useState("");
  const [tunnelPrivateIp, setTunnelPrivateIp] = useState("");
  const [gateway, setGateway] = useState("");
  const [bridge, setBridge] = useState("");
  const [region, setRegion] = useState("auto");
  const [notes, setNotes] = useState("");

  const handleRegionChange = (nextRegion: string) => {
    setRegion(nextRegion);
    const preset = REGION_PRESETS.find((p) => p.id === nextRegion);
    if (preset) {
      setGateway(preset.gateway);
      setBridge(preset.bridge);
    }
  };

  // Bulk import toggle
  const [showBulk, setShowBulk] = useState(false);
  const [bulkLines, setBulkLines] = useState("");

  // IP Swap panel state
  const [showSwap, setShowSwap] = useState(false);
  const [swapServerId, setSwapServerId] = useState("");
  const [swapTargetIpId, setSwapTargetIpId] = useState("");
  const [swapForceReboot, setSwapForceReboot] = useState(false);

  const applyPoolPayload = (data: {
    total?: number;
    free?: number;
    natReady?: number;
    assigned?: number;
    byRegion?: Record<string, RegionIpPoolCounts>;
    entries?: OvhTunnelIpEntry[];
    queuedServers?: QueuedAwaitingIpServer[];
    templates?: ProxmoxTemplateSummary[];
    maintainer?: InfraMaintainerStatus;
  }) => {
    setEntries(data.entries ?? []);
    if (Array.isArray(data.queuedServers)) setQueuedServers(data.queuedServers);
    if (data.byRegion && typeof data.byRegion === "object") setByRegion(data.byRegion);
    setCounts({
      total: data.total ?? 0,
      free: data.free ?? 0,
      natReady: data.natReady ?? 0,
      assigned: data.assigned ?? 0,
    });
    if (Array.isArray(data.templates) && data.templates.length > 0) {
      setTemplates(data.templates);
    }
    if (data.maintainer) {
      setMaintainer(data.maintainer);
    }
  };

  const loadPool = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/infra/ip-pool", { credentials: "include" });
      if (res.status === 403 || res.status === 401) {
        setForbidden(true);
        return;
      }
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
        templates?: ProxmoxTemplateSummary[];
        maintainer?: InfraMaintainerStatus;
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to load SparrowX Cloud IP pool.");
        return;
      }
      setForbidden(false);
      applyPoolPayload(data);
    } catch {
      setError("Network error while loading SparrowX Cloud IP pool.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const handleAddSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const isAuto = region === "auto";
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          publicIpv4: publicIpv4.trim(),
          ...(tunnelPrivateIp.trim() ? { tunnelPrivateIp: tunnelPrivateIp.trim() } : {}),
          ...(gateway.trim() ? { gateway: gateway.trim() } : {}),
          ...(bridge.trim() ? { bridge: bridge.trim() } : {}),
          region: region.trim() || "auto",
          autoGeoRegion: isAuto,
          force: true,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        updated?: boolean;
        geoDetected?: { ok?: boolean; region?: string; countryCode?: string; city?: string };
        autoDeployTriggered?: number;
        entry?: OvhTunnelIpEntry;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Could not add or update IP mapping.");
        return;
      }
      applyPoolPayload(data);
      const assignedTunnel = data.entry?.tunnelPrivateIp || tunnelPrivateIp.trim();
      const resolvedRegion = data.entry?.region || region;
      const geoNote = data.geoDetected?.ok
        ? ` [GeoIP: ${data.geoDetected.countryCode || resolvedRegion}${data.geoDetected.city ? ` · ${data.geoDetected.city}` : ""}]`
        : "";
      const triggeredNote =
        data.autoDeployTriggered && data.autoDeployTriggered > 0
          ? ` Auto-deploying ${data.autoDeployTriggered} queued VM(s) by priority.`
          : "";
      setNotice(
        `${data.updated ? "Force-updated" : "Added"} SparrowX Cloud IP pair ${publicIpv4.trim()} ↔ ${assignedTunnel} (${resolvedRegion})${geoNote}.${triggeredNote}`,
      );
      if (data.autoDeployTriggered && data.autoDeployTriggered > 0) {
        onIpSwapped?.();
      }
      setPublicIpv4("");
      setTunnelPrivateIp("");
      setNotes("");
    } catch {
      setError("Network error while saving IP mapping.");
    } finally {
      setBusy(false);
    }
  };

  const handleBulkImport = async () => {
    if (!bulkLines.trim()) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "bulk",
          lines: bulkLines,
          ...(gateway.trim() ? { gateway: gateway.trim() } : {}),
          ...(bridge.trim() ? { bridge: bridge.trim() } : {}),
          region: region === "auto" ? "in-mum" : region.trim() || "in-mum",
        }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        addedCount?: number;
        autoDeployTriggered?: number;
        skipped?: string[];
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Bulk import failed.");
        return;
      }
      applyPoolPayload(data);
      setNotice(
        `Imported ${data.addedCount ?? 0} IP pair(s)${data.skipped && data.skipped.length > 0 ? ` (${data.skipped.length} skipped)` : ""}${data.autoDeployTriggered && data.autoDeployTriggered > 0 ? ` · Auto-deploying ${data.autoDeployTriggered} queued VM(s).` : ""}.`,
      );
      if (data.autoDeployTriggered && data.autoDeployTriggered > 0) onIpSwapped?.();
      setBulkLines("");
      setShowBulk(false);
    } catch {
      setError("Network error during bulk IP import.");
    } finally {
      setBusy(false);
    }
  };

  const handleRelease = async (id: string) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "release", id }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to release IP.");
        return;
      }
      applyPoolPayload(data);
      setNotice("IP pair released back to the free IP pool.");
    } catch {
      setError("Network error while releasing IP.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch(`/api/infra/ip-pool?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to delete IP.");
        return;
      }
      applyPoolPayload(data);
      setNotice("Removed IP pair from pool.");
    } catch {
      setError("Network error while deleting IP.");
    } finally {
      setBusy(false);
    }
  };

  const handleRetryQueued = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "retry_queued", includeFailed: true, force: true }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        autoDeployTriggered?: number;
        actions?: string[];
        reason?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to trigger queued VM deployment.");
        return;
      }
      applyPoolPayload(data);
      if (Array.isArray(data.actions) && data.actions.length > 0) {
        setMaintainerLog(data.actions);
      }
      setNotice(
        data.autoDeployTriggered && data.autoDeployTriggered > 0
          ? `Force-triggered auto-deploy for ${data.autoDeployTriggered} queued VM(s).`
          : data.reason || "No queued VMs waiting for an IP right now.",
      );
      if (data.autoDeployTriggered && data.autoDeployTriggered > 0) {
        onIpSwapped?.();
      }
    } catch {
      setError("Network error while triggering queued VM deployment.");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminMaintain = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "admin_maintain" }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        actions?: string[];
        geoAdaptedCount?: number;
        syncedCount?: number;
        releasedOrphans?: number;
        autoDeployTriggered?: number;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
        maintainer?: InfraMaintainerStatus;
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Auto-maintain run failed.");
        return;
      }
      applyPoolPayload(data);
      if (Array.isArray(data.actions)) setMaintainerLog(data.actions);
      setNotice(
        `Auto-Maintain complete: ${data.geoAdaptedCount ?? 0} GeoIP adapted · ${data.syncedCount ?? 0} synced · ${data.releasedOrphans ?? 0} orphan(s) freed · ${data.autoDeployTriggered ?? 0} VM(s) deploying.`,
      );
      if ((data.autoDeployTriggered ?? 0) > 0 || (data.releasedOrphans ?? 0) > 0) {
        onIpSwapped?.();
      }
    } catch {
      setError("Network error while running Auto-Maintain & Force Heal.");
    } finally {
      setBusy(false);
    }
  };

  const handleTestConnections = async () => {
    setError("");
    setNotice("");
    setTestingLinks(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "test_connections" }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        proxmoxOk?: boolean;
        ovhOk?: boolean;
        proxmoxError?: string;
        ovhError?: string;
        maintainer?: InfraMaintainerStatus;
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to test Proxmox and OVH connections.");
        return;
      }
      if (data.maintainer) setMaintainer(data.maintainer);
      const msgs: string[] = [];
      msgs.push(
        data.proxmoxOk
          ? `Proxmox (${data.maintainer?.proxmoxHealth.node || "spa"}) healthy (${data.maintainer?.proxmoxHealth.avgLatencyMs ?? 0}ms)`
          : `Proxmox degraded: ${data.proxmoxError || "unreachable"}`,
      );
      msgs.push(
        data.ovhOk
          ? `OVH API (${data.maintainer?.ovhHealth.activeEndpoint || "auto"}) connected`
          : data.maintainer?.ovhHealth.configured
            ? `OVH API degraded: ${data.ovhError || "unreachable"}`
            : "OVH API not configured",
      );
      setNotice(msgs.join(" · "));
    } catch {
      setError("Network error while testing Proxmox and OVH connections.");
    } finally {
      setTestingLinks(false);
    }
  };

  const handleGeoScan = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "geo_scan", includeAssigned: false }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        scannedCount?: number;
        updatedCount?: number;
        autoDeployTriggered?: number;
        updates?: Array<{ publicIpv4: string; previousRegion: string; nextRegion: string; geoCountryCode?: string }>;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "GeoIP region scan failed.");
        return;
      }
      applyPoolPayload(data);
      if (Array.isArray(data.updates) && data.updates.length > 0) {
        setMaintainerLog(
          data.updates.map(
            (u) =>
              `GeoIP adapted ${u.publicIpv4}: ${u.previousRegion} → ${u.nextRegion}${u.geoCountryCode ? ` (${u.geoCountryCode})` : ""}.`,
          ),
        );
      }
      setNotice(
        `GeoIP scan checked ${data.scannedCount ?? 0} IP(s) · ${data.updatedCount ?? 0} region-adapted${(data.autoDeployTriggered ?? 0) > 0 ? ` · ${data.autoDeployTriggered} queued VM(s) deploying` : ""}.`,
      );
      if ((data.autoDeployTriggered ?? 0) > 0) onIpSwapped?.();
    } catch {
      setError("Network error while scanning IP geolocation.");
    } finally {
      setBusy(false);
    }
  };

  const handleBoostPriority = async (serverId: string, currentPriority: number) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const nextPriority = currentPriority + 50;
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "set_priority",
          serverId,
          priority: nextPriority,
        }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to update queue priority.");
        return;
      }
      applyPoolPayload(data);
      setNotice(`Updated priority for ${serverId} to ${nextPriority}.`);
    } catch {
      setError("Network error while updating queue priority.");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncOvh = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "sync_ovh",
          region: "auto",
          adaptRegionByGeo: true,
          force: true,
        }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        addedCount?: number;
        updatedCount?: number;
        geoAdaptedCount?: number;
        endpointUsed?: string;
        discoveredCount?: number;
        autoDeployTriggered?: number;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "Failed to sync upstream Additional IPs.");
        return;
      }
      applyPoolPayload(data);
      const addedCount = data.addedCount ?? 0;
      const geoAdapted = data.geoAdaptedCount ?? 0;
      const discoveredCount = data.discoveredCount ?? 0;
      const drainNote =
        data.autoDeployTriggered && data.autoDeployTriggered > 0
          ? ` · Auto-deploying ${data.autoDeployTriggered} queued VM(s)`
          : "";
      const epNote = data.endpointUsed ? ` [${data.endpointUsed}]` : "";
      setNotice(
        addedCount > 0 || geoAdapted > 0
          ? `Synced${epNote}: ${discoveredCount} discovered · ${addedCount} added · ${geoAdapted} region-adapted by GeoIP${drainNote}.`
          : `Upstream IP check complete${epNote} (${discoveredCount} IP(s) discovered) — pool is already up to date.`,
      );
      if ((data.autoDeployTriggered ?? 0) > 0) onIpSwapped?.();
    } catch {
      setError("Network error while syncing Cloud Additional IPs. Check server reachability and retry.");
    } finally {
      setBusy(false);
    }
  };

  const handleSwapIp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!swapServerId || !swapTargetIpId) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "swap_ip",
          serverId: swapServerId,
          targetIpId: swapTargetIpId,
          forceReboot: swapForceReboot,
        }),
      });
      const { data, rawError } = await parseJsonResponse<{
        ok?: boolean;
        error?: string;
        previousIp?: string;
        newIp?: string;
        newRegion?: string;
        releasedOldIp?: boolean;
        applyMethod?: string;
        warning?: string;
        total?: number;
        free?: number;
        natReady?: number;
        assigned?: number;
        byRegion?: Record<string, RegionIpPoolCounts>;
        entries?: OvhTunnelIpEntry[];
        queuedServers?: QueuedAwaitingIpServer[];
      }>(res);
      if (!res.ok || !data?.ok) {
        setError(data?.error || rawError || "IP swap failed.");
        return;
      }
      applyPoolPayload(data);
      const methodLabel =
        data.applyMethod === "guest_agent_hot"
          ? "applied live (zero reboot)"
          : data.applyMethod === "reboot"
            ? "rebooting VM to apply"
            : data.applyMethod === "config_only"
              ? "saved to VM config (apply on boot)"
              : "registry updated";
      const releasedNote = data.releasedOldIp && data.previousIp
        ? ` · Released ${data.previousIp} back to free pool`
        : "";
      const warnNote = data.warning ? ` · ${data.warning}` : "";
      setNotice(
        `Swapped ${data.previousIp || "server"} → ${data.newIp || "new IP"} (${data.newRegion || ""}) — ${methodLabel}${releasedNote}${warnNote}.`,
      );
      setSwapTargetIpId("");
      setShowSwap(false);
      onIpSwapped?.();
    } catch {
      setError("Network error while swapping server IP.");
    } finally {
      setBusy(false);
    }
  };

  const openSwapForEntry = (entry: OvhTunnelIpEntry) => {
    const match = servers.find(
      (s) =>
        (entry.assignedServerId && s.id === entry.assignedServerId) ||
        (entry.assignedVmid && s.vmid === entry.assignedVmid) ||
        s.ipv4 === entry.publicIpv4,
    );
    if (match) setSwapServerId(match.id);
    setShowSwap(true);
    setShowBulk(false);
  };

  if (forbidden) return null;

  const swappableServers = servers.filter((s) => s.vmid && s.vmid > 0);
  const freeTargetIps = entries
    .filter((e) => e.status === "free")
    .sort((a, b) => Number(Boolean(b.natBound)) - Number(Boolean(a.natBound)));

  const filteredEntries = entries.filter(
    (e) => poolFilter === "all" || e.status === poolFilter,
  );

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0A0E16] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] p-4 sm:p-5 space-y-5">
      {/* Regional IP Pool Snapshot (India vs Singapore) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(
          [
            { id: "in-mum", label: "Mumbai, India", bridge: "vmbr2 · 10.10.20.x", accent: "text-emerald-300" },
            { id: "sg-sin", label: "Singapore", bridge: "vmbr1 · 10.10.10.x", accent: "text-sky-300" },
          ] as const
        ).map((reg) => {
          const b = byRegion[reg.id] ?? { total: 0, free: 0, natReady: 0, assigned: 0, reserved: 0 };
          return (
            <div
              key={reg.id}
              className="rounded-xl border border-white/[0.08] bg-[#04060A] p-3.5 flex items-center justify-between gap-3 tabular-nums"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">{reg.label}</div>
                <div className="font-mono text-[10px] text-zinc-400 mt-0.5">
                  {reg.id} · {reg.bridge}
                </div>
              </div>
              <div className="text-right font-mono shrink-0">
                <div className={`text-sm font-bold ${b.free > 0 ? reg.accent : "text-amber-300"}`}>
                  {b.free} Free
                </div>
                <div className="text-[10px] text-zinc-400">
                  {b.natReady} NAT · {b.assigned} Used
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <Network className="size-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span>SparrowX Cloud IP Pool &amp; Auto-Deploy Templates</span>
          </h3>
          <p className="text-xs text-zinc-400 mt-1 break-words">
            Paid <span className="text-sky-300 font-semibold">Core Compute</span> VPS orders route{" "}
            <code className="text-emerald-300">Mumbai, India (in-mum · vmbr2 · 10.10.20.x)</code> strictly from their matching regional IP pool. Empty pools queue servers by priority and fire an IP-request webhook.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => void handleAdminMaintain()}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Auto-Maintain &amp; Force Heal</span>
          </button>
          <button
            type="button"
            disabled={busy || counts.free <= 0}
            onClick={() => void handleRetryQueued()}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-emerald-200 cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <Rocket className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Deploy Queued VMs</span>
          </button>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => void handleGeoScan()}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-200 cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <Globe className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Scan GeoIP</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSwap((v) => !v);
              setShowBulk(false);
            }}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeftRight className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{showSwap ? "Close Swap" : "Swap Server IP"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowBulk((v) => !v);
              setShowSwap(false);
            }}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 cursor-pointer whitespace-nowrap"
          >
            <Upload className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{showBulk ? "Single Add" : "Bulk Import"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSyncOvh()}
            disabled={busy || loading}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 hover:bg-violet-500/20 text-xs font-semibold text-violet-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Network className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Sync Cloud IPs</span>
          </button>
          <button
            type="button"
            onClick={() => void loadPool()}
            disabled={loading}
            className="min-h-[44px] sm:min-h-[36px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`size-3.5 shrink-0 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Autonomous Maintainer & Connection Health */}
      {maintainer && (
        <div className="rounded-xl border border-white/10 bg-[#070A10] px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-zinc-200">
              <span
                className={`size-2 rounded-full shrink-0 ${
                  maintainer.state === "paused"
                    ? "bg-zinc-500"
                    : maintainer.state === "degraded"
                      ? "bg-amber-400"
                      : maintainer.state === "running"
                        ? "bg-sky-400 animate-pulse"
                        : "bg-emerald-400"
                }`}
                aria-hidden="true"
              />
              <span>
                Maintainer:{" "}
                {maintainer.state === "paused"
                  ? "Paused"
                  : maintainer.state === "degraded"
                    ? "Degraded · Auto-Retrying"
                    : maintainer.state === "running"
                      ? "Running"
                      : "Active · Auto-Healing"}
              </span>
              <span className="text-zinc-500">
                ({maintainer.totalRuns} runs · {maintainer.totalFixes} fixes)
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span
                className={`size-1.5 rounded-full shrink-0 ${
                  maintainer.proxmoxHealth.state === "healthy"
                    ? "bg-emerald-400"
                    : maintainer.proxmoxHealth.state === "degraded"
                      ? "bg-amber-400"
                      : "bg-zinc-500"
                }`}
                aria-hidden="true"
              />
              <span>
                Proxmox ({maintainer.proxmoxHealth.node}):{" "}
                {maintainer.proxmoxHealth.state === "healthy"
                  ? `Healthy${maintainer.proxmoxHealth.avgLatencyMs > 0 ? ` · ${maintainer.proxmoxHealth.avgLatencyMs}ms` : ""}`
                  : maintainer.proxmoxHealth.state === "degraded"
                    ? "Degraded"
                    : "Unconfigured"}
              </span>
              {maintainer.proxmoxHealth.retriesSucceeded > 0 && (
                <span className="text-sky-400">
                  ({maintainer.proxmoxHealth.retriesSucceeded} recovered)
                </span>
              )}
            </span>

            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span
                className={`size-1.5 rounded-full shrink-0 ${
                  maintainer.ovhHealth.state === "healthy"
                    ? "bg-emerald-400"
                    : maintainer.ovhHealth.state === "degraded"
                      ? "bg-amber-400"
                      : "bg-zinc-500"
                }`}
                aria-hidden="true"
              />
              <span>
                OVH API:{" "}
                {maintainer.ovhHealth.state === "healthy"
                  ? `Connected${maintainer.ovhHealth.activeEndpoint ? ` · ${maintainer.ovhHealth.activeEndpoint}` : ""}`
                  : maintainer.ovhHealth.state === "degraded"
                    ? "Degraded"
                    : "Unconfigured"}
              </span>
              {maintainer.ovhHealth.retriesSucceeded > 0 && (
                <span className="text-sky-400">
                  ({maintainer.ovhHealth.retriesSucceeded} recovered)
                </span>
              )}
            </span>
          </div>

          <button
            type="button"
            disabled={testingLinks || busy}
            onClick={() => void handleTestConnections()}
            className="min-h-[36px] sm:min-h-[30px] shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-2.5 text-[11px] font-medium text-zinc-200 cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`size-3 shrink-0 ${testingLinks ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{testingLinks ? "Testing…" : "Test Links"}</span>
          </button>
        </div>
      )}

      {/* Live OS Templates Discovered on Proxmox Node */}
      <div className="rounded-xl border border-white/10 bg-[#070A10] p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Server className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
            Live Instant-Clone OS Templates ({templates.length})
          </span>
          <span className="text-[11px] font-mono text-emerald-300 break-words">
            Free: {counts.free} (
            {Object.keys(byRegion).length > 0
              ? Object.keys(byRegion)
                  .sort()
                  .map((r) => `${REGION_SHORT_LABELS[r] || r.toUpperCase()}: ${byRegion[r]?.free ?? 0}`)
                  .join(" · ")
              : "IN: 0"}
            ) · NAT Ready: {counts.natReady} · Assigned: {counts.assigned}
          </span>
        </div>
        {templates.length === 0 ? (
          <p className="text-xs text-zinc-500">
            No Cloud-Init templates detected yet on the configured node.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {templates.map((tpl) => (
              <span
                key={tpl.vmid}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-mono text-emerald-200"
              >
                <span className="text-emerald-400 font-bold">#{tpl.vmid}</span>
                <span>{tpl.name}</span>
                <span className="text-zinc-400">({tpl.osKey})</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}
      {maintainerLog.length > 0 && (
        <div className="rounded-lg border border-sky-500/25 bg-sky-500/[0.06] px-3.5 py-2.5 text-[11px] font-mono text-sky-100 space-y-1">
          <div className="flex items-center justify-between gap-2 text-sky-300 font-semibold uppercase tracking-wider text-[10px]">
            <span>Maintainer Action Log</span>
            <button
              type="button"
              onClick={() => setMaintainerLog([])}
              className="text-zinc-400 hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>
          <ul className="space-y-0.5 list-disc list-inside text-zinc-200">
            {maintainerLog.map((line, idx) => (
              <li key={idx} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Swap Server IP Panel */}
      {showSwap && (
        <form
          onSubmit={(e) => void handleSwapIp(e)}
          className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5 sm:p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-200 font-mono flex items-center gap-1.5">
              <ArrowLeftRight className="size-3.5" aria-hidden="true" />
              <span>Swap Server IP &amp; Release Old IP to Pool</span>
            </h4>
            <span className="text-[11px] font-mono text-zinc-400">
              Hot-swaps via guest agent · auto-reboots if offline
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <select
              required
              value={swapServerId}
              onChange={(e) => setSwapServerId(e.target.value)}
              aria-label="Select server to swap IP"
              className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white"
            >
              <option value="">Select server…</option>
              {swappableServers.map((srv) => (
                <option key={srv.id} value={srv.id}>
                  {srv.hostname} · VMID {srv.vmid} · {srv.ipv4} ({srv.region})
                </option>
              ))}
            </select>
            <select
              required
              value={swapTargetIpId}
              onChange={(e) => setSwapTargetIpId(e.target.value)}
              aria-label="Select target free IP"
              className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white"
            >
              <option value="">
                {freeTargetIps.length > 0 ? "Select target free IP…" : "No free IPs in pool"}
              </option>
              {freeTargetIps.map((ip) => (
                <option key={ip.id} value={ip.id}>
                  {ip.publicIpv4} ↔ {ip.tunnelPrivateIp} · {ip.region} ({ip.bridge}) {ip.natBound ? "· NAT READY" : "· Syncing"}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={swapForceReboot}
                onChange={(e) => setSwapForceReboot(e.target.checked)}
                className="size-4 rounded border-white/20 bg-[#04060A] accent-amber-400"
              />
              <span>Force reboot VM to apply network config</span>
            </label>
            <button
              type="submit"
              disabled={busy || !swapServerId || !swapTargetIpId}
              className="min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 px-4 text-xs font-bold text-black cursor-pointer disabled:opacity-45"
            >
              <ArrowLeftRight className="size-3.5" aria-hidden="true" />
              <span>Swap IP &amp; Release Old IP</span>
            </button>
          </div>
        </form>
      )}

      {/* Add IP Pair or Bulk Import */}
      {showBulk ? (
        <div className="rounded-xl border border-white/10 bg-[#070A10] p-3.5 sm:p-4 space-y-3">
          <div className="text-xs text-zinc-300">
            Paste one SparrowX Cloud IP mapping per line (<code className="text-sky-300">PUBLIC_IP=10.10.10.x</code>):
          </div>
          <textarea
            rows={4}
            value={bulkLines}
            onChange={(e) => setBulkLines(e.target.value)}
            placeholder={"51.79.10.11=10.10.10.11\n51.79.10.12=10.10.10.12\n51.79.10.13=10.10.10.13"}
            className="w-full rounded-lg border border-white/15 bg-[#04060A] p-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-sky-400 focus:outline-none"
          />
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
            <select
              value={region}
              onChange={(e) => handleRegionChange(e.target.value)}
              aria-label="Region"
              className="min-h-[44px] w-full sm:w-auto rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white"
            >
              {REGION_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={gateway}
              onChange={(e) => setGateway(e.target.value)}
              placeholder="Gateway (10.10.10.1)"
              className="min-h-[44px] w-full sm:w-40 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white"
            />
            <input
              type="text"
              value={bridge}
              onChange={(e) => setBridge(e.target.value)}
              placeholder="Bridge (vmbr1)"
              className="min-h-[44px] w-full sm:w-32 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white"
            />
            <button
              type="button"
              disabled={busy || !bulkLines.trim()}
              onClick={() => void handleBulkImport()}
              className="min-h-[44px] w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 text-xs font-bold text-black cursor-pointer disabled:opacity-50"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>Import IP Pairs</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleAddSingle} className="rounded-xl border border-white/10 bg-[#070A10] p-3.5 sm:p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-2.5">
          <select
            value={region}
            onChange={(e) => handleRegionChange(e.target.value)}
            aria-label="Region"
            className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-2.5 text-xs font-mono text-white xl:col-span-2"
          >
            {REGION_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={publicIpv4}
            onChange={(e) => setPublicIpv4(e.target.value)}
            placeholder="Public IPv4 (e.g. 51.79.x.x)"
            className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500 xl:col-span-3"
          />
          <input
            type="text"
            value={tunnelPrivateIp}
            onChange={(e) => setTunnelPrivateIp(e.target.value)}
            placeholder={
              region === "auto"
                ? "Auto by GeoIP"
                : region === "in-mum"
                  ? "Auto (10.10.20.x)"
                  : "Auto (10.10.10.x)"
            }
            className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500 xl:col-span-2"
          />
          <input
            type="text"
            value={gateway}
            onChange={(e) => setGateway(e.target.value)}
            placeholder={
              region === "auto"
                ? "Auto by GeoIP"
                : region === "in-mum"
                  ? "GW 10.10.20.1"
                  : "GW 10.10.10.1"
            }
            className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500 xl:col-span-2"
          />
          <input
            type="text"
            value={bridge}
            onChange={(e) => setBridge(e.target.value)}
            placeholder={
              region === "auto" ? "Auto by GeoIP" : region === "in-mum" ? "vmbr2" : "vmbr1"
            }
            className="min-h-[44px] rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500 xl:col-span-1"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-3 text-xs font-bold text-black cursor-pointer disabled:opacity-50 xl:col-span-2"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add IP</span>
          </button>
        </form>
      )}

      {/* IP Pool Filter + Table */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: "all", label: `All (${counts.total})` },
              { id: "free", label: `Ready to Bind (${counts.free})` },
              { id: "assigned", label: `Assigned to VM (${counts.assigned})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPoolFilter(tab.id)}
              className={`min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                poolFilter === tab.id
                  ? "border-sky-400 bg-sky-400/15 text-sky-200"
                  : "border-white/10 bg-[#070A10] text-zinc-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] font-mono text-zinc-400 break-all">
          24/7 Cloud Binder: <code className="text-emerald-300">sparrowx-ip-auto list</code>
        </span>
      </div>

      {/* Queued VPS Priority Queue */}
      {queuedServers.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-200 font-mono">
                Queued VPS Priority Queue ({queuedServers.length})
              </h4>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Auto-attaches one by one by priority (highest first, then FIFO) when a matching regional IP is added.
              </p>
            </div>
            <button
              type="button"
              disabled={busy || counts.free <= 0}
              onClick={() => void handleRetryQueued()}
              className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs sm:text-[11px] font-semibold text-emerald-200 cursor-pointer disabled:opacity-45"
            >
              <Rocket className="size-3.5 sm:size-3" aria-hidden="true" />
              <span>Deploy Queued VMs</span>
            </button>
          </div>

          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {queuedServers.map((srv) => (
              <div
                key={srv.id}
                className="rounded-lg border border-white/10 bg-[#070A10] p-3 space-y-2 text-xs font-mono"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-amber-300 font-bold">#{srv.queuePosition}</span>
                  <span className="text-sky-300">{srv.normalizedRegion}</span>
                  <span className="text-emerald-300 font-semibold">P{srv.effectivePriority}</span>
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-white break-all">{srv.hostname}</div>
                  <div className="text-[11px] text-zinc-400">{srv.planName}</div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">{srv.ownerEmail || "client"}</div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBoostPriority(srv.id, srv.effectivePriority)}
                  className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-45"
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                  <span>+50 Priority</span>
                </button>
              </div>
            ))}
          </div>

          {/* Desktop/Tablet Table (md+) */}
          <div className="hidden md:block overflow-x-auto rounded-lg border border-white/10 bg-[#070A10]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-[10px] font-mono uppercase text-zinc-400 bg-white/[0.02]">
                <tr>
                  <th className="px-3 py-2">Pos</th>
                  <th className="px-3 py-2">Region</th>
                  <th className="px-3 py-2">Server / Plan</th>
                  <th className="px-3 py-2">Owner</th>
                  <th className="px-3 py-2">Priority</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] font-mono">
                {queuedServers.map((srv) => (
                  <tr key={srv.id} className="hover:bg-white/[0.02]">
                    <td className="px-3 py-2 text-amber-300 font-bold">#{srv.queuePosition}</td>
                    <td className="px-3 py-2 text-sky-300">{srv.normalizedRegion}</td>
                    <td className="px-3 py-2 text-zinc-200">
                      <div className="font-semibold text-white">{srv.hostname}</div>
                      <div className="text-[10px] text-zinc-400">{srv.planName}</div>
                    </td>
                    <td className="px-3 py-2 text-zinc-300">{srv.ownerEmail || "client"}</td>
                    <td className="px-3 py-2 text-emerald-300 font-semibold">{srv.effectivePriority}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleBoostPriority(srv.id, srv.effectivePriority)}
                        className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-200 cursor-pointer disabled:opacity-45"
                      >
                        <ArrowUp className="size-3" aria-hidden="true" />
                        <span>+50 Priority</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mobile IP Pool Cards (< md) */}
      <div className="md:hidden space-y-2.5">
        {filteredEntries.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#070A10] px-4 py-6 text-center text-xs text-zinc-500">
            No SparrowX Cloud IP pairs in this view. Add your{" "}
            <code className="text-sky-300">Public IPv4 ↔ 10.10.10.x / 10.10.20.x</code> pairs above (or run{" "}
            <code className="text-zinc-300">sudo sparrowx-ip-auto add &lt;IP&gt;</code>) to enable automated post-payment Intel VPS deploys.
          </div>
        ) : (
          filteredEntries.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-white/10 bg-[#070A10] p-3.5 space-y-2.5 text-xs font-mono"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white break-all">{entry.publicIpv4}</span>
                <div className="flex items-center gap-1.5">
                  {entry.natBound ? (
                    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      NAT READY
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      Syncing
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      entry.status === "free"
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                    }`}
                  >
                    {entry.status}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] border-t border-white/[0.06] pt-2">
                <div className="min-w-0">
                  <span className="block text-[10px] uppercase text-zinc-500">Region</span>
                  <span className="text-zinc-200">{entry.region}</span>
                  {(entry.geoCountryCode || entry.geoCity) && (
                    <span className="block text-[10px] text-sky-400 truncate">
                      {[entry.geoCountryCode, entry.geoCity].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <span className="block text-[10px] uppercase text-zinc-500">Tunnel / Bridge</span>
                  <span className="text-sky-300 break-all">
                    {entry.tunnelPrivateIp}/{entry.cidrPrefix} ({entry.bridge})
                  </span>
                </div>
                <div className="col-span-2 min-w-0">
                  <span className="block text-[10px] uppercase text-zinc-500">Assigned VM / Owner</span>
                  <span className="text-zinc-300 break-all">
                    {entry.assignedVmid
                      ? `VMID ${entry.assignedVmid}${entry.assignedOwnerEmail ? ` · ${entry.assignedOwnerEmail}` : ""}`
                      : "Available"}
                  </span>
                </div>
              </div>
              <div className="pt-1 flex gap-2">
                {entry.status !== "free" ? (
                  <>
                    <button
                      type="button"
                      disabled={busy || freeTargetIps.length === 0}
                      onClick={() => openSwapForEntry(entry)}
                      title="Swap this VM to another free IP"
                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs text-sky-200 cursor-pointer disabled:opacity-45"
                    >
                      <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                      <span>Swap IP</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRelease(entry.id)}
                      title="Release IP back to free pool"
                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs text-amber-200 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      <span>Release</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(entry.id)}
                    title="Delete IP pair"
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 text-xs text-rose-200 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Remove IP</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop/Tablet IP Pool Table (md+) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-white/10 bg-[#070A10]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-white/10 text-[11px] font-mono uppercase text-zinc-400 bg-white/[0.02]">
            <tr>
              <th className="px-3.5 py-2.5">Public IPv4</th>
              <th className="px-3.5 py-2.5">Region</th>
              <th className="px-3.5 py-2.5">Tunnel IP / Bridge</th>
              <th className="px-3.5 py-2.5">Cloud NAT Binder</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5">Assigned VM / Owner</th>
              <th className="px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] font-mono">
            {filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-zinc-500 font-sans">
                  No SparrowX Cloud IP pairs in this view. Add your{" "}
                  <code className="text-sky-300">Public IPv4 ↔ 10.10.10.x / 10.10.20.x</code> pairs above (or run{" "}
                  <code className="text-zinc-300">sudo sparrowx-ip-auto add &lt;IP&gt;</code>) to enable automated post-payment Intel VPS deploys.
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => (
                <tr key={entry.id} className="hover:bg-white/[0.02]">
                  <td className="px-3.5 py-2.5 text-white font-semibold">{entry.publicIpv4}</td>
                  <td className="px-3.5 py-2.5 text-zinc-200">
                    <div>{entry.region}</div>
                    {(entry.geoCountryCode || entry.geoCity) && (
                      <div className="text-[10px] text-sky-400">
                        {[entry.geoCountryCode, entry.geoCity].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-sky-300">
                    {entry.tunnelPrivateIp}/{entry.cidrPrefix} <span className="text-zinc-400">({entry.bridge})</span>
                  </td>
                  <td className="px-3.5 py-2.5">
                    {entry.natBound ? (
                      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        NAT READY
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Syncing (&lt;5s)
                      </span>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        entry.status === "free"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {entry.status}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-zinc-300">
                    {entry.assignedVmid ? (
                      <span>
                        VMID {entry.assignedVmid}
                        {entry.assignedOwnerEmail ? ` · ${entry.assignedOwnerEmail}` : ""}
                      </span>
                    ) : (
                      <span className="text-zinc-500">Available</span>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {entry.status !== "free" ? (
                        <>
                          <button
                            type="button"
                            disabled={busy || freeTargetIps.length === 0}
                            onClick={() => openSwapForEntry(entry)}
                            title="Swap this VM to another free IP"
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 text-[11px] text-sky-200 cursor-pointer disabled:opacity-45"
                          >
                            <ArrowLeftRight className="size-3" aria-hidden="true" />
                            <span>Swap</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRelease(entry.id)}
                            title="Release IP back to free pool"
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] text-amber-200 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            <span>Release</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(entry.id)}
                          title="Delete IP pair"
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="size-3" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
