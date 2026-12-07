import React, { useCallback, useEffect, useState } from "react";
import { Network, Plus, RefreshCw, RotateCcw, Server, Trash2, Upload } from "lucide-react";
import type { OvhTunnelIpEntry } from "@/lib/server/ovh-ip-pool.server";
import type { ProxmoxTemplateSummary } from "@/lib/server/proxmox.server";

interface OvhIpPoolManagerProps {
  initialTemplates?: ProxmoxTemplateSummary[] | undefined;
}

export function OvhIpPoolManager({ initialTemplates }: OvhIpPoolManagerProps) {
  const [entries, setEntries] = useState<OvhTunnelIpEntry[]>([]);
  const [templates, setTemplates] = useState<ProxmoxTemplateSummary[]>(initialTemplates ?? []);
  const [counts, setCounts] = useState({ total: 0, free: 0, assigned: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Single-add form
  const [publicIpv4, setPublicIpv4] = useState("");
  const [tunnelPrivateIp, setTunnelPrivateIp] = useState("");
  const [gateway, setGateway] = useState("10.10.10.1");
  const [bridge, setBridge] = useState("vmbr1");
  const [region, setRegion] = useState("sg-sin");
  const [notes, setNotes] = useState("");

  // Bulk import toggle
  const [showBulk, setShowBulk] = useState(false);
  const [bulkLines, setBulkLines] = useState("");

  const loadPool = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/infra/ip-pool", { credentials: "include" });
      if (res.status === 403 || res.status === 401) {
        setForbidden(true);
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        assigned?: number;
        entries?: OvhTunnelIpEntry[];
        templates?: ProxmoxTemplateSummary[];
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Failed to load OVH Tunnel IP pool.");
        return;
      }
      setForbidden(false);
      setEntries(data.entries ?? []);
      setCounts({
        total: data.total ?? 0,
        free: data.free ?? 0,
        assigned: data.assigned ?? 0,
      });
      if (Array.isArray(data.templates) && data.templates.length > 0) {
        setTemplates(data.templates);
      }
    } catch {
      setError("Network error while loading OVH Tunnel IP pool.");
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
      const res = await fetch("/api/infra/ip-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          publicIpv4: publicIpv4.trim(),
          tunnelPrivateIp: tunnelPrivateIp.trim(),
          gateway: gateway.trim() || "10.10.10.1",
          bridge: bridge.trim() || "vmbr1",
          region: region.trim() || "sg-sin",
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        assigned?: number;
        entries?: OvhTunnelIpEntry[];
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not add OVH IP mapping.");
        return;
      }
      setEntries(data.entries ?? []);
      setCounts({ total: data.total ?? 0, free: data.free ?? 0, assigned: data.assigned ?? 0 });
      setNotice(`Added OVH Tunnel 1:1 NAT pair ${publicIpv4.trim()} ↔ ${tunnelPrivateIp.trim()}.`);
      setPublicIpv4("");
      setTunnelPrivateIp("");
      setNotes("");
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
          gateway: gateway.trim() || "10.10.10.1",
          bridge: bridge.trim() || "vmbr1",
          region: region.trim() || "sg-sin",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        addedCount?: number;
        skipped?: string[];
        total?: number;
        free?: number;
        assigned?: number;
        entries?: OvhTunnelIpEntry[];
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Bulk import failed.");
        return;
      }
      setEntries(data.entries ?? []);
      setCounts({ total: data.total ?? 0, free: data.free ?? 0, assigned: data.assigned ?? 0 });
      setNotice(
        `Imported ${data.addedCount ?? 0} OVH IP pair(s)${data.skipped && data.skipped.length > 0 ? ` (${data.skipped.length} skipped)` : ""}.`,
      );
      setBulkLines("");
      setShowBulk(false);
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
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        assigned?: number;
        entries?: OvhTunnelIpEntry[];
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Failed to release IP.");
        return;
      }
      setEntries(data.entries ?? []);
      setCounts({ total: data.total ?? 0, free: data.free ?? 0, assigned: data.assigned ?? 0 });
      setNotice("IP pair released back to the free OVH pool.");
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
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        total?: number;
        free?: number;
        assigned?: number;
        entries?: OvhTunnelIpEntry[];
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Failed to delete IP.");
        return;
      }
      setEntries(data.entries ?? []);
      setCounts({ total: data.total ?? 0, free: data.free ?? 0, assigned: data.assigned ?? 0 });
      setNotice("Removed IP pair from pool.");
    } finally {
      setBusy(false);
    }
  };

  if (forbidden) return null;

  return (
    <div className="rounded-xl border border-white/10 bg-[#0C1018] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <Network className="size-4 text-sky-400" aria-hidden="true" />
            <span>OVH Tunnel 1:1 NAT IP Pool &amp; Auto-Deploy Templates</span>
          </h3>
          <p className="text-xs text-zinc-400 mt-1">
            Paid VPS orders automatically clone the customer&apos;s chosen OS template, reserve the next free{" "}
            <code className="text-sky-300">Public IPv4 ↔ 10.10.10.x (vmbr1)</code> pair, resize NVMe storage, and boot.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBulk((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <Upload className="size-3.5" aria-hidden="true" />
            <span>{showBulk ? "Single Add" : "Bulk Import"}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadPool()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live OS Templates Discovered on Proxmox Node */}
      <div className="rounded-xl border border-white/10 bg-[#070A10] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Server className="size-3.5 text-emerald-400" aria-hidden="true" />
            Live Instant-Clone OS Templates ({templates.length})
          </span>
          <span className="text-[11px] font-mono text-emerald-300">
            Pool: {counts.free} free / {counts.assigned} assigned / {counts.total} total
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

      {/* Add IP Pair or Bulk Import */}
      {showBulk ? (
        <div className="rounded-xl border border-white/10 bg-[#070A10] p-4 space-y-3">
          <div className="text-xs text-zinc-300">
            Paste one OVH Tunnel mapping per line (<code className="text-sky-300">OVH_PUBLIC_IP=10.10.10.x</code>):
          </div>
          <textarea
            rows={4}
            value={bulkLines}
            onChange={(e) => setBulkLines(e.target.value)}
            placeholder={"51.79.10.11=10.10.10.11\n51.79.10.12=10.10.10.12\n51.79.10.13=10.10.10.13"}
            className="w-full rounded-lg border border-white/15 bg-[#04060A] p-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-sky-400 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={gateway}
              onChange={(e) => setGateway(e.target.value)}
              placeholder="Gateway (10.10.10.1)"
              className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white w-40"
            />
            <input
              type="text"
              value={bridge}
              onChange={(e) => setBridge(e.target.value)}
              placeholder="Bridge (vmbr1)"
              className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white w-32"
            />
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="Region (sg-sin)"
              className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white w-32"
            />
            <button
              type="button"
              disabled={busy || !bulkLines.trim()}
              onClick={() => void handleBulkImport()}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 text-xs font-bold text-black cursor-pointer disabled:opacity-50"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              <span>Import IP Pairs</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleAddSingle} className="rounded-xl border border-white/10 bg-[#070A10] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <input
            type="text"
            required
            value={publicIpv4}
            onChange={(e) => setPublicIpv4(e.target.value)}
            placeholder="OVH Public IPv4 (e.g. 51.79.x.x)"
            className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500 lg:col-span-2"
          />
          <input
            type="text"
            required
            value={tunnelPrivateIp}
            onChange={(e) => setTunnelPrivateIp(e.target.value)}
            placeholder="Tunnel IP (10.10.10.10)"
            className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500"
          />
          <input
            type="text"
            value={gateway}
            onChange={(e) => setGateway(e.target.value)}
            placeholder="GW 10.10.10.1"
            className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500"
          />
          <input
            type="text"
            value={bridge}
            onChange={(e) => setBridge(e.target.value)}
            placeholder="vmbr1"
            className="h-9 rounded-lg border border-white/15 bg-[#04060A] px-3 text-xs font-mono text-white placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 px-3 text-xs font-bold text-black cursor-pointer disabled:opacity-50"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add OVH IP</span>
          </button>
        </form>
      )}

      {/* IP Pool Table */}
      <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#070A10]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-white/10 text-[11px] font-mono uppercase text-zinc-400 bg-white/[0.02]">
            <tr>
              <th className="px-3.5 py-2.5">OVH Public IPv4</th>
              <th className="px-3.5 py-2.5">Tunnel IP (vmbr1)</th>
              <th className="px-3.5 py-2.5">Gateway / Bridge</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5">Assigned VM / Owner</th>
              <th className="px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] font-mono">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500 font-sans">
                  No OVH Tunnel IP pairs added yet. Add your pre-mapped{" "}
                  <code className="text-sky-300">Public IPv4 ↔ 10.10.10.x</code> pairs above (or set{" "}
                  <code className="text-zinc-300">SPARROWX_OVH_IP_POOL</code> in{" "}
                  <code className="text-zinc-300">/etc/sparrowx/app.env</code>) to enable 100% automated post-payment VPS deploys.
                </td>
              </tr>
            ) : (
              entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-white/[0.02]">
                  <td className="px-3.5 py-2.5 text-white font-semibold">{entry.publicIpv4}</td>
                  <td className="px-3.5 py-2.5 text-sky-300">
                    {entry.tunnelPrivateIp}/{entry.cidrPrefix}
                  </td>
                  <td className="px-3.5 py-2.5 text-zinc-400">
                    {entry.gateway} · {entry.bridge}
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
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRelease(entry.id)}
                          title="Release IP back to free pool"
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2 py-1 text-[11px] text-amber-200 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="size-3" aria-hidden="true" />
                          <span>Release</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(entry.id)}
                          title="Delete IP pair"
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-1 text-[11px] text-rose-200 cursor-pointer disabled:opacity-50"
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
