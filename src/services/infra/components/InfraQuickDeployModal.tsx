import React, { useEffect, useMemo, useState } from "react";
import { Check, Cpu, HardDrive, Loader2, Network, Rocket, Server, X } from "lucide-react";
import {
  INFRA_OS_IMAGES,
  INFRA_PLANS,
  parsePlanHardwareSpecs,
  type InfraServerPlan,
} from "@/services/infra/lib/infra-plans";
import type { OvhTunnelIpEntry, RegionIpPoolCounts } from "@/services/infra/server/ovh-ip-pool.server";
import type { ManagedInfraServer } from "@/services/infra/server/proxmox.server";

interface InfraQuickDeployModalProps {
  open: boolean;
  onClose: () => void;
  onDeployed: (server: ManagedInfraServer) => void;
  ownerEmail?: string | undefined;
}

interface OsOptionItem {
  id: string;
  available: boolean;
}

const DEPLOY_REGIONS = [
  { id: "in-mum", label: "Mumbai, India", code: "in-mum", detail: "vmbr2 · 10.10.20.x" },
  { id: "sg-sin", label: "Singapore", code: "sg-sin", detail: "vmbr1 · 10.10.10.x" },
] as const;

export function InfraQuickDeployModal({
  open,
  onClose,
  onDeployed,
  ownerEmail,
}: InfraQuickDeployModalProps) {
  const [category, setCategory] = useState<"vps" | "vds">("vps");
  const [selectedPlanId, setSelectedPlanId] = useState<string>("xeon-vps-2");
  const [region, setRegion] = useState<string>("in-mum");
  const [osId, setOsId] = useState<string>("ubuntu-24-04");
  const [preferredIpId, setPreferredIpId] = useState<string>("");
  const [hostname, setHostname] = useState<string>("srv-in-01.sparrowx.net");
  const [sshPublicKey, setSshPublicKey] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const [freeIps, setFreeIps] = useState<OvhTunnelIpEntry[]>([]);
  const [byRegion, setByRegion] = useState<Record<string, RegionIpPoolCounts>>({});
  const [availableOsSet, setAvailableOsSet] = useState<Set<string>>(new Set());
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);

  const visiblePlans = useMemo(
    () => INFRA_PLANS.filter((p) => p.category === category),
    [category],
  );

  const selectedPlan: InfraServerPlan | undefined = useMemo(
    () => visiblePlans.find((p) => p.id === selectedPlanId) ?? visiblePlans[0],
    [visiblePlans, selectedPlanId],
  );

  const regionFreeIps = useMemo(
    () =>
      freeIps
        .filter((e) => e.status === "free" && e.region.toLowerCase() === region.toLowerCase())
        .sort((a, b) => Number(Boolean(b.natBound)) - Number(Boolean(a.natBound))),
    [freeIps, region],
  );

  const linuxOsImages = useMemo(
    () => INFRA_OS_IMAGES.filter((img) => img.family !== "Windows"),
    [],
  );

  useEffect(() => {
    if (!open) return;
    setError("");
    setLoadingMeta(true);
    let active = true;
    void Promise.all([
      fetch("/api/infra/ip-pool", { credentials: "include", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/infra/os-options", { credentials: "include", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([poolJson, osJson]) => {
      if (!active) return;
      if (poolJson && poolJson.ok) {
        setFreeIps(Array.isArray(poolJson.entries) ? poolJson.entries : []);
        setByRegion(poolJson.byRegion && typeof poolJson.byRegion === "object" ? poolJson.byRegion : {});
      }
      if (osJson && osJson.ok && Array.isArray(osJson.osOptions)) {
        const nextSet = new Set<string>(
          (osJson.osOptions as OsOptionItem[]).filter((o) => o.available).map((o) => o.id),
        );
        setAvailableOsSet(nextSet);
        if (!osJson.fallback && nextSet.size > 0 && !nextSet.has(osId)) {
          const first = Array.from(nextSet)[0];
          if (first) setOsId(first);
        }
      }
      setLoadingMeta(false);
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!visiblePlans.some((p) => p.id === selectedPlanId) && visiblePlans[0]) {
      setSelectedPlanId(visiblePlans[0].id);
    }
  }, [visiblePlans, selectedPlanId]);

  useEffect(() => {
    setPreferredIpId("");
  }, [region]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const selectedOs =
    linuxOsImages.find((o) => o.id === osId) ?? linuxOsImages[0] ?? INFRA_OS_IMAGES[0]!;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan) return;
    setError("");
    setBusy(true);
    try {
      const specs = parsePlanHardwareSpecs(selectedPlan);
      const cleanHost = hostname.trim() || `${selectedPlan.id}-${Date.now().toString(36).slice(-4)}.sparrowx.net`;
      const res = await fetch("/api/infra/servers/provision", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: `ADM-${Date.now().toString(36).toUpperCase()}`,
          planId: selectedPlan.id,
          planName: selectedPlan.name,
          category: selectedPlan.category,
          hostname: cleanHost,
          region,
          os: `${selectedOs.label} ${selectedOs.version}`.trim(),
          osId: selectedOs.id,
          monthlyPriceInr: selectedPlan.priceMonthlyInr,
          cpuCores: specs.cpuCores,
          ramTotalGb: specs.ramTotalGb,
          diskTotalGb: specs.diskTotalGb,
          bandwidthQuotaTb: specs.bandwidthQuotaTb,
          ...(ownerEmail ? { ownerEmail } : {}),
          ...(preferredIpId ? { preferredIpId } : {}),
          ...(sshPublicKey.trim() ? { sshPublicKey: sshPublicKey.trim() } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        server?: ManagedInfraServer;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.server) {
        setError(json?.error || `Deployment failed (HTTP ${res.status}).`);
        return;
      }
      onDeployed(json.server);
      onClose();
    } catch {
      setError("Network error communicating with provisioning API.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="spx-quick-deploy-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-white/[0.1] bg-[#0A0E16] shadow-[0_32px_80px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)] overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#070A10] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX"
              width={28}
              height={28}
              className="size-7 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h2
                id="spx-quick-deploy-title"
                className="text-base font-bold tracking-tight text-white truncate"
              >
                Quick Deploy VPS / VDS
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                Instant Proxmox (`spa`) provisioning with automatic OVH IP binding, SSH repair &amp; BBR tuning
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="Close quick deploy modal"
            onClick={onClose}
            className="size-8 rounded-lg border border-white/10 bg-[#0A0E16] hover:border-white/25 grid place-items-center text-zinc-400 hover:text-white cursor-pointer disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Category Switch */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#04060A] p-1">
              {(
                [
                  { id: "vps", label: "VPS · Fair-Share KVM" },
                  { id: "vds", label: "VDS · 1:1 Pinned Cores" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    category === tab.id
                      ? "bg-sky-400 text-black shadow-sm"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {loadingMeta && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
                <Loader2 className="size-3.5 animate-spin text-sky-400" aria-hidden="true" />
                Loading live pool &amp; templates…
              </span>
            )}
          </div>

          {/* Region Selector with Live Free IP Counts */}
          <div className="space-y-2">
            <label className="text-[11px] font-medium text-zinc-300 block">
              Region &amp; IP Pool
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DEPLOY_REGIONS.map((r) => {
                const count = byRegion[r.id]?.free ?? 0;
                const active = region === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRegion(r.id)}
                    className={`rounded-xl border p-3 text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? "border-sky-400/60 bg-sky-400/[0.09] shadow-[inset_0_1px_0_rgba(56,189,248,0.2)]"
                        : "border-white/[0.08] bg-[#04060A] hover:border-white/20"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white flex items-center gap-1.5">
                        <Network className="size-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        <span>{r.label}</span>
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400 mt-0.5">{r.detail}</div>
                    </div>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums shrink-0 ${
                        count > 0
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {count} free IP{count === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Plan Selector */}
          <div className="space-y-2">
            <label className="text-[11px] font-medium text-zinc-300 block">
              Hardware Plan ({category.toUpperCase()})
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-52 overflow-y-auto pr-1">
              {visiblePlans.map((plan) => {
                const active = selectedPlan?.id === plan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                      setHostname(`${plan.id}-${Math.floor(10 + Math.random() * 89)}.sparrowx.net`);
                    }}
                    className={`rounded-xl border p-3 text-left transition-colors cursor-pointer space-y-1.5 ${
                      active
                        ? "border-sky-400/60 bg-sky-400/[0.08]"
                        : "border-white/[0.08] bg-[#04060A] hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{plan.name}</span>
                      {active && <Check className="size-3.5 text-sky-400 shrink-0" aria-hidden="true" />}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10px] text-zinc-400 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="size-3 text-sky-400/80" aria-hidden="true" />
                        {plan.coresThreads}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Server className="size-3 text-emerald-400/80" aria-hidden="true" />
                        {plan.ram}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="size-3 text-violet-400/80" aria-hidden="true" />
                        {plan.storage}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] font-semibold text-zinc-200 tabular-nums">
                      ₹{plan.priceMonthlyInr.toLocaleString("en-IN")}/mo
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* OS Picker */}
          <div className="space-y-2">
            <label className="text-[11px] font-medium text-zinc-300 block">
              Operating System Image
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-36 overflow-y-auto pr-1">
              {linuxOsImages.slice(0, 12).map((img) => {
                const active = osId === img.id;
                const instant = availableOsSet.has(img.id);
                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setOsId(img.id)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? "border-sky-400/60 bg-sky-400/[0.1] text-white"
                        : "border-white/[0.08] bg-[#04060A] text-zinc-300 hover:border-white/20"
                    }`}
                  >
                    <div className="font-semibold truncate">{img.label}</div>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-400 mt-0.5">
                      <span className="truncate">{img.version}</span>
                      {instant && (
                        <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" title="Instant template ready" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Hostname, IP Picker & SSH Key */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="spx-qd-hostname" className="text-[11px] font-medium text-zinc-300 block">
                Hostname
              </label>
              <input
                id="spx-qd-hostname"
                type="text"
                required
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="prod-in-01.sparrowx.net"
                className="w-full h-10 rounded-lg border border-white/12 bg-[#04060A] px-3 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="spx-qd-ip" className="text-[11px] font-medium text-zinc-300 block">
                Dedicated Public IPv4 (Optional)
              </label>
              <select
                id="spx-qd-ip"
                value={preferredIpId}
                onChange={(e) => setPreferredIpId(e.target.value)}
                className="w-full h-10 rounded-lg border border-white/12 bg-[#04060A] px-3 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
              >
                <option value="">
                  Auto-assign best free {region} IP ({regionFreeIps.length} available)
                </option>
                {regionFreeIps.map((ip) => (
                  <option key={ip.id} value={ip.id}>
                    {ip.publicIpv4} ↔ {ip.tunnelPrivateIp} ({ip.bridge}) {ip.natBound ? "· NAT Ready" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="spx-qd-ssh" className="text-[11px] font-medium text-zinc-300 block">
              SSH Public Key (Optional — root password is also auto-generated)
            </label>
            <input
              id="spx-qd-ssh"
              type="text"
              value={sshPublicKey}
              onChange={(e) => setSshPublicKey(e.target.value)}
              placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
              className="w-full h-10 rounded-lg border border-white/12 bg-[#04060A] px-3 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-[#070A10] px-5 py-3.5">
          <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
            {selectedPlan ? `${selectedPlan.name} · ${selectedPlan.coresThreads} · ${selectedPlan.ram} · ${selectedPlan.storage}` : "Select a plan"}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="h-9 rounded-lg border border-white/12 bg-[#0A0E16] hover:border-white/25 px-3.5 text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !selectedPlan}
              className="h-9 inline-flex items-center gap-2 rounded-lg bg-sky-400 hover:bg-sky-300 px-4 text-xs font-bold text-black cursor-pointer disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Rocket className="size-3.5" aria-hidden="true" />
              )}
              <span>{busy ? "Deploying…" : "Deploy Server Now"}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
